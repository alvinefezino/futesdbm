import { ROLE_LABEL, type Stakeholder } from "./types";

type P = Pick<Stakeholder, "first_name" | "last_name" | "role" | "matric_no">;
export const TAGS = ["{name}", "{first_name}", "{last_name}", "{matric_no}", "{category}"];
export const fill = (t: string, s: P) =>
  t.replaceAll("{name}", `${s.first_name} ${s.last_name}`).replaceAll("{first_name}", s.first_name).replaceAll("{last_name}", s.last_name).replaceAll("{matric_no}", s.matric_no ?? "").replaceAll("{category}", ROLE_LABEL[s.role]);
