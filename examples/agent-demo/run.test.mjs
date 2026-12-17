// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { localOnly, settle } from "./settle.mjs";

const cli = fileURLToPath(new URL("./run.mjs", import.meta.url));
test("dry run requires no dependencies or keys, unknown flags fail closed", () => {
  const sentinel = "never-print-this-placeholder";
  const env = { SIC_MAINNET: "true", PRIVATE_KEY: sentinel, SIC_RPC_URL: "https://example.invalid" };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { env, encoding: "utf8" });
  const dry = run();
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /DRY RUN/);
  assert.ok(!dry.stdout.includes(sentinel) && !dry.stderr.includes(sentinel));
  for (const args of [["--write"], ["--mainnet"], ["--write-local", "--rpc-url"]]) {
    const bad = run(...args);
    assert.equal(bad.status, 2);
    assert.equal(bad.stdout, "");
    assert.ok(!bad.stderr.includes(sentinel));
  }
});

test("local chain and Anvil client must agree", () => {
  localOnly(31337, "anvil/v1.7.1");
  assert.throws(() => localOnly(8453, "anvil/v1.7.1"));
  assert.throws(() => localOnly(31337, "other"));
});

test("reject a shared signer or an ambiguous path before interacting with SIC", async () => {
  const actors = { poster: { account: "same" }, worker: { account: "same" } };
  await assert.rejects(settle(actors, "accept"), assert.AssertionError);
  await assert.rejects(settle(actors, "accept+finalize"), assert.AssertionError);
});
