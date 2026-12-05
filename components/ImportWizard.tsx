"use client";
import Link from "next/link";
import Papa from "papaparse";
import { useMemo, useState } from "react";
import { importBatch } from "@/actions/stakeholders";
import { FIELDS, buildRows, cell, detectMapping, guessRole, type Mapping } from "@/lib/importer";
import { ROLES, ROLE_LABEL, ROLE_PLURAL, type Role } from "@/lib/types";

type Sheet = { name: string; rows: unknown[][] };
const BATCH = 500;
const headerIndex = (rows: unknown[][]) => Math.max(0, rows.findIndex((r) => r.filter((c) => cell(c) !== "").length >= 2));

export default function ImportWizard() {
  const [fileName, setFileName] = useState("");
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [si, setSi] = useState(0);
  const [map, setMap] = useState<Mapping | null>(null);
  const [surnameFirst, setSurnameFirst] = useState(false);
  const [defaultRole, setDefaultRole] = useState<Role | "">("");
  const [override, setOverride] = useState<Record<string, Role | "skip">>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [outcome, setOutcome] = useState<{ saved: number; failed: string[] } | null>(null);

  const sheet = sheets[si];
  const hIdx = useMemo(() => (sheet ? headerIndex(sheet.rows) : 0), [sheet]);
  const headers = sheet?.rows[hIdx] ?? [];
  const data = useMemo(() => (sheet ? sheet.rows.slice(hIdx + 1) : []), [sheet, hIdx]);

  function pick(i: number, all: Sheet[], file: string) {
    setSi(i);
    setMap(detectMapping(all[i].rows[headerIndex(all[i].rows)] ?? []));
    setOverride({});
    setDefaultRole(guessRole(all[i].name) ?? guessRole(file) ?? "");
    setOutcome(null);
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setError(""); setOutcome(null); setLoading(true); setFileName(f.name);
    try {
      const lower = f.name.toLowerCase();
      let all: Sheet[];
      if (lower.endsWith(".csv") || lower.endsWith(".txt")) {
        const p = Papa.parse<string[]>(await f.text(), { skipEmptyLines: true });
        all = [{ name: f.name.replace(/\.[^.]+$/, ""), rows: p.data }];
      } else if (lower.endsWith(".xlsx")) {
        const { default: read } = await import("read-excel-file/browser");
        all = (await read(f)).map((s) => ({ name: s.sheet, rows: s.data as unknown[][] }));
      } else {
        throw new Error("Use an .xlsx or .csv file. In Excel choose File > Save As > Excel Workbook (.xlsx).");
      }
      all = all.filter((s) => s.rows.length > 1);
      if (!all.length) throw new Error("No rows found in this file.");
      setSheets(all);
      pick(0, all, f.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read this file.");
      setSheets([]); setMap(null);
    }
    setLoading(false);
  }

  const cats = useMemo(() => {
    if (!map || map.category < 0) return [];
    const m = new Map<string, number>();
    for (const r of data) { const v = cell(r[map.category]).toLowerCase(); if (v) m.set(v, (m.get(v) ?? 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30);
  }, [data, map]);
  const roleMap = useMemo(() => Object.fromEntries(cats.map(([k]) => [k, override[k] ?? guessRole(k) ?? "skip"])) as Record<string, Role | "skip">, [cats, override]);
  const result = useMemo(() => (map ? buildRows(data, map, { surnameFirst, defaultRole: defaultRole || null, roleMap }, hIdx + 2) : null), [data, map, surnameFirst, defaultRole, roleMap, hIdx]);
  const byRole = (r: Role) => result?.ok.filter((x) => x.role === r).length ?? 0;

  async function run() {
    if (!result?.ok.length) return;
    const rows = result.ok;
    let saved = 0;
    const failed: string[] = [];
    setProgress({ done: 0, total: rows.length });
    for (let i = 0; i < rows.length; i += BATCH) {
      const r = await importBatch(rows.slice(i, i + BATCH));
      if (r.error) { failed.push(r.error); break; }
      saved += r.saved; failed.push(...r.failed);
      setProgress({ done: Math.min(i + BATCH, rows.length), total: rows.length });
    }
    setOutcome({ saved, failed });
    setProgress(null);
  }

  const colName = (i: number) => cell(headers[i]) || `Column ${i + 1}`;
  const busy = !!progress;

  return (
    <>
      <div className="card">
        <label htmlFor="file" style={{ marginTop: 0 }}>1. Choose your file (.xlsx or .csv)</label>
        <input id="file" type="file" accept=".xlsx,.csv,.txt" onChange={onFile} disabled={busy} />
        <p className="muted">Works with several thousand rows. If your Excel file is an old .xls, open it and Save As .xlsx first.</p>
        {loading && <p role="status">Reading file</p>}
        {error && <p className="bad" role="alert">{error}</p>}
      </div>

      {map && result && sheet && (
        <>
          <div className="card">
            <h2>2. Check the columns</h2>
            <p className="sub">{fileName}: {data.length.toLocaleString()} rows found. We matched the columns automatically. Change any that look wrong.</p>
            {sheets.length > 1 && (
              <>
                <label htmlFor="sheet">Sheet</label>
                <select id="sheet" value={si} onChange={(e) => pick(Number(e.target.value), sheets, fileName)} disabled={busy}>
                  {sheets.map((s, i) => <option key={s.name} value={i}>{s.name} ({(s.rows.length - 1).toLocaleString()} rows)</option>)}
                </select>
              </>
            )}
            <div className="grid" style={{ marginTop: 12 }}>
              {FIELDS.map((f) => (
                <div key={f.key}>
                  <label htmlFor={`m-${f.key}`} style={{ marginTop: 0 }}>{f.label}</label>
                  <select id={`m-${f.key}`} value={map[f.key]} onChange={(e) => setMap({ ...map, [f.key]: Number(e.target.value) })} disabled={busy}>
                    <option value={-1}>Not in this file</option>
                    {headers.map((_, i) => <option key={i} value={i}>{colName(i)}</option>)}
                  </select>
                </div>
              ))}
            </div>
            {map.full_name >= 0 && (map.first_name < 0 || map.last_name < 0) && (
              <>
                <label htmlFor="order">How are full names written?</label>
                <select id="order" value={surnameFirst ? "s" : "f"} onChange={(e) => setSurnameFirst(e.target.value === "s")} disabled={busy}>
                  <option value="f">First name first (Chinedu Okafor)</option>
                  <option value="s">Surname first (OKAFOR Chinedu)</option>
                </select>
              </>
            )}
          </div>

          <div className="card">
            <h2>3. Categories</h2>
            {map.category < 0 ? (
              <>
                <p className="sub">There is no category column, so every row in this {sheets.length > 1 ? "sheet" : "file"} goes into one category.</p>
                <label htmlFor="dr" style={{ marginTop: 0 }}>All rows are</label>
                <select id="dr" value={defaultRole} onChange={(e) => setDefaultRole(e.target.value as Role | "")} disabled={busy}>
                  <option value="">Choose a category</option>
                  {ROLES.map((r) => <option key={r} value={r}>{ROLE_PLURAL[r]}</option>)}
                </select>
              </>
            ) : (
              <>
                <p className="sub">Each value found in the category column is matched to a category. Anything set to Skip is not imported.</p>
                {cats.map(([k, n]) => (
                  <div key={k} className="row sp" style={{ marginBottom: 8 }}>
                    <span><strong>{k}</strong> <span className="muted">({n.toLocaleString()} rows)</span></span>
                    <select aria-label={`Category for ${k}`} value={roleMap[k]} onChange={(e) => setOverride({ ...override, [k]: e.target.value as Role | "skip" })} style={{ width: "auto" }} disabled={busy}>
                      {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                      <option value="skip">Skip</option>
                    </select>
                  </div>
                ))}
              </>
            )}
          </div>

          <div className="card">
            <h2>4. Review and import</h2>
            <div className="row" style={{ gap: 24, margin: "8px 0" }}>
              <span><strong>{result.ok.length.toLocaleString()}</strong> ready</span>
              {ROLES.map((r) => <span key={r} className="muted">{ROLE_PLURAL[r]}: {byRole(r).toLocaleString()}</span>)}
            </div>
            {result.duplicates > 0 && <p className="muted">{result.duplicates.toLocaleString()} duplicate rows in the file will be ignored.</p>}
            {result.skipped > 0 && <p className="muted">{result.skipped.toLocaleString()} rows skipped by your category choice.</p>}
            {result.badEmails > 0 && <p className="muted">{result.badEmails.toLocaleString()} invalid email addresses will be left blank.</p>}
            {result.issues.length > 0 && (
              <details style={{ margin: "8px 0" }}>
                <summary className="bad">{result.issues.length.toLocaleString()} rows can't be imported (see why)</summary>
                <ul>{result.issues.slice(0, 15).map((i) => <li key={i.row}>Row {i.row}: {i.reason}</li>)}</ul>
                {result.issues.length > 15 && <p className="muted">and {(result.issues.length - 15).toLocaleString()} more.</p>}
              </details>
            )}
            {result.ok.length > 0 && (
              <div className="tbl" style={{ margin: "12px 0" }}>
                <table>
                  <thead><tr><th>First name</th><th>Last name</th><th>Category</th><th>Matric No.</th><th>Email</th></tr></thead>
                  <tbody>
                    {result.ok.slice(0, 5).map((r, i) => (
                      <tr key={i}><td data-label="First name">{r.first_name}</td><td data-label="Last name">{r.last_name}</td><td data-label="Category">{ROLE_LABEL[r.role]}</td><td data-label="Matric No." className="mono">{r.matric_no ?? "-"}</td><td data-label="Email" className="mono">{r.email ?? "-"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {map.category < 0 && !defaultRole && <p className="bad" role="alert">Choose a category in step 3.</p>}
            <button className="btn pri" style={{ width: "100%" }} disabled={busy || !result.ok.length} onClick={run}>
              {busy ? `Importing ${progress!.done.toLocaleString()} of ${progress!.total.toLocaleString()}` : `Import ${result.ok.length.toLocaleString()} people`}
            </button>
            {busy && <p className="muted">Keep this page open until it finishes.</p>}
            {outcome && (
              <div role="status">
                <p className={outcome.failed.length ? "bad" : "ok"}>{outcome.saved.toLocaleString()} saved{outcome.failed.length ? `, ${outcome.failed.length.toLocaleString()} could not be saved` : ""}.</p>
                {outcome.failed.length > 0 && <ul>{outcome.failed.slice(0, 10).map((f, i) => <li key={i}>{f}</li>)}</ul>}
                <Link className="btn" href="/contacts">View contacts</Link>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
