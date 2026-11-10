export type SendResult = { ok: true; id: string } | { ok: false; error: string };
export type EmailJob = { to: string; subject: string; text: string };

export const emailReady = () => !!process.env.RESEND_API_KEY && !!process.env.EMAIL_FROM;
export const validEmail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Resend batch endpoint: up to 100 emails per request, and the account limit is 2 requests per second.
export async function sendEmails(jobs: EmailJob[]): Promise<SendResult[]> {
  const out: SendResult[] = [];
  for (let i = 0; i < jobs.length; i += 100) {
    if (i) await sleep(600);
    const chunk = jobs.slice(i, i + 100);
    try {
      const res = await fetch("https://api.resend.com/emails/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
        body: JSON.stringify(chunk.map((j) => ({ from: process.env.EMAIL_FROM, to: [j.to], subject: j.subject, text: j.text }))),
      });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.data)) {
        const error = String(data.message ?? `HTTP ${res.status}`);
        chunk.forEach(() => out.push({ ok: false, error }));
      } else {
        chunk.forEach((_, k) => out.push(data.data[k]?.id ? { ok: true, id: String(data.data[k].id) } : { ok: false, error: "No id returned" }));
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : "Network error";
      chunk.forEach(() => out.push({ ok: false, error }));
    }
  }
  return out;
}
