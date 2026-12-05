import SMSComposer from "@/components/SMSComposer";
import type { Audience } from "@/lib/audience";
import { ROLES, type Role } from "@/lib/types";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSmsStaffContext } from "@/lib/sms-auth";

type SP = { segment?: string; ids?: string; q?: string; role?: string; status?: string };

export const dynamic = "force-dynamic";

export default async function SmsPage({ searchParams }: { searchParams: Promise<SP> }) {
  if (!await getSmsStaffContext()) notFound();
  const sp = await searchParams;
  let audience: Audience = { kind: "segment", segment: "all", excludeInactive: true };

  const ids = (sp.ids ?? "").split(",").map(Number).filter((value) => Number.isInteger(value) && value > 0).slice(0, 5000);
  if (ids.length) audience = { kind: "ids", ids };
  else if (sp.q || sp.role || sp.status) {
    audience = {
      kind: "filter",
      q: sp.q?.slice(0, 100) || undefined,
      role: ROLES.includes(sp.role as Role) ? sp.role as Role : undefined,
      status: sp.status === "active" || sp.status === "inactive" ? sp.status : "active",
    };
  } else if (ROLES.includes(sp.segment as Role)) {
    audience = { kind: "segment", segment: sp.segment as Role, excludeInactive: true };
  } else if (sp.segment === "all") {
    audience = { kind: "segment", segment: "all", excludeInactive: true };
  }

  return (
    <>
      <h1>Bulk SMS Broadcast</h1>
      <p className="sub">Compose and submit SmartSMS campaigns to eligible opted-in stakeholders.</p>
      <div className="row" style={{ marginBottom: 16 }}><Link className="btn" href="/sms-logs">View SMS logs</Link></div>
      <SMSComposer initialAudience={audience} />
    </>
  );
}
