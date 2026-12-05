export type NormalizedPhone = { ok: true; phone: string } | { ok: false; reason: string };

export function normalizeNigeriaPhone(input: string): NormalizedPhone {
  const raw = String(input ?? "").trim();
  if (!raw) return { ok: false, reason: "Phone number is missing" };
  if (!/^[\d+().\s-]+$/.test(raw)) return { ok: false, reason: "Invalid phone format" };

  let digits = raw.replace(/[().\s-]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);

  if (!/^\d+$/.test(digits)) return { ok: false, reason: "Invalid phone format" };

  if (/^234[7-9]\d{9}$/.test(digits)) return { ok: true, phone: digits };
  if (/^0[7-9]\d{9}$/.test(digits)) return { ok: true, phone: "234" + digits.slice(1) };

  return { ok: false, reason: "Use a Nigerian mobile number such as 08012345678 or +2348012345678" };
}
