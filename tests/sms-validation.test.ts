import test from "node:test";
import assert from "node:assert/strict";
import { normalizeNigeriaPhone } from "../lib/sms-validation";
import { estimateSmsSegments, estimateSmsCost, withinSmartSmsLimit } from "../lib/sms-pricing";
import { fill } from "../lib/template";

test("normalises Nigerian local and international numbers", () => {
  assert.deepEqual(normalizeNigeriaPhone("08012345678"), { ok: true, phone: "2348012345678" });
  assert.deepEqual(normalizeNigeriaPhone("+234 801 234 5678"), { ok: true, phone: "2348012345678" });
  assert.deepEqual(normalizeNigeriaPhone("2348012345678"), { ok: true, phone: "2348012345678" });
  assert.deepEqual(normalizeNigeriaPhone("+234 (801) 234-5678"), { ok: true, phone: "2348012345678" });
});

test("rejects missing and ambiguous phone numbers", () => {
  assert.equal(normalizeNigeriaPhone("").ok, false);
  assert.equal(normalizeNigeriaPhone("123").ok, false);
  assert.equal(normalizeNigeriaPhone("+800123").ok, false);
  assert.equal(normalizeNigeriaPhone("8012345678").ok, false);
  assert.equal(normalizeNigeriaPhone("phone: 08012345678").ok, false);
  assert.equal(normalizeNigeriaPhone("0112345678").ok, false);
});

test("estimates GSM-7 and Unicode segments", () => {
  assert.equal(estimateSmsSegments("Hello FUTES").segments, 1);
  assert.equal(estimateSmsSegments("a".repeat(161)).segments, 2);
  assert.equal(estimateSmsSegments("Hello ₦").encoding, "UCS-2");
  assert.equal(estimateSmsSegments("😀").segments, 1);
});

test("estimates cost from segments", () => {
  assert.equal(estimateSmsCost(4, 2.5), 10);
  assert.equal(estimateSmsCost(3, 2.4), 7.2);
});

test("enforces the provider length limit after Unicode-aware personalization", () => {
  assert.equal(withinSmartSmsLimit("a".repeat(918)), true);
  assert.equal(withinSmartSmsLimit("a".repeat(919)), false);
  assert.equal(withinSmartSmsLimit("😀".repeat(918)), true);
  assert.equal(withinSmartSmsLimit("😀".repeat(919)), false);
});

test("fills all supported template tags", () => {
  const text = "{name}|{first_name}|{last_name}|{matric_no}|{category}";
  const filled = fill(text, {
    first_name: "Ada",
    last_name: "Okafor",
    role: "student",
    matric_no: "FUTES/001",
  });
  assert.equal(filled, "Ada Okafor|Ada|Okafor|FUTES/001|Student");
});
