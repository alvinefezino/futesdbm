import type { SupabaseClient } from "@supabase/supabase-js";
import { applySearch, type Audience } from "./audience";
import { normalizeNigeriaPhone } from "./sms-validation";
import type { Stakeholder } from "./types";

export type SmsRecipient = Stakeholder & { normalized_phone: string };
export type SmsAudiencePreview = {
  eligible: SmsRecipient[];
  count: number;
  missingPhone: number;
  invalidPhone: number;
  optedOut: number;
  inactive: number;
  noConsent: number;
  duplicatePhones: number;
};

export async function previewSmsAudience(sb: SupabaseClient, audience: Audience): Promise<SmsAudiencePreview> {
  const out: SmsRecipient[] = [];
  let missingPhone = 0;
  let invalidPhone = 0;
  let optedOut = 0;
  let inactive = 0;
  let noConsent = 0;
  const seen = new Set<string>();
  let duplicatePhones = 0;

  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    let q: any = sb.from("stakeholders")
      .select("id,first_name,last_name,name,role,matric_no,phone,active,opted_out,sms_opted_out,sms_consent_status")
      .order("id");
    if (audience.kind === "segment") {
      if (audience.segment !== "all") q = q.eq("role", audience.segment);
    } else if (audience.kind === "ids") {
      q = q.in("id", audience.ids);
    } else {
      if (audience.role) q = q.eq("role", audience.role);
      if (audience.status) q = q.eq("active", audience.status === "active");
      if (audience.q) q = applySearch(q, audience.q);
    }

    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < 1000) break;
  }

  for (const row of rows) {
    if (!row.active) inactive++;
    const allowInactive =
      (audience.kind === "segment" && !audience.excludeInactive) ||
      (audience.kind === "filter" && audience.status === "inactive");
    if (!row.active && !allowInactive) continue;

    if (row.opted_out === true || row.sms_opted_out === true) {
      optedOut++;
      continue;
    }
    if (row.sms_consent_status && row.sms_consent_status !== "opted_in") {
      noConsent++;
      continue;
    }
    if (!row.sms_consent_status) {
      noConsent++;
      continue;
    }

    const raw = String(row.phone ?? "").trim();
    if (!raw) {
      missingPhone++;
      continue;
    }
    const normalized = normalizeNigeriaPhone(raw);
    if (!normalized.ok) {
      invalidPhone++;
      continue;
    }
    if (seen.has(normalized.phone)) {
      duplicatePhones++;
      continue;
    }
    seen.add(normalized.phone);
    out.push({ ...(row as Stakeholder), normalized_phone: normalized.phone });
  }

  return { eligible: out, count: out.length, missingPhone, invalidPhone, optedOut, inactive, noConsent, duplicatePhones };
}
