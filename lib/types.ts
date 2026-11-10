export type Role = "student" | "donor" | "dignitary";
export type Stakeholder = {
  id: number; first_name: string; last_name: string; name: string; role: Role;
  matric_no: string | null; email: string; phone: string | null; active: boolean; opted_out: boolean;
};
export const ROLE_LABEL: Record<Role, string> = { student: "Student", donor: "Donor", dignitary: "Dignitary" };
export const ROLE_PLURAL: Record<Role, string> = { student: "Students", donor: "Donors", dignitary: "Dignitaries" };
