"use server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { audienceSchema, eligible, type Audience } from "@/lib/audience";
import { emailReady, sendEmails, validEmail, type SendResult } from "@/lib/email";
import { fill } from "@/lib/template";
import type { Stakeholder } from "@/lib/types";

const CHUNK = 200;
const schema = z.object({ audience: audienceSchema, subject: z.string().trim().min(1).max(150), body: z.string().trim().min(1).max(10000) });

// Step 1: save the broadcast and count the recipients.
export async function startBroadcast(input: z.input<typeof schema>): Promise<{ error: string } | { id: number; total: number }> {
  const p = schema.safeParse(input);
  if (!p.success) return { error: "Add a subject and a message before sending." };
  const { audience: a, subject, body } = p.data;
  if (!emailReady()) return { error: "Email is not set up yet. Add RESEND_API_KEY and EMAIL_FROM." };
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { error: "Your session ended. Sign in again." };

  let eligibleCount = 0;
  if (a.kind === "ids") {
    for (let i = 0; i < a.ids.length; i += CHUNK) eligibleCount += (await eligible(sb, a, { slice: a.ids.slice(i, i + CHUNK), head: true })).count ?? 0;
  } else {
    eligibleCount = (await eligible(sb, a, { head: true })).count ?? 0;
  }
  if (!eligibleCount) return { error: "Nobody in this audience has an email address." };

  const { data: b, error } = await sb.from("broadcasts").insert({
    segment: a.kind === "segment" ? a.segment : a.kind, subject, body, audience: a,
    exclude_inactive: a.kind === "segment" ? a.excludeInactive : true, created_by: user.id,
  }).select("id").single();
  if (error) return { error: error.message };
  return { id: b.id, total: a.kind === "ids" ? a.ids.length : eligibleCount };
}

// Step 2: the page calls this repeatedly, 200 recipients at a time, so thousands of emails never hit a timeout.
export async function sendChunk(id: number, offset: number): Promise<{ error?: string; sent: number; failed: number; next: number; done: boolean }> {
  const fail = (error: string) => ({ error, sent: 0, failed: 0, next: offset, done: true });
  if (!emailReady()) return fail("Email is not set up yet.");
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return fail("Your session ended. Sign in again.");
  const { data: b } = await sb.from("broadcasts").select("*").eq("id", id).single();
  if (!b) return fail("Broadcast not found.");
  const a: Audience = b.audience ?? { kind: "segment", segment: b.segment, excludeInactive: b.exclude_inactive };

  let people: Stakeholder[], next: number, done: boolean;
  if (a.kind === "ids") {
    const slice = a.ids.slice(offset, offset + CHUNK);
    const { data, error } = slice.length ? await eligible(sb, a, { slice }) : { data: [], error: null };
    if (error) return fail(error.message);
    people = (data ?? []) as Stakeholder[]; next = offset + slice.length; done = next >= a.ids.length;
  } else {
    const { data, error } = await eligible(sb, a, { until: b.created_at }).range(offset, offset + CHUNK - 1);
    if (error) return fail(error.message);
    people = (data ?? []) as Stakeholder[]; next = offset + people.length; done = people.length < CHUNK;
  }
  if (!people.length) return { sent: 0, failed: 0, next, done };

  const items = people.map((s) => ({ s, subject: fill(b.subject, s), message: fill(b.body, s) }));
  const sendable = items.filter((i) => i.s.email && validEmail(i.s.email));
  const results = await sendEmails(sendable.map((i) => ({ to: i.s.email as string, subject: i.subject, text: i.message })));
  const byId = new Map<number, SendResult>(sendable.map((i, k) => [i.s.id, results[k]]));

  let sent = 0, failed = 0;
  const logs = items.map((i) => {
    const r = byId.get(i.s.id) ?? { ok: false as const, error: "Invalid email address" };
    r.ok ? sent++ : failed++;
    return { broadcast_id: id, stakeholder_id: i.s.id, subject: i.subject, message: i.message, status: r.ok ? "sent" : "failed", provider_message_id: r.ok ? r.id : null, error: r.ok ? null : r.error };
  });
  const { error: logError } = await sb.from("broadcast_logs").insert(logs);
  if (logError) return { error: `Sent ${sent} and ${failed} failed, but saving the log failed: ${logError.message}. Do not resend this batch.`, sent, failed, next, done: true };
  return { sent, failed, next, done };
}
