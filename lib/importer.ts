import type { Role } from "./types";

export type Field = "first_name" | "last_name" | "full_name" | "matric_no" | "category" | "email" | "phone";
export const FIELDS: { key: Field; label: string }[] = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name (surname)" },
  { key: "full_name", label: "Full name (one column)" },
  { key: "matric_no", label: "Matriculation number" },
  { key: "category", label: "Category" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
];
export type Mapping = Record<Field, number>;
export type Clean = { first_name: string; last_name: string; role: Role; matric_no: string | null; email: string | null; phone: string | null };
export type Options = { surnameFirst: boolean; defaultRole: Role | null; roleMap: Record<string, Role | "skip"> };
export type Result = { ok: Clean[]; issues: { row: number; reason: string }[]; skipped: number; duplicates: number; badEmails: number };

const slug = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
export const cell = (v: unknown) => (v == null || v instanceof Date ? "" : String(v).trim());

const SYN: Record<Field, string[]> = {
  first_name: ["firstname", "first", "givenname", "forename", "firstnames"],
  last_name: ["lastname", "surname", "familyname", "last"],
  full_name: ["name", "fullname", "names", "fullnames", "studentname", "nameofstudent", "donorname", "prospectname", "candidatename"],
  matric_no: ["matric", "matricno", "matricnumber", "matricnum", "matriculation", "matriculationno", "matriculationnumber", "regno", "regnumber", "registrationnumber", "registrationno"],
  category: ["category", "type", "role", "group", "class", "stakeholdertype", "stakeholder"],
  email: ["email", "emailaddress", "mail", "emailid"],
  phone: ["phone", "phonenumber", "mobile", "mobilenumber", "tel", "telephone", "gsm", "phoneno"],
};
const FALLBACK: Partial<Record<Field, string[]>> = { last_name: ["surname", "lastname"], matric_no: ["matric", "regno"], email: ["email"], phone: ["phone", "mobile"], category: ["category"] };

export function detectMapping(headers: unknown[]): Mapping {
  const hs = headers.map(slug);
  const map: Mapping = { first_name: -1, last_name: -1, full_name: -1, matric_no: -1, category: -1, email: -1, phone: -1 };
  const used = new Set<number>();
  for (const f of ["first_name", "last_name", "matric_no", "email", "phone", "category", "full_name"] as Field[]) {
    let i = hs.findIndex((h, k) => !used.has(k) && SYN[f].includes(h));
    if (i < 0 && FALLBACK[f]) i = hs.findIndex((h, k) => !used.has(k) && FALLBACK[f]!.some((w) => h.includes(w)));
    if (i >= 0) { map[f] = i; used.add(i); }
  }
  if (map.first_name >= 0 && map.last_name >= 0) map.full_name = -1;
  return map;
}

export function guessRole(v: string): Role | null {
  const s = slug(v);
  if (/^(stud|pupil|scholar|undergrad)/.test(s)) return "student";
  if (/^(don|benefact|sponsor|patron)/.test(s)) return "donor";
  if (/^(prospect|lead|applicant|candidate)/.test(s)) return "prospect";
  return null;
}

export function splitName(full: string, surnameFirst: boolean) {
  if (full.includes(",")) {
    const [last, ...rest] = full.split(",");
    return { first: rest.join(" ").trim().replace(/\s+/g, " "), last: last.trim() };
  }
  const p = full.trim().split(/\s+/).filter(Boolean);
  if (p.length < 2) return { first: p[0] ?? "", last: "" };
  return surnameFirst ? { first: p.slice(1).join(" "), last: p[0] } : { first: p.slice(0, -1).join(" "), last: p[p.length - 1] };
}

export function buildRows(rows: unknown[][], map: Mapping, o: Options, firstRowNumber: number): Result {
  const res: Result = { ok: [], issues: [], skipped: 0, duplicates: 0, badEmails: 0 };
  const seen = new Set<string>();
  rows.forEach((r, idx) => {
    if (r.every((c) => cell(c) === "")) return;
    const row = firstRowNumber + idx;
    const get = (f: Field) => (map[f] >= 0 ? cell(r[map[f]]) : "");
    let first = get("first_name"), last = get("last_name");
    if ((!first || !last) && map.full_name >= 0) {
      const s = splitName(get("full_name"), o.surnameFirst);
      first = first || s.first; last = last || s.last;
    }
    if (!first || !last) { res.issues.push({ row, reason: "Needs a first and last name" }); return; }

    const raw = get("category");
    const role: Role | "skip" | null = map.category >= 0 && raw ? (o.roleMap[raw.toLowerCase()] ?? guessRole(raw)) : o.defaultRole;
    if (role === "skip") { res.skipped++; return; }
    if (!role) { res.issues.push({ row, reason: raw ? `Unknown category "${raw}"` : "No category" }); return; }

    const matric = get("matric_no").toUpperCase().replace(/\s+/g, "") || null;
    if (role === "student" && !matric) { res.issues.push({ row, reason: `${first} ${last}: student without a matriculation number` }); return; }

    let email: string | null = get("email").toLowerCase() || null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { email = null; res.badEmails++; }

    const k = matric ? `m:${matric}` : email ? `e:${email}` : `n:${role}|${first}|${last}`.toLowerCase();
    if (seen.has(k)) { res.duplicates++; return; }
    seen.add(k);
    res.ok.push({ first_name: first, last_name: last, role, matric_no: matric, email, phone: get("phone") || null });
  });
  return res;
}
