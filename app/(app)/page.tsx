import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import LogRow, { type LogWithPerson } from "@/components/LogRow";
import { ROLES, ROLE_PLURAL, type Role } from "@/lib/types";

export const dynamic = "force-dynamic";
const COLOR: Record<Role, string> = { student: "#0f766e", donor: "#b45309", prospect: "#6b7280" };
const NOTE: Record<Role, string> = {
  student: "scholars . Matriculation, exam timetables, hostel notices",
  donor: "benefactors and alumni . Endowments, lab sponsorships, galas",
  prospect: "future students and leads . Admission notices, open days",
};

export default async function Overview() {
  const sb = await createClient();
  const cnt = async (table: "stakeholders" | "broadcast_logs", f?: (q: any) => any) => {
    let q: any = sb.from(table).select("*", { count: "exact", head: true });
    if (f) q = f(q);
    return (await q).count ?? 0;
  };
  const [total, active, byRole, activeByRole, logTotal, delivered, failed, { data: recent }] = await Promise.all([
    cnt("stakeholders"),
    cnt("stakeholders", (q) => q.eq("active", true)),
    Promise.all(ROLES.map((r) => cnt("stakeholders", (q) => q.eq("role", r)))),
    Promise.all(ROLES.map((r) => cnt("stakeholders", (q) => q.eq("role", r).eq("active", true)))),
    cnt("broadcast_logs"),
    cnt("broadcast_logs", (q) => q.eq("status", "delivered")),
    cnt("broadcast_logs", (q) => q.eq("status", "failed")),
    sb.from("broadcast_logs").select("*, stakeholders(name, role, email, matric_no)").order("created_at", { ascending: false }).limit(6),
  ]);
  const n = (i: number) => byRole[i];
  const rate = logTotal ? Math.round(((logTotal - failed) / logTotal) * 100) : 0;
  const f = (x: number) => x.toLocaleString();

  return (
    <>
      <div className="eyebrow">Institutional Communications Directorate</div>
      <h1>FUTES Stakeholder DBMS and Broadcast Console</h1>
      <p className="sub">Directory records, audience segmentation, and live email delivery tracking.</p>
      <div className="row" style={{ marginBottom: 24 }}>
        <Link className="btn pri" href="/compose">Launch Broadcast Campaign</Link>
        <Link className="btn" href="/contacts/import">Import from Excel or CSV</Link>
      </div>
      <div className="grid stats">
        <div className="card"><span className="muted">Total Stakeholders</span><div className="num">{f(total)}</div><span className="ok">{f(active)} active</span> . <span className="muted">{f(total - active)} inactive</span></div>
        {ROLES.map((r, i) => (
          <div className="card" key={r}><span className="muted">{ROLE_PLURAL[r]}</span><div className="num">{f(n(i))}</div><span className="muted">{total ? Math.round((n(i) / total) * 100) : 0}% of directory</span></div>
        ))}
      </div>
      <div className="dash">
        <div>
          <div className="card">
            <h2>Campaign Broadcast Statistics</h2>
            <p className="sub">Aggregated email delivery metrics</p>
            <div className="row" style={{ gap: 24 }}>
              <span className="muted">Total Dispatched: <strong style={{ color: "var(--text)" }}>{f(logTotal)}</strong></span>
              <span className="muted">Delivered: <strong style={{ color: "var(--text)" }}>{f(delivered)}</strong></span>
              <span className="muted">Failed: <strong style={{ color: "var(--text)" }}>{f(failed)}</strong></span>
              <span className="muted">Success Rate: <strong className="ok">{rate}%</strong></span>
            </div>
            <div className="row sp" style={{ marginTop: 16 }}><span className="muted">Stakeholder Distribution</span><span className="muted">{f(total)} verified records</span></div>
            <div className="dist" role="img" aria-label="Stakeholder distribution">{total > 0 && ROLES.map((r, i) => <i key={r} style={{ width: `${(n(i) / total) * 100}%`, background: COLOR[r] }} />)}</div>
            <div className="row" style={{ gap: 16 }}>{ROLES.map((r, i) => <span key={r}><span className="dot" style={{ background: COLOR[r] }} />{ROLE_PLURAL[r]} ({f(n(i))})</span>)}</div>
          </div>
          <div className="card">
            <h2>Audience Quick Broadcast</h2>
            <p className="sub">Launch targeted campaigns by stakeholder segment with pre-filtered audiences.</p>
            <div className="quick">
              {ROLES.map((r, i) => (
                <Link key={r} className="btn block" href={`/compose?segment=${r}`}><span><strong>Broadcast to {ROLE_PLURAL[r]}</strong><br /><span className="muted">{f(activeByRole[i])} active {NOTE[r]}</span></span></Link>
              ))}
              <Link className="btn block" href="/compose?segment=all"><span><strong>All-University Broadcast (futes.edu.ng)</strong><br /><span className="muted">{f(active)} total active institutional stakeholders</span></span></Link>
            </div>
          </div>
        </div>
        <div>
          <div className="card">
            <div className="row sp"><div><h2>Recent Transmission Logs</h2><span className="muted">Live dispatch status and recipient delivery audits</span></div><Link className="btn" href="/logs">View all logs</Link></div>
            <div style={{ marginTop: 8 }}>{((recent ?? []) as LogWithPerson[]).map((l) => <LogRow key={l.id} l={l} />)}{!recent?.length && <p className="muted">No broadcasts yet. Send your first one from Compose.</p>}</div>
          </div>
        </div>
      </div>
    </>
  );
}
