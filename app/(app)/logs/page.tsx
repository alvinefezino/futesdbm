import { createClient } from "@/lib/supabase/server";
import { Status, stamp, type LogWithPerson } from "@/components/LogRow";
import { ROLE_LABEL } from "@/lib/types";

export const dynamic = "force-dynamic";
type SP = { q?: string; status?: string; page?: string };
const PAGE_SIZE = 50;
const MAX_PAGE = 100_000;
const STATUS_FILTERS = new Set(["delivered", "failed", "sent"]);

export default async function Logs({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const sb = await createClient();
  const requestedPage = Number(sp.page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, MAX_PAGE) : 1;
  const offset = (page - 1) * PAGE_SIZE;
  const search = sp.q?.trim().slice(0, 100) ?? "";
  const status = sp.status && STATUS_FILTERS.has(sp.status) ? sp.status : "";
  let query = sb.from("broadcast_logs")
    .select("id, status, subject, message, error, created_at, stakeholders(name, role, email, matric_no)")
    .order("created_at", { ascending: false })
    .range(offset, offset + PAGE_SIZE);
  if (status) query = query.eq("status", status);
  if (search) {
    const term = search.replace(/[%,]/g, "");
    query = query.or(`subject.ilike.%${term}%,message.ilike.%${term}%`);
  }
  const { data, error } = await query;
  if (error) throw new Error(`Unable to load email logs: ${error.message}`);
  const fetchedRows = data ?? [];
  const hasNextPage = fetchedRows.length > PAGE_SIZE;
  const rows: LogWithPerson[] = fetchedRows.slice(0, PAGE_SIZE).map((row) => ({
    ...row,
    stakeholders: Array.isArray(row.stakeholders) ? row.stakeholders[0] ?? null : row.stakeholders,
  }));
  const firstResult = rows.length ? offset + 1 : 0;
  const lastResult = offset + rows.length;
  const d = rows.filter((r) => r.status === "delivered").length, f = rows.filter((r) => r.status === "failed").length;
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (status) params.set("status", status);
    if (nextPage > 1) params.set("page", String(nextPage));
    const query = params.toString();
    return `/logs${query ? `?${query}` : ""}`;
  };

  return (
    <>
      <h1>Delivery Logs and Transmission History</h1>
      <p className="sub">Chronological email logs for all futes.edu.ng broadcasts.</p>
      <div className="row" style={{ marginBottom: 16 }}><a className="btn" href={pageHref(page)}>Refresh</a><a className="btn" href="/api/export?type=logs">Export Log CSV</a></div>
      <form className="card" method="get">
        <label htmlFor="q" style={{ marginTop: 0 }}>Search</label>
        <input id="q" type="search" name="q" defaultValue={search} placeholder="Search subject or message" />
        <div className="row" style={{ marginTop: 12 }}>
          <select name="status" defaultValue={status || "all"} aria-label="Status" style={{ width: "auto" }}><option value="all">All Status</option><option value="delivered">Delivered</option><option value="sent">Sent</option><option value="failed">Failed</option></select>
          <button className="btn pri">Apply filter</button>
          {(search || status) && <a className="btn" href="/logs">Clear filters</a>}
        </div>
      </form>
      <p className="muted">
        Showing <strong style={{ color: "var(--text)" }}>{firstResult}-{lastResult}</strong> records{hasNextPage ? " (more results available)" : ""} . <span className="ok">{d} delivered on this page</span> . <span className="bad">{f} failed on this page</span>
      </p>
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
      {(page > 1 || hasNextPage) && (
        <div className="row sp" role="navigation" aria-label="Email log pages" style={{ marginTop: 16 }}>
          {page > 1 ? <a className="btn" href={pageHref(page - 1)}>Previous</a> : <span />}
          <span className="muted">Page {page}</span>
          {hasNextPage ? <a className="btn" href={pageHref(page + 1)}>Next</a> : <span />}
        </div>
      )}
    </>
  );
}
