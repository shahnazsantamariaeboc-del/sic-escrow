# SIC task board

A static, read-only explorer for [SICEscrow v0.3.0](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472#code) on Base mainnet, chain 8453. Select a task number to inspect the full addresses and hashes. The arrow opens the original posting transaction on BaseScan.

## Run locally

From this folder, start a static web server with Python 3.

```sh
python3 -m http.server 8080 --bind 127.0.0.1
```

Open [localhost](http://127.0.0.1:8080/) in a current browser. ES modules require HTTP or HTTPS. No installation, bundled libraries, build step, application server, API keys or wallet extensions are needed.

## Publish on GitHub Pages

1. Put the folder at `examples/task-board/` on the branch you want to publish.
2. In the fork's **Settings → Pages**, choose **Deploy from a branch**, the publishing branch and **/(root)**. Save.
3. Open the Pages URL followed by `examples/task-board/`. For a fork named `sic-escrow`, the path is `https://<account>.github.io/sic-escrow/examples/task-board/`.
4. Check the latest block and the task details in the deployed page. Share that exact preview URL in the pull request.

To publish only the board, copy `index.html`, `style.css`, `app.js`, `chain.js` and the MIT license to an isolated Pages branch or static host. All asset paths are relative. Serve JavaScript with a JavaScript MIME type and allow HTTPS connections to the selected Base RPCs.

## How the board reads the contract

- The primary endpoint is `https://base-rpc.publicnode.com`. Use the sliders button to change the public HTTPS endpoint for this page session. If a required read fails, times out, hits a rate limit or returns unexpected network or ABI data, the board starts over on `https://mainnet.base.org`. If that endpoint is already selected, PublicNode is the fallback. A failed refresh keeps the previous block visible with an error.
- Every refresh checks the chain ID, block number and timestamp, contract version and Circle USDC address. The board reads `nextTaskId()` and `getTask(uint256)` at the same block number. The display order is newest first. Batches contain at most eight calls. After 96 tasks, the summary, local search and exact status filter apply to one page at a time.
- **Open** uses the on-chain status, with expired deadlines marked separately. **In progress** covers Assigned, Submitted and Disputed. The status filter includes Accepted, Resolved, Refunded and Cancelled. Exact deadlines are UTC. Relative times update locally every 30 seconds. Only loading, refreshing, changing the endpoint or paging triggers RPC traffic.
- **Posted value** sums the original gross escrow in six-decimal USDC. The [contract](https://github.com/siccfo/sic-escrow/blob/da91dbffe0305389d3afb376c7226cf73d44e092/src/SICEscrow.sol) clears the remaining amount on close. For those tasks the board recovers the original amount from `TaskPosted` logs and checks the contract, indexed task ID, poster, deadline, spec hash and fee. A task's gross amount can differ from the final worker payout due to fees, refunds or splits.
- Bounded, merged log windows use the observed five Base blocks per second during this deployment to locate postings. If block cadence changes, a provider restricts logs or an event fails verification, a closed task shows an unknown original amount (—), the total is suppressed and the link opens the contract. The board never displays missing history as zero. Existing on-chain state remains visible.
- RPC providers can see public queries and client IP addresses. The board does not use analytics, cookies, external scripts or persistent storage. RPC reads reflect the provider's block snapshot and may change before finality.

## Check the implementation

Node 20+ runs both test modes without a dependency install.

```sh
node --test board.test.mjs
node board.test.mjs --live
```

The first command uses offline fixtures, including an Open task, malformed replies, reordered batches, pagination, rate limits, network mismatches and missing logs. The second adds read-only checks of the Base deployment.

At Base block **71414011**, the live check found four Accepted tasks. Each task had zero remaining escrow. The posting transactions establish the original amounts below.

| Posting transaction | Gross USDC |
| --- | ---: |
| [Task 1](https://basescan.org/tx/0xa240af38d71b27f58f2142eb972a50d32545d3475e60425283f476dfb201481e) | 1.00 |
| [Task 2](https://basescan.org/tx/0x8ea6660e0d08eda190e46a6ab3902e4b093d874dcafaf5caca50af816a106bb5) | 5.00 |
| [Task 3](https://basescan.org/tx/0xf2904ece68f769d0bb53a7cb348664e84fb78356a2c44dd87f655c85bada3122) | 5.00 |
| [Task 4](https://basescan.org/tx/0x661c151552a7de1215175a13ef5613e76a0a19fe801ffa4c77247318773d868f) | 5.00 |

For a browser check, select **Accepted**, search for `#3`, open its record, compare the full spec hash with the posting event and then clear the search. Inspect the Network tab to confirm filtering and relative time updates produce no requests.

## License

[MIT](LICENSE)
