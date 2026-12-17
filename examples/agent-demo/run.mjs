// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { localOnly, settle, amount } from "./settle.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sdk = fileURLToPath(new URL("../../sdk/package.json", import.meta.url));
const args = process.argv.slice(2);
let stage = "startup";
if (!args.length) {
  console.log("DRY RUN | No RPC, no keys, no transactions.");
  console.log("Plan: two 0.50 MockUSDC tasks on a private Anvil. Poster accepts one. Worker finalizes the other.");
  console.log("Run with --write-local to exercise both paths.");
} else if (args.length !== 1 || args[0] !== "--write-local") {
  console.error("Usage: node examples/agent-demo/run.mjs [--write-local]");
  process.exitCode = 2;
} else {
  await run().catch(() => {
    // RPC exceptions and subprocess logs may contain signer material.
    console.error("Stopped at " + stage + ". Check the local setup and last printed task state.");
    process.exitCode = 1;
  });
}

async function run() {
  stage = "SDK setup";
  const require = createRequire(sdk);
  const load = require("tsx/cjs/api").require;
  const { createSicClient, hashPayload } = load("./src/client.ts", sdk);
  const { sicEscrowAbi } = load("./src/abi.ts", sdk);
  const { createPublicClient, http, getContractAddress, encodeFunctionData,
    erc20Abi, parseEventLogs, toHex, isAddressEqual } = require("viem");
  const { generatePrivateKey, privateKeyToAccount } = require("viem/accounts");

  stage = "Anvil startup";
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const rpcUrl = "http://127.0.0.1:" + port;
  const client = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 2000 }) });
  const rpc = (method, ...params) => client.request({ method, params });
  const env = {};
  for (const name of ["PATH", "HOME", "USERPROFILE", "SystemRoot", "TMP", "TEMP",
    "FOUNDRY_SOLC", "FOUNDRY_OFFLINE"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const options = { cwd: root, env, stdio: "ignore", windowsHide: true };
  const node = spawn("anvil", ["--host", "127.0.0.1", "--port", String(port),
    "--chain-id", "31337", "--silent"], options);
  let startError = false;
  node.on("error", () => { startError = true; });
  const stop = () => { if (node.exitCode === null) node.kill(); };
  process.once("exit", stop);
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));

  try {
    for (let i = 0; i < 60 && !startError && node.exitCode === null; i++) {
      if (await client.getChainId().catch(() => null)) break;
      await delay(100);
    }
    assert.ok(!startError && node.exitCode === null);
    localOnly(await client.getChainId(), await rpc("web3_clientVersion"));
    assert.equal(await client.getBlockNumber(), 0n);

    stage = "DeployLocal";
    // Disposable keys exist only for this Anvil run. Never load a wallet from the environment.
    const posterKey = generatePrivateKey();
    const workerKey = generatePrivateKey();
    const from = privateKeyToAccount(posterKey).address;
    const workerAddress = privateKeyToAccount(workerKey).address;
    assert.notEqual(from, workerAddress);
    for (const a of [from, workerAddress]) await rpc("anvil_setBalance", a, toHex(10n ** 20n));
    execFileSync("forge", ["script", "script/DeployLocal.s.sol:DeployLocal",
      "--rpc-url", rpcUrl, "--broadcast", "--non-interactive"], {
      ...options, timeout: 120_000, env: { ...env, PRIVATE_KEY: posterKey }
    });
    // DeployLocal creates MockUSDC and then SICEscrow, with a fresh deployer.
    const usdc = getContractAddress({ from, nonce: 0n });
    const escrow = getContractAddress({ from, nonce: 1n });
    const poster = await createSicClient({ rpcUrl, usdc, escrow, privateKey: posterKey });
    const worker = await createSicClient({ rpcUrl, usdc, escrow, privateKey: workerKey });
    const config = await poster.readConfig();
    assert.equal(config.chainId, 31337);
    assert.equal(config.mainnetEnabled, false);
    assert.equal(await poster.decimals(), 6);
    assert.equal(config.reviewWindow, 3n * 86400n);

    stage = "mock funding";
    // DeployLocal mints to Anvil account #3. Move only the two local task amounts.
    const faucet = (await rpc("eth_accounts"))[3];
    const funding = await rpc("eth_sendTransaction", {
      from: faucet, to: usdc, gas: "0x186a0",
      data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [from, 2n * amount] })
    });
    assert.equal((await client.waitForTransactionReceipt({ hash: funding })).status, "success");
    assert.equal(await poster.balanceOf(from), 2n * amount);
    console.log("LOCAL ONLY | Anvil 31337 | DeployLocal | two distinct agents | 1 MockUSDC");

    const clock = {
      now: async () => (await client.getBlock()).timestamp,
      advanceTo: async t => {
        await rpc("evm_setNextBlockTimestamp", Number(t));
        await rpc("evm_mine");
        assert.ok(await clock.now() >= t);
      }
    };
    async function verifyReceipt(hash, eventName, id, net, fee) {
      const receipt = await client.getTransactionReceipt({ hash });
      assert.equal(receipt.status, "success");
      const found = parseEventLogs({ abi: sicEscrowAbi, logs: receipt.logs, eventName, strict: true })
        .filter(e => isAddressEqual(e.address, escrow) && e.args.taskId === id);
      assert.equal(found.length, 1);
      const args = found[0].args;
      assert.equal(args.worker, worker.account);
      assert.equal(args.workerNet, net);
      assert.equal(args.fee, fee);
      if (eventName === "TaskFinalized") assert.equal(args.caller, worker.account);
    }
    const actors = { poster, worker, clock, verifyReceipt, hashPayload, log: console.log };
    stage = "poster acceptance";
    const a = await settle(actors, "accept");
    stage = "worker finalization";
    const b = await settle(actors, "finalize");
    assert.notEqual(a, b);
    assert.equal((await poster.readConfig()).totalEscrowed, 0n);
    console.log("PASS | two tasks settled | no MockUSDC left in escrow");
  } finally {
    stop();
  }
}
