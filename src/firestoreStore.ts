import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { INITIAL_KNOWLEDGE_BASE } from '../server/seedData';
import { db, handleFirestoreError, isClientOfflineError, OperationType } from './firebase';
import { makeSubjectTag } from './subjects';
import { createDefaultTheme, isValidHexColor, normalizeThemeSettings } from './themes';
import type {
  AccountProfile,
  AccountRole,
  ConnectionSettings,
  CourseworkFile,
  CourseworkProject,
  CourseworkStatus,
  KnowledgeBase,
  LearnerMode,
  Lesson,
  PracticeTask,
  SubjectColor,
  SubjectDefinition,
  TaskAttempt,
  UserThemeSettings,
} from './types';

async function getDocWithCacheFallback<T = DocumentData>(
  ref: DocumentReference<T>
): Promise<DocumentSnapshot<T>> {
  try {
    return await getDoc(ref);
  } catch (err) {
    if (isClientOfflineError(err)) {
      try {
        return await getDocFromCache(ref);
      } catch {
        throw err;
      }
    }
    throw err;
  }
}

function toIsoString(val: unknown): string {
  if (typeof val === 'string' && val) return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

export function sanitizeId(raw: string, fallback = 'item'): string {
  const clean = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120);
  return clean || fallback;
}

export function makeSafeId(prefix: string): string {
  const p = sanitizeId(prefix, 'id').slice(0, 16);
  const ts = Date.now().toString(36);
  const rnd = Math.random().toString(36).slice(2, 8);
  return `${p}-${ts}-${rnd}`;
}

export function makeProgressDocId(accountId: string, itemId: string): string {
  const combined = `${sanitizeId(accountId, 'acc')}__${sanitizeId(itemId, 'item')}`;
  if (combined.length <= 128) return combined;
  let hash = 0;
  for (let i = 0; i < combined.length; i++) {
    hash = (hash * 31 + combined.charCodeAt(i)) >>> 0;
  }
  return `${combined.slice(0, 112)}_${hash.toString(36)}`;
}

function clampStr(val: unknown, max: number, fallback = ''): string {
  const s = typeof val === 'string' ? val : fallback;
  return s.slice(0, max);
}

// ==================== CRYPTO (PBKDF2-SHA256) ====================
function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function derivePbkdf2(password: string, salt: Uint8Array): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const saltBuffer = salt.buffer.slice(salt.byteOffset, salt.byteOffset + salt.byteLength) as ArrayBuffer;
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

export async function hashAccountPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt);
  return `pbkdf2$${bytesToHex(salt)}$${derived}`;
}

export async function verifyAccountPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex || saltHex.length % 2 !== 0) return false;
  const actualHex = await derivePbkdf2(password, hexToBytes(saltHex));
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

// ==================== WORKSPACE INITIALIZATION & SEEDING ====================
export interface WorkspaceState {
  ownerUid: string;
  seeded: boolean;
  activeAccountId: string;
}

export async function ensureWorkspaceDoc(uid: string, email?: string | null): Promise<WorkspaceState> {
  const wsPath = `workspaces/${uid}`;
  try {
    const wsRef = doc(db, 'workspaces', uid);
    const snap = await getDocWithCacheFallback(wsRef);
    if (snap.exists()) {
      const data = snap.data();
      return {
        ownerUid: String(data.ownerUid || uid),
        seeded: Boolean(data.seeded),
        activeAccountId: typeof data.activeAccountId === 'string' ? data.activeAccountId : '',
      };
    }
    const payload = {
      ownerUid: uid,
      ...(email ? { ownerEmail: clampStr(email, 254) } : {}),
      seeded: false,
      activeAccountId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(wsRef, payload);
    return { ownerUid: uid, seeded: false, activeAccountId: '' };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, wsPath);
  }
}

export async function setWorkspaceActiveAccount(uid: string, accountId: string): Promise<void> {
  const wsPath = `workspaces/${uid}`;
  try {
    await updateDoc(doc(db, 'workspaces', uid), {
      activeAccountId: clampStr(accountId, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, wsPath);
  }
}

function buildCourseDocPayload(uid: string, subj: SubjectDefinition) {
  const color: SubjectColor =
    subj.color === 'amber' ||
    subj.color === 'emerald' ||
    subj.color === 'purple' ||
    subj.color === 'sky'
      ? subj.color
      : 'cyan';
  const name = clampStr(subj.name.trim(), 64, 'Курс');
  const tag = clampStr((subj.tag || makeSubjectTag(name)).trim().toUpperCase(), 12, 'SUB');
  return {
    id: sanitizeId(subj.id, 'subj'),
    ownerUid: uid,
    name: name.length >= 2 ? name : `${name} 1`,
    tag,
    mode: (subj.mode === 'kid' ? 'kid' : 'pro') as LearnerMode,
    ...(subj.description ? { description: clampStr(subj.description, 500) } : {}),
    color,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildTopicDocPayload(uid: string, lesson: Lesson) {
  const id = sanitizeId(lesson.id, makeSafeId('lesson'));
  const subject = sanitizeId(lesson.subject, 'python');
  const title = clampStr(lesson.title || lesson.topic || 'Тема', 160, 'Тема');
  const topic = clampStr(lesson.topic || title, 240, title);
  return {
    id,
    ownerUid: uid,
    slug: clampStr(sanitizeId(lesson.slug || id, id), 128),
    title,
    shortTitle: clampStr(lesson.shortTitle || title, 80),
    subject,
    topic,
    mode: (lesson.mode === 'kid' ? 'kid' : 'pro') as LearnerMode,
    summary: clampStr(lesson.summary || '', 2000),
    theorySections: Array.isArray(lesson.theorySections)
      ? lesson.theorySections.slice(0, 30).map((s) => ({
          heading: clampStr(s?.heading || '', 240),
          body: clampStr(s?.body || '', 6000),
        }))
      : [],
    examples: Array.isArray(lesson.examples)
      ? lesson.examples.slice(0, 20).map((ex) => ({
          id: sanitizeId(ex?.id || makeSafeId('ex'), 'ex'),
          title: clampStr(ex?.title || '', 200),
          filename: clampStr(ex?.filename || 'example.txt', 80),
          language: clampStr(ex?.language || 'text', 32),
          code: clampStr(ex?.code || '', 12000),
          explanation: clampStr(ex?.explanation || '', 2000),
        }))
      : [],
    cheatSheet: Array.isArray(lesson.cheatSheet)
      ? lesson.cheatSheet.slice(0, 40).map((c) => ({
          cmd: clampStr(c?.cmd || '', 200),
          desc: clampStr(c?.desc || '', 400),
        }))
      : [],
    isGenerated: lesson.isGenerated !== false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function buildTaskDocPayload(uid: string, task: PracticeTask) {
  const id = sanitizeId(task.id, makeSafeId('task'));
  const subject = sanitizeId(task.subject, 'python');
  const title = clampStr(task.title || task.topic || 'Задача', 160, 'Задача');
  const topic = clampStr(task.topic || title, 240, title);
  return {
    id,
    ownerUid: uid,
    ...(task.lessonId ? { lessonId: clampStr(sanitizeId(task.lessonId, ''), 128) } : {}),
    subject,
    topic,
    title,
    shortTitle: clampStr(task.shortTitle || title, 80),
    mode: (task.mode === 'kid' ? 'kid' : 'pro') as LearnerMode,
    taskType: (task.taskType === 'predict_output' ? 'predict_output' : 'fill_code') as PracticeTask['taskType'],
    language: clampStr(task.language || 'python', 40),
    prompt: clampStr(task.prompt || '', 4000),
    codeSnippet: clampStr(task.codeSnippet || '', 16000),
    starterInput: clampStr(task.starterInput || '', 4000),
    difficulty: clampStr(task.difficulty || 'middle', 40),
    ...(task.referenceHint ? { referenceHint: clampStr(task.referenceHint, 2000) } : {}),
    isGenerated: task.isGenerated !== false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function seedStarterCatalogOnce(uid: string, email?: string | null): Promise<void> {
  const wsPath = `workspaces/${uid}`;
  try {
    await ensureWorkspaceDoc(uid, email);
    const wsRef = doc(db, 'workspaces', uid);
    const wsSnap = await getDoc(wsRef);
    if (wsSnap.exists() && wsSnap.data().seeded === true) {
      return;
    }

    const batch = writeBatch(db);
    for (const subj of INITIAL_KNOWLEDGE_BASE.subjects) {
      const payload = buildCourseDocPayload(uid, subj);
      batch.set(doc(db, 'workspaces', uid, 'courses', payload.id), payload);
    }
    for (const lesson of INITIAL_KNOWLEDGE_BASE.lessons) {
      const payload = buildTopicDocPayload(uid, lesson);
      batch.set(doc(db, 'workspaces', uid, 'topics', payload.id), payload);
    }
    for (const task of INITIAL_KNOWLEDGE_BASE.tasks) {
      const payload = buildTaskDocPayload(uid, task);
      batch.set(doc(db, 'workspaces', uid, 'tasks', payload.id), payload);
    }
    batch.update(wsRef, {
      seeded: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, wsPath);
  }
}

// ==================== ACCOUNTS & AUTH ====================
export async function loadAccountsFromFirestore(uid: string): Promise<AccountProfile[]> {
  const colPath = `workspaces/${uid}/accounts`;
  try {
    const q = query(
      collection(db, 'workspaces', uid, 'accounts'),
      where('ownerUid', '==', uid),
      limit(100)
    );
    const snap = await getDocs(q);
    const items: AccountProfile[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        name: String(data.name || ''),
        role: data.role === 'admin' ? 'admin' : 'user',
        assignedSubjectIds: Array.isArray(data.assignedSubjectIds)
          ? data.assignedSubjectIds.map((x: unknown) => String(x))
          : [],
        createdAt: toIsoString(data.createdAt),
      };
    });
    items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colPath);
  }
}

export async function registerAccountInFirestore(
  uid: string,
  email: string | null | undefined,
  params: {
    name: string;
    password: string;
    role?: AccountRole;
    assignedSubjectIds?: string[];
  }
): Promise<{ account: AccountProfile; accounts: AccountProfile[] }> {
  const accountsPath = `workspaces/${uid}/accounts`;
  try {
    await ensureWorkspaceDoc(uid, email);
    const existingAccounts = await loadAccountsFromFirestore(uid);
    const cleanName = clampStr(params.name.trim(), 40);
    if (cleanName.length < 2) {
      throw new Error('Имя учётной записи должно содержать от 2 до 40 символов.');
    }
    if (existingAccounts.some((a) => a.name.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error('Учётная запись с таким именем уже существует.');
    }

    // Seed starter catalog cleanly on first admin registration if not yet seeded
    if (existingAccounts.length === 0) {
      await seedStarterCatalogOnce(uid, email);
    }

    const catalog = await loadCatalogFromFirestore(uid);
    const validCatalogIds = new Set(catalog.subjects.map((s) => s.id));
    const assignedSubjectIds =
      Array.isArray(params.assignedSubjectIds) && existingAccounts.length > 0
        ? params.assignedSubjectIds.filter((id) => validCatalogIds.has(id)).slice(0, 100)
        : catalog.subjects.map((s) => s.id).slice(0, 100);

    const accountId = makeSafeId('acc');
    const assignedRole: AccountRole = existingAccounts.length === 0 ? 'admin' : params.role === 'admin' ? 'admin' : 'user';
    const passwordHash = await hashAccountPassword(params.password);
    const defTheme = createDefaultTheme(accountId);

    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', uid, 'accounts', accountId), {
      id: accountId,
      ownerUid: uid,
      name: cleanName,
      role: assignedRole,
      assignedSubjectIds,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'workspaces', uid, 'accountSecrets', accountId), {
      accountId,
      ownerUid: uid,
      passwordHash,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'workspaces', uid, 'themes', accountId), {
      accountId,
      ownerUid: uid,
      presetId: defTheme.presetId,
      background: defTheme.background,
      surface: defTheme.surface,
      textPrimary: defTheme.textPrimary,
      textMuted: defTheme.textMuted,
      accent: defTheme.accent,
      success: defTheme.success,
      warning: defTheme.warning,
      secondary: defTheme.secondary,
      danger: defTheme.danger,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'workspaces', uid), {
      activeAccountId: accountId,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    const accounts = await loadAccountsFromFirestore(uid);
    const account =
      accounts.find((a) => a.id === accountId) || {
        id: accountId,
        name: cleanName,
        role: assignedRole,
        assignedSubjectIds,
        createdAt: new Date().toISOString(),
      };
    return { account, accounts };
  } catch (err) {
    if (err instanceof Error && (err.message.includes('Имя') || err.message.includes('существует'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, accountsPath);
  }
}

export async function verifyAccountSecretInFirestore(
  uid: string,
  accountId: string,
  password: string
): Promise<boolean> {
  const secretPath = `workspaces/${uid}/accountSecrets/${accountId}`;
  try {
    const snap = await getDoc(doc(db, 'workspaces', uid, 'accountSecrets', accountId));
    if (!snap.exists()) return false;
    const hash = String(snap.data().passwordHash || '');
    return verifyAccountPassword(password, hash);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, secretPath);
  }
}

export async function loginAccountInFirestore(
  uid: string,
  accountId: string,
  password: string
): Promise<{ account: AccountProfile; accounts: AccountProfile[] }> {
  const ok = await verifyAccountSecretInFirestore(uid, accountId, password);
  if (!ok) {
    throw new Error('Неверный пароль учётной записи.');
  }
  await setWorkspaceActiveAccount(uid, accountId);
  const accounts = await loadAccountsFromFirestore(uid);
  const account = accounts.find((a) => a.id === accountId);
  if (!account) {
    throw new Error('Учётная запись не найдена.');
  }
  return { account, accounts };
}

export async function updateStudentAssignmentsInFirestore(
  uid: string,
  studentId: string,
  assignedSubjectIds: string[]
): Promise<AccountProfile[]> {
  const accPath = `workspaces/${uid}/accounts/${studentId}`;
  try {
    const catalog = await loadCatalogFromFirestore(uid);
    const validIds = new Set(catalog.subjects.map((s) => s.id));
    const filtered = Array.from(new Set(assignedSubjectIds)).filter((id) => validIds.has(id)).slice(0, 100);
    await updateDoc(doc(db, 'workspaces', uid, 'accounts', studentId), {
      assignedSubjectIds: filtered,
      updatedAt: serverTimestamp(),
    });
    return await loadAccountsFromFirestore(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, accPath);
  }
}

export async function deleteAccountFromFirestore(
  uid: string,
  targetAccountId: string
): Promise<AccountProfile[]> {
  const accPath = `workspaces/${uid}/accounts/${targetAccountId}`;
  try {
    const [lpSnap, tpSnap, cwSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'workspaces', uid, 'lessonProgress'),
          where('ownerUid', '==', uid),
          where('accountId', '==', targetAccountId),
          limit(200)
        )
      ),
      getDocs(
        query(
          collection(db, 'workspaces', uid, 'taskProgress'),
          where('ownerUid', '==', uid),
          where('accountId', '==', targetAccountId),
          limit(200)
        )
      ),
      getDocs(
        query(
          collection(db, 'workspaces', uid, 'courseworks'),
          where('ownerUid', '==', uid),
          where('studentId', '==', targetAccountId),
          limit(200)
        )
      ),
    ]);

    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', uid, 'accounts', targetAccountId));
    batch.delete(doc(db, 'workspaces', uid, 'accountSecrets', targetAccountId));
    batch.delete(doc(db, 'workspaces', uid, 'themes', targetAccountId));
    lpSnap.docs.forEach((d) => batch.delete(d.ref));
    tpSnap.docs.forEach((d) => batch.delete(d.ref));
    cwSnap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();

    return await loadAccountsFromFirestore(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, accPath);
  }
}

// ==================== SHARED COURSE CATALOG ====================
export async function loadCatalogFromFirestore(uid: string): Promise<KnowledgeBase> {
  const basePath = `workspaces/${uid}`;
  try {
    const [coursesSnap, topicsSnap, tasksSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'workspaces', uid, 'courses'), where('ownerUid', '==', uid), limit(100))
      ),
      getDocs(
        query(collection(db, 'workspaces', uid, 'topics'), where('ownerUid', '==', uid), limit(250))
      ),
      getDocs(
        query(collection(db, 'workspaces', uid, 'tasks'), where('ownerUid', '==', uid), limit(400))
      ),
    ]);

    const subjects: SubjectDefinition[] = coursesSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        name: String(data.name || ''),
        tag: String(data.tag || 'SUB'),
        mode: data.mode === 'kid' ? 'kid' : 'pro',
        description: typeof data.description === 'string' ? data.description : undefined,
        color:
          data.color === 'amber' ||
          data.color === 'emerald' ||
          data.color === 'purple' ||
          data.color === 'sky'
            ? data.color
            : 'cyan',
        createdAt: toIsoString(data.createdAt),
      };
    });
    subjects.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

    const lessons: Lesson[] = topicsSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        slug: String(data.slug || d.id),
        title: String(data.title || ''),
        shortTitle: typeof data.shortTitle === 'string' ? data.shortTitle : undefined,
        subject: String(data.subject || ''),
        topic: String(data.topic || ''),
        mode: data.mode === 'kid' ? 'kid' : 'pro',
        summary: String(data.summary || ''),
        theorySections: Array.isArray(data.theorySections) ? data.theorySections : [],
        examples: Array.isArray(data.examples) ? data.examples : [],
        cheatSheet: Array.isArray(data.cheatSheet) ? data.cheatSheet : [],
        isGenerated: data.isGenerated !== false,
        completedCount: 0,
        createdAt: toIsoString(data.createdAt),
      };
    });

    const tasks: PracticeTask[] = tasksSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        lessonId: typeof data.lessonId === 'string' && data.lessonId ? data.lessonId : undefined,
        subject: String(data.subject || ''),
        topic: String(data.topic || ''),
        title: String(data.title || ''),
        shortTitle: typeof data.shortTitle === 'string' ? data.shortTitle : undefined,
        mode: data.mode === 'kid' ? 'kid' : 'pro',
        taskType: data.taskType === 'predict_output' ? 'predict_output' : 'fill_code',
        language: String(data.language || 'python'),
        prompt: String(data.prompt || ''),
        codeSnippet: String(data.codeSnippet || ''),
        starterInput: String(data.starterInput || ''),
        difficulty: String(data.difficulty || 'middle'),
        referenceHint: typeof data.referenceHint === 'string' ? data.referenceHint : undefined,
        isGenerated: data.isGenerated !== false,
        solved: false,
        attempts: [],
        createdAt: toIsoString(data.createdAt),
      };
    });

    return { subjects, lessons, tasks, suggestions: [] };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, basePath);
  }
}

export async function loadStudentKnowledgeBase(
  uid: string,
  account: AccountProfile
): Promise<{ catalog: KnowledgeBase; kb: KnowledgeBase }> {
  const catalog = await loadCatalogFromFirestore(uid);
  const assignedSet = new Set(
    Array.isArray(account.assignedSubjectIds) ? account.assignedSubjectIds : []
  );

  let lessonDocs: Array<{ lessonId: string; completedCount: number; lastCompletedAt?: string }> = [];
  let taskDocs: Array<{ taskId: string; solved: boolean; attempts: TaskAttempt[] }> = [];
  try {
    const [lpSnap, tpSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'workspaces', uid, 'lessonProgress'),
          where('ownerUid', '==', uid),
          where('accountId', '==', account.id),
          limit(250)
        )
      ),
      getDocs(
        query(
          collection(db, 'workspaces', uid, 'taskProgress'),
          where('ownerUid', '==', uid),
          where('accountId', '==', account.id),
          limit(400)
        )
      ),
    ]);
    lessonDocs = lpSnap.docs.map((d) => {
      const data = d.data();
      return {
        lessonId: String(data.lessonId || ''),
        completedCount: typeof data.completedCount === 'number' ? data.completedCount : 0,
        lastCompletedAt: typeof data.lastCompletedAt === 'string' ? data.lastCompletedAt : undefined,
      };
    });
    taskDocs = tpSnap.docs.map((d) => {
      const data = d.data();
      return {
        taskId: String(data.taskId || ''),
        solved: Boolean(data.solved),
        attempts: Array.isArray(data.attempts) ? data.attempts : [],
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `workspaces/${uid}/lessonProgress`);
  }

  const lpMap = new Map(lessonDocs.map((l) => [l.lessonId, l]));
  const tpMap = new Map(taskDocs.map((t) => [t.taskId, t]));

  const visibleSubjects = catalog.subjects.filter((s) => assignedSet.has(s.id));
  const visibleLessons = catalog.lessons
    .filter((l) => assignedSet.has(l.subject))
    .map((l) => {
      const lp = lpMap.get(l.id);
      return {
        ...l,
        completedCount: lp?.completedCount ?? 0,
        lastCompletedAt: lp?.lastCompletedAt,
      };
    });
  const visibleTasks = catalog.tasks
    .filter((t) => assignedSet.has(t.subject))
    .map((t) => {
      const tp = tpMap.get(t.id);
      return {
        ...t,
        solved: tp?.solved ?? false,
        attempts: tp?.attempts ?? [],
      };
    });

  return {
    catalog,
    kb: {
      subjects: visibleSubjects,
      lessons: visibleLessons,
      tasks: visibleTasks,
      suggestions: [],
    },
  };
}

export async function addCoursesToFirestore(
  uid: string,
  newSubjects: SubjectDefinition[],
  assignToAccountIds: string[]
): Promise<{ added: SubjectDefinition[]; catalog: KnowledgeBase; accounts: AccountProfile[] }> {
  const path = `workspaces/${uid}/courses`;
  try {
    const catalog = await loadCatalogFromFirestore(uid);
    const accounts = await loadAccountsFromFirestore(uid);
    const batch = writeBatch(db);
    const added: SubjectDefinition[] = [];

    for (const item of newSubjects) {
      if (
        catalog.subjects.some(
          (s) => s.name.toLowerCase() === item.name.toLowerCase() && s.mode === item.mode
        )
      ) {
        continue;
      }
      const payload = buildCourseDocPayload(uid, item);
      batch.set(doc(db, 'workspaces', uid, 'courses', payload.id), payload);
      added.push({
        ...item,
        id: payload.id,
        name: payload.name,
        tag: payload.tag,
        color: payload.color,
        createdAt: new Date().toISOString(),
      });
    }

    if (added.length > 0) {
      const targetIds = new Set(assignToAccountIds);
      for (const acc of accounts) {
        if (!targetIds.has(acc.id)) continue;
        const nextAssigned = Array.from(
          new Set([...(acc.assignedSubjectIds || []), ...added.map((s) => s.id)])
        ).slice(0, 100);
        batch.update(doc(db, 'workspaces', uid, 'accounts', acc.id), {
          assignedSubjectIds: nextAssigned,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    return {
      added,
      catalog: await loadCatalogFromFirestore(uid),
      accounts: await loadAccountsFromFirestore(uid),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteCourseFromFirestore(
  uid: string,
  subjectId: string
): Promise<{ catalog: KnowledgeBase; accounts: AccountProfile[] }> {
  const path = `workspaces/${uid}/courses/${subjectId}`;
  try {
    const [catalog, accounts] = await Promise.all([
      loadCatalogFromFirestore(uid),
      loadAccountsFromFirestore(uid),
    ]);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', uid, 'courses', subjectId));
    catalog.lessons
      .filter((l) => l.subject === subjectId)
      .forEach((l) => batch.delete(doc(db, 'workspaces', uid, 'topics', l.id)));
    catalog.tasks
      .filter((t) => t.subject === subjectId)
      .forEach((t) => batch.delete(doc(db, 'workspaces', uid, 'tasks', t.id)));

    for (const acc of accounts) {
      if (acc.assignedSubjectIds?.includes(subjectId)) {
        batch.update(doc(db, 'workspaces', uid, 'accounts', acc.id), {
          assignedSubjectIds: acc.assignedSubjectIds.filter((id) => id !== subjectId),
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
    return {
      catalog: await loadCatalogFromFirestore(uid),
      accounts: await loadAccountsFromFirestore(uid),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveTopicsToFirestore(uid: string, lessons: Lesson[]): Promise<KnowledgeBase> {
  const path = `workspaces/${uid}/topics`;
  try {
    const batch = writeBatch(db);
    for (const lesson of lessons) {
      const payload = buildTopicDocPayload(uid, lesson);
      batch.set(doc(db, 'workspaces', uid, 'topics', payload.id), payload);
    }
    await batch.commit();
    return await loadCatalogFromFirestore(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateMaterializedTopicInFirestore(uid: string, lesson: Lesson): Promise<void> {
  const path = `workspaces/${uid}/topics/${lesson.id}`;
  try {
    const payload = buildTopicDocPayload(uid, lesson);
    await updateDoc(doc(db, 'workspaces', uid, 'topics', lesson.id), {
      title: payload.title,
      shortTitle: payload.shortTitle,
      summary: payload.summary,
      theorySections: payload.theorySections,
      examples: payload.examples,
      cheatSheet: payload.cheatSheet,
      isGenerated: payload.isGenerated,
      mode: payload.mode,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTopicFromFirestore(uid: string, lessonId: string): Promise<KnowledgeBase> {
  const path = `workspaces/${uid}/topics/${lessonId}`;
  try {
    const catalog = await loadCatalogFromFirestore(uid);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'workspaces', uid, 'topics', lessonId));
    catalog.tasks
      .filter((t) => t.lessonId === lessonId)
      .forEach((t) => batch.delete(doc(db, 'workspaces', uid, 'tasks', t.id)));
    await batch.commit();
    return await loadCatalogFromFirestore(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveTasksToFirestore(uid: string, tasks: PracticeTask[]): Promise<KnowledgeBase> {
  const path = `workspaces/${uid}/tasks`;
  try {
    const batch = writeBatch(db);
    for (const task of tasks) {
      const payload = buildTaskDocPayload(uid, task);
      batch.set(doc(db, 'workspaces', uid, 'tasks', payload.id), payload);
    }
    await batch.commit();
    return await loadCatalogFromFirestore(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateMaterializedTaskInFirestore(uid: string, task: PracticeTask): Promise<void> {
  const path = `workspaces/${uid}/tasks/${task.id}`;
  try {
    const payload = buildTaskDocPayload(uid, task);
    await updateDoc(doc(db, 'workspaces', uid, 'tasks', task.id), {
      title: payload.title,
      shortTitle: payload.shortTitle,
      language: payload.language,
      prompt: payload.prompt,
      codeSnippet: payload.codeSnippet,
      starterInput: payload.starterInput,
      difficulty: payload.difficulty,
      ...(payload.referenceHint !== undefined ? { referenceHint: payload.referenceHint } : {}),
      isGenerated: payload.isGenerated,
      mode: payload.mode,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteTaskFromFirestore(uid: string, taskId: string): Promise<KnowledgeBase> {
  const path = `workspaces/${uid}/tasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', uid, 'tasks', taskId));
    return await loadCatalogFromFirestore(uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function replaceCatalogDiffInFirestore(
  uid: string,
  desiredCatalog: KnowledgeBase,
  currentRemoteCatalog: KnowledgeBase,
  opts?: {
    email?: string | null;
    desiredAccounts?: AccountProfile[];
    remoteAccounts?: AccountProfile[];
  }
): Promise<{ catalog: KnowledgeBase; accounts: AccountProfile[] }> {
  const basePath = `workspaces/${uid}`;
  try {
    const wsState = await ensureWorkspaceDoc(uid, opts?.email);

    type BatchAction = (batch: ReturnType<typeof writeBatch>) => void;
    const preActions: BatchAction[] = [];
    const actions: BatchAction[] = [];

    if (!wsState.seeded) {
      actions.push((batch) =>
        batch.update(doc(db, 'workspaces', uid), {
          seeded: true,
          updatedAt: serverTimestamp(),
        })
      );
    }

    const remoteCourseMap = new Map(currentRemoteCatalog.subjects.map((s) => [s.id, s]));
    const desiredCourseMap = new Map<string, SubjectDefinition>();
    for (const s of desiredCatalog.subjects) {
      const safeId = sanitizeId(s.id, 'subj');
      desiredCourseMap.set(safeId, { ...s, id: safeId });
    }

    for (const [id] of remoteCourseMap) {
      if (!desiredCourseMap.has(id)) {
        actions.push((batch) => batch.delete(doc(db, 'workspaces', uid, 'courses', id)));
      }
    }
    for (const [id, subj] of desiredCourseMap) {
      const existing = remoteCourseMap.get(id);
      const payload = buildCourseDocPayload(uid, subj);
      if (!existing) {
        actions.push((batch) => batch.set(doc(db, 'workspaces', uid, 'courses', id), payload));
      } else if (
        existing.name !== payload.name ||
        existing.tag !== payload.tag ||
        existing.mode !== payload.mode ||
        (existing.description || '') !== (payload.description || '') ||
        existing.color !== payload.color
      ) {
        actions.push((batch) =>
          batch.update(doc(db, 'workspaces', uid, 'courses', id), {
            name: payload.name,
            tag: payload.tag,
            mode: payload.mode,
            description: payload.description || '',
            color: payload.color,
            updatedAt: serverTimestamp(),
          })
        );
      }
    }

    const remoteLessonMap = new Map(currentRemoteCatalog.lessons.map((l) => [l.id, l]));
    const desiredLessonMap = new Map<string, Lesson>();
    for (const l of desiredCatalog.lessons) {
      const safeId = sanitizeId(l.id, makeSafeId('lesson'));
      desiredLessonMap.set(safeId, { ...l, id: safeId });
    }

    for (const [id] of remoteLessonMap) {
      if (!desiredLessonMap.has(id)) {
        actions.push((batch) => batch.delete(doc(db, 'workspaces', uid, 'topics', id)));
      }
    }
    for (const [id, lesson] of desiredLessonMap) {
      const existing = remoteLessonMap.get(id);
      const payload = buildTopicDocPayload(uid, lesson);
      if (!existing) {
        actions.push((batch) => batch.set(doc(db, 'workspaces', uid, 'topics', id), payload));
      } else {
        const immutableChanged =
          existing.subject !== payload.subject ||
          existing.topic !== payload.topic ||
          existing.slug !== payload.slug;
        if (immutableChanged) {
          preActions.push((batch) => batch.delete(doc(db, 'workspaces', uid, 'topics', id)));
          actions.push((batch) => batch.set(doc(db, 'workspaces', uid, 'topics', id), payload));
        } else {
          const contentChanged =
            existing.title !== payload.title ||
            (existing.shortTitle || '') !== payload.shortTitle ||
            (existing.summary || '') !== payload.summary ||
            existing.mode !== payload.mode ||
            (existing.isGenerated !== false) !== payload.isGenerated ||
            JSON.stringify(existing.theorySections || []) !== JSON.stringify(payload.theorySections) ||
            JSON.stringify(existing.examples || []) !== JSON.stringify(payload.examples) ||
            JSON.stringify(existing.cheatSheet || []) !== JSON.stringify(payload.cheatSheet);
          if (contentChanged) {
            actions.push((batch) =>
              batch.update(doc(db, 'workspaces', uid, 'topics', id), {
                title: payload.title,
                shortTitle: payload.shortTitle,
                summary: payload.summary,
                theorySections: payload.theorySections,
                examples: payload.examples,
                cheatSheet: payload.cheatSheet,
                isGenerated: payload.isGenerated,
                mode: payload.mode,
                updatedAt: serverTimestamp(),
              })
            );
          }
        }
      }
    }

    const remoteTaskMap = new Map(currentRemoteCatalog.tasks.map((t) => [t.id, t]));
    const desiredTaskMap = new Map<string, PracticeTask>();
    for (const t of desiredCatalog.tasks) {
      const safeId = sanitizeId(t.id, makeSafeId('task'));
      desiredTaskMap.set(safeId, { ...t, id: safeId });
    }

    for (const [id] of remoteTaskMap) {
      if (!desiredTaskMap.has(id)) {
        actions.push((batch) => batch.delete(doc(db, 'workspaces', uid, 'tasks', id)));
      }
    }
    for (const [id, task] of desiredTaskMap) {
      const existing = remoteTaskMap.get(id);
      const payload = buildTaskDocPayload(uid, task);
      if (!existing) {
        actions.push((batch) => batch.set(doc(db, 'workspaces', uid, 'tasks', id), payload));
      } else {
        const immutableChanged =
          existing.subject !== payload.subject ||
          existing.topic !== payload.topic ||
          (existing.lessonId || '') !== (payload.lessonId || '') ||
          existing.taskType !== payload.taskType;
        if (immutableChanged) {
          preActions.push((batch) => batch.delete(doc(db, 'workspaces', uid, 'tasks', id)));
          actions.push((batch) => batch.set(doc(db, 'workspaces', uid, 'tasks', id), payload));
        } else {
          const contentChanged =
            existing.title !== payload.title ||
            (existing.shortTitle || '') !== payload.shortTitle ||
            existing.mode !== payload.mode ||
            existing.language !== payload.language ||
            existing.prompt !== payload.prompt ||
            existing.codeSnippet !== payload.codeSnippet ||
            existing.starterInput !== payload.starterInput ||
            existing.difficulty !== payload.difficulty ||
            (existing.referenceHint || '') !== (payload.referenceHint || '') ||
            (existing.isGenerated !== false) !== payload.isGenerated;
          if (contentChanged) {
            actions.push((batch) =>
              batch.update(doc(db, 'workspaces', uid, 'tasks', id), {
                title: payload.title,
                shortTitle: payload.shortTitle,
                language: payload.language,
                prompt: payload.prompt,
                codeSnippet: payload.codeSnippet,
                starterInput: payload.starterInput,
                difficulty: payload.difficulty,
                referenceHint: payload.referenceHint || '',
                isGenerated: payload.isGenerated,
                mode: payload.mode,
                updatedAt: serverTimestamp(),
              })
            );
          }
        }
      }
    }

    // Sync assignedSubjectIds for remote accounts if desiredAccounts provided
    if (opts?.desiredAccounts && opts?.remoteAccounts) {
      const validIds = new Set(desiredCourseMap.keys());
      const desiredAccMap = new Map(opts.desiredAccounts.map((a) => [a.id, a]));
      for (const remoteAcc of opts.remoteAccounts) {
        const localAcc = desiredAccMap.get(remoteAcc.id);
        if (!localAcc || !Array.isArray(localAcc.assignedSubjectIds)) continue;
        const nextIds = Array.from(new Set(localAcc.assignedSubjectIds))
          .filter((id) => validIds.has(id))
          .slice(0, 100);
        const prevIds = Array.isArray(remoteAcc.assignedSubjectIds) ? remoteAcc.assignedSubjectIds : [];
        if (JSON.stringify(prevIds) !== JSON.stringify(nextIds)) {
          actions.push((batch) =>
            batch.update(doc(db, 'workspaces', uid, 'accounts', remoteAcc.id), {
              assignedSubjectIds: nextIds,
              updatedAt: serverTimestamp(),
            })
          );
        }
      }
    }

    const runChunked = async (list: BatchAction[]) => {
      const CHUNK = 350;
      for (let i = 0; i < list.length; i += CHUNK) {
        const batch = writeBatch(db);
        for (const fn of list.slice(i, i + CHUNK)) {
          fn(batch);
        }
        await batch.commit();
      }
    };

    if (preActions.length > 0) await runChunked(preActions);
    if (actions.length > 0) await runChunked(actions);

    const [catalog, accounts] = await Promise.all([
      loadCatalogFromFirestore(uid),
      loadAccountsFromFirestore(uid),
    ]);
    return { catalog, accounts };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, basePath);
  }
}


// ==================== PROGRESS ====================
export async function saveLessonProgressInFirestore(
  uid: string,
  accountId: string,
  lessonId: string,
  completedCount: number,
  lastCompletedAt?: string
): Promise<void> {
  const progId = makeProgressDocId(accountId, lessonId);
  const path = `workspaces/${uid}/lessonProgress/${progId}`;
  try {
    const ref = doc(db, 'workspaces', uid, 'lessonProgress', progId);
    const snap = await getDoc(ref);
    const safeCount = Math.max(0, Math.min(10000, Math.floor(completedCount)));
    if (snap.exists()) {
      await updateDoc(ref, {
        completedCount: safeCount,
        ...(lastCompletedAt ? { lastCompletedAt: clampStr(lastCompletedAt, 64) } : { lastCompletedAt: '' }),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: progId,
        ownerUid: uid,
        accountId: sanitizeId(accountId, 'acc'),
        lessonId: sanitizeId(lessonId, 'lesson'),
        completedCount: safeCount,
        ...(lastCompletedAt ? { lastCompletedAt: clampStr(lastCompletedAt, 64) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveTaskProgressInFirestore(
  uid: string,
  accountId: string,
  taskId: string,
  solved: boolean,
  attempts: TaskAttempt[]
): Promise<void> {
  const progId = makeProgressDocId(accountId, taskId);
  const path = `workspaces/${uid}/taskProgress/${progId}`;
  try {
    const ref = doc(db, 'workspaces', uid, 'taskProgress', progId);
    const snap = await getDoc(ref);
    const boundedAttempts = attempts.slice(0, 30).map((a) => ({
      id: clampStr(a.id, 64),
      answer: clampStr(a.answer, 4000),
      isCorrect: Boolean(a.isCorrect),
      verdict: clampStr(a.verdict, 400),
      explanation: clampStr(a.explanation, 2000),
      hints: Array.isArray(a.hints) ? a.hints.slice(0, 8).map((h) => clampStr(h, 400)) : [],
      createdAt: clampStr(a.createdAt, 64),
    }));
    if (snap.exists()) {
      await updateDoc(ref, {
        solved: Boolean(solved),
        attempts: boundedAttempts,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: progId,
        ownerUid: uid,
        accountId: sanitizeId(accountId, 'acc'),
        taskId: sanitizeId(taskId, 'task'),
        solved: Boolean(solved),
        attempts: boundedAttempts,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ==================== COURSEWORKS ====================
function sanitizeCourseworkFiles(files: CourseworkFile[]): CourseworkFile[] {
  const clean = files
    .slice(0, 30)
    .map((f, idx) => ({
      id: sanitizeId(f.id || `file-${idx + 1}`, `file-${idx + 1}`),
      filename: clampStr((f.filename || `file_${idx + 1}.txt`).trim(), 80, `file_${idx + 1}.txt`),
      language: clampStr((f.language || 'text').trim(), 32, 'text'),
      code: clampStr(typeof f.code === 'string' ? f.code : '', 50000),
    }));
  if (clean.length === 0) {
    return [{ id: 'file-1', filename: 'main.py', language: 'python', code: '' }];
  }
  return clean;
}

export async function loadCourseworksFromFirestore(
  uid: string,
  studentId?: string
): Promise<CourseworkProject[]> {
  const path = `workspaces/${uid}/courseworks`;
  try {
    const q = studentId
      ? query(
          collection(db, 'workspaces', uid, 'courseworks'),
          where('ownerUid', '==', uid),
          where('studentId', '==', studentId),
          limit(100)
        )
      : query(
          collection(db, 'workspaces', uid, 'courseworks'),
          where('ownerUid', '==', uid),
          limit(100)
        );
    const snap = await getDocs(q);
    const list: CourseworkProject[] = snap.docs.map((d) => {
      const data = d.data();
      const status: CourseworkStatus =
        data.status === 'in_progress' ||
        data.status === 'submitted' ||
        data.status === 'reviewed'
          ? data.status
          : 'draft';
      return {
        id: String(data.id || d.id),
        studentId: String(data.studentId || ''),
        subjectId: String(data.subjectId || 'general'),
        title: String(data.title || 'Без названия'),
        description: String(data.description || ''),
        language: String(data.language || 'python'),
        status,
        entryFile: String(data.entryFile || 'main.py'),
        files: Array.isArray(data.files) ? sanitizeCourseworkFiles(data.files) : [],
        studentNotes: String(data.studentNotes || ''),
        teacherComment: String(data.teacherComment || ''),
        grade: String(data.grade || ''),
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
    list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createCourseworkInFirestore(
  uid: string,
  studentId: string,
  input: {
    subjectId: string;
    title: string;
    description: string;
    language: string;
    entryFile: string;
    initialCode: string;
  }
): Promise<CourseworkProject> {
  const cwId = makeSafeId('cw');
  const path = `workspaces/${uid}/courseworks/${cwId}`;
  try {
    const cleanTitle = clampStr(input.title.trim(), 120);
    if (cleanTitle.length < 2) {
      throw new Error('Название курсовой должно содержать минимум 2 символа.');
    }
    const cleanLang = clampStr(input.language.trim() || 'python', 32);
    const cleanEntry = clampStr(input.entryFile.trim() || 'main.py', 80);
    const files = sanitizeCourseworkFiles([
      {
        id: 'file-1',
        filename: cleanEntry,
        language: cleanLang,
        code: input.initialCode,
      },
    ]);
    const payload = {
      id: cwId,
      ownerUid: uid,
      studentId: sanitizeId(studentId, 'acc'),
      subjectId: sanitizeId(input.subjectId || 'general', 'general'),
      title: cleanTitle,
      description: clampStr(input.description.trim(), 2000),
      language: cleanLang,
      status: 'draft' as CourseworkStatus,
      entryFile: cleanEntry,
      files,
      studentNotes: '',
      teacherComment: '',
      grade: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'workspaces', uid, 'courseworks', cwId), payload);
    const nowIso = new Date().toISOString();
    return {
      ...payload,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('Название курсовой')) throw err;
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCourseworkStudentContentInFirestore(
  uid: string,
  project: CourseworkProject
): Promise<void> {
  const path = `workspaces/${uid}/courseworks/${project.id}`;
  try {
    const files = sanitizeCourseworkFiles(project.files);
    const entryFile = files.some((f) => f.filename === project.entryFile)
      ? project.entryFile
      : files[0].filename;
    await updateDoc(doc(db, 'workspaces', uid, 'courseworks', project.id), {
      subjectId: sanitizeId(project.subjectId || 'general', 'general'),
      title: clampStr(project.title.trim(), 120, 'Курсовой проект'),
      description: clampStr(project.description, 2000),
      language: clampStr(project.language || 'python', 32),
      status: project.status === 'submitted' ? 'submitted' : project.status === 'in_progress' ? 'in_progress' : 'draft',
      entryFile: clampStr(entryFile, 80),
      files,
      studentNotes: clampStr(project.studentNotes, 4000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCourseworkReviewInFirestore(
  uid: string,
  courseworkId: string,
  review: { status: CourseworkStatus; teacherComment: string; grade: string }
): Promise<void> {
  const path = `workspaces/${uid}/courseworks/${courseworkId}`;
  try {
    await updateDoc(doc(db, 'workspaces', uid, 'courseworks', courseworkId), {
      status: review.status,
      teacherComment: clampStr(review.teacherComment, 2000),
      grade: clampStr(review.grade, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCourseworkFromFirestore(uid: string, courseworkId: string): Promise<void> {
  const path = `workspaces/${uid}/courseworks/${courseworkId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', uid, 'courseworks', courseworkId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// ==================== PER-USER COLOR THEMES ====================
export async function loadThemeForAccountFromFirestore(
  uid: string,
  accountId: string
): Promise<UserThemeSettings> {
  const path = `workspaces/${uid}/themes/${accountId}`;
  try {
    const snap = await getDocWithCacheFallback(doc(db, 'workspaces', uid, 'themes', accountId));
    if (!snap.exists()) {
      return createDefaultTheme(accountId);
    }
    const data = snap.data();
    return normalizeThemeSettings(accountId, {
      ...data,
      updatedAt: toIsoString(data.updatedAt),
    });
  } catch (err) {
    if (isClientOfflineError(err)) {
      return createDefaultTheme(accountId);
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveThemeForAccountInFirestore(
  uid: string,
  theme: UserThemeSettings
): Promise<UserThemeSettings> {
  const safeId = sanitizeId(theme.accountId, 'acc');
  const path = `workspaces/${uid}/themes/${safeId}`;
  try {
    const ref = doc(db, 'workspaces', uid, 'themes', safeId);
    const snap = await getDocWithCacheFallback(ref);
    const clean = normalizeThemeSettings(safeId, theme);
    const validateHex = (v: string, d: string) => (isValidHexColor(v) ? v : d);
    const def = createDefaultTheme(safeId);
    const colorPayload = {
      presetId: clean.presetId,
      background: validateHex(clean.background, def.background),
      surface: validateHex(clean.surface, def.surface),
      textPrimary: validateHex(clean.textPrimary, def.textPrimary),
      textMuted: validateHex(clean.textMuted, def.textMuted),
      accent: validateHex(clean.accent, def.accent),
      success: validateHex(clean.success, def.success),
      warning: validateHex(clean.warning, def.warning),
      secondary: validateHex(clean.secondary, def.secondary),
      danger: validateHex(clean.danger, def.danger),
    };

    if (snap.exists()) {
      await updateDoc(ref, {
        ...colorPayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        accountId: safeId,
        ownerUid: uid,
        ...colorPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      ...clean,
      ...colorPayload,
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

// ==================== CONNECTION SETTINGS ====================
export async function loadConnectionFromFirestore(uid: string): Promise<ConnectionSettings | null> {
  const path = `workspaces/${uid}/settings/connection`;
  try {
    const snap = await getDocWithCacheFallback(doc(db, 'workspaces', uid, 'settings', 'connection'));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      provider: data.provider === 'groq' || data.provider === 'custom' ? data.provider : 'gemini',
      groqModel: String(data.groqModel || 'llama-3.3-70b-versatile'),
      customBaseUrl: String(data.customBaseUrl || 'http://127.0.0.1:11434/v1'),
      customModel: String(data.customModel || 'qwen2.5-coder:7b'),
      customDialect: data.customDialect === 'ollama' ? 'ollama' : 'openai',
      responseSpeed: data.responseSpeed === 'deep' ? 'deep' : 'fast',
    };
  } catch (err) {
    if (isClientOfflineError(err)) {
      return null;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function saveConnectionInFirestore(
  uid: string,
  conn: ConnectionSettings
): Promise<void> {
  const path = `workspaces/${uid}/settings/connection`;
  try {
    const ref = doc(db, 'workspaces', uid, 'settings', 'connection');
    const snap = await getDocWithCacheFallback(ref);
    const fields = {
      provider: conn.provider,
      groqModel: clampStr(conn.groqModel, 120),
      customBaseUrl: clampStr(conn.customBaseUrl, 300),
      customModel: clampStr(conn.customModel, 120),
      customDialect: conn.customDialect === 'ollama' ? 'ollama' : 'openai',
      responseSpeed: conn.responseSpeed === 'deep' ? 'deep' : 'fast',
    };
    if (snap.exists()) {
      await updateDoc(ref, {
        ...fields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: 'connection',
        ownerUid: uid,
        ...fields,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}
