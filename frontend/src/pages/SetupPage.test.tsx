/* Component tests for the setup page. NOT EXECUTED in the build sandbox (no node_modules / vitest); run with `npm test`. */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../services/api";
import type { ConfigApi, RubricSource } from "../types/config";
import { SetupPage } from "./SetupPage";

const YAML = "name: default\nversion: 1\n";
const brief = { name: "default", valid: true, version: 1, description: "d", score_scale: { min: 0, max: 10 }, rubric_keys: { technical: { criteria: [], weight_total: 1 } } };
const source = (over: Partial<RubricSource> = {}) =>
  ({ name: "default", valid: true, problems: [], version: 1, source: YAML, rubric_keys: {}, usage: { interviews: 0, sessions: 0 }, editing_enabled: true, ...over }) as unknown as RubricSource;

function fakeApi(over: Partial<ConfigApi> = {}): ConfigApi {
  return {
    listRubrics: vi.fn().mockResolvedValue([brief]), getRubric: vi.fn().mockResolvedValue(source()),
    validateRubric: vi.fn().mockResolvedValue(source()), createRubric: vi.fn().mockResolvedValue(source({ name: "mine" })),
    updateRubric: vi.fn().mockResolvedValue(source({ version: 2 })), listInterviews: vi.fn().mockResolvedValue([]),
    createInterview: vi.fn(), setInterviewActive: vi.fn(), createQuestion: vi.fn(), listQuestions: vi.fn().mockResolvedValue([]),
    ...over,
  } as ConfigApi;
}

async function open(api: ConfigApi) {
  const createApi = vi.fn().mockReturnValue(api);
  render(<SetupPage createApi={createApi} />);
  await userEvent.type(screen.getByLabelText("Access token"), "a-long-test-token-1234");
  await userEvent.keyboard("{Enter}");
  return createApi;
}

describe("SetupPage", () => {
  it("asks for the token first and calls nothing before it", () => {
    const api = fakeApi();
    render(<SetupPage createApi={() => api} />);
    expect(screen.getByLabelText("Access token")).toHaveAttribute("type", "password");
    expect(api.listRubrics).not.toHaveBeenCalled();
  });

  it("lists rubrics from the API and opens one into the YAML editor", async () => {
    const api = fakeApi(); await open(api);
    await userEvent.click(await screen.findByRole("button", { name: /default/ }));
    expect(await screen.findByLabelText("Rubric YAML")).toHaveValue(YAML);
  });

  it("shows validation problems from the server", async () => {
    const api = fakeApi({ validateRubric: vi.fn().mockResolvedValue(source({ valid: false, problems: ["weights must sum to 1"] })) });
    await open(api);
    await userEvent.click(await screen.findByRole("button", { name: /default/ }));
    await userEvent.click(await screen.findByRole("button", { name: "Validate" }));
    expect(await screen.findByText(/weights must sum to 1/)).toBeInTheDocument();
  });

  it("keeps the typed YAML when saving fails", async () => {
    const api = fakeApi({ updateRubric: vi.fn().mockRejectedValue(new ApiError("http", "Raise the version.", 409)) });
    await open(api);
    await userEvent.click(await screen.findByRole("button", { name: /default/ }));
    const box = await screen.findByLabelText("Rubric YAML");
    await userEvent.type(box, "# my edit");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Raise the version/)).toBeInTheDocument();
    expect((box as HTMLTextAreaElement).value).toContain("# my edit");
  });

  it("creates a new rubric from a copy with a default 'Start from' choice", async () => {
    const api = fakeApi(); await open(api);
    await waitFor(() => expect(screen.getByLabelText("Start from")).toHaveValue("default"));
    await userEvent.type(screen.getByLabelText("Name"), "mine");
    await userEvent.click(screen.getByRole("button", { name: "Create from copy" }));
    await userEvent.click(await screen.findByRole("button", { name: "Create rubric" }));
    await waitFor(() => expect(api.createRubric).toHaveBeenCalledWith("mine", expect.stringContaining("name: mine")));
  });

  it("explains a bad new-rubric name even when no rubric is open", async () => {
    await open(fakeApi());
    await userEvent.type(await screen.findByLabelText("Name"), "Bad Name");
    await userEvent.click(screen.getByRole("button", { name: "Create from copy" }));
    expect(await screen.findByText(/lowercase letters/)).toBeInTheDocument();
  });

  it("returns to the token form when the server rejects the token", async () => {
    await open(fakeApi({ listRubrics: vi.fn().mockRejectedValue(new ApiError("http", "The access token was not accepted.", 401)) }));
    expect(await screen.findByLabelText("Access token")).toHaveValue("");
  });
});
