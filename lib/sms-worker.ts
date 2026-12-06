import { randomUUID } from "node:crypto";
import { audienceSchema, type Audience } from "@/lib/audience";
import type { SmsSendResult } from "@/lib/sms";
import { normalizeNigeriaPhone } from "@/lib/sms-validation";

export type SmsWorkerClaim = {
  id: number;
  broadcast_id: number;
  stakeholder_id: number | null;
  recipient_phone: string;
  message: string;
  claim_token: string;
};

export type SmsBroadcast = {
  mode: "test" | "live";
  sender_id: string;
  audience: unknown;
};

export type SmsContact = {
  phone: string | null;
  active: boolean;
  opted_out: boolean;
  sms_opted_out: boolean;
  sms_consent_status: string | null;
};

export type SmsWorkerStore = {
  claim(workerId: string, allowLive: boolean, leaseSeconds: number): Promise<SmsWorkerClaim | null>;
  getBroadcast(id: number): Promise<SmsBroadcast>;
  getContact(id: number): Promise<SmsContact | null>;
  releaseClaim(id: number, token: string): Promise<boolean>;
  beginSend(
    id: number,
    token: string,
    clientReference: string,
    sendsPerMinute: number,
    maxConcurrent: number,
    leaseSeconds: number,
  ): Promise<{ started: boolean; waitMs: number; errorCode: string | null }>;
  finish(
    id: number,
    token: string,
    status: "submitted" | "failed" | "unknown" | "dry_run" | "skipped",
    result?: { providerStatus?: string | null; errorCode?: string | null; errorMessage?: string | null; backoffSeconds?: number },
  ): Promise<boolean>;
};

export type SmsWorkerOptions = {
  allowLive: boolean;
  maxJobs: number;
  claimLeaseSeconds: number;
  sendLeaseSeconds: number;
  sendsPerMinute: number;
  maxConcurrent: number;
  // When set, a run waits out short rate/concurrency delays instead of ending, up to this total time.
  // Leave unset to keep the old behaviour of at most one send per rate window per run.
  maxRuntimeMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type SmsWorkerReport = {
  claimed: number;
  dryRun: number;
  submitted: number;
  failed: number;
  unknown: number;
  skipped: number;
  deferred: boolean;
};

export class SmsWorkerError extends Error {
  constructor(message: string, readonly report: SmsWorkerReport) {
    super(message);
    this.name = "SmsWorkerError";
  }
}

export function expiredSmsClaimDisposition(status: "claimed" | "sending"): "queued" | "unknown" {
  return status === "claimed" ? "queued" : "unknown";
}

function isEligible(contact: SmsContact | null, audience: Audience, phone: string): boolean {
  if (!contact || contact.opted_out || contact.sms_opted_out || contact.sms_consent_status !== "opted_in") return false;
  const allowInactive =
    (audience.kind === "segment" && !audience.excludeInactive) ||
    (audience.kind === "filter" && audience.status === "inactive");
  if (!contact.active && !allowInactive) return false;
  const normalized = contact.phone ? normalizeNigeriaPhone(contact.phone) : null;
  return !!normalized?.ok && normalized.phone === phone;
}

export async function runSmsWorker(
  store: SmsWorkerStore,
  options: SmsWorkerOptions,
  send: (input: { to: string; message: string; senderId: string; clientReference: string }) => Promise<SmsSendResult>,
): Promise<SmsWorkerReport> {
  const report: SmsWorkerReport = {
    claimed: 0,
    dryRun: 0,
    submitted: 0,
    failed: 0,
    unknown: 0,
    skipped: 0,
    deferred: false,
  };
  const workerId = randomUUID();
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const startedAt = now();

  for (let index = 0; index < options.maxJobs; index++) {
    const claim = await store.claim(workerId, options.allowLive, options.claimLeaseSeconds);
    if (!claim) break;
    report.claimed++;

    let broadcast: SmsBroadcast;
    try {
      broadcast = await store.getBroadcast(claim.broadcast_id);
    } catch (error) {
      await store.releaseClaim(claim.id, claim.claim_token);
      throw new SmsWorkerError(error instanceof Error ? error.message : "Could not read SMS broadcast.", report);
    }

    if (broadcast.mode === "test") {
      const saved = await store.finish(claim.id, claim.claim_token, "dry_run", {
        providerStatus: "DRY_RUN",
      });
      if (!saved) throw new SmsWorkerError("Could not persist SMS dry-run outcome.", report);
      report.dryRun++;
      continue;
    }

    if (!options.allowLive) {
      await store.releaseClaim(claim.id, claim.claim_token);
      report.deferred = true;
      break;
    }

    let audience: Audience;
    try {
      audience = audienceSchema.parse(broadcast.audience);
      const contact = claim.stakeholder_id === null ? null : await store.getContact(claim.stakeholder_id);
      if (!isEligible(contact, audience, claim.recipient_phone)) {
        const saved = await store.finish(claim.id, claim.claim_token, "skipped", {
          errorCode: "RECIPIENT_NO_LONGER_ELIGIBLE",
          errorMessage: "Recipient consent, status, or phone changed before submission; no SMS was sent.",
        });
        if (!saved) throw new Error("Could not persist recipient eligibility outcome.");
        report.skipped++;
        continue;
      }
    } catch (error) {
      await store.releaseClaim(claim.id, claim.claim_token);
      throw new SmsWorkerError(error instanceof Error ? error.message : "Could not verify recipient eligibility.", report);
    }

    const clientReference = `f-${BigInt(claim.broadcast_id).toString(36)}-${BigInt(claim.id).toString(36)}`;
    let slot: Awaited<ReturnType<SmsWorkerStore["beginSend"]>>;
    try {
      slot = await store.beginSend(
        claim.id,
        claim.claim_token,
        clientReference,
        options.sendsPerMinute,
        options.maxConcurrent,
        options.sendLeaseSeconds,
      );
      // Wait out short rate/concurrency delays while this run still has time, then try the same claim again.
      while (
        !slot.started &&
        (slot.errorCode === "RATE_LIMIT" || slot.errorCode === "CONCURRENCY_LIMIT") &&
        options.maxRuntimeMs !== undefined &&
        slot.waitMs > 0 &&
        now() - startedAt + slot.waitMs < options.maxRuntimeMs
      ) {
        await sleep(slot.waitMs);
        slot = await store.beginSend(
          claim.id,
          claim.claim_token,
          clientReference,
          options.sendsPerMinute,
          options.maxConcurrent,
          options.sendLeaseSeconds,
        );
      }
    } catch (error) {
      await store.releaseClaim(claim.id, claim.claim_token);
      throw new SmsWorkerError(error instanceof Error ? error.message : "Could not acquire SMS send slot.", report);
    }

    if (!slot.started) {
      if (slot.errorCode === "RATE_LIMIT" || slot.errorCode === "CONCURRENCY_LIMIT") {
        await store.releaseClaim(claim.id, claim.claim_token);
        report.deferred = true;
        break;
      }
      if (slot.errorCode === "BROADCAST_CANCELLED_OR_INVALID" || slot.errorCode === "CLAIM_LOST") {
        report.deferred = true;
        break;
      }
      await store.releaseClaim(claim.id, claim.claim_token);
      throw new SmsWorkerError(`SMS send slot was not acquired (${slot.errorCode ?? "unknown reason"}).`, report);
    }

    let result: SmsSendResult;
    try {
      result = await send({
        to: claim.recipient_phone,
        message: claim.message,
        senderId: broadcast.sender_id,
        clientReference,
      });
    } catch {
      result = {
        ok: false,
        errorCode: "WORKER_SEND_EXCEPTION",
        error: "Worker stopped during provider submission; outcome is unknown.",
        uncertain: true,
      };
    }

    const status = result.ok ? "submitted" : result.uncertain ? "unknown" : "failed";
    const saved = await store.finish(claim.id, claim.claim_token, status, result.ok ? {
      providerStatus: result.providerStatus,
    } : {
      errorCode: result.errorCode ?? "UNKNOWN",
      errorMessage: result.error,
      backoffSeconds: result.uncertain ? result.retryAfterSeconds ?? 60 : 0,
    });
    if (!saved) {
      throw new SmsWorkerError("Provider outcome could not be persisted. The lease will recover as unknown; do not retry it.", report);
    }

    if (result.ok) report.submitted++;
    else if (result.uncertain) report.unknown++;
    else report.failed++;
  }

  return report;
}
