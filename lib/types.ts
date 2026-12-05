export const ROLES = ["student", "donor", "prospect"] as const;
export type Role = (typeof ROLES)[number];
export type Stakeholder = {
  id: number; first_name: string; last_name: string; name: string; role: Role;
  matric_no: string | null; email: string | null; phone: string | null; active: boolean; opted_out: boolean;
  sms_opted_out?: boolean; sms_consent_status?: "unknown" | "opted_in" | "opted_out";
};
export const ROLE_LABEL: Record<Role, string> = { student: "Student", donor: "Donor", prospect: "Prospect" };
export const ROLE_PLURAL: Record<Role, string> = { student: "Students", donor: "Donors", prospect: "Prospects" };
