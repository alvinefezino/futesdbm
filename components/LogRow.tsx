import { ROLE_LABEL, type Role } from "@/lib/types";

export type LogWithPerson = { id: number; status: string; subject: string | null; message: string; error: string | null; created_at: string; stakeholders: { name: string; role: Role; email: string; matric_no: string | null } | null };
export const stamp = (iso: string) => new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
export const Status = ({ s }: { s: string }) => <strong className={s === "failed" ? "bad" : s === "delivered" ? "ok" : "muted"}>{s === "failed" ? "Failed" : s === "delivered" ? "Delivered" : s === "sent" ? "Sent" : "Queued"}</strong>;

export default function LogRow({ l }: { l: LogWithPerson }) {
  return (
    <div className="log">
      <div className="row sp"><strong>{l.stakeholders?.name ?? "Removed record"}</strong><Status s={l.status} /></div>
      <div className="muted" style={{ fontSize: 14 }}>{l.stakeholders ? ROLE_LABEL[l.stakeholders.role] : "Unknown"} . {stamp(l.created_at)}</div>
      <p>{l.subject ? `${l.subject}: ` : ""}{l.message}</p>
    </div>
  );
}
