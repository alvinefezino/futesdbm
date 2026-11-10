import { createHmac, timingSafeEqual } from "crypto";
import { createClient } from "@supabase/supabase-js";

// In Resend: Webhooks > Add endpoint > https://YOUR-DOMAIN/api/webhooks/resend
// Events: email.delivered, email.bounced, email.complained. Copy the signing secret into RESEND_WEBHOOK_SECRET.
export async function POST(req: Request) {
  const body = await req.text();
  const id = req.headers.get("svix-id"), ts = req.headers.get("svix-timestamp"), sig = req.headers.get("svix-signature");
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret || !id || !ts || !sig || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return new Response("Forbidden", { status: 403 });

  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = Buffer.from(createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64"));
  const valid = sig.split(" ").some((part) => {
    const got = Buffer.from(part.split(",")[1] ?? "");
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
  if (!valid) return new Response("Forbidden", { status: 403 });

  const evt = JSON.parse(body) as { type?: string; data?: { email_id?: string } };
  const emailId = evt.data?.email_id;
  const status = evt.type === "email.delivered" ? "delivered" : evt.type === "email.bounced" || evt.type === "email.complained" || evt.type === "email.failed" ? "failed" : null;
  if (!emailId || !status) return new Response("Ignored");

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
  await sb.from("broadcast_logs").update({ status, error: status === "failed" ? evt.type!.replace("email.", "") : null }).eq("provider_message_id", emailId);
  return new Response("ok");
}
