# SmartSMS Integration

Verified from the official SmartSMS Nigeria website on 2026-11-30:

- Provider: <https://www.smartsms.ng>
- Official JSON API documentation: <https://www.smartsms.ng/pages/json-api>
- Official pricing: <https://www.smartsms.ng/pricing>
- Send endpoint: `POST https://www.smartsms.ng/api/sendsms.json`
- Balance endpoint: `GET https://www.smartsms.ng/api/balance/{username}/{apikey}`
- Request content type: `application/json`
- Authentication: JSON body fields `SMS.auth.username` and `SMS.auth.apikey`
- Sender field: `SMS.message.sender`
- Message field: `SMS.message.messagetext`
- Recipient field: `SMS.recipients.gsm[].msidn`
- Optional client reference: `SMS.recipients.gsm[].msgid`
- Nigerian international format: `234` followed by ten Nigerian mobile digits
- Sender ID: alphanumeric maximum 11 characters or numeric maximum 14 characters
- Provider responses include `SUCCESS`, authentication errors, invalid sender/message/recipient errors, insufficient credit and unknown errors.

SmartSMS’s public JSON documentation does not publish a callback/webhook signature mechanism or status-polling endpoint for delivery reports. The application therefore stores accepted/submitted status only and never labels a submitted message delivered.

The public pricing page currently shows:

- 1,000-9,999 units: ₦2.50/unit
- 10,000-49,999 units: ₦2.40/unit
- 50,000-99,999 units: ₦2.30/unit
- 100,000-999,999 units: ₦2.20/unit

The segment/cost values in this application are estimates. Their assumptions are:

- GSM-7: 160 characters in one segment, 153 characters per segment in multipart messages
- UCS-2: 70 characters in one segment, 67 characters per segment in multipart messages
- GSM-7 extension characters are counted as two units

SmartSMS documents a maximum 918-character message and a maximum 6 pages, but does not publish enough current encoding/billing detail to guarantee provider billing. Actual provider billing and delivery evidence remain authoritative.

## Safety

- Live sending requires `SMS_ENABLED=true`, `SMS_TEST_MODE=false`, and `SMS_PROVIDER_RATE_LIMIT_CONFIRMED=true`. The application default for all three is locked safe.
- Test mode defaults on and skips every provider request.
- Test mode also requires recipients to match `SMS_TEST_ALLOWLIST`.
- Per-recipient `msgid` references are stored as client references, not mislabeled as provider-generated message IDs.
- Credentials and API keys are server-only.
- SMS requires explicit consent fields and `opted_out` or `sms_opted_out` exclusion.

## Durable worker, recovery, and rate control

The browser only creates a durable broadcast and recipient queue. It does not send SMS or drive progress. A deployment scheduler must periodically `POST /api/internal/sms-worker` with `Authorization: Bearer <SMS_WORKER_SECRET>`. The worker uses a server-only Supabase service-role client; the secret and provider credentials are never returned to the browser. Without a configured scheduler and secret, broadcasts remain queued.

Apply migrations 005 through 008 in order after the earlier SMS migrations. Migration 008 adds atomic database claims and send-state transitions, claim leases, rate/concurrency coordination, recovery, and cancellation. The obsolete browser-callable `claim_sms_chunk` RPC is removed.

Recovery follows a strict no-duplicate rule:

- An expired `claimed` lease means the provider request was not started. The row safely returns to `queued`.
- An expired `sending` lease means the provider may have accepted the message. It becomes `unknown` and is never automatically retried.
- Timeouts, network errors, HTTP 408/429/5xx, malformed responses, and persistence failures after send begins are treated as ambiguous. The row remains `unknown` or transitions to `unknown` on lease expiry.
- Definite provider rejection is stored as `failed`. There is no automatic retry policy for failures.

The database serializes claims and protects each row with `FOR UPDATE SKIP LOCKED`, a claim token, and a lease. A separate global state row and expiring send leases enforce configured send spacing and maximum concurrent requests across worker instances. Cancellation atomically prevents further queued/claimed work; a request already in `sending` is allowed to finish, after which the broadcast becomes cancelled.

Server configuration:

| Variable | Default | Meaning |
|---|---:|---|
| `SMS_WORKER_SECRET` | empty | Required bearer secret for the scheduled worker endpoint |
| `SMS_PROVIDER_RATE_LIMIT_CONFIRMED` | `false` | Explicit operator gate; live sending remains disabled until SmartSMS approves the rate |
| `SMS_MAX_SENDS_PER_MINUTE` | `1` | Maximum starts per minute enforced by the database |
| `SMS_MAX_CONCURRENT_SENDS` | `1` | Global in-flight send ceiling, clamped to 1–5 |
| `SMS_WORKER_MAX_JOBS` | `1` | Maximum recipients handled in one worker invocation |
| `SMS_CLAIM_LEASE_SECONDS` | `120` | Pre-send lease; expiration requeues safely |
| `SMS_SEND_LEASE_SECONDS` | `60` | In-flight lease; expiration marks the outcome unknown |

These are application controls, not SmartSMS-approved limits. Public SmartSMS documentation reviewed for this integration does not establish a safe request rate or concurrency. Confirm both with SmartSMS, then configure the approved rate and only then deliberately enable live sending. HTTP 429/408/5xx and network ambiguity trigger conservative pacing backoff; none are automatically retried.

Test-mode broadcasts are processed by the same durable worker but only become `dry_run`; the provider adapter independently refuses provider calls when test mode is on or live sending is not enabled.
