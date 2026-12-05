import "server-only";
import { parseRetryAfterSeconds, parseSmartSmsResponse } from "./sms-response";

export type SmsSendInput = {
  to: string;
  message: string;
  senderId: string;
  clientReference: string;
};

export type SmsSendResult =
  | { ok: true; providerStatus: string }
  | { ok: false; errorCode?: string; error: string; uncertain?: boolean; retryAfterSeconds?: number };

type SmsBalance = { ok: true; balance: string; unit: "SMS units" } | { ok: false; error: string };

const endpoint = "https://www.smartsms.ng/api/sendsms.json";
const balanceEndpoint = "https://www.smartsms.ng/api/balance";

export function smsConfig() {
  const rateLimitConfirmed = process.env.SMS_PROVIDER_RATE_LIMIT_CONFIRMED === "true";
  return {
    enabled: process.env.SMS_ENABLED === "true" && rateLimitConfirmed,
    rateLimitConfirmed,
    testMode: process.env.SMS_TEST_MODE !== "false",
    allowlist: (process.env.SMS_TEST_ALLOWLIST ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
    senderId: process.env.SMARTSMS_SENDER_ID?.trim() ?? "",
    usernameConfigured: !!process.env.SMARTSMS_USERNAME,
    apiKeyConfigured: !!process.env.SMARTSMS_API_KEY,
    maxRecipients: Math.max(1, Math.min(5000, Number(process.env.SMS_MAX_RECIPIENTS_PER_BROADCAST ?? "5000") || 5000)),
    sendsPerMinute: Math.max(1, Math.min(600, Math.floor(Number(process.env.SMS_MAX_SENDS_PER_MINUTE ?? "1")) || 1)),
    maxConcurrentSends: Math.max(1, Math.min(5, Math.floor(Number(process.env.SMS_MAX_CONCURRENT_SENDS ?? "1")) || 1)),
    workerMaxJobs: Math.max(1, Math.min(100, Math.floor(Number(process.env.SMS_WORKER_MAX_JOBS ?? "1")) || 1)),
    claimLeaseSeconds: Math.max(30, Math.min(600, Math.floor(Number(process.env.SMS_CLAIM_LEASE_SECONDS ?? "120")) || 120)),
    sendLeaseSeconds: Math.max(30, Math.min(600, Math.floor(Number(process.env.SMS_SEND_LEASE_SECONDS ?? "60")) || 60)),
  };
}

export function smsReady() {
  const c = smsConfig();
  return c.usernameConfigured && c.apiKeyConfigured && !!c.senderId;
}

export async function sendSms(input: SmsSendInput): Promise<SmsSendResult> {
  if (!smsReady()) return { ok: false, errorCode: "NOT_CONFIGURED", error: "SmartSMS credentials or sender ID are not configured." };
  if (smsConfig().testMode) return { ok: false, errorCode: "TEST_MODE", error: "Test mode blocks SmartSMS provider requests." };
  if (!smsConfig().enabled) return { ok: false, errorCode: "SMS_DISABLED", error: "Live SMS sending is disabled." };

  const payload = {
    SMS: {
      auth: {
        username: process.env.SMARTSMS_USERNAME,
        apikey: process.env.SMARTSMS_API_KEY,
      },
      message: { sender: input.senderId, messagetext: input.message, flash: "0" },
      recipients: { gsm: [{ msidn: input.to, msgid: input.clientReference }] },
    },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
      cache: "no-store",
    });
    let data: unknown;
    try { data = await res.json(); } catch {
      return { ok: false, errorCode: "MALFORMED_RESPONSE", error: "The provider returned malformed JSON.", uncertain: true };
    }
    if (!res.ok) {
      const uncertain = res.status === 408 || res.status === 429 || res.status >= 500;
      const retryAfterSeconds = parseRetryAfterSeconds(res.headers.get("retry-after"));
      return {
        ok: false,
        errorCode: `HTTP_${res.status}`,
        error: `SmartSMS returned HTTP ${res.status}.`,
        uncertain,
        retryAfterSeconds: retryAfterSeconds ?? (res.status === 429 ? 60 : undefined),
      };
    }

    const parsed = parseSmartSmsResponse(data, 1);
    if (parsed.ok) return { ok: true, providerStatus: parsed.status };
    return {
      ok: false,
      errorCode: parsed.status,
      error: `SmartSMS: ${parsed.status}`,
      uncertain: parsed.uncertain,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return { ok: false, errorCode: "TIMEOUT", error: "SmartSMS request timed out; provider acceptance is unknown.", uncertain: true };
    }
    return { ok: false, errorCode: "NETWORK_ERROR", error: "Could not reach SmartSMS; provider acceptance is unknown.", uncertain: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function getSmsBalance(): Promise<SmsBalance> {
  if (!smsReady()) return { ok: false, error: "SmartSMS is not configured." };
  const username = encodeURIComponent(process.env.SMARTSMS_USERNAME!);
  const apiKey = encodeURIComponent(process.env.SMARTSMS_API_KEY!);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${balanceEndpoint}/${username}/${apiKey}`, { signal: controller.signal, cache: "no-store" });
    const text = (await res.text()).trim();
    if (!res.ok) return { ok: false, error: `Balance lookup returned HTTP ${res.status}.` };
    if (!text) return { ok: false, error: "Balance lookup returned an empty response." };
    return { ok: true, balance: text, unit: "SMS units" };
  } catch {
    return { ok: false, error: "Balance lookup timed out or was unreachable." };
  } finally {
    clearTimeout(timer);
  }
}
