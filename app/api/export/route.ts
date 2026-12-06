import Papa from "papaparse";
import { createClient } from "@/lib/supabase/server";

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
  const type = new URL(req.url).searchParams.get("type") === "logs" ? "logs" : "contacts";
  const sb = await createClient();
  let rows: Record<string, unknown>[];
  if (type === "contacts") {
    rows = await all((a, b) => sb.from("stakeholders").select("first_name,last_name,role,matric_no,email,phone,active").order("id").range(a, b));
  } else {
    const data = await all((a, b) => sb.from("broadcast_logs").select("created_at,status,subject,message,error,stakeholders(name,email)").order("created_at", { ascending: false }).range(a, b));
    rows = data.map((r: any) => ({ created_at: r.created_at, recipient: r.stakeholders?.name ?? "", email: r.stakeholders?.email ?? "", status: r.status, subject: r.subject, message: r.message, error: r.error }));
  }
  return new Response(Papa.unparse(rows, { escapeFormulae: true }), { headers: { "Content-Type": "text/csv", "Content-Disposition": `attachment; filename="futes-${type}.csv"` } });
}
