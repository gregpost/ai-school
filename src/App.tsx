import { onAuthStateChanged, type User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AccountsScreen } from './components/AccountsScreen';
import { toShortMenuTitle } from './components/AdaptiveMenuLabel';
import { AdminCourseStudio } from './components/AdminCourseStudio';
import { AsciiDivider, AsciiSpinner } from './components/AsciiBox';
import { AsciiInput } from './components/AsciiField';
import { ConnectionMenu } from './components/ConnectionMenu';
import { ConsoleStream, type ConsoleEntry } from './components/ConsoleStream';
import { CourseConflictModal } from './components/CourseConflictModal';
import type { DraftKind } from './components/CourseDraftBuilder';
import { CourseworksPane } from './components/CourseworksPane';
import { LessonPane } from './components/LessonPane';
import { OfflineSyncPanel } from './components/OfflineSyncPanel';
import { PasswordPromptModal } from './components/PasswordPromptModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { TaskPane } from './components/TaskPane';
import { ThemeCustomizer } from './components/ThemeCustomizer';
import {
  TuiInteractiveMenu,
  type HoverDeleteTarget,
  type TuiSubScreen,
} from './components/TuiInteractiveMenu';
import { VirtualKeypad, type VirtualKey } from './components/VirtualKeypad';
import { auth, getFirebaseIdToken, signInWithGoogle, signOutGoogle } from './firebase';
import { ConsoleNavProvider, useConsoleNav, useIsNavFocused, type NavDirection } from './hooks/useConsoleNav';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  buildStudentKbFromSnapshot,
  computeCatalogRevision,
  createPendingOp,
  createStarterOfflineSnapshot,
  exportSnapshotToBundle,
  loadLastOfflineSnapshot,
  loadOfflineSnapshot,
  mergeBundleIntoSnapshot,
  progressKey,
  saveOfflineSnapshot,
  upsertPendingOp,
  type OfflineWorkspaceSnapshot,
  type PendingSyncOp,
} from './offlineStore';
import {
  createCourseworkInFirestore,
  deleteAccountFromFirestore,
  deleteCourseworkFromFirestore,
  ensureWorkspaceDoc,
  loadAccountsFromFirestore,
  loadCatalogFromFirestore,
  loadConnectionFromFirestore,
  loadCourseworksFromFirestore,
  loadStudentKnowledgeBase,
  loadThemeForAccountFromFirestore,
  loginAccountInFirestore,
  makeSafeId,
  registerAccountInFirestore,
  replaceCatalogDiffInFirestore,
  sanitizeId,
  saveConnectionInFirestore,
  saveLessonProgressInFirestore,
  saveTaskProgressInFirestore,
  saveTasksToFirestore,
  saveThemeForAccountInFirestore,
  saveTopicsToFirestore,
  setWorkspaceActiveAccount,
  updateCourseworkReviewInFirestore,
  updateCourseworkStudentContentInFirestore,
  verifyAccountSecretInFirestore,
} from './firestoreStore';
import {
  DEFAULT_SUBJECTS,
  filterLessonsBySubject,
  filterTasksBySubject,
  getSubjectShortName,
  inferSubjectFromText,
  makeSubjectTag,
} from './subjects';
import { applyThemeToDocument, createDefaultTheme, THEME_PRESETS } from './themes';
import {
  appendQuestionBacklinkToLesson,
  ensureParentLinkInLesson,
  type ParsedTheoryLink,
} from './theoryLinks';
import {
  getSortedTopicsWithProgress,
  getTasksForLesson,
  isLessonGenerated,
  isTaskGenerated,
} from './treeCatalog';
import type {
  AccountProfile,
  AccountRole,
  CheckSolutionResponse,
  ConnectionSettings,
  ConnectionUpdatePayload,
  CourseConflictState,
  CourseMergeResult,
  CourseworkProject,
  CourseworkStatus,
  KnowledgeBase,
  LearnerMode,
  Lesson,
  OfflineLessonProgressEntry,
  OfflineSyncBundle,
  OfflineTaskProgressEntry,
  PracticeTask,
  ProviderId,
  ProviderInfo,
  SubjectColor,
  SubjectDefinition,
  SubjectDraft,
  SubjectId,
  TaskDraft,
  TaskType,
  TopicDraft,
  TopicSuggestion,
  UserThemeSettings,
} from './types';

const CONN_STORAGE_KEY = 'neuroshell_conn_v1';
const LIGHT_MIGRATION_PREFIX = 'neuroshell_light_default_v2_';
const THEME_EXPLICIT_PREFIX = 'neuroshell_theme_explicit_v1_';

function markThemeExplicitlySaved(accountId: string): void {
  try {
    const keySuffix = accountId || 'default';
    localStorage.setItem(`${THEME_EXPLICIT_PREFIX}${keySuffix}`, '1');
    localStorage.setItem(`${LIGHT_MIGRATION_PREFIX}${keySuffix}`, '1');
  } catch {
    // ignore storage access issues
  }
}

function migrateLegacyThemeToMinimalLight(theme: UserThemeSettings): {
  theme: UserThemeSettings;
  migrated: boolean;
} {
  try {
    const keySuffix = theme.accountId || 'default';
    if (
      localStorage.getItem(`${THEME_EXPLICIT_PREFIX}${keySuffix}`) === '1' ||
      localStorage.getItem(`${LIGHT_MIGRATION_PREFIX}${keySuffix}`) === '1'
    ) {
      return { theme, migrated: false };
    }
    localStorage.setItem(`${LIGHT_MIGRATION_PREFIX}${keySuffix}`, '1');
    if (theme.presetId === 'tty-classic') {
      return {
        theme: {
          ...createDefaultTheme(theme.accountId),
          updatedAt: new Date().toISOString(),
        },
        migrated: true,
      };
    }
  } catch {
    // ignore storage access issues
  }
  return { theme, migrated: false };
}

const DEFAULT_CONN: ConnectionSettings = {
  provider: 'gemini',
  groqModel: 'llama-3.3-70b-versatile',
  customBaseUrl: 'http://127.0.0.1:11434/v1',
  customModel: 'qwen2.5-coder:7b',
  customDialect: 'openai',
  responseSpeed: 'fast',
};

const SUBJECT_PALETTE: SubjectColor[] = ['cyan', 'amber', 'emerald', 'purple', 'sky'];

function createEntryId(): string {
  return `e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function createEmptyKnowledgeBase(): KnowledgeBase {
  return {
    subjects: [],
    lessons: [],
    tasks: [],
    suggestions: [],
  };
}

function isOfflineNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  if (code === 'unavailable' || code === 'failed-precondition') return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /offline|unavailable|network|failed to fetch|internet_disconnected|client is offline/i.test(msg);
}

function normalizeConnectionSettings(raw: unknown): ConnectionSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_CONN };
  }
  const obj = raw as Partial<ConnectionSettings>;
  const provider: ProviderId =
    obj.provider === 'groq' || obj.provider === 'custom' || obj.provider === 'gemini'
      ? obj.provider
      : DEFAULT_CONN.provider;
  return {
    provider,
    groqModel: typeof obj.groqModel === 'string' && obj.groqModel.trim() ? obj.groqModel : DEFAULT_CONN.groqModel,
    customBaseUrl:
      typeof obj.customBaseUrl === 'string' && obj.customBaseUrl.trim()
        ? obj.customBaseUrl
        : DEFAULT_CONN.customBaseUrl,
    customModel:
      typeof obj.customModel === 'string' && obj.customModel.trim()
        ? obj.customModel
        : DEFAULT_CONN.customModel,
    customDialect: obj.customDialect === 'ollama' ? 'ollama' : 'openai',
    responseSpeed: obj.responseSpeed === 'deep' ? 'deep' : 'fast',
  };
}

function normalizeSubjectId(
  raw: unknown,
  fallbackText: string,
  language: string | undefined,
  subjects: SubjectDefinition[]
): SubjectId {
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (
      trimmed === 'python' ||
      trimmed === 'python-kid' ||
      trimmed === 'embedded' ||
      trimmed === 'embedded-kid' ||
      trimmed === 'linux' ||
      trimmed === 'linux-kid'
    ) {
      return trimmed;
    }
    if (subjects.some((s) => s.id === trimmed)) return trimmed;
  }
  return inferSubjectFromText(fallbackText, language);
}

function normalizeKnowledgeBase(raw: unknown): KnowledgeBase {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyKnowledgeBase();
  }
  const obj = raw as Partial<KnowledgeBase>;
  const subjects: SubjectDefinition[] = Array.isArray(obj.subjects)
    ? obj.subjects
        .filter((s): s is SubjectDefinition => Boolean(s && typeof s.id === 'string' && typeof s.name === 'string'))
        .map((s) => ({
          ...s,
          name: s.name === 'Встраиваемые' ? 'Встраиваемые системы' : s.name,
          tag: s.tag || makeSubjectTag(s.name),
          mode: s.mode === 'kid' ? 'kid' : 'pro',
        }))
    : DEFAULT_SUBJECTS.map((s) => ({ ...s }));

  const lessons: Lesson[] = Array.isArray(obj.lessons)
    ? obj.lessons.map((l) => ({
        ...l,
        subject: normalizeSubjectId(l.subject, `${l.topic || ''} ${l.title || ''}`, undefined, subjects),
        shortTitle: l.shortTitle || toShortMenuTitle(l.title || l.topic || 'Урок'),
        completedCount:
          typeof l.completedCount === 'number' && Number.isFinite(l.completedCount) && l.completedCount >= 0
            ? Math.floor(l.completedCount)
            : 0,
      }))
    : [];
  const tasks: PracticeTask[] = Array.isArray(obj.tasks)
    ? obj.tasks.map((t) => ({
        ...t,
        subject: normalizeSubjectId(t.subject, `${t.topic || ''} ${t.title || ''}`, t.language, subjects),
        shortTitle: t.shortTitle || toShortMenuTitle(t.title || t.topic || 'Задача'),
      }))
    : [];
  const suggestions: TopicSuggestion[] = Array.isArray(obj.suggestions)
    ? obj.suggestions.map((s) => ({
        ...s,
        subject: normalizeSubjectId(s.subject, `${s.topic || ''} ${s.title || ''}`, undefined, subjects),
        shortTitle: s.shortTitle || toShortMenuTitle(s.title || s.topic || 'Тема'),
      }))
    : [];
  return { subjects, lessons, tasks, suggestions };
}

function buildSubjectDefinitionsFromDrafts(
  items: SubjectDraft[],
  existingCount: number
): SubjectDefinition[] {
  const createdAt = new Date().toISOString();
  return items
    .filter((item) => item.name && item.name.trim().length >= 2)
    .slice(0, 20)
    .map((item, idx) => {
      const name = item.name.trim().slice(0, 48);
      const mode: LearnerMode = item.mode === 'kid' ? 'kid' : 'pro';
      const tag =
        typeof item.tag === 'string' && item.tag.trim()
          ? item.tag.trim().toUpperCase().slice(0, 4)
          : makeSubjectTag(name);
      return {
        id: sanitizeId(`subj-${name}-${Math.random().toString(36).slice(2, 6)}`, makeSafeId('subj')),
        name,
        tag,
        mode,
        description: typeof item.description === 'string' ? item.description.trim() : undefined,
        color: SUBJECT_PALETTE[(existingCount + idx) % SUBJECT_PALETTE.length],
        createdAt,
      };
    });
}

function buildLessonsFromTopicDrafts(
  subjectDef: SubjectDefinition,
  items: TopicDraft[]
): Lesson[] {
  const createdAt = new Date().toISOString();
  return items
    .filter((item) => (item.title && item.title.trim()) || (item.topic && item.topic.trim()))
    .slice(0, 30)
    .map((item) => {
      const title = String(item.title || item.topic || 'Тема').trim();
      const topic = String(item.topic || title).trim();
      const id = makeSafeId('lesson');
      return {
        id,
        slug: sanitizeId(topic, id),
        title,
        shortTitle: item.shortTitle || toShortMenuTitle(title),
        subject: subjectDef.id,
        topic,
        mode: subjectDef.mode,
        summary: String(item.description || '').trim(),
        theorySections: [],
        examples: [],
        cheatSheet: [],
        isGenerated: false,
        completedCount: 0,
        createdAt,
      };
    });
}

function buildTasksFromTaskDrafts(
  lesson: Lesson,
  courseMode: LearnerMode,
  items: TaskDraft[]
): PracticeTask[] {
  const createdAt = new Date().toISOString();
  return items
    .filter((item) => item.title && item.title.trim())
    .slice(0, 30)
    .map((item) => {
      const title = item.title.trim();
      return {
        id: makeSafeId('task'),
        lessonId: lesson.id,
        subject: lesson.subject,
        topic: lesson.topic,
        title,
        shortTitle: item.shortTitle || toShortMenuTitle(title),
        mode: courseMode,
        taskType: item.taskType === 'predict_output' ? 'predict_output' : 'fill_code',
        language: '',
        prompt: '',
        codeSnippet: '',
        starterInput: '',
        difficulty: String(item.difficulty || (courseMode === 'kid' ? 'easy' : 'middle')),
        referenceHint: String(item.description || '').trim(),
        isGenerated: false,
        solved: false,
        attempts: [],
        createdAt,
      };
    });
}

async function apiJsonFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 65_000);
  try {
    const headers = new Headers(options?.headers);
    if (!headers.has('X-Requested-With')) {
      headers.set('X-Requested-With', '1');
    }
    const token = await getFirebaseIdToken();
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const res = await fetch(url, {
      ...options,
      headers,
      credentials: 'same-origin',
      signal: controller.signal,
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    if (text) {
      try {
        data = JSON.parse(text) as Record<string, unknown>;
      } catch {
        throw new Error(`Сервер вернул некорректный ответ (${res.status}): ${text.slice(0, 120)}`);
      }
    }
    if (!res.ok) {
      throw new Error(
        typeof data.error === 'string' && data.error
          ? data.error
          : `Ошибка сервера (HTTP ${res.status})`
      );
    }
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(
        'Превышено время ожидания ответа от нейросети (65 сек). Проверьте подключение в настройках и повторите запрос.'
      );
    }
    if (err instanceof TypeError) {
      throw new Error(
        'Нет связи с сервером приложения. Проверьте подключение в настройках и повторите запрос.'
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

type AppView =
  | 'accounts'
  | 'course_studio'
  | 'courseworks'
  | 'theme'
  | 'offline'
  | 'settings'
  | 'tui_menu'
  | 'console'
  | 'lesson'
  | 'task'
  | 'menu';

interface PendingDelete {
  kind: 'subject' | 'lesson' | 'task' | 'account';
  id: string;
  sharedCatalog?: boolean;
  title: string;
  description: string;
  onAfterDelete?: (catalog: KnowledgeBase) => void;
}

export default function App() {
  return (
    <ConsoleNavProvider>
      <NeuroShellApp />
    </ConsoleNavProvider>
  );
}

function FooterNavButton({
  navId,
  label,
  active,
  tone = 'cyan',
  onClick,
}: {
  navId: string;
  label: string;
  active?: boolean;
  tone?: 'cyan' | 'emerald' | 'purple' | 'amber';
  onClick: () => void;
}) {
  const focused = useIsNavFocused(navId);
  const activeClass =
    tone === 'emerald'
      ? 'bg-emerald-400 text-black'
      : tone === 'purple'
        ? 'bg-purple-400 text-black'
        : tone === 'amber'
          ? 'bg-amber-300 text-black'
          : 'bg-cyan-400 text-black';
  const idleClass =
    tone === 'amber'
      ? 'text-amber-300 hover:bg-amber-300 hover:text-black'
      : 'text-cyan-300 hover:bg-cyan-400 hover:text-black';

  return (
    <button
      type="button"
      data-nav-id={navId}
      onClick={onClick}
      className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
        focused ? 'bg-amber-300 text-black' : active ? activeClass : idleClass
      }`}
    >
      {focused ? `>> ${label} <<` : label}
    </button>
  );
}

function NeuroShellApp() {
  const { moveFocus, activateFocused, ensureValidFocus, isEditing } = useConsoleNav();
  const isOnline = useOnlineStatus();
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudConnecting, setCloudConnecting] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const [isOfflineMode, setIsOfflineMode] = useState(true);
  const [cachedSnapshot, setCachedSnapshot] = useState<OfflineWorkspaceSnapshot | null>(null);
  const [pendingOps, setPendingOps] = useState<PendingSyncOp[]>([]);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | undefined>();
  const [syncing, setSyncing] = useState(false);
  const [pushingCourses, setPushingCourses] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [baseCatalog, setBaseCatalog] = useState<KnowledgeBase | null>(null);
  const [baseCatalogRevision, setBaseCatalogRevision] = useState<string>('');
  const [hasLocalCourseEdits, setHasLocalCourseEdits] = useState<boolean>(false);
  const [courseConflict, setCourseConflict] = useState<CourseConflictState | null>(null);
  const [conflictResolving, setConflictResolving] = useState(false);
  const [conflictError, setConflictError] = useState<string | null>(null);

  const [authLoading, setAuthLoading] = useState(true);
  const [authInitialized, setAuthInitialized] = useState(false);
  const [currentAccount, setCurrentAccount] = useState<AccountProfile | null>(null);
  const [accounts, setAccounts] = useState<AccountProfile[]>([]);

  const [catalog, setCatalog] = useState<KnowledgeBase>(createEmptyKnowledgeBase);
  const [kb, setKb] = useState<KnowledgeBase>(createEmptyKnowledgeBase);
  const [courseworks, setCourseworks] = useState<CourseworkProject[]>([]);
  const [courseworksLoading, setCourseworksLoading] = useState(false);
  const [userTheme, setUserTheme] = useState<UserThemeSettings>(() => createDefaultTheme(''));

  const [selectedSubjectId, setSelectedSubjectId] = useState<SubjectId>('python');
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [connection, setConnection] = useState<ConnectionSettings>(() => {
    try {
      const saved = localStorage.getItem(CONN_STORAGE_KEY);
      if (saved) return normalizeConnectionSettings(JSON.parse(saved));
    } catch {
      // ignore
    }
    return DEFAULT_CONN;
  });

  const [view, setView] = useState<AppView>('accounts');
  const [lastContentView, setLastContentView] = useState<'tui_menu' | 'console' | 'lesson' | 'task'>('tui_menu');
  const viewRef = useRef<AppView>(view);
  viewRef.current = view;

  const [tuiSubScreen, setTuiSubScreen] = useState<TuiSubScreen>('subjects_menu');
  const [tuiDraftKind, setTuiDraftKind] = useState<DraftKind | null>(null);
  const [redrawTick, setRedrawTick] = useState<number>(0);
  const [showKeypad, setShowKeypad] = useState<boolean>(() => {
    try {
      return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    } catch {
      return false;
    }
  });

  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [hoveredDeleteTarget, setHoveredDeleteTarget] = useState<HoverDeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [activeLessonId, setActiveLessonId] = useState<string | undefined>();
  const [lessonHistoryIds, setLessonHistoryIds] = useState<string[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<string | undefined>();
  const [materializingLessonId, setMaterializingLessonId] = useState<string | null>(null);
  const [lessonMaterializeError, setLessonMaterializeError] = useState<string | null>(null);
  const [askingTheoryQuestion, setAskingTheoryQuestion] = useState(false);
  const [askTheoryError, setAskTheoryError] = useState<string | null>(null);
  const [materializingTaskId, setMaterializingTaskId] = useState<string | null>(null);
  const [taskMaterializeError, setTaskMaterializeError] = useState<string | null>(null);

  const [entries, setEntries] = useState<ConsoleEntry[]>([{ id: 'boot-banner', kind: 'banner' }]);
  const [inputValue, setInputValue] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [isBusy, setIsBusy] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);

  const persistConnectionLocal = useCallback((nextConn: ConnectionSettings) => {
    try {
      localStorage.setItem(CONN_STORAGE_KEY, JSON.stringify(nextConn));
    } catch {
      // ignore
    }
  }, []);

  const switchView = useCallback((nextView: AppView) => {
    const prev = viewRef.current;
    if (
      prev === 'tui_menu' ||
      prev === 'console' ||
      prev === 'lesson' ||
      prev === 'task'
    ) {
      setLastContentView(prev);
    }
    if (
      nextView === 'tui_menu' ||
      nextView === 'console' ||
      nextView === 'lesson' ||
      nextView === 'task'
    ) {
      setLastContentView(nextView);
    }
    setHoveredDeleteTarget(null);
    setTuiDraftKind(null);
    setView(nextView);
    if (screenRef.current) {
      screenRef.current.scrollTop = 0;
    }
  }, []);

  const persistSnapshotState = useCallback(
    async (overrides?: {
      uid?: string;
      email?: string | null;
      activeAccountId?: string;
      accounts?: AccountProfile[];
      catalog?: KnowledgeBase;
      baseCatalog?: KnowledgeBase;
      baseCatalogRevision?: string;
      hasLocalCourseEdits?: boolean;
      kb?: KnowledgeBase;
      accountForProgress?: AccountProfile | null;
      courseworks?: CourseworkProject[];
      theme?: UserThemeSettings;
      connection?: ConnectionSettings;
      pendingOps?: PendingSyncOp[];
      lastSyncedAt?: string;
    }) => {
      const targetUid = overrides?.uid || firebaseUser?.uid || cachedSnapshot?.uid || 'local-offline';
      const targetAcc = overrides?.accountForProgress !== undefined ? overrides.accountForProgress : currentAccount;
      const targetAccId = overrides?.activeAccountId ?? targetAcc?.id ?? cachedSnapshot?.activeAccountId ?? '';
      const targetCatalog = overrides?.catalog || catalog;
      const targetBaseCatalog = overrides?.baseCatalog ?? baseCatalog ?? targetCatalog;
      const targetBaseRev =
        overrides?.baseCatalogRevision ??
        (baseCatalogRevision || computeCatalogRevision(targetBaseCatalog));
      const targetHasCourseEdits = overrides?.hasLocalCourseEdits ?? hasLocalCourseEdits;
      const targetKb = overrides?.kb || kb;
      const nextLessonProgress: Record<string, OfflineLessonProgressEntry> = {
        ...(cachedSnapshot?.lessonProgress || {}),
      };
      const nextTaskProgress: Record<string, OfflineTaskProgressEntry> = {
        ...(cachedSnapshot?.taskProgress || {}),
      };

      if (targetAcc) {
        for (const l of targetKb.lessons) {
          const cnt = typeof l.completedCount === 'number' ? Math.max(0, l.completedCount) : 0;
          const k = progressKey(targetAcc.id, l.id);
          if (cnt > 0) {
            nextLessonProgress[k] = {
              accountId: targetAcc.id,
              lessonId: l.id,
              completedCount: cnt,
              lastCompletedAt: l.lastCompletedAt,
            };
          } else {
            delete nextLessonProgress[k];
          }
        }
        for (const t of targetKb.tasks) {
          const k = progressKey(targetAcc.id, t.id);
          if (t.solved || (t.attempts && t.attempts.length > 0)) {
            nextTaskProgress[k] = {
              accountId: targetAcc.id,
              taskId: t.id,
              solved: Boolean(t.solved),
              attempts: t.attempts || [],
            };
          }
        }
      }

      const nextThemes: Record<string, UserThemeSettings> = {
        ...(cachedSnapshot?.themes || {}),
      };
      const th = overrides?.theme || userTheme;
      if (th?.accountId) {
        nextThemes[th.accountId] = th;
      }

      const nextSnapshot: OfflineWorkspaceSnapshot = {
        uid: targetUid,
        email: overrides?.email !== undefined ? overrides.email : (firebaseUser?.email ?? cachedSnapshot?.email ?? null),
        activeAccountId: targetAccId,
        accounts: overrides?.accounts || accounts,
        catalog: targetCatalog,
        baseCatalog: targetBaseCatalog,
        baseCatalogRevision: targetBaseRev,
        hasLocalCourseEdits: targetHasCourseEdits,
        lessonProgress: nextLessonProgress,
        taskProgress: nextTaskProgress,
        courseworks: overrides?.courseworks || courseworks,
        themes: nextThemes,
        connection: overrides?.connection || connection,
        pendingOps: overrides?.pendingOps ?? pendingOps,
        lastSyncedAt: overrides?.lastSyncedAt ?? lastSyncedAt,
        updatedAt: new Date().toISOString(),
      };

      setCachedSnapshot(nextSnapshot);
      await saveOfflineSnapshot(nextSnapshot);
      return nextSnapshot;
    },
    [
      accounts,
      baseCatalog,
      baseCatalogRevision,
      cachedSnapshot,
      catalog,
      connection,
      courseworks,
      currentAccount,
      firebaseUser?.email,
      firebaseUser?.uid,
      hasLocalCourseEdits,
      kb,
      lastSyncedAt,
      pendingOps,
      userTheme,
    ]
  );

  const enqueueOfflineOp = useCallback(
    async (
      op: Parameters<typeof createPendingOp>[0],
      snapshotOverrides?: Parameters<typeof persistSnapshotState>[0]
    ) => {
      const nextQueue = upsertPendingOp(pendingOps, createPendingOp(op));
      setPendingOps(nextQueue);
      await persistSnapshotState({
        ...snapshotOverrides,
        pendingOps: nextQueue,
      });
    },
    [pendingOps, persistSnapshotState]
  );

  const rebuildStudentKbLocal = useCallback(
    (
      nextCatalog: KnowledgeBase,
      accountOverride?: AccountProfile | null,
      snapshotOverride?: OfflineWorkspaceSnapshot | null
    ): KnowledgeBase => {
      const target = accountOverride ?? currentAccount;
      if (!target) return createEmptyKnowledgeBase();
      const baseSnap =
        snapshotOverride ||
        cachedSnapshot ||
        createStarterOfflineSnapshot(firebaseUser?.uid || 'local-offline', firebaseUser?.email);
      const rebuilt = normalizeKnowledgeBase(
        buildStudentKbFromSnapshot(
          {
            ...baseSnap,
            catalog: nextCatalog,
          },
          target
        )
      );
      setKb(rebuilt);
      return rebuilt;
    },
    [cachedSnapshot, currentAccount, firebaseUser?.email, firebaseUser?.uid]
  );

  const refreshCurrentKb = useCallback(
    async (accountOverride?: AccountProfile | null) => {
      return rebuildStudentKbLocal(catalog, accountOverride);
    },
    [catalog, rebuildStudentKbLocal]
  );

  const loadAccountWorkspace = useCallback(
    async (uid: string, account: AccountProfile, accountsOverride?: AccountProfile[]) => {
      const { catalog: freshCatalog, kb: freshKb } = await loadStudentKnowledgeBase(uid, account);
      const normalizedCatalog = normalizeKnowledgeBase(freshCatalog);
      const normalizedKb = normalizeKnowledgeBase(freshKb);
      const rev = computeCatalogRevision(normalizedCatalog);
      setCatalog(normalizedCatalog);
      setBaseCatalog(normalizedCatalog);
      setBaseCatalogRevision(rev);
      setHasLocalCourseEdits(false);
      setKb(normalizedKb);
      setSelectedSubjectId(normalizedKb.subjects[0]?.id || '');
      setActiveLessonId(undefined);
      setLessonHistoryIds([]);
      setAskTheoryError(null);
      setActiveTaskId(undefined);
      setEntries([{ id: createEntryId(), kind: 'banner' }]);
      setTuiSubScreen('subjects_menu');

      const rawTheme = await loadThemeForAccountFromFirestore(uid, account.id);
      const { theme, migrated } = migrateLegacyThemeToMinimalLight(rawTheme);
      setUserTheme(theme);
      applyThemeToDocument(theme);
      if (migrated) {
        void saveThemeForAccountInFirestore(uid, theme).catch(() => {
          // non-fatal; saved in snapshot below
        });
      }

      let loadedCw: CourseworkProject[] = [];
      setCourseworksLoading(true);
      try {
        loadedCw = await loadCourseworksFromFirestore(
          uid,
          account.role === 'admin' ? undefined : account.id
        );
        setCourseworks(loadedCw);
      } finally {
        setCourseworksLoading(false);
      }

      const syncedAt = new Date().toISOString();
      setLastSyncedAt(syncedAt);
      await persistSnapshotState({
        uid,
        activeAccountId: account.id,
        accounts: accountsOverride || accounts,
        catalog: normalizedCatalog,
        baseCatalog: normalizedCatalog,
        baseCatalogRevision: rev,
        hasLocalCourseEdits: false,
        kb: normalizedKb,
        accountForProgress: account,
        courseworks: loadedCw,
        theme,
        lastSyncedAt: syncedAt,
      });

      switchView('tui_menu');
    },
    [accounts, persistSnapshotState, switchView]
  );

  const enterOfflineSnapshot = useCallback(
    async (snapInput?: OfflineWorkspaceSnapshot | null) => {
      const snap =
        snapInput ||
        (firebaseUser?.uid ? await loadOfflineSnapshot(firebaseUser.uid) : null) ||
        (await loadLastOfflineSnapshot()) ||
        createStarterOfflineSnapshot();

      const normCatalog = normalizeKnowledgeBase(snap.catalog);
      const normBaseCatalog = normalizeKnowledgeBase(snap.baseCatalog || snap.catalog);
      const baseRev = snap.baseCatalogRevision || computeCatalogRevision(normBaseCatalog);
      const dirtyCourses = Boolean(snap.hasLocalCourseEdits);

      const acc =
        snap.accounts.find((a) => a.id === snap.activeAccountId) ||
        snap.accounts[0] ||
        null;

      const nextThemes = { ...(snap.themes || {}) };
      let resolvedTheme = createDefaultTheme(acc?.id || '');
      let nextPendingOps = snap.pendingOps || [];
      if (acc) {
        const rawTh = nextThemes[acc.id] || createDefaultTheme(acc.id);
        const { theme: migratedTh, migrated } = migrateLegacyThemeToMinimalLight(rawTh);
        resolvedTheme = migratedTh;
        if (migrated || !nextThemes[acc.id]) {
          nextThemes[acc.id] = migratedTh;
          if (migrated) {
            nextPendingOps = upsertPendingOp(
              nextPendingOps,
              createPendingOp({ kind: 'save_theme', theme: migratedTh })
            );
          }
        }
      }

      const hydratedSnap: OfflineWorkspaceSnapshot = {
        ...snap,
        catalog: normCatalog,
        baseCatalog: normBaseCatalog,
        baseCatalogRevision: baseRev,
        hasLocalCourseEdits: dirtyCourses,
        themes: nextThemes,
        pendingOps: nextPendingOps,
      };

      await saveOfflineSnapshot(hydratedSnap);
      setCachedSnapshot(hydratedSnap);
      setPendingOps(nextPendingOps);
      setLastSyncedAt(snap.lastSyncedAt);
      setIsOfflineMode(true);
      setCloudError(null);

      setCatalog(normCatalog);
      setBaseCatalog(normBaseCatalog);
      setBaseCatalogRevision(baseRev);
      setHasLocalCourseEdits(dirtyCourses);
      setAccounts(snap.accounts);
      setAuthInitialized(snap.accounts.length > 0);
      if (snap.connection) {
        const normConn = normalizeConnectionSettings(snap.connection);
        setConnection(normConn);
        persistConnectionLocal(normConn);
      }

      if (acc) {
        setCurrentAccount(acc);
        const builtKb = normalizeKnowledgeBase(buildStudentKbFromSnapshot({ ...hydratedSnap, catalog: normCatalog }, acc));
        setKb(builtKb);
        setSelectedSubjectId(builtKb.subjects[0]?.id || '');
        setCourseworks(
          acc.role === 'admin'
            ? snap.courseworks
            : snap.courseworks.filter((cw) => cw.studentId === acc.id)
        );
        setUserTheme(resolvedTheme);
        applyThemeToDocument(resolvedTheme);
        setTuiSubScreen('subjects_menu');
        switchView('tui_menu');
      } else {
        setCurrentAccount(null);
        setKb(createEmptyKnowledgeBase());
        setCourseworks([]);
        setUserTheme(resolvedTheme);
        applyThemeToDocument(resolvedTheme);
        switchView('accounts');
      }
      setAuthLoading(false);
    },
    [firebaseUser?.uid, persistConnectionLocal, switchView]
  );

  // Offline-first default startup: immediately load cached snapshot or starter courses with zero Firestore wait
  useEffect(() => {
    let cancelled = false;
    async function bootOfflineFirst() {
      const snap = (await loadLastOfflineSnapshot()) || createStarterOfflineSnapshot();
      if (!cancelled) {
        await enterOfflineSnapshot(snap);
      }
    }
    void bootOfflineFirst();
    return () => {
      cancelled = true;
    };
    // Run once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Passive Firebase Auth listener (never blocks UI or triggers slow auto-sync on boot)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (view !== 'menu' || !isOnline) return;
    let cancelled = false;
    void apiJsonFetch<{ providers: ProviderInfo[]; connection?: ConnectionSettings }>('/api/providers')
      .then((data) => {
        if (cancelled) return;
        if (Array.isArray(data.providers)) {
          setProviders(data.providers);
        }
      })
      .catch(() => {
        // ignore transient refresh failure
      });
    return () => {
      cancelled = true;
    };
  }, [firebaseUser?.uid, isOnline, view]);

  const ensureCloudAuth = useCallback(async (): Promise<User | null> => {
    if (firebaseUser?.uid && firebaseUser.emailVerified) {
      return firebaseUser;
    }
    if (!isOnline) {
      setSyncError('Нет подключения к интернету.');
      return null;
    }
    setCloudConnecting(true);
    setCloudError(null);
    setSyncError(null);
    try {
      const cred = await signInWithGoogle();
      if (!cred.user.emailVerified) {
        setCloudError('Почта Google-аккаунта не подтверждена.');
        return null;
      }
      return cred.user;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка входа через Google';
      setCloudError(msg);
      setSyncError(msg);
      return null;
    } finally {
      setCloudConnecting(false);
    }
  }, [firebaseUser, isOnline]);

  const handleConnectGoogle = useCallback(async () => {
    await ensureCloudAuth();
  }, [ensureCloudAuth]);

  const handleDisconnectCloud = useCallback(async () => {
    try {
      await signOutGoogle();
    } catch {
      // ignore
    }
    setIsOfflineMode(true);
    setSyncMessage('Google-аккаунт отключён. Продолжена работа в офлайн-режиме.');
  }, []);

  const appendEntry = useCallback((entry: ConsoleEntry) => {
    setEntries((prev) => [...prev, entry]);
  }, []);

  const effectiveSubjectId = useMemo(() => {
    if (kb.subjects.some((s) => s.id === selectedSubjectId)) return selectedSubjectId;
    return kb.subjects[0]?.id || '';
  }, [kb.subjects, selectedSubjectId]);

  const activeLesson = useMemo(
    () => kb.lessons.find((l) => l.id === activeLessonId),
    [kb.lessons, activeLessonId]
  );

  const activeTask = useMemo(
    () => kb.tasks.find((t) => t.id === activeTaskId),
    [kb.tasks, activeTaskId]
  );

  const prepareCourseEditingSession = useCallback(
    async (
      userOverride?: User | null
    ): Promise<{
      catalog: KnowledgeBase;
      accounts: AccountProfile[];
      baseCatalog: KnowledgeBase;
      baseCatalogRevision: string;
      refreshed: boolean;
    }> => {
      if (hasLocalCourseEdits) {
        const curBase = baseCatalog || catalog;
        const curRev = baseCatalogRevision || computeCatalogRevision(curBase);
        return {
          catalog,
          accounts,
          baseCatalog: curBase,
          baseCatalogRevision: curRev,
          refreshed: false,
        };
      }

      const activeUser = userOverride ?? firebaseUser;
      if (isOnline && activeUser?.uid && activeUser.emailVerified) {
        const uid = activeUser.uid;
        try {
          await ensureWorkspaceDoc(uid, activeUser.email);
          const [freshCatalogRaw, freshAccounts] = await Promise.all([
            loadCatalogFromFirestore(uid),
            loadAccountsFromFirestore(uid),
          ]);
          const remoteNormalized = normalizeKnowledgeBase(freshCatalogRaw);
          const remoteEmpty =
            remoteNormalized.subjects.length === 0 &&
            remoteNormalized.lessons.length === 0 &&
            remoteNormalized.tasks.length === 0;

          const nextCatalog =
            remoteEmpty && catalog.subjects.length > 0 ? catalog : remoteNormalized;
          const nextBase = remoteEmpty ? createEmptyKnowledgeBase() : remoteNormalized;
          const nextBaseRev = remoteEmpty ? '' : computeCatalogRevision(remoteNormalized);
          const nextAccounts = freshAccounts.length > 0 ? freshAccounts : accounts;

          setCatalog(nextCatalog);
          setBaseCatalog(nextBase);
          setBaseCatalogRevision(nextBaseRev);
          setAccounts(nextAccounts);

          const updatedMe = currentAccount
            ? nextAccounts.find((a) => a.id === currentAccount.id) || currentAccount
            : null;
          let rebuiltKb = kb;
          if (updatedMe) {
            setCurrentAccount(updatedMe);
            rebuiltKb = rebuildStudentKbLocal(nextCatalog, updatedMe);
          }

          await persistSnapshotState({
            uid,
            email: activeUser.email,
            accounts: nextAccounts,
            catalog: nextCatalog,
            baseCatalog: nextBase,
            baseCatalogRevision: nextBaseRev,
            hasLocalCourseEdits: false,
            kb: rebuiltKb,
            accountForProgress: updatedMe,
          });

          return {
            catalog: nextCatalog,
            accounts: nextAccounts,
            baseCatalog: nextBase,
            baseCatalogRevision: nextBaseRev,
            refreshed: !remoteEmpty,
          };
        } catch (err) {
          if (!isOfflineNetworkError(err)) {
            console.warn('Pre-edit DB refresh failed, using local catalog:', err);
          }
        }
      }

      const fallbackBase = baseCatalog || catalog;
      const fallbackRev = baseCatalogRevision || computeCatalogRevision(fallbackBase);
      return {
        catalog,
        accounts,
        baseCatalog: fallbackBase,
        baseCatalogRevision: fallbackRev,
        refreshed: false,
      };
    },
    [
      accounts,
      baseCatalog,
      baseCatalogRevision,
      catalog,
      currentAccount,
      firebaseUser,
      hasLocalCourseEdits,
      isOnline,
      kb,
      persistSnapshotState,
      rebuildStudentKbLocal,
    ]
  );

  const materializeLesson = useCallback(
    async (lessonId: string) => {
      if (!isOnline) {
        setLessonMaterializeError(
          'Эта тема ещё не загружена локально. Для генерации теории нейросетью требуется подключение к интернету.'
        );
        return;
      }
      const authedUser =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!authedUser) {
        setLessonMaterializeError(
          'Для запроса к нейросети необходимо подключить Google-аккаунт.'
        );
        return;
      }

      setMaterializingLessonId(lessonId);
      setLessonMaterializeError(null);
      try {
        const prep = await prepareCourseEditingSession(authedUser);
        const workingCatalog = prep.catalog;
        const targetLesson =
          workingCatalog.lessons.find((l) => l.id === lessonId) ||
          kb.lessons.find((l) => l.id === lessonId);
        if (!targetLesson) return;

        if (prep.refreshed && isLessonGenerated(targetLesson)) {
          return;
        }

        const subj =
          workingCatalog.subjects.find((s) => s.id === targetLesson.subject) ||
          kb.subjects.find((s) => s.id === targetLesson.subject);

        const courseLessons = workingCatalog.lessons
          .filter((l) => l.subject === targetLesson.subject && l.id !== targetLesson.id)
          .slice(0, 30)
          .map((l) => ({
            id: l.id,
            title: l.title,
            shortTitle: l.shortTitle,
            topic: l.topic,
          }));

        const data = await apiJsonFetch<{
          generated: Pick<
            Lesson,
            'title' | 'shortTitle' | 'subject' | 'topic' | 'mode' | 'summary' | 'theorySections' | 'examples' | 'cheatSheet'
          >;
        }>('/api/ai/materialize-lesson', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: targetLesson.topic || targetLesson.title,
            subject: targetLesson.subject,
            subjectName: subj?.name,
            mode: subj?.mode || targetLesson.mode,
            summary: targetLesson.summary || '',
            courseLessons,
            provider: connection.provider,
            connection,
          }),
        });

        const updatedLesson: Lesson = {
          ...targetLesson,
          ...data.generated,
          subject: targetLesson.subject,
          mode: subj?.mode || targetLesson.mode,
          isGenerated: true,
        };
        const nextCatalog: KnowledgeBase = {
          ...workingCatalog,
          lessons: workingCatalog.lessons.some((l) => l.id === lessonId)
            ? workingCatalog.lessons.map((l) => (l.id === lessonId ? updatedLesson : l))
            : [updatedLesson, ...workingCatalog.lessons],
        };
        setCatalog(nextCatalog);
        setHasLocalCourseEdits(true);
        const nextKb = rebuildStudentKbLocal(nextCatalog);
        await persistSnapshotState({
          catalog: nextCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: nextKb,
        });
      } catch (err) {
        setLessonMaterializeError(
          err instanceof Error ? err.message : 'Не удалось сгенерировать материал темы'
        );
      } finally {
        setMaterializingLessonId((curr) => (curr === lessonId ? null : curr));
      }
    },
    [
      connection,
      ensureCloudAuth,
      firebaseUser,
      isOnline,
      kb.lessons,
      kb.subjects,
      persistSnapshotState,
      prepareCourseEditingSession,
      rebuildStudentKbLocal,
    ]
  );

  const materializeTask = useCallback(
    async (taskId: string) => {
      if (!isOnline) {
        setTaskMaterializeError(
          'Эта задача ещё не сохранена локально. Для генерации условия нейросетью нужен интернет.'
        );
        return;
      }
      const authedUser =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!authedUser) {
        setTaskMaterializeError(
          'Для запроса к нейросети необходимо подключить Google-аккаунт.'
        );
        return;
      }

      setMaterializingTaskId(taskId);
      setTaskMaterializeError(null);
      try {
        const prep = await prepareCourseEditingSession(authedUser);
        const workingCatalog = prep.catalog;
        const targetTask =
          workingCatalog.tasks.find((t) => t.id === taskId) ||
          kb.tasks.find((t) => t.id === taskId);
        if (!targetTask) return;

        if (prep.refreshed && isTaskGenerated(targetTask)) {
          return;
        }

        const subj =
          workingCatalog.subjects.find((s) => s.id === targetTask.subject) ||
          kb.subjects.find((s) => s.id === targetTask.subject);

        const data = await apiJsonFetch<{
          generated: Pick<
            PracticeTask,
            'subject' | 'topic' | 'title' | 'shortTitle' | 'mode' | 'taskType' | 'language' | 'prompt' | 'codeSnippet' | 'starterInput' | 'difficulty'
          >;
        }>('/api/ai/materialize-task', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: targetTask.topic || targetTask.title,
            subject: targetTask.subject,
            subjectName: subj?.name,
            mode: subj?.mode || targetTask.mode,
            taskType: targetTask.taskType,
            referenceHint: targetTask.referenceHint,
            provider: connection.provider,
            connection,
          }),
        });

        const updatedTask: PracticeTask = {
          ...targetTask,
          ...data.generated,
          subject: targetTask.subject,
          mode: subj?.mode || targetTask.mode,
          isGenerated: true,
        };
        const nextCatalog: KnowledgeBase = {
          ...workingCatalog,
          tasks: workingCatalog.tasks.some((t) => t.id === taskId)
            ? workingCatalog.tasks.map((t) => (t.id === taskId ? updatedTask : t))
            : [updatedTask, ...workingCatalog.tasks],
        };
        setCatalog(nextCatalog);
        setHasLocalCourseEdits(true);
        const nextKb = rebuildStudentKbLocal(nextCatalog);
        await persistSnapshotState({
          catalog: nextCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: nextKb,
        });
      } catch (err) {
        setTaskMaterializeError(
          err instanceof Error ? err.message : 'Не удалось сгенерировать задачу'
        );
      } finally {
        setMaterializingTaskId((curr) => (curr === taskId ? null : curr));
      }
    },
    [
      connection,
      ensureCloudAuth,
      firebaseUser,
      isOnline,
      kb.subjects,
      kb.tasks,
      persistSnapshotState,
      prepareCourseEditingSession,
      rebuildStudentKbLocal,
    ]
  );

  const openLesson = useCallback(
    (lesson: Lesson) => {
      setActiveLessonId(lesson.id);
      setSelectedSubjectId(lesson.subject);
      setLessonMaterializeError(null);
      setAskTheoryError(null);
      switchView('lesson');
      if (!isLessonGenerated(lesson)) {
        void materializeLesson(lesson.id);
      }
    },
    [materializeLesson, switchView]
  );

  const openTask = useCallback(
    (task: PracticeTask) => {
      setActiveTaskId(task.id);
      setTaskMaterializeError(null);
      switchView('task');
      if (!isTaskGenerated(task)) {
        void materializeTask(task.id);
      }
    },
    [materializeTask, switchView]
  );

  const handleRegisterAccount = useCallback(
    async (payload: {
      name: string;
      password: string;
      confirmPassword: string;
      role?: AccountRole;
      assignedSubjectIds?: string[];
    }) => {
      const targetUser = await ensureCloudAuth();
      if (!targetUser?.uid) {
        throw new Error('Для создания облачной учётной записи подключите Google-аккаунт.');
      }
      if (payload.password !== payload.confirmPassword) {
        throw new Error('Пароли не совпадают.');
      }
      const { account, accounts: nextAccounts } = await registerAccountInFirestore(
        targetUser.uid,
        targetUser.email,
        {
          name: payload.name,
          password: payload.password,
          role: payload.role,
          assignedSubjectIds: payload.assignedSubjectIds,
        }
      );
      setIsOfflineMode(false);
      setAuthInitialized(true);
      setCurrentAccount(account);
      setAccounts(nextAccounts);
      await loadAccountWorkspace(targetUser.uid, account, nextAccounts);
    },
    [ensureCloudAuth, loadAccountWorkspace]
  );

  const handleLoginAccount = useCallback(
    async (payload: { accountId: string; password: string }) => {
      const targetUser = await ensureCloudAuth();
      if (!targetUser?.uid) {
        throw new Error('Для входа в облачную учётную запись подключите Google-аккаунт.');
      }
      const { account, accounts: nextAccounts } = await loginAccountInFirestore(
        targetUser.uid,
        payload.accountId,
        payload.password
      );
      setIsOfflineMode(false);
      setAuthInitialized(true);
      setCurrentAccount(account);
      setAccounts(nextAccounts);
      await loadAccountWorkspace(targetUser.uid, account, nextAccounts);
    },
    [ensureCloudAuth, loadAccountWorkspace]
  );

  const handleLogoutAccount = useCallback(async () => {
    const uid = firebaseUser?.uid;
    if (uid && !isOfflineMode && isOnline) {
      try {
        await setWorkspaceActiveAccount(uid, '');
      } catch {
        // ignore network error on logout
      }
    }
    const emptyKb = createEmptyKnowledgeBase();
    setCurrentAccount(null);
    setKb(emptyKb);
    setCourseworks([]);
    setActiveLessonId(undefined);
    setLessonHistoryIds([]);
    setAskTheoryError(null);
    setActiveTaskId(undefined);
    setEntries([{ id: createEntryId(), kind: 'banner' }]);
    const def = createDefaultTheme('');
    setUserTheme(def);
    applyThemeToDocument(def);
    await persistSnapshotState({
      activeAccountId: '',
      accountForProgress: null,
      kb: emptyKb,
      courseworks: [],
      theme: def,
    });
    switchView('accounts');
  }, [firebaseUser?.uid, isOfflineMode, isOnline, persistSnapshotState, switchView]);

  const handleProposeSubjects = useCallback(
    async (opts: {
      requestText?: string;
      isStandard?: boolean;
      refinePrompt?: string;
      previousItems?: SubjectDraft[];
      courseMode?: LearnerMode;
    }) => {
      if (!currentAccount) return [];
      const user =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!user) {
        throw new Error('Для генерации курсов нейросетью подключите Google-аккаунт.');
      }
      const mode: LearnerMode = opts.courseMode === 'kid' ? 'kid' : 'pro';
      const existingSubjectNames = catalog.subjects
        .filter((s) => s.mode === mode)
        .map((s) => s.name);
      const res = await apiJsonFetch<{ items: SubjectDraft[] }>('/api/admin/ai/propose-subjects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...opts,
          existingSubjectNames,
          provider: connection.provider,
          connection,
        }),
      });
      return res.items;
    },
    [catalog.subjects, connection, currentAccount, ensureCloudAuth, firebaseUser]
  );

  const handleApproveSubjects = useCallback(
    async (items: SubjectDraft[]) => {
      if (!currentAccount) return;
      const prep = await prepareCourseEditingSession();
      const newSubjects = buildSubjectDefinitionsFromDrafts(items, prep.catalog.subjects.length);
      if (newSubjects.length === 0) return;

      const assignTargets = new Set([
        currentAccount.id,
        ...prep.accounts.filter((a) => a.role === 'admin').map((a) => a.id),
      ]);
      const addedIds = newSubjects.map((s) => s.id);
      const nextCatalog = normalizeKnowledgeBase({
        ...prep.catalog,
        subjects: [...prep.catalog.subjects, ...newSubjects],
      });
      const nextAccounts = prep.accounts.map((acc) => {
        if (!assignTargets.has(acc.id)) return acc;
        const prevIds = Array.isArray(acc.assignedSubjectIds) ? acc.assignedSubjectIds : [];
        return {
          ...acc,
          assignedSubjectIds: Array.from(new Set([...prevIds, ...addedIds])),
        };
      });
      const updatedMe = nextAccounts.find((a) => a.id === currentAccount.id) || currentAccount;

      setCatalog(nextCatalog);
      setAccounts(nextAccounts);
      setCurrentAccount(updatedMe);
      setHasLocalCourseEdits(true);
      const rebuiltKb = rebuildStudentKbLocal(nextCatalog, updatedMe);
      await persistSnapshotState({
        accounts: nextAccounts,
        accountForProgress: updatedMe,
        catalog: nextCatalog,
        baseCatalog: prep.baseCatalog,
        baseCatalogRevision: prep.baseCatalogRevision,
        hasLocalCourseEdits: true,
        kb: rebuiltKb,
      });
      setSyncMessage(
        'Курсы добавлены локально. Когда закончите правки, нажмите «Отправить в удалённую БД».'
      );
    },
    [currentAccount, persistSnapshotState, prepareCourseEditingSession, rebuildStudentKbLocal]
  );

  const handleProposeTopics = useCallback(
    async (opts: {
      subjectId: SubjectId;
      requestText?: string;
      isStandard?: boolean;
      refinePrompt?: string;
      previousItems?: TopicDraft[];
    }) => {
      if (!currentAccount) return [];
      const user =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!user) {
        throw new Error('Для генерации тем нейросетью подключите Google-аккаунт.');
      }
      const subj =
        catalog.subjects.find((s) => s.id === opts.subjectId) ||
        kb.subjects.find((s) => s.id === opts.subjectId);
      const existingTopics = catalog.lessons
        .filter((l) => l.subject === opts.subjectId)
        .map((l) => l.title);
      const res = await apiJsonFetch<{ items: TopicDraft[] }>('/api/admin/ai/propose-topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...opts,
          subjectName: subj?.name || opts.subjectId,
          mode: subj?.mode || 'pro',
          existingTopics,
          provider: connection.provider,
          connection,
        }),
      });
      return res.items;
    },
    [catalog.lessons, catalog.subjects, connection, currentAccount, ensureCloudAuth, firebaseUser, kb.subjects]
  );

  const handleApproveTopics = useCallback(
    async (subjectId: SubjectId, items: TopicDraft[]) => {
      if (!currentAccount) return;
      const prep = await prepareCourseEditingSession();
      const subj =
        prep.catalog.subjects.find((s) => s.id === subjectId) ||
        kb.subjects.find((s) => s.id === subjectId);
      if (!subj) return;
      const newLessons = buildLessonsFromTopicDrafts(subj, items);
      if (newLessons.length === 0) return;

      const nextCatalog = normalizeKnowledgeBase({
        ...prep.catalog,
        lessons: [...prep.catalog.lessons, ...newLessons],
      });
      setCatalog(nextCatalog);
      setHasLocalCourseEdits(true);
      const rebuiltKb = rebuildStudentKbLocal(nextCatalog);
      await persistSnapshotState({
        catalog: nextCatalog,
        baseCatalog: prep.baseCatalog,
        baseCatalogRevision: prep.baseCatalogRevision,
        hasLocalCourseEdits: true,
        kb: rebuiltKb,
      });
      setSyncMessage(
        'Темы добавлены локально. Когда закончите правки, нажмите «Отправить в удалённую БД».'
      );
    },
    [currentAccount, kb.subjects, persistSnapshotState, prepareCourseEditingSession, rebuildStudentKbLocal]
  );

  const handleProposeTasks = useCallback(
    async (
      lessonId: string,
      opts: {
        requestText?: string;
        isStandard?: boolean;
        refinePrompt?: string;
        previousItems?: TaskDraft[];
      }
    ) => {
      if (!currentAccount) return [];
      const user =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!user) {
        throw new Error('Для генерации задач нейросетью подключите Google-аккаунт.');
      }
      const lesson =
        catalog.lessons.find((l) => l.id === lessonId) ||
        kb.lessons.find((l) => l.id === lessonId);
      const subj = lesson
        ? catalog.subjects.find((s) => s.id === lesson.subject) ||
          kb.subjects.find((s) => s.id === lesson.subject)
        : undefined;
      const existingTaskTitles = catalog.tasks
        .filter((t) => t.lessonId === lessonId)
        .map((t) => t.title);
      const res = await apiJsonFetch<{ items: TaskDraft[] }>('/api/admin/ai/propose-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lessonId,
          topicTitle: lesson?.title || lesson?.topic || '',
          subjectName: subj?.name || lesson?.subject || '',
          mode: subj?.mode || lesson?.mode || 'pro',
          existingTaskTitles,
          ...opts,
          provider: connection.provider,
          connection,
        }),
      });
      return res.items;
    },
    [
      catalog.lessons,
      catalog.subjects,
      catalog.tasks,
      connection,
      currentAccount,
      ensureCloudAuth,
      firebaseUser,
      kb.lessons,
      kb.subjects,
    ]
  );

  const handleApproveTasks = useCallback(
    async (lessonId: string, items: TaskDraft[]) => {
      if (!currentAccount) return;
      const prep = await prepareCourseEditingSession();
      const lesson =
        prep.catalog.lessons.find((l) => l.id === lessonId) ||
        kb.lessons.find((l) => l.id === lessonId);
      if (!lesson) return;
      const subj =
        prep.catalog.subjects.find((s) => s.id === lesson.subject) ||
        kb.subjects.find((s) => s.id === lesson.subject);
      const mode: LearnerMode = subj?.mode || lesson.mode;
      const newTasks = buildTasksFromTaskDrafts(lesson, mode, items);
      if (newTasks.length === 0) return;

      const nextCatalog = normalizeKnowledgeBase({
        ...prep.catalog,
        tasks: [...prep.catalog.tasks, ...newTasks],
      });
      setCatalog(nextCatalog);
      setHasLocalCourseEdits(true);
      const rebuiltKb = rebuildStudentKbLocal(nextCatalog);
      await persistSnapshotState({
        catalog: nextCatalog,
        baseCatalog: prep.baseCatalog,
        baseCatalogRevision: prep.baseCatalogRevision,
        hasLocalCourseEdits: true,
        kb: rebuiltKb,
      });
      setSyncMessage(
        'Задачи добавлены локально. Когда закончите правки, нажмите «Отправить в удалённую БД».'
      );
    },
    [currentAccount, kb.lessons, kb.subjects, persistSnapshotState, prepareCourseEditingSession, rebuildStudentKbLocal]
  );

  // Adapter so AdminCourseStudio works locally-first with pre-edit remote refresh and explicit push
  const studioApiFetch = useCallback(
    async <T,>(url: string, options?: RequestInit): Promise<T> => {
      const method = (options?.method || 'GET').toUpperCase();
      const body =
        typeof options?.body === 'string' && options.body
          ? (JSON.parse(options.body) as Record<string, unknown>)
          : {};

      const buildLocalStudentKb = (
        student: AccountProfile,
        targetCatalog: KnowledgeBase,
        targetAccounts: AccountProfile[]
      ) => {
        const snap = cachedSnapshot || createStarterOfflineSnapshot(firebaseUser?.uid, firebaseUser?.email);
        return normalizeKnowledgeBase(
          buildStudentKbFromSnapshot(
            {
              ...snap,
              catalog: targetCatalog,
              accounts: targetAccounts,
            },
            student
          )
        );
      };

      if (url === '/api/admin/courses' && method === 'GET') {
        const prep = await prepareCourseEditingSession();
        return { catalog: prep.catalog } as T;
      }

      const studentKbMatch = url.match(/^\/api\/admin\/students\/([^/]+)\/kb$/);
      if (studentKbMatch && method === 'GET') {
        const studentId = decodeURIComponent(studentKbMatch[1]);
        const prep = await prepareCourseEditingSession();
        const student = prep.accounts.find((a) => a.id === studentId);
        if (!student) throw new Error('Ученик не найден.');
        let studentKb: KnowledgeBase;
        if (!hasLocalCourseEdits && isOnline && firebaseUser?.uid && firebaseUser.emailVerified) {
          const res = await loadStudentKnowledgeBase(firebaseUser.uid, student);
          studentKb = normalizeKnowledgeBase(res.kb);
        } else {
          studentKb = buildLocalStudentKb(student, prep.catalog, prep.accounts);
        }
        return {
          student,
          assignedSubjectIds: student.assignedSubjectIds || [],
          catalog: prep.catalog,
          kb: studentKb,
        } as T;
      }

      const assignMatch = url.match(/^\/api\/admin\/students\/([^/]+)\/assignments$/);
      if (assignMatch && method === 'PUT') {
        const studentId = decodeURIComponent(assignMatch[1]);
        const prep = await prepareCourseEditingSession();
        const nextIds = Array.isArray(body.assignedSubjectIds)
          ? Array.from(new Set(body.assignedSubjectIds.map((x) => String(x))))
          : [];
        const updatedAccounts = prep.accounts.map((acc) =>
          acc.id === studentId ? { ...acc, assignedSubjectIds: nextIds } : acc
        );
        const updatedStudent = updatedAccounts.find((a) => a.id === studentId);
        if (!updatedStudent) throw new Error('Ученик не найден.');
        const studentKb = buildLocalStudentKb(updatedStudent, prep.catalog, updatedAccounts);

        setAccounts(updatedAccounts);
        setHasLocalCourseEdits(true);
        const nextMe =
          currentAccount && updatedStudent.id === currentAccount.id ? updatedStudent : currentAccount;
        if (currentAccount && updatedStudent.id === currentAccount.id) {
          setCurrentAccount(updatedStudent);
          setKb(studentKb);
        }
        await persistSnapshotState({
          accounts: updatedAccounts,
          accountForProgress: nextMe,
          catalog: prep.catalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: currentAccount?.id === updatedStudent.id ? studentKb : kb,
        });
        return {
          student: updatedStudent,
          assignedSubjectIds: updatedStudent.assignedSubjectIds || [],
          kb: studentKb,
          accounts: updatedAccounts,
        } as T;
      }

      if (url === '/api/admin/courses/subjects' && method === 'POST') {
        const prep = await prepareCourseEditingSession();
        const drafts = Array.isArray(body.items) ? (body.items as SubjectDraft[]) : [];
        const newSubjects = buildSubjectDefinitionsFromDrafts(drafts, prep.catalog.subjects.length);
        const targetId =
          typeof body.assignToStudentId === 'string' && body.assignToStudentId
            ? body.assignToStudentId
            : undefined;
        const assignIds = new Set([
          ...(targetId ? [targetId] : []),
          ...(currentAccount ? [currentAccount.id] : []),
          ...prep.accounts.filter((a) => a.role === 'admin').map((a) => a.id),
        ]);
        const addedIds = newSubjects.map((s) => s.id);
        const normCatalog = normalizeKnowledgeBase({
          ...prep.catalog,
          subjects: [...prep.catalog.subjects, ...newSubjects],
        });
        const nextAccounts = prep.accounts.map((acc) => {
          if (!assignIds.has(acc.id)) return acc;
          const prevIds = Array.isArray(acc.assignedSubjectIds) ? acc.assignedSubjectIds : [];
          return {
            ...acc,
            assignedSubjectIds: Array.from(new Set([...prevIds, ...addedIds])),
          };
        });
        const nextMe = currentAccount
          ? nextAccounts.find((a) => a.id === currentAccount.id) || currentAccount
          : null;
        setCatalog(normCatalog);
        setAccounts(nextAccounts);
        if (nextMe) setCurrentAccount(nextMe);
        setHasLocalCourseEdits(true);
        const rebuiltKb = nextMe ? rebuildStudentKbLocal(normCatalog, nextMe) : kb;
        await persistSnapshotState({
          accounts: nextAccounts,
          accountForProgress: nextMe,
          catalog: normCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: rebuiltKb,
        });
        const targetAcc = targetId ? nextAccounts.find((a) => a.id === targetId) : undefined;
        return {
          catalog: normCatalog,
          accounts: nextAccounts,
          assignedSubjectIds: targetAcc?.assignedSubjectIds,
        } as T;
      }

      if (url === '/api/admin/courses/topics' && method === 'POST') {
        const prep = await prepareCourseEditingSession();
        const subjectId = String(body.subjectId || '');
        const drafts = Array.isArray(body.items) ? (body.items as TopicDraft[]) : [];
        const subj = prep.catalog.subjects.find((s) => s.id === subjectId);
        if (!subj) throw new Error('Курс не найден в каталоге.');
        const newLessons = buildLessonsFromTopicDrafts(subj, drafts);
        const updatedCatalog = normalizeKnowledgeBase({
          ...prep.catalog,
          lessons: [...prep.catalog.lessons, ...newLessons],
        });
        setCatalog(updatedCatalog);
        setHasLocalCourseEdits(true);
        const rebuiltKb = rebuildStudentKbLocal(updatedCatalog);
        await persistSnapshotState({
          catalog: updatedCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: rebuiltKb,
        });
        return { catalog: updatedCatalog } as T;
      }

      if (url === '/api/admin/courses/tasks' && method === 'POST') {
        const prep = await prepareCourseEditingSession();
        const lessonId = String(body.lessonId || '');
        const drafts = Array.isArray(body.items) ? (body.items as TaskDraft[]) : [];
        const lesson = prep.catalog.lessons.find((l) => l.id === lessonId);
        if (!lesson) throw new Error('Тема не найдена в каталоге.');
        const subj = prep.catalog.subjects.find((s) => s.id === lesson.subject);
        const newTasks = buildTasksFromTaskDrafts(lesson, subj?.mode || lesson.mode, drafts);
        const updatedCatalog = normalizeKnowledgeBase({
          ...prep.catalog,
          tasks: [...prep.catalog.tasks, ...newTasks],
        });
        setCatalog(updatedCatalog);
        setHasLocalCourseEdits(true);
        const rebuiltKb = rebuildStudentKbLocal(updatedCatalog);
        await persistSnapshotState({
          catalog: updatedCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: rebuiltKb,
        });
        return { catalog: updatedCatalog } as T;
      }

      if (url.startsWith('/api/admin/ai/') && method === 'POST') {
        if (!isOnline) {
          throw new Error('Для генерации нейросетью требуется подключение к интернету.');
        }
        const authedUser =
          firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
        if (!authedUser) {
          throw new Error('Для запроса к нейросети подключите Google-аккаунт.');
        }
      }

      if (url === '/api/admin/ai/propose-subjects' && method === 'POST') {
        const mode: LearnerMode = body.courseMode === 'kid' ? 'kid' : 'pro';
        return apiJsonFetch<T>(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...body,
            existingSubjectNames: catalog.subjects
              .filter((s) => s.mode === mode)
              .map((s) => s.name),
          }),
        });
      }

      if (url === '/api/admin/ai/propose-topics' && method === 'POST') {
        const subjectId = String(body.subjectId || '');
        const subj = catalog.subjects.find((s) => s.id === subjectId);
        return apiJsonFetch<T>(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...body,
            subjectName: subj?.name || subjectId,
            mode: subj?.mode || 'pro',
            existingTopics: catalog.lessons
              .filter((l) => l.subject === subjectId)
              .map((l) => l.title),
          }),
        });
      }

      if (url === '/api/admin/ai/propose-tasks' && method === 'POST') {
        const lessonId = String(body.lessonId || '');
        const lesson = catalog.lessons.find((l) => l.id === lessonId);
        const subj = lesson ? catalog.subjects.find((s) => s.id === lesson.subject) : undefined;
        return apiJsonFetch<T>(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...body,
            topicTitle: lesson?.title || lesson?.topic || '',
            subjectName: subj?.name || lesson?.subject || '',
            mode: subj?.mode || lesson?.mode || 'pro',
            existingTaskTitles: catalog.tasks
              .filter((t) => t.lessonId === lessonId)
              .map((t) => t.title),
          }),
        });
      }

      return apiJsonFetch<T>(url, options);
    },
    [
      cachedSnapshot,
      catalog.lessons,
      catalog.subjects,
      catalog.tasks,
      currentAccount,
      ensureCloudAuth,
      firebaseUser,
      hasLocalCourseEdits,
      isOnline,
      kb,
      persistSnapshotState,
      prepareCourseEditingSession,
      rebuildStudentKbLocal,
    ]
  );

  const handleSaveConnection = useCallback(
    async (next: ConnectionUpdatePayload) => {
      const normalized = normalizeConnectionSettings(next);
      setConnection(normalized);
      persistConnectionLocal(normalized);

      if (firebaseUser?.uid && !isOfflineMode && isOnline) {
        try {
          await saveConnectionInFirestore(firebaseUser.uid, normalized);
          await persistSnapshotState({ connection: normalized });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await enqueueOfflineOp({ kind: 'save_connection', connection: normalized }, { connection: normalized });
          } else {
            throw err;
          }
        }
      } else {
        await enqueueOfflineOp({ kind: 'save_connection', connection: normalized }, { connection: normalized });
      }

      if (isOnline) {
        const data = await apiJsonFetch<{ connection: ConnectionSettings; providers: ProviderInfo[] }>(
          '/api/connection',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...normalized,
              ...(next.groqApiKey ? { groqApiKey: next.groqApiKey } : {}),
              ...(next.clearGroqApiKey ? { clearGroqApiKey: true } : {}),
            }),
          }
        );
        if (Array.isArray(data.providers)) {
          setProviders(data.providers);
        }
      }

      appendEntry({
        id: createEntryId(),
        kind: 'info',
        tone: 'cyan',
        text: `[+] Подключение настроено: ${
          normalized.provider === 'gemini'
            ? 'Встроенный серверный движок (Gemini)'
            : normalized.provider === 'groq'
              ? `Groq Cloud (${normalized.groqModel})`
              : `Свой сервер (${normalized.customBaseUrl} | ${normalized.customModel})`
        }`,
      });
    },
    [
      appendEntry,
      enqueueOfflineOp,
      firebaseUser?.uid,
      isOfflineMode,
      isOnline,
      persistConnectionLocal,
      persistSnapshotState,
    ]
  );

  const handleTestConnection = useCallback(async (next: ConnectionUpdatePayload) => {
    try {
      const data = await apiJsonFetch<{ ok: boolean; message: string; latencyMs?: number }>(
        '/api/providers/test',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ connection: next, provider: next.provider }),
        }
      );
      return data;
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Ошибка проверки соединения',
      };
    }
  }, []);

  const handleLearnTopic = useCallback(
    async (
      topic: string,
      forceNew = false,
      opts?: { subjectOverride?: SubjectId; pushFromLessonId?: string }
    ) => {
      const clean = topic.trim();
      const uid = firebaseUser?.uid;
      if (!clean) return;

      const targetSubjectId = opts?.subjectOverride || effectiveSubjectId;

      if (!forceNew) {
        const lower = clean.toLowerCase();
        const found = kb.lessons.find(
          (l) =>
            (!targetSubjectId || l.subject === targetSubjectId) &&
            (l.topic.toLowerCase().includes(lower) ||
              l.title.toLowerCase().includes(lower) ||
              lower.includes(l.topic.toLowerCase()))
        );
        if (found) {
          if (opts?.pushFromLessonId && found.id !== opts.pushFromLessonId) {
            setLessonHistoryIds((prev) => [...prev, opts.pushFromLessonId!]);
          }
          openLesson(found);
          return;
        }
      }

      if (!isOnline) {
        const offlineMsg =
          'В офлайн-режиме можно открывать сохранённые темы; для генерации новой темы нужен интернет.';
        if (opts?.pushFromLessonId) {
          setAskTheoryError(offlineMsg);
        } else {
          appendEntry({
            id: createEntryId(),
            kind: 'info',
            tone: 'amber',
            text: `[!] ${offlineMsg}`,
          });
          switchView('console');
        }
        return;
      }

      const authedUser =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!authedUser) {
        const authMsg = 'Для генерации новой темы нейросетью подключите Google-аккаунт.';
        if (opts?.pushFromLessonId) {
          setAskTheoryError(authMsg);
        } else {
          appendEntry({
            id: createEntryId(),
            kind: 'info',
            tone: 'amber',
            text: `[!] ${authMsg}`,
          });
          switchView('console');
        }
        return;
      }

      setIsBusy(true);
      try {
        const prep = await prepareCourseEditingSession(authedUser);
        const workingCatalog = prep.catalog;
        const subj =
          workingCatalog.subjects.find((s) => s.id === targetSubjectId) ||
          kb.subjects.find((s) => s.id === targetSubjectId);
        const courseLessons = workingCatalog.lessons
          .filter((l) => !targetSubjectId || l.subject === targetSubjectId)
          .slice(0, 30)
          .map((l) => ({
            id: l.id,
            title: l.title,
            shortTitle: l.shortTitle,
            topic: l.topic,
          }));

        const data = await apiJsonFetch<{
          fromDatabase: boolean;
          lesson: Lesson;
        }>('/api/ai/lesson', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: clean,
            subject: targetSubjectId || undefined,
            subjectName: subj?.name,
            mode: subj?.mode || 'pro',
            courseLessons,
            provider: connection.provider,
            connection,
            forceNew,
          }),
        });
        const safeId = sanitizeId(data.lesson.id, makeSafeId('lesson'));
        const newLesson: Lesson = {
          ...data.lesson,
          id: safeId,
          slug: sanitizeId(data.lesson.slug || safeId, safeId),
          subject: targetSubjectId || data.lesson.subject || workingCatalog.subjects[0]?.id || 'python',
          mode: subj?.mode || data.lesson.mode || 'pro',
        };
        const nextCatalog: KnowledgeBase = {
          ...workingCatalog,
          lessons: [newLesson, ...workingCatalog.lessons.filter((l) => l.id !== newLesson.id)],
        };
        setCatalog(nextCatalog);
        setHasLocalCourseEdits(true);
        const nextKb = rebuildStudentKbLocal(nextCatalog);
        await persistSnapshotState({
          catalog: nextCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: nextKb,
        });

        if (opts?.pushFromLessonId) {
          setLessonHistoryIds((prev) => [...prev, opts.pushFromLessonId!]);
        }
        setActiveLessonId(newLesson.id);
        setLessonMaterializeError(null);
        setAskTheoryError(null);
        switchView('lesson');
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Сбой запроса к нейросети';
        if (opts?.pushFromLessonId) {
          setAskTheoryError(message);
        } else {
          appendEntry({
            id: createEntryId(),
            kind: 'info',
            tone: 'red',
            text: `[!] Ошибка: ${message}`,
          });
          switchView('console');
        }
      } finally {
        setIsBusy(false);
      }
    },
    [
      appendEntry,
      connection,
      effectiveSubjectId,
      ensureCloudAuth,
      firebaseUser,
      isOnline,
      kb.lessons,
      kb.subjects,
      openLesson,
      persistSnapshotState,
      prepareCourseEditingSession,
      rebuildStudentKbLocal,
      switchView,
    ]
  );

  const handleAskTheoryQuestion = useCallback(
    async (question: string) => {
      const clean = question.trim();
      if (!activeLesson || !clean) return;
      if (!isOnline) {
        setAskTheoryError('Вопросы по теории к нейросети доступны при подключении к интернету.');
        return;
      }
      const authedUser =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!authedUser) {
        setAskTheoryError('Для запроса к нейросети подключите Google-аккаунт.');
        return;
      }

      setAskingTheoryQuestion(true);
      setAskTheoryError(null);
      try {
        const prep = await prepareCourseEditingSession(authedUser);
        const workingCatalog = prep.catalog;
        const parentLesson =
          workingCatalog.lessons.find((l) => l.id === activeLesson.id) || activeLesson;
        const subj =
          workingCatalog.subjects.find((s) => s.id === parentLesson.subject) ||
          kb.subjects.find((s) => s.id === parentLesson.subject);
        const courseLessons = workingCatalog.lessons
          .filter((l) => l.subject === parentLesson.subject)
          .slice(0, 30)
          .map((l) => ({
            id: l.id,
            title: l.title,
            shortTitle: l.shortTitle,
            topic: l.topic,
          }));

        const data = await apiJsonFetch<{ lesson: Lesson }>('/api/ai/ask-theory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: clean,
            currentLessonTitle: parentLesson.title,
            currentLessonTopic: parentLesson.topic,
            currentLessonSummary: parentLesson.summary,
            subject: parentLesson.subject,
            subjectName: subj?.name,
            mode: subj?.mode || parentLesson.mode,
            courseLessons,
            provider: connection.provider,
            connection,
          }),
        });

        const safeId = sanitizeId(data.lesson.id, makeSafeId('lesson'));
        let newLesson: Lesson = {
          ...data.lesson,
          id: safeId,
          slug: sanitizeId(data.lesson.slug || safeId, safeId),
          subject: parentLesson.subject,
          mode: subj?.mode || parentLesson.mode,
          isGenerated: true,
          completedCount: 0,
        };
        newLesson = ensureParentLinkInLesson(newLesson, parentLesson);
        const updatedParentLesson = appendQuestionBacklinkToLesson(parentLesson, newLesson, clean);

        const nextCatalog: KnowledgeBase = {
          ...workingCatalog,
          lessons: [
            newLesson,
            ...workingCatalog.lessons
              .filter((l) => l.id !== newLesson.id)
              .map((l) => (l.id === updatedParentLesson.id ? updatedParentLesson : l)),
          ],
        };
        setCatalog(nextCatalog);
        setHasLocalCourseEdits(true);
        const nextKb = rebuildStudentKbLocal(nextCatalog);
        await persistSnapshotState({
          catalog: nextCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: nextKb,
        });

        setLessonHistoryIds((prev) => [...prev, parentLesson.id]);
        setActiveLessonId(newLesson.id);
        setLessonMaterializeError(null);
        switchView('lesson');
      } catch (err) {
        setAskTheoryError(
          err instanceof Error ? err.message : 'Не удалось создать тему по вопросу'
        );
      } finally {
        setAskingTheoryQuestion(false);
      }
    },
    [
      activeLesson,
      connection,
      ensureCloudAuth,
      firebaseUser,
      isOnline,
      kb.subjects,
      persistSnapshotState,
      prepareCourseEditingSession,
      rebuildStudentKbLocal,
      switchView,
    ]
  );

  const handleFollowTheoryLink = useCallback(
    (link: ParsedTheoryLink) => {
      if (!activeLesson) return;
      const pool = kb.lessons.length > 0 ? kb.lessons : catalog.lessons;

      if (link.kind === 'topic') {
        const normLabel = link.label.trim().toLowerCase();
        const byId = pool.find((l) => l.id === link.target);
        const byTitle = pool.find(
          (l) =>
            l.id !== activeLesson.id &&
            l.subject === activeLesson.subject &&
            (l.title.trim().toLowerCase() === normLabel ||
              (l.shortTitle || '').trim().toLowerCase() === normLabel ||
              l.topic.trim().toLowerCase() === normLabel)
        );
        const target = byId || byTitle;
        if (target && target.id !== activeLesson.id) {
          setLessonHistoryIds((prev) => [...prev, activeLesson.id]);
          openLesson(target);
          return;
        }
      }

      const normQuery = link.target.trim().toLowerCase();
      const normLabel = link.label.trim().toLowerCase();
      const existingSameCourse = pool.find(
        (l) =>
          l.id !== activeLesson.id &&
          l.subject === activeLesson.subject &&
          (l.title.toLowerCase() === normQuery ||
            (l.shortTitle || '').toLowerCase() === normQuery ||
            l.topic.toLowerCase() === normQuery ||
            l.title.toLowerCase() === normLabel ||
            (l.shortTitle || '').toLowerCase() === normLabel ||
            l.topic.toLowerCase().includes(normQuery))
      );
      if (existingSameCourse) {
        setLessonHistoryIds((prev) => [...prev, activeLesson.id]);
        openLesson(existingSameCourse);
        return;
      }

      void handleLearnTopic(link.target || link.label, false, {
        subjectOverride: activeLesson.subject,
        pushFromLessonId: activeLesson.id,
      });
    },
    [activeLesson, catalog.lessons, handleLearnTopic, kb.lessons, openLesson]
  );

  const handleRequestTask = useCallback(
    async (
      topic: string,
      taskType: TaskType = 'fill_code',
      options?: { lessonId?: string; customPrompt?: string; forceNew?: boolean }
    ) => {
      const clean = topic.trim();
      if (!clean) return;

      if (!options?.forceNew && !options?.customPrompt) {
        const lower = clean.toLowerCase();
        const found = kb.tasks.find(
          (t) =>
            (!effectiveSubjectId || t.subject === effectiveSubjectId) &&
            t.taskType === taskType &&
            (t.topic.toLowerCase().includes(lower) ||
              t.title.toLowerCase().includes(lower) ||
              (options?.lessonId && t.lessonId === options.lessonId))
        );
        if (found) {
          openTask(found);
          return;
        }
      }

      if (!isOnline) {
        appendEntry({
          id: createEntryId(),
          kind: 'info',
          tone: 'amber',
          text: '[!] В офлайн-режиме доступны сохранённые задачи; для генерации новой задачи нужен интернет.',
        });
        switchView('console');
        return;
      }

      const authedUser =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!authedUser) {
        appendEntry({
          id: createEntryId(),
          kind: 'info',
          tone: 'amber',
          text: '[!] Для генерации новой задачи нейросетью подключите Google-аккаунт.',
        });
        switchView('console');
        return;
      }

      setIsBusy(true);
      try {
        const prep = await prepareCourseEditingSession(authedUser);
        const workingCatalog = prep.catalog;
        const subj =
          workingCatalog.subjects.find((s) => s.id === effectiveSubjectId) ||
          kb.subjects.find((s) => s.id === effectiveSubjectId);

        const data = await apiJsonFetch<{ fromDatabase: boolean; task: PracticeTask }>(
          '/api/ai/task',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              topic: clean,
              subject: effectiveSubjectId || undefined,
              subjectName: subj?.name,
              mode: subj?.mode || 'pro',
              taskType,
              lessonId: options?.lessonId,
              customPrompt: options?.customPrompt,
              forceNew: options?.forceNew ?? false,
              provider: connection.provider,
              connection,
            }),
          }
        );
        const newTask: PracticeTask = {
          ...data.task,
          subject: effectiveSubjectId || data.task.subject || workingCatalog.subjects[0]?.id || 'python',
          mode: subj?.mode || data.task.mode || 'pro',
        };
        const nextCatalog: KnowledgeBase = {
          ...workingCatalog,
          tasks: [newTask, ...workingCatalog.tasks.filter((t) => t.id !== newTask.id)],
        };
        setCatalog(nextCatalog);
        setHasLocalCourseEdits(true);
        const nextKb = rebuildStudentKbLocal(nextCatalog);
        await persistSnapshotState({
          catalog: nextCatalog,
          baseCatalog: prep.baseCatalog,
          baseCatalogRevision: prep.baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: nextKb,
        });

        setActiveTaskId(newTask.id);
        switchView('task');
      } catch (err) {
        appendEntry({
          id: createEntryId(),
          kind: 'info',
          tone: 'red',
          text: `[!] Ошибка: ${err instanceof Error ? err.message : 'Сбой создания задачи'}`,
        });
        switchView('console');
      } finally {
        setIsBusy(false);
      }
    },
    [
      appendEntry,
      connection,
      effectiveSubjectId,
      ensureCloudAuth,
      firebaseUser,
      isOnline,
      kb.subjects,
      kb.tasks,
      openTask,
      persistSnapshotState,
      prepareCourseEditingSession,
      rebuildStudentKbLocal,
      switchView,
    ]
  );

  const handleSubmitSolution = useCallback(
    async (task: PracticeTask, answer: string) => {
      if (!currentAccount) return;
      if (!isOnline) {
        appendEntry({
          id: createEntryId(),
          kind: 'info',
          tone: 'amber',
          text: '[!] Проверка решения нейросетью требует подключения к интернету.',
        });
        return;
      }
      const authedUser =
        firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
      if (!authedUser) {
        appendEntry({
          id: createEntryId(),
          kind: 'info',
          tone: 'amber',
          text: '[!] Для проверки решения нейросетью подключите Google-аккаунт.',
        });
        return;
      }

      const subj =
        kb.subjects.find((s) => s.id === task.subject) ||
        catalog.subjects.find((s) => s.id === task.subject);
      setIsBusy(true);
      try {
        const data = await apiJsonFetch<CheckSolutionResponse>('/api/ai/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            taskId: task.id,
            userAnswer: answer,
            taskSnapshot: {
              ...task,
              mode: subj?.mode || task.mode,
            },
            provider: connection.provider,
            connection,
          }),
        });

        const updatedTask = data.task;
        let updatedLesson: Lesson | undefined;
        let lastCompletedAt: string | undefined;
        if (data.isCorrect && task.lessonId) {
          const linked = kb.lessons.find((l) => l.id === task.lessonId);
          if (linked && (linked.completedCount || 0) === 0) {
            lastCompletedAt = new Date().toISOString();
            updatedLesson = { ...linked, completedCount: 1, lastCompletedAt };
          }
        }

        const nextKb: KnowledgeBase = {
          ...kb,
          tasks: kb.tasks.map((t) => (t.id === updatedTask.id ? updatedTask : t)),
          lessons: updatedLesson
            ? kb.lessons.map((l) => (l.id === updatedLesson.id ? updatedLesson : l))
            : kb.lessons,
        };
        setKb(nextKb);

        if (!isOfflineMode) {
          try {
            await saveTaskProgressInFirestore(
              authedUser.uid,
              currentAccount.id,
              updatedTask.id,
              updatedTask.solved,
              updatedTask.attempts
            );
            if (updatedLesson && lastCompletedAt) {
              await saveLessonProgressInFirestore(
                authedUser.uid,
                currentAccount.id,
                updatedLesson.id,
                1,
                lastCompletedAt
              );
            }
            await persistSnapshotState({ kb: nextKb });
          } catch (fsErr) {
            if (isOfflineNetworkError(fsErr)) {
              await enqueueOfflineOp(
                {
                  kind: 'task_progress',
                  accountId: currentAccount.id,
                  taskId: updatedTask.id,
                  solved: updatedTask.solved,
                  attempts: updatedTask.attempts,
                },
                { kb: nextKb }
              );
              if (updatedLesson && lastCompletedAt) {
                await enqueueOfflineOp(
                  {
                    kind: 'lesson_progress',
                    accountId: currentAccount.id,
                    lessonId: updatedLesson.id,
                    completedCount: 1,
                    lastCompletedAt,
                  },
                  { kb: nextKb }
                );
              }
            } else {
              throw fsErr;
            }
          }
        } else {
          await enqueueOfflineOp(
            {
              kind: 'task_progress',
              accountId: currentAccount.id,
              taskId: updatedTask.id,
              solved: updatedTask.solved,
              attempts: updatedTask.attempts,
            },
            { kb: nextKb }
          );
          if (updatedLesson && lastCompletedAt) {
            await enqueueOfflineOp(
              {
                kind: 'lesson_progress',
                accountId: currentAccount.id,
                lessonId: updatedLesson.id,
                completedCount: 1,
                lastCompletedAt,
              },
              { kb: nextKb }
            );
          }
        }
      } catch (err) {
        appendEntry({
          id: createEntryId(),
          kind: 'info',
          tone: 'red',
          text: `[!] Ошибка проверки: ${err instanceof Error ? err.message : 'Сбой сети'}`,
        });
      } finally {
        setIsBusy(false);
      }
    },
    [
      appendEntry,
      catalog.subjects,
      connection,
      currentAccount,
      enqueueOfflineOp,
      ensureCloudAuth,
      firebaseUser,
      isOfflineMode,
      isOnline,
      kb,
      persistSnapshotState,
    ]
  );

  const handleConfirmDelete = useCallback(
    async (password: string) => {
      if (!pendingDelete || !currentAccount) return;
      setDeleteBusy(true);
      setDeleteError(null);
      try {
        if (currentAccount.role !== 'admin') {
          throw new Error('Только администратор может удалять элементы.');
        }

        const uid = firebaseUser?.uid;
        if (pendingDelete.kind === 'account') {
          if (!uid || !isOnline) {
            throw new Error('Для удаления облачной учётной записи требуется сеть и вход в Google.');
          }
          const ok = await verifyAccountSecretInFirestore(uid, currentAccount.id, password);
          if (!ok) {
            throw new Error('Неверный пароль администратора.');
          }
          const target = accounts.find((a) => a.id === pendingDelete.id);
          const adminCount = accounts.filter((a) => a.role === 'admin').length;
          if (target?.role === 'admin' && adminCount <= 1) {
            throw new Error('Нельзя удалить единственного администратора.');
          }
          const remaining = await deleteAccountFromFirestore(uid, pendingDelete.id);
          setAccounts(remaining);
          setAuthInitialized(remaining.length > 0);
          if (pendingDelete.id === currentAccount.id) {
            await setWorkspaceActiveAccount(uid, '');
            const emptyKb = createEmptyKnowledgeBase();
            setCurrentAccount(null);
            setKb(emptyKb);
            setCourseworks([]);
            setActiveLessonId(undefined);
            setActiveTaskId(undefined);
            const def = createDefaultTheme('');
            setUserTheme(def);
            applyThemeToDocument(def);
            await persistSnapshotState({
              accounts: remaining,
              activeAccountId: '',
              accountForProgress: null,
              kb: emptyKb,
              courseworks: [],
              theme: def,
            });
            switchView('accounts');
          } else {
            await persistSnapshotState({ accounts: remaining });
          }
          setPendingDelete(null);
          return;
        }

        if (uid && isOnline && firebaseUser.emailVerified && currentAccount.id !== 'offline-local-user') {
          const ok = await verifyAccountSecretInFirestore(uid, currentAccount.id, password);
          if (!ok) {
            throw new Error('Неверный пароль администратора.');
          }
        } else if (!password.trim()) {
          throw new Error('Введите подтверждение пароля.');
        }

        const prep = await prepareCourseEditingSession();
        const working = prep.catalog;

        if (pendingDelete.kind === 'subject') {
          if (working.subjects.length <= 1) {
            throw new Error('Нельзя удалить единственный оставшийся курс в каталоге.');
          }
          const nextCatalog = normalizeKnowledgeBase({
            subjects: working.subjects.filter((s) => s.id !== pendingDelete.id),
            lessons: working.lessons.filter((l) => l.subject !== pendingDelete.id),
            tasks: working.tasks.filter((t) => t.subject !== pendingDelete.id),
            suggestions: (working.suggestions || []).filter((s) => s.subject !== pendingDelete.id),
          });
          const nextAccounts = prep.accounts.map((acc) =>
            Array.isArray(acc.assignedSubjectIds)
              ? {
                  ...acc,
                  assignedSubjectIds: acc.assignedSubjectIds.filter((id) => id !== pendingDelete.id),
                }
              : acc
          );
          const nextMe = nextAccounts.find((a) => a.id === currentAccount.id) || currentAccount;
          setCatalog(nextCatalog);
          setAccounts(nextAccounts);
          setCurrentAccount(nextMe);
          setHasLocalCourseEdits(true);
          pendingDelete.onAfterDelete?.(nextCatalog);
          const refreshed = rebuildStudentKbLocal(nextCatalog, nextMe);
          await persistSnapshotState({
            accounts: nextAccounts,
            accountForProgress: nextMe,
            catalog: nextCatalog,
            baseCatalog: prep.baseCatalog,
            baseCatalogRevision: prep.baseCatalogRevision,
            hasLocalCourseEdits: true,
            kb: refreshed,
          });
          if (effectiveSubjectId === pendingDelete.id) {
            setSelectedSubjectId(refreshed?.subjects[0]?.id || '');
          }
        } else if (pendingDelete.kind === 'lesson') {
          const nextCatalog = normalizeKnowledgeBase({
            ...working,
            lessons: working.lessons.filter((l) => l.id !== pendingDelete.id),
            tasks: working.tasks.filter((t) => t.lessonId !== pendingDelete.id),
          });
          setCatalog(nextCatalog);
          setHasLocalCourseEdits(true);
          pendingDelete.onAfterDelete?.(nextCatalog);
          const refreshed = rebuildStudentKbLocal(nextCatalog);
          await persistSnapshotState({
            catalog: nextCatalog,
            baseCatalog: prep.baseCatalog,
            baseCatalogRevision: prep.baseCatalogRevision,
            hasLocalCourseEdits: true,
            kb: refreshed,
          });
          if (activeLessonId === pendingDelete.id) {
            setActiveLessonId(undefined);
            setTuiSubScreen('topics_menu');
            switchView('tui_menu');
          }
        } else if (pendingDelete.kind === 'task') {
          const nextCatalog = normalizeKnowledgeBase({
            ...working,
            tasks: working.tasks.filter((t) => t.id !== pendingDelete.id),
          });
          setCatalog(nextCatalog);
          setHasLocalCourseEdits(true);
          pendingDelete.onAfterDelete?.(nextCatalog);
          const refreshed = rebuildStudentKbLocal(nextCatalog);
          await persistSnapshotState({
            catalog: nextCatalog,
            baseCatalog: prep.baseCatalog,
            baseCatalogRevision: prep.baseCatalogRevision,
            hasLocalCourseEdits: true,
            kb: refreshed,
          });
          if (activeTaskId === pendingDelete.id) {
            setActiveTaskId(undefined);
            switchView(activeLesson ? 'lesson' : 'tui_menu');
          }
        }
        setPendingDelete(null);
      } catch (err) {
        setDeleteError(err instanceof Error ? err.message : 'Ошибка удаления');
      } finally {
        setDeleteBusy(false);
      }
    },
    [
      accounts,
      activeLesson,
      activeLessonId,
      activeTaskId,
      currentAccount,
      effectiveSubjectId,
      firebaseUser?.emailVerified,
      firebaseUser?.uid,
      isOnline,
      pendingDelete,
      persistSnapshotState,
      prepareCourseEditingSession,
      rebuildStudentKbLocal,
      switchView,
    ]
  );

  const downloadCliScript = useCallback(() => {
    const link = document.createElement('a');
    link.href = '/api/export-cli';
    link.download = 'linux-trainer-cli.mjs';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, []);

  const handleChangeLessonProgress = useCallback(
    async (lessonId: string, delta: 1 | -1) => {
      const uid = firebaseUser?.uid;
      const target = kb.lessons.find((l) => l.id === lessonId);
      if (!target) return;
      const current = typeof target.completedCount === 'number' ? Math.max(0, target.completedCount) : 0;
      const nextCount = Math.max(0, current + delta);
      const lastCompletedAt = nextCount === 0 ? undefined : new Date().toISOString();

      const nextLessons = kb.lessons.map((l) =>
        l.id === lessonId ? { ...l, completedCount: nextCount, lastCompletedAt } : l
      );
      const nextKb = { ...kb, lessons: nextLessons };
      setKb(nextKb);

      if (uid && currentAccount && !isOfflineMode && isOnline) {
        try {
          await saveLessonProgressInFirestore(uid, currentAccount.id, lessonId, nextCount, lastCompletedAt);
          await persistSnapshotState({ kb: nextKb });
        } catch (err) {
          if (isOfflineNetworkError(err)) {
            await enqueueOfflineOp(
              { kind: 'lesson_progress', accountId: currentAccount.id, lessonId, completedCount: nextCount, lastCompletedAt },
              { kb: nextKb }
            );
          } else {
            throw err;
          }
        }
      } else if (currentAccount) {
        await enqueueOfflineOp(
          { kind: 'lesson_progress', accountId: currentAccount.id, lessonId, completedCount: nextCount, lastCompletedAt },
          { kb: nextKb }
        );
      }
    },
    [currentAccount, enqueueOfflineOp, firebaseUser?.uid, isOfflineMode, isOnline, kb, persistSnapshotState]
  );

  // Coursework handlers
  const handleCreateCoursework = useCallback(
    async (input: {
      subjectId: string;
      title: string;
      description: string;
      language: string;
      entryFile: string;
      initialCode: string;
    }) => {
      const uid = firebaseUser?.uid;
      if (!currentAccount) {
        throw new Error('Требуется вход в учётную запись.');
      }
      const now = new Date().toISOString();
      const buildLocalProject = (): CourseworkProject => ({
        id: makeSafeId('cw'),
        studentId: currentAccount.id,
        subjectId: input.subjectId,
        title: input.title.trim(),
        description: input.description.trim(),
        language: input.language.trim() || 'python',
        status: 'in_progress',
        entryFile: input.entryFile.trim() || 'main.py',
        files: [
          {
            id: makeSafeId('file'),
            filename: input.entryFile.trim() || 'main.py',
            language: input.language.trim() || 'python',
            code: input.initialCode,
          },
        ],
        studentNotes: '',
        teacherComment: '',
        grade: '',
        createdAt: now,
        updatedAt: now,
      });

      if (uid && !isOfflineMode && isOnline) {
        try {
          const created = await createCourseworkInFirestore(uid, currentAccount.id, input);
          const nextCw = [created, ...courseworks];
          setCourseworks(nextCw);
          await persistSnapshotState({ courseworks: nextCw });
          return created;
        } catch (err) {
          if (!isOfflineNetworkError(err)) throw err;
        }
      }
      const localCreated = buildLocalProject();
      const nextCw = [localCreated, ...courseworks];
      setCourseworks(nextCw);
      await enqueueOfflineOp({ kind: 'upsert_coursework', coursework: localCreated }, { courseworks: nextCw });
      return localCreated;
    },
    [courseworks, currentAccount, enqueueOfflineOp, firebaseUser?.uid, isOfflineMode, isOnline, persistSnapshotState]
  );

  const handleSaveCoursework = useCallback(
    async (project: CourseworkProject) => {
      const uid = firebaseUser?.uid;
      const updatedAt = new Date().toISOString();
      const updatedProject: CourseworkProject = { ...project, updatedAt };
      const nextCw = courseworks.map((cw) => (cw.id === project.id ? updatedProject : cw));
      setCourseworks(nextCw);

      if (uid && !isOfflineMode && isOnline) {
        try {
          await updateCourseworkStudentContentInFirestore(uid, updatedProject);
          await persistSnapshotState({ courseworks: nextCw });
          return;
        } catch (err) {
          if (!isOfflineNetworkError(err)) throw err;
        }
      }
      await enqueueOfflineOp({ kind: 'upsert_coursework', coursework: updatedProject }, { courseworks: nextCw });
    },
    [courseworks, enqueueOfflineOp, firebaseUser?.uid, isOfflineMode, isOnline, persistSnapshotState]
  );

  const handleReviewCoursework = useCallback(
    async (
      courseworkId: string,
      review: { status: CourseworkStatus; teacherComment: string; grade: string }
    ) => {
      const uid = firebaseUser?.uid;
      if (!uid) throw new Error('Облачная БД не подключена');
      await updateCourseworkReviewInFirestore(uid, courseworkId, review);
      const updatedAt = new Date().toISOString();
      const nextCw = courseworks.map((cw) =>
        cw.id === courseworkId
          ? {
              ...cw,
              status: review.status,
              teacherComment: review.teacherComment,
              grade: review.grade,
              updatedAt,
            }
          : cw
      );
      setCourseworks(nextCw);
      await persistSnapshotState({ courseworks: nextCw });
    },
    [courseworks, firebaseUser?.uid, persistSnapshotState]
  );

  const handleDeleteCoursework = useCallback(
    async (courseworkId: string) => {
      const uid = firebaseUser?.uid;
      const nextCw = courseworks.filter((cw) => cw.id !== courseworkId);
      setCourseworks(nextCw);

      if (uid && !isOfflineMode && isOnline) {
        try {
          await deleteCourseworkFromFirestore(uid, courseworkId);
          await persistSnapshotState({ courseworks: nextCw });
          return;
        } catch (err) {
          if (!isOfflineNetworkError(err)) throw err;
        }
      }
      await enqueueOfflineOp({ kind: 'delete_coursework', courseworkId }, { courseworks: nextCw });
    },
    [courseworks, enqueueOfflineOp, firebaseUser?.uid, isOfflineMode, isOnline, persistSnapshotState]
  );

  const handleAiReviewCoursework = useCallback(
    async (project: CourseworkProject) => {
      return apiJsonFetch<{ verdict: string; comments: string; scoreHint: string }>(
        '/api/ai/review-coursework',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: project.title,
            description: project.description,
            language: project.language,
            files: project.files,
            studentNotes: project.studentNotes,
            provider: connection.provider,
            connection,
          }),
        }
      );
    },
    [connection]
  );

  const handleSaveUserTheme = useCallback(
    async (next: UserThemeSettings): Promise<UserThemeSettings> => {
      const uid = firebaseUser?.uid;
      if (!currentAccount) throw new Error('Требуется вход в учётную запись');
      markThemeExplicitlySaved(currentAccount.id);
      const localSaved: UserThemeSettings = {
        ...next,
        accountId: currentAccount.id,
        updatedAt: new Date().toISOString(),
      };
      setUserTheme(localSaved);
      applyThemeToDocument(localSaved);

      if (uid && !isOfflineMode && isOnline) {
        try {
          const saved = await saveThemeForAccountInFirestore(uid, localSaved);
          setUserTheme(saved);
          applyThemeToDocument(saved);
          await persistSnapshotState({ theme: saved });
          return saved;
        } catch (err) {
          if (!isOfflineNetworkError(err)) throw err;
        }
      }
      await enqueueOfflineOp({ kind: 'save_theme', theme: localSaved }, { theme: localSaved });
      return localSaved;
    },
    [currentAccount, enqueueOfflineOp, firebaseUser?.uid, isOfflineMode, isOnline, persistSnapshotState]
  );

  const commitMergedOrLocalToRemote = useCallback(
    async (
      targetUser: User,
      desiredCatalog: KnowledgeBase,
      currentRemoteCatalog: KnowledgeBase,
      remoteAccounts: AccountProfile[],
      successMessage: string
    ) => {
      const pushed = await replaceCatalogDiffInFirestore(
        targetUser.uid,
        desiredCatalog,
        currentRemoteCatalog,
        {
          email: targetUser.email,
          desiredAccounts: accounts,
          remoteAccounts,
        }
      );
      const normPushed = normalizeKnowledgeBase(pushed.catalog);
      const nextRev = computeCatalogRevision(normPushed);
      const syncedAt = new Date().toISOString();

      const nextAccounts = pushed.accounts.length > 0 ? pushed.accounts : accounts;
      const nextMe = currentAccount
        ? nextAccounts.find((a) => a.id === currentAccount.id) || currentAccount
        : null;

      setCatalog(normPushed);
      setBaseCatalog(normPushed);
      setBaseCatalogRevision(nextRev);
      setHasLocalCourseEdits(false);
      setAccounts(nextAccounts);
      if (nextMe) setCurrentAccount(nextMe);
      setIsOfflineMode(false);
      setLastSyncedAt(syncedAt);

      const rebuiltKb = nextMe ? rebuildStudentKbLocal(normPushed, nextMe) : kb;
      await persistSnapshotState({
        uid: targetUser.uid,
        email: targetUser.email,
        accounts: nextAccounts,
        accountForProgress: nextMe,
        catalog: normPushed,
        baseCatalog: normPushed,
        baseCatalogRevision: nextRev,
        hasLocalCourseEdits: false,
        kb: rebuiltKb,
        lastSyncedAt: syncedAt,
      });
      setCourseConflict(null);
      setConflictError(null);
      setSyncMessage(successMessage);
    },
    [accounts, currentAccount, kb, persistSnapshotState, rebuildStudentKbLocal]
  );

  const attemptAiMergeAndPush = useCallback(
    async (
      targetUser: User,
      currentBase: KnowledgeBase,
      localCat: KnowledgeBase,
      remoteCat: KnowledgeBase,
      remoteRev: string,
      remoteAccounts: AccountProfile[]
    ) => {
      try {
        const mergeRes = await apiJsonFetch<CourseMergeResult>('/api/ai/merge-courses', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            baseCatalog: currentBase,
            localCatalog: localCat,
            remoteCatalog: remoteCat,
            provider: connection.provider,
            connection,
          }),
        });

        if (mergeRes.canMerge && mergeRes.mergedCatalog) {
          const mergedNorm = normalizeKnowledgeBase(mergeRes.mergedCatalog);
          await commitMergedOrLocalToRemote(
            targetUser,
            mergedNorm,
            remoteCat,
            remoteAccounts,
            mergeRes.summary ||
              'Версия в БД изменилась за время редактирования — ИИ выполнил слияние и отправил результат в облако.'
          );
          return true;
        }

        setCourseConflict({
          reason:
            mergeRes.reason ||
            'ИИ обнаружил пересекающиеся правки в одних и тех же элементах и не может выполнить безопасное автослияние.',
          conflicts: mergeRes.conflicts || [],
          localCatalog: localCat,
          remoteCatalog: remoteCat,
          remoteAccounts,
          remoteRevision: remoteRev,
        });
        setConflictError(null);
        return false;
      } catch (mergeErr) {
        setCourseConflict({
          reason:
            mergeErr instanceof Error
              ? `Не удалось выполнить ИИ-слияние: ${mergeErr.message}`
              : 'Не удалось выполнить ИИ-слияние с удалённой версией.',
          conflicts: [],
          localCatalog: localCat,
          remoteCatalog: remoteCat,
          remoteAccounts,
          remoteRevision: remoteRev,
        });
        setConflictError(null);
        return false;
      }
    },
    [commitMergedOrLocalToRemote, connection]
  );

  const handlePushCoursesToCloud = useCallback(async () => {
    if (!isOnline) {
      setSyncError('Нет подключения к интернету.');
      return;
    }
    const targetUser =
      firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
    if (!targetUser) return;

    setPushingCourses(true);
    setSyncError(null);
    setSyncMessage(null);
    try {
      await ensureWorkspaceDoc(targetUser.uid, targetUser.email);
      const [remoteCatalogRaw, remoteAccounts] = await Promise.all([
        loadCatalogFromFirestore(targetUser.uid),
        loadAccountsFromFirestore(targetUser.uid),
      ]);
      const remoteCatalog = normalizeKnowledgeBase(remoteCatalogRaw);
      const remoteEmpty =
        remoteCatalog.subjects.length === 0 &&
        remoteCatalog.lessons.length === 0 &&
        remoteCatalog.tasks.length === 0;
      const remoteRev = remoteEmpty ? '' : computeCatalogRevision(remoteCatalog);
      const currentBase = baseCatalog || createEmptyKnowledgeBase();
      const expectedBaseRev = baseCatalogRevision;
      const localCatalog = normalizeKnowledgeBase(catalog);

      if (remoteEmpty || remoteRev === expectedBaseRev) {
        await commitMergedOrLocalToRemote(
          targetUser,
          localCatalog,
          remoteCatalog,
          remoteAccounts,
          'Курсы успешно отправлены в удалённую БД Firestore.'
        );
        return;
      }

      await attemptAiMergeAndPush(
        targetUser,
        currentBase,
        localCatalog,
        remoteCatalog,
        remoteRev,
        remoteAccounts
      );
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Ошибка отправки курсов в удалённую БД'
      );
    } finally {
      setPushingCourses(false);
    }
  }, [
    attemptAiMergeAndPush,
    baseCatalog,
    baseCatalogRevision,
    catalog,
    commitMergedOrLocalToRemote,
    ensureCloudAuth,
    firebaseUser,
    isOnline,
  ]);

  const handleResolveConflictForcePushLocal = useCallback(async () => {
    if (!courseConflict) return;
    if (!isOnline) {
      setConflictError('Нет подключения к интернету.');
      return;
    }
    const targetUser =
      firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
    if (!targetUser) return;

    setConflictResolving(true);
    setConflictError(null);
    try {
      const remoteAccounts = await loadAccountsFromFirestore(targetUser.uid);
      await commitMergedOrLocalToRemote(
        targetUser,
        courseConflict.localCatalog,
        courseConflict.remoteCatalog,
        remoteAccounts,
        'Локальная версия курсов принудительно загружена на сервер.'
      );
    } catch (err) {
      setConflictError(
        err instanceof Error ? err.message : 'Не удалось залить локальную версию на сервер'
      );
    } finally {
      setConflictResolving(false);
    }
  }, [
    commitMergedOrLocalToRemote,
    courseConflict,
    ensureCloudAuth,
    firebaseUser,
    isOnline,
  ]);

  const handleResolveConflictRollbackToRemote = useCallback(async () => {
    if (!courseConflict) return;
    setConflictResolving(true);
    setConflictError(null);
    try {
      const remoteNorm = normalizeKnowledgeBase(courseConflict.remoteCatalog);
      const rev = courseConflict.remoteRevision || computeCatalogRevision(remoteNorm);
      let nextAccounts = accounts;
      if (firebaseUser?.uid && firebaseUser.emailVerified && isOnline) {
        try {
          const freshAccounts = await loadAccountsFromFirestore(firebaseUser.uid);
          if (freshAccounts.length > 0) nextAccounts = freshAccounts;
        } catch {
          // keep local accounts on transient read error
        }
      }
      const nextMe = currentAccount
        ? nextAccounts.find((a) => a.id === currentAccount.id) || currentAccount
        : null;

      setCatalog(remoteNorm);
      setBaseCatalog(remoteNorm);
      setBaseCatalogRevision(rev);
      setHasLocalCourseEdits(false);
      setAccounts(nextAccounts);
      if (nextMe) setCurrentAccount(nextMe);

      const rebuiltKb = nextMe ? rebuildStudentKbLocal(remoteNorm, nextMe) : kb;
      await persistSnapshotState({
        accounts: nextAccounts,
        accountForProgress: nextMe,
        catalog: remoteNorm,
        baseCatalog: remoteNorm,
        baseCatalogRevision: rev,
        hasLocalCourseEdits: false,
        kb: rebuiltKb,
      });
      setCourseConflict(null);
      setSyncMessage('Локальные правки откачены; загружена актуальная версия с сервера.');
    } catch (err) {
      setConflictError(
        err instanceof Error ? err.message : 'Не удалось откатить локальные изменения'
      );
    } finally {
      setConflictResolving(false);
    }
  }, [
    accounts,
    courseConflict,
    currentAccount,
    firebaseUser?.emailVerified,
    firebaseUser?.uid,
    isOnline,
    kb,
    persistSnapshotState,
    rebuildStudentKbLocal,
  ]);

  const syncWithCloud = useCallback(async () => {
    if (!isOnline) {
      setSyncError('Нет подключения к интернету.');
      return;
    }
    const targetUser =
      firebaseUser?.uid && firebaseUser.emailVerified ? firebaseUser : await ensureCloudAuth();
    if (!targetUser?.uid || !targetUser.emailVerified) {
      setSyncError('Для облачной синхронизации подключите Google-аккаунт.');
      return;
    }
    const uid = targetUser.uid;

    setSyncing(true);
    setSyncError(null);
    setSyncMessage(null);
    try {
      await ensureWorkspaceDoc(uid, targetUser.email);
      const remaining: PendingSyncOp[] = [];
      let syncedCount = 0;
      let hadLegacyCourseOps = false;

      for (const op of pendingOps) {
        try {
          if (op.kind === 'lesson_progress') {
            await saveLessonProgressInFirestore(uid, op.accountId, op.lessonId, op.completedCount, op.lastCompletedAt);
            syncedCount += 1;
          } else if (op.kind === 'task_progress') {
            await saveTaskProgressInFirestore(uid, op.accountId, op.taskId, op.solved, op.attempts);
            syncedCount += 1;
          } else if (op.kind === 'upsert_topic' || op.kind === 'upsert_task') {
            hadLegacyCourseOps = true;
          } else if (op.kind === 'upsert_coursework') {
            await updateCourseworkStudentContentInFirestore(uid, op.coursework);
            syncedCount += 1;
          } else if (op.kind === 'delete_coursework') {
            await deleteCourseworkFromFirestore(uid, op.courseworkId);
            syncedCount += 1;
          } else if (op.kind === 'save_theme') {
            await saveThemeForAccountInFirestore(uid, op.theme);
            syncedCount += 1;
          } else if (op.kind === 'save_connection') {
            await saveConnectionInFirestore(uid, op.connection);
            syncedCount += 1;
          }
        } catch {
          remaining.push(op);
        }
      }

      const [freshCatalogRaw, freshAccounts, freshCw, cloudConn] = await Promise.all([
        loadCatalogFromFirestore(uid),
        loadAccountsFromFirestore(uid),
        loadCourseworksFromFirestore(
          uid,
          currentAccount?.role === 'admin' ? undefined : currentAccount?.id
        ),
        loadConnectionFromFirestore(uid),
      ]);
      const remoteCatalog = normalizeKnowledgeBase(freshCatalogRaw);
      const remoteEmpty =
        remoteCatalog.subjects.length === 0 &&
        remoteCatalog.lessons.length === 0 &&
        remoteCatalog.tasks.length === 0;
      const remoteRev = remoteEmpty ? '' : computeCatalogRevision(remoteCatalog);
      const dirtyCourses = hasLocalCourseEdits || hadLegacyCourseOps;

      const resolvedAccounts = freshAccounts.length > 0 ? freshAccounts : accounts;
      setAccounts(resolvedAccounts);
      setAuthInitialized(resolvedAccounts.length > 0);
      setCourseworks(freshCw);

      if (cloudConn) {
        const normConn = normalizeConnectionSettings(cloudConn);
        setConnection(normConn);
        persistConnectionLocal(normConn);
      }

      const targetAcc =
        (currentAccount &&
          currentAccount.id !== 'offline-local-user' &&
          resolvedAccounts.find((a) => a.id === currentAccount.id)) ||
        resolvedAccounts[0] ||
        currentAccount;

      if (targetAcc && resolvedAccounts.some((a) => a.id === targetAcc.id)) {
        setCurrentAccount(targetAcc);
      }

      let freshTheme = userTheme;
      if (targetAcc) {
        const remoteTheme = await loadThemeForAccountFromFirestore(uid, targetAcc.id);
        const resTheme = migrateLegacyThemeToMinimalLight(remoteTheme);
        freshTheme = resTheme.theme;
        if (resTheme.migrated) {
          void saveThemeForAccountInFirestore(uid, freshTheme).catch(() => {
            // non-fatal
          });
        }
        setUserTheme(freshTheme);
        applyThemeToDocument(freshTheme);
      }

      if (dirtyCourses) {
        setHasLocalCourseEdits(true);
        const rebuiltKb = targetAcc
          ? rebuildStudentKbLocal(catalog, targetAcc)
          : kb;
        const syncedAt = new Date().toISOString();
        setPendingOps(remaining);
        setLastSyncedAt(syncedAt);
        setIsOfflineMode(false);

        await persistSnapshotState({
          uid,
          email: targetUser.email,
          activeAccountId: targetAcc?.id || '',
          accounts: resolvedAccounts,
          catalog,
          baseCatalog: baseCatalog || createEmptyKnowledgeBase(),
          baseCatalogRevision,
          hasLocalCourseEdits: true,
          kb: rebuiltKb,
          accountForProgress: targetAcc,
          courseworks: freshCw,
          theme: freshTheme,
          connection: cloudConn ? normalizeConnectionSettings(cloudConn) : connection,
          pendingOps: remaining,
          lastSyncedAt: syncedAt,
        });

        if (!remoteEmpty && remoteRev !== baseCatalogRevision) {
          await attemptAiMergeAndPush(
            targetUser,
            baseCatalog || createEmptyKnowledgeBase(),
            normalizeKnowledgeBase(catalog),
            remoteCatalog,
            remoteRev,
            resolvedAccounts
          );
        } else {
          setSyncMessage(
            'Прогресс синхронизирован. Локальные правки курсов сохранены — нажмите «Отправить в удалённую БД».'
          );
        }
        return;
      }

      const adoptedCatalog = remoteEmpty && catalog.subjects.length > 0 ? catalog : remoteCatalog;
      const adoptedBase = remoteEmpty ? createEmptyKnowledgeBase() : remoteCatalog;
      const adoptedRev = remoteEmpty ? '' : remoteRev;

      setCatalog(adoptedCatalog);
      setBaseCatalog(adoptedBase);
      setBaseCatalogRevision(adoptedRev);
      setHasLocalCourseEdits(false);

      let freshKb = kb;
      if (targetAcc) {
        if (!remoteEmpty) {
          const res = await loadStudentKnowledgeBase(uid, targetAcc);
          freshKb = normalizeKnowledgeBase(res.kb);
          setKb(freshKb);
        } else {
          freshKb = rebuildStudentKbLocal(adoptedCatalog, targetAcc);
        }
      }

      const syncedAt = new Date().toISOString();
      setPendingOps(remaining);
      setLastSyncedAt(syncedAt);
      setIsOfflineMode(false);

      await persistSnapshotState({
        uid,
        email: targetUser.email,
        activeAccountId: targetAcc?.id || '',
        accounts: resolvedAccounts,
        catalog: adoptedCatalog,
        baseCatalog: adoptedBase,
        baseCatalogRevision: adoptedRev,
        hasLocalCourseEdits: false,
        kb: freshKb,
        accountForProgress: targetAcc,
        courseworks: freshCw,
        theme: freshTheme,
        connection: cloudConn ? normalizeConnectionSettings(cloudConn) : connection,
        pendingOps: remaining,
        lastSyncedAt: syncedAt,
      });

      setSyncMessage(
        syncedCount > 0
          ? `Синхронизация завершена: отправлено изменений (${syncedCount}), курсы обновлены из БД.`
          : 'Курсы и прогресс успешно синхронизированы с удалённой БД.'
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Ошибка синхронизации с облачной БД');
    } finally {
      setSyncing(false);
    }
  }, [
    accounts,
    attemptAiMergeAndPush,
    baseCatalog,
    baseCatalogRevision,
    catalog,
    connection,
    currentAccount,
    ensureCloudAuth,
    firebaseUser,
    hasLocalCourseEdits,
    isOnline,
    kb,
    pendingOps,
    persistConnectionLocal,
    persistSnapshotState,
    rebuildStudentKbLocal,
    userTheme,
  ]);

  const handleExportBundle = useCallback(async () => {
    const snap = await persistSnapshotState();
    const isStandalone =
      typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches;
    const bundle = exportSnapshotToBundle(snap, isStandalone ? 'android-pwa' : 'web');
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'neuroshell-sync-bundle.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setSyncMessage('Офлайн-пакет курсов (neuroshell-sync-bundle.json) экспортирован.');
  }, [persistSnapshotState]);

  const handleImportBundle = useCallback(
    async (bundle: OfflineSyncBundle) => {
      setSyncError(null);
      setSyncMessage(null);
      const baseSnap = cachedSnapshot || (await persistSnapshotState());
      const merged = mergeBundleIntoSnapshot(baseSnap, bundle, currentAccount?.id);

      const nextCatalog = normalizeKnowledgeBase(merged.snapshot.catalog);
      setCatalog(nextCatalog);
      setCourseworks(merged.snapshot.courseworks);

      let nextKb = kb;
      if (currentAccount) {
        nextKb = normalizeKnowledgeBase(buildStudentKbFromSnapshot(merged.snapshot, currentAccount));
        setKb(nextKb);
      }

      let nextQueue = [...pendingOps];
      if (firebaseUser?.uid && !isOfflineMode && isOnline) {
        if (merged.newTopics.length > 0) {
          await saveTopicsToFirestore(firebaseUser.uid, merged.newTopics);
        }
        if (merged.newTasks.length > 0) {
          await saveTasksToFirestore(firebaseUser.uid, merged.newTasks);
        }
        for (const cw of merged.newCourseworks) {
          await updateCourseworkStudentContentInFirestore(firebaseUser.uid, cw);
        }
        for (const lp of merged.newProgressLessons) {
          await saveLessonProgressInFirestore(firebaseUser.uid, lp.accountId, lp.lessonId, lp.completedCount, lp.lastCompletedAt);
        }
        for (const tp of merged.newProgressTasks) {
          await saveTaskProgressInFirestore(firebaseUser.uid, tp.accountId, tp.taskId, tp.solved, tp.attempts);
        }
      } else {
        for (const l of merged.newTopics) {
          nextQueue = upsertPendingOp(nextQueue, createPendingOp({ kind: 'upsert_topic', lesson: l }));
        }
        for (const t of merged.newTasks) {
          nextQueue = upsertPendingOp(nextQueue, createPendingOp({ kind: 'upsert_task', task: t }));
        }
        for (const cw of merged.newCourseworks) {
          nextQueue = upsertPendingOp(nextQueue, createPendingOp({ kind: 'upsert_coursework', coursework: cw }));
        }
        for (const lp of merged.newProgressLessons) {
          nextQueue = upsertPendingOp(nextQueue, createPendingOp({ kind: 'lesson_progress', ...lp }));
        }
        for (const tp of merged.newProgressTasks) {
          nextQueue = upsertPendingOp(nextQueue, createPendingOp({ kind: 'task_progress', ...tp }));
        }
      }

      setPendingOps(nextQueue);
      const updatedSnap: OfflineWorkspaceSnapshot = {
        ...merged.snapshot,
        catalog: nextCatalog,
        pendingOps: nextQueue,
        updatedAt: new Date().toISOString(),
      };
      setCachedSnapshot(updatedSnap);
      await saveOfflineSnapshot(updatedSnap);

      setSyncMessage(
        `Пакет импортирован: курсов +${merged.stats.addedSubjects}, тем +${merged.stats.addedLessons}, задач +${merged.stats.addedTasks}.`
      );
    },
    [cachedSnapshot, currentAccount, firebaseUser?.uid, isOfflineMode, isOnline, kb, pendingOps, persistSnapshotState]
  );

  const sortedTopicsForSubject = useMemo(
    () =>
      effectiveSubjectId
        ? getSortedTopicsWithProgress(kb.lessons, kb.tasks, effectiveSubjectId)
        : [],
    [effectiveSubjectId, kb.lessons, kb.tasks]
  );

  const requestDeleteSubject = useCallback((subj: SubjectDefinition) => {
    setDeleteError(null);
    setPendingDelete({
      kind: 'subject',
      id: subj.id,
      title: 'УДАЛЕНИЕ КУРСА ДЛЯ ВСЕХ ПОЛЬЗОВАТЕЛЕЙ',
      description: `Удалить курс «${subj.name}» и все связанные с ним темы и задачи для всех пользователей?`,
    });
  }, []);

  const requestDeleteLesson = useCallback((lesson: Lesson) => {
    setDeleteError(null);
    setPendingDelete({
      kind: 'lesson',
      id: lesson.id,
      title: 'УДАЛЕНИЕ ТЕМЫ',
      description: `Удалить тему «${lesson.title}» и её задачи?`,
    });
  }, []);

  const requestDeleteTask = useCallback((task: PracticeTask) => {
    setDeleteError(null);
    setPendingDelete({
      kind: 'task',
      id: task.id,
      title: 'УДАЛЕНИЕ ЗАДАЧИ',
      description: `Удалить задачу «${task.title}»?`,
    });
  }, []);

  const requestDeleteTarget = useCallback(
    (target: HoverDeleteTarget) => {
      if (target.kind === 'subject') {
        requestDeleteSubject(target.subject);
      } else if (target.kind === 'lesson') {
        requestDeleteLesson(target.lesson);
      } else if (target.kind === 'task') {
        requestDeleteTask(target.task);
      }
    },
    [requestDeleteLesson, requestDeleteSubject, requestDeleteTask]
  );

  const activeTopicLesson = useMemo(
    () => activeLesson || sortedTopicsForSubject[0]?.lesson,
    [activeLesson, sortedTopicsForSubject]
  );

  const relatedTasksForActiveLesson = useMemo(() => {
    if (!activeTopicLesson) return [];
    return getTasksForLesson(activeTopicLesson, kb.tasks);
  }, [activeTopicLesson, kb.tasks]);

  const courseLessonsForActiveLesson = useMemo(() => {
    if (!activeLesson) return [];
    return kb.lessons.filter((l) => l.subject === activeLesson.subject);
  }, [activeLesson, kb.lessons]);

  const previousLesson = useMemo(() => {
    const prevId = lessonHistoryIds[lessonHistoryIds.length - 1];
    if (!prevId) return undefined;
    return kb.lessons.find((l) => l.id === prevId);
  }, [kb.lessons, lessonHistoryIds]);

  const handleBackToPreviousLesson = useCallback(() => {
    if (lessonHistoryIds.length === 0) return;
    const prevId = lessonHistoryIds[lessonHistoryIds.length - 1];
    const target = kb.lessons.find((l) => l.id === prevId);
    setLessonHistoryIds((prev) => prev.slice(0, -1));
    if (target) {
      openLesson(target);
    }
  }, [kb.lessons, lessonHistoryIds, openLesson]);

  const isAdmin = currentAccount?.role === 'admin';

  const listOnlyLength = useMemo(() => {
    if (tuiSubScreen === 'subjects_menu') return kb.subjects.length;
    if (tuiSubScreen === 'topics_menu') return sortedTopicsForSubject.length;
    if (tuiSubScreen === 'topic_menu') {
      return activeTopicLesson ? 1 + relatedTasksForActiveLesson.length : 0;
    }
    return 0;
  }, [
    activeTopicLesson,
    kb.subjects.length,
    relatedTasksForActiveLesson.length,
    sortedTopicsForSubject.length,
    tuiSubScreen,
  ]);

  type FooterActionId =
    | 'subjects'
    | 'topics'
    | 'courseworks'
    | 'settings'
    | 'keypad';

  const isSettingsSubView =
    Boolean(currentAccount) &&
    (view === 'offline' ||
      view === 'accounts' ||
      view === 'menu' ||
      view === 'theme' ||
      view === 'course_studio');
  const isSettingsView = Boolean(currentAccount) && (view === 'settings' || isSettingsSubView);

  const activateFooterAction = useCallback(
    (actionId: FooterActionId) => {
      if (actionId === 'subjects') {
        setTuiDraftKind(null);
        setTuiSubScreen('subjects_menu');
        switchView('tui_menu');
        return;
      }
      if (actionId === 'topics') {
        setTuiDraftKind(null);
        setTuiSubScreen('topics_menu');
        switchView('tui_menu');
        return;
      }
      if (actionId === 'courseworks') {
        switchView(view === 'courseworks' ? lastContentView : 'courseworks');
        return;
      }
      if (actionId === 'settings') {
        if (isSettingsView) {
          applyThemeToDocument(userTheme);
          switchView(lastContentView);
        } else {
          switchView('settings');
        }
        return;
      }
      if (actionId === 'keypad') {
        setShowKeypad((prev) => !prev);
      }
    },
    [isSettingsView, lastContentView, switchView, userTheme, view]
  );

  const activateTuiAtIndex = useCallback(
    (idx: number) => {
      if (tuiSubScreen === 'subjects_menu') {
        const subj = kb.subjects[idx];
        if (subj) {
          setSelectedSubjectId(subj.id);
          setTuiDraftKind(null);
          setTuiSubScreen('topics_menu');
        }
        return;
      }

      if (tuiSubScreen === 'topics_menu') {
        const entry = sortedTopicsForSubject[idx];
        if (entry) {
          setActiveLessonId(entry.lesson.id);
          setTuiDraftKind(null);
          setTuiSubScreen('topic_menu');
        }
        return;
      }

      if (tuiSubScreen === 'topic_menu' && activeTopicLesson) {
        if (idx === 0) {
          openLesson(activeTopicLesson);
        } else {
          const task = relatedTasksForActiveLesson[idx - 1];
          if (task) openTask(task);
        }
      }
    },
    [
      activeTopicLesson,
      kb.subjects,
      openLesson,
      openTask,
      relatedTasksForActiveLesson,
      sortedTopicsForSubject,
      tuiSubScreen,
    ]
  );

  // Re-establish spatial console focus whenever view, modal, or submenu transitions
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      ensureValidFocus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [
    ensureValidFocus,
    view,
    tuiSubScreen,
    Boolean(currentAccount),
    Boolean(pendingDelete),
    Boolean(courseConflict),
  ]);

  const handleVirtualKey = useCallback(
    (key: VirtualKey) => {
      if (
        key === 'ArrowUp' ||
        key === 'ArrowDown' ||
        key === 'ArrowLeft' ||
        key === 'ArrowRight'
      ) {
        moveFocus(key as NavDirection);
        setRedrawTick((t) => t + 1);
        return;
      }

      if (key === 'Enter') {
        activateFocused();
        setRedrawTick((t) => t + 1);
        return;
      }

      if (pendingDelete && key === 'Escape') {
        if (!deleteBusy) setPendingDelete(null);
        return;
      }

      if (courseConflict && key === 'Escape') {
        if (!conflictResolving) {
          setCourseConflict(null);
          setConflictError(null);
        }
        return;
      }

      if (!currentAccount) {
        if (key === 'Escape' && view === 'offline') {
          switchView('accounts');
        }
        return;
      }

      if (key === 'CtrlM' || key === 'F2') {
        switchView(view === 'menu' ? lastContentView : 'menu');
        return;
      }

      if (key === 'F1') {
        setTuiDraftKind(null);
        setTuiSubScreen('topics_menu');
        switchView('tui_menu');
        return;
      }

      if (key === 'F3') {
        if (activeLesson) switchView('lesson');
        else if (sortedTopicsForSubject[0]) openLesson(sortedTopicsForSubject[0].lesson);
        else {
          setTuiDraftKind(null);
          setTuiSubScreen('topics_menu');
          switchView('tui_menu');
        }
        return;
      }

      if (key === 'F4') {
        if (activeTask) switchView('task');
        else if (relatedTasksForActiveLesson[0]) openTask(relatedTasksForActiveLesson[0]);
        else {
          setTuiDraftKind(null);
          setTuiSubScreen('topics_menu');
          switchView('tui_menu');
        }
        return;
      }

      if (key === 'Escape') {
        if (
          view === 'course_studio' ||
          view === 'theme' ||
          view === 'menu' ||
          view === 'accounts' ||
          view === 'offline'
        ) {
          if (view === 'theme') applyThemeToDocument(userTheme);
          switchView('settings');
        } else if (view === 'settings' || view === 'courseworks') {
          applyThemeToDocument(userTheme);
          switchView(lastContentView);
        } else if (view === 'task') {
          setTuiDraftKind(null);
          setTuiSubScreen(activeTopicLesson ? 'topic_menu' : 'topics_menu');
          switchView('tui_menu');
        } else if (view === 'lesson') {
          setLessonHistoryIds([]);
          setAskTheoryError(null);
          setTuiDraftKind(null);
          setTuiSubScreen('topic_menu');
          switchView('tui_menu');
        } else if (view === 'tui_menu' && tuiSubScreen === 'topic_menu') {
          setTuiDraftKind(null);
          setTuiSubScreen('topics_menu');
        } else if (view === 'tui_menu' && tuiSubScreen === 'topics_menu') {
          setTuiDraftKind(null);
          setTuiSubScreen('subjects_menu');
        } else if (view === 'tui_menu' && tuiSubScreen === 'subjects_menu') {
          switchView('settings');
        }
        return;
      }

      if (key === 'Tab') {
        if (view === 'tui_menu') switchView('console');
        else if (view === 'console') switchView('menu');
        else switchView('tui_menu');
      }
    },
    [
      activateFocused,
      activeLesson,
      activeTask,
      activeTopicLesson,
      conflictResolving,
      courseConflict,
      currentAccount,
      deleteBusy,
      lastContentView,
      moveFocus,
      openLesson,
      openTask,
      pendingDelete,
      relatedTasksForActiveLesson,
      sortedTopicsForSubject,
      switchView,
      tuiSubScreen,
      userTheme,
      view,
    ]
  );

  useEffect(() => {
    const onGlobalKeyDown = (e: globalThis.KeyboardEvent) => {
      if (pendingDelete) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (!deleteBusy) setPendingDelete(null);
          return;
        }
      }

      const target = e.target as HTMLElement | null;
      const isTypingField = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.closest('[data-tui-editing="true"]'))
      );

      const lowerKey = e.key.toLowerCase();
      if (currentAccount && (e.ctrlKey || e.metaKey || e.altKey) && (lowerKey === 'm' || lowerKey === 'ь')) {
        e.preventDefault();
        handleVirtualKey('CtrlM');
        return;
      }

      if (currentAccount && (e.key === 'F1' || e.key === 'F2' || e.key === 'F3' || e.key === 'F4')) {
        e.preventDefault();
        handleVirtualKey(e.key as VirtualKey);
        return;
      }

      if (currentAccount && e.key === 'F7') {
        e.preventDefault();
        switchView('console');
        return;
      }

      if (currentAccount && e.key === 'F8') {
        e.preventDefault();
        downloadCliScript();
        return;
      }

      if (e.key === 'F10') {
        e.preventDefault();
        setShowKeypad((prev) => !prev);
        return;
      }

      // If currently typing inside an AsciiField, let the field handle Esc / Enter / Arrows / text
      if (isEditing || isTypingField) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        handleVirtualKey('Escape');
        return;
      }

      if (e.key === 'Delete' && isAdmin && currentAccount && !pendingDelete) {
        if (hoveredDeleteTarget) {
          e.preventDefault();
          requestDeleteTarget(hoveredDeleteTarget);
          return;
        }
        if (view === 'tui_menu') {
          const focusedRow = document.querySelector<HTMLElement>('[data-tui-focused="true"][data-tui-row-index]');
          const idx = focusedRow ? Number(focusedRow.getAttribute('data-tui-row-index')) : -1;
          if (idx >= 0) {
            if (tuiSubScreen === 'subjects_menu' && kb.subjects[idx]) {
              e.preventDefault();
              requestDeleteSubject(kb.subjects[idx]);
              return;
            }
            if (tuiSubScreen === 'topics_menu' && sortedTopicsForSubject[idx]) {
              e.preventDefault();
              requestDeleteLesson(sortedTopicsForSubject[idx].lesson);
              return;
            }
            if (tuiSubScreen === 'topic_menu' && idx >= 1 && relatedTasksForActiveLesson[idx - 1]) {
              e.preventDefault();
              requestDeleteTask(relatedTasksForActiveLesson[idx - 1]);
              return;
            }
          }
        }
      }

      if (currentAccount && view === 'tui_menu' && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < listOnlyLength) {
          e.preventDefault();
          activateTuiAtIndex(idx);
        }
        return;
      }

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Enter' ||
        e.key === 'Tab'
      ) {
        if (e.key === 'Tab' && !currentAccount) return;
        e.preventDefault();
        handleVirtualKey(e.key as VirtualKey);
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [
    activateTuiAtIndex,
    currentAccount,
    deleteBusy,
    downloadCliScript,
    handleVirtualKey,
    hoveredDeleteTarget,
    isAdmin,
    isEditing,
    kb.subjects,
    listOnlyLength,
    pendingDelete,
    relatedTasksForActiveLesson,
    requestDeleteLesson,
    requestDeleteSubject,
    requestDeleteTarget,
    requestDeleteTask,
    sortedTopicsForSubject,
    switchView,
    tuiSubScreen,
    view,
  ]);

  const executeCommand = useCallback(
    async (rawInput: string) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;

      setHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
      setHistoryIdx(-1);

      appendEntry({
        id: createEntryId(),
        kind: 'command',
        text: trimmed,
      });

      const [first, ...rest] = trimmed.split(/\s+/);
      const cmd = first.toLowerCase();
      const arg = rest.join(' ').trim();

      if (cmd === 'clear' || cmd === 'cls') {
        setEntries([{ id: createEntryId(), kind: 'banner' }]);
        switchView('console');
        return;
      }

      if (cmd === 'menu' || cmd === 'config' || cmd === 'provider' || cmd === 'settings') {
        switchView('menu');
        return;
      }

      if (cmd === 'courseworks' || cmd === 'cw' || cmd === 'projects') {
        switchView('courseworks');
        return;
      }

      if (cmd === 'theme' || cmd === 'colors') {
        switchView('theme');
        return;
      }

      if (cmd === 'offline' || cmd === 'sync') {
        switchView('offline');
        return;
      }

      if (cmd === 'tui' || cmd === 'home' || cmd === 'topics') {
        setTuiSubScreen('topics_menu');
        switchView('tui_menu');
        return;
      }

      if (cmd === 'subjects') {
        setTuiSubScreen('subjects_menu');
        switchView('tui_menu');
        return;
      }

      if (cmd === 'help' || cmd === '?') {
        appendEntry({ id: createEntryId(), kind: 'help' });
        switchView('console');
        return;
      }

      if (cmd === 'tree') {
        appendEntry({
          id: createEntryId(),
          kind: 'tree',
          kb,
          subjectFilter: effectiveSubjectId || 'all',
        });
        switchView('console');
        return;
      }

      if (cmd === 'ls' || cmd === 'dir') {
        appendEntry({
          id: createEntryId(),
          kind: 'db_list',
          lessons: filterLessonsBySubject(kb.lessons, effectiveSubjectId || 'all'),
          tasks: filterTasksBySubject(kb.tasks, effectiveSubjectId || 'all'),
        });
        switchView('console');
        return;
      }

      if (cmd === 'subject') {
        const subArg = arg.toLowerCase();
        const found = kb.subjects.find(
          (s) =>
            s.id.toLowerCase() === subArg ||
            s.name.toLowerCase() === subArg ||
            s.tag.toLowerCase() === subArg
        );
        if (found) {
          setSelectedSubjectId(found.id);
          appendEntry({
            id: createEntryId(),
            kind: 'info',
            tone: 'green',
            text: `[+] Выбран предмет: ${getSubjectShortName(found.id, kb.subjects)}`,
          });
        } else {
          appendEntry({
            id: createEntryId(),
            kind: 'info',
            tone: 'amber',
            text: `[!] Доступные предметы: ${kb.subjects.map((s) => s.name).join(', ')}`,
          });
        }
        return;
      }

      if (cmd === 'export' || cmd === 'export-cli') {
        downloadCliScript();
        return;
      }

      if (cmd === 'open') {
        const foundLesson = kb.lessons.find((l) => l.id.includes(arg) || l.slug.includes(arg));
        if (foundLesson) {
          openLesson(foundLesson);
          return;
        }
        const foundTask = kb.tasks.find((t) => t.id.includes(arg));
        if (foundTask) {
          openTask(foundTask);
          return;
        }
        appendEntry({
          id: createEntryId(),
          kind: 'info',
          tone: 'red',
          text: `[!] Запись "${arg}" не найдена. Введите ls для просмотра базы.`,
        });
        return;
      }

      if (cmd === 'learn!' || cmd === 'new') {
        await handleLearnTopic(arg, true);
        return;
      }

      if (cmd === 'learn') {
        await handleLearnTopic(arg, false);
        return;
      }

      if (cmd === 'task' || cmd === 'task!') {
        const forceNew = cmd === 'task!';
        const subParts = arg.split(/\s+/);
        if (subParts[0]?.toLowerCase() === 'output') {
          await handleRequestTask(subParts.slice(1).join(' '), 'predict_output', { forceNew });
          return;
        }
        if (subParts[0]?.toLowerCase() === 'fill') {
          await handleRequestTask(subParts.slice(1).join(' '), 'fill_code', { forceNew });
          return;
        }
        await handleRequestTask(arg, 'fill_code', { forceNew });
        return;
      }

      await handleLearnTopic(trimmed, false);
    },
    [
      appendEntry,
      downloadCliScript,
      effectiveSubjectId,
      handleLearnTopic,
      handleRequestTask,
      kb,
      openLesson,
      openTask,
      switchView,
    ]
  );

  const submitConsolePrompt = useCallback(async () => {
    if (!inputValue.trim() || isBusy) return;
    const text = inputValue;
    setInputValue('');
    await executeCommand(text);
  }, [executeCommand, inputValue, isBusy]);

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await submitConsolePrompt();
  };

  const handleShellHistoryArrow = useCallback(
    (dir: 'up' | 'down'): boolean => {
      if (history.length === 0) return false;
      if (dir === 'up') {
        const nextIdx = Math.min(historyIdx + 1, history.length - 1);
        setHistoryIdx(nextIdx);
        setInputValue(history[nextIdx]);
        return true;
      }
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInputValue('');
        return true;
      }
      const nextIdx = historyIdx - 1;
      setHistoryIdx(nextIdx);
      setInputValue(history[nextIdx]);
      return true;
    },
    [history, historyIdx]
  );

  // ==================== RENDER ====================
  if (authLoading) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center bg-black text-slate-200 font-mono p-4">
        <div className="text-cyan-300 text-xs sm:text-[13px]">
          <AsciiSpinner />
          Загрузка локальной базы курсов...
        </div>
      </div>
    );
  }

  return (
    <div id="neuroshell-workspace" className="h-dvh w-screen flex flex-col bg-black text-slate-200 font-mono overflow-hidden">
      {/* Main Full-Viewport Linux Console Buffer */}
      <main
        ref={screenRef}
        onClick={() => {
          if (view === 'console') inputRef.current?.focus();
        }}
        className="flex-1 overflow-y-auto term-scroll p-3 sm:p-4 bg-black"
      >
        <div className="max-w-[110ch] mx-auto">
          {isSettingsSubView && (
            <div className="mb-3 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  <FooterNavButton
                    navId="settings-tab-hub"
                    label="[<- Меню настроек]"
                    onClick={() => {
                      applyThemeToDocument(userTheme);
                      switchView('settings');
                    }}
                  />
                  <FooterNavButton
                    navId="settings-tab-theme"
                    label="[Тема оформления]"
                    active={view === 'theme'}
                    tone="purple"
                    onClick={() => switchView('theme')}
                  />
                  <FooterNavButton
                    navId="settings-tab-offline"
                    label={`[Синхронизация и БД${pendingOps.length > 0 || hasLocalCourseEdits ? '*' : ''}]`}
                    active={view === 'offline'}
                    tone={pendingOps.length > 0 || hasLocalCourseEdits || !isOnline ? 'amber' : 'cyan'}
                    onClick={() => switchView('offline')}
                  />
                  <FooterNavButton
                    navId="settings-tab-accounts"
                    label="[Кабинет]"
                    active={view === 'accounts'}
                    tone="amber"
                    onClick={() => switchView('accounts')}
                  />
                  <FooterNavButton
                    navId="settings-tab-menu"
                    label="[Нейросеть ИИ]"
                    active={view === 'menu'}
                    tone="emerald"
                    onClick={() => switchView('menu')}
                  />
                  {isAdmin && (
                    <FooterNavButton
                      navId="settings-tab-course-studio"
                      label="[Курсы]"
                      active={view === 'course_studio'}
                      tone="purple"
                      onClick={() => switchView('course_studio')}
                    />
                  )}
                </div>
                <FooterNavButton
                  navId="settings-tab-back"
                  label="[Закрыть]"
                  onClick={() => {
                    applyThemeToDocument(userTheme);
                    switchView(lastContentView);
                  }}
                />
              </div>
              <AsciiDivider tone="slate" edge="+" />
            </div>
          )}
          {cloudError && (isSettingsView || !currentAccount) && (
            <div className="mb-3 text-rose-400 text-xs">
              [!] {cloudError}
            </div>
          )}
          {view === 'settings' && currentAccount ? (
            <div className="space-y-4 font-mono text-xs sm:text-[13px] leading-relaxed">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => switchView(lastContentView)}
                  className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1.5 py-0.5 cursor-pointer"
                >
                  &lt;- Вернуться к обучению
                </button>
                <span className="text-emerald-400 font-bold">
                  {currentAccount.name} [{isAdmin ? 'Админ' : 'Пользователь'}]
                </span>
              </div>

              <h1 className="text-sm sm:text-base font-bold text-slate-100">
                МЕНЮ НАСТРОЕК
              </h1>

              <div className="space-y-1">
                <button
                  type="button"
                  data-nav-autofocus="true"
                  onClick={() => switchView('theme')}
                  className="w-full text-left px-2 py-1.5 bg-[#070b10] hover:bg-[#0c141d] flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="text-slate-100 font-bold">
                    1. [ Тема и цвета оформления ]
                  </span>
                  <span className="text-slate-400 text-xs">
                    {THEME_PRESETS.find((p) => p.id === userTheme.presetId)?.label || 'Своя палитра'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => switchView('offline')}
                  className="w-full text-left px-2 py-1.5 bg-[#070b10] hover:bg-[#0c141d] flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="text-slate-100 font-bold">
                    2. [ Синхронизация с БД и офлайн-кэш ]
                  </span>
                  <span className="text-slate-400 text-xs">
                    {isOnline ? (isOfflineMode ? 'Офлайн-кэш' : 'Онлайн') : 'Нет сети'}
                    {pendingOps.length > 0 ? ` · очередь: ${pendingOps.length}` : ''}
                    {hasLocalCourseEdits ? ' · есть правки курсов' : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => switchView('accounts')}
                  className="w-full text-left px-2 py-1.5 bg-[#070b10] hover:bg-[#0c141d] flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="text-slate-100 font-bold">
                    3. [ Личный кабинет и учётные записи ]
                  </span>
                  <span className="text-slate-400 text-xs">
                    {currentAccount.name}
                    {firebaseUser?.email ? ` · ${firebaseUser.email}` : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => switchView('menu')}
                  className="w-full text-left px-2 py-1.5 bg-[#070b10] hover:bg-[#0c141d] flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="text-slate-100 font-bold">
                    4. [ Настройка нейросети (Gemini / Groq / LLM) ]
                  </span>
                  <span className="text-slate-400 text-xs">
                    Провайдер: {connection.provider}
                  </span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => switchView('course_studio')}
                    className="w-full text-left px-2 py-1.5 bg-[#070b10] hover:bg-[#0c141d] flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="text-slate-100 font-bold">
                      5. [ Доработка и управление курсами ]
                    </span>
                    <span className="text-slate-400 text-xs">
                      Редактор предметов, тем и назначений
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => switchView('console')}
                  className="w-full text-left px-2 py-1.5 bg-[#070b10] hover:bg-[#0c141d] flex flex-wrap items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="text-slate-100 font-bold">
                    {isAdmin ? '6.' : '5.'} [ Интерактивная консоль ]
                  </span>
                  <span className="text-slate-400 text-xs">
                    Командная строка терминала
                  </span>
                </button>
              </div>

              <AsciiDivider tone="slate" edge="+" />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={syncing || pushingCourses || !isOnline}
                  onClick={() => void syncWithCloud()}
                  className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
                >
                  {syncing ? '[ Синхронизация... ]' : '[ Синхронизировать с БД ]'}
                </button>
                <button
                  type="button"
                  disabled={pushingCourses || syncing || !isOnline}
                  onClick={() => void handlePushCoursesToCloud()}
                  className={`font-bold px-2.5 py-1 disabled:opacity-40 cursor-pointer ${
                    hasLocalCourseEdits
                      ? 'bg-amber-400 text-black hover:bg-amber-300'
                      : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                  }`}
                >
                  {pushingCourses
                    ? '[ Отправка... ]'
                    : hasLocalCourseEdits
                      ? '[ Отправить в удалённую БД* ]'
                      : '[ Отправить в удалённую БД ]'}
                </button>
              </div>

              {(syncMessage || syncError) && (
                <div className={syncError ? 'text-rose-400' : 'text-emerald-400'}>
                  {syncError ? `[!] ${syncError}` : `[+] ${syncMessage}`}
                </div>
              )}
            </div>
          ) : view === 'offline' ? (
            <OfflineSyncPanel
              isOnline={isOnline}
              isOfflineMode={isOfflineMode}
              hasCloudAuth={Boolean(firebaseUser?.uid && firebaseUser?.emailVerified)}
              cloudEmail={firebaseUser?.email}
              catalog={catalog.subjects.length > 0 ? catalog : kb}
              courseworkCount={courseworks.length}
              pendingCount={pendingOps.length}
              hasLocalCourseEdits={hasLocalCourseEdits}
              lastSyncedAt={lastSyncedAt}
              syncing={syncing}
              pushingCourses={pushingCourses}
              syncMessage={syncMessage}
              syncError={syncError}
              onSyncNow={syncWithCloud}
              onPushCoursesToCloud={handlePushCoursesToCloud}
              onExportBundle={() => void handleExportBundle()}
              onImportBundle={handleImportBundle}
              onDownloadCli={downloadCliScript}
              onConnectCloud={
                !firebaseUser?.uid ? () => void handleConnectGoogle() : undefined
              }
              onBack={() => switchView(currentAccount ? 'settings' : 'accounts')}
            />
          ) : view === 'accounts' || !currentAccount ? (
            <AccountsScreen
              initialized={authInitialized}
              currentAccount={currentAccount}
              accounts={accounts}
              catalogSubjects={isAdmin ? catalog.subjects : undefined}
              cloudEmail={firebaseUser?.email}
              onDisconnectCloud={firebaseUser ? handleDisconnectCloud : undefined}
              onOpenTheme={currentAccount ? () => switchView('theme') : undefined}
              onOpenSync={() => switchView('offline')}
              onSyncNow={() => void syncWithCloud()}
              syncing={syncing}
              onRegister={handleRegisterAccount}
              onLogin={handleLoginAccount}
              onLogout={handleLogoutAccount}
              onRequestDeleteAccount={(acc) => {
                setDeleteError(null);
                setPendingDelete({
                  kind: 'account',
                  id: acc.id,
                  title: 'УДАЛЕНИЕ УЧЁТНОЙ ЗАПИСИ',
                  description: `Удалить учётную запись «${acc.name}» и её личный прогресс? Для подтверждения введите пароль администратора.`,
                });
              }}
              onOpenCourseStudio={
                isAdmin ? () => switchView('course_studio') : undefined
              }
              onContinue={
                currentAccount
                  ? () => {
                      setTuiSubScreen('subjects_menu');
                      switchView('tui_menu');
                    }
                  : undefined
              }
            />
          ) : view === 'course_studio' && isAdmin ? (
            <AdminCourseStudio
              accounts={accounts}
              connection={connection}
              hasLocalCourseEdits={hasLocalCourseEdits}
              pushingCourses={pushingCourses}
              syncMessage={syncMessage}
              syncError={syncError}
              apiFetch={studioApiFetch}
              onUpdatedCatalog={(nextCatalog, nextAccounts) => {
                const normCatalog = normalizeKnowledgeBase(nextCatalog);
                setCatalog(normCatalog);
                if (nextAccounts) {
                  setAccounts(nextAccounts);
                  const nextMe = nextAccounts.find((a) => a.id === currentAccount.id);
                  if (nextMe) {
                    setCurrentAccount(nextMe);
                    rebuildStudentKbLocal(normCatalog, nextMe);
                    return;
                  }
                }
                rebuildStudentKbLocal(normCatalog);
              }}
              onPushCoursesToCloud={handlePushCoursesToCloud}
              onRequestDeleteSharedItem={(params) => {
                setDeleteError(null);
                setPendingDelete({
                  kind: params.kind,
                  id: params.id,
                  sharedCatalog: true,
                  title: params.title,
                  description: params.description,
                  onAfterDelete: params.onAfterDelete,
                });
              }}
              onBack={() => switchView('settings')}
            />
          ) : view === 'courseworks' ? (
            <CourseworksPane
              currentAccount={currentAccount}
              accounts={accounts}
              subjects={kb.subjects.length > 0 ? kb.subjects : catalog.subjects}
              courseworks={courseworks}
              loading={courseworksLoading}
              onCreateCoursework={handleCreateCoursework}
              onSaveCoursework={handleSaveCoursework}
              onReviewCoursework={isAdmin ? handleReviewCoursework : undefined}
              onDeleteCoursework={handleDeleteCoursework}
              onAiReviewCoursework={handleAiReviewCoursework}
              onBack={() => {
                setTuiSubScreen('subjects_menu');
                switchView('tui_menu');
              }}
            />
          ) : view === 'theme' ? (
            <ThemeCustomizer
              currentAccount={currentAccount}
              theme={userTheme}
              onPreviewTheme={(nextTheme) => applyThemeToDocument(nextTheme)}
              onSaveTheme={handleSaveUserTheme}
              onBack={() => {
                applyThemeToDocument(userTheme);
                switchView('settings');
              }}
            />
          ) : view === 'tui_menu' ? (
            <TuiInteractiveMenu
              kb={kb}
              selectedSubjectId={effectiveSubjectId}
              activeLessonId={activeLessonId}
              currentAccount={currentAccount}
              isBusy={isBusy}
              subScreen={tuiSubScreen}
              redrawTick={redrawTick}
              activeDraftKind={tuiDraftKind}
              onChangeActiveDraftKind={setTuiDraftKind}
              onChangeSubScreen={(sub) => {
                setHoveredDeleteTarget(null);
                setTuiDraftKind(null);
                setRedrawTick((t) => t + 1);
                setTuiSubScreen(sub);
              }}
              onSelectSubject={(subjId) => {
                setHoveredDeleteTarget(null);
                setSelectedSubjectId(subjId);
                setTuiSubScreen('topics_menu');
                setRedrawTick((t) => t + 1);
              }}
              onSelectTopic={(lesson) => {
                setHoveredDeleteTarget(null);
                setActiveLessonId(lesson.id);
                setSelectedSubjectId(lesson.subject);
                setTuiSubScreen('topic_menu');
                setRedrawTick((t) => t + 1);
              }}
              onOpenTheory={openLesson}
              onOpenTask={openTask}
              onOpenAccounts={() => switchView('accounts')}
              onHoverDeleteTarget={setHoveredDeleteTarget}
              onRequestDeleteSubject={requestDeleteSubject}
              onRequestDeleteLesson={requestDeleteLesson}
              onRequestDeleteTask={requestDeleteTask}
              onProposeSubjects={handleProposeSubjects}
              onApproveSubjects={handleApproveSubjects}
              onProposeTopics={handleProposeTopics}
              onApproveTopics={handleApproveTopics}
              onProposeTasks={handleProposeTasks}
              onApproveTasks={handleApproveTasks}
            />
          ) : view === 'menu' ? (
            <ConnectionMenu
              settings={connection}
              providers={providers}
              onSaveSettings={handleSaveConnection}
              onTestConnection={handleTestConnection}
              onClose={() => switchView('settings')}
            />
          ) : view === 'lesson' && activeLesson ? (
            <LessonPane
              key={activeLesson.id}
              lesson={activeLesson}
              courseLessons={courseLessonsForActiveLesson}
              subjects={kb.subjects}
              relatedTasks={relatedTasksForActiveLesson}
              previousLesson={previousLesson}
              isBusy={isBusy}
              isMaterializing={materializingLessonId === activeLesson.id}
              materializeError={lessonMaterializeError}
              isAskingQuestion={askingTheoryQuestion}
              askQuestionError={askTheoryError}
              isAdmin={isAdmin}
              onRetryMaterialize={() => void materializeLesson(activeLesson.id)}
              onBackToConsole={() => {
                setHoveredDeleteTarget(null);
                setLessonHistoryIds([]);
                setAskTheoryError(null);
                setTuiSubScreen('topic_menu');
                switchView('tui_menu');
              }}
              onBackToPreviousLesson={previousLesson ? handleBackToPreviousLesson : undefined}
              onFollowTheoryLink={handleFollowTheoryLink}
              onAskTheoryQuestion={handleAskTheoryQuestion}
              onOpenTask={openTask}
              onChangeLessonProgress={handleChangeLessonProgress}
              onHoverDeleteTask={(task) =>
                setHoveredDeleteTarget(task ? { kind: 'task', task } : null)
              }
              onRequestDeleteTask={requestDeleteTask}
              onProposeTasks={
                isAdmin ? (opts) => handleProposeTasks(activeLesson.id, opts) : undefined
              }
              onApproveTasks={
                isAdmin ? (items) => handleApproveTasks(activeLesson.id, items) : undefined
              }
            />
          ) : view === 'task' && activeTask ? (
            <TaskPane
              key={activeTask.id}
              task={activeTask}
              subjects={kb.subjects}
              isBusy={isBusy}
              isMaterializing={materializingTaskId === activeTask.id}
              materializeError={taskMaterializeError}
              onRetryMaterialize={() => void materializeTask(activeTask.id)}
              onBackToConsole={() => {
                setHoveredDeleteTarget(null);
                setTuiSubScreen(activeTopicLesson ? 'topic_menu' : 'topics_menu');
                switchView('tui_menu');
              }}
              onSubmitSolution={handleSubmitSolution}
            />
          ) : (
            <ConsoleStream
              entries={entries}
              subjects={kb.subjects}
              isBusy={isBusy}
              onOpenLesson={openLesson}
              onOpenTask={openTask}
              onForceGenerateLesson={(topic) => handleLearnTopic(topic, true)}
              onRunCommand={(cmd) => {
                executeCommand(cmd);
              }}
            />
          )}
        </div>
      </main>

      {/* Shell Command Line Prompt (active in console shell mode) */}
      {currentAccount && view === 'console' && (
        <form
          onSubmit={handleFormSubmit}
          className="bg-black px-3 sm:px-4 pb-1.5"
        >
          <div className="max-w-[110ch] mx-auto space-y-1">
            <AsciiDivider tone="slate" edge="+" />
            <div className="flex items-center gap-1.5 text-xs sm:text-[13px]">
              <span className="text-emerald-400 shrink-0">[{currentAccount.name}]</span>
              <AsciiInput
                externalRef={inputRef}
                navId="shell-command-input"
                autoFocusNav={true}
                prefix="~$"
                value={inputValue}
                disabled={isBusy}
                onChange={setInputValue}
                onSubmit={() => void submitConsolePrompt()}
                onArrowHistory={handleShellHistoryArrow}
                placeholder="Введите тему или команду (help / ls / menu / tui / cw / theme)..."
                tone="cyan"
              />
              <button
                type="submit"
                disabled={isBusy || !inputValue.trim()}
                className="bg-cyan-400 text-black font-bold px-2 py-0.5 hover:bg-cyan-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                [Enter]
              </button>
            </div>
          </div>
        </form>
      )}

      {/* On-demand Mobile Touch Emulator (hidden by default on desktop) */}
      <VirtualKeypad visible={showKeypad} onPressKey={handleVirtualKey} />

      {/* Minimal Bottom Navigation Bar */}
      {currentAccount && (
        <footer className="bg-black px-2 pb-1.5 font-mono text-[11px] sm:text-xs select-text overflow-x-auto term-scroll">
          <div className="max-w-[110ch] mx-auto space-y-1">
            <AsciiDivider tone="slate" edge="+" />
            <div className="flex items-center justify-between gap-2 whitespace-nowrap">
              <div className="flex items-center gap-1">
                <FooterNavButton
                  navId="footer-subjects"
                  label="[Предметы]"
                  active={view === 'tui_menu' && tuiSubScreen === 'subjects_menu'}
                  onClick={() => activateFooterAction('subjects')}
                />
                <FooterNavButton
                  navId="footer-topics"
                  label="[Темы]"
                  active={view === 'lesson' || view === 'task' || (view === 'tui_menu' && tuiSubScreen === 'topics_menu')}
                  onClick={() => activateFooterAction('topics')}
                />
                <FooterNavButton
                  navId="footer-courseworks"
                  label="[Курсовые]"
                  active={view === 'courseworks'}
                  tone="emerald"
                  onClick={() => activateFooterAction('courseworks')}
                />
                <FooterNavButton
                  navId="footer-settings"
                  label={`[Настройки${pendingOps.length > 0 || hasLocalCourseEdits ? '*' : ''}]`}
                  active={isSettingsView}
                  tone={pendingOps.length > 0 || hasLocalCourseEdits ? 'amber' : 'cyan'}
                  onClick={() => activateFooterAction('settings')}
                />
              </div>

              <FooterNavButton
                navId="footer-keypad"
                label="[Кнопки]"
                active={showKeypad}
                tone="amber"
                onClick={() => activateFooterAction('keypad')}
              />
            </div>
          </div>
        </footer>
      )}

      {pendingDelete && (
        <PasswordPromptModal
          title={pendingDelete.title}
          description={pendingDelete.description}
          isBusy={deleteBusy}
          error={deleteError}
          onConfirm={handleConfirmDelete}
          onCancel={() => {
            if (!deleteBusy) {
              setPendingDelete(null);
              setDeleteError(null);
            }
          }}
        />
      )}

      {courseConflict && (
        <CourseConflictModal
          reason={courseConflict.reason}
          conflicts={courseConflict.conflicts}
          localCount={{
            subjects: courseConflict.localCatalog.subjects.length,
            lessons: courseConflict.localCatalog.lessons.length,
            tasks: courseConflict.localCatalog.tasks.length,
          }}
          remoteCount={{
            subjects: courseConflict.remoteCatalog.subjects.length,
            lessons: courseConflict.remoteCatalog.lessons.length,
            tasks: courseConflict.remoteCatalog.tasks.length,
          }}
          busy={conflictResolving}
          error={conflictError}
          onForcePushLocal={handleResolveConflictForcePushLocal}
          onRollbackToRemote={handleResolveConflictRollbackToRemote}
          onCancel={() => {
            if (!conflictResolving) {
              setCourseConflict(null);
              setConflictError(null);
            }
          }}
        />
      )}
    </div>
  );
}
