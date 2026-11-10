"use client";
import { useState, useTransition } from "react";
import { deleteStakeholder } from "@/actions/stakeholders";

export default function RemoveButton({ id, name }: { id: number; name: string }) {
  const [ask, setAsk] = useState(false);
  const [pending, start] = useTransition();
  if (!ask) return <button type="button" className="btn" onClick={() => setAsk(true)} aria-label={`Remove ${name}`}>Remove</button>;
  return (
    <span className="row" style={{ flexWrap: "nowrap" }}>
      <button type="button" className="btn pri" disabled={pending} onClick={() => start(async () => { await deleteStakeholder(id); })}>{pending ? "Removing" : "Confirm"}</button>
      <button type="button" className="btn" disabled={pending} onClick={() => setAsk(false)}>Cancel</button>
    </span>
  );
}
