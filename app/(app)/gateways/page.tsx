import { emailReady } from "@/lib/email";
import { getSmsReadiness } from "@/actions/sms";

export const dynamic = "force-dynamic";

export default async function Gateways() {
  const ok = emailReady();
  const sms = await getSmsReadiness();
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
        <h2>SmartSMS Gateway</h2>
        {sms.authorized ? (
          <>
            <p className="num" style={{ fontSize: 24 }}>SmartSMS Nigeria</p>
            <strong className={sms.configured ? "ok" : "bad"}>{sms.configured ? "Configured" : "Not configured"}</strong>
            <p><strong>{sms.testMode ? "Test mode" : "Live mode"}</strong> . Sending <strong>{sms.enabled ? "enabled" : "disabled"}</strong></p>
            {sms.senderId && <p className="muted">Sender ID: {sms.senderId}</p>}
            {sms.balance && sms.balance.ok
              ? <p className="muted">Balance: {sms.balance.balance} {sms.balance.unit}</p>
              : sms.balance && <p className="muted">Balance unavailable: {sms.balance.error}</p>}
            <p className="muted">Official API documentation: <a href="https://www.smartsms.ng/pages/json-api">smartsms.ng/pages/json-api</a></p>
            <p className="muted">Live sends are blocked unless SMS_ENABLED=true and SMS_TEST_MODE=false. Test mode skips all provider requests.</p>
          </>
        ) : (
          <p className="muted">SMS gateway details are restricted to designated SMS staff.</p>
        )}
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
