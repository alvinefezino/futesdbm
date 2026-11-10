import { emailReady } from "@/lib/email";

export const dynamic = "force-dynamic";

export default function Gateways() {
  const ok = emailReady();
  return (
    <>
      <h1>Gateways, Architecture and Schema</h1>
      <p className="sub">The email provider and how the system fits together.</p>
      <div className="card">
        <h2>Email Gateway</h2>
        <p className="num" style={{ fontSize: 24 }}>Resend</p>
        <strong className={ok ? "ok" : "bad"}>{ok ? "Connected" : "Not set up"}</strong>
        <p className="muted">Needs RESEND_API_KEY, EMAIL_FROM and a verified futes.edu.ng domain.</p>
      </div>
      <div className="card">
        <h2>Delivery webhook</h2>
        <p className="sub">Resend reports delivered and bounced emails here. Messages stay at Sent until it fires.</p>
        <pre>POST /api/webhooks/resend</pre>
      </div>
      <div className="card">
        <h2>System architecture</h2>
        <ol>
          <li><strong>Directory.</strong> Stakeholders with first name, last name, matriculation number, email, category, and active and opted-out flags.</li>
          <li><strong>Segmentation.</strong> The audience is filtered by category and status before sending.</li>
          <li><strong>Templating.</strong> Tags such as {"{first_name}"} and {"{matric_no}"} are filled per recipient.</li>
          <li><strong>Dispatch.</strong> Emails go out through Resend in batches of up to 100.</li>
          <li><strong>Audit.</strong> Every email is written to broadcast_logs and updated by the webhook. The full schema is in supabase/migrations/001_init.sql.</li>
        </ol>
      </div>
    </>
  );
}
