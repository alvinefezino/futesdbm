import test from "node:test";
import assert from "node:assert/strict";
import { isSmsStaffUser } from "../lib/sms-access";

test("SMS staff access requires the trusted app_metadata claim", () => {
  const userMetadataOnly = { user_metadata: { sms_staff: true } };
  assert.equal(isSmsStaffUser({ app_metadata: { sms_staff: true } }), true);
  assert.equal(isSmsStaffUser({ app_metadata: { sms_staff: false } }), false);
  assert.equal(isSmsStaffUser({ app_metadata: { sms_staff: "true" } }), false);
  assert.equal(isSmsStaffUser(userMetadataOnly), false);
  assert.equal(isSmsStaffUser(null), false);
  assert.equal(isSmsStaffUser(undefined), false);
});
