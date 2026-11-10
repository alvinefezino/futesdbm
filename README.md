# FUTES Stakeholder DBMS and Broadcast Console

Next.js 15, TypeScript, Supabase (Postgres and Auth). Email only, sent through Resend.

## Setup
1. Create a project at supabase.com.
2. SQL Editor: run `supabase/migrations/001_init.sql`.
3. Authentication > Providers > Email: turn OFF "Allow new users to sign up". Then add staff under Authentication > Users (Add user, auto confirm).
4. Copy `.env.example` to `.env.local` and fill the three Supabase values (Project Settings > API).
5. `npm install` then `npm run dev`, open http://localhost:3000 and sign in.

## Email setup
- Verify futes.edu.ng in Resend (SPF and DKIM), then set `RESEND_API_KEY` and `EMAIL_FROM`.
- Resend > Webhooks > add `https://YOUR-DOMAIN/api/webhooks/resend` with events email.delivered, email.bounced and email.complained. Put the signing secret in `RESEND_WEBHOOK_SECRET`. Without it, emails stay at Sent.
- Deploy to Vercel and add the same environment variables.
- Compose refuses to send until the Resend keys are set.

## Notes
- Emails go out in batches of up to 100 per Resend request inside one server action (60 second limit). The free Resend plan allows 100 emails a day. For several thousand recipients, move `runBroadcast` into a queue such as Inngest.
- Students must have a matriculation number, and it must be unique.
- Contacts with `opted_out = true` are never messaged. Toggle it in the Supabase table editor.
- Keep sign-ups disabled. Every signed-in user can read and send to all contacts.
