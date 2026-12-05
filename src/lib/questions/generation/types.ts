export type QuestionDifficulty = "facil" | "medio" | "dificil";

export type QuestionProvider = "openrouter" | "gemini" | "groq";

export type GeneratedQuestion = {
  statement: string;
  alternatives: Array<{ key: "A" | "B" | "C" | "D" | "E"; text: string }>;
  correctOption: "A" | "B" | "C" | "D" | "E";
  explanation: string;
  reasoning: string;
  topic: string;
};

export type GeneratedPayload = { questions: GeneratedQuestion[] };

export type GenerateActivityInput = {
  userId: string;
  subjectId: string;
  topicId: string | null;
  difficulty: QuestionDifficulty;
  count: number;
};

export type ProviderResolution = {
  provider: QuestionProvider;
  model: string;
  configured: boolean;
};
