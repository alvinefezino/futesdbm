# FUTES Stakeholder DBMS and Broadcast Console

Next.js 15, TypeScript, Supabase (Postgres and Auth). Email only, sent through Resend.

## Setup
1. Create a project at supabase.com.
2. SQL Editor: run `supabase/migrations/001_init.sql`, then `002_prospects_and_import.sql` and `003_custom_audiences.sql` (all in `supabase/migrations`).
3. Authentication > Providers > Email: turn OFF "Allow new users to sign up". Then add staff under Authentication > Users (Add user, auto confirm). To grant SMS access, set `app_metadata.sms_staff` to `true` only for designated SMS operators; do not use user-editable `user_metadata` for authorization.
4. Copy `.env.example` to `.env.local` and fill the three Supabase values (Project Settings > API).
5. `npm install` then `npm run dev`, open http://localhost:3000 and sign in.

## Finding people and emailing them
Contacts is the directory. Filter by category chips, or search by name, matric number or email (typing "students" or "donors" in the search box also filters by category). Tick people and press "Email selected", or press "Email all N matching" to email everyone in the current search. Both open Compose with that audience.

## Importing names from Excel
Contacts > Import from Excel or CSV. Upload an .xlsx or .csv, check the detected columns, and choose how categories map to Student, Donor or Prospect. Rows are saved in batches of 500, so thousands of names are fine. Students need a matriculation number. Re-importing a list updates existing students (matched by matric number) instead of duplicating them.

## Email setup
- Verify futes.edu.ng in Resend (SPF and DKIM), then set `RESEND_API_KEY` and `EMAIL_FROM`.
- Resend > Webhooks > add `https://YOUR-DOMAIN/api/webhooks/resend` with events email.delivered, email.bounced and email.complained. Put the signing secret in `RESEND_WEBHOOK_SECRET`. Without it, emails stay at Sent.
- Deploy to Vercel and add the same environment variables.
- Compose refuses to send until the Resend keys are set.

## Notes
- Broadcasts send 200 recipients at a time while the Compose page stays open, with a progress counter, so thousands of emails do not time out. The free Resend plan allows 100 emails a day, so a large list needs a paid Resend plan.
- People without an email address stay in the directory but are not counted or emailed.
- Students must have a matriculation number, and it must be unique.
- Contacts with `opted_out = true` are never messaged. Toggle it in the Supabase table editor.
- Keep sign-ups disabled. Every signed-in user can read and send to all contacts.

## SmartSMS setup

1. Apply `supabase/migrations/004_sms_broadcasts.sql` through `009_sms_staff_access.sql` in order in the Supabase SQL Editor after reviewing the migrations. Migration 004 reconciles the checked-in role/email/audience changes and creates the SMS tables; 005 distinguishes intentional dry runs; 006 stores provider correlation references and bounds claims; 007 records recipients who become ineligible; 008 adds worker leases, recovery, cancellation and database-enforced pacing; 009 restricts SMS access to users with trusted `app_metadata.sms_staff=true`.
2. Copy the SmartSMS variables in `.env.example` into `.env.local` for local development and into deployment environment settings.
3. Keep `SMS_ENABLED=false`, `SMS_TEST_MODE=true`, and `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=false`. Set a long random `SMS_WORKER_SECRET` in the server environment and configure a scheduler to `POST /api/internal/sms-worker` with `Authorization: Bearer <secret>`.
4. Set `SMS_TEST_ALLOWLIST` to comma-separated Nigerian or international phone numbers that may be used during testing.
5. Record stakeholder SMS consent with the SMS opt-in control in Contacts. Unknown or opted-out contacts are never eligible.
6. Test with dry-run/preview only. Test mode creates logs but skips all SmartSMS provider requests.
7. Do not enable live sending until SmartSMS confirms an acceptable request rate, the deployment scheduler is running, expired-claim/unknown-outcome recovery has been tested against the deployed database, and migration 009's staff authorization has been verified.

The provider contract, segment assumptions and known delivery-report limitations are documented in `docs/smartsms-integration.md`.
