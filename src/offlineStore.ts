import { INITIAL_KNOWLEDGE_BASE } from '../server/seedData';
import type {
  AccountProfile,
  ConnectionSettings,
  CourseworkProject,
  KnowledgeBase,
  Lesson,
  OfflineLessonProgressEntry,
  OfflineSyncBundle,
  OfflineTaskProgressEntry,
  PracticeTask,
  SubjectDefinition,
  TaskAttempt,
  UserThemeSettings,
} from './types';

export type PendingSyncOp =
  | {
      id: string;
      createdAt: string;
      kind: 'lesson_progress';
      accountId: string;
      lessonId: string;
      completedCount: number;
      lastCompletedAt?: string;
    }
  | {
      id: string;
      createdAt: string;
      kind: 'task_progress';
      accountId: string;
      taskId: string;
      solved: boolean;
      attempts: TaskAttempt[];
    }
  | {
      id: string;
      createdAt: string;
      kind: 'upsert_topic';
      lesson: Lesson;
    }
  | {
      id: string;
      createdAt: string;
      kind: 'upsert_task';
      task: PracticeTask;
    }
  | {
      id: string;
      createdAt: string;
      kind: 'upsert_coursework';
      coursework: CourseworkProject;
    }
  | {
      id: string;
      createdAt: string;
      kind: 'delete_coursework';
      courseworkId: string;
    }
  | {
      id: string;
      createdAt: string;
      kind: 'save_theme';
      theme: UserThemeSettings;
    }
  | {
      id: string;
      createdAt: string;
      kind: 'save_connection';
      connection: ConnectionSettings;
    };

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export interface OfflineWorkspaceSnapshot {
  uid: string;
  email?: string | null;
  activeAccountId: string;
  accounts: AccountProfile[];
  catalog: KnowledgeBase;
  baseCatalog?: KnowledgeBase;
  baseCatalogRevision?: string;
  hasLocalCourseEdits?: boolean;
  lessonProgress: Record<string, OfflineLessonProgressEntry>;
  taskProgress: Record<string, OfflineTaskProgressEntry>;
  courseworks: CourseworkProject[];
  themes: Record<string, UserThemeSettings>;
  connection?: ConnectionSettings;
  pendingOps: PendingSyncOp[];
  lastSyncedAt?: string;
  updatedAt: string;
}

function stableHash64(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeCatalogRevision(catalog: KnowledgeBase): string {
  const subjects = [...(catalog.subjects || [])]
    .map((s) => ({
      id: s.id,
      name: s.name,
      tag: s.tag,
      mode: s.mode,
      description: s.description || '',
      color: s.color || 'cyan',
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const lessons = [...(catalog.lessons || [])]
    .map((l) => ({
      id: l.id,
      slug: l.slug,
      title: l.title,
      shortTitle: l.shortTitle || '',
      subject: l.subject,
      topic: l.topic,
      mode: l.mode,
      summary: l.summary || '',
      theorySections: (l.theorySections || []).map((sec) => ({
        heading: sec.heading || '',
        body: sec.body || '',
      })),
      examples: (l.examples || []).map((ex) => ({
        id: ex.id || '',
        title: ex.title || '',
        filename: ex.filename || '',
        language: ex.language || '',
        code: ex.code || '',
        explanation: ex.explanation || '',
      })),
      cheatSheet: (l.cheatSheet || []).map((c) => ({
        cmd: c.cmd || '',
        desc: c.desc || '',
      })),
      isGenerated: l.isGenerated !== false,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const tasks = [...(catalog.tasks || [])]
    .map((t) => ({
      id: t.id,
      lessonId: t.lessonId || '',
      subject: t.subject,
      topic: t.topic,
      title: t.title,
      shortTitle: t.shortTitle || '',
      mode: t.mode,
      taskType: t.taskType,
      language: t.language || '',
      prompt: t.prompt || '',
      codeSnippet: t.codeSnippet || '',
      starterInput: t.starterInput || '',
      difficulty: t.difficulty || '',
      referenceHint: t.referenceHint || '',
      isGenerated: t.isGenerated !== false,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return stableHash64(JSON.stringify({ subjects, lessons, tasks }));
}

const DB_NAME = 'neuroshell-offline-v1';
const DB_VERSION = 1;
const STORE_WORKSPACES = 'workspaces';
const STORE_META = 'meta';
const META_LAST_UID_KEY = 'lastWorkspaceUid';
const LS_PREFIX = 'neuroshell_offline_ws_';
const LS_LAST_UID = 'neuroshell_offline_last_uid';

export function progressKey(accountId: string, itemId: string): string {
  return `${accountId}__${itemId}`;
}

export function createPendingOp(
  op: DistributiveOmit<PendingSyncOp, 'id' | 'createdAt'>
): PendingSyncOp {
  const id = `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    ...op,
    id,
    createdAt: new Date().toISOString(),
  } as PendingSyncOp;
}

export function createStarterOfflineSnapshot(
  uid = 'local-offline',
  email?: string | null
): OfflineWorkspaceSnapshot {
  const now = new Date().toISOString();
  const clonedCatalog: KnowledgeBase = {
    subjects: INITIAL_KNOWLEDGE_BASE.subjects.map((s) => ({ ...s })),
    lessons: INITIAL_KNOWLEDGE_BASE.lessons.map((l) => ({
      ...l,
      theorySections: l.theorySections.map((sec) => ({ ...sec })),
      examples: l.examples.map((ex) => ({ ...ex })),
      cheatSheet: l.cheatSheet.map((c) => ({ ...c })),
    })),
    tasks: INITIAL_KNOWLEDGE_BASE.tasks.map((t) => ({
      ...t,
      solved: false,
      attempts: [],
    })),
    suggestions: [],
  };
  const offlineAcc: AccountProfile = {
    id: 'offline-local-user',
    name: 'Локальный профиль',
    role: 'admin',
    assignedSubjectIds: clonedCatalog.subjects.map((s) => s.id),
    createdAt: now,
  };
  return {
    uid,
    email: email || null,
    activeAccountId: offlineAcc.id,
    accounts: [offlineAcc],
    catalog: clonedCatalog,
    baseCatalog: clonedCatalog,
    baseCatalogRevision: computeCatalogRevision(clonedCatalog),
    hasLocalCourseEdits: false,
    lessonProgress: {},
    taskProgress: {},
    courseworks: [],
    themes: {},
    pendingOps: [],
    updatedAt: now,
  };
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_WORKSPACES)) {
        db.createObjectStore(STORE_WORKSPACES, { keyPath: 'uid' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB open error'));
  });
}

function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function idbPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineSnapshot(snapshot: OfflineWorkspaceSnapshot): Promise<void> {
  const stamped: OfflineWorkspaceSnapshot = {
    ...snapshot,
    updatedAt: new Date().toISOString(),
  };
  try {
    const db = await openOfflineDb();
    await idbPut(db, STORE_WORKSPACES, stamped);
    await idbPut(db, STORE_META, { key: META_LAST_UID_KEY, value: stamped.uid });
    db.close();
  } catch {
    // fallback to localStorage if IndexedDB blocked
  }
  try {
    localStorage.setItem(LS_LAST_UID, stamped.uid);
    localStorage.setItem(`${LS_PREFIX}${stamped.uid}`, JSON.stringify(stamped));
  } catch {
    // ignore quota exceeded on localStorage fallback
  }
}

export async function loadOfflineSnapshot(uid: string): Promise<OfflineWorkspaceSnapshot | null> {
  try {
    const db = await openOfflineDb();
    const record = await idbGet<OfflineWorkspaceSnapshot>(db, STORE_WORKSPACES, uid);
    db.close();
    if (record) return record;
  } catch {
    // fallback to localStorage
  }
  try {
    const raw = localStorage.getItem(`${LS_PREFIX}${uid}`);
    if (raw) return JSON.parse(raw) as OfflineWorkspaceSnapshot;
  } catch {
    // ignore
  }
  return null;
}

export async function loadLastOfflineSnapshot(): Promise<OfflineWorkspaceSnapshot | null> {
  let lastUid: string | null = null;
  try {
    const db = await openOfflineDb();
    const meta = await idbGet<{ key: string; value: string }>(db, STORE_META, META_LAST_UID_KEY);
    if (meta?.value) {
      lastUid = meta.value;
      const ws = await idbGet<OfflineWorkspaceSnapshot>(db, STORE_WORKSPACES, lastUid);
      db.close();
      if (ws) return ws;
    } else {
      db.close();
    }
  } catch {
    // ignore
  }
  try {
    const uid = lastUid || localStorage.getItem(LS_LAST_UID);
    if (uid) {
      const raw = localStorage.getItem(`${LS_PREFIX}${uid}`);
      if (raw) return JSON.parse(raw) as OfflineWorkspaceSnapshot;
    }
  } catch {
    // ignore
  }
  return null;
}

export function buildStudentKbFromSnapshot(
  snapshot: OfflineWorkspaceSnapshot,
  account: AccountProfile
): KnowledgeBase {
  const assignedSet = new Set(
    Array.isArray(account.assignedSubjectIds)
      ? account.assignedSubjectIds
      : snapshot.catalog.subjects.map((s) => s.id)
  );

  const subjects: SubjectDefinition[] = snapshot.catalog.subjects.filter((s) =>
    assignedSet.has(s.id)
  );

  const lessons: Lesson[] = snapshot.catalog.lessons
    .filter((l) => assignedSet.has(l.subject))
    .map((l) => {
      const lp = snapshot.lessonProgress[progressKey(account.id, l.id)];
      return {
        ...l,
        completedCount: lp?.completedCount ?? 0,
        lastCompletedAt: lp?.lastCompletedAt,
      };
    });

  const tasks: PracticeTask[] = snapshot.catalog.tasks
    .filter((t) => assignedSet.has(t.subject))
    .map((t) => {
      const tp = snapshot.taskProgress[progressKey(account.id, t.id)];
      return {
        ...t,
        solved: tp?.solved ?? false,
        attempts: tp?.attempts ?? [],
      };
    });

  return {
    subjects,
    lessons,
    tasks,
    suggestions: [],
  };
}

export function upsertPendingOp(
  queue: PendingSyncOp[],
  nextOp: PendingSyncOp
): PendingSyncOp[] {
  const filtered = queue.filter((op) => {
    if (op.kind !== nextOp.kind) return true;
    if (op.kind === 'lesson_progress' && nextOp.kind === 'lesson_progress') {
      return !(op.accountId === nextOp.accountId && op.lessonId === nextOp.lessonId);
    }
    if (op.kind === 'task_progress' && nextOp.kind === 'task_progress') {
      return !(op.accountId === nextOp.accountId && op.taskId === nextOp.taskId);
    }
    if (op.kind === 'upsert_topic' && nextOp.kind === 'upsert_topic') {
      return op.lesson.id !== nextOp.lesson.id;
    }
    if (op.kind === 'upsert_task' && nextOp.kind === 'upsert_task') {
      return op.task.id !== nextOp.task.id;
    }
    if (op.kind === 'upsert_coursework' && nextOp.kind === 'upsert_coursework') {
      return op.coursework.id !== nextOp.coursework.id;
    }
    if (op.kind === 'delete_coursework' && nextOp.kind === 'delete_coursework') {
      return op.courseworkId !== nextOp.courseworkId;
    }
    if (op.kind === 'save_theme' && nextOp.kind === 'save_theme') {
      return op.theme.accountId !== nextOp.theme.accountId;
    }
    if (op.kind === 'save_connection' && nextOp.kind === 'save_connection') {
      return false;
    }
    return true;
  });
  return [...filtered, nextOp];
}

export function mergeCatalogItems(base: KnowledgeBase, incoming: KnowledgeBase): {
  catalog: KnowledgeBase;
  addedSubjects: number;
  addedLessons: number;
  addedTasks: number;
} {
  const subjectMap = new Map(base.subjects.map((s) => [s.id, s]));
  let addedSubjects = 0;
  for (const s of incoming.subjects || []) {
    if (!subjectMap.has(s.id)) {
      subjectMap.set(s.id, s);
      addedSubjects += 1;
    }
  }

  const lessonMap = new Map(base.lessons.map((l) => [l.id, l]));
  let addedLessons = 0;
  for (const l of incoming.lessons || []) {
    const existing = lessonMap.get(l.id);
    if (!existing) {
      lessonMap.set(l.id, l);
      addedLessons += 1;
    } else if (!existing.isGenerated && l.isGenerated) {
      lessonMap.set(l.id, { ...existing, ...l, completedCount: existing.completedCount });
    }
  }

  const taskMap = new Map(base.tasks.map((t) => [t.id, t]));
  let addedTasks = 0;
  for (const t of incoming.tasks || []) {
    const existing = taskMap.get(t.id);
    if (!existing) {
      taskMap.set(t.id, t);
      addedTasks += 1;
    } else if (!existing.isGenerated && t.isGenerated) {
      taskMap.set(t.id, { ...existing, ...t, solved: existing.solved, attempts: existing.attempts });
    }
  }

  return {
    catalog: {
      subjects: Array.from(subjectMap.values()),
      lessons: Array.from(lessonMap.values()),
      tasks: Array.from(taskMap.values()),
      suggestions: [],
    },
    addedSubjects,
    addedLessons,
    addedTasks,
  };
}

export function exportSnapshotToBundle(
  snapshot: OfflineWorkspaceSnapshot,
  source: OfflineSyncBundle['source'] = 'web'
): OfflineSyncBundle {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    source,
    workspaceUid: snapshot.uid,
    catalog: {
      subjects: snapshot.catalog.subjects,
      lessons: snapshot.catalog.lessons,
      tasks: snapshot.catalog.tasks,
      suggestions: [],
    },
    lessonProgress: Object.values(snapshot.lessonProgress),
    taskProgress: Object.values(snapshot.taskProgress),
    courseworks: snapshot.courseworks,
    themes: Object.values(snapshot.themes),
  };
}

export function mergeBundleIntoSnapshot(
  snapshot: OfflineWorkspaceSnapshot,
  bundle: OfflineSyncBundle,
  fallbackAccountId?: string
): {
  snapshot: OfflineWorkspaceSnapshot;
  stats: { addedSubjects: number; addedLessons: number; addedTasks: number };
  newTopics: Lesson[];
  newTasks: PracticeTask[];
  newProgressLessons: OfflineLessonProgressEntry[];
  newProgressTasks: OfflineTaskProgressEntry[];
  newCourseworks: CourseworkProject[];
} {
  const existingLessonIds = new Set(snapshot.catalog.lessons.map((l) => l.id));
  const existingTaskIds = new Set(snapshot.catalog.tasks.map((t) => t.id));
  const { catalog, addedSubjects, addedLessons, addedTasks } = mergeCatalogItems(
    snapshot.catalog,
    bundle.catalog
  );

  const newTopics = catalog.lessons.filter((l) => !existingLessonIds.has(l.id));
  const newTasks = catalog.tasks.filter((t) => !existingTaskIds.has(t.id));

  const nextLessonProg = { ...snapshot.lessonProgress };
  const newProgressLessons: OfflineLessonProgressEntry[] = [];
  for (const lp of bundle.lessonProgress || []) {
    const accId = lp.accountId || fallbackAccountId;
    if (!accId || !lp.lessonId) continue;
    const key = progressKey(accId, lp.lessonId);
    const prev = nextLessonProg[key];
    const maxCount = Math.max(prev?.completedCount || 0, lp.completedCount || 0);
    if (!prev || maxCount > prev.completedCount) {
      const merged: OfflineLessonProgressEntry = {
        accountId: accId,
        lessonId: lp.lessonId,
        completedCount: maxCount,
        lastCompletedAt: lp.lastCompletedAt || prev?.lastCompletedAt,
      };
      nextLessonProg[key] = merged;
      newProgressLessons.push(merged);
    }
  }

  const nextTaskProg = { ...snapshot.taskProgress };
  const newProgressTasks: OfflineTaskProgressEntry[] = [];
  for (const tp of bundle.taskProgress || []) {
    const accId = tp.accountId || fallbackAccountId;
    if (!accId || !tp.taskId) continue;
    const key = progressKey(accId, tp.taskId);
    const prev = nextTaskProg[key];
    const prevAttempts = prev?.attempts || [];
    const incomingAttempts = tp.attempts || [];
    const attemptMap = new Map(prevAttempts.map((a) => [a.id, a]));
    for (const a of incomingAttempts) {
      if (!attemptMap.has(a.id)) attemptMap.set(a.id, a);
    }
    const mergedSolved = Boolean(prev?.solved || tp.solved);
    if (!prev || attemptMap.size > prevAttempts.length || mergedSolved !== prev.solved) {
      const merged: OfflineTaskProgressEntry = {
        accountId: accId,
        taskId: tp.taskId,
        solved: mergedSolved,
        attempts: Array.from(attemptMap.values()),
      };
      nextTaskProg[key] = merged;
      newProgressTasks.push(merged);
    }
  }

  const cwMap = new Map(snapshot.courseworks.map((c) => [c.id, c]));
  const newCourseworks: CourseworkProject[] = [];
  for (const cw of bundle.courseworks || []) {
    const prev = cwMap.get(cw.id);
    if (!prev || cw.updatedAt > prev.updatedAt) {
      cwMap.set(cw.id, cw);
      newCourseworks.push(cw);
    }
  }

  const nextThemes = { ...snapshot.themes };
  for (const th of bundle.themes || []) {
    if (!th.accountId) continue;
    const prev = nextThemes[th.accountId];
    if (!prev || (th.updatedAt && (!prev.updatedAt || th.updatedAt > prev.updatedAt))) {
      nextThemes[th.accountId] = th;
    }
  }

  return {
    snapshot: {
      ...snapshot,
      catalog,
      lessonProgress: nextLessonProg,
      taskProgress: nextTaskProg,
      courseworks: Array.from(cwMap.values()),
      themes: nextThemes,
    },
    stats: { addedSubjects, addedLessons, addedTasks },
    newTopics,
    newTasks,
    newProgressLessons,
    newProgressTasks,
    newCourseworks,
  };
}
