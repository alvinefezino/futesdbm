import "server-only";
import { createClient } from "@/lib/supabase/server";
import { isSmsStaffUser } from "@/lib/sms-access";

export async function getSmsStaffContext() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error) throw error;
  if (!user || !isSmsStaffUser(user)) return null;
  return { client, user };
}
