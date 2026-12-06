import CancelSmsBroadcastButton from "@/components/CancelSmsBroadcastButton";
import { getSmsStaffContext } from "@/lib/sms-auth";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

type SP = { q?: string; status?: string; page?: string };
const PAGE_SIZE = 50;
const MAX_PAGE = 100_000;
const STATUS_FILTERS = new Set(["queued", "claimed", "sending", "submitted", "delivered", "dry_run", "skipped", "unknown", "failed", "cancelled"]);
const STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelled",
  delivered: "Delivered",
  dry_run: "Dry run",
  failed: "Failed",
  queued: "Queued",
  claimed: "Claimed",
  sending: "Sending",
  submitted: "Submitted",
  skipped: "Skipped",
  unknown: "Unknown outcome",
};

export default async function SmsLogs({ searchParams }: { searchParams: Promise<SP> }) {
  const context = await getSmsStaffContext();
  if (!context) notFound();
  const sp = await searchParams;
  const sb = context.client;
  const requestedPage = Number(sp.page);
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, MAX_PAGE) : 1;
  const offset = (page - 1) * PAGE_SIZE;
  const search = sp.q?.trim().slice(0, 100) ?? "";
  const status = sp.status && STATUS_FILTERS.has(sp.status) ? sp.status : "";
  const [broadcastResult, logResult] = await Promise.all([
    sb.from("sms_broadcasts")
      .select("id, name, mode, status, sender_id, total_recipients, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
    (async () => {
      let query = sb.from("sms_broadcast_logs")
        .select("id, created_at, recipient_phone, message, status, segments, client_reference, error_code, error_message, stakeholders(name, role)")
        .order("created_at", { ascending: false })
        .range(offset, offset + PAGE_SIZE);
      if (status) query = query.eq("status", status);
      if (search) {
        const term = search.replace(/[%,]/g, "");
        query = query.or(`recipient_phone.ilike.%${term}%,message.ilike.%${term}%`);
      }
      return query;
    })(),
  ]);
  if (broadcastResult.error) throw new Error(`Unable to load SMS broadcasts: ${broadcastResult.error.message}`);
  if (logResult.error) throw new Error(`Unable to load SMS logs: ${logResult.error.message}`);

  const broadcastRows = broadcastResult.data;
  const fetchedLogs = logResult.data ?? [];
  const hasNextPage = fetchedLogs.length > PAGE_SIZE;
  const logRows = fetchedLogs.slice(0, PAGE_SIZE);
  const firstResult = logRows.length ? offset + 1 : 0;
  const lastResult = offset + logRows.length;
  const pageHref = (nextPage: number) => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (status) params.set("status", status);
    if (nextPage > 1) params.set("page", String(nextPage));
    const query = params.toString();
    return `/sms-logs${query ? `?${query}` : ""}`;
  };

  return (
    <>
      <h1>SMS Broadcast History and Logs</h1>
      <p className="sub">Durable worker queue and submitted SMS outcomes. Accepted and delivered are separate statuses.</p>
      <form className="card" method="get">
        <label htmlFor="q" style={{ marginTop: 0 }}>Search phone or message</label>
        <input id="q" name="q" type="search" defaultValue={search} placeholder="Enter a phone number or message text" />
        <div className="row" style={{ marginTop: 12 }}>
          <select name="status" defaultValue={status || "all"} aria-label="Status" style={{ width: "auto" }}>
            <option value="all">All Status</option>
            <option value="queued">Queued</option>
            <option value="claimed">Claimed</option>
            <option value="sending">Sending</option>
            <option value="submitted">Submitted</option>
            <option value="delivered">Delivered</option>
            <option value="dry_run">Dry run</option>
            <option value="skipped">Skipped</option>
            <option value="unknown">Unknown outcome</option>
            <option value="failed">Failed</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <button className="btn pri">Apply filter</button>
          {(search || status) && <a className="btn" href="/sms-logs">Clear filters</a>}
        </div>
      </form>
      <div className="card">
        <h2>Broadcasts</h2>
        {(broadcastRows ?? []).map((broadcast: any) => (
          <div className="log" key={broadcast.id}>
            <div className="row sp">
              <strong>SMS #{broadcast.id}{broadcast.name ? ` - ${broadcast.name}` : ""}</strong>
              <strong className={broadcast.mode === "live" ? "ok" : "bad"}>{broadcast.mode}</strong>
            </div>
            <p className="muted">{new Date(broadcast.created_at).toLocaleString()} . {broadcast.status} . Sender: {broadcast.sender_id} . {broadcast.total_recipients} recipients</p>
            {["draft", "queued", "sending"].includes(broadcast.status) && (
              <CancelSmsBroadcastButton broadcastId={Number(broadcast.id)} />
            )}
          </div>
        ))}
        {!broadcastRows.length && <p className="muted">No SMS broadcasts yet.</p>}
      </div>
      <p className="muted">
        {logRows.length ? `Showing ${firstResult}-${lastResult} recipient logs${hasNextPage ? " (more results available)" : ""}.` : "No recipient logs match these filters."}
      </p>
      <div className="tbl">
        <table>
          <thead><tr><th>Time</th><th>Recipient</th><th>Phone</th><th>Status</th><th>Segments</th><th>Client reference</th><th>Message / Error</th></tr></thead>
          <tbody>
            {(logRows ?? []).map((log: any) => (
              <tr key={log.id}>
                <td data-label="Time" className="mono">{new Date(log.created_at).toLocaleString()}</td>
                <td data-label="Recipient">{log.stakeholders?.name ?? "Removed record"}</td>
                <td data-label="Phone" className="mono">{log.recipient_phone}</td>
                <td data-label="Status"><strong className={log.status === "failed" ? "bad" : log.status === "delivered" ? "ok" : "muted"}>{STATUS_LABELS[log.status] ?? log.status.replace(/_/g, " ")}</strong>{log.error_code && <div className="muted">{log.error_code}</div>}</td>
                <td data-label="Segments">{log.segments}</td>
                <td data-label="Client reference" className="mono">{log.client_reference ?? "-"}</td>
                <td data-label="Message" className="wrap">{log.error_message || log.message}</td>
              </tr>
            ))}
            {!logRows?.length && <tr><td colSpan={7} className="muted">No SMS records match.</td></tr>}
          </tbody>
        </table>
      </div>
      {(page > 1 || hasNextPage) && (
        <div className="row sp" role="navigation" aria-label="SMS log pages" style={{ marginTop: 16 }}>
          {page > 1 ? <a className="btn" href={pageHref(page - 1)}>Previous</a> : <span />}
          <span className="muted">Page {page}</span>
          {hasNextPage ? <a className="btn" href={pageHref(page + 1)}>Next</a> : <span />}
        </div>
      )}
    </>
  );
}
