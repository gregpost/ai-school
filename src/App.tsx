import { onAuthStateChanged, type User } from 'firebase/auth';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AccountsScreen } from './components/AccountsScreen';
import { toShortMenuTitle } from './components/AdaptiveMenuLabel';
import { AdminCourseStudio } from './components/AdminCourseStudio';
import { AsciiBoxBottom, AsciiBoxTop, AsciiDivider, AsciiSpinner } from './components/AsciiBox';
import { ConnectionMenu } from './components/ConnectionMenu';
import { ConsoleStream, type ConsoleEntry } from './components/ConsoleStream';
import type { DraftKind } from './components/CourseDraftBuilder';
import { CourseworksPane } from './components/CourseworksPane';
import { LessonPane } from './components/LessonPane';
import { PasswordPromptModal } from './components/PasswordPromptModal';
import { TaskPane } from './components/TaskPane';
import { ThemeCustomizer } from './components/ThemeCustomizer';
import {
  TuiInteractiveMenu,
  type HoverDeleteTarget,
  type TuiFocusZone,
  type TuiSubScreen,
} from './components/TuiInteractiveMenu';
import { VirtualKeypad, type VirtualKey } from './components/VirtualKeypad';
import { auth, getFirebaseIdToken, signInWithGoogle, signOutGoogle } from './firebase';
import {
  addCoursesToFirestore,
  createCourseworkInFirestore,
  deleteAccountFromFirestore,
  deleteCourseFromFirestore,
  deleteCourseworkFromFirestore,
  deleteTaskFromFirestore,
  deleteTopicFromFirestore,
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
  updateMaterializedTaskInFirestore,
  updateMaterializedTopicInFirestore,
  updateStudentAssignmentsInFirestore,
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
import { applyThemeToDocument, createDefaultTheme } from './themes';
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
  CourseworkProject,
  CourseworkStatus,
  KnowledgeBase,
  LearnerMode,
  Lesson,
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

const DEFAULT_CONN: ConnectionSettings = {
  provider: 'gemini',
  groqModel: 'llama-3.3-70b-versatile',
  customBaseUrl: 'http://127.0.0.1:11434/v1',
  customModel: 'qwen2.5-coder:7b',
  customDialect: 'openai',
  responseSpeed: 'fast',
};

const PROVIDERS_ORDER: ProviderId[] = ['gemini', 'groq', 'custom'];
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
  const [firebaseReady, setFirebaseReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudConnecting, setCloudConnecting] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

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
  const [tuiZone, setTuiZone] = useState<TuiFocusZone>('list');
  const [tuiIndex, setTuiIndex] = useState<number>(0);
  const [tuiDraftKind, setTuiDraftKind] = useState<DraftKind | null>(null);
  const [builderNavIndex, setBuilderNavIndex] = useState<number>(0);
  const [builderNavCount, setBuilderNavCount] = useState<number>(0);
  const [footerIndex, setFooterIndex] = useState<number>(0);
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
      nextView === 'menu' &&
      prev !== 'menu' &&
      prev !== 'accounts' &&
      prev !== 'course_studio' &&
      prev !== 'courseworks' &&
      prev !== 'theme'
    ) {
      setLastContentView(prev);
    } else if (
      nextView !== 'menu' &&
      nextView !== 'accounts' &&
      nextView !== 'course_studio' &&
      nextView !== 'courseworks' &&
      nextView !== 'theme'
    ) {
      setLastContentView(nextView);
    }
    setHoveredDeleteTarget(null);
    setTuiDraftKind(null);
    setTuiZone('list');
    setBuilderNavIndex(0);
    setView(nextView);
    if (screenRef.current) {
      screenRef.current.scrollTop = 0;
    }
  }, []);

  const refreshCurrentKb = useCallback(
    async (accountOverride?: AccountProfile | null) => {
      const uid = firebaseUser?.uid;
      const target = accountOverride ?? currentAccount;
      if (!uid || !target) return null;
      const { catalog: freshCatalog, kb: freshKb } = await loadStudentKnowledgeBase(uid, target);
      const normalizedCatalog = normalizeKnowledgeBase(freshCatalog);
      const normalizedKb = normalizeKnowledgeBase(freshKb);
      setCatalog(normalizedCatalog);
      setKb(normalizedKb);
      return normalizedKb;
    },
    [currentAccount, firebaseUser?.uid]
  );

  const loadAccountWorkspace = useCallback(
    async (uid: string, account: AccountProfile) => {
      const { catalog: freshCatalog, kb: freshKb } = await loadStudentKnowledgeBase(uid, account);
      const normalizedCatalog = normalizeKnowledgeBase(freshCatalog);
      const normalizedKb = normalizeKnowledgeBase(freshKb);
      setCatalog(normalizedCatalog);
      setKb(normalizedKb);
      setSelectedSubjectId(normalizedKb.subjects[0]?.id || '');
      setActiveLessonId(undefined);
      setLessonHistoryIds([]);
      setAskTheoryError(null);
      setActiveTaskId(undefined);
      setEntries([{ id: createEntryId(), kind: 'banner' }]);
      setTuiZone(normalizedKb.subjects.length > 0 ? 'list' : account.role === 'admin' ? 'builder' : 'footer');
      setTuiIndex(0);
      setBuilderNavIndex(0);
      setTuiSubScreen('subjects_menu');

      const theme = await loadThemeForAccountFromFirestore(uid, account.id);
      setUserTheme(theme);
      applyThemeToDocument(theme);

      setCourseworksLoading(true);
      try {
        const loadedCw = await loadCourseworksFromFirestore(
          uid,
          account.role === 'admin' ? undefined : account.id
        );
        setCourseworks(loadedCw);
      } finally {
        setCourseworksLoading(false);
      }

      switchView('tui_menu');
    },
    [switchView]
  );

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseReady(true);
    });
    return () => unsub();
  }, []);

  // Load workspace from Firestore once Firebase user is verified
  useEffect(() => {
    if (!firebaseReady) return;
    let cancelled = false;

    async function bootstrapWorkspace() {
      if (!firebaseUser) {
        setAuthLoading(false);
        setCurrentAccount(null);
        setAccounts([]);
        setCatalog(createEmptyKnowledgeBase());
        setKb(createEmptyKnowledgeBase());
        setCourseworks([]);
        const def = createDefaultTheme('');
        setUserTheme(def);
        applyThemeToDocument(def);
        setView('accounts');
        return;
      }

      if (!firebaseUser.emailVerified) {
        setCloudError('Почта Google-аккаунта не подтверждена.');
        setAuthLoading(false);
        return;
      }

      setAuthLoading(true);
      setCloudError(null);
      try {
        const uid = firebaseUser.uid;
        const wsState = await ensureWorkspaceDoc(uid, firebaseUser.email);
        if (cancelled) return;

        const [provData, loadedAccounts, loadedCatalog, cloudConn] = await Promise.all([
          apiJsonFetch<{ providers: ProviderInfo[]; connection?: ConnectionSettings }>('/api/providers').catch(
            () => ({ providers: [] as ProviderInfo[], connection: undefined })
          ),
          loadAccountsFromFirestore(uid),
          loadCatalogFromFirestore(uid),
          loadConnectionFromFirestore(uid),
        ]);

        if (cancelled) return;

        setProviders(Array.isArray(provData.providers) ? provData.providers : []);
        if (cloudConn) {
          const norm = normalizeConnectionSettings(cloudConn);
          setConnection(norm);
          persistConnectionLocal(norm);
        } else if (provData.connection && !localStorage.getItem(CONN_STORAGE_KEY)) {
          const norm = normalizeConnectionSettings(provData.connection);
          setConnection(norm);
          persistConnectionLocal(norm);
        }

        setAccounts(loadedAccounts);
        setAuthInitialized(loadedAccounts.length > 0);
        setCatalog(normalizeKnowledgeBase(loadedCatalog));

        const matchedAccount = wsState.activeAccountId
          ? loadedAccounts.find((a) => a.id === wsState.activeAccountId) || null
          : null;

        if (matchedAccount) {
          setCurrentAccount(matchedAccount);
          await loadAccountWorkspace(uid, matchedAccount);
        } else {
          setCurrentAccount(null);
          const def = createDefaultTheme('');
          setUserTheme(def);
          applyThemeToDocument(def);
          setView('accounts');
        }
      } catch (err) {
        if (!cancelled) {
          setCloudError(err instanceof Error ? err.message : 'Не удалось подключиться к облачной базе Firestore');
        }
      } finally {
        if (!cancelled) {
          setAuthLoading(false);
        }
      }
    }

    void bootstrapWorkspace();
    return () => {
      cancelled = true;
    };
  }, [firebaseReady, firebaseUser, loadAccountWorkspace, persistConnectionLocal]);

  const handleConnectGoogle = useCallback(async () => {
    setCloudConnecting(true);
    setCloudError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Ошибка входа через Google');
    } finally {
      setCloudConnecting(false);
    }
  }, []);

  const handleDisconnectCloud = useCallback(async () => {
    try {
      await signOutGoogle();
    } catch {
      // ignore
    }
    setCurrentAccount(null);
    setAccounts([]);
    setCatalog(createEmptyKnowledgeBase());
    setKb(createEmptyKnowledgeBase());
    setCourseworks([]);
    const def = createDefaultTheme('');
    setUserTheme(def);
    applyThemeToDocument(def);
    setView('accounts');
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

  const materializeLesson = useCallback(
    async (lessonId: string) => {
      const uid = firebaseUser?.uid;
      if (!uid) return;
      const targetLesson =
        kb.lessons.find((l) => l.id === lessonId) ||
        catalog.lessons.find((l) => l.id === lessonId);
      if (!targetLesson) return;

      const subj =
        kb.subjects.find((s) => s.id === targetLesson.subject) ||
        catalog.subjects.find((s) => s.id === targetLesson.subject);

      const courseLessons = kb.lessons
        .filter((l) => l.subject === targetLesson.subject && l.id !== targetLesson.id)
        .slice(0, 30)
        .map((l) => ({
          id: l.id,
          title: l.title,
          shortTitle: l.shortTitle,
          topic: l.topic,
        }));

      setMaterializingLessonId(lessonId);
      setLessonMaterializeError(null);
      try {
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
        await updateMaterializedTopicInFirestore(uid, updatedLesson);

        setKb((prev) => ({
          ...prev,
          lessons: prev.lessons.map((l) => (l.id === lessonId ? updatedLesson : l)),
        }));
        setCatalog((prev) => ({
          ...prev,
          lessons: prev.lessons.map((l) => (l.id === lessonId ? updatedLesson : l)),
        }));
      } catch (err) {
        setLessonMaterializeError(
          err instanceof Error ? err.message : 'Не удалось сгенерировать материал темы'
        );
      } finally {
        setMaterializingLessonId((curr) => (curr === lessonId ? null : curr));
      }
    },
    [catalog.lessons, catalog.subjects, connection, firebaseUser?.uid, kb.lessons, kb.subjects]
  );

  const materializeTask = useCallback(
    async (taskId: string) => {
      const uid = firebaseUser?.uid;
      if (!uid) return;
      const targetTask =
        kb.tasks.find((t) => t.id === taskId) ||
        catalog.tasks.find((t) => t.id === taskId);
      if (!targetTask) return;

      const subj =
        kb.subjects.find((s) => s.id === targetTask.subject) ||
        catalog.subjects.find((s) => s.id === targetTask.subject);

      setMaterializingTaskId(taskId);
      setTaskMaterializeError(null);
      try {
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
        await updateMaterializedTaskInFirestore(uid, updatedTask);

        setKb((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === taskId ? updatedTask : t)),
        }));
        setCatalog((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === taskId ? updatedTask : t)),
        }));
      } catch (err) {
        setTaskMaterializeError(
          err instanceof Error ? err.message : 'Не удалось сгенерировать задачу'
        );
      } finally {
        setMaterializingTaskId((curr) => (curr === taskId ? null : curr));
      }
    },
    [catalog.subjects, catalog.tasks, connection, firebaseUser?.uid, kb.subjects, kb.tasks]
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
      const uid = firebaseUser?.uid;
      if (!uid) throw new Error('Сначала подключите Google-аккаунт для облачной базы данных.');
      if (payload.password !== payload.confirmPassword) {
        throw new Error('Пароли не совпадают.');
      }
      const { account, accounts: nextAccounts } = await registerAccountInFirestore(
        uid,
        firebaseUser.email,
        {
          name: payload.name,
          password: payload.password,
          role: payload.role,
          assignedSubjectIds: payload.assignedSubjectIds,
        }
      );
      setAuthInitialized(true);
      setCurrentAccount(account);
      setAccounts(nextAccounts);
      await loadAccountWorkspace(uid, account);
    },
    [firebaseUser, loadAccountWorkspace]
  );

  const handleLoginAccount = useCallback(
    async (payload: { accountId: string; password: string }) => {
      const uid = firebaseUser?.uid;
      if (!uid) throw new Error('Сначала подключите Google-аккаунт для облачной базы данных.');
      const { account, accounts: nextAccounts } = await loginAccountInFirestore(
        uid,
        payload.accountId,
        payload.password
      );
      setAuthInitialized(true);
      setCurrentAccount(account);
      setAccounts(nextAccounts);
      await loadAccountWorkspace(uid, account);
    },
    [firebaseUser?.uid, loadAccountWorkspace]
  );

  const handleLogoutAccount = useCallback(async () => {
    const uid = firebaseUser?.uid;
    if (uid) {
      try {
        await setWorkspaceActiveAccount(uid, '');
      } catch {
        // ignore network error on logout
      }
    }
    setCurrentAccount(null);
    setKb(createEmptyKnowledgeBase());
    setCourseworks([]);
    setActiveLessonId(undefined);
    setLessonHistoryIds([]);
    setAskTheoryError(null);
    setActiveTaskId(undefined);
    setEntries([{ id: createEntryId(), kind: 'banner' }]);
    const def = createDefaultTheme('');
    setUserTheme(def);
    applyThemeToDocument(def);
    switchView('accounts');
  }, [firebaseUser?.uid, switchView]);

  const handleProposeSubjects = useCallback(
    async (opts: {
      requestText?: string;
      isStandard?: boolean;
      refinePrompt?: string;
      previousItems?: SubjectDraft[];
      courseMode?: LearnerMode;
    }) => {
      if (!currentAccount) return [];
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
    [catalog.subjects, connection, currentAccount]
  );

  const handleApproveSubjects = useCallback(
    async (items: SubjectDraft[]) => {
      const uid = firebaseUser?.uid;
      if (!uid || !currentAccount) return;
      const newSubjects = buildSubjectDefinitionsFromDrafts(items, catalog.subjects.length);
      if (newSubjects.length === 0) return;

      const assignTargets = Array.from(
        new Set([
          currentAccount.id,
          ...accounts.filter((a) => a.role === 'admin').map((a) => a.id),
        ])
      );
      const res = await addCoursesToFirestore(uid, newSubjects, assignTargets);
      setCatalog(normalizeKnowledgeBase(res.catalog));
      setAccounts(res.accounts);
      const updatedMe = res.accounts.find((a) => a.id === currentAccount.id) || currentAccount;
      setCurrentAccount(updatedMe);
      await refreshCurrentKb(updatedMe);
    },
    [accounts, catalog.subjects.length, currentAccount, firebaseUser?.uid, refreshCurrentKb]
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
    [catalog.lessons, catalog.subjects, connection, currentAccount, kb.subjects]
  );

  const handleApproveTopics = useCallback(
    async (subjectId: SubjectId, items: TopicDraft[]) => {
      const uid = firebaseUser?.uid;
      if (!uid || !currentAccount) return;
      const subj =
        catalog.subjects.find((s) => s.id === subjectId) ||
        kb.subjects.find((s) => s.id === subjectId);
      if (!subj) return;
      const newLessons = buildLessonsFromTopicDrafts(subj, items);
      if (newLessons.length === 0) return;

      const updatedCatalog = await saveTopicsToFirestore(uid, newLessons);
      setCatalog(normalizeKnowledgeBase(updatedCatalog));
      await refreshCurrentKb();
    },
    [catalog.subjects, currentAccount, firebaseUser?.uid, kb.subjects, refreshCurrentKb]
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
    [catalog.lessons, catalog.subjects, catalog.tasks, connection, currentAccount, kb.lessons, kb.subjects]
  );

  const handleApproveTasks = useCallback(
    async (lessonId: string, items: TaskDraft[]) => {
      const uid = firebaseUser?.uid;
      if (!uid || !currentAccount) return;
      const lesson =
        catalog.lessons.find((l) => l.id === lessonId) ||
        kb.lessons.find((l) => l.id === lessonId);
      if (!lesson) return;
      const subj =
        catalog.subjects.find((s) => s.id === lesson.subject) ||
        kb.subjects.find((s) => s.id === lesson.subject);
      const mode: LearnerMode = subj?.mode || lesson.mode;
      const newTasks = buildTasksFromTaskDrafts(lesson, mode, items);
      if (newTasks.length === 0) return;

      const updatedCatalog = await saveTasksToFirestore(uid, newTasks);
      setCatalog(normalizeKnowledgeBase(updatedCatalog));
      await refreshCurrentKb();
    },
    [catalog.lessons, catalog.subjects, currentAccount, firebaseUser?.uid, kb.lessons, kb.subjects, refreshCurrentKb]
  );

  // Adapter so AdminCourseStudio talks seamlessly to Firestore + server AI endpoints
  const studioApiFetch = useCallback(
    async <T,>(url: string, options?: RequestInit): Promise<T> => {
      const uid = firebaseUser?.uid;
      if (!uid) throw new Error('Облачная БД не подключена');
      const method = (options?.method || 'GET').toUpperCase();
      const body =
        typeof options?.body === 'string' && options.body
          ? (JSON.parse(options.body) as Record<string, unknown>)
          : {};

      if (url === '/api/admin/courses' && method === 'GET') {
        const freshCatalog = normalizeKnowledgeBase(await loadCatalogFromFirestore(uid));
        setCatalog(freshCatalog);
        return { catalog: freshCatalog } as T;
      }

      const studentKbMatch = url.match(/^\/api\/admin\/students\/([^/]+)\/kb$/);
      if (studentKbMatch && method === 'GET') {
        const studentId = decodeURIComponent(studentKbMatch[1]);
        const freshAccounts = await loadAccountsFromFirestore(uid);
        setAccounts(freshAccounts);
        const student = freshAccounts.find((a) => a.id === studentId);
        if (!student) throw new Error('Ученик не найден.');
        const { catalog: freshCatalog, kb: studentKb } = await loadStudentKnowledgeBase(uid, student);
        const normCatalog = normalizeKnowledgeBase(freshCatalog);
        setCatalog(normCatalog);
        return {
          student,
          assignedSubjectIds: student.assignedSubjectIds || [],
          catalog: normCatalog,
          kb: normalizeKnowledgeBase(studentKb),
        } as T;
      }

      const assignMatch = url.match(/^\/api\/admin\/students\/([^/]+)\/assignments$/);
      if (assignMatch && method === 'PUT') {
        const studentId = decodeURIComponent(assignMatch[1]);
        const nextIds = Array.isArray(body.assignedSubjectIds)
          ? body.assignedSubjectIds.map((x) => String(x))
          : [];
        const updatedAccounts = await updateStudentAssignmentsInFirestore(uid, studentId, nextIds);
        setAccounts(updatedAccounts);
        const updatedStudent = updatedAccounts.find((a) => a.id === studentId);
        if (!updatedStudent) throw new Error('Ученик не найден.');
        const { kb: studentKb } = await loadStudentKnowledgeBase(uid, updatedStudent);
        if (currentAccount && updatedStudent.id === currentAccount.id) {
          setCurrentAccount(updatedStudent);
          setKb(normalizeKnowledgeBase(studentKb));
        }
        return {
          student: updatedStudent,
          assignedSubjectIds: updatedStudent.assignedSubjectIds || [],
          kb: normalizeKnowledgeBase(studentKb),
          accounts: updatedAccounts,
        } as T;
      }

      if (url === '/api/admin/courses/subjects' && method === 'POST') {
        const drafts = Array.isArray(body.items) ? (body.items as SubjectDraft[]) : [];
        const newSubjects = buildSubjectDefinitionsFromDrafts(drafts, catalog.subjects.length);
        const targetId =
          typeof body.assignToStudentId === 'string' && body.assignToStudentId
            ? body.assignToStudentId
            : undefined;
        const assignIds = Array.from(
          new Set([
            ...(targetId ? [targetId] : []),
            ...(currentAccount ? [currentAccount.id] : []),
            ...accounts.filter((a) => a.role === 'admin').map((a) => a.id),
          ])
        );
        const res = await addCoursesToFirestore(uid, newSubjects, assignIds);
        const normCatalog = normalizeKnowledgeBase(res.catalog);
        setCatalog(normCatalog);
        setAccounts(res.accounts);
        const targetAcc = targetId ? res.accounts.find((a) => a.id === targetId) : undefined;
        return {
          catalog: normCatalog,
          accounts: res.accounts,
          assignedSubjectIds: targetAcc?.assignedSubjectIds,
        } as T;
      }

      if (url === '/api/admin/courses/topics' && method === 'POST') {
        const subjectId = String(body.subjectId || '');
        const drafts = Array.isArray(body.items) ? (body.items as TopicDraft[]) : [];
        const subj = catalog.subjects.find((s) => s.id === subjectId);
        if (!subj) throw new Error('Курс не найден в каталоге.');
        const newLessons = buildLessonsFromTopicDrafts(subj, drafts);
        const updatedCatalog = normalizeKnowledgeBase(await saveTopicsToFirestore(uid, newLessons));
        setCatalog(updatedCatalog);
        return { catalog: updatedCatalog } as T;
      }

      if (url === '/api/admin/courses/tasks' && method === 'POST') {
        const lessonId = String(body.lessonId || '');
        const drafts = Array.isArray(body.items) ? (body.items as TaskDraft[]) : [];
        const lesson = catalog.lessons.find((l) => l.id === lessonId);
        if (!lesson) throw new Error('Тема не найдена в каталоге.');
        const subj = catalog.subjects.find((s) => s.id === lesson.subject);
        const newTasks = buildTasksFromTaskDrafts(lesson, subj?.mode || lesson.mode, drafts);
        const updatedCatalog = normalizeKnowledgeBase(await saveTasksToFirestore(uid, newTasks));
        setCatalog(updatedCatalog);
        return { catalog: updatedCatalog } as T;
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
    [accounts, catalog.lessons, catalog.subjects, catalog.tasks, currentAccount, firebaseUser?.uid]
  );

  const handleSaveConnection = useCallback(
    async (next: ConnectionSettings) => {
      const normalized = normalizeConnectionSettings(next);
      setConnection(normalized);
      persistConnectionLocal(normalized);
      if (firebaseUser?.uid) {
        await saveConnectionInFirestore(firebaseUser.uid, normalized);
      }
      try {
        const data = await apiJsonFetch<{ connection: ConnectionSettings; providers: ProviderInfo[] }>(
          '/api/connection',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(normalized),
          }
        );
        if (Array.isArray(data.providers)) {
          setProviders(data.providers);
        }
      } catch {
        // Firestore persistence already succeeded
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
    [appendEntry, firebaseUser?.uid, persistConnectionLocal]
  );

  const handleTestConnection = useCallback(async (next: ConnectionSettings) => {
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
      if (!clean || !uid) return;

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

      const subj =
        kb.subjects.find((s) => s.id === targetSubjectId) ||
        catalog.subjects.find((s) => s.id === targetSubjectId);
      const courseLessons = kb.lessons
        .filter((l) => !targetSubjectId || l.subject === targetSubjectId)
        .slice(0, 30)
        .map((l) => ({
          id: l.id,
          title: l.title,
          shortTitle: l.shortTitle,
          topic: l.topic,
        }));

      setIsBusy(true);
      try {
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
          subject: targetSubjectId || data.lesson.subject || kb.subjects[0]?.id || 'python',
          mode: subj?.mode || data.lesson.mode || 'pro',
        };
        await saveTopicsToFirestore(uid, [newLesson]);
        setKb((prev) => ({
          ...prev,
          lessons: [newLesson, ...prev.lessons.filter((l) => l.id !== newLesson.id)],
        }));
        setCatalog((prev) => ({
          ...prev,
          lessons: [newLesson, ...prev.lessons.filter((l) => l.id !== newLesson.id)],
        }));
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
    [appendEntry, catalog.subjects, connection, effectiveSubjectId, firebaseUser?.uid, kb.lessons, kb.subjects, openLesson, switchView]
  );

  const handleAskTheoryQuestion = useCallback(
    async (question: string) => {
      const uid = firebaseUser?.uid;
      const clean = question.trim();
      if (!uid || !activeLesson || !clean) return;

      const subj =
        kb.subjects.find((s) => s.id === activeLesson.subject) ||
        catalog.subjects.find((s) => s.id === activeLesson.subject);
      const courseLessons = kb.lessons
        .filter((l) => l.subject === activeLesson.subject)
        .slice(0, 30)
        .map((l) => ({
          id: l.id,
          title: l.title,
          shortTitle: l.shortTitle,
          topic: l.topic,
        }));

      setAskingTheoryQuestion(true);
      setAskTheoryError(null);
      try {
        const data = await apiJsonFetch<{ lesson: Lesson }>('/api/ai/ask-theory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: clean,
            currentLessonTitle: activeLesson.title,
            currentLessonTopic: activeLesson.topic,
            currentLessonSummary: activeLesson.summary,
            subject: activeLesson.subject,
            subjectName: subj?.name,
            mode: subj?.mode || activeLesson.mode,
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
          subject: activeLesson.subject,
          mode: subj?.mode || activeLesson.mode,
          isGenerated: true,
          completedCount: 0,
        };
        newLesson = ensureParentLinkInLesson(newLesson, activeLesson);
        const updatedParentLesson = appendQuestionBacklinkToLesson(activeLesson, newLesson, clean);

        await saveTopicsToFirestore(uid, [newLesson]);
        await updateMaterializedTopicInFirestore(uid, updatedParentLesson);

        setKb((prev) => ({
          ...prev,
          lessons: [
            newLesson,
            ...prev.lessons
              .filter((l) => l.id !== newLesson.id)
              .map((l) => (l.id === updatedParentLesson.id ? updatedParentLesson : l)),
          ],
        }));
        setCatalog((prev) => ({
          ...prev,
          lessons: [
            newLesson,
            ...prev.lessons
              .filter((l) => l.id !== newLesson.id)
              .map((l) => (l.id === updatedParentLesson.id ? updatedParentLesson : l)),
          ],
        }));

        setLessonHistoryIds((prev) => [...prev, activeLesson.id]);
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
    [activeLesson, catalog.subjects, connection, firebaseUser?.uid, kb.lessons, kb.subjects, switchView]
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
      const uid = firebaseUser?.uid;
      if (!clean || !uid) return;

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

      const subj =
        kb.subjects.find((s) => s.id === effectiveSubjectId) ||
        catalog.subjects.find((s) => s.id === effectiveSubjectId);
      setIsBusy(true);
      try {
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
          subject: effectiveSubjectId || data.task.subject || kb.subjects[0]?.id || 'python',
          mode: subj?.mode || data.task.mode || 'pro',
        };
        await saveTasksToFirestore(uid, [newTask]);
        setKb((prev) => ({
          ...prev,
          tasks: [newTask, ...prev.tasks.filter((t) => t.id !== newTask.id)],
        }));
        setCatalog((prev) => ({
          ...prev,
          tasks: [newTask, ...prev.tasks.filter((t) => t.id !== newTask.id)],
        }));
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
    [appendEntry, catalog.subjects, connection, effectiveSubjectId, firebaseUser?.uid, kb.subjects, kb.tasks, openTask, switchView]
  );

  const handleSubmitSolution = useCallback(
    async (task: PracticeTask, answer: string) => {
      const uid = firebaseUser?.uid;
      if (!uid || !currentAccount) return;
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
        await saveTaskProgressInFirestore(
          uid,
          currentAccount.id,
          updatedTask.id,
          updatedTask.solved,
          updatedTask.attempts
        );

        let updatedLesson: Lesson | undefined;
        if (data.isCorrect && task.lessonId) {
          const linked = kb.lessons.find((l) => l.id === task.lessonId);
          if (linked && (linked.completedCount || 0) === 0) {
            const lastCompletedAt = new Date().toISOString();
            await saveLessonProgressInFirestore(uid, currentAccount.id, linked.id, 1, lastCompletedAt);
            updatedLesson = { ...linked, completedCount: 1, lastCompletedAt };
          }
        }

        setKb((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === updatedTask.id ? updatedTask : t)),
          lessons: updatedLesson
            ? prev.lessons.map((l) => (l.id === updatedLesson.id ? updatedLesson : l))
            : prev.lessons,
        }));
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
    [appendEntry, catalog.subjects, connection, currentAccount, firebaseUser?.uid, kb.lessons, kb.subjects]
  );

  const handleConfirmDelete = useCallback(
    async (password: string) => {
      const uid = firebaseUser?.uid;
      if (!pendingDelete || !uid || !currentAccount) return;
      setDeleteBusy(true);
      setDeleteError(null);
      try {
        if (currentAccount.role !== 'admin') {
          throw new Error('Только администратор может удалять элементы.');
        }
        const ok = await verifyAccountSecretInFirestore(uid, currentAccount.id, password);
        if (!ok) {
          throw new Error('Неверный пароль администратора.');
        }

        if (pendingDelete.kind === 'subject') {
          if (catalog.subjects.length <= 1) {
            throw new Error('Нельзя удалить единственный оставшийся курс в каталоге.');
          }
          const res = await deleteCourseFromFirestore(uid, pendingDelete.id);
          const normCatalog = normalizeKnowledgeBase(res.catalog);
          setCatalog(normCatalog);
          setAccounts(res.accounts);
          pendingDelete.onAfterDelete?.(normCatalog);
          const nextMe = res.accounts.find((a) => a.id === currentAccount.id) || currentAccount;
          setCurrentAccount(nextMe);
          const refreshed = await refreshCurrentKb(nextMe);
          if (effectiveSubjectId === pendingDelete.id) {
            setSelectedSubjectId(refreshed?.subjects[0]?.id || '');
          }
          setTuiIndex(0);
        } else if (pendingDelete.kind === 'lesson') {
          const updatedCatalog = normalizeKnowledgeBase(
            await deleteTopicFromFirestore(uid, pendingDelete.id)
          );
          setCatalog(updatedCatalog);
          pendingDelete.onAfterDelete?.(updatedCatalog);
          await refreshCurrentKb();
          if (activeLessonId === pendingDelete.id) {
            setActiveLessonId(undefined);
            setTuiSubScreen('topics_menu');
            switchView('tui_menu');
          }
        } else if (pendingDelete.kind === 'task') {
          const updatedCatalog = normalizeKnowledgeBase(
            await deleteTaskFromFirestore(uid, pendingDelete.id)
          );
          setCatalog(updatedCatalog);
          pendingDelete.onAfterDelete?.(updatedCatalog);
          await refreshCurrentKb();
          if (activeTaskId === pendingDelete.id) {
            setActiveTaskId(undefined);
            switchView(activeLesson ? 'lesson' : 'tui_menu');
          }
        } else if (pendingDelete.kind === 'account') {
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
            setCurrentAccount(null);
            setKb(createEmptyKnowledgeBase());
            setCourseworks([]);
            setActiveLessonId(undefined);
            setActiveTaskId(undefined);
            const def = createDefaultTheme('');
            setUserTheme(def);
            applyThemeToDocument(def);
            switchView('accounts');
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
      catalog.subjects.length,
      currentAccount,
      effectiveSubjectId,
      firebaseUser?.uid,
      pendingDelete,
      refreshCurrentKb,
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

      setKb((prev) => ({
        ...prev,
        lessons: prev.lessons.map((l) =>
          l.id === lessonId ? { ...l, completedCount: nextCount, lastCompletedAt } : l
        ),
      }));

      if (uid && currentAccount) {
        await saveLessonProgressInFirestore(uid, currentAccount.id, lessonId, nextCount, lastCompletedAt);
      }
    },
    [currentAccount, firebaseUser?.uid, kb.lessons]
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
      if (!uid || !currentAccount) {
        throw new Error('Требуется вход в учётную запись.');
      }
      const created = await createCourseworkInFirestore(uid, currentAccount.id, input);
      setCourseworks((prev) => [created, ...prev]);
      return created;
    },
    [currentAccount, firebaseUser?.uid]
  );

  const handleSaveCoursework = useCallback(
    async (project: CourseworkProject) => {
      const uid = firebaseUser?.uid;
      if (!uid) throw new Error('Облачная БД не подключена');
      await updateCourseworkStudentContentInFirestore(uid, project);
      const updatedAt = new Date().toISOString();
      setCourseworks((prev) =>
        prev.map((cw) => (cw.id === project.id ? { ...project, updatedAt } : cw))
      );
    },
    [firebaseUser?.uid]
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
      setCourseworks((prev) =>
        prev.map((cw) =>
          cw.id === courseworkId
            ? {
                ...cw,
                status: review.status,
                teacherComment: review.teacherComment,
                grade: review.grade,
                updatedAt,
              }
            : cw
        )
      );
    },
    [firebaseUser?.uid]
  );

  const handleDeleteCoursework = useCallback(
    async (courseworkId: string) => {
      const uid = firebaseUser?.uid;
      if (!uid) throw new Error('Облачная БД не подключена');
      await deleteCourseworkFromFirestore(uid, courseworkId);
      setCourseworks((prev) => prev.filter((cw) => cw.id !== courseworkId));
    },
    [firebaseUser?.uid]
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
      if (!uid || !currentAccount) throw new Error('Требуется вход в учётную запись');
      const saved = await saveThemeForAccountInFirestore(uid, {
        ...next,
        accountId: currentAccount.id,
      });
      setUserTheme(saved);
      applyThemeToDocument(saved);
      return saved;
    },
    [currentAccount, firebaseUser?.uid]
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
    | 'theme'
    | 'accounts'
    | 'course_studio'
    | 'menu'
    | 'keypad';

  const footerActions = useMemo<FooterActionId[]>(() => {
    const items: FooterActionId[] = ['subjects', 'topics', 'courseworks', 'theme', 'accounts'];
    if (isAdmin) items.push('course_studio');
    items.push('menu', 'keypad');
    return items;
  }, [isAdmin]);

  const availableZones = useMemo<TuiFocusZone[]>(() => {
    const zones: TuiFocusZone[] = [];
    if (listOnlyLength > 0) zones.push('list');
    if (isAdmin) zones.push('builder');
    zones.push('footer');
    return zones;
  }, [isAdmin, listOnlyLength]);

  useEffect(() => {
    if (listOnlyLength > 0 && tuiIndex >= listOnlyLength) {
      setTuiIndex(listOnlyLength - 1);
    }
  }, [listOnlyLength, tuiIndex]);

  useEffect(() => {
    if (footerIndex >= footerActions.length) {
      setFooterIndex(Math.max(0, footerActions.length - 1));
    }
  }, [footerActions.length, footerIndex]);

  useEffect(() => {
    if (!availableZones.includes(tuiZone)) {
      setTuiZone(availableZones[0] || 'footer');
    }
  }, [availableZones, tuiZone]);

  const activateFooterAction = useCallback(
    (actionId: FooterActionId) => {
      if (actionId === 'subjects') {
        setTuiDraftKind(null);
        setTuiZone('list');
        setTuiSubScreen('subjects_menu');
        setTuiIndex(0);
        switchView('tui_menu');
        return;
      }
      if (actionId === 'topics') {
        setTuiDraftKind(null);
        setTuiZone(sortedTopicsForSubject.length > 0 ? 'list' : isAdmin ? 'builder' : 'footer');
        setTuiSubScreen('topics_menu');
        setTuiIndex(0);
        switchView('tui_menu');
        return;
      }
      if (actionId === 'courseworks') {
        switchView(view === 'courseworks' ? lastContentView : 'courseworks');
        return;
      }
      if (actionId === 'theme') {
        switchView(view === 'theme' ? lastContentView : 'theme');
        return;
      }
      if (actionId === 'accounts') {
        switchView(view === 'accounts' ? lastContentView : 'accounts');
        return;
      }
      if (actionId === 'course_studio') {
        switchView(view === 'course_studio' ? 'accounts' : 'course_studio');
        return;
      }
      if (actionId === 'menu') {
        switchView(view === 'menu' ? lastContentView : 'menu');
        return;
      }
      if (actionId === 'keypad') {
        setShowKeypad((prev) => !prev);
      }
    },
    [isAdmin, lastContentView, sortedTopicsForSubject.length, switchView, view]
  );

  const jumpTuiZone = useCallback(
    (dir: 'prev' | 'next') => {
      if (availableZones.length === 0) return;
      const curIdx = availableZones.indexOf(tuiZone);
      const nextIdx =
        curIdx === -1
          ? 0
          : (curIdx + (dir === 'next' ? 1 : -1) + availableZones.length) % availableZones.length;
      const nextZone = availableZones[nextIdx];
      setTuiZone(nextZone);
      if (nextZone === 'builder') {
        setBuilderNavIndex(0);
      } else if (nextZone === 'list' && listOnlyLength > 0) {
        setTuiIndex((prev) => Math.max(0, Math.min(prev, listOnlyLength - 1)));
      } else if (nextZone === 'footer') {
        setFooterIndex((prev) => Math.max(0, Math.min(prev, footerActions.length - 1)));
      }
      setRedrawTick((t) => t + 1);
    },
    [availableZones, footerActions.length, listOnlyLength, tuiZone]
  );

  const handleBuilderBoundaryExit = useCallback(
    (dir: 'up' | 'down' | 'left' | 'right') => {
      if (dir === 'left') {
        jumpTuiZone('prev');
        return;
      }
      if (dir === 'right') {
        jumpTuiZone('next');
        return;
      }
      if (dir === 'up') {
        if (listOnlyLength > 0) {
          setTuiZone('list');
          setTuiIndex(listOnlyLength - 1);
        } else {
          setTuiZone('footer');
          setFooterIndex(footerActions.length - 1);
        }
        setRedrawTick((t) => t + 1);
        return;
      }
      if (dir === 'down') {
        setTuiZone('footer');
        setFooterIndex(0);
        setRedrawTick((t) => t + 1);
      }
    },
    [footerActions.length, jumpTuiZone, listOnlyLength]
  );

  const activateTuiAtIndex = useCallback(
    (idx: number) => {
      if (tuiSubScreen === 'subjects_menu') {
        const subj = kb.subjects[idx];
        if (subj) {
          setSelectedSubjectId(subj.id);
          setTuiDraftKind(null);
          setTuiZone('list');
          setTuiIndex(0);
          setTuiSubScreen('topics_menu');
        }
        return;
      }

      if (tuiSubScreen === 'topics_menu') {
        const entry = sortedTopicsForSubject[idx];
        if (entry) {
          setActiveLessonId(entry.lesson.id);
          setTuiDraftKind(null);
          setTuiZone('list');
          setTuiIndex(0);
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

  const handleVirtualKey = useCallback(
    (key: VirtualKey) => {
      if (!currentAccount) return;

      if (key === 'CtrlM' || key === 'F2') {
        switchView(view === 'menu' ? lastContentView : 'menu');
        return;
      }

      if (key === 'F1') {
        setTuiDraftKind(null);
        setTuiZone('list');
        setTuiSubScreen('topics_menu');
        setTuiIndex(0);
        switchView('tui_menu');
        return;
      }

      if (key === 'F3') {
        if (activeLesson) switchView('lesson');
        else if (sortedTopicsForSubject[0]) openLesson(sortedTopicsForSubject[0].lesson);
        else {
          setTuiDraftKind(null);
          setTuiZone('list');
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
          setTuiZone('list');
          setTuiSubScreen('topics_menu');
          switchView('tui_menu');
        }
        return;
      }

      if (pendingDelete && key === 'Escape') {
        if (!deleteBusy) setPendingDelete(null);
        return;
      }

      if (
        key === 'ArrowUp' ||
        key === 'ArrowDown' ||
        key === 'ArrowLeft' ||
        key === 'ArrowRight' ||
        key === 'Enter' ||
        key === 'Escape'
      ) {
        const virtualEv = new CustomEvent('neuroshell:virtual-key', {
          cancelable: true,
          detail: { key },
        });
        window.dispatchEvent(virtualEv);
        if (virtualEv.defaultPrevented) {
          return;
        }
      }

      if (key === 'Escape') {
        if (view === 'course_studio') {
          switchView('accounts');
        } else if (view === 'courseworks' || view === 'theme') {
          applyThemeToDocument(userTheme);
          switchView(lastContentView);
        } else if (view === 'menu' || view === 'accounts') {
          switchView(lastContentView);
        } else if (view === 'task') {
          setTuiDraftKind(null);
          setTuiZone('list');
          setTuiSubScreen(activeTopicLesson ? 'topic_menu' : 'topics_menu');
          switchView('tui_menu');
        } else if (view === 'lesson') {
          setLessonHistoryIds([]);
          setAskTheoryError(null);
          setTuiDraftKind(null);
          setTuiZone('list');
          setTuiSubScreen('topic_menu');
          switchView('tui_menu');
        } else if (view === 'tui_menu' && tuiSubScreen === 'topic_menu') {
          setTuiDraftKind(null);
          setTuiZone('list');
          setTuiSubScreen('topics_menu');
          setTuiIndex(0);
        } else if (view === 'tui_menu' && tuiSubScreen === 'topics_menu') {
          setTuiDraftKind(null);
          setTuiZone('list');
          setTuiSubScreen('subjects_menu');
          setTuiIndex(0);
        } else if (view === 'tui_menu' && tuiSubScreen === 'subjects_menu') {
          switchView('accounts');
        }
        return;
      }

      if (key === 'Tab') {
        if (view === 'tui_menu') switchView('console');
        else if (view === 'console') switchView('menu');
        else switchView('tui_menu');
        return;
      }

      if (view === 'menu') {
        if (key === 'ArrowLeft' || key === 'ArrowUp' || key === 'ArrowRight' || key === 'ArrowDown') {
          const step = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
          setConnection((prev) => {
            const idx = PROVIDERS_ORDER.indexOf(prev.provider);
            const nextProvider =
              PROVIDERS_ORDER[(idx + step + PROVIDERS_ORDER.length) % PROVIDERS_ORDER.length];
            const next = { ...prev, provider: nextProvider };
            persistConnectionLocal(next);
            return next;
          });
        }
        return;
      }

      if (view === 'tui_menu') {
        if (key === 'ArrowLeft') {
          jumpTuiZone('prev');
          return;
        }
        if (key === 'ArrowRight') {
          jumpTuiZone('next');
          return;
        }

        if (key === 'ArrowDown') {
          if (tuiZone === 'list') {
            if (tuiIndex + 1 < listOnlyLength) {
              setTuiIndex(tuiIndex + 1);
            } else if (isAdmin) {
              setTuiZone('builder');
              setBuilderNavIndex(0);
            } else {
              setTuiZone('footer');
              setFooterIndex(0);
            }
          } else if (tuiZone === 'builder') {
            setTuiZone('footer');
            setFooterIndex(0);
          } else if (tuiZone === 'footer') {
            if (footerIndex + 1 < footerActions.length) {
              setFooterIndex(footerIndex + 1);
            } else if (listOnlyLength > 0) {
              setTuiZone('list');
              setTuiIndex(0);
            } else if (isAdmin) {
              setTuiZone('builder');
              setBuilderNavIndex(0);
            } else {
              setFooterIndex(0);
            }
          }
          setRedrawTick((t) => t + 1);
          return;
        }

        if (key === 'ArrowUp') {
          if (tuiZone === 'list') {
            if (tuiIndex > 0) {
              setTuiIndex(tuiIndex - 1);
            } else {
              setTuiZone('footer');
              setFooterIndex(footerActions.length - 1);
            }
          } else if (tuiZone === 'builder') {
            if (listOnlyLength > 0) {
              setTuiZone('list');
              setTuiIndex(listOnlyLength - 1);
            } else {
              setTuiZone('footer');
              setFooterIndex(footerActions.length - 1);
            }
          } else if (tuiZone === 'footer') {
            if (footerIndex > 0) {
              setFooterIndex(footerIndex - 1);
            } else if (isAdmin) {
              setTuiZone('builder');
              setBuilderNavIndex(tuiDraftKind ? Math.max(0, builderNavCount - 1) : 0);
            } else if (listOnlyLength > 0) {
              setTuiZone('list');
              setTuiIndex(listOnlyLength - 1);
            } else {
              setFooterIndex(footerActions.length - 1);
            }
          }
          setRedrawTick((t) => t + 1);
          return;
        }

        if (key === 'Enter') {
          setRedrawTick((t) => t + 1);
          if (tuiZone === 'list') {
            activateTuiAtIndex(tuiIndex);
          } else if (tuiZone === 'builder' && !tuiDraftKind && isAdmin) {
            setBuilderNavIndex(0);
            setTuiDraftKind(
              tuiSubScreen === 'subjects_menu'
                ? 'subject'
                : tuiSubScreen === 'topics_menu'
                  ? 'topic'
                  : 'task'
            );
          } else if (tuiZone === 'footer') {
            const actionId = footerActions[footerIndex];
            if (actionId) activateFooterAction(actionId);
          }
        }
      }
    },
    [
      activateFooterAction,
      activateTuiAtIndex,
      activeLesson,
      activeTask,
      activeTopicLesson,
      builderNavCount,
      currentAccount,
      deleteBusy,
      footerActions,
      footerIndex,
      isAdmin,
      jumpTuiZone,
      lastContentView,
      listOnlyLength,
      openLesson,
      openTask,
      pendingDelete,
      persistConnectionLocal,
      relatedTasksForActiveLesson,
      sortedTopicsForSubject,
      switchView,
      tuiDraftKind,
      tuiIndex,
      tuiSubScreen,
      tuiZone,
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
        }
        return;
      }

      if (!currentAccount) return;

      const target = e.target as HTMLElement | null;
      const isTypingField =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');

      const lowerKey = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey || e.altKey) && (lowerKey === 'm' || lowerKey === 'ь')) {
        e.preventDefault();
        handleVirtualKey('CtrlM');
        return;
      }

      if (e.key === 'F1' || e.key === 'F2' || e.key === 'F3' || e.key === 'F4') {
        e.preventDefault();
        handleVirtualKey(e.key as VirtualKey);
        return;
      }

      if (e.key === 'F7') {
        e.preventDefault();
        switchView('console');
        return;
      }

      if (e.key === 'F8') {
        e.preventDefault();
        downloadCliScript();
        return;
      }

      if (e.key === 'F10') {
        e.preventDefault();
        setShowKeypad((prev) => !prev);
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        if (isTypingField) target.blur();
        handleVirtualKey('Escape');
        return;
      }

      if (isTypingField) {
        return;
      }

      if (e.key === 'Delete' && isAdmin) {
        if (hoveredDeleteTarget) {
          e.preventDefault();
          requestDeleteTarget(hoveredDeleteTarget);
          return;
        }
        if (view === 'tui_menu') {
          if (tuiSubScreen === 'subjects_menu' && kb.subjects[tuiIndex]) {
            e.preventDefault();
            requestDeleteSubject(kb.subjects[tuiIndex]);
            return;
          }
          if (tuiSubScreen === 'topics_menu' && sortedTopicsForSubject[tuiIndex]) {
            e.preventDefault();
            requestDeleteLesson(sortedTopicsForSubject[tuiIndex].lesson);
            return;
          }
          if (
            tuiSubScreen === 'topic_menu' &&
            tuiIndex >= 1 &&
            relatedTasksForActiveLesson[tuiIndex - 1]
          ) {
            e.preventDefault();
            requestDeleteTask(relatedTasksForActiveLesson[tuiIndex - 1]);
            return;
          }
        }
      }

      if (view === 'tui_menu' && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx < listOnlyLength) {
          e.preventDefault();
          setTuiZone('list');
          setTuiIndex(idx);
          setRedrawTick((t) => t + 1);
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
    tuiIndex,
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

      if (cmd === 'tui' || cmd === 'home' || cmd === 'topics') {
        setTuiSubScreen('topics_menu');
        switchView('tui_menu');
        return;
      }

      if (cmd === 'subjects') {
        setTuiSubScreen('subjects_menu');
        setTuiIndex(0);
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

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim() || isBusy) return;
    const text = inputValue;
    setInputValue('');
    await executeCommand(text);
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      if (history.length === 0) return;
      e.preventDefault();
      const nextIdx = Math.min(historyIdx + 1, history.length - 1);
      setHistoryIdx(nextIdx);
      setInputValue(history[nextIdx]);
    } else if (e.key === 'ArrowDown') {
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setInputValue('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setInputValue(history[nextIdx]);
      }
    }
  };

  // ==================== RENDER ====================
  if (!firebaseReady || (firebaseUser && authLoading)) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center bg-black text-slate-200 font-mono p-4">
        <div className="text-cyan-300 text-xs sm:text-[13px]">
          <AsciiSpinner />
          Подключение облачной базы данных Firestore...
        </div>
      </div>
    );
  }

  if (!firebaseUser || !firebaseUser.emailVerified) {
    return (
      <div className="h-dvh w-screen flex items-center justify-center bg-black text-slate-200 font-mono p-4">
        <div className="w-full max-w-[72ch] space-y-4 text-xs sm:text-[13px] leading-relaxed">
          <AsciiBoxTop title="NEUROSHELL // ОБЛАЧНАЯ БАЗА ДАННЫХ" tone="cyan" variant="double" />
          <div className="bg-black px-3 py-3 space-y-3">
            <div className="text-slate-200">
              | Все курсы, учётные записи учеников, прогресс, курсовые проекты с кодом и цвета оформления сохраняются в облачной базе Firestore.
            </div>
            <div className="text-slate-400">
              | Подключите Google-аккаунт для безопасного доступа к рабочему пространству.
            </div>
            {cloudError && <div className="text-rose-400">| [!] {cloudError}</div>}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={cloudConnecting}
                onClick={() => void handleConnectGoogle()}
                className="bg-emerald-400 text-black font-bold px-3 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
              >
                [ {cloudConnecting ? 'Подключение...' : 'Подключить облачную базу (Google)'} ]
              </button>
              {firebaseUser && !firebaseUser.emailVerified && (
                <button
                  type="button"
                  onClick={() => void handleDisconnectCloud()}
                  className="text-slate-300 px-2 py-1 hover:bg-slate-200 hover:text-black cursor-pointer"
                >
                  [ Выйти ]
                </button>
              )}
            </div>
          </div>
          <AsciiBoxBottom tone="cyan" variant="double" />
        </div>
      </div>
    );
  }

  return (
    <div className="h-dvh w-screen flex flex-col bg-black text-slate-200 font-mono overflow-hidden">
      {currentAccount && (
        <div className="bg-black px-3 sm:px-4 pt-1 text-xs shrink-0">
          <div className="max-w-[110ch] mx-auto space-y-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-emerald-400 font-bold truncate">
                | Учётная запись: {currentAccount.name}
              </span>
              {view !== 'accounts' && (
                <button
                  type="button"
                  onClick={() => switchView('accounts')}
                  className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer shrink-0"
                >
                  [ Сменить учётную запись ]
                </button>
              )}
            </div>
            <AsciiDivider tone="slate" edge="+" />
          </div>
        </div>
      )}

      {/* Main Full-Viewport Linux Console Buffer */}
      <main
        ref={screenRef}
        onClick={() => {
          if (view === 'console') inputRef.current?.focus();
        }}
        className="flex-1 overflow-y-auto term-scroll p-3 sm:p-4 bg-black"
      >
        <div className="max-w-[110ch] mx-auto">
          {cloudError && (
            <div className="mb-3 text-rose-400 text-xs">
              [!] {cloudError}
            </div>
          )}
          {view === 'accounts' || !currentAccount ? (
            <AccountsScreen
              initialized={authInitialized}
              currentAccount={currentAccount}
              accounts={accounts}
              catalogSubjects={isAdmin ? catalog.subjects : undefined}
              cloudEmail={firebaseUser.email}
              onDisconnectCloud={handleDisconnectCloud}
              onOpenTheme={currentAccount ? () => switchView('theme') : undefined}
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
                      setTuiIndex(0);
                      switchView('tui_menu');
                    }
                  : undefined
              }
            />
          ) : view === 'course_studio' && isAdmin ? (
            <AdminCourseStudio
              accounts={accounts}
              connection={connection}
              apiFetch={studioApiFetch}
              onUpdatedCatalog={(nextCatalog, nextAccounts) => {
                const normCatalog = normalizeKnowledgeBase(nextCatalog);
                setCatalog(normCatalog);
                if (nextAccounts) {
                  setAccounts(nextAccounts);
                  const nextMe = nextAccounts.find((a) => a.id === currentAccount.id);
                  if (nextMe) {
                    setCurrentAccount(nextMe);
                    void refreshCurrentKb(nextMe);
                    return;
                  }
                }
                void refreshCurrentKb();
              }}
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
              onBack={() => switchView('accounts')}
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
                setTuiIndex(0);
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
                switchView(lastContentView);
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
              selectedIndex={tuiIndex}
              redrawTick={redrawTick}
              activeZone={tuiZone}
              builderNavIndex={builderNavIndex}
              onBuilderNavIndexChange={setBuilderNavIndex}
              onBuilderNavCountChange={setBuilderNavCount}
              onBuilderBoundaryExit={handleBuilderBoundaryExit}
              onActivateBuilderZone={() => {
                setTuiZone('builder');
                setBuilderNavIndex(0);
              }}
              activeDraftKind={tuiDraftKind}
              onChangeActiveDraftKind={setTuiDraftKind}
              onChangeSubScreen={(sub) => {
                setHoveredDeleteTarget(null);
                setTuiDraftKind(null);
                setTuiZone('list');
                setBuilderNavIndex(0);
                setRedrawTick((t) => t + 1);
                setTuiSubScreen(sub);
              }}
              onChangeSelectedIndex={(idx) => {
                setTuiZone('list');
                setRedrawTick((t) => t + 1);
                setTuiIndex(idx);
              }}
              onSelectSubject={(subjId) => {
                setHoveredDeleteTarget(null);
                setSelectedSubjectId(subjId);
                setTuiZone('list');
                setTuiIndex(0);
                setBuilderNavIndex(0);
                setTuiSubScreen('topics_menu');
                setRedrawTick((t) => t + 1);
              }}
              onSelectTopic={(lesson) => {
                setHoveredDeleteTarget(null);
                setActiveLessonId(lesson.id);
                setSelectedSubjectId(lesson.subject);
                setTuiZone('list');
                setTuiIndex(0);
                setBuilderNavIndex(0);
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
              onClose={() => switchView(lastContentView)}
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
                setTuiIndex(0);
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
                setTuiIndex(0);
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
              <span className="text-cyan-400 shrink-0">~$</span>
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                disabled={isBusy}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder="Введите тему или команду (help / ls / menu / tui / cw / theme)..."
                className="flex-1 bg-transparent text-slate-100 placeholder:text-slate-600 focus:outline-none min-w-0 caret-cyan-400"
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
      {currentAccount && <VirtualKeypad visible={showKeypad} onPressKey={handleVirtualKey} />}

      {/* Minimal Bottom Navigation Bar */}
      {currentAccount && (
        <footer className="bg-black px-2 pb-1.5 font-mono text-[11px] sm:text-xs select-none overflow-x-auto term-scroll">
          <div className="max-w-[110ch] mx-auto space-y-1">
            <AsciiDivider tone="slate" edge="+" />
            <div className="flex items-center justify-between gap-2 whitespace-nowrap">
              <div className="flex items-center gap-1">
                {(() => {
                  const isFooterCursor = (id: FooterActionId) =>
                    view === 'tui_menu' &&
                    tuiZone === 'footer' &&
                    footerActions[footerIndex] === id;

                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => activateFooterAction('subjects')}
                        className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                          isFooterCursor('subjects')
                            ? 'bg-amber-300 text-black'
                            : view === 'tui_menu' && tuiSubScreen === 'subjects_menu'
                              ? 'bg-cyan-400 text-black'
                              : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                        }`}
                      >
                        {isFooterCursor('subjects') ? '>> [Предметы] <<' : '[Предметы]'}
                      </button>

                      <button
                        type="button"
                        onClick={() => activateFooterAction('topics')}
                        className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                          isFooterCursor('topics')
                            ? 'bg-amber-300 text-black'
                            : view === 'lesson' || view === 'task' || (view === 'tui_menu' && tuiSubScreen === 'topics_menu')
                              ? 'bg-cyan-400 text-black'
                              : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                        }`}
                      >
                        {isFooterCursor('topics') ? '>> [Темы] <<' : '[Темы]'}
                      </button>

                      <button
                        type="button"
                        onClick={() => activateFooterAction('courseworks')}
                        className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                          isFooterCursor('courseworks')
                            ? 'bg-amber-300 text-black'
                            : view === 'courseworks'
                              ? 'bg-emerald-400 text-black'
                              : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                        }`}
                      >
                        {isFooterCursor('courseworks') ? '>> [Курсовые] <<' : '[Курсовые]'}
                      </button>

                      <button
                        type="button"
                        onClick={() => activateFooterAction('theme')}
                        className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                          isFooterCursor('theme')
                            ? 'bg-amber-300 text-black'
                            : view === 'theme'
                              ? 'bg-purple-400 text-black'
                              : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                        }`}
                      >
                        {isFooterCursor('theme') ? '>> [Цвета] <<' : '[Цвета]'}
                      </button>

                      <button
                        type="button"
                        onClick={() => activateFooterAction('accounts')}
                        className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                          isFooterCursor('accounts')
                            ? 'bg-amber-300 text-black'
                            : view === 'accounts'
                              ? 'bg-amber-300 text-black'
                              : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                        }`}
                      >
                        {isFooterCursor('accounts') ? '>> [Кабинет] <<' : '[Кабинет]'}
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => activateFooterAction('course_studio')}
                          className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                            isFooterCursor('course_studio')
                              ? 'bg-amber-300 text-black'
                              : view === 'course_studio'
                                ? 'bg-purple-400 text-black'
                                : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                          }`}
                        >
                          {isFooterCursor('course_studio') ? '>> [Доработка курсов] <<' : '[Доработка курсов]'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => activateFooterAction('menu')}
                        className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                          isFooterCursor('menu')
                            ? 'bg-amber-300 text-black'
                            : view === 'menu'
                              ? 'bg-emerald-400 text-black'
                              : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                        }`}
                      >
                        {isFooterCursor('menu') ? '>> [Настройка ИИ] <<' : '[Настройка ИИ]'}
                      </button>
                    </>
                  );
                })()}
              </div>

              {(() => {
                const keypadFocused =
                  view === 'tui_menu' &&
                  tuiZone === 'footer' &&
                  footerActions[footerIndex] === 'keypad';
                return (
                  <button
                    type="button"
                    onClick={() => activateFooterAction('keypad')}
                    className={`px-1.5 py-0.5 font-bold cursor-pointer shrink-0 ${
                      keypadFocused
                        ? 'bg-amber-300 text-black'
                        : showKeypad
                          ? 'bg-amber-300 text-black'
                          : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                    }`}
                  >
                    {keypadFocused ? '>> [Кнопки] <<' : '[Кнопки]'}
                  </button>
                );
              })()}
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
    </div>
  );
}
