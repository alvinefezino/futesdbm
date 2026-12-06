"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSmsStaffContext } from "@/lib/sms-auth";
import { ROLES } from "@/lib/types";

const row = z
  .object({
    first_name: z.string().trim().min(1, "Enter a first name."),
    last_name: z.string().trim().min(1, "Enter a last name."),
    role: z.enum(ROLES),
    matric_no: z.string().trim().optional().transform((v) => (v ? v.toUpperCase() : null)),
    email: z.string().trim().toLowerCase().optional().transform((v) => v || null).pipe(z.string().email("Enter a valid email address.").nullable()),
    phone: z.string().trim().optional().transform((v) => v || null),
  })
  .refine((d) => d.role !== "student" || !!d.matric_no, { message: "Students need a matriculation number.", path: ["matric_no"] });

const dupe = "That matriculation number or email already exists.";

export async function addStakeholder(_: unknown, fd: FormData) {
  const p = row.safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: p.error.issues[0].message };
  const sb = await createClient();
  const { error } = await sb.from("stakeholders").insert({ ...p.data, active: true });
  if (error) return { error: error.code === "23505" ? dupe : error.message };
  revalidatePath("/contacts");
  redirect("/contacts");
}

export async function toggleActive(fd: FormData) {
  const sb = await createClient();
  await sb.from("stakeholders").update({ active: fd.get("next") === "true" }).eq("id", Number(fd.get("id")));
  revalidatePath("/contacts");
}

export async function toggleSmsConsent(fd: FormData) {
  const context = await getSmsStaffContext();
  if (!context) return; // only designated SMS staff may change consent
  const { client: sb } = context;
  const optedIn = fd.get("next") === "true";
  await sb.from("stakeholders").update({
    sms_consent_status: optedIn ? "opted_in" : "opted_out",
    sms_opted_out: !optedIn,
  }).eq("id", Number(fd.get("id")));
  revalidatePath("/contacts");
  revalidatePath("/sms");
}

const cleanRow = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().min(1).max(100),
  role: z.enum(ROLES),
  matric_no: z.string().trim().max(60).nullable(),
  email: z.string().trim().toLowerCase().email().nullable(),
  phone: z.string().trim().max(40).nullable(),
});

// Called by the import page in batches of 500 rows.
export async function importBatch(input: unknown): Promise<{ saved: number; failed: string[]; error?: string }> {
  const p = z.array(cleanRow).max(1000).safeParse(input);
  if (!p.success) return { saved: 0, failed: [], error: "Some rows in this batch were not valid." };
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { saved: 0, failed: [], error: "Your session ended. Sign in again." };

  let saved = 0;
  const failed: string[] = [];
  const run = async (list: z.infer<typeof cleanRow>[], conflict?: string) => {
    if (!list.length) return;
    const save = (rows: z.infer<typeof cleanRow>[]) => (conflict ? sb.from("stakeholders").upsert(rows, { onConflict: conflict }) : sb.from("stakeholders").insert(rows));
    const { error } = await save(list);
    if (!error) { saved += list.length; return; }
    for (const r of list) {
      const { error: e } = await save([r]);
      if (e) failed.push(`${r.first_name} ${r.last_name}: ${e.code === "23505" ? "matriculation number or email already used by another record" : e.message}`);
      else saved++;
    }
  };
  await run(p.data.filter((r) => r.matric_no), "matric_no");
  await run(p.data.filter((r) => !r.matric_no && r.email), "email");
  await run(p.data.filter((r) => !r.matric_no && !r.email));
  revalidatePath("/contacts");
  revalidatePath("/");
  return { saved, failed };
}

export async function deleteStakeholder(id: number) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return;
  await sb.from("stakeholders").delete().eq("id", id);
  revalidatePath("/contacts");
  revalidatePath("/");
}
