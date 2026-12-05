import { createClient } from "@/lib/supabase/server";
import Composer, { type Counts, type Custom, type Sample, type Seg } from "@/components/Composer";
import { eligible, type Audience } from "@/lib/audience";
import { ROLES, ROLE_PLURAL, type Role } from "@/lib/types";

export const dynamic = "force-dynamic";
const SEGS: Seg[] = ["all", ...ROLES];
const COLS = "first_name,last_name,name,role,matric_no,email";
type SP = { segment?: string; ids?: string; q?: string; role?: string; status?: string };

export default async function Compose({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const sb = await createClient();

  // Hand-picked people (from the Contacts page) or a search result take priority over the category buttons.
  let custom: Custom | null = null;
  const ids = (sp.ids ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 5000);
  if (ids.length) {
    const a: Audience = { kind: "ids", ids };
    let total = 0;
    for (let i = 0; i < ids.length; i += 200) total += (await eligible(sb, a, { slice: ids.slice(i, i + 200), head: true })).count ?? 0;
    const { data } = await eligible(sb, a, { slice: ids.slice(0, 200) }).limit(1);
    custom = { audience: a, total, sample: ((data ?? [])[0] as Sample | undefined) ?? null, label: `${ids.length.toLocaleString()} people you selected in Contacts`, note: total < ids.length ? `${(ids.length - total).toLocaleString()} of them have no email address or opted out, so they will be skipped.` : undefined };
  } else if (sp.q || sp.role || sp.status) {
    const a: Audience = {
      kind: "filter", q: sp.q?.slice(0, 100) || undefined,
      role: ROLES.includes(sp.role as Role) ? (sp.role as Role) : undefined,
      status: sp.status === "active" || sp.status === "inactive" ? sp.status : undefined,
    };
    const [{ count }, { data }] = await Promise.all([eligible(sb, a, { head: true }), eligible(sb, a).limit(1)]);
    const parts = [a.q && `matching "${a.q}"`, a.role && ROLE_PLURAL[a.role], a.status && `${a.status} only`].filter(Boolean);
    custom = { audience: a, total: count ?? 0, sample: ((data ?? [])[0] as Sample | undefined) ?? null, label: `Everyone ${parts.join(", ")}`, note: a.status ? undefined : "Inactive people and people without an email are not included." };
  }

  const base = (s: Seg) => {
    let q = sb.from("stakeholders").select("*", { count: "exact", head: true }).eq("opted_out", false).not("email", "is", null);
    if (s !== "all") q = q.eq("role", s);
    return q;
  };
  const counts = {} as Counts, samples = {} as Record<Seg, Sample | null>;
  await Promise.all(SEGS.map(async (s) => {
    let sq = sb.from("stakeholders").select(COLS).eq("opted_out", false).not("email", "is", null);
    if (s !== "all") sq = sq.eq("role", s);
    const [a, b, one] = await Promise.all([base(s), base(s).eq("active", true), sq.order("id").limit(1)]);
    counts[s] = { all: a.count ?? 0, active: b.count ?? 0 };
    samples[s] = ((one.data ?? [])[0] as Sample | undefined) ?? null;
  }));
  const seg = (SEGS.includes(sp.segment as Seg) ? sp.segment : "all") as Seg;
  return (
    <>
      <h1>Compose Multichannel Broadcast</h1>
      <p className="sub">Send bulk email to students, donors, or prospects.</p>
      <Composer counts={counts} samples={samples} initialSegment={seg} custom={custom} />
    </>
  );
}
