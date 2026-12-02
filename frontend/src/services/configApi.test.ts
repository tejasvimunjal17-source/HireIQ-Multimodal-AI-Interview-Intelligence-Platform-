import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { configErrorMessage, createConfigApi } from "./configApi";

const TOKEN = "secret-test-token-0123456789";

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
afterEach(() => vi.unstubAllGlobals());

// Each call gets a fresh Response: a Response body can only be read once.
function stub(...responses: Response[]) {
  const fetchMock = vi.fn();
  const fresh = (r: Response) => () => Promise.resolve(r.clone());
  responses.forEach((r, i) => {
    const make = fresh(r);
    if (i === responses.length - 1) fetchMock.mockImplementation(make);
    else fetchMock.mockImplementationOnce(make);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("createConfigApi requests", () => {
  it("sends the token only as a Bearer header, never in the URL or body", async () => {
    const fetchMock = stub(respond(200, []));
    await createConfigApi(TOKEN, "http://api").listRubrics();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://api/api/question-bank/rubrics");
    expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(String(url)).not.toContain(TOKEN);
    expect(init.method).toBe("GET");
    expect(init.body).toBe(undefined);
  });

  it("validates with a POST body carrying the YAML and the expected name", async () => {
    const fetchMock = stub(respond(200, { valid: true, problems: [], rubric_keys: {} }));
    await createConfigApi(TOKEN, "http://api").validateRubric("name: x", "x");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://api/api/question-bank/rubrics/validate");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ source: "name: x", expected_name: "x" });
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(JSON.stringify(init)).not.toContain(TOKEN.replace("secret", "zzz"));
  });

  it("creates with POST and updates with PUT on an encoded name", async () => {
    const fetchMock = stub(respond(200, { valid: true }));
    const api = createConfigApi(TOKEN, "http://api");
    await api.createRubric("mine", "text");
    await api.updateRubric("a b/c", "text2");
    expect(fetchMock.mock.calls[0][1].method).toBe("POST");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: "mine", source: "text" });
    expect(fetchMock.mock.calls[1][0]).toBe("http://api/api/question-bank/rubrics/a%20b%2Fc");
    expect(fetchMock.mock.calls[1][1].method).toBe("PUT");
  });

  it("activates, creates interviews and questions on the right routes", async () => {
    const fetchMock = stub(respond(200, {}));
    const api = createConfigApi(TOKEN, "http://api");
    await api.setInterviewActive("iv-1", true);
    await api.createInterview({ title: "T", interview_type: "mixed", rubric_name: "default" });
    await api.createQuestion("iv-1", { text: "Explain indexes please.", question_type: "technical", expected_skills: ["sql"] });
    const calls = fetchMock.mock.calls.map((c: any[]) => `${c[1].method} ${c[0]}`);
    expect(calls).toEqual([
      "PUT http://api/api/question-bank/interviews/iv-1/active",
      "POST http://api/api/question-bank/interviews",
      "POST http://api/api/question-bank/interviews/iv-1/questions",
    ]);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ active: true });
  });

  it("collects all pages of questions", async () => {
    const pages = [respond(200, { items: [{ id: "a" }, { id: "b" }], total: 3 }), respond(200, { items: [{ id: "c" }], total: 3 })];
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(pages.shift()));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createConfigApi(TOKEN, "http://api").listQuestions("iv 1");
    expect(result.length).toBe(3);
    expect(String(fetchMock.mock.calls[0][0])).toContain("interview_id=iv%201&page=1&page_size=100");
  });
});

describe("createConfigApi errors", () => {
  const failing = async (status: number, body: unknown) => {
    stub(respond(status, body));
    return createConfigApi(TOKEN, "http://api").updateRubric("x", "y").then(() => null, (e: unknown) => e as ApiError);
  };
  it("passes server validation text through for 409 and 422", async () => {
    const e409 = await failing(409, { detail: "version must be greater than the saved version (2); set `version: 3` or higher." });
    expect(e409).toBeInstanceOf(ApiError);
    expect(e409!.status).toBe(409);
    expect(e409!.message).toContain("version must be greater");
    const e422 = await failing(422, { detail: [{ loc: ["body", "name"], msg: "String should match pattern" }] });
    expect(e422!.message).toContain("String should match pattern");
  });
  it("uses clear wording for 401, 403 and 503", async () => {
    expect((await failing(401, { detail: "x" }))!.message).toContain("not accepted");
    expect((await failing(403, { detail: "Rubric editing is disabled on this server (RUBRIC_EDITING_ENABLED=false)." }))!.message).toContain("disabled");
    expect((await failing(503, { detail: "x" }))!.message).toContain("REPORT_ACCESS_TOKEN");
    expect(configErrorMessage(503, "The rubric folder is not writable; nothing was saved.")).toContain("not writable");
  });
  it("reports network failures without echoing details", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.reject(new TypeError("fetch failed: secret"))));
    const error = await createConfigApi(TOKEN, "http://api").listInterviews().then(() => null, (e: unknown) => e as ApiError);
    expect(error!.kind).toBe("network");
    expect(error!.message).not.toContain("secret");
  });
});
