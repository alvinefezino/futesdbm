"use client";
import Link from "next/link";
import { useActionState, useState } from "react";
import { addStakeholder } from "@/actions/stakeholders";

export default function NewStakeholder() {
  const [state, action, pending] = useActionState(addStakeholder, null);
  const [role, setRole] = useState("student");
  return (
    <div style={{ maxWidth: 480 }}>
      <h1>Add Stakeholder</h1>
      <p className="sub">Create a directory record.</p>
      <form action={action} className="card">
        <label htmlFor="first_name" style={{ marginTop: 0 }}>First name</label><input id="first_name" name="first_name" type="text" required autoComplete="given-name" />
        <label htmlFor="last_name">Last name</label><input id="last_name" name="last_name" type="text" required autoComplete="family-name" />
        <label htmlFor="role">Category</label>
        <select id="role" name="role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="student">Student</option><option value="donor">Donor</option><option value="dignitary">Dignitary</option>
        </select>
        {role === "student" && (<><label htmlFor="matric_no">Matriculation number</label><input id="matric_no" name="matric_no" type="text" required autoCapitalize="characters" /></>)}
        <label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" />
        <label htmlFor="phone">Phone (optional)</label><input id="phone" name="phone" type="text" placeholder="+234 ..." autoComplete="tel" />
        {state?.error && <p className="bad" role="alert">{state.error}</p>}
        <div className="row" style={{ marginTop: 16 }}>
          <button className="btn pri" disabled={pending}>{pending ? "Saving" : "Save record"}</button>
          <Link className="btn" href="/contacts">Cancel</Link>
        </div>
      </form>
    </div>
  );
}
