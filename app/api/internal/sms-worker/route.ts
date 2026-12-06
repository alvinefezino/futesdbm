import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendSms, smsConfig, smsReady } from "@/lib/sms";
import { runSmsWorker, SmsWorkerError } from "@/lib/sms-worker";
import { isSmsWorkerAuthorized } from "@/lib/sms-worker-auth";
import { createSmsWorkerStore } from "@/lib/sms-worker-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const secret = process.env.SMS_WORKER_SECRET;
  if (!secret || secret.length < 32) {
    return NextResponse.json({ error: "SMS worker secret is missing or too short." }, { status: 503 });
  }
  if (!isSmsWorkerAuthorized(request.headers.get("authorization"), secret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const config = smsConfig();
    const allowLive = config.enabled && !config.testMode && smsReady();
    const store = createSmsWorkerStore(createAdminClient());
    const report = await runSmsWorker(store, {
      allowLive,
      maxJobs: config.workerMaxJobs,
      claimLeaseSeconds: config.claimLeaseSeconds,
      sendLeaseSeconds: config.sendLeaseSeconds,
      sendsPerMinute: config.sendsPerMinute,
      maxConcurrent: config.maxConcurrentSends,
      // Leaves room for one 15s provider request inside maxDuration (60s) and cron-job.org's ~30s timeout.
      maxRuntimeMs: 30_000,
    }, sendSms);
    return NextResponse.json(report);
  } catch (error) {
    if (error instanceof SmsWorkerError) {
      return NextResponse.json({ error: error.message, ...error.report }, { status: 503 });
    }
    console.error("SMS worker invocation failed.", error);
    return NextResponse.json({ error: "SMS worker invocation failed; queued items remain recoverable." }, { status: 503 });
  }
}
