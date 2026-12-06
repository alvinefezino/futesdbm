import Papa from "papaparse";
import { createClient } from "@/lib/supabase/server";
import { getSmsStaffContext } from "@/lib/sms-auth";
import { normalizeNigeriaPhone } from "@/lib/sms-validation";

// Supabase returns at most 1000 rows per request, so read in pages.
async function all(page: (from: number, to: number) => PromiseLike<{ data: any[] | null }>) {
  const out: any[] = [];
  for (let i = 0; ; i += 1000) {
    const { data } = await page(i, i + 999);
    if (!data?.length) break;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

export async function GET(req: Request) {
  const param = new URL(req.url).searchParams.get("type");
  const type = param === "logs" ? "logs" : param === "sms" ? "sms" : "contacts";
  const sb = await createClient();
  let rows: Record<string, unknown>[];
  if (type === "contacts") {
    rows = await all((a, b) => sb.from("stakeholders").select("first_name,last_name,role,matric_no,email,phone,active,opted_out,sms_consent_status,sms_opted_out").order("id").range(a, b));
  } else if (type === "sms") {
    // Opted-in, active, valid, de-duplicated numbers only. Restricted to SMS staff because it is a phone list.
    const ctx = await getSmsStaffContext();
    if (!ctx) return new Response("SMS access is restricted to designated SMS staff.", { status: 403 });
    const data = await all((a, b) => ctx.client.from("stakeholders").select("first_name,last_name,phone")
      .eq("active", true).eq("opted_out", false).eq("sms_opted_out", false).eq("sms_consent_status", "opted_in")
      .not("phone", "is", null).order("id").range(a, b));
    const seen = new Set<string>();
    rows = [];
    for (const r of data) {
      const n = normalizeNigeriaPhone(String(r.phone));
      if (!n.ok || seen.has(n.phone)) continue;
      seen.add(n.phone);
      rows.push({ first_name: r.first_name, last_name: r.last_name, phone: n.phone });
    }
  } else {
    const data = await all((a, b) => sb.from("broadcast_logs").select("created_at,status,subject,message,error,stakeholders(name,email)").order("created_at", { ascending: false }).range(a, b));
    rows = data.map((r: any) => ({ created_at: r.created_at, recipient: r.stakeholders?.name ?? "", email: r.stakeholders?.email ?? "", status: r.status, subject: r.subject, message: r.message, error: r.error }));
  }
  return new Response(Papa.unparse(rows, { escapeFormulae: true }), { headers: { "Content-Type": "text/csv", "Content-Disposition": `attachment; filename="futes-${type}.csv"` } });
}
