"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { sendChunk, startBroadcast } from "@/actions/broadcast";
import type { Audience } from "@/lib/audience";
import { fill, TAGS } from "@/lib/template";
import { ROLE_LABEL, type Stakeholder } from "@/lib/types";

export type Seg = "all" | "student" | "donor" | "prospect";
export type Sample = Pick<Stakeholder, "first_name" | "last_name" | "name" | "role" | "matric_no" | "email">;
export type Custom = { audience: Audience; total: number; label: string; note?: string; sample: Sample | null };
export type Counts = Record<Seg, { all: number; active: number }>;
const SEGS: [Seg, string][] = [["all", "All Stakeholders"], ["student", "Students"], ["donor", "Donors"], ["prospect", "Prospects"]];

export default function Composer({ counts, samples, initialSegment, custom }: { counts: Counts; samples: Record<Seg, Sample | null>; initialSegment: Seg; custom: Custom | null }) {
  const [seg, setSeg] = useState<Seg>(initialSegment);
  const [excl, setExcl] = useState(true);
  const [subject, setSubject] = useState("FUTES Notice");
  const [body, setBody] = useState("Dear {first_name},\n\nThis is an official notice from FUTES (futes.edu.ng).");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const eligible = (s: Seg) => (excl ? counts[s].active : counts[s].all);
  const matched = custom ? custom.total : eligible(seg);
  const sample = custom ? custom.sample : samples[seg];

  const send = async () => {
    if (!window.confirm(`Send this email to ${matched.toLocaleString()} people? This cannot be undone.`)) return;
    setBusy(true); setMsg(null); setProgress(null);
    const s = await startBroadcast({ audience: custom ? custom.audience : { kind: "segment", segment: seg, excludeInactive: excl }, subject, body });
    if ("error" in s) { setMsg({ text: s.error, bad: true }); setBusy(false); return; }
    let offset = 0, sent = 0, failed = 0;
    for (;;) {
      const r = await sendChunk(s.id, offset);
      if (r.error) { setMsg({ text: `Stopped after ${sent} sent: ${r.error}`, bad: true }); setBusy(false); return; }
      sent += r.sent; failed += r.failed; offset = r.next;
      setProgress({ done: offset, total: s.total });
      if (r.done) break;
    }
    setMsg({ text: `${sent} sent, ${failed} failed. See the Logs tab for details.` });
    setBusy(false);
  };

  return (
    <div className="split">
      <div>
        {custom ? (
          <div className="card">
            <div className="row sp"><h2>1. Audience</h2><strong>{matched.toLocaleString()} will receive it</strong></div>
            <p className="sub">{custom.label}</p>
            {custom.note && <p className="muted">{custom.note}</p>}
            <div className="row"><Link className="btn" href="/contacts">Back to contacts</Link><Link className="btn" href="/compose">Choose a category instead</Link></div>
          </div>
        ) : (
        <div className="card">
          <div className="row sp"><h2>1. Target Audience Segment</h2><strong>{matched.toLocaleString()} stakeholders matched</strong></div>
          <p className="sub">Only people with an email address are counted</p>
          <div className="seg">
            {SEGS.map(([k, label]) => (
              <button key={k} type="button" className="opt" aria-pressed={seg === k} onClick={() => setSeg(k)} disabled={busy}>{label}<small>{eligible(k).toLocaleString()} eligible</small></button>
            ))}
          </div>
          <label className="check"><input type="checkbox" checked={excl} onChange={(e) => setExcl(e.target.checked)} disabled={busy} /> Exclude inactive contacts <span className="muted">(Active only: {counts.all.active.toLocaleString()})</span></label>
        </div>
        )}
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
          <button className="btn pri" style={{ width: "100%", marginTop: 16 }} disabled={busy || !matched || !body.trim() || !subject.trim()} onClick={send}>
            {busy ? (progress ? `Sending ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}` : "Starting") : `Send email to ${matched.toLocaleString()} Stakeholders`}
          </button>
          {busy && <p className="muted">Keep this page open until it finishes.</p>}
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
