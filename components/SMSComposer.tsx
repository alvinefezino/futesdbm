"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { createSmsBroadcast, getSmsReadiness, previewSmsAudienceAction } from "@/actions/sms";
import type { Audience } from "@/lib/audience";
import { estimateSmsSegments } from "@/lib/sms-pricing";
import { fill, TAGS } from "@/lib/template";
import { ROLES, ROLE_LABEL, ROLE_PLURAL, type Role } from "@/lib/types";

type Preview = {
  count: number;
  missingPhone: number;
  invalidPhone: number;
  optedOut: number;
  inactive: number;
  noConsent: number;
  duplicatePhones: number;
  overLimitCount: number;
  estimatedSegments: number | null;
  estimatedCost: number | null;
  sample: { name: string; first_name: string; last_name: string; role: Role; matric_no: string | null; phone: string } | null;
};

export default function SMSComposer({ initialAudience }: { initialAudience: Audience }) {
  const [audience, setAudience] = useState<Audience>(initialAudience);
  const [segment, setSegment] = useState<"all" | Role>(initialAudience.kind === "segment" ? initialAudience.segment : "all");
  const [excludeInactive, setExcludeInactive] = useState(initialAudience.kind === "segment" ? initialAudience.excludeInactive : true);
  const [body, setBody] = useState("Dear {first_name},\n\nThis is an official notice from FUTES (futes.edu.ng).");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [readiness, setReadiness] = useState<any>(null);
  const [estimating, setEstimating] = useState(false);
  const idempotencyKeyRef = useRef<string | null>(null);
  const idempotencyIntentRef = useRef<string | null>(null);
  const [senderId, setSenderId] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    getSmsReadiness().then((value) => {
      if (!value.authorized) {
        setReadiness(null);
        setMsg({ text: "SMS access is restricted to designated SMS staff.", bad: true });
        return;
      }
      setReadiness(value);
      setSenderId(value.senderId || "");
    }).catch(() => {
      setMsg({ text: "Could not verify SMS staff access.", bad: true });
    });
  }, []);

  useEffect(() => {
    if (initialAudience.kind === "segment") {
      setAudience({ kind: "segment", segment, excludeInactive });
    }
  }, [segment, excludeInactive, initialAudience.kind]);

  const selectedAudience = useMemo(() => audience, [audience]);
  useEffect(() => {
    let active = true;
    setEstimating(true);
    const timer = setTimeout(() => {
      previewSmsAudienceAction({ audience: selectedAudience, body })
        .then((value) => {
          if (!active) return;
          if (!("error" in value)) setPreview(value as Preview);
          if ("error" in value) setMsg({ text: value.error ?? "Could not preview SMS recipients.", bad: true });
        })
        .catch(() => {
          if (active) setMsg({ text: "Could not calculate the SMS audience estimate.", bad: true });
        })
        .finally(() => {
          if (active) setEstimating(false);
        });
    }, 350);
    return () => { active = false; clearTimeout(timer); };
  }, [selectedAudience, body]);

  const sampleMessage = preview?.sample ? fill(body, preview.sample) : body;
  const segmentEstimate = estimateSmsSegments(sampleMessage);
  const estimatedSegments = preview?.estimatedSegments ?? 0;
  const estimatedCost = preview?.estimatedCost ?? 0;
  const invalidPrice = readiness?.estimatedPriceError === true;

  function chooseSegment(next: "all" | Role) {
    setSegment(next);
    setAudience({ kind: "segment", segment: next, excludeInactive });
  }

  async function runDryRun() {
    setMsg(null);
    const value = await previewSmsAudienceAction({ audience, body });
    if ("error" in value) setMsg({ text: value.error ?? "Could not preview SMS recipients.", bad: true });
    else setPreview(value as Preview);
  }

  async function send() {
    setBusy(true);
    setMsg(null);
    setProgress(null);
    const intent = JSON.stringify({ audience, body, senderId });
    if (idempotencyIntentRef.current !== intent) {
      idempotencyKeyRef.current = null;
      idempotencyIntentRef.current = intent;
    }
    const idempotencyKey = idempotencyKeyRef.current ?? crypto.randomUUID();
    idempotencyKeyRef.current = idempotencyKey;
    let created;
    try {
      created = await createSmsBroadcast({
        audience,
        body,
        senderId,
        idempotencyKey,
        confirmed: true,
      });
    } catch {
      setMsg({ text: "Connection interrupted while creating the broadcast. Retry to safely reuse the same request key.", bad: true });
      setBusy(false);
      return;
    }
    if ("error" in created) {
      setMsg({ text: created.error ?? "Could not create the SMS broadcast.", bad: true });
      setBusy(false);
      return;
    }
    setProgress({ done: 0, total: created.total });
    setMsg(created.reused
      ? { text: `This request already exists with status "${created.status}". No duplicate broadcast was created.` }
      : {
        text: created.mode === "test"
          ? `Test dry-run broadcast queued for server processing: ${created.total} recipient(s). No provider requests will be made.`
          : `Broadcast queued for server processing: ${created.total} recipient(s).`,
      });
    idempotencyKeyRef.current = null;
    idempotencyIntentRef.current = null;
    setBusy(false);
  }

  return (
    <div className="split">
      <div>
        <div className="card">
          <div className="row sp"><h2>1. SMS Audience</h2><strong>{preview ? `${preview.count.toLocaleString()} eligible` : "Calculating"}</strong></div>
          {initialAudience.kind === "segment" ? (
            <>
              <div className="seg">
                {(["all", ...ROLES] as ("all" | Role)[]).map((value) => (
                  <button key={value} type="button" className="opt" aria-pressed={segment === value} onClick={() => chooseSegment(value)} disabled={busy}>
                    {value === "all" ? "All Stakeholders" : ROLE_PLURAL[value]}
                  </button>
                ))}
              </div>
              <label className="check"><input type="checkbox" checked={excludeInactive} onChange={(e) => setExcludeInactive(e.target.checked)} disabled={busy} /> Exclude inactive contacts</label>
            </>
          ) : (
            <p className="sub">{initialAudience.kind === "ids" ? "Hand-selected contacts" : "Filtered contacts"} <Link className="btn" href="/contacts">Change audience</Link></p>
          )}
          {preview && (
            <p className="muted">
              Missing phone: {preview.missingPhone} . Invalid phone: {preview.invalidPhone} . Opted out: {preview.optedOut} . No consent: {preview.noConsent} . Duplicate phone: {preview.duplicatePhones}
            </p>
          )}
          {!!preview?.overLimitCount && <p className="bad">{preview.overLimitCount.toLocaleString()} personalized message(s) exceed SmartSMS's 918-character limit.</p>}
        </div>

        <div className="card">
          <h2>2. Compose SMS</h2>
          <label htmlFor="sms-sender" style={{ marginTop: 0 }}>Sender ID</label>
          <input id="sms-sender" value={senderId} onChange={(e) => setSenderId(e.target.value)} disabled={busy} />
          <div className="row" style={{ marginTop: 8 }}>
            {TAGS.map((tag) => (
              <button key={tag} type="button" className="chip" onClick={() => setBody((value) => value + tag)} disabled={busy}>{tag}</button>
            ))}
          </div>
          <label htmlFor="sms-body">Message *</label>
          <textarea id="sms-body" value={body} onChange={(e) => setBody(e.target.value)} maxLength={918} disabled={busy} />
          <p className="muted">
            Sample: {segmentEstimate.characters} encoding units . {segmentEstimate.encoding} . Estimated {segmentEstimate.segments} segment(s)
          </p>
          <p className="muted">
            {estimating ? "Updating personalized estimate..." : invalidPrice
              ? "Estimated cost unavailable: check SMS_ESTIMATED_UNIT_PRICE_NGN."
              : `Estimated total: ${estimatedSegments.toLocaleString()} segment(s) at ₦${(readiness?.estimatedUnitPrice ?? 2.5).toFixed(2)} each = ₦${estimatedCost.toFixed(2)}`}
          </p>
          <button type="button" className="btn" onClick={runDryRun} disabled={busy || !body.trim()}>Dry-run preview</button>
        </div>

        <div className="card">
          <h2>3. Confirm and Send</h2>
          <p className={readiness?.testMode ? "bad" : "ok"}>
            {readiness?.testMode ? `TEST MODE: dry run only; no SMS will be sent. ${readiness.allowlistCount} server allowlisted number(s) are configured.` : "LIVE MODE"}
          </p>
          {readiness && !readiness.workerConfigured && <p className="bad">SMS_WORKER_SECRET is not configured; queued broadcasts will not be processed.</p>}
          {readiness && !readiness.rateLimitConfirmed && <p className="muted">Live sending remains locked until SmartSMS approves the configured rate limit.</p>}
          {!confirm ? (
            <button type="button" className="btn pri" disabled={busy || estimating || invalidPrice || !(preview?.count) || !!preview?.overLimitCount || !body.trim() || !senderId.trim()} onClick={() => setConfirm(true)}>Review confirmation</button>
          ) : (
            <div>
              <p><strong>{preview?.count.toLocaleString()} recipients</strong> . {createdMode(readiness)} . Estimated ₦{estimatedCost.toFixed(2)}</p>
              <p className="muted">The server worker processes this durable queue; closing this page will not stop it.</p>
              <div className="row">
                <button type="button" className="btn pri" disabled={busy || estimating || invalidPrice || !!preview?.overLimitCount} onClick={send}>{busy ? "Submitting" : "Confirm and submit"}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
              </div>
            </div>
          )}
          {busy && progress && <p className="muted">Queued {progress.total.toLocaleString()} recipients for server processing.</p>}
          {busy && !progress && <p className="muted">Starting SMS broadcast...</p>}
          {msg && <p role="status" className={msg.bad ? "bad" : "ok"}>{msg.text}</p>}
        </div>
      </div>

      {preview?.sample && (
        <aside className="card sticky">
          <strong>Live Recipient Preview</strong>
          <div className="card" style={{ background: "var(--sunk)", marginTop: 12 }}>
            <strong>{preview.sample.name}</strong>
            <div className="mono muted">{preview.sample.phone}</div>
            <div className="muted">{ROLE_LABEL[preview.sample.role]}</div>
          </div>
          <div className="card" style={{ margin: 0 }}>
            <p style={{ whiteSpace: "pre-wrap", margin: 0 }}>{fill(body, preview.sample)}</p>
          </div>
        </aside>
      )}
    </div>
  );
}

function createdMode(readiness: any) {
  return readiness?.testMode ? "TEST DRY-RUN" : "LIVE";
}
