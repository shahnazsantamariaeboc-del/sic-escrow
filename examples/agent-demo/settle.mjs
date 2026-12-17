// SPDX-License-Identifier: MIT
import assert from "node:assert/strict";

export const amount = 500_000n; // 0.50 MockUSDC per task

export function localOnly(chainId, clientName) {
  assert.equal(chainId, 31337, "This example only supports local Anvil");
  assert.match(clientName, /^anvil\//i, "Anvil required");
}

// Each branch has its own task. Both end as Accepted; the receipt distinguishes them.
export async function settle({ poster, worker, clock, verifyReceipt, hashPayload, log }, mode) {
  assert.ok(["accept", "finalize"].includes(mode));
  assert.notEqual(poster.account, worker.account);
  const { reviewWindow, feeRecipient, feeBps } = await poster.readConfig();
  assert.equal(feeBps, 50);
  const balances = () => Promise.all(
    [poster.account, worker.account, feeRecipient, poster.escrow].map(a => poster.balanceOf(a))
  );
  const before = await balances();
  const spec = "Return the sum of 7 and 11 in decimal. Review path: " + mode;
  const result = String(7 + 11);
  const deadline = await clock.now() + 3_600n;
  const post = await poster.postTask(amount, deadline, spec);
  const id = post.taskId;

  async function step(actor, method, tx, status) {
    const task = await worker.readTask(id);
    assert.equal(task.poster, poster.account);
    assert.equal(task.specHash, hashPayload(spec));
    // _close zeroes the locked amount before the terminal event.
    assert.equal(task.amount, status === "Accepted" ? 0n : amount);
    assert.equal(task.statusName, status);
    if (status !== "Open") assert.equal(task.worker, worker.account);
    if (status === "Submitted" || status === "Accepted") assert.equal(task.resultHash, hashPayload(result));
    log("#" + id + " " + actor + "." + method + " -> " + task.statusName + " | " + tx.hash);
    return task;
  }

  await step("poster", "postTask", post, "Open");
  const assignment = await poster.assignWorker(id, worker.account);
  await step("poster", "assignWorker", assignment, "Assigned");
  const submission = await worker.submitResult(id, result);
  const task = await step("worker", "submitResult", submission, "Submitted");
  const fee = amount * BigInt(task.feeBpsSnapshot) / 10_000n;
  const net = amount - fee;
  assert.equal(fee, 2_500n);
  assert.deepEqual(await worker.previewRelease(id), { workerNet: net, fee, posterRefund: 0n });

  let tx;
  if (mode === "accept") {
    tx = await poster.acceptTask(id);
    await step("poster", "acceptTask", tx, "Accepted");
  } else {
    await clock.advanceTo(task.submittedAt + reviewWindow + 1n);
    log("Local review window elapsed after " + reviewWindow + " seconds");
    tx = await worker.finalizeTask(id);
    await step("worker", "finalizeTask", tx, "Accepted");
  }
  const event = mode === "accept" ? "TaskAccepted" : "TaskFinalized";
  await verifyReceipt(tx.hash, event, id, net, fee);
  const deltas = (await balances()).map((v, i) => v - before[i]);
  assert.deepEqual(deltas, [-amount, net, fee, 0n]);
  assert.equal(await poster.allowanceOf(poster.account), 0n);
  log(event + " verified | worker +" + await worker.format(net) +
      " | treasury +" + await worker.format(fee) + " | escrow delta 0 MockUSDC");
  return id;
}
