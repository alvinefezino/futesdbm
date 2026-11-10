import { createClient } from "@/lib/supabase/server";
import Composer from "@/components/Composer";
import type { Stakeholder } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default async function Compose({ searchParams }: { searchParams: Promise<{ segment?: string }> }) {
  const { segment } = await searchParams;
  const sb = await createClient();
  const { data } = await sb.from("stakeholders").select("*").order("id");
  const seg = (["student", "donor", "dignitary"].includes(segment ?? "") ? segment : "all") as "all" | "student" | "donor" | "dignitary";
  return (
    <>
      <h1>Compose Multichannel Broadcast</h1>
      <p className="sub">Send bulk email to students, donors, or dignitaries.</p>
      <Composer people={(data ?? []) as Stakeholder[]} initialSegment={seg} />
    </>
  );
}
