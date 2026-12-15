export type TaxonomyTopic = {
  id: string;
  name: string;
  slug: string;
  children?: Array<{ id: string; name: string; slug: string }>;
};

export type TaxonomySubject = {
  id: string;
  name: string;
  slug: string;
  accent?: string;
  questionTopics: TaxonomyTopic[];
};

export type TaxonomyResponse = {
  institutions: Array<{ id: string; name: string; slug: string }>;
  subjects: TaxonomySubject[];
};

export type QuestionAsset = {
  id: string;
  kind: string;
  mimeType: string | null;
  content: string | null;
  caption: string | null;
  position: number;
  width: number | null;
  height: number | null;
  page: number | null;
};

export type QuestionProgress = {
  correct: boolean;
  attemptCount: number;
  lastAt: string;
  lastSelected?: string | null;
};

export type StudentQuestion = {
  id: string;
  statement: string;
  year: number | null;
  originalNumber: number | null;
  difficulty: string;
  origin: string;
  subject: { id: string; name: string; slug: string; accent: string } | null;
  topic: { id: string; name: string; parentId: string | null } | null;
  institution: { id: string; name: string } | null;
  exam: { id: string; name: string; year: number | null } | null;
  assets: QuestionAsset[];
  _count: { assets: number };
  progress: QuestionProgress | null;
  favorited: boolean;
};

export type QuestionListResponse = {
  total: number;
  page: number;
  pageSize: number;
  questions: StudentQuestion[];
};

export type QuestionDetail = {
  id: string;
  statement: string;
  alternatives: Array<{ key: string; text: string }>;
  difficulty: string;
  origin: string;
  year: number | null;
  originalNumber: number | null;
  subject: { id: string; name: string; accent: string } | null;
  topic: { id: string; name: string } | null;
  institution: { id: string; name: string } | null;
  exam: { id: string; name: string; year: number | null } | null;
  assets: QuestionAsset[];
  answered: boolean;
  progress: QuestionProgress | null;
  favorited: boolean;
  correctOption: string | null;
  resolution: string | null;
  explanation: string | null;
  simpleExplanation: string | null;
};

export type AdminQuestion = {
  id: string;
  statement: string;
  alternatives: Array<{ key: string; text: string }>;
  correctOption: string | null;
  resolution: string | null;
  explanation: string | null;
  difficulty: string;
  year: number | null;
  originalNumber: number | null;
  status: string;
  needsReview: boolean;
  reviewReason: string | null;
  ocrUsed: boolean;
  sourcePage: number | null;
  subject: { id: string; name: string } | null;
  topic: { id: string; name: string; parentId: string | null } | null;
  institution: { id: string; name: string } | null;
  exam: { id: string; name: string; year: number } | null;
  assets: QuestionAsset[];
  _count?: { assets?: number; attempts?: number; progress?: number };
};

export type AdminJob = {
  id: string;
  fileName: string;
  status: string;
  phase: string;
  total: number;
  processed: number;
  failed: number;
  duplicates: number;
  currentItem: string | null;
  error: string | null;
  createdAt: string;
  institution: { id: string; name: string } | null;
  exam: { id: string; name: string; year: number } | null;
  _count?: { items: number };
};

export type AdminJobItem = {
  id: string;
  number: number | null;
  status: string;
  error: string | null;
  needsReview: boolean;
  question: AdminQuestion | null;
};

export type AdminJobDetail = AdminJob & { items: AdminJobItem[] };
