import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ApiError } from "../../services/api";
import type {
  BankQuestion, ConfigApi, DifficultyName, InterviewTypeName, ManagedInterview, QuestionTypeName, RubricListItem,
} from "../../types/config";
import { activationBlockers, parseSkills, questionTypesFor } from "../../utils/rubricEditor";
import { Alert } from "../Alert";

interface Props {
  api: ConfigApi;
  rubrics: RubricListItem[];
  onUnauthorised: (message: string) => void;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");
const DIFFICULTIES: DifficultyName[] = ["easy", "medium", "hard"];

export function InterviewsPanel({ api, rubrics, onUnauthorised }: Props) {
  const [interviews, setInterviews] = useState<ManagedInterview[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<BankQuestion[]>([]);
  const [busy, setBusy] = useState(false);

  // new interview form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [itype, setItype] = useState<InterviewTypeName>("mixed");
  const [rubricName, setRubricName] = useState("");
  const [limitMinutes, setLimitMinutes] = useState("");

  // new question form
  const [qText, setQText] = useState("");
  const [qType, setQType] = useState<QuestionTypeName>("technical");
  const [qKey, setQKey] = useState("");
  const [qCategory, setQCategory] = useState("");
  const [qDifficulty, setQDifficulty] = useState<DifficultyName | "">("");
  const [qSkills, setQSkills] = useState("");
  const [qLimit, setQLimit] = useState("");

  const fail = useCallback((e: unknown, show: (m: string) => void) => {
    if (e instanceof ApiError && (e.status === 401 || e.status === 503)) onUnauthorised(e.message);
    else show(messageOf(e));
  }, [onUnauthorised]);
  const showError = (m: string) => setNotice({ tone: "error", text: m });

  const reload = useCallback(() => {
    setError(null);
    return api.listInterviews().then(setInterviews).catch((e) => fail(e, setError));
  }, [api, fail]);
  useEffect(() => { void reload(); }, [reload]);

  const selected = interviews?.find((i) => i.id === selectedId) ?? null;
  const rubricOf = (name: string) => rubrics.find((r) => r.name === name);
  const validRubrics = rubrics.filter((r) => r.valid);

  useEffect(() => {
    if (!selectedId) { setQuestions([]); return; }
    let cancelled = false;
    api.listQuestions(selectedId).then((q) => { if (!cancelled) setQuestions(q); }).catch((e) => { if (!cancelled) fail(e, showError); });
    return () => { cancelled = true; };
  }, [api, selectedId, fail]);

  const allowedTypes = selected ? questionTypesFor(selected.interview_type) : [];
  useEffect(() => { // keep the question form consistent with the selected interview
    if (selected && !allowedTypes.includes(qType)) setQType(allowedTypes[0]);
    setQKey("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const keyChoices = useMemo(() => Object.keys(rubricOf(selected?.rubric_name ?? "")?.rubric_keys ?? {}), [selected, rubrics]); // eslint-disable-line react-hooks/exhaustive-deps

  const createInterview = async (e: FormEvent) => {
    e.preventDefault(); setNotice(null); setBusy(true);
    try {
      const minutes = limitMinutes.trim() ? Math.round(Number(limitMinutes) * 60) : undefined;
      const created = await api.createInterview({
        title: title.trim(), description: description.trim() || undefined, interview_type: itype, rubric_name: rubricName,
        total_time_limit_seconds: minutes,
      });
      setTitle(""); setDescription(""); setLimitMinutes("");
      setNotice({ tone: "success", text: `Interview '${created.title}' created. It is hidden from candidates until it has questions and is activated.` });
      await reload(); setSelectedId(created.id);
    } catch (err) { fail(err, showError); } finally { setBusy(false); }
  };

  const toggleActive = async (interview: ManagedInterview) => {
    setNotice(null); setBusy(true);
    try {
      await api.setInterviewActive(interview.id, !interview.is_active);
      setNotice({ tone: "success", text: interview.is_active ? `'${interview.title}' is now hidden from candidates.` : `'${interview.title}' is now active: candidates can start it.` });
      await reload();
    } catch (err) { fail(err, showError); } finally { setBusy(false); }
  };

  const addQuestion = async (e: FormEvent) => {
    e.preventDefault(); if (!selected) return; setNotice(null); setBusy(true);
    try {
      await api.createQuestion(selected.id, {
        text: qText.trim(), question_type: qType, rubric_key: qKey || undefined, category: qCategory.trim() || undefined,
        difficulty: qDifficulty || undefined, expected_skills: parseSkills(qSkills),
        time_limit_seconds: qLimit.trim() ? Number(qLimit) : undefined,
      });
      setQText(""); setQCategory(""); setQSkills(""); setQLimit(""); setQDifficulty("");
      setNotice({ tone: "success", text: "Question added." });
      setQuestions(await api.listQuestions(selected.id)); await reload();
    } catch (err) { fail(err, showError); } finally { setBusy(false); }
  };

  const locked = selected !== null && selected.session_count > 0;
  const blockers = selected ? activationBlockers(selected.question_count, rubricOf(selected.rubric_name)?.valid ?? false) : [];

  return (
    <section aria-labelledby="interviews-title" className="setup-grid">
      <div className="card">
        <h2 id="interviews-title">Interviews</h2>
        {error && <Alert tone="error" action={<button type="button" className="btn btn-secondary" onClick={() => void reload()}>Retry</button>}>{error}</Alert>}
        {!interviews && !error && <p className="hint" role="status">Loading interviews…</p>}
        {interviews && interviews.length === 0 && <p className="empty-state">No interviews yet. Create one below.</p>}
        {interviews && interviews.length > 0 && (
          <ul className="item-list" aria-label="Interviews">
            {interviews.map((i) => (
              <li key={i.id}>
                <button type="button" className="item-button" aria-current={i.id === selectedId} onClick={() => { setSelectedId(i.id); setNotice(null); }}>
                  <strong>{i.title}</strong>{" "}
                  <span className={`badge ${i.is_active ? "badge-done" : "badge-warning"}`}>{i.is_active ? "active" : "inactive"}</span>
                  <span className="hint block">{i.interview_type} · rubric {i.rubric_name} · {i.question_count} question(s) · {i.session_count} session(s)</span>
                </button>
              </li>
            ))}
          </ul>
        )}

        <h3 className="subhead">New interview</h3>
        <form className="form" onSubmit={createInterview}>
          <div className="field"><label htmlFor="iv-title">Title</label>
            <input id="iv-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required /></div>
          <div className="field"><label htmlFor="iv-desc">Description (optional)</label>
            <textarea id="iv-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></div>
          <div className="field"><label htmlFor="iv-type">Question types</label>
            <select id="iv-type" value={itype} onChange={(e) => setItype(e.target.value as InterviewTypeName)}>
              <option value="mixed">Mixed (technical and behavioral)</option><option value="technical">Technical only</option><option value="behavioral">Behavioral only</option>
            </select></div>
          <div className="field"><label htmlFor="iv-rubric">Rubric</label>
            <select id="iv-rubric" value={rubricName} onChange={(e) => setRubricName(e.target.value)} required>
              <option value="">Choose a valid rubric…</option>
              {validRubrics.map((r) => <option key={r.name} value={r.name}>{r.name} (v{r.version})</option>)}
            </select></div>
          <div className="field"><label htmlFor="iv-limit">Total time limit in minutes (optional)</label>
            <input id="iv-limit" type="number" min={1} max={240} value={limitMinutes} onChange={(e) => setLimitMinutes(e.target.value)} /></div>
          <button type="submit" className="btn btn-primary" disabled={busy || !title.trim() || !rubricName}>Create interview</button>
        </form>
      </div>

      <div className="card" aria-live="polite">
        {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
        {!selected ? (
          <p className="empty-state">Choose an interview to manage its questions, or create a new one.</p>
        ) : (
          <>
            <h2>{selected.title}</h2>
            <p className="hint">{selected.interview_type} · rubric <strong>{selected.rubric_name}</strong> · {selected.is_active ? "visible to candidates" : "hidden from candidates"}</p>
            <div className="button-row">
              <button type="button" className="btn btn-primary" onClick={() => void toggleActive(selected)} disabled={busy || (!selected.is_active && blockers.length > 0)}>
                {selected.is_active ? "Deactivate" : "Activate interview"}
              </button>
            </div>
            {!selected.is_active && blockers.length > 0 && <p className="hint">Before activating: {blockers.join("; ")}.</p>}

            <h3 className="subhead">Questions ({questions.length})</h3>
            {questions.length === 0 ? <p className="empty-state">No questions yet.</p> : (
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="visually-hidden">Questions of {selected.title}</caption>
                  <thead><tr><th scope="col">#</th><th scope="col">Question</th><th scope="col">Type</th><th scope="col">Rubric key</th><th scope="col">Category</th><th scope="col">Difficulty</th></tr></thead>
                  <tbody>
                    {questions.map((q) => (
                      <tr key={q.id}><td>{q.position}</td><td className="cell-wrap">{q.text}{q.expected_skills.length > 0 && <span className="hint block">Skills: {q.expected_skills.join(", ")}</span>}</td>
                        <td>{q.question_type}</td><td>{q.rubric_key ?? "—"}</td><td>{q.category ?? "—"}</td><td>{q.difficulty ?? "—"}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h3 className="subhead">Add a question</h3>
            {locked ? (
              <Alert tone="info">This interview already has {selected.session_count} session(s), so questions can no longer be added. Create a new interview instead.</Alert>
            ) : (
              <form className="form" onSubmit={addQuestion}>
                <div className="field"><label htmlFor="q-text">Question text</label>
                  <textarea id="q-text" rows={3} value={qText} onChange={(e) => setQText(e.target.value)} minLength={10} maxLength={2000} required /></div>
                <div className="field"><label htmlFor="q-type">Type</label>
                  <select id="q-type" value={qType} onChange={(e) => setQType(e.target.value as QuestionTypeName)}>
                    {allowedTypes.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select></div>
                <div className="field"><label htmlFor="q-key">Rubric criteria set</label>
                  <select id="q-key" value={qKey} onChange={(e) => setQKey(e.target.value)}>
                    <option value="">Same as the question type ({qType})</option>
                    {keyChoices.map((k) => <option key={k} value={k}>{k}</option>)}
                  </select>
                  <span className="hint">Which block of <strong>{selected.rubric_name}</strong> scores this question.</span></div>
                <div className="field"><label htmlFor="q-cat">Category (optional)</label>
                  <input id="q-cat" value={qCategory} onChange={(e) => setQCategory(e.target.value)} placeholder="databases" maxLength={50} /></div>
                <div className="field"><label htmlFor="q-diff">Difficulty (optional)</label>
                  <select id="q-diff" value={qDifficulty} onChange={(e) => setQDifficulty(e.target.value as DifficultyName | "")}>
                    <option value="">Not set</option>{DIFFICULTIES.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select></div>
                <div className="field"><label htmlFor="q-skills">Expected skills (comma separated, optional)</label>
                  <input id="q-skills" value={qSkills} onChange={(e) => setQSkills(e.target.value)} placeholder="sql, indexing" /></div>
                <div className="field"><label htmlFor="q-limit">Answer time limit in seconds (optional)</label>
                  <input id="q-limit" type="number" min={10} max={3600} value={qLimit} onChange={(e) => setQLimit(e.target.value)} /></div>
                <button type="submit" className="btn btn-primary" disabled={busy || qText.trim().length < 10}>Add question</button>
              </form>
            )}
          </>
        )}
      </div>
    </section>
  );
}
