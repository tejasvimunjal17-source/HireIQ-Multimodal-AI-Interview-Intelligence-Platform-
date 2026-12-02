import { useCallback, useState } from "react";
import { BrandHeader } from "../components/BrandHeader";
import { InterviewsPanel } from "../components/setup/InterviewsPanel";
import { RubricsPanel } from "../components/setup/RubricsPanel";
import { TokenGate } from "../components/dashboard/TokenGate";
import { createConfigApi } from "../services/configApi";
import type { ConfigApi, RubricListItem } from "../types/config";
import { Alert } from "../components/Alert";

interface SetupPageProps {
  /** Builds the API for the token the manager typed. Tests inject a fake. */
  createApi?: (token: string) => ConfigApi;
}

type Tab = "rubrics" | "interviews";

/**
 * Interviewer-facing configuration: rubric YAML editor with server-side validation, and interviews/questions
 * (category, difficulty, rubric association, activation). Everything goes through the token-protected question-bank API.
 */
export function SetupPage({ createApi = createConfigApi }: SetupPageProps) {
  const [api, setApi] = useState<ConfigApi | null>(null);
  const [gateError, setGateError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("rubrics");
  const [rubrics, setRubrics] = useState<RubricListItem[]>([]);
  const [rubricsError, setRubricsError] = useState<string | null>(null);

  const signOut = useCallback((message: string | null) => { setApi(null); setGateError(message); setRubrics([]); }, []);
  const refreshRubrics = useCallback((current: ConfigApi) => {
    setRubricsError(null);
    current.listRubrics().then(setRubrics).catch((e) => setRubricsError(e instanceof Error ? e.message : "Could not load rubrics."));
  }, []);

  const select = (next: Tab) => { setTab(next); if (api && next === "interviews") refreshRubrics(api); };

  return (
    <>
      <BrandHeader>
        <a className="btn btn-header" href="#/dashboard">Dashboard</a>
        {api && <button type="button" className="btn btn-header" onClick={() => signOut(null)}>Sign out</button>}
      </BrandHeader>
      <main className="page dash-page">
        <h1>Interview setup</h1>
        {!api ? (
          <TokenGate
            error={gateError} title="Interviewer access" submitLabel="Open setup"
            description={<>Enter the access token configured on the server (<code>REPORT_ACCESS_TOKEN</code>) to configure rubrics and interviews.</>}
            onSubmit={(token) => { setGateError(null); const created = createApi(token); setApi(created); refreshRubrics(created); }}
          />
        ) : (
          <>
            <div className="tabs" role="tablist" aria-label="Setup sections">
              <button type="button" role="tab" aria-selected={tab === "rubrics"} className="tab" onClick={() => select("rubrics")}>Rubrics</button>
              <button type="button" role="tab" aria-selected={tab === "interviews"} className="tab" onClick={() => select("interviews")}>Interviews and questions</button>
            </div>
            {rubricsError && <Alert tone="error">{rubricsError}</Alert>}
            {tab === "rubrics"
              ? <RubricsPanel api={api} onUnauthorised={signOut} onChanged={() => refreshRubrics(api)} />
              : <InterviewsPanel api={api} rubrics={rubrics} onUnauthorised={signOut} />}
          </>
        )}
      </main>
    </>
  );
}
