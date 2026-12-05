# SmartSMS Pre-production Audit

**Scope:** Review of the SmartSMS implementation and its interaction with the existing Resend email channel. This was an audit with narrowly scoped safety fixes, not a rewrite.

## Executive summary

The SMS sender is now a database-backed worker with expiring claims, conservative recovery, atomic result updates, cancellation, global pacing, and a live-send confirmation gate. The production build and live Supabase migration have **not** yet been verified for this remediation. `SMS_TEST_MODE` remains enabled by default and live sending requires `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=true` in addition to the pre-existing flags.

**Do not enable live sending yet.** Apply and verify migration 008, configure and exercise the scheduled worker, confirm the provider-permitted rate/concurrency with SmartSMS, and rotate the service-role credential shared earlier in the conversation. No live SMS was sent, test mode was not disabled, and no credits were consumed during remediation.

## Findings

### Critical

1. **Previously shared Supabase service-role credential — rotation required.** A service-role key was included in the conversation history. Treat it as compromised: rotate it in Supabase, update deployment secrets, and review access logs. The key is not reproduced here. No confirmation of rotation was available during this audit.

### High

1. **Deployment activation remains a blocker.** Migration 008 and an authenticated scheduled POST to `/api/internal/sms-worker` are required for durable processing. Without the migration, the new code will fail closed; without the scheduler and a 32+ character `SMS_WORKER_SECRET`, queued broadcasts will remain queued. These deployment steps were not performed or verified here. No local PostgreSQL server was available, so the SQL migration could not be executed in an isolated database; it was not applied to the live Supabase project.
2. **SmartSMS rate/concurrency approval is still external.** The database now enforces `SMS_MAX_SENDS_PER_MINUTE` and `SMS_MAX_CONCURRENT_SENDS` globally, defaulting to 1 each. These defaults are conservative application controls, not asserted SmartSMS limits. Obtain explicit permitted rate and concurrency from the provider before setting `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=true`.

### Medium

1. **Accepted is not delivered.** The provider's documented `SUCCESS` response is treated as `submitted`; there is no verified public delivery callback or polling contract in the integration. The app must not interpret this as delivery confirmation. Delivery reporting requires a provider-supported receipt/status contract.
2. **Consent check and provider submission cannot be atomic.** The worker rechecks current opt-out, consent, activity, and phone immediately before a live request. A contact can still change after that check and before provider acceptance; retain consent governance and provider-side suppression where available.
3. **Migration 008 quarantines legacy claims.** Pre-remediation rows left `queued` with a prior `claimed_at` are marked `unknown` during migration to avoid accidental duplicate sends. Review those records operationally; do not retry them without verifying their provider outcome.

### Low

1. **Lint is not configured.** `package.json` has no lint script and ESLint is not installed as a project dependency. `npm run lint` therefore cannot run. This audit did not add tooling.
2. **Build environment warnings.** `npm run build` succeeds, but Next reports that the installed Windows SWC native module is not a valid Win32 application and falls back; it also infers the workspace root from a parent `package-lock.json`. These warnings did not fail compilation or route generation, but should be resolved in the deployment/build environment.
3. **Pricing is an estimate.** Segment counting uses GSM-7/UCS-2 encoding rules and the configured unit price, but actual provider billing can vary. Check the SmartSMS balance/account price before campaigns; the estimate does not reserve credits.

## Checklist and evidence

| Area | Audit result |
|---|---|
| SmartSMS request | Uses the documented JSON send endpoint and nested `SMS.auth`, `SMS.message`, and `SMS.recipients.gsm` structure. Sends one recipient per provider request and uses a client reference for correlation. |
| Provider response | Validates `response.status`, expected `totalsent`, and non-negative finite `cost`. A malformed/inconsistent success response and network/timeout/5xx outcome are recorded as `unknown`, preventing an unsafe automatic retry. A documented rejection is a failure. Recipient outcome write errors now stop chunk progress and are surfaced rather than silently reporting completion. |
| Database migrations | Migration 008 is added but not applied or tested against a PostgreSQL instance. It atomically creates broadcasts and logs; restricts SMS table writes; replaces the user-callable chunk claim; adds expiring worker/send leases, recovery, cancellation and global pacing; and quarantines legacy claims. |
| Audience paging | `lib/sms-audience.ts` fetches 1,000-row pages and continues until a short page. Focused test covers 2,505 contacts, above the default Supabase row limit. Broadcast cap is clamped to 5,000. |
| Test mode | Defaults to enabled unless `SMS_TEST_MODE=false`. The server validates the test allowlist at broadcast creation; the worker writes `dry_run` without calling SmartSMS. The provider adapter independently refuses to send while test mode is on or live flags/rate approval are absent. |
| Phone handling | Accepts supported Nigerian mobile local and `234` formats, normalizes to country-code digits, rejects malformed/ambiguous inputs, and excludes duplicate normalized numbers. Other countries are intentionally unsupported without country metadata. |
| Idempotency and concurrency | Broadcast plus recipient-log creation is transactional. The database unique idempotency key and unique recipient phone constraint prevent duplicate records. Worker claims use row locks, `SKIP LOCKED`, and a unique claim token; a global state-row lock serializes pacing/claim decisions and expiring send leases cap concurrent requests. |
| Consent/opt-out | Eligible contacts must have `sms_consent_status='opted_in'`, `sms_opted_out=false`, and global `opted_out=false`. Consent and contact eligibility are rechecked directly before each live provider request. |
| Costs and lengths | Estimates are computed from each personalized message, not just the unexpanded template. Messages exceeding SmartSMS's documented 918-character cap after personalization are rejected. Cost is estimated from segment totals and configured unit price. |
| Browser closure and recovery | The browser only enqueues work. Expired pre-send `claimed` rows return to `queued`; expired `sending` rows become `unknown` and are never retried. Cancellation prevents queued/claimed sends; an already `sending` attempt is allowed to resolve. |
| Resend regression | The SMS audit did not modify `lib/email.ts` or the Resend webhook. The production build includes `/api/webhooks/resend` and existing email routes. No real Resend integration message was sent as part of this audit. |

## Safe fixes made during this audit

- Paginated audience retrieval and added a test above the 1,000-row default result limit.
- Tightened Nigerian mobile-number validation and added rejection coverage.
- Validated provider response fields and classified ambiguous outcomes as `unknown`.
- Enforced provider-send test-mode and `SMS_ENABLED` guards inside the provider adapter.
- Replaced browser-driven sending with a secret-protected scheduled worker and server-only service-role access.
- Added SQL atomic broadcast creation, locking, expiring claim/send leases, safe recovery, atomic completion, cancellation, global rate/concurrency limits, and legacy-claim quarantine.
- Restricted authenticated SMS table access to reads and moved queue mutations behind privileged RPCs.
- Added provider throttling backoff while preserving 408/429/5xx/network ambiguity as `unknown`.
- Recomputed estimates per personalized recipient, rejected invalid price configuration instead of showing a zero estimate, and blocked personalized messages exceeding 918 characters.
- Rechecked opt-out, SMS consent, activity, and phone immediately before live sending; recorded newly ineligible rows as `skipped`.
- Added client-reference uniqueness, capped RPC claims at 100, and made idempotent retries reject changed send intent.
- Stopped chunk progress and surfaced database errors when persisting recipient outcomes or aggregate totals fails.
- Added selected-contact SMS access and log filters for `unknown` and `skipped`.
- Updated the feature report and migration instructions.

## Migration and release instructions

1. Rotate the previously shared Supabase service-role key and replace it in every environment.
2. Apply migrations 005–008 in order after the earlier schema migrations. In particular, verify migration 008 RPC signatures, RLS write restrictions, state/lease tables, and status constraints. Review `LEGACY_BROWSER_CLAIM_UNKNOWN` rows; never blindly retry them.
3. Configure a random `SMS_WORKER_SECRET` of at least 32 characters in server-only deployment secrets and schedule POST requests to `/api/internal/sms-worker` with the bearer header. Verify unauthorized requests get 401 and the scheduled test-mode worker records only dry runs.
4. Ask SmartSMS to confirm approved request rate, concurrency, and Retry-After/throttling behavior. Keep `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=false`, `SMS_TEST_MODE=true`, and `SMS_ENABLED=false` until confirmed and verified.
5. Review access logs and operationally reconcile only outcomes that SmartSMS can verify. Never retry `unknown` rows without verifying provider status.

## Validation

- `npm test`: passed, 23 tests, including simulated lease recovery, duplicate prevention across concurrent worker invocations, rate deferral/backoff, test-mode no-send, cancellation, endpoint authorization, and ambiguous-outcome no-retry. Database RPC behavior still requires isolated/staging PostgreSQL integration testing.
- `npm run typecheck`: passed.
- `npm run build`: passed; includes `/api/internal/sms-worker`, SMS routes, and the Resend webhook. Next emitted its existing Windows SWC and parent-lockfile workspace warnings.
- `npm run lint`: unavailable; no `lint` script is defined.
- `git diff --check`: passed (Git emitted existing line-ending warnings).
- No live SmartSMS send was attempted; no flags were changed to enable live sends and no credits were consumed.

## Official SmartSMS references reviewed

- [SmartSMS JSON API documentation](https://www.smartsms.ng/pages/json-api)
- [SmartSMS pricing](https://www.smartsms.ng/pricing)
- [SmartSMS network coverage](https://www.smartsms.ng/coverage)
