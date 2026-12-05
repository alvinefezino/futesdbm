export type SmartSmsResponse =
  | { ok: true; status: "SUCCESS"; totalSent: number; cost: number }
  | { ok: false; status: string; uncertain: boolean };

export function parseRetryAfterSeconds(value: string | null, now: number = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(3600, Math.ceil(seconds));
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return undefined;
  return Math.min(3600, Math.max(1, Math.ceil((timestamp - now) / 1000)));
}

export function parseSmartSmsResponse(value: unknown, expectedRecipients: number): SmartSmsResponse {
  if (!value || typeof value !== "object" || !("response" in value)) {
    return { ok: false, status: "MALFORMED_RESPONSE", uncertain: true };
  }

  const response = (value as { response?: Record<string, unknown> }).response;
  if (!response || typeof response !== "object" || typeof response.status !== "string") {
    return { ok: false, status: "MALFORMED_RESPONSE", uncertain: true };
  }

  if (response.status !== "SUCCESS") {
    return { ok: false, status: response.status, uncertain: false };
  }

  const totalSent = Number(response.totalsent);
  const cost = Number(response.cost);
  if (!Number.isInteger(totalSent) || totalSent !== expectedRecipients || !Number.isFinite(cost) || cost < 0) {
    return { ok: false, status: "INCONSISTENT_SUCCESS_RESPONSE", uncertain: true };
  }

  return { ok: true, status: "SUCCESS", totalSent, cost };
}
