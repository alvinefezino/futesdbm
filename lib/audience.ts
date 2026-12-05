import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { ROLES } from "./types";

export const audienceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("segment"), segment: z.enum(["all", ...ROLES]), excludeInactive: z.boolean() }),
  z.object({ kind: z.literal("ids"), ids: z.array(z.number().int().positive()).min(1).max(5000) }),
  z.object({ kind: z.literal("filter"), q: z.string().max(100).optional(), role: z.enum(ROLES).optional(), status: z.enum(["active", "inactive"]).optional() }),
]);
export type Audience = z.infer<typeof audienceSchema>;

const ROLE_WORD = /^(students?|donors?|prospects?)$/i;
const roleOf = (w: string) => w.toLowerCase().replace(/s$/, "") as (typeof ROLES)[number];

// Every word must match a name, matric number or email. A word like "students" matches the category instead.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applySearch(q: any, text: string): any {
  for (const w of text.split(/\s+/).filter(Boolean).slice(0, 5)) {
    if (ROLE_WORD.test(w)) { q = q.eq("role", roleOf(w)); continue; }
    const t = w.replace(/[,()%*]/g, "");
    if (t) q = q.or(`first_name.ilike.%${t}%,last_name.ilike.%${t}%,matric_no.ilike.%${t}%,email.ilike.%${t}%`);
  }
  return q;
}

// People who can actually be emailed for an audience: they have an email and have not opted out.
export function eligible(sb: SupabaseClient, a: Audience, o: { slice?: number[]; until?: string; head?: boolean } = {}) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q: any = sb.from("stakeholders").select("*", o.head ? { count: "exact", head: true } : { count: "exact" }).eq("opted_out", false).not("email", "is", null);
  if (a.kind === "segment") {
    if (a.segment !== "all") q = q.eq("role", a.segment);
    if (a.excludeInactive) q = q.eq("active", true);
  } else if (a.kind === "ids") {
    q = q.in("id", o.slice ?? a.ids.slice(0, 200));
  } else {
    if (a.role) q = q.eq("role", a.role);
    q = q.eq("active", a.status ? a.status === "active" : true);
    if (a.q) q = applySearch(q, a.q);
  }
  if (o.until) q = q.lte("created_at", o.until);
  return q.order("id");
}
