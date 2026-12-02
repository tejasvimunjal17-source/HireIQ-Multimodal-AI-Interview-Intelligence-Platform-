import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError } from "../../services/api";
import type { ConfigApi, RubricListItem, RubricSource, RubricValidation } from "../../types/config";
import { formatWeight, isValidRubricName, readVersion, renameRubricSource, setVersion, weightsOk } from "../../utils/rubricEditor";
import { Alert } from "../Alert";

interface Props {
  api: ConfigApi;
  /** Called when the server answers 401/503 so the page can return to the token gate. */
  onUnauthorised: (message: string) => void;
  /** Called after a rubric is created or saved, so other panels reload their rubric list. */
  onChanged?: () => void;
}

type Mode = { kind: "none" } | { kind: "edit"; name: string } | { kind: "new"; name: string };
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

export function RubricsPanel({ api, onUnauthorised, onChanged }: Props) {
  const [rubrics, setRubrics] = useState<RubricListItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: "none" });
  const [loaded, setLoaded] = useState<RubricSource | null>(null);
  const [text, setText] = useState("");
  const [result, setResult] = useState<RubricValidation | null>(null); // last server validation
  const [stale, setStale] = useState(false); // text changed since `result`
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [baseName, setBaseName] = useState("");

  const fail = useCallback((e: unknown, show: (m: string) => void) => {
    if (e instanceof ApiError && (e.status === 401 || e.status === 503) && !e.message.includes("not writable")) onUnauthorised(e.message);
    else show(messageOf(e));
  }, [onUnauthorised]);

  const reload = useCallback(() => {
    setListError(null);
    return api.listRubrics()
      .then((list) => { setRubrics(list); setBaseName((cur) => (cur && list.some((r) => r.valid && r.name === cur) ? cur : (list.find((r) => r.name === "default" && r.valid) ?? list.find((r) => r.valid))?.name ?? "")); }).catch((e) => fail(e, setListError));
  }, [api, fail]);
  useEffect(() => { void reload(); }, [reload]);

  const open = async (name: string) => {
    setBusy(true); setNotice(null);
    try {
      const rubric = await api.getRubric(name);
      setMode({ kind: "edit", name }); setLoaded(rubric); setText(rubric.source); setResult(rubric); setStale(false);
    } catch (e) { fail(e, (m) => setNotice({ tone: "error", text: m })); } finally { setBusy(false); }
  };

  const startNew = async () => {
    setNotice(null);
    if (!isValidRubricName(newName)) { setNotice({ tone: "error", text: "Use a rubric name of lowercase letters, digits, '-' or '_' (max 64), for example backend-engineer." }); return; }
    if (rubrics?.some((r) => r.name === newName)) { setNotice({ tone: "error", text: `A rubric named '${newName}' already exists. Open it to edit it, or choose another name.` }); return; }
    if (!baseName) { setNotice({ tone: "error", text: "Choose an existing rubric to copy as a starting point." }); return; }
    setBusy(true);
    try {
      const base = await api.getRubric(baseName);
      setMode({ kind: "new", name: newName }); setLoaded(null); setText(renameRubricSource(base.source, newName)); setResult(null); setStale(true);
    } catch (e) { fail(e, (m) => setNotice({ tone: "error", text: m })); } finally { setBusy(false); }
  };

  const validate = async () => {
    if (mode.kind === "none") return;
    setBusy(true); setNotice(null);
    try { setResult(await api.validateRubric(text, mode.name)); setStale(false); }
    catch (e) { fail(e, (m) => setNotice({ tone: "error", text: m })); } finally { setBusy(false); }
  };

  const save = async () => {
    if (mode.kind === "none") return;
    setBusy(true); setNotice(null);
    try {
      const saved = mode.kind === "new" ? await api.createRubric(mode.name, text) : await api.updateRubric(mode.name, text);
      setLoaded(saved); setText(saved.source); setResult(saved); setStale(false); setMode({ kind: "edit", name: mode.name });
      setNotice({ tone: "success", text: `Saved '${mode.name}' as version ${saved.version}. New evaluations of interviews that use it follow this version.` });
      await reload(); onChanged?.();
    } catch (e) { fail(e, (m) => setNotice({ tone: "error", text: m })); } finally { setBusy(false); }
  };

  const editingEnabled = loaded ? loaded.editing_enabled : true;
  const savedVersion = loaded?.version ?? null;
  const currentVersion = readVersion(text);
  const versionTooLow = mode.kind === "edit" && savedVersion !== null && (currentVersion === null || currentVersion <= savedVersion);
  const dirty = mode.kind === "new" || (loaded !== null && text !== loaded.source);
  const keys = useMemo(() => (result?.valid ? Object.entries(result.rubric_keys) : []), [result]);

  return (
    <section aria-labelledby="rubrics-title" className="setup-grid">
      <div className="card">
        <h2 id="rubrics-title">Rubrics</h2>
        <p className="hint">Each rubric is a YAML file on the server. The platform computes every score from these weights.</p>
        {listError && <Alert tone="error" action={<button type="button" className="btn btn-secondary" onClick={() => void reload()}>Retry</button>}>{listError}</Alert>}
        {!rubrics && !listError && <p className="hint" role="status">Loading rubrics…</p>}
        {rubrics && rubrics.length === 0 && <p className="empty-state">No rubric files found on the server.</p>}
        {rubrics && rubrics.length > 0 && (
          <ul className="item-list" aria-label="Available rubrics">
            {rubrics.map((r) => (
              <li key={r.name}>
                <button type="button" className="item-button" aria-current={mode.kind === "edit" && mode.name === r.name} onClick={() => void open(r.name)} disabled={busy}>
                  <strong>{r.name}</strong>{" "}
                  {r.valid ? <span className="badge badge-done">valid · v{r.version}</span> : <span className="badge badge-warning">invalid</span>}
                  <span className="hint block">{r.valid ? `Keys: ${Object.keys(r.rubric_keys).join(", ")}` : r.problem}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <h3 className="subhead">New rubric</h3>
        {mode.kind === "none" && notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
        <div className="form">
          <div className="field">
            <label htmlFor="new-rubric-name">Name</label>
            <input id="new-rubric-name" value={newName} onChange={(e) => setNewName(e.target.value.trim())} placeholder="backend-engineer" maxLength={64} />
          </div>
          <div className="field">
            <label htmlFor="new-rubric-base">Start from</label>
            <select id="new-rubric-base" value={baseName} onChange={(e) => setBaseName(e.target.value)}>
              <option value="">Choose a rubric to copy…</option>
              {rubrics?.filter((r) => r.valid).map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
            </select>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => void startNew()} disabled={busy}>Create from copy</button>
        </div>
      </div>

      <div className="card" aria-live="polite">
        {mode.kind === "none" ? (
          <p className="empty-state">Choose a rubric on the left, or create a new one, to view and edit its YAML.</p>
        ) : (
          <>
            <h2>{mode.kind === "new" ? `New rubric: ${mode.name}` : `Rubric: ${mode.name}`}</h2>
            {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
            {loaded?.usage && loaded.usage.interviews > 0 && (
              <Alert tone="warning">
                Used by {loaded.usage.interviews} interview(s) with {loaded.usage.sessions} session(s). Saving changes how answers evaluated from now on are
                scored; evaluations already stored keep their scores. The previous file is archived on the server.
              </Alert>
            )}
            {!editingEnabled && <Alert tone="info">Editing is disabled on this server (RUBRIC_EDITING_ENABLED=false). You can still validate changes, but not save them.</Alert>}
            <div className="field">
              <label htmlFor="rubric-yaml">Rubric YAML</label>
              <textarea id="rubric-yaml" className="code-area" spellCheck={false} rows={22} value={text} readOnly={!editingEnabled}
                onChange={(e) => { setText(e.target.value); setStale(true); setNotice(null); }} />
              <span className="hint">Raise <code>version</code> each time you change an existing rubric. Weights in each question type must add up to exactly 1.</span>
            </div>
            <div className="button-row">
              <button type="button" className="btn btn-secondary" onClick={() => void validate()} disabled={busy}>Validate</button>
              <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || !editingEnabled || !dirty}>
                {mode.kind === "new" ? "Create rubric" : "Save changes"}
              </button>
              {versionTooLow && savedVersion !== null && (
                <button type="button" className="btn btn-secondary" onClick={() => { setText(setVersion(text, savedVersion + 1)); setStale(true); }}>
                  Set version to {savedVersion + 1}
                </button>
              )}
            </div>
            {versionTooLow && <p className="hint">The saved version is {savedVersion}; saving needs a higher version number.</p>}

            {result && !result.valid && (
              <Alert tone="error" title={`${stale ? "Last check: " : ""}${result.problems.length} problem(s) found`}>
                <ul className="problem-list">{result.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </Alert>
            )}
            {result?.valid && (
              <Alert tone="success">{stale ? "Last check passed (the text has changed since: validate again)." : "Valid. The evaluation pipeline can load this rubric."}</Alert>
            )}
            {keys.map(([key, block]) => (
              <div key={key} className="table-wrap">
                <h3 className="subhead">{key} <span className={`badge ${weightsOk(block.weight_total) ? "badge-done" : "badge-warning"}`}>weights total {formatWeight(block.weight_total)}</span></h3>
                <table className="data-table">
                  <caption className="visually-hidden">Criteria and weights for {key}</caption>
                  <thead><tr><th scope="col">Criterion</th><th scope="col">Weight</th><th scope="col">Score bands</th></tr></thead>
                  <tbody>
                    {block.criteria.map((c) => (
                      <tr key={c.key}><td><strong>{c.name}</strong><span className="hint block">{c.key}</span></td><td>{formatWeight(c.weight)}</td><td>{c.band_count}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
