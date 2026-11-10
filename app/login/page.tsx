"use client";
import { useActionState } from "react";
import ThemeToggle from "@/components/ThemeToggle";
import { login } from "@/actions/auth";

export default function Login() {
  const [state, action, pending] = useActionState(login, null);
  return (
    <div className="login">
      <div style={{ float: "right" }}><ThemeToggle /></div>
      <div className="eyebrow">Institutional Communications Directorate</div>
      <h1>Staff sign in</h1>
      <p className="sub">futes.edu.ng stakeholder registry and broadcast console.</p>
      <form action={action} className="card">
        <label htmlFor="email" style={{ marginTop: 0 }}>Email</label>
        <input id="email" name="email" type="email" required autoComplete="email" />
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" required autoComplete="current-password" />
        {state?.error && <p className="bad" role="alert">{state.error}</p>}
        <button className="btn pri" disabled={pending} style={{ marginTop: 16, width: "100%" }}>{pending ? "Signing in" : "Sign in"}</button>
      </form>
    </div>
  );
}
