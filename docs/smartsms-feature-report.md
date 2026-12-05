# SmartSMS SMS Broadcast Feature Report

**Project:** FUTES Stakeholder DBMS and Broadcast Console  
**Prepared:** 1 December 2026  
**Scope:** SMS channel implementation alongside the existing Resend email channel

## Executive summary

The application now has a separate SMS broadcast workflow built around SmartSMS Nigeria. It adds SMS consent tracking, phone-number validation and normalization, audience preview, personalized message composition, segment/cost estimates, confirmation, test-mode dry runs, server-side provider integration, and SMS history.

The SMS channel is isolated from the existing email broadcast actions and Resend adapter. The live SMS provider POST is disabled by default. In test mode, the application enforces the configured phone allowlist and records dry-run outcomes without calling the SmartSMS send endpoint.

## User experience

- **Navigation:** An SMS item opens `/sms`; `/sms-logs` is linked from the SMS page.
- **Audience:** Choose all stakeholders or a role segment, optionally excluding inactive contacts. The page can also initialize from selected IDs or supported search/filter query parameters.
- **Eligibility:** The page shows an eligible count and exclusions for missing/invalid phone, opt-out, unknown consent, inactivity, and duplicate normalized numbers.
- **Composition:** Staff choose a sender ID, enter a message, insert the existing personalization tags, and see an example recipient preview.
- **Estimate:** The composer shows encoding, segment count, estimated total segments, and estimated NGN cost.
- **Confirmation:** A separate confirmation step shows the audience count, mode, and estimate. Test mode is labelled as dry-run only.
- **Gateway status:** `/gateways` retains the Resend card and adds SmartSMS configuration, mode, sender, and balance status.
- **History:** `/sms-logs` displays broadcasts and per-recipient outcomes, searchable by phone/message and filterable by status.
- **Consent:** Contacts includes an SMS opt-in control. New consent records default to unknown and are not eligible to receive SMS.

## Application architecture

### Server actions

`actions/sms.ts` contains authenticated, schema-validated server actions:

1. `getSmsReadiness()` returns safe configuration state and, when credentials are configured, queries the provider balance endpoint. It never returns the credentials.
2. `previewSmsAudienceAction()` returns an eligible count, exclusion totals, and a sample recipient without sending a message.
3. `createSmsBroadcast()` re-evaluates eligibility, checks the recipient cap and test allowlist, calculates estimates, applies an idempotency key, creates the broadcast, and stores one recipient log row per normalized phone number.
4. `cancelSmsBroadcast()` calls an atomic database function that cancels queued/claimed recipients while allowing an in-flight provider request to finish.

The composer creates a persistent queue record and then can close. A scheduled server endpoint at `/api/internal/sms-worker` processes the queue; browser lifetime does not control delivery progress.

### Provider adapter

`lib/sms.ts` is server-only and owns SmartSMS request construction, timeout handling, response normalization, and balance lookup. The server worker sends one recipient per request. Ambiguous requests are never automatically retried.

`lib/sms-worker.ts` claims one recipient at a time through privileged database RPCs, rechecks consent and contact eligibility, acquires a global paced send slot, begins a durable `sending` attempt before calling the provider, then persists the outcome.

Provider credentials are read only from server environment variables. The SMS adapter is separate from `lib/email.ts`; the existing email send actions and Resend webhook have not been replaced.

### Audience, consent, and phone handling

`lib/sms-audience.ts` does not use the email-only `eligible()` helper. It checks:

- The selected segment, IDs, or supported filter.
- Active status by default.
- The existing global `opted_out` flag and dedicated `sms_opted_out` flag.
- `sms_consent_status = 'opted_in'`; unknown consent is excluded.
- A non-empty phone number that normalizes to a supported Nigerian international format.
- Duplicate normalized phone numbers, which are only included once.

`lib/sms-validation.ts` accepts Nigerian local (`0...`), country-code (`234...`), and plus-prefixed (`+234...`) forms, then sends normalized `234...` digits to SmartSMS.

### Message personalization and estimates

Messages use the existing `{name}`, `{first_name}`, `{last_name}`, `{matric_no}`, and `{category}` tags from `lib/template.ts`.

`lib/sms-pricing.ts` estimates GSM-7 and UCS-2 segments and calculates an estimated cost using the configured per-unit NGN price. Estimates assume GSM-7 160/153-character limits and UCS-2 70/67-character limits for single/multipart messages. Actual provider billing may differ; the provider's account billing remains authoritative.

## SmartSMS API contract verified

The integration was checked against SmartSMS Nigeria's official public pages:

- [JSON API documentation](https://www.smartsms.ng/pages/json-api)
- [Pricing](https://www.smartsms.ng/pricing)
- [Network coverage](https://www.smartsms.ng/coverage)

Verified details:

- Send endpoint: `POST https://www.smartsms.ng/api/sendsms.json`
- Content type: `application/json`
- Credentials are nested in `SMS.auth.username` and `SMS.auth.apikey`.
- The request contains sender, message text, flash flag, and one or more recipient objects. Recipient numbers use international format; each may include a `msgid` reference.
- Documented sender limit: up to 11 alphanumeric characters or 14 numeric digits.
- Documented message limit: up to 918 characters / 6 pages.
- The JSON response documents a status and aggregate recipient/cost fields. `SUCCESS` means the request was received, not that every message was delivered.
- Balance endpoint: `GET https://www.smartsms.ng/api/balance/{username}/{apikey}`.
- Current public Nigerian unit-price tiers are ₦2.50, ₦2.40, ₦2.30, and ₦2.20 according to purchased unit bands.

The public documentation did not establish a verifiable delivery callback signature or a status-polling endpoint. Accordingly, the application records provider acceptance as **submitted** and does not invent a **delivered** status. The provider response documentation also does not establish a per-message returned ID; the application sends a client `msgid` reference for correlation.

## Database implementation and migration state

### Schema changes

The new SMS schema is separate from the existing email tables:

- `sms_broadcasts` stores the template, frozen audience definition, mode, sender, status, counts, estimate, creator, and unique idempotency key.
- `sms_broadcast_logs` stores a per-recipient snapshot: normalized phone, resolved message, segment estimate, status, provider reference, errors, and timestamps.
- `stakeholders.sms_consent_status` is an enum (`unknown`, `opted_in`, `opted_out`) defaulting to `unknown`.
- `stakeholders.sms_opted_out` is a dedicated opt-out flag.
- RLS is enabled on both SMS tables with the existing authenticated-staff access pattern.
- `claim_sms_recipient()` uses row locks with `SKIP LOCKED`, a unique claim token, and expiring leases.
- `begin_sms_send()` atomically reserves a globally rate-limited send slot and transitions a claimed row to `sending`.
- Expired `claimed` rows return to `queued`; expired `sending` rows become `unknown` and are never retried.
- `finish_sms_recipient()` persists final recipient and broadcast state transactionally. `cancel_sms_broadcast()` cancels queued/claimed rows while respecting in-flight sends.

### Migration sequence

The checked-in migrations are:

1. `002_prospects_and_import.sql` reconciles the role enum, nullable/unique email behavior, broadcast audience options, and a filtering index.
2. `003_custom_audiences.sql` adds the JSON audience column.
3. `004_sms_broadcasts.sql` reconciles those changes and creates consent fields, SMS tables, indexes, RLS policies, and the chunk-claim RPC.
4. `005_sms_dry_run_status.sql` adds the `dry_run` recipient status, converts earlier test-mode failures to dry-run results, and corrects affected test-broadcast totals/statuses.
5. `006_sms_client_reference.sql` adds a unique provider-correlation reference per recipient and caps the database chunk-claim RPC at 100.
6. `007_sms_skipped_status.sql` adds the `skipped` recipient status for contacts who no longer meet consent, phone, or activity requirements at send time.
7. `008_sms_durable_worker.sql` replaces the browser claim RPC with atomic worker claims, expiring leases, safe recovery, database-enforced pacing/concurrency, and transactional cancellation/finalization.

The live database was inspected before the SMS migration. It initially had `dignitary` and did not expose the later audience or SMS schema. The user reported migrations 002, 003, and 004 succeeded; later read-only checks confirmed SMS tables and `client_reference`. Migrations 007 and 008 have not been verified against the live database. **Apply/verify migrations 005 through 008 in order before enabling the scheduled worker.**

## Configuration and operational safety

Configure these values in `.env.local` for development and in deployment secret settings for hosted environments:

| Variable | Purpose | Safe/default behavior |
|---|---|---|
| `SMARTSMS_USERNAME` | SmartSMS account username/email | Empty until configured |
| `SMARTSMS_API_KEY` | SmartSMS API credential | Empty; server-only |
| `SMARTSMS_SENDER_ID` | Configured/approved sender ID | Empty until configured; must satisfy sender ID validation |
| `SMS_ENABLED` | Explicit live-send feature flag | `false` |
| `SMS_TEST_MODE` | Force test-mode path | `true` unless explicitly set to `false` |
| `SMS_TEST_ALLOWLIST` | Comma-separated test recipient numbers | Empty until configured |
| `SMS_WORKER_SECRET` | Bearer secret for scheduled worker endpoint | Empty; worker returns 503 |
| `SMS_PROVIDER_RATE_LIMIT_CONFIRMED` | Operator confirmation that SmartSMS approved the configured rate | `false`; live sending remains locked |
| `SMS_MAX_SENDS_PER_MINUTE` | Database-enforced global send-start limit | `1`; requires provider confirmation before live use |
| `SMS_MAX_CONCURRENT_SENDS` | Global in-flight requests across workers | `1`, clamped to 1–5 |
| `SMS_WORKER_MAX_JOBS` | Maximum recipients processed per invocation | `1`, clamped to 100 |
| `SMS_CLAIM_LEASE_SECONDS` | Pre-send claim lease | `120`, clamped to 30–600 |
| `SMS_SEND_LEASE_SECONDS` | In-flight attempt lease | `60`, clamped to 30–600 |
| `SMS_MAX_RECIPIENTS_PER_BROADCAST` | Recipient cap | `5000` |
| `SMS_ESTIMATED_UNIT_PRICE_NGN` | Estimate-only unit price | `2.50` |

`SMS_TEST_MODE` is considered enabled unless its value is exactly `false`. Test mode requires eligible recipients to match the server-side allowlist, then marks each recipient `dry_run` without calling the SmartSMS send endpoint. A preview by itself does not create a broadcast or send a message.

Live sending requires test mode to be explicitly disabled, `SMS_ENABLED=true`, `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=true`, configured credentials, and a sender ID. The worker must also be scheduled with `SMS_WORKER_SECRET`. No live SMS was sent and no paid SMS credits were consumed during development.

## Status lifecycle

Per-recipient statuses include `queued`, `claimed`, `sending`, `dry_run`, `submitted`, `delivered`, `failed`, `unknown`, `skipped`, and `cancelled`.

- `dry_run`: intentionally skipped; no provider send request was made.
- `submitted`: SmartSMS returned `SUCCESS`; this is not proof of delivery.
- `delivered`: reserved for actual provider delivery evidence. No public delivery-report integration is currently implemented.
- `failed`: provider or application send failure.
- `unknown`: the provider may have accepted the request, but the application could not safely confirm the result; do not retry automatically.
- `skipped`: recipient eligibility changed after confirmation, so no send was attempted.
- `claimed`: a worker owns a renewable-by-recovery pre-send lease; expiration requeues safely.
- `sending`: the provider request may have started; expiration converts it to `unknown`, not `queued`.
- `cancelled`: recipient was stopped before provider submission.

Broadcast status and counters are derived from recipient outcomes. Test-only dry runs complete without increasing submitted or failed counts.

## Verification performed

- `npm test`: 23 tests passed, including worker lease recovery, duplicate prevention across concurrent worker invocations, rate deferral/backoff, test-mode no-send, cancellation, endpoint authorization, and ambiguous-outcome no-retry behavior.
- `npm run typecheck`: passed.
- `npm run build`: passed and includes `/api/internal/sms-worker`, `/sms`, `/sms-logs`, and `/api/webhooks/resend`.
- The Windows build emitted a native SWC loading warning but completed compilation and build successfully. Next.js also warned that it detected another lockfile in the parent downloads directory when inferring the workspace root.
- No SmartSMS send request was made during development.

## Known limitations and follow-up

- Audience preview paginates results in 1,000-row pages and the configured maximum broadcast size is 5,000.
- Contacts offers an “SMS selected” action alongside email selection.
- The logs page displays recipient phone numbers and resolved message content to authenticated staff. Retention and masking policy should be reviewed for production.
- SMS consent is recorded as a staff-controlled flag; this implementation does not capture consent evidence, source, or timestamp.
- The database enforces unique idempotency keys. A retry in the mounted composer reuses its key, and the server rejects reuse of that key for changed broadcast content or audience. A new deliberate submission uses a new key.
- Configure and monitor the deployment scheduler; queued work is durable but will not progress without scheduled worker invocations.
- Confirm SmartSMS request-rate and concurrency limits before turning on the explicit rate-confirmation gate.
- Balance lookup is only a provider account query; it does not reserve credits or guarantee a send will succeed.
- Existing authorization follows the application's current model: any authenticated staff account has broad access under the existing RLS policy pattern. There is no role-based separation of SMS privileges.

## Principal files

- `actions/sms.ts`
- `components/SMSComposer.tsx`
- `app/(app)/sms/page.tsx`
- `app/(app)/sms-logs/page.tsx`
- `lib/sms.ts`
- `lib/sms-worker.ts`
- `lib/sms-worker-store.ts`
- `lib/sms-worker-auth.ts`
- `lib/supabase/admin.ts`
- `lib/sms-audience.ts`
- `lib/sms-validation.ts`
- `lib/sms-pricing.ts`
- `supabase/migrations/004_sms_broadcasts.sql`
- `supabase/migrations/005_sms_dry_run_status.sql`
- `supabase/migrations/006_sms_client_reference.sql`
- `supabase/migrations/007_sms_skipped_status.sql`
- `supabase/migrations/008_sms_durable_worker.sql`
- `docs/smartsms-integration.md`
- `docs/smartsms-preproduction-audit.md`
- `tests/sms-validation.test.ts`
