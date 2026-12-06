import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import ContactsTable from "@/components/ContactsTable";
import { applySearch } from "@/lib/audience";
import { getSmsStaffContext } from "@/lib/sms-auth";
import { ROLES, ROLE_PLURAL, type Stakeholder } from "@/lib/types";

export const dynamic = "force-dynamic";
const PAGE = 50;
type SP = { q?: string; role?: string; status?: string; page?: string };

export default async function Contacts({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const sb = await createClient();
  const smsStaff = !!(await getSmsStaffContext());
  let q = sb.from("stakeholders").select("*", { count: "exact" }).order("id", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  if (sp.role && sp.role !== "all") q = q.eq("role", sp.role);
  if (sp.status === "active") q = q.eq("active", true);
  if (sp.status === "inactive") q = q.eq("active", false);
  if (sp.q) q = applySearch(q, sp.q);
  const roleCount = (r?: string) => sb.from("stakeholders").select("*", { count: "exact", head: true }).match(r ? { role: r } : {});
  const [{ data, count }, ...rc] = await Promise.all([q, roleCount(), ...ROLES.map((r) => roleCount(r))]);
  const rows = (data ?? []) as Stakeholder[];
  const total = count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const params = (o: { role?: string; page?: number } = {}) => {
    const u = new URLSearchParams();
    if (sp.q) u.set("q", sp.q);
    const role = "role" in o ? o.role : sp.role;
    if (role && role !== "all") u.set("role", role);
    if (sp.status && sp.status !== "all") u.set("status", sp.status);
    if (o.page && o.page > 1) u.set("page", String(o.page));
    return u.toString();
  };
  const href = (p: number) => `/contacts?${params({ page: p })}`;
  const filtered = !!(sp.q || (sp.role && sp.role !== "all") || (sp.status && sp.status !== "all"));
  const chips: [string, string, number][] = [["all", "All", rc[0].count ?? 0], ...ROLES.map((r, i) => [r, ROLE_PLURAL[r], rc[i + 1].count ?? 0] as [string, string, number])];

  return (
    <>
      <h1>Contacts Directory (futes.edu.ng)</h1>
      <p className="sub">Relational registry of FUTES students, donors, and prospects.</p>
      <div className="row" style={{ marginBottom: 16 }}>
        <Link className="btn" href="/contacts/import">Import from Excel or CSV</Link>
        <a className="btn" href="/api/export?type=contacts">Export CSV</a>
        {smsStaff && <a className="btn" href="/api/export?type=sms">Export SMS list</a>}
        <Link className="btn pri" href="/contacts/new">Add Stakeholder</Link>
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        {chips.map(([k, label, n]) => (
          <Link key={k} className="opt" href={`/contacts?${params({ role: k })}`} aria-current={(sp.role ?? "all") === k ? "true" : undefined}>{label} <small style={{ display: "inline", opacity: 0.75 }}>{n.toLocaleString()}</small></Link>
        ))}
      </div>
      <form className="card" method="get">
        <label htmlFor="q" style={{ marginTop: 0 }}>Search</label>
        <input id="q" type="search" name="q" defaultValue={sp.q} placeholder="Search by name, matric number, or email" />
        <div className="row" style={{ marginTop: 12 }}>
          <select name="role" defaultValue={sp.role ?? "all"} aria-label="Category" style={{ width: "auto" }}>
            <option value="all">All Roles</option><option value="student">Students</option><option value="donor">Donors</option><option value="prospect">Prospects</option>
          </select>
          <select name="status" defaultValue={sp.status ?? "all"} aria-label="Status" style={{ width: "auto" }}>
            <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
          <button className="btn pri">Apply filters</button>
        </div>
      </form>
      <p className="muted">{total ? <>Showing <strong style={{ color: "var(--text)" }}>{(page - 1) * PAGE + 1}-{(page - 1) * PAGE + rows.length}</strong> of <strong style={{ color: "var(--text)" }}>{total.toLocaleString()}</strong> stakeholders</> : "No stakeholders"}</p>
      {total > 0 && (
        <div className="card row sp">
          <span>{filtered ? <>Send an email to all <strong>{total.toLocaleString()}</strong> people matching this search</> : "Or tick people below to email only them"}</span>
          <Link className="btn pri" href={filtered ? `/compose?${params()}` : "/compose"}>{filtered ? `Email all ${total.toLocaleString()} matching` : "Email everyone"}</Link>
        </div>
      )}
      <ContactsTable rows={rows} smsStaff={smsStaff} emptyText="No stakeholders match. Clear the filters, add a record, or import an Excel file." />
      {pages > 1 && (
        <div className="row sp" style={{ marginTop: 16 }}>
          {page > 1 ? <Link className="btn" href={href(page - 1)}>Previous</Link> : <span />}
          <span className="muted">Page {page} of {pages.toLocaleString()}</span>
          {page < pages ? <Link className="btn" href={href(page + 1)}>Next</Link> : <span />}
        </div>
      )}
    </>
  );
}
