# SmartSMS staging deployment guide

This guide is for an isolated **staging Supabase project and application deployment only**. Do not apply these migrations to production as part of this procedure. The safe sending configuration is:

- `SMS_ENABLED=false`
- `SMS_TEST_MODE=true`
- `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=false`
- Leave `SMARTSMS_USERNAME` and `SMARTSMS_API_KEY` unset.

No live SMS is needed for any step below.

## Current staging status

As of 2026-12-05, migrations 001–009 have been applied to the separate Supabase project `buvehahevlhwvtovtleo` and verified against its remote migration ledger. The SMS tables, two staff-read policies, and cancellation grants were checked. One staging test broadcast was processed by the worker and recorded as `dry_run`; no SmartSMS request was made. Keep that test record distinct from any future live-test broadcast.

The application is still running locally, not deployed to a hosted staging URL. A local `npm run build`, `npm test` (24 tests), and `npm run typecheck` passed. The build emitted existing Windows SWC and parent-lockfile warnings. Automated PostgreSQL concurrency/lease integration tests have not yet been run.

## 1. Prepare an isolated staging environment

1. Use a separate Supabase project and application deployment, not production.
2. Configure the staging application's Supabase URL, anon key, and service-role key using the deployment platform's secret manager. Do not put the service-role key in a `NEXT_PUBLIC_*` variable or commit it.
3. Use synthetic stakeholder records and restrict Supabase Auth to approved staging staff. Migration 009 gates SMS reads and cancellation on the trusted `app_metadata.sms_staff=true` claim. In Supabase Authentication > Users, set the selected operator's **app metadata** to `{"sms_staff":true}`; never use user-editable `user_metadata` as an authorization claim.
4. Configure the safe SMS flags above. Set `SMS_WORKER_SECRET` in the server environment and scheduler secret store to the same randomly generated value of at least 32 characters. Never put it in a browser-exposed variable.
5. Set `SMS_TEST_ALLOWLIST` to the normalized phone number used by the synthetic test stakeholder. This only permits creating a test-mode broadcast; it does not authorize provider sending.

## 2. Confirm schema state and migration order

The checked-in chain is:

1. `001_init.sql` — required base schema.
2. `002_prospects_and_import.sql` — role/email changes and stakeholder index.
3. `003_custom_audiences.sql` — adds the email broadcast audience definition.
4. `004_sms_broadcasts.sql` — reconciles 002/003 changes and creates the SMS schema and legacy claim RPC.
5. `005_sms_dry_run_status.sql` — adds the `dry_run` recipient state and normalizes earlier test outcomes.
6. `006_sms_client_reference.sql` — adds provider client references and their unique partial index.
7. `007_sms_skipped_status.sql` — adds the `skipped` recipient state.
8. `008_sms_durable_worker.sql` — adds durable claims, leases, worker pacing, recovery, cancellation, and restricted SMS table writes.
9. `009_sms_staff_access.sql` — restricts SMS reads and cancellation to explicitly designated SMS staff.

For a clean staging database, apply 001–009 in that order. If 001–007 are already present, verify their actual schema and migration history, then apply 008 followed by 009. If 008 is already present, apply only 009 after confirming its prerequisites. Do not rerun 003 against a database where the column already exists: it has no `IF NOT EXISTS`. Migration 004 repeats several 002/003 changes with guards, but that is not a reason to run migrations out of order or mark migrations applied without verifying their state.

Before migrating, run these read-only checks in the **staging** SQL Editor:

```sql
-- Exact duplicate non-NULL emails would prevent migration 002's UNIQUE constraint.
SELECT email, count(*)
FROM public.stakeholders
WHERE email IS NOT NULL
GROUP BY email
HAVING count(*) > 1;

-- Confirm enum labels. If both values exist, 002/004 leave both labels in place.
SELECT e.enumlabel
FROM pg_enum e
JOIN pg_type t ON t.oid = e.enumtypid
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public' AND t.typname = 'stakeholder_role'
ORDER BY e.enumsortorder;

-- Confirm the expected SMS objects exist before deciding whether 008 is pending.
SELECT to_regclass('public.sms_broadcasts') AS broadcasts,
       to_regclass('public.sms_broadcast_logs') AS recipient_logs,
       to_regclass('public.sms_worker_state') AS worker_state,
       to_regclass('public.sms_worker_send_leases') AS send_leases;
```

An empty duplicate-email result is expected. Resolve duplicates before applying 002; do not delete or merge stakeholder records automatically. The expected role labels are `student`, `donor`, and `prospect`. If the legacy `dignitary` and new `prospect` labels both exist, investigate before proceeding; the migration's conditional rename does not remove a duplicate legacy label.

## 3. Apply migrations 008 and 009 in Supabase SQL Editor

1. Confirm the dashboard/project selector names the **staging** project. Take a staging backup or use a disposable staging project with synthetic data.
2. Verify migrations 001–007 are already applied and that the SMS tables, `claimed_at`, `client_reference`, and the earlier status constraint exist.
3. If 008 is pending, open `supabase/migrations/008_sms_durable_worker.sql` from this repository and copy the **entire file**.
4. Run 008 once if needed, then open `supabase/migrations/009_sms_staff_access.sql` and run the entire migration once. Do not paste a production connection string or any application credentials into the SQL.
5. If the editor reports an error, stop. Record the failing statement and inspect the resulting schema before retrying; do not blindly rerun a partially executed script.
6. Verify the principal objects and RPC signatures:

```sql
SELECT to_regclass('public.sms_worker_state') AS worker_state,
       to_regclass('public.sms_worker_send_leases') AS send_leases,
       to_regprocedure('public.claim_sms_recipient(text,boolean,integer)') AS claim_rpc,
       to_regprocedure('public.begin_sms_send(bigint,uuid,text,integer,integer,integer)') AS begin_rpc,
       to_regprocedure('public.finish_sms_recipient(bigint,uuid,text,text,text,text,integer)') AS finish_rpc,
       to_regprocedure('public.cancel_sms_broadcast(bigint)') AS cancel_rpc;

SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.sms_broadcast_logs'::regclass
  AND contype = 'c';

SELECT tablename, policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('sms_broadcasts', 'sms_broadcast_logs',
                    'sms_worker_state', 'sms_worker_send_leases')
ORDER BY tablename, policyname;
```

The worker state and lease tables should have RLS enabled and no client-access policies. The two SMS tables should be readable only to authenticated users whose JWT has `app_metadata.sms_staff=true`; cancellation must reject users without that claim. Worker RPCs remain restricted to `service_role`.

Migration 008 is designed for the schema produced by 001–007: it uses the existing SMS tables and `claimed_at`, expands the recipient-state check, removes `claim_sms_chunk`, and adds worker tables/functions. Its SQL has been applied successfully to the isolated staging database, and the migration ledger and principal policies/grants were verified. This does not replace concurrent PostgreSQL stress tests. If migrations are applied manually in SQL Editor, reconcile the migration-history table with your team's chosen migration process before a later CLI `db push`; do not let the CLI unknowingly replay the manual change.

### SQL object and state-transition review

- `create_sms_broadcast_atomic` validates the payload and writes the broadcast plus all recipient rows in one transaction. The unique idempotency key prevents duplicate broadcast rows. A replay checks creator, message body, audience, sender, mode, and existing log count, then reuses the saved broadcast. It does **not** compare every incoming recipient row, name, or estimate against the original request; callers should reuse an idempotency key only for the same submitted request.
- `claim_sms_recipient` serializes worker decisions on the singleton `sms_worker_state` row, selects eligible queued work with `FOR UPDATE SKIP LOCKED`, then assigns a unique claim token and expiring pre-send lease. `release_sms_recipient_claim` only releases a matching token that is still in `claimed`.
- `begin_sms_send` only permits a live broadcast when the trusted worker allows live processing. It checks the broadcast and claim token, enforces the active send-lease ceiling and `next_send_at`, creates one unique lease per log, then changes `claimed` to `sending`. The adapter call occurs after this RPC transaction; therefore the SQL lease intentionally represents an attempt that may have reached SmartSMS.
- `finish_sms_recipient` validates the claim token and allowed transition, records the provider outcome, releases the send lease, applies provider backoff, and refreshes aggregate broadcast state. `recover_sms_worker_claims` converts expired `claimed` to `queued` (safe retry) and expired `sending` to `unknown` (never automatically retry); it also removes expired leases and refreshes affected broadcasts.
- `cancel_sms_broadcast` marks queued/claimed rows cancelled and prevents future claims. A `sending` attempt remains active until its outcome is recorded or its lease expires to `unknown`. Migration 009 requires both an authenticated user and the trusted `app_metadata.sms_staff=true` claim.
- `refresh_sms_broadcast_state` derives submitted/delivered/failed counts and sets queued, sending, completed, completed-with-errors, or cancelled from recipient states. `unknown`, `failed`, and `skipped` cause a completed-with-errors result; dry runs are completed without provider submissions.
- The recipient table's status check includes queued, claimed, sending, submitted, delivered, failed, unknown, dry_run, skipped, and cancelled. Existing foreign keys retain logs with a null stakeholder on contact deletion and cascade logs when a broadcast is deleted. Unique constraints cover idempotency key and `(broadcast_id, recipient_phone)`; the client reference has a unique partial index. Queue lookup has a partial `(broadcast_id, id)` index for queued/claimed/sending rows. Worker state has one checked singleton row; send leases have unique lease tokens and a unique log ID.
- SMS table DML is revoked from `PUBLIC`, `anon`, and `authenticated`; table reads are granted to authenticated users but RLS requires the trusted staff claim. Worker RPCs are restricted to `service_role`; the cancellation RPC checks the same claim before changing state.

## 4. Configure and verify the worker endpoint

The route is `POST /api/internal/sms-worker`. Middleware now allows this exact path to reach the route without a Supabase browser session; the route itself requires the bearer secret. No other internal API path is exempted.

Required request:

```http
POST https://<staging-host>/api/internal/sms-worker
Authorization: Bearer <SMS_WORKER_SECRET>
```

The body is ignored and can be empty. The secret must be configured server-side and be at least 32 characters. A missing/too-short server secret returns `503`; a missing or incorrect bearer value returns `401`. A successful request returns JSON counters such as `claimed`, `dryRun`, `submitted`, `failed`, `unknown`, `skipped`, and `deferred`. Do not send the secret in a query parameter or log it.

You can make a one-off staging invocation from PowerShell without displaying the secret:

```powershell
Invoke-RestMethod -Method Post `
  -Uri "$env:SMS_WORKER_URL" `
  -Headers @{ Authorization = "Bearer $env:SMS_WORKER_SECRET" }
```

Set `SMS_WORKER_URL` to the staging origin plus `/api/internal/sms-worker` in the local process environment first. Verify separately that a request with no/incorrect authorization is rejected and does not process a queue item.

## 5. Configure a recurring scheduler

Use a scheduler that supports authenticated **HTTP POST**. This repository includes `.github/workflows/staging-sms-worker.yml`, scheduled every five minutes and manually dispatchable. It is deliberately disabled unless the repository variable `STAGING_SMS_WORKER_ENABLED` is exactly `true`.

Before enabling that variable, configure these GitHub Actions repository secrets:

- `STAGING_SMS_WORKER_URL`: the staging application origin followed by `/api/internal/sms-worker` (HTTPS only).
- `STAGING_SMS_WORKER_SECRET`: the same random value of at least 32 characters configured as the staging server's `SMS_WORKER_SECRET`.

Keep the workflow disabled until the URL is confirmed to be the staging deployment and test mode is verified there. Protect workflow edits and restrict access to the repository secrets. Review scheduler logs for HTTP failures and worker JSON results; the workflow does not print the authorization header. The default `SMS_WORKER_MAX_JOBS=1` means each invocation handles at most one recipient, so repeat invocations are expected for a multi-recipient dry run.

Vercel is a suitable host for this Next.js app, but its current Hobby plan runs cron jobs only once per day; per-minute scheduling requires Pro or Enterprise. The worker can be invoked manually for an isolated paid test, but recurring processing needs an appropriate scheduler. A GitHub Actions schedule is an alternative; it is subject to GitHub's scheduled-workflow availability and may be delayed.

## 6. Run a dry-run end-to-end check

1. Confirm staging still has `SMS_ENABLED=false`, `SMS_TEST_MODE=true`, and `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=false`. Leave SmartSMS username/API key unset. Do not change these values during the test.
2. Set `app_metadata.sms_staff=true` on the staging operator's Auth user. Create one synthetic active stakeholder with a valid test phone, `sms_consent_status='opted_in'`, `sms_opted_out=false`, and `opted_out=false`. Put the same normalized phone in `SMS_TEST_ALLOWLIST`.
3. In the staging application, create and confirm an SMS broadcast for that contact. It must be recorded with `mode='test'` and `status='queued'`.
4. Invoke the worker endpoint with the authorized POST request, repeating it until the recipient is processed. Test-mode processing completes a dry run before reaching the provider adapter; the adapter also refuses a provider call when provider configuration is absent.
5. Verify the database outcome:

```sql
SELECT b.id, b.mode, b.status AS broadcast_status,
       l.status AS recipient_status, l.provider_status,
       l.provider_message_id, l.error_code
FROM public.sms_broadcasts b
JOIN public.sms_broadcast_logs l ON l.broadcast_id = b.id
WHERE b.mode = 'test'
ORDER BY b.id DESC, l.id;
```

The test recipient should be `dry_run`, with `provider_status='DRY_RUN'` and no provider message ID; the broadcast should complete. The worker result should increment `dryRun`, not `submitted`. Keep provider credentials absent and inspect staging egress/request logs to confirm no request reached `www.smartsms.ng`. Do not use a live broadcast to test this procedure.

## 7. PostgreSQL integration tests still required

The current 24 automated tests exercise worker orchestration with an in-memory fake store; they do not execute migration 008 or validate PostgreSQL locking. Before treating the database behavior as verified, run isolated staging/CI database tests for:

1. **Atomic creation and rollback:** broadcast plus all recipient rows commit together; an invalid/duplicate payload leaves no partial broadcast/log set. Repeated idempotency requests do not create duplicate broadcasts or recipient rows.
2. **Concurrent claims:** issue simultaneous claims from independent database sessions and assert each recipient is claimed by at most one worker, with distinct rows claimed where available.
3. **Lease recovery:** expire a `claimed` lease and verify it becomes eligible once; expire a `sending` lease and verify it becomes `unknown`, is not claimable, and is never resent.
4. **Global pacing/concurrency:** from independent sessions, race `begin_sms_send`; assert the configured active-lease ceiling and `next_send_at` pacing are respected.
5. **Cancellation races:** cancel queued/claimed work and verify it cannot start; cancel after a send lease begins and verify the active attempt can finish, remaining work is cancelled, and aggregate broadcast state is consistent.
6. **Permission tests:** verify anon and ordinary authenticated users cannot read SMS rows or cancel broadcasts; a user with `app_metadata.sms_staff=true` can read and cancel only as intended; `service_role` can perform worker operations.
7. **Migration data compatibility:** apply 002–009 to a disposable database seeded with representative 001 data, legacy `dignitary` enum values, nullable emails, prior test-dry-run rows, and legacy claimed SMS rows. Separately seed duplicate non-NULL emails and confirm the preflight detects them and blocks migration 002 until they are resolved. Confirm expected transformations and quarantine behavior.

## 8. Email regression and release gate

The Resend implementation in `lib/email.ts` and the Resend webhook route are unchanged. The production build still includes `/api/webhooks/resend`; the email broadcast action continues to use `sendEmails`. No live Resend email was sent in these checks.

Do not enable live sending as part of staging verification. Separately obtain SmartSMS-approved request rate/concurrency and complete the database integration, staff authorization, credential-rotation, and scheduler checks before considering any production enablement. The migration and application changes do not authorize or enable live SMS.
