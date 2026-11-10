import Papa from "papaparse";
import { createClient } from "@/lib/supabase/server";

export async function GET(req: Request) {
  const type = new URL(req.url).searchParams.get("type") === "logs" ? "logs" : "contacts";
  const sb = await createClient();
  let rows: Record<string, unknown>[] = [];
  if (type === "contacts") {
    const { data } = await sb.from("stakeholders").select("first_name,last_name,role,matric_no,email,phone,active").order("id");
    rows = data ?? [];
  } else {
    const { data } = await sb.from("broadcast_logs").select("created_at,status,subject,message,error,stakeholders(name,email)").order("created_at", { ascending: false });
    rows = (data ?? []).map((r: any) => ({ created_at: r.created_at, recipient: r.stakeholders?.name ?? "", email: r.stakeholders?.email ?? "", status: r.status, subject: r.subject, message: r.message, error: r.error }));
  }
  return new Response(Papa.unparse(rows), { headers: { "Content-Type": "text/csv", "Content-Disposition": `attachment; filename="futes-${type}.csv"` } });
}
