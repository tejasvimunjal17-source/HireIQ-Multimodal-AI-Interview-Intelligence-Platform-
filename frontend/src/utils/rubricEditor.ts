import type { InterviewTypeName, QuestionTypeName } from "../types/config";

/** Same pattern as the backend (RUBRIC_NAME_RE): a rubric name is a file name. */
export const RUBRIC_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const isValidRubricName = (name: string) => RUBRIC_NAME_PATTERN.test(name);

const NAME_LINE = /^name:[ \t]*.*$/m;
const VERSION_LINE = /^version:[ \t]*\d+[ \t]*$/m;

/** "Start from an existing rubric": rewrite the top-level name line and reset the version to 1. */
export function renameRubricSource(source: string, newName: string): string {
  return source.replace(NAME_LINE, `name: ${newName}`).replace(VERSION_LINE, "version: 1");
}

/** Read the top-level `version:` number from YAML text (null when absent). A convenience only: the server decides. */
export function readVersion(source: string): number | null {
  const match = source.match(/^version:[ \t]*(\d+)[ \t]*$/m);
  return match ? Number(match[1]) : null;
}

/** Rewrite the top-level `version:` line (adds one at the top when missing). */
export function setVersion(source: string, version: number): string {
  return VERSION_LINE.test(source) ? source.replace(VERSION_LINE, `version: ${version}`) : `version: ${version}\n${source}`;
}

/** The server's weights rule: totals must be 1 within a tiny tolerance. Display only. */
export const weightsOk = (total: number) => Math.abs(total - 1) <= 1e-6;

export const formatWeight = (weight: number) => `${Math.round(weight * 10000) / 100}%`;

/** "a, b ,, c" -> ["a","b","c"] (the server normalises and validates the skills again). */
export function parseSkills(text: string): string[] {
  return text.split(",").map((s) => s.trim()).filter(Boolean);
}

export const questionTypesFor = (interviewType: InterviewTypeName): QuestionTypeName[] =>
  interviewType === "mixed" ? ["technical", "behavioral"] : [interviewType];

/** Problems that stop an interview being activated, found in the browser before asking the server. */
export function activationBlockers(questionCount: number, rubricValid: boolean): string[] {
  const blockers: string[] = [];
  if (questionCount < 1) blockers.push("add at least one question");
  if (!rubricValid) blockers.push("its rubric is missing or invalid");
  return blockers;
}
