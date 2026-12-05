import { createClient } from "@/lib/supabase/server";
import { Status, stamp, type LogWithPerson } from "@/components/LogRow";
import { ROLE_LABEL } from "@/lib/types";

export const dynamic = "force-dynamic";
type SP = { q?: string; status?: string };

export default async function Logs({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const sb = await createClient();
  let q = sb.from("broadcast_logs").select("*, stakeholders(name, role, email, matric_no)").order("created_at", { ascending: false }).limit(500);
  if (sp.status === "delivered" || sp.status === "failed" || sp.status === "sent") q = q.eq("status", sp.status);
  if (sp.q) { const t = sp.q.replace(/[%,]/g, ""); q = q.or(`subject.ilike.%${t}%,message.ilike.%${t}%`); }
  const { data } = await q;
  const rows = (data ?? []) as LogWithPerson[];
  const d = rows.filter((r) => r.status === "delivered").length, f = rows.filter((r) => r.status === "failed").length;

  return (
    <>
      <h1>Delivery Logs and Transmission History</h1>
      <p className="sub">Chronological email logs for all futes.edu.ng broadcasts.</p>
      <div className="row" style={{ marginBottom: 16 }}><a className="btn" href="/logs">Refresh</a><a className="btn" href="/api/export?type=logs">Export Log CSV</a></div>
      <form className="card" method="get">
        <label htmlFor="q" style={{ marginTop: 0 }}>Search</label>
        <input id="q" type="search" name="q" defaultValue={sp.q} placeholder="Search subject or message" />
        <div className="row" style={{ marginTop: 12 }}>
          <select name="status" defaultValue={sp.status ?? "all"} aria-label="Status" style={{ width: "auto" }}><option value="all">All Status</option><option value="delivered">Delivered</option><option value="sent">Sent</option><option value="failed">Failed</option></select>
          <button className="btn pri">Apply filter</button>
        </div>
      </form>
      <p className="muted">Showing <strong style={{ color: "var(--text)" }}>{rows.length}</strong> records . <span className="ok">{d} delivered</span> . <span className="bad">{f} failed</span></p>
      <div className="tbl">
        <table>
          <thead><tr><th>Timestamp</th><th>Recipient</th><th>Category</th><th>Status</th><th>Subject and message</th></tr></thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id}>
                <td data-label="Time" className="mono">{stamp(l.created_at)}</td>
                <td data-label="Recipient"><strong>{l.stakeholders?.name ?? "Removed record"}</strong><br /><span className="mono muted">{l.stakeholders?.email}</span></td>
                <td data-label="Category">{l.stakeholders ? ROLE_LABEL[l.stakeholders.role] : ""}</td>
                <td data-label="Status"><Status s={l.status} />{l.error && <div className="muted" style={{ fontSize: 14 }}>{l.error}</div>}</td>
                <td data-label="Message" className="wrap">{l.subject ? <strong>{l.subject}<br /></strong> : null}{l.message}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="muted">No records match.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
