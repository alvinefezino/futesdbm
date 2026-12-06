import { ROLE_LABEL, type Role } from "@/lib/types";

export type LogWithPerson = { id: number; status: string; subject: string | null; message: string; error: string | null; created_at: string; stakeholders: { name: string; role: Role; email: string; matric_no: string | null } | null };
export const stamp = (iso: string) => new Date(iso).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" });
const STATUS_LABELS: Record<string, string> = {
  cancelled: "Cancelled",
  delivered: "Delivered",
  dry_run: "Dry run",
  failed: "Failed",
  queued: "Queued",
  sent: "Sent",
  skipped: "Skipped",
  submitted: "Submitted",
  unknown: "Unknown outcome",
};
export const Status = ({ s }: { s: string }) => {
  const label = STATUS_LABELS[s] ?? s.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  return <strong className={s === "failed" ? "bad" : s === "delivered" ? "ok" : "muted"}>{label}</strong>;
};

export default function LogRow({ l }: { l: LogWithPerson }) {
  return (
    <div className="log">
      <div className="row sp"><strong>{l.stakeholders?.name ?? "Removed record"}</strong><Status s={l.status} /></div>
      <div className="muted" style={{ fontSize: 14 }}>{l.stakeholders ? ROLE_LABEL[l.stakeholders.role] : "Unknown"} . {stamp(l.created_at)}</div>
      <p>{l.subject ? `${l.subject}: ` : ""}{l.message}</p>
    </div>
  );
}
