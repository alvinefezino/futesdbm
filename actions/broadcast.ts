"use server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { emailReady, sendEmails, validEmail, type SendResult } from "@/lib/email";
import { fill } from "@/lib/template";
import type { Stakeholder } from "@/lib/types";

const schema = z.object({
  segment: z.enum(["all", "student", "donor", "dignitary"]),
  subject: z.string().trim().min(1).max(150),
  body: z.string().trim().min(1).max(10000),
  excludeInactive: z.boolean(),
  recipientIds: z.array(z.number()).optional(),
});

export async function runBroadcast(input: z.input<typeof schema>): Promise<{ error?: string; sent?: number; failed?: number }> {
  const p = schema.safeParse(input);
  if (!p.success) return { error: "Add a subject and a message before sending." };
  const o = p.data;
  if (!emailReady()) return { error: "Email is not set up yet. Add RESEND_API_KEY and EMAIL_FROM." };

  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { error: "Your session ended. Sign in again." };

  let q = sb.from("stakeholders").select("*").eq("opted_out", false);
  if (o.excludeInactive) q = q.eq("active", true);
  if (o.segment !== "all") q = q.eq("role", o.segment);
  if (o.recipientIds && o.recipientIds.length > 0) q = q.in("id", o.recipientIds);
  const { data, error } = await q;
  if (error) return { error: error.message };
  const people = (data ?? []) as Stakeholder[];
  if (!people.length) return { error: "No stakeholders match this audience." };

  const { data: b, error: be } = await sb.from("broadcasts").insert({ segment: o.segment, subject: o.subject, body: o.body, created_by: user.id }).select("id").single();
  if (be) return { error: be.message };

  const items = people.map((s) => ({ s, subject: fill(o.subject, s), message: fill(o.body, s) }));
  const sendable = items.filter((i) => validEmail(i.s.email));
  const results = await sendEmails(sendable.map((i) => ({ to: i.s.email, subject: i.subject, text: i.message })));
  const byId = new Map<number, SendResult>(sendable.map((i, k) => [i.s.id, results[k]]));

  let sent = 0, failed = 0;
  const logs = items.map((i) => {
    const r = byId.get(i.s.id) ?? { ok: false as const, error: "Invalid email address" };
    r.ok ? sent++ : failed++;
    return { broadcast_id: b.id, stakeholder_id: i.s.id, subject: i.subject, message: i.message, status: r.ok ? "sent" : "failed", provider_message_id: r.ok ? r.id : null, error: r.ok ? null : r.error };
  });
  await sb.from("broadcast_logs").insert(logs);
  return { sent, failed };
}
