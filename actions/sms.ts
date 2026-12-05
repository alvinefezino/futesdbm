"use server";

import { z } from "zod";
import { audienceSchema } from "@/lib/audience";
import { previewSmsAudience } from "@/lib/sms-audience";
import { estimateSmsCost, estimateSmsSegments, withinSmartSmsLimit } from "@/lib/sms-pricing";
import { getSmsBalance, smsConfig, smsReady } from "@/lib/sms";
import { normalizeNigeriaPhone } from "@/lib/sms-validation";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSmsStaffContext } from "@/lib/sms-auth";
import { fill } from "@/lib/template";

const inputSchema = z.object({
  audience: audienceSchema,
  body: z.string().trim().min(1).max(918),
  senderId: z.string().trim().min(1).max(14).refine((value) =>
    /^\d{1,14}$/.test(value) || /^[A-Za-z0-9]{1,11}$/.test(value),
  "Use 1-11 letters/digits or a numeric sender ID of up to 14 digits."),
  name: z.string().trim().max(100).optional(),
  idempotencyKey: z.string().trim().min(8).max(100),
  confirmed: z.literal(true),
});
function resolveMessages(body: string, recipients: Awaited<ReturnType<typeof previewSmsAudience>>["eligible"]) {
  return recipients.map((recipient) => ({ recipient, message: fill(body, recipient) }));
}

function getEstimatedUnitPrice(): number | null {
  const value = Number(process.env.SMS_ESTIMATED_UNIT_PRICE_NGN ?? "2.50");
  return Number.isFinite(value) && value >= 0 ? value : null;
}

export async function getSmsReadiness() {
  const context = await getSmsStaffContext();
  if (!context) return { authorized: false as const };
  const c = smsConfig();
  const estimatedUnitPrice = getEstimatedUnitPrice();
  let balance: Awaited<ReturnType<typeof getSmsBalance>> | null = null;
  if (smsReady()) balance = await getSmsBalance();
  return {
    authorized: true as const,
    enabled: c.enabled,
    testMode: c.testMode,
    configured: smsReady(),
    senderId: c.senderId,
    allowlistCount: c.allowlist.length,
    balance,
    maxRecipients: c.maxRecipients,
    sendsPerMinute: c.sendsPerMinute,
    maxConcurrentSends: c.maxConcurrentSends,
    rateLimitConfirmed: c.rateLimitConfirmed,
    workerConfigured: (process.env.SMS_WORKER_SECRET?.length ?? 0) >= 32,
    estimatedUnitPrice,
    estimatedPriceError: estimatedUnitPrice === null,
  };
}

export async function previewSmsAudienceAction(input: unknown) {
  const parsed = z.object({
    audience: audienceSchema,
    body: z.string().max(918).optional(),
  }).safeParse(input);
  if (!parsed.success) return { error: "Choose a valid SMS audience." };
  const context = await getSmsStaffContext();
  if (!context) return { error: "SMS access is restricted to designated SMS staff." };
  const { client: sb } = context;

  try {
    const preview = await previewSmsAudience(sb, parsed.data.audience);
    const body = parsed.data.body;
    const unitPrice = getEstimatedUnitPrice();
    if (unitPrice === null) throw new Error("SMS_ESTIMATED_UNIT_PRICE_NGN must be a non-negative number.");
    const messages = body === undefined ? [] : resolveMessages(body, preview.eligible);
    const estimatedSegments = body === undefined
      ? null
      : messages.reduce((sum, item) => sum + estimateSmsSegments(item.message).segments, 0);
    return {
      count: preview.count,
      missingPhone: preview.missingPhone,
      invalidPhone: preview.invalidPhone,
      optedOut: preview.optedOut,
      inactive: preview.inactive,
      noConsent: preview.noConsent,
      duplicatePhones: preview.duplicatePhones,
      overLimitCount: messages.filter((item) => !withinSmartSmsLimit(item.message)).length,
      estimatedSegments,
      estimatedCost: estimatedSegments === null ? null : estimateSmsCost(estimatedSegments, unitPrice),
      sample: preview.eligible[0] ? {
        name: preview.eligible[0].name,
        first_name: preview.eligible[0].first_name,
        last_name: preview.eligible[0].last_name,
        role: preview.eligible[0].role,
        matric_no: preview.eligible[0].matric_no,
        phone: preview.eligible[0].normalized_phone,
      } : null,
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not load SMS recipients." };
  }
}

export async function createSmsBroadcast(input: unknown) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the audience, sender ID, message and confirmation." };
  const context = await getSmsStaffContext();
  if (!context) return { error: "SMS access is restricted to designated SMS staff." };
  const { client: sb, user } = context;

  let preview;
  try {
    preview = await previewSmsAudience(sb, parsed.data.audience);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not load SMS recipients." };
  }

  const c = smsConfig();
  if (preview.count > c.maxRecipients) return { error: `This broadcast exceeds the configured limit of ${c.maxRecipients.toLocaleString()} recipients.` };
  if (!preview.count) return { error: "No eligible opted-in contacts with valid phone numbers were found." };

  if (c.testMode) {
    const allowlist = c.allowlist.map((phone) => {
      const normalized = normalizeNigeriaPhone(phone);
      return normalized.ok ? normalized.phone : "";
    }).filter(Boolean);
    const invalid = preview.eligible.filter((recipient) => !allowlist.includes(recipient.normalized_phone));
    if (invalid.length) return { error: `Test mode blocks ${invalid.length.toLocaleString()} recipient(s) not in SMS_TEST_ALLOWLIST.` };
  } else if (!c.enabled) {
    return { error: "Live SMS sending is disabled. Confirm the provider-approved rate limit and configure SMS_ENABLED=true before creating a live broadcast." };
  } else if (!smsReady()) {
    return { error: "SmartSMS is not configured." };
  }

  const unitPrice = getEstimatedUnitPrice();
  if (unitPrice === null) return { error: "SMS_ESTIMATED_UNIT_PRICE_NGN must be a non-negative number." };
  const resolvedMessages = resolveMessages(parsed.data.body, preview.eligible);
  const overLimitCount = resolvedMessages.filter((item) => !withinSmartSmsLimit(item.message)).length;
  if (overLimitCount) {
    return { error: `${overLimitCount.toLocaleString()} personalized message(s) exceed SmartSMS's 918-character limit. Shorten the template and try again.` };
  }
  const segments = resolvedMessages.reduce((sum, item) => sum + estimateSmsSegments(item.message).segments, 0);
  const estimatedCost = estimateSmsCost(segments, unitPrice);
  const mode = c.testMode ? "test" : "live";

  const recipients = resolvedMessages.map(({ recipient, message }) => ({
    stakeholder_id: recipient.id,
    recipient_phone: recipient.normalized_phone,
    message,
    segments: estimateSmsSegments(message).segments,
  }));
  const { data, error } = await createAdminClient().rpc("create_sms_broadcast_atomic", {
    p_created_by: user.id,
    p_name: parsed.data.name || null,
    p_body: parsed.data.body,
    p_audience: parsed.data.audience,
    p_sender_id: parsed.data.senderId,
    p_mode: mode,
    p_total_recipients: preview.count,
    p_estimated_segments: segments,
    p_estimated_cost_ngn: estimatedCost,
    p_idempotency_key: parsed.data.idempotencyKey,
    p_recipients: recipients,
  });
  if (error) return { error: error.message };
  const broadcast = data?.[0];
  if (!broadcast) return { error: "The database did not confirm SMS broadcast creation." };
  return {
    id: broadcast.broadcast_id,
    total: broadcast.total_recipients,
    segments: broadcast.estimated_segments,
    estimatedCost: Number(broadcast.estimated_cost_ngn),
    mode: broadcast.mode,
    status: broadcast.status,
    reused: broadcast.reused,
  };
}

export async function cancelSmsBroadcast(broadcastId: number) {
  const context = await getSmsStaffContext();
  if (!context) return { error: "SMS access is restricted to designated SMS staff." };
  const { client: sb } = context;
  const { data, error } = await sb.rpc("cancel_sms_broadcast", { p_broadcast_id: broadcastId });
  if (error) return { error: error.message };
  if (data !== true) return { error: "SMS broadcast was not found or is already finalized." };
  return { ok: true };
}
