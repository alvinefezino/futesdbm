export type SmsStaffIdentity = {
  app_metadata?: Record<string, unknown> | null;
  user_metadata?: Record<string, unknown> | null;
} | null | undefined;

export function isSmsStaffUser(user: SmsStaffIdentity): boolean {
  return user?.app_metadata?.sms_staff === true;
}
