import CancelSmsBroadcastButton from "@/components/CancelSmsBroadcastButton";
import { getSmsStaffContext } from "@/lib/sms-auth";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

type SP = { q?: string; status?: string };

export default async function SmsLogs({ searchParams }: { searchParams: Promise<SP> }) {
  const context = await getSmsStaffContext();
  if (!context) notFound();
  const sp = await searchParams;
  const sb = context.client;
  let broadcasts = sb.from("sms_broadcasts").select("*").order("created_at", { ascending: false }).limit(100);
  const { data: broadcastRows } = await broadcasts;

  let logs = sb.from("sms_broadcast_logs")
    .select("*, stakeholders(name, role, phone)")
    .order("created_at", { ascending: false })
    .limit(500);
  if (sp.status && sp.status !== "all") logs = logs.eq("status", sp.status);
  if (sp.q) {
    const term = sp.q.replace(/[%,]/g, "");
    logs = logs.or(`recipient_phone.ilike.%${term}%,message.ilike.%${term}%`);
  }
  const { data: logRows } = await logs;

  return (
    <>
      <h1>SMS Broadcast History and Logs</h1>
      <p className="sub">Durable worker queue and submitted SMS outcomes. Accepted and delivered are separate statuses.</p>
      <form className="card" method="get">
        <label htmlFor="q" style={{ marginTop: 0 }}>Search phone or message</label>
        <input id="q" name="q" type="search" defaultValue={sp.q} />
        <div className="row" style={{ marginTop: 12 }}>
          <select name="status" defaultValue={sp.status ?? "all"} aria-label="Status" style={{ width: "auto" }}>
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
        {!broadcastRows?.length && <p className="muted">No SMS broadcasts yet.</p>}
      </div>
      <div className="tbl">
        <table>
          <thead><tr><th>Time</th><th>Recipient</th><th>Phone</th><th>Status</th><th>Segments</th><th>Client reference</th><th>Message / Error</th></tr></thead>
          <tbody>
            {(logRows ?? []).map((log: any) => (
              <tr key={log.id}>
                <td data-label="Time" className="mono">{new Date(log.created_at).toLocaleString()}</td>
                <td data-label="Recipient">{log.stakeholders?.name ?? "Removed record"}</td>
                <td data-label="Phone" className="mono">{log.recipient_phone}</td>
                <td data-label="Status"><strong className={log.status === "failed" ? "bad" : log.status === "delivered" ? "ok" : "muted"}>{log.status}</strong>{log.error_code && <div className="muted">{log.error_code}</div>}</td>
                <td data-label="Segments">{log.segments}</td>
                <td data-label="Client reference" className="mono">{log.client_reference ?? "-"}</td>
                <td data-label="Message" className="wrap">{log.error_message || log.message}</td>
              </tr>
            ))}
            {!logRows?.length && <tr><td colSpan={7} className="muted">No SMS records match.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
