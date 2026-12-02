// These shapes mirror backend/app/schemas/question_bank.py (Day 8 + the rubric editor added in the final stage).

export interface CriterionBrief { key: string; name: string; weight: number }
export interface RubricKeyBrief { description: string; criteria: CriterionBrief[] }

/** One row of GET /api/question-bank/rubrics. An invalid file has only `name`, `valid: false` and `problem`. */
export interface RubricListItem {
  name: string;
  valid: boolean;
  version?: number | null;
  description?: string | null;
  score_scale?: { min: number; max: number } | null;
  rubric_keys: Record<string, RubricKeyBrief>;
  problem?: string | null;
}

export interface RubricCriterionDetail { key: string; name: string; description: string; weight: number; band_count: number }
export interface RubricKeyDetail { description: string; weight_total: number; criteria: RubricCriterionDetail[] }

/** Result of validating YAML text with the real backend loader (nothing is stored). */
export interface RubricValidation {
  valid: boolean;
  problems: string[];
  name?: string | null;
  version?: number | null;
  description?: string | null;
  score_scale?: { min: number; max: number } | null;
  rubric_keys: Record<string, RubricKeyDetail>;
}

export interface RubricSource extends RubricValidation {
  source: string;
  usage: { interviews: number; sessions: number } | null;
  editing_enabled: boolean;
}

export type InterviewTypeName = "technical" | "behavioral" | "mixed";
export type QuestionTypeName = "technical" | "behavioral";
export type DifficultyName = "easy" | "medium" | "hard";

export interface ManagedInterview {
  id: string;
  title: string;
  description: string | null;
  interview_type: InterviewTypeName;
  rubric_name: string;
  total_time_limit_seconds: number | null;
  is_active: boolean;
  question_count: number;
  session_count: number;
}

export interface NewInterviewInput {
  title: string;
  description?: string;
  interview_type: InterviewTypeName;
  rubric_name: string;
  total_time_limit_seconds?: number;
}

export interface BankQuestion {
  id: string;
  interview_id: string;
  interview_title: string;
  position: number;
  text: string;
  question_type: QuestionTypeName;
  rubric_key: string | null;
  category: string | null;
  difficulty: DifficultyName | null;
  expected_skills: string[];
  time_limit_seconds: number | null;
}

export interface NewQuestionInput {
  text: string;
  question_type: QuestionTypeName;
  rubric_key?: string;
  category?: string;
  difficulty?: DifficultyName;
  expected_skills: string[];
  time_limit_seconds?: number;
}

export interface ConfigApi {
  listRubrics(): Promise<RubricListItem[]>;
  getRubric(name: string): Promise<RubricSource>;
  validateRubric(source: string, expectedName?: string): Promise<RubricValidation>;
  createRubric(name: string, source: string): Promise<RubricSource>;
  updateRubric(name: string, source: string): Promise<RubricSource>;
  listInterviews(): Promise<ManagedInterview[]>;
  createInterview(input: NewInterviewInput): Promise<ManagedInterview>;
  setInterviewActive(id: string, active: boolean): Promise<ManagedInterview>;
  listQuestions(interviewId: string): Promise<BankQuestion[]>;
  createQuestion(interviewId: string, input: NewQuestionInput): Promise<BankQuestion>;
}
