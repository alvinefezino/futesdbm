import test from "node:test";
import assert from "node:assert/strict";
import {
  expiredSmsClaimDisposition,
  runSmsWorker,
  type SmsWorkerClaim,
  type SmsWorkerOptions,
  type SmsWorkerStore,
} from "../lib/sms-worker";
import { isSmsWorkerAuthorized } from "../lib/sms-worker-auth";
import type { SmsSendResult } from "../lib/sms";

type TestRow = SmsWorkerClaim & {
  status: "queued" | "claimed" | "sending" | "submitted" | "failed" | "unknown" | "dry_run" | "skipped" | "cancelled";
  mode: "test" | "live";
  leaseExpiresAt: number;
};

class FakeStore implements SmsWorkerStore {
  now = 1_000;
  nextSendAt = 0;
  cancelRequested = false;
  failNextFinish = false;
  rows: TestRow[] = [{
    id: 21,
    broadcast_id: 7,
    stakeholder_id: 3,
    recipient_phone: "2348012345678",
    message: "Notice",
    claim_token: "",
    status: "queued",
    mode: "live",
    leaseExpiresAt: 0,
  }];
  active = new Set<string>();

  async claim(_workerId: string, allowLive: boolean, leaseSeconds: number) {
    for (const row of this.rows) {
      if ((row.status === "claimed" || row.status === "sending") && row.leaseExpiresAt <= this.now) {
        row.status = expiredSmsClaimDisposition(row.status);
        this.active.delete(row.claim_token);
        row.claim_token = "";
      }
    }
    if (this.cancelRequested) return null;
    const row = this.rows.find((candidate) =>
      candidate.status === "queued" && (candidate.mode === "test" || allowLive),
    );
    if (!row) return null;
    row.status = "claimed";
    row.claim_token = `claim-${this.now}-${Math.random()}`;
    row.leaseExpiresAt = this.now + leaseSeconds * 1000;
    return {
      id: row.id,
      broadcast_id: row.broadcast_id,
      stakeholder_id: row.stakeholder_id,
      recipient_phone: row.recipient_phone,
      message: row.message,
      claim_token: row.claim_token,
    };
  }

  async getBroadcast() {
    return {
      mode: this.rows[0].mode,
      sender_id: "FUTES",
      audience: { kind: "segment", segment: "all", excludeInactive: true },
    };
  }

  async getContact() {
    return {
      phone: "08012345678",
      active: true,
      opted_out: false,
      sms_opted_out: false,
      sms_consent_status: "opted_in",
    };
  }

  async releaseClaim(id: number, token: string) {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row || row.status !== "claimed" || row.claim_token !== token) return false;
    row.status = "queued";
    row.claim_token = "";
    return true;
  }

  cancelRemaining() {
    this.cancelRequested = true;
    for (const row of this.rows) {
      if (row.status === "queued" || row.status === "claimed") {
        row.status = "cancelled";
        row.claim_token = "";
      }
    }
  }

  async beginSend(id: number, token: string, _clientReference: string, rate: number, concurrency: number, lease: number) {
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row || row.status !== "claimed" || row.claim_token !== token) {
      return { started: false, waitMs: 0, errorCode: "CLAIM_LOST" };
    }
    if (this.active.size >= concurrency) return { started: false, waitMs: 1000, errorCode: "CONCURRENCY_LIMIT" };
    if (this.nextSendAt > this.now) return { started: false, waitMs: this.nextSendAt - this.now, errorCode: "RATE_LIMIT" };
    this.nextSendAt = this.now + 60_000 / rate;
    this.active.add(token);
    row.status = "sending";
    row.leaseExpiresAt = this.now + lease * 1000;
    return { started: true, waitMs: 0, errorCode: null };
  }

  async finish(
    id: number,
    token: string,
    status: "submitted" | "failed" | "unknown" | "dry_run" | "skipped",
    result?: { backoffSeconds?: number },
  ) {
    if (this.failNextFinish) {
      this.failNextFinish = false;
      return false;
    }
    const row = this.rows.find((candidate) => candidate.id === id);
    if (!row || row.claim_token !== token) return false;
    if (row.status === "claimed" && !["dry_run", "skipped"].includes(status)) return false;
    if (row.status === "sending" && !["submitted", "failed", "unknown"].includes(status)) return false;
    row.status = status;
    row.claim_token = "";
    this.active.delete(token);
    if (result?.backoffSeconds) this.nextSendAt = Math.max(this.nextSendAt, this.now + result.backoffSeconds * 1000);
    return true;
  }
}

const options: SmsWorkerOptions = {
  allowLive: true,
  maxJobs: 5,
  claimLeaseSeconds: 30,
  sendLeaseSeconds: 30,
  sendsPerMinute: 60,
  maxConcurrent: 1,
};

test("worker endpoint authorization requires a long exact bearer secret", () => {
  const secret = "a".repeat(32);
  assert.equal(isSmsWorkerAuthorized(`Bearer ${secret}`, secret), true);
  assert.equal(isSmsWorkerAuthorized(`Bearer ${secret}x`, secret), false);
  assert.equal(isSmsWorkerAuthorized(secret, secret), false);
  assert.equal(isSmsWorkerAuthorized(`Bearer ${"a".repeat(31)}`, "a".repeat(31)), false);
  assert.equal(isSmsWorkerAuthorized(`Bearer ${secret}`, undefined), false);
});

test("expired pre-send claims are retried while expired in-flight sends become unknown", () => {
  assert.equal(expiredSmsClaimDisposition("claimed"), "queued");
  assert.equal(expiredSmsClaimDisposition("sending"), "unknown");
});

test("recovers an expired pre-send claim and processes it once", async () => {
  const store = new FakeStore();
  store.rows[0].status = "claimed";
  store.rows[0].claim_token = "expired-before-send";
  store.rows[0].leaseExpiresAt = 500;
  let sendCount = 0;
  const result = await runSmsWorker(store, options, async () => {
    sendCount++;
    return { ok: true, providerStatus: "SUCCESS" };
  });
  assert.equal(sendCount, 1);
  assert.equal(result.submitted, 1);
  assert.equal(store.rows[0].status, "submitted");
});

test("does not resend an expired in-flight attempt", async () => {
  const store = new FakeStore();
  store.rows[0].status = "sending";
  store.rows[0].claim_token = "expired-after-send-started";
  store.rows[0].leaseExpiresAt = 500;
  let sendCount = 0;
  await runSmsWorker(store, options, async () => {
    sendCount++;
    return { ok: true, providerStatus: "SUCCESS" };
  });
  assert.equal(sendCount, 0);
  assert.equal(store.rows[0].status, "unknown");
});

test("concurrent workers cannot claim and send the same recipient twice", async () => {
  const store = new FakeStore();
  let sendCount = 0;
  const send = async (): Promise<SmsSendResult> => {
    sendCount++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { ok: true, providerStatus: "SUCCESS" };
  };
  await Promise.all([
    runSmsWorker(store, { ...options, maxJobs: 1 }, send),
    runSmsWorker(store, { ...options, maxJobs: 1 }, send),
  ]);
  assert.equal(sendCount, 1);
  assert.equal(store.rows[0].status, "submitted");
});

test("defers work while globally rate-limited without starting a provider request", async () => {
  const store = new FakeStore();
  store.nextSendAt = store.now + 5_000;
  let sendCount = 0;
  const report = await runSmsWorker(store, options, async () => {
    sendCount++;
    return { ok: true, providerStatus: "SUCCESS" };
  });
  assert.equal(report.deferred, true);
  assert.equal(sendCount, 0);
  assert.equal(store.rows[0].status, "queued");
});

test("keeps ambiguous provider results unknown and never retries them", async () => {
  const store = new FakeStore();
  let sendCount = 0;
  const send = async (): Promise<SmsSendResult> => {
    sendCount++;
    return { ok: false, errorCode: "TIMEOUT", error: "unknown", uncertain: true };
  };
  const first = await runSmsWorker(store, options, send);
  const second = await runSmsWorker(store, options, send);
  assert.equal(first.unknown, 1);
  assert.equal(second.claimed, 0);
  assert.equal(sendCount, 1);
  assert.equal(store.rows[0].status, "unknown");
});

test("applies provider Retry-After pacing without retrying the throttled recipient", async () => {
  const store = new FakeStore();
  store.rows.push({
    ...store.rows[0],
    id: 22,
    claim_token: "",
    status: "queued",
    leaseExpiresAt: 0,
  });
  let sendCount = 0;
  const first = await runSmsWorker(store, { ...options, maxJobs: 1 }, async () => {
    sendCount++;
    return {
      ok: false,
      errorCode: "HTTP_429",
      error: "throttled",
      uncertain: true,
      retryAfterSeconds: 30,
    };
  });
  const second = await runSmsWorker(store, options, async () => {
    sendCount++;
    return { ok: true, providerStatus: "SUCCESS" };
  });
  assert.equal(first.unknown, 1);
  assert.equal(second.deferred, true);
  assert.equal(sendCount, 1);
  assert.equal(store.rows[0].status, "unknown");
  assert.equal(store.rows[1].status, "queued");
});

test("test-mode jobs never call the provider", async () => {
  const store = new FakeStore();
  store.rows[0].mode = "test";
  let sendCount = 0;
  const result = await runSmsWorker(store, { ...options, allowLive: false }, async () => {
    sendCount++;
    return { ok: true, providerStatus: "SUCCESS" };
  });
  assert.equal(result.dryRun, 1);
  assert.equal(sendCount, 0);
  assert.equal(store.rows[0].status, "dry_run");
});

test("cancellation stops queued work but leaves an in-flight attempt to resolve", async () => {
  const store = new FakeStore();
  const active = store.rows[0];
  active.status = "sending";
  active.claim_token = "in-flight";
  active.leaseExpiresAt = 30_000;
  store.active.add(active.claim_token);
  store.rows.push({
    ...active,
    id: 22,
    claim_token: "",
    status: "queued",
    leaseExpiresAt: 0,
  });
  store.cancelRemaining();
  assert.equal(store.rows[0].status, "sending");
  assert.equal(store.rows[1].status, "cancelled");
  const result = await runSmsWorker(store, options, async () => {
    throw new Error("cancelled queued work must not start");
  });
  assert.equal(result.claimed, 0);
});

test("a failed outcome write is surfaced and later recovers to unknown without resending", async () => {
  const store = new FakeStore();
  store.failNextFinish = true;
  let sendCount = 0;
  await assert.rejects(runSmsWorker(store, options, async () => {
    sendCount++;
    return { ok: true, providerStatus: "SUCCESS" };
  }), /outcome could not be persisted/);
  assert.equal(store.rows[0].status, "sending");

  store.now += options.sendLeaseSeconds * 1000 + 1;
  await runSmsWorker(store, options, async () => {
    sendCount++;
    return { ok: true, providerStatus: "SUCCESS" };
  });
  assert.equal(store.rows[0].status, "unknown");
  assert.equal(sendCount, 1);
});

test("a run waits out the rate window and sends several recipients", async () => {
  const store = new FakeStore();
  const template = store.rows[0];
  store.rows = [21, 22, 23].map((id) => ({ ...template, id }));
  let sent = 0;
  const report = await runSmsWorker(
    store,
    {
      ...options,
      maxJobs: 10,
      sendsPerMinute: 60, // one send per second
      maxRuntimeMs: 30_000,
      now: () => store.now,
      sleep: async (ms) => { store.now += ms; },
    },
    async () => { sent++; return { ok: true, providerStatus: "SUCCESS" } as SmsSendResult; },
  );
  assert.equal(sent, 3);
  assert.equal(report.submitted, 3);
});
