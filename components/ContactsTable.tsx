"use client";
import Link from "next/link";
import { useState } from "react";
import RemoveButton from "./RemoveButton";
import { toggleActive, toggleSmsConsent } from "@/actions/stakeholders";
import { ROLE_LABEL, type Stakeholder } from "@/lib/types";

export default function ContactsTable({ rows, emptyText, smsStaff = false }: { rows: Stakeholder[]; emptyText: string; smsStaff?: boolean }) {
  const [sel, setSel] = useState<Set<number>>(new Set());
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOnPage = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const withEmail = rows.filter((r) => sel.has(r.id) && r.email).length;
  const outside = sel.size - rows.filter((r) => sel.has(r.id)).length;

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn" disabled={!rows.length} onClick={() => setSel(allOnPage ? new Set() : new Set(rows.map((r) => r.id)))}>{allOnPage ? "Unselect this page" : "Select everyone on this page"}</button>
      </div>
      <div className="tbl">
        <table className="frozen">
          <thead><tr><th><span className="sr">Select</span></th><th>Name</th><th>Matric No.</th><th>Category</th><th>Email</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td data-label="Select"><input type="checkbox" style={{ width: 20, height: 20 }} checked={sel.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.name}`} /></td>
                <td data-label="Name"><strong>{c.name}</strong></td>
                <td data-label="Matric No." className="mono">{c.matric_no || "-"}</td>
                <td data-label="Category">{ROLE_LABEL[c.role]}</td>
                <td data-label="Email" className="mono">{c.email || "-"}</td>
                <td data-label="Status">
                  <form action={toggleActive}>
                    <input type="hidden" name="id" value={c.id} /><input type="hidden" name="next" value={String(!c.active)} />
                    <button className="btn" aria-label={`${c.active ? "Deactivate" : "Activate"} ${c.name}`}>{c.active ? "Active" : "Inactive"}</button>
                  </form>
                  {smsStaff && (
                    <form action={toggleSmsConsent} style={{ marginTop: 6 }}>
                      <input type="hidden" name="id" value={c.id} />
                      <input type="hidden" name="next" value={String(c.sms_consent_status !== "opted_in")} />
                      <button className="btn" aria-label={`Change SMS consent for ${c.name}`}>
                        {c.sms_consent_status === "opted_in" ? "SMS opted in" : "SMS opt in"}
                      </button>
                    </form>
                  )}
                </td>
                <td data-label="Action"><RemoveButton id={c.id} name={c.name} /></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={7} className="muted">{emptyText}</td></tr>}
          </tbody>
        </table>
      </div>
      {sel.size > 0 && (
        <div className="selbar" role="region" aria-label="Selected contacts">
          <span><strong>{sel.size} selected</strong> <span className="muted">{outside > 0 ? "(including other pages) " : ""}. {withEmail} on this page have an email</span></span>
          <span className="row">
            <Link className="btn pri" href={`/compose?ids=${[...sel].join(",")}`}>Email selected</Link>
            <Link className="btn" href={`/sms?ids=${[...sel].join(",")}`}>SMS selected</Link>
            <button type="button" className="btn" onClick={() => setSel(new Set())}>Clear</button>
          </span>
        </div>
      )}
    </>
  );
}
