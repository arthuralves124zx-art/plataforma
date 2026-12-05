import type { QuestionDifficulty } from "@/lib/questions/generation/types";

export type ActivityStatus = "ready" | "completed";
export type ActivityKind = "generated" | "module_review";
/** Fechamentos de módulo misturam médio e difícil. */
export type ActivityDifficulty = QuestionDifficulty | "misto";

export type ActivitySubject = { id: string; name: string; accent: string | null };
export type ActivityTopic = { id: string; name: string };

export type ActivityItemView = {
  id: string;
  position: number;
  statement: string;
  alternatives: Array<{ key: string; text: string }>;
  topicName: string;
  selectedOption: string | null;
  correct?: boolean | null;
  correctOption?: string | null;
  explanation?: string | null;
  reasoning?: string | null;
};

export type ActivitySummary = {
  id: string;
  kind: ActivityKind;
  title: string | null;
  subject: ActivitySubject;
  topic: ActivityTopic | null;
  difficulty: ActivityDifficulty;
  status: ActivityStatus;
  questionCount: number;
  answeredCount: number;
  correctCount: number;
  scorePercent: number;
  createdAt: string;
  completedAt: string | null;
};

export type WeakTopic = { topic: string; errors: number; total: number };

export type ActivityDetail = ActivitySummary & {
  items: ActivityItemView[];
  weakTopics: WeakTopic[];
};

export type ActivityListResponse = {
  enabled: boolean;
  providers: { openrouter: boolean; gemini: boolean; groq: boolean };
  activities: ActivitySummary[];
};
