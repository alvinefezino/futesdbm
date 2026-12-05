import { timingSafeEqual } from "node:crypto";

export function isSmsWorkerAuthorized(authorization: string | null, expectedSecret: string | undefined): boolean {
  if (!expectedSecret || expectedSecret.length < 32 || !authorization?.startsWith("Bearer ")) return false;
  const provided = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(expectedSecret);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
