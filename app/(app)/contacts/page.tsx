import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import RemoveButton from "@/components/RemoveButton";
import { importCsv, toggleActive } from "@/actions/stakeholders";
import { ROLE_LABEL, type Stakeholder } from "@/lib/types";

export const dynamic = "force-dynamic";
type SP = { q?: string; role?: string; status?: string; imported?: string; skipped?: string; error?: string };

export default async function Contacts({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const sb = await createClient();
  let q = sb.from("stakeholders").select("*").order("id", { ascending: false });
  if (sp.role && sp.role !== "all") q = q.eq("role", sp.role);
  if (sp.status === "active") q = q.eq("active", true);
  if (sp.status === "inactive") q = q.eq("active", false);
  if (sp.q) { const t = sp.q.replace(/[,()%]/g, ""); q = q.or(`first_name.ilike.%${t}%,last_name.ilike.%${t}%,matric_no.ilike.%${t}%,email.ilike.%${t}%`); }
  const [{ data }, { count }] = await Promise.all([q, sb.from("stakeholders").select("*", { count: "exact", head: true })]);
  const rows = (data ?? []) as Stakeholder[];

  return (
    <>
      <h1>Contacts Directory (futes.edu.ng)</h1>
      <p className="sub">Relational registry of FUTES students, endowment donors, and governing dignitaries.</p>
      {sp.imported && <p role="status" className="ok">{sp.imported} records imported{Number(sp.skipped) ? `, ${sp.skipped} skipped (missing or invalid fields)` : ""}.</p>}
      {sp.error && <p role="alert" className="bad">{sp.error}</p>}
      <div className="row" style={{ marginBottom: 16 }}>
        <form action={importCsv} className="row">
          <input type="file" name="file" accept=".csv" aria-label="CSV file to import" required />
          <button className="btn">Import CSV</button>
        </form>
        <a className="btn" href="/api/export?type=contacts">Export CSV</a>
        <Link className="btn pri" href="/contacts/new">Add Stakeholder</Link>
      </div>
      <p className="muted" style={{ marginTop: -8 }}>CSV columns: first_name, last_name, role (student, donor or dignitary), matric_no, email, phone, active.</p>
      <form className="card" method="get">
        <label htmlFor="q" style={{ marginTop: 0 }}>Search</label>
        <input id="q" type="search" name="q" defaultValue={sp.q} placeholder="Search by name, matric number, or email" />
        <div className="row" style={{ marginTop: 12 }}>
          <select name="role" defaultValue={sp.role ?? "all"} aria-label="Category" style={{ width: "auto" }}>
            <option value="all">All Roles</option><option value="student">Students</option><option value="donor">Donors</option><option value="dignitary">Dignitaries</option>
          </select>
          <select name="status" defaultValue={sp.status ?? "all"} aria-label="Status" style={{ width: "auto" }}>
            <option value="all">All</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
          <button className="btn pri">Apply filters</button>
        </div>
      </form>
      <p className="muted">Showing <strong style={{ color: "var(--text)" }}>{rows.length}</strong> of <strong style={{ color: "var(--text)" }}>{count ?? 0}</strong> stakeholders</p>
      <div className="tbl">
        <table>
          <thead><tr><th>ID</th><th>Name</th><th>Matric No.</th><th>Category</th><th>Email</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td data-label="ID" className="muted">#{c.id}</td>
                <td data-label="Name"><strong>{c.name}</strong></td>
                <td data-label="Matric No." className="mono">{c.matric_no || "-"}</td>
                <td data-label="Category">{ROLE_LABEL[c.role]}</td>
                <td data-label="Email" className="mono">{c.email}</td>
                <td data-label="Status">
                  <form action={toggleActive}>
                    <input type="hidden" name="id" value={c.id} /><input type="hidden" name="next" value={String(!c.active)} />
                    <button className="btn" aria-label={`${c.active ? "Deactivate" : "Activate"} ${c.name}`}>{c.active ? "Active" : "Inactive"}</button>
                  </form>
                </td>
                <td data-label="Action"><RemoveButton id={c.id} name={c.name} /></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="muted">{count ? "No stakeholders match. Clear the filters or add a record." : "No stakeholders yet. Use Add Stakeholder to create the first record."}</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
