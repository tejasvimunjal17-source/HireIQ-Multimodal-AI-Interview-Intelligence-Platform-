import { useEffect, useState } from "react";
import App from "./App";
import { DashboardPage } from "./pages/DashboardPage";
import { SetupPage } from "./pages/SetupPage";

export const DASHBOARD_HASH = "#/dashboard";
export const SETUP_HASH = "#/setup";

/** Candidates keep the interview app at "/"; hiring managers open "/#/dashboard". Interviewers configure rubrics and questions at "/#/setup". Candidates are never shown a link to either. */
export default function Root() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  if (hash === SETUP_HASH) return <SetupPage />;
  return hash === DASHBOARD_HASH ? <DashboardPage /> : <App />;
}
