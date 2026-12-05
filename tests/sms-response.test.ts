import test from "node:test";
import assert from "node:assert/strict";
import { parseRetryAfterSeconds, parseSmartSmsResponse } from "../lib/sms-response";

test("parses numeric and HTTP-date Retry-After values with a bounded delay", () => {
  const now = Date.parse("2026-12-01T00:00:00Z");
  assert.equal(parseRetryAfterSeconds("30", now), 30);
  assert.equal(parseRetryAfterSeconds("Tue, 01 Dec 2026 00:01:00 GMT", now), 60);
  assert.equal(parseRetryAfterSeconds("7200", now), 3600);
  assert.equal(parseRetryAfterSeconds(null, now), undefined);
});

test("accepts documented SmartSMS success with the expected recipient count", () => {
  assert.deepEqual(
    parseSmartSmsResponse({ response: { status: "SUCCESS", totalsent: "1", cost: "1" } }, 1),
    { ok: true, status: "SUCCESS", totalSent: 1, cost: 1 },
  );
});

test("preserves provider-declared failures as definite failures", () => {
  assert.deepEqual(
    parseSmartSmsResponse({ response: { status: "INVALID_RECIPIENT" } }, 1),
    { ok: false, status: "INVALID_RECIPIENT", uncertain: false },
  );
});

test("treats malformed or inconsistent success responses as uncertain", () => {
  assert.deepEqual(
    parseSmartSmsResponse({ response: { status: "SUCCESS", totalsent: "0", cost: "0" } }, 1),
    { ok: false, status: "INCONSISTENT_SUCCESS_RESPONSE", uncertain: true },
  );
  assert.deepEqual(
    parseSmartSmsResponse("not-json", 1),
    { ok: false, status: "MALFORMED_RESPONSE", uncertain: true },
  );
});
