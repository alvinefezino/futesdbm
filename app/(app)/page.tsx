import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import LogRow, { type LogWithPerson } from "@/components/LogRow";
import { ROLE_PLURAL, type Role, type Stakeholder } from "@/lib/types";

export const dynamic = "force-dynamic";
const COLOR: Record<Role, string> = { student: "#0f766e", donor: "#b45309", dignitary: "#6b7280" };
const ROLES: Role[] = ["student", "donor", "dignitary"];

export default async function Overview() {
  const sb = await createClient();
  const count = async (f?: (q: any) => any) => {
    let q = sb.from("broadcast_logs").select("*", { count: "exact", head: true });
    if (f) q = f(q);
    return (await q).count ?? 0;
  };
  const [{ data }, total, delivered, failedCount, { data: recent }] = await Promise.all([
    sb.from("stakeholders").select("*"),
    count(), count((q) => q.eq("status", "delivered")), count((q) => q.eq("status", "failed")),
    sb.from("broadcast_logs").select("*, stakeholders(name, role, email, matric_no)").order("created_at", { ascending: false }).limit(6),
  ]);
  const people = (data ?? []) as Stakeholder[];
  const n = people.length, active = people.filter((p) => p.active).length;
  const of = (r: Role) => people.filter((p) => p.role === r);
  const rate = total ? Math.round(((total - failedCount) / total) * 100) : 0;
  const quick = (seg: string, title: string, note: string) => (
    <Link className="btn block" href={`/compose?segment=${seg}`}><span><strong>{title}</strong><br /><span className="muted">{note}</span></span></Link>
  );

  return (
    <>
      <div className="eyebrow">Institutional Communications Directorate</div>
      <h1>FUTES Stakeholder DBMS and Broadcast Console</h1>
      <p className="sub">Directory records, audience segmentation, and live email delivery tracking.</p>
      <Link className="btn pri" href="/compose" style={{ marginBottom: 24 }}>Launch Broadcast Campaign</Link>
      <div className="grid stats" style={{ marginTop: 24 }}>
        <div className="card"><span className="muted">Total Stakeholders</span><div className="num">{n}</div><span className="ok">{active} active</span> . <span className="muted">{n - active} inactive</span></div>
        {ROLES.map((r) => (
          <div className="card" key={r}><span className="muted">{ROLE_PLURAL[r]}</span><div className="num">{of(r).length}</div><span className="muted">{n ? Math.round((of(r).length / n) * 100) : 0}% of directory</span></div>
        ))}
      </div>
      <div className="dash">
      <div>
      <div className="card">
        <h2>Campaign Broadcast Statistics</h2>
        <p className="sub">Aggregated email delivery metrics</p>
        <div className="row" style={{ gap: 24 }}>
          <span className="muted">Total Dispatched: <strong style={{ color: "var(--text)" }}>{total}</strong></span>
          <span className="muted">Delivered: <strong style={{ color: "var(--text)" }}>{delivered}</strong></span>
          <span className="muted">Failed: <strong style={{ color: "var(--text)" }}>{failedCount}</strong></span>
          <span className="muted">Success Rate: <strong className="ok">{rate}%</strong></span>
        </div>
        <div className="row sp" style={{ marginTop: 16 }}><span className="muted">Stakeholder Distribution</span><span className="muted">{n} verified records</span></div>
        <div className="bar" role="img" aria-label="Stakeholder distribution">{n > 0 && ROLES.map((r) => <i key={r} style={{ width: `${(of(r).length / n) * 100}%`, background: COLOR[r] }} />)}</div>
        <div className="row" style={{ gap: 16 }}>{ROLES.map((r) => <span key={r}><span className="dot" style={{ background: COLOR[r] }} />{ROLE_PLURAL[r]} ({of(r).length})</span>)}</div>
      </div>
      <div className="card">
        <h2>Audience Quick Broadcast</h2>
        <p className="sub">Launch targeted campaigns by stakeholder segment with pre-filtered audiences.</p>
        <div className="quick">
        {quick("student", "Broadcast to Students", `${of("student").filter((p) => p.active).length} active scholars . Matriculation, exam timetables, hostel notices`)}
        {quick("donor", "Broadcast to Donors", `${of("donor").filter((p) => p.active).length} benefactors and alumni . Endowments, lab sponsorships, galas`)}
        {quick("dignitary", "Broadcast to Dignitaries", `${of("dignitary").filter((p) => p.active).length} officials . Council resolutions, convocation VIP briefings`)}
        {quick("all", "All-University Broadcast (futes.edu.ng)", `${active} total active institutional stakeholders`)}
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
