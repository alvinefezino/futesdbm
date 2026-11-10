"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Papa from "papaparse";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const row = z
  .object({
    first_name: z.string().trim().min(1, "Enter a first name."),
    last_name: z.string().trim().min(1, "Enter a last name."),
    role: z.enum(["student", "donor", "dignitary"]),
    matric_no: z.string().trim().optional().transform((v) => (v ? v.toUpperCase() : null)),
    email: z.string().trim().email("Enter a valid email address."),
    phone: z.string().trim().optional().transform((v) => v || null),
  })
  .refine((d) => d.role !== "student" || !!d.matric_no, { message: "Students need a matriculation number.", path: ["matric_no"] });

const dupe = "That matriculation number already exists.";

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

export async function importCsv(fd: FormData) {
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) redirect("/contacts?imported=0");
  const parsed = Papa.parse<Record<string, string>>(await file.text(), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase() });
  const rows = parsed.data.flatMap((r) => {
    const p = row.safeParse(r);
    return p.success ? [{ ...p.data, active: r.active !== "0" && r.active !== "false" }] : [];
  });
  const skipped = parsed.data.length - rows.length;
  if (rows.length) {
    const sb = await createClient();
    const { error } = await sb.from("stakeholders").insert(rows);
    if (error) redirect(`/contacts?error=${encodeURIComponent(error.code === "23505" ? "Import stopped: a matriculation number in the file already exists." : error.message)}`);
  }
  revalidatePath("/contacts");
  redirect(`/contacts?imported=${rows.length}&skipped=${skipped}`);
}

export async function deleteStakeholder(id: number) {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return;
  await sb.from("stakeholders").delete().eq("id", id);
  revalidatePath("/contacts");
  revalidatePath("/");
}
