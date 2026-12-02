import { describe, expect, it } from "vitest";
import { activationBlockers, formatWeight, isValidRubricName, parseSkills, questionTypesFor, readVersion, renameRubricSource, setVersion, weightsOk } from "./rubricEditor";

const YAML = "name: default\nversion: 3\ndescription: Example\nquestion_types:\n  technical:\n    criteria: []\n";

describe("rubric names", () => {
  it("accepts file-name style names only", () => {
    for (const ok of ["default", "backend-engineer", "a_1", "0abc"]) expect(isValidRubricName(ok)).toBe(true);
    for (const bad of ["", "Default", "../x", "a/b", "a b", "-x", "a.b", "x".repeat(65)]) expect(isValidRubricName(bad)).toBe(false);
  });
});

describe("renameRubricSource", () => {
  it("rewrites the top-level name and resets the version, leaving the rest alone", () => {
    const out = renameRubricSource(YAML, "copy-1");
    expect(out).toContain("name: copy-1\nversion: 1\ndescription: Example");
    expect(out).toContain("question_types:\n  technical:");
    expect(out).not.toContain("name: default");
  });
  it("only changes the first, top-level name line", () => {
    const text = "name: a\nversion: 2\nitems:\n  - name: keep\n";
    expect(renameRubricSource(text, "b")).toContain("  - name: keep");
  });
});

describe("version helpers", () => {
  it("reads and sets the top-level version", () => {
    expect(readVersion(YAML)).toBe(3);
    expect(readVersion("name: x")).toBe(null);
    expect(setVersion(YAML, 4)).toContain("version: 4\n");
    expect(setVersion("name: x\n", 2).startsWith("version: 2\n")).toBe(true);
  });
});

describe("display helpers", () => {
  it("checks weights like the server (total 1 within 1e-6)", () => {
    expect(weightsOk(1)).toBe(true);
    expect(weightsOk(0.99999)).toBe(false);
    expect(weightsOk(0.9999999)).toBe(true);
    expect(weightsOk(1.005)).toBe(false);
  });
  it("formats weights as percentages without float noise", () => {
    expect(formatWeight(0.35)).toBe("35%");
    expect(formatWeight(0.3)).toBe("30%");
    expect(formatWeight(0.125)).toBe("12.5%");
  });
  it("parses skills", () => {
    expect(parseSkills(" sql, indexing ,, b ")).toEqual(["sql", "indexing", "b"]);
    expect(parseSkills("")).toEqual([]);
  });
  it("limits question types to the interview type", () => {
    expect(questionTypesFor("mixed")).toEqual(["technical", "behavioral"]);
    expect(questionTypesFor("technical")).toEqual(["technical"]);
  });
  it("lists what blocks activation", () => {
    expect(activationBlockers(0, false)).toEqual(["add at least one question", "its rubric is missing or invalid"]);
    expect(activationBlockers(2, true)).toEqual([]);
  });
});
