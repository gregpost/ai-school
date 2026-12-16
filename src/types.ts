export type LearnerMode = 'pro' | 'kid';

export type AccountRole = 'admin' | 'user';

export type SubjectId = string;
export type SubjectFilter = SubjectId | 'all';

export type SubjectColor = 'cyan' | 'amber' | 'emerald' | 'purple' | 'sky';

export interface SubjectDefinition {
  id: SubjectId;
  name: string;
  tag: string;
  mode: LearnerMode;
  description?: string;
  color?: SubjectColor;
  createdAt?: string;
}

export interface SubjectDraft {
  tempId: string;
  name: string;
  tag: string;
  mode: LearnerMode;
  description: string;
  color?: SubjectColor;
}

export interface TopicDraft {
  tempId: string;
  topic: string;
  title: string;
  shortTitle: string;
  description: string;
}

export interface TaskDraft {
  tempId: string;
  title: string;
  shortTitle: string;
  taskType: TaskType;
  difficulty: string;
  description: string;
}

export interface AccountProfile {
  id: string;
  name: string;
  role: AccountRole;
  assignedSubjectIds?: string[];
  createdAt: string;
}

export type TaskType = 'fill_code' | 'predict_output';

export type ProviderId = 'gemini' | 'groq' | 'custom';

export type CustomDialect = 'openai' | 'ollama';

export type ResponseSpeed = 'fast' | 'deep';

export interface ConnectionSettings {
  provider: ProviderId;
  groqModel: string;
  customBaseUrl: string;
  customModel: string;
  customDialect: CustomDialect;
  responseSpeed: ResponseSpeed;
}

export interface ConnectionUpdatePayload extends ConnectionSettings {
  groqApiKey?: string;
  clearGroqApiKey?: boolean;
}

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  model: string;
  configured: boolean;
  activeByDefault: boolean;
  requiresServerEnv?: string;
  keySource?: 'runtime' | 'none';
  maskedKey?: string;
}

export interface CodeExample {
  id: string;
  title: string;
  filename: string;
  language: string;
  code: string;
  explanation: string;
}

export interface TheorySection {
  heading: string;
  body: string;
}

export interface CheatSheetItem {
  cmd: string;
  desc: string;
}

export interface Lesson {
  id: string;
  slug: string;
  title: string;
  shortTitle?: string;
  subject: SubjectId;
  topic: string;
  mode: LearnerMode;
  summary: string;
  theorySections: TheorySection[];
  examples: CodeExample[];
  cheatSheet: CheatSheetItem[];
  isGenerated?: boolean;
  completedCount?: number;
  lastCompletedAt?: string;
  createdAt: string;
}

export interface TaskAttempt {
  id: string;
  answer: string;
  isCorrect: boolean;
  verdict: string;
  explanation: string;
  hints: string[];
  createdAt: string;
}

export interface PracticeTask {
  id: string;
  lessonId?: string;
  subject: SubjectId;
  topic: string;
  title: string;
  shortTitle?: string;
  mode: LearnerMode;
  taskType: TaskType;
  language: string;
  prompt: string;
  codeSnippet: string;
  starterInput: string;
  difficulty: string;
  referenceHint?: string;
  isGenerated?: boolean;
  solved: boolean;
  attempts: TaskAttempt[];
  createdAt: string;
}

export interface TopicSuggestion {
  id: string;
  subject: SubjectId;
  topic: string;
  title: string;
  shortTitle?: string;
  description: string;
  difficulty: string;
  mode: LearnerMode;
  recommendedTaskType: TaskType;
}

export interface KnowledgeBase {
  subjects: SubjectDefinition[];
  lessons: Lesson[];
  tasks: PracticeTask[];
  suggestions: TopicSuggestion[];
}

export interface CheckSolutionResponse {
  isCorrect: boolean;
  verdict: string;
  explanation: string;
  hints: string[];
  referenceAnswer?: string;
  task: PracticeTask;
  updatedLesson?: Lesson;
}

export type CourseworkStatus = 'draft' | 'in_progress' | 'submitted' | 'reviewed';

export interface CourseworkFile {
  id: string;
  filename: string;
  language: string;
  code: string;
}

export interface CourseworkProject {
  id: string;
  studentId: string;
  subjectId: SubjectId;
  title: string;
  description: string;
  language: string;
  status: CourseworkStatus;
  entryFile: string;
  files: CourseworkFile[];
  studentNotes: string;
  teacherComment: string;
  grade: string;
  createdAt: string;
  updatedAt: string;
}

export type ThemePresetId =
  | 'minimal-light'
  | 'tty-classic'
  | 'matrix-green'
  | 'amber-crt'
  | 'cobalt-term'
  | 'nord-frost'
  | 'custom';

export interface UserThemeSettings {
  accountId: string;
  presetId: ThemePresetId;
  background: string;
  surface: string;
  textPrimary: string;
  textMuted: string;
  accent: string;
  success: string;
  warning: string;
  secondary: string;
  danger: string;
  updatedAt?: string;
}

export interface OfflineLessonProgressEntry {
  accountId: string;
  lessonId: string;
  completedCount: number;
  lastCompletedAt?: string;
}

export interface OfflineTaskProgressEntry {
  accountId: string;
  taskId: string;
  solved: boolean;
  attempts: TaskAttempt[];
}

export interface OfflineSyncBundle {
  version: 1;
  exportedAt: string;
  source: 'web' | 'android-pwa' | 'cli' | 'server';
  workspaceUid?: string;
  catalog: KnowledgeBase;
  lessonProgress?: OfflineLessonProgressEntry[];
  taskProgress?: OfflineTaskProgressEntry[];
  courseworks?: CourseworkProject[];
  themes?: UserThemeSettings[];
}

export interface CourseMergeResult {
  canMerge: boolean;
  reason?: string;
  summary?: string;
  conflicts?: string[];
  mergedCatalog?: KnowledgeBase;
}

export interface CourseConflictState {
  reason: string;
  conflicts: string[];
  localCatalog: KnowledgeBase;
  remoteCatalog: KnowledgeBase;
  remoteAccounts: AccountProfile[];
  remoteRevision: string;
}

