"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import { runBroadcast } from "@/actions/broadcast";
import { fill, TAGS } from "@/lib/template";
import { ROLE_LABEL, type Stakeholder } from "@/lib/types";

type Seg = "all" | "student" | "donor" | "dignitary";
const SEGS: [Seg, string][] = [["all", "All Stakeholders"], ["student", "Students"], ["donor", "Donors"], ["dignitary", "Dignitaries"]];

export default function Composer({ people, initialSegment }: { people: Stakeholder[]; initialSegment: Seg }) {
  const [seg, setSeg] = useState<Seg>(initialSegment);
  const [excl, setExcl] = useState(true);
  const [subject, setSubject] = useState("FUTES Notice");
  const [body, setBody] = useState("Dear {first_name},\n\nThis is an official notice from FUTES (futes.edu.ng). Please log into your university stakeholder portal to review your schedule.");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const pool = (s: Seg) => people.filter((p) => !p.opted_out && (!excl || p.active) && (s === "all" || p.role === s));
  const matched = useMemo(() => pool(seg), [seg, excl, people]); // eslint-disable-line react-hooks/exhaustive-deps
  const sample = matched[0] ?? people[0];

  const send = () =>
    start(async () => {
      setMsg(null);
      const r = await runBroadcast({ segment: seg, subject, body, excludeInactive: excl });
      setMsg(r.error ? { text: r.error, bad: true } : { text: `${r.sent} sent, ${r.failed} failed. See the Logs tab for details.` });
    });

  return (
    <div className="split">
      <div>
      <div className="card">
        <div className="row sp"><h2>1. Target Audience Segment</h2><strong>{matched.length} stakeholders matched</strong></div>
        <p className="sub">Filter recipients by institutional category</p>
        <div className="seg">
          {SEGS.map(([k, label]) => (
            <button key={k} type="button" className="opt" aria-pressed={seg === k} onClick={() => setSeg(k)}>{label}<small>{pool(k).length} eligible</small></button>
          ))}
        </div>
        <label className="check"><input type="checkbox" checked={excl} onChange={(e) => setExcl(e.target.checked)} /> Exclude inactive contacts <span className="muted">(Active only: {people.filter((p) => p.active).length})</span></label>
      </div>
      <div className="card">
        <h2>2. Email Composition</h2>
        <p className="sub">Insert personalized tags into the message</p>
        <div className="row">
          {TAGS.map((t) => (
            <button key={t} type="button" className="chip" onClick={() => { setBody((b) => b + t); bodyRef.current?.focus(); }}>{t}</button>
          ))}
        </div>
        <label htmlFor="subject">Subject *</label>
        <input id="subject" type="text" value={subject} onChange={(e) => setSubject(e.target.value)} />
        <label htmlFor="body">Message *</label>
        <textarea id="body" ref={bodyRef} value={body} onChange={(e) => setBody(e.target.value)} style={{ minHeight: 200 }} />
        <button className="btn pri" style={{ width: "100%", marginTop: 16 }} disabled={pending || !matched.length || !body.trim() || !subject.trim()} onClick={send}>{pending ? "Sending" : `Send email to ${matched.length} Stakeholders`}</button>
        {msg && <p role="status" className={msg.bad ? "bad" : "ok"}>{msg.text}</p>}
      </div>
      </div>
      {sample && (
        <aside className="card sticky">
          <div className="row" style={{ marginBottom: 12 }}><strong>Live Recipient Preview</strong><span className="muted">Sample: {sample.name}</span></div>
          <div className="card" style={{ background: "var(--sunk)" }}>
            <div className="row sp"><strong>{sample.name}</strong><span className="muted">{ROLE_LABEL[sample.role]}</span></div>
            <span className="mono muted">{sample.email}{sample.matric_no ? ` . ${sample.matric_no}` : ""}</span>
          </div>
          <div className="card" style={{ margin: 0 }}><strong>{fill(subject, sample)}</strong><p style={{ whiteSpace: "pre-wrap", margin: "8px 0 0" }}>{fill(body, sample)}</p></div>
        </aside>
      )}
    </div>
  );
}
