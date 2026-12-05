import test from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { previewSmsAudience } from "../lib/sms-audience";

test("pages through audiences larger than Supabase's default row limit", async () => {
  const rows = Array.from({ length: 2505 }, (_, index) => {
    const nationalNumber = String(8000000000 + index);
    return {
      id: index + 1,
      first_name: "Test",
      last_name: `Recipient${index}`,
      name: `Test Recipient${index}`,
      role: "student",
      matric_no: null,
      phone: `234${nationalNumber}`,
      active: true,
      opted_out: false,
      sms_opted_out: false,
      sms_consent_status: "opted_in",
    };
  });
  const ranges: [number, number][] = [];
  const query = {
    select() { return this; },
    order() { return this; },
    eq() { return this; },
    in() { return this; },
    or() { return this; },
    async range(from: number, to: number) {
      ranges.push([from, to]);
      return { data: rows.slice(from, to + 1), error: null };
    },
  };
  const client = { from: () => query } as unknown as SupabaseClient;

  const result = await previewSmsAudience(client, { kind: "segment", segment: "all", excludeInactive: true });

  assert.equal(result.count, 2505);
  assert.deepEqual(ranges, [[0, 999], [1000, 1999], [2000, 2999]]);
});

test("deduplicates recipients after normalizing equivalent phone formats", async () => {
  const rows = [
    { id: 1, phone: "08012345678", active: true, opted_out: false, sms_opted_out: false, sms_consent_status: "opted_in" },
    { id: 2, phone: "+234 801 234 5678", active: true, opted_out: false, sms_opted_out: false, sms_consent_status: "opted_in" },
  ];
  const query = {
    select() { return this; },
    order() { return this; },
    eq() { return this; },
    in() { return this; },
    or() { return this; },
    async range() { return { data: rows, error: null }; },
  };
  const client = { from: () => query } as unknown as SupabaseClient;

  const result = await previewSmsAudience(client, { kind: "segment", segment: "all", excludeInactive: true });

  assert.equal(result.count, 1);
  assert.equal(result.duplicatePhones, 1);
});
