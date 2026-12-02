import type {
  BankQuestion, ConfigApi, ManagedInterview, NewInterviewInput, NewQuestionInput, RubricListItem, RubricSource, RubricValidation,
} from "../types/config";
import { ApiError, httpErrorMessage } from "./api";
import { dashboardErrorMessage } from "./dashboardApi";
import { config } from "./config";

const NETWORK_MESSAGE = "Cannot reach the server. Check your connection and try again.";
const TIMEOUT_MESSAGE = "The server took too long to respond. Please try again.";
const BASE = "/api/question-bank";

/** FastAPI errors: {detail: "text"} or {detail: [{loc, msg}, ...]}. */
function detailOf(body: unknown): string | undefined {
  if (!body || typeof body !== "object" || !("detail" in body)) return undefined;
  const detail = (body as { detail: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    const parts = detail.map((d) => (d && typeof d === "object" && "msg" in d ? String((d as { msg: unknown }).msg) : "")).filter(Boolean);
    return parts.length ? parts.join("; ") : undefined;
  }
  return undefined;
}

/** Setup-specific wording first (401/503 reuse the dashboard text); validation problems from the server are shown as they are. */
export function configErrorMessage(status: number, detail?: string): string {
  if (status === 401 || status === 503) {
    return status === 503 && detail?.includes("not writable") ? detail : dashboardErrorMessage(status, detail);
  }
  if (status === 403) return detail ?? "Rubric editing is disabled on this server.";
  if (status === 404) return detail ?? "Not found.";
  if (status === 409 || status === 422) return detail ?? httpErrorMessage(status, detail);
  return httpErrorMessage(status, detail);
}

/**
 * `token` is the manager token typed into the page. It is only ever sent as a Bearer header; it is never stored,
 * logged or put in a URL. Every call goes to the real manager API; nothing here is sample data.
 */
export function createConfigApi(token: string, baseUrl: string = config.apiBaseUrl): ConfigApi {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(`${baseUrl}${BASE}${path}`, {
        method,
        headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        cache: "no-store",
      });
      if (!response.ok) {
        let detail: string | undefined;
        try { detail = detailOf(await response.json()); } catch { detail = undefined; }
        throw new ApiError("http", configErrorMessage(response.status, detail), response.status);
      }
      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof DOMException && error.name === "AbortError") throw new ApiError("timeout", TIMEOUT_MESSAGE);
      throw new ApiError("network", NETWORK_MESSAGE);
    } finally {
      clearTimeout(timer);
    }
  }
  const enc = encodeURIComponent;
  return {
    listRubrics: () => call<RubricListItem[]>("GET", "/rubrics"),
    getRubric: (name) => call<RubricSource>("GET", `/rubrics/${enc(name)}`),
    validateRubric: (source, expectedName) =>
      call<RubricValidation>("POST", "/rubrics/validate", expectedName ? { source, expected_name: expectedName } : { source }),
    createRubric: (name, source) => call<RubricSource>("POST", "/rubrics", { name, source }),
    updateRubric: (name, source) => call<RubricSource>("PUT", `/rubrics/${enc(name)}`, { source }),
    listInterviews: () => call<ManagedInterview[]>("GET", "/interviews"),
    createInterview: (input: NewInterviewInput) => call<ManagedInterview>("POST", "/interviews", input),
    setInterviewActive: (id, active) => call<ManagedInterview>("PUT", `/interviews/${enc(id)}/active`, { active }),
    listQuestions: async (interviewId) => {
      const all: BankQuestion[] = [];
      for (let page = 1; page <= 10; page++) { // 10 x 100 covers the 50-question limit with room to spare
        const result = await call<{ items: BankQuestion[]; total: number }>("GET", `/questions?interview_id=${enc(interviewId)}&page=${page}&page_size=100`);
        all.push(...result.items);
        if (all.length >= result.total || result.items.length === 0) break;
      }
      return all;
    },
    createQuestion: (interviewId, input: NewQuestionInput) => call<BankQuestion>("POST", `/interviews/${enc(interviewId)}/questions`, input),
  };
}
