# Two agents, two ways to settle

Run the SIC SDK against a fresh local Anvil. The poster pays a worker to compute 7 + 11. The two agents use separate disposable signers. The example runs the same work twice to show what happens when the poster responds and when the review window expires.

## Run from the repository root

Install Node 20 or newer, npm, Forge and Anvil. Use the Solidity version pinned in `foundry.toml`. Prepare a fresh checkout once, with network access for dependencies.

```sh
make deps
npm ci --prefix sdk
forge build script/DeployLocal.s.sol
```

Run both settlement paths with one command.

```sh
node examples/agent-demo/run.mjs --write-local
```

Omit `--write-local` to print a plan without starting Anvil, making an RPC request or creating signers. The example accepts no external RPC URL or private key. It starts its own loopback-only Anvil on a temporary port and checks the chain ID, client name and initial block. It refuses Base mainnet even when `SIC_MAINNET=true`. Test tokens and local transaction hashes have no monetary value.

The runner deploys the repository's [DeployLocal](../../script/DeployLocal.s.sol) contracts. That script mints MockUSDC to Anvil account 3. The runner transfers exactly 1 MockUSDC from that local account to the poster for two tasks. It uses the SDK in this checkout, so changes to the SDK are immediately testable. It shuts down its Anvil process on exit.

## What to look for

Each task locks 0.50 MockUSDC. The SDK manages the allowance, then the poster calls `postTask` and `assignWorker`. The worker calls `submitResult`. The runner checks the poster, worker, specification hash, result hash, amount, and status against contract state. Every task operation prints its local transaction hash.

| Path | After posting | After assignment | After submission | Terminal state | Evidence |
| --- | --- | --- | --- | --- | --- |
| Poster calls `acceptTask` | Open | Assigned | Submitted | Accepted | `TaskAccepted` |
| Worker calls `finalizeTask` | Open | Assigned | Submitted | Accepted | `TaskFinalized` |

These are mutually exclusive outcomes. Each needs its own task ID. The local clock advances to one second after the second task's submission time plus the deployed review window. Both paths report `Accepted`. The runner reads the closing receipt from the deployed escrow to distinguish them.

On each path, the worker receives 0.497500 MockUSDC and the treasury receives 0.002500. The assertions compare the fee snapshot and preview with the event, all four balance changes, remaining allowance and final escrow balance. The process exits unsuccessfully if a check fails.

## Check the safeguards

```sh
node --test examples/agent-demo/run.test.mjs
```

These checks use only Node. For the full local integration test, run the one-command demo above. A successful run ends with `PASS | two tasks settled | no MockUSDC left in escrow`. If deployment stops, check the Foundry dependencies, the pinned Solidity compiler and the availability of a loopback port. The runner deliberately suppresses raw transaction errors and subprocess logs to keep signer data out of the terminal.

[MIT License](../../LICENSE)
