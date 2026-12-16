import 'dotenv/config';
import crypto from 'node:crypto';
import http from 'node:http';
import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { INITIAL_KNOWLEDGE_BASE } from './server/seedData.ts';
import { buildLinuxCliScript } from './server/cliTemplate.ts';
import type {
  AccountProfile,
  AccountRole,
  ConnectionSettings,
  ConnectionUpdatePayload,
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
  SubjectFilter,
  SubjectId,
  TaskAttempt,
  TaskDraft,
  TaskType,
  TopicDraft,
  TopicSuggestion,
} from './src/types.ts';

const PORT = 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const WORKSPACES_DIR = path.join(DATA_DIR, 'workspaces');
const COURSES_PATH = path.join(DATA_DIR, 'courses.json');
const ACCOUNTS_PATH = path.join(DATA_DIR, 'accounts.json');
const SESSIONS_PATH = path.join(DATA_DIR, 'sessions.json');
const CONN_PATH = path.join(DATA_DIR, 'connection.json');

interface StoredAccount extends AccountProfile {
  passwordHash: string;
  mode?: LearnerMode;
}

interface StudentWorkspace {
  assignedSubjectIds: string[];
  lessonProgress: Record<string, { completedCount: number; lastCompletedAt?: string }>;
  taskProgress: Record<string, { solved: boolean; attempts: TaskAttempt[] }>;
}

interface StoredSession {
  tokenHash: string;
  accountId: string;
  createdAt: string;
  expiresAt: string;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const DEFAULT_CONNECTION: ConnectionSettings = {
  provider: 'gemini',
  groqModel: 'llama-3.3-70b-versatile',
  customBaseUrl: process.env.CUSTOM_LLM_BASE_URL || 'http://127.0.0.1:11434/v1',
  customModel: process.env.CUSTOM_LLM_MODEL || 'qwen2.5-coder:7b',
  customDialect: 'openai',
  responseSpeed: 'fast',
};

function inferSubject(text: string, language?: string): SubjectId {
  const hay = `${text} ${language || ''}`.toLowerCase();
  if (
    /stm32|esp32|arduino|micropython|rtos|freertos|gpio|uart|spi|i2c|dma|isr|pwm|шим|регистр|микроконтроллер|встраиваем|embedded|volatile|mcu|\bc\b/.test(
      hay
    ) ||
    language?.toLowerCase() === 'c'
  ) {
    return 'embedded';
  }
  if (/python|asyncio|pytest|питон|пайтон|\.py|yield|dict|списк|цикл/.test(hay) || language?.toLowerCase() === 'python') {
    return 'python';
  }
  return 'linux';
}

function makeShortTitle(fullTitle: string, explicitShort?: string): string {
  const cleanExplicit = (explicitShort || '').trim();
  if (cleanExplicit) return cleanExplicit;
  const words = fullTitle
    .replace(/[«»"'():.,!?]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.slice(0, 3).join(' ') || 'Урок';
}

function normalizeSubject(
  val: unknown,
  fallbackText: string,
  language?: string,
  allowedSubjects?: SubjectDefinition[]
): SubjectId {
  if (typeof val === 'string' && val.trim()) {
    const trimmed = val.trim();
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
    if (allowedSubjects?.some((s) => s.id === trimmed)) return trimmed;
  }
  return inferSubject(fallbackText, language);
}

function makeSubjectTagServer(name: string): string {
  const clean = name.replace(/[^a-zA-Zа-яА-ЯёЁ0-9]/g, '').toUpperCase();
  if (clean.length >= 3) return clean.slice(0, 3);
  return clean || 'SUB';
}

function ensureDataDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(WORKSPACES_DIR)) fs.mkdirSync(WORKSPACES_DIR, { recursive: true });
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length);
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function toPublicAccount(acc: StoredAccount, fallbackAssignedIds?: string[]): AccountProfile {
  return {
    id: acc.id,
    name: acc.name,
    role: acc.role,
    assignedSubjectIds: Array.isArray(acc.assignedSubjectIds)
      ? [...acc.assignedSubjectIds]
      : fallbackAssignedIds,
    createdAt: acc.createdAt,
  };
}

function loadAccounts(): StoredAccount[] {
  ensureDataDirs();
  if (!fs.existsSync(ACCOUNTS_PATH)) return [];
  try {
    const raw = fs.readFileSync(ACCOUNTS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (a): a is StoredAccount =>
        Boolean(a && typeof a.id === 'string' && typeof a.name === 'string' && typeof a.passwordHash === 'string')
    );
  } catch {
    return [];
  }
}

function saveAccounts(accounts: StoredAccount[]): void {
  ensureDataDirs();
  fs.writeFileSync(ACCOUNTS_PATH, JSON.stringify(accounts, null, 2), 'utf8');
}

function loadSessions(): StoredSession[] {
  ensureDataDirs();
  if (!fs.existsSync(SESSIONS_PATH)) return [];
  try {
    const raw = fs.readFileSync(SESSIONS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    return parsed.filter(
      (s): s is StoredSession =>
        Boolean(s && s.tokenHash && s.accountId && s.expiresAt && new Date(s.expiresAt).getTime() > now)
    );
  } catch {
    return [];
  }
}

function saveSessions(sessions: StoredSession[]): void {
  ensureDataDirs();
  fs.writeFileSync(SESSIONS_PATH, JSON.stringify(sessions, null, 2), 'utf8');
}

function createSession(accountId: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(token);
  const sessions = loadSessions();
  sessions.push({
    tokenHash,
    accountId,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  });
  saveSessions(sessions);
  return token;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  const attrs = [
    `ns_sid=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Max-Age=2592000',
    isHttps ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  const attrs = [
    'ns_sid=',
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function getAuthenticatedAccount(req: Request): StoredAccount | null {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies.ns_sid;
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const sessions = loadSessions();
  const session = sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) return null;
  const accounts = loadAccounts();
  return accounts.find((a) => a.id === session.accountId) || null;
}

function requireAccount(req: Request, res: Response): StoredAccount | null {
  const acc = getAuthenticatedAccount(req);
  if (!acc) {
    res.status(401).json({ error: 'Требуется вход в учётную запись.' });
    return null;
  }
  return acc;
}

function requireAdmin(req: Request, res: Response): StoredAccount | null {
  const acc = requireAccount(req, res);
  if (!acc) return null;
  if (acc.role !== 'admin') {
    res.status(403).json({ error: 'Доступно только администратору.' });
    return null;
  }
  return acc;
}

const FIREBASE_PROJECT_ID: string = (() => {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      return String(parsed.projectId || '');
    }
  } catch {
    // ignore missing config
  }
  return '';
})();

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedGoogleCerts && now < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Не удалось загрузить сертификаты Firebase Auth');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

async function verifyFirebaseBearerToken(
  req: Request
): Promise<{ uid: string; email: string } | null> {
  if (!FIREBASE_PROJECT_ID) return null;
  const authHeader = req.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
      email?: string;
      email_verified?: boolean;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string') return null;
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (payload.iat && payload.iat > nowSec + 300) return null;
    if (payload.email_verified !== true) return null;

    const certs = await getFirebasePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const validSig = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
    if (!validSig) return null;

    return {
      uid: payload.sub,
      email: String(payload.email || ''),
    };
  } catch {
    return null;
  }
}

type AiCaller =
  | { kind: 'firebase'; uid: string; email: string }
  | { kind: 'legacy'; account: StoredAccount };

function scopeFromAiCaller(caller: AiCaller): string {
  return caller.kind === 'firebase' ? `fb:${caller.uid}` : `acc:${caller.account.id}`;
}

async function resolveCallerScope(req: Request): Promise<string> {
  const fb = await verifyFirebaseBearerToken(req);
  if (fb) return `fb:${fb.uid}`;
  const acc = getAuthenticatedAccount(req);
  if (acc) return `acc:${acc.id}`;
  return 'default';
}

async function requireAiCaller(req: Request, res: Response): Promise<AiCaller | null> {
  const fb = await verifyFirebaseBearerToken(req);
  if (fb) {
    return { kind: 'firebase', uid: fb.uid, email: fb.email };
  }
  const acc = getAuthenticatedAccount(req);
  if (acc) {
    return { kind: 'legacy', account: acc };
  }
  res.status(401).json({ error: 'Требуется авторизация (Google / учётная запись).' });
  return null;
}

function getAccountWorkspacePath(accountId: string): string {
  if (!/^[a-z0-9_-]{3,64}$/i.test(accountId)) {
    throw new Error('Некорректный идентификатор учётной записи');
  }
  const resolved = path.resolve(WORKSPACES_DIR, `${accountId}.json`);
  if (!resolved.startsWith(WORKSPACES_DIR + path.sep)) {
    throw new Error('Недопустимый путь к базе учётной записи');
  }
  return resolved;
}

function mapLegacySubjectId(subjectId: string, mode?: LearnerMode): string {
  if (mode === 'kid') {
    if (subjectId === 'python') return 'python-kid';
    if (subjectId === 'embedded') return 'embedded-kid';
    if (subjectId === 'linux') return 'linux-kid';
  }
  return subjectId;
}

function sanitizeCatalog(raw: Partial<KnowledgeBase>): KnowledgeBase {
  const subjects: SubjectDefinition[] =
    Array.isArray(raw.subjects) && raw.subjects.length > 0
      ? raw.subjects
          .filter((s): s is SubjectDefinition => Boolean(s && typeof s.id === 'string' && typeof s.name === 'string'))
          .map((s) => ({
            id: s.id,
            name: s.name === 'Встраиваемые' ? 'Встраиваемые системы' : s.name,
            tag: s.tag || makeSubjectTagServer(s.name),
            mode: s.mode === 'kid' ? 'kid' : 'pro',
            description: s.description,
            color: s.color || 'cyan',
            createdAt: s.createdAt,
          }))
      : structuredClone(INITIAL_KNOWLEDGE_BASE.subjects);

  const subjectModeMap = new Map<string, LearnerMode>(subjects.map((s) => [s.id, s.mode]));

  const lessons: Lesson[] = (Array.isArray(raw.lessons) ? raw.lessons : []).map((l) => {
    const subject = normalizeSubject(l.subject, `${l.topic} ${l.title}`, undefined, subjects);
    const shortTitle = l.shortTitle || makeShortTitle(l.title);
    const courseMode = subjectModeMap.get(subject) || (l.mode === 'kid' ? 'kid' : 'pro');
    return {
      ...l,
      subject,
      mode: courseMode,
      shortTitle,
      completedCount: 0,
      lastCompletedAt: undefined,
    };
  });

  const tasks: PracticeTask[] = (Array.isArray(raw.tasks) ? raw.tasks : []).map((t) => {
    const subject = normalizeSubject(t.subject, `${t.topic} ${t.title}`, t.language, subjects);
    const shortTitle = t.shortTitle || makeShortTitle(t.title);
    const courseMode = subjectModeMap.get(subject) || (t.mode === 'kid' ? 'kid' : 'pro');
    return {
      ...t,
      subject,
      mode: courseMode,
      shortTitle,
      solved: false,
      attempts: [],
    };
  });

  const suggestions: TopicSuggestion[] = (Array.isArray(raw.suggestions) ? raw.suggestions : []).map((s) => {
    const subject = normalizeSubject(s.subject, `${s.topic} ${s.title}`, undefined, subjects);
    const shortTitle = s.shortTitle || makeShortTitle(s.title);
    const courseMode = subjectModeMap.get(subject) || (s.mode === 'kid' ? 'kid' : 'pro');
    return {
      ...s,
      subject,
      mode: courseMode,
      shortTitle,
    };
  });

  return { subjects, lessons, tasks, suggestions };
}

function loadGlobalCatalog(): KnowledgeBase {
  ensureDataDirs();
  if (!fs.existsSync(COURSES_PATH)) {
    const catalog = structuredClone(INITIAL_KNOWLEDGE_BASE);
    const subjectIds = new Set(catalog.subjects.map((s) => s.id));
    const lessonIds = new Set(catalog.lessons.map((l) => l.id));
    const taskIds = new Set(catalog.tasks.map((t) => t.id));

    // Migrate any legacy custom subjects/lessons/tasks from existing workspace files on first upgrade
    try {
      const files = fs.readdirSync(WORKSPACES_DIR).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        try {
          const parsed = JSON.parse(
            fs.readFileSync(path.join(WORKSPACES_DIR, file), 'utf8')
          ) as Partial<KnowledgeBase>;
          if (Array.isArray(parsed.subjects)) {
            for (const s of parsed.subjects) {
              if (!s || typeof s.id !== 'string' || typeof s.name !== 'string') continue;
              if (!subjectIds.has(s.id)) {
                subjectIds.add(s.id);
                catalog.subjects.push({
                  id: s.id,
                  name: s.name,
                  tag: s.tag || makeSubjectTagServer(s.name),
                  mode: s.mode === 'kid' ? 'kid' : 'pro',
                  description: s.description,
                  color: s.color || 'cyan',
                  createdAt: s.createdAt,
                });
              }
            }
          }
          if (Array.isArray(parsed.lessons)) {
            for (const l of parsed.lessons) {
              if (!l || typeof l.id !== 'string' || lessonIds.has(l.id)) continue;
              const mappedSubject = mapLegacySubjectId(l.subject, l.mode);
              const targetSubj = subjectIds.has(mappedSubject) ? mappedSubject : l.subject;
              if (!subjectIds.has(targetSubj)) continue;
              lessonIds.add(l.id);
              catalog.lessons.push({
                ...l,
                subject: targetSubj,
                completedCount: 0,
                lastCompletedAt: undefined,
              });
            }
          }
          if (Array.isArray(parsed.tasks)) {
            for (const t of parsed.tasks) {
              if (!t || typeof t.id !== 'string' || taskIds.has(t.id)) continue;
              const mappedSubject = mapLegacySubjectId(t.subject, t.mode);
              const targetSubj = subjectIds.has(mappedSubject) ? mappedSubject : t.subject;
              if (!subjectIds.has(targetSubj)) continue;
              taskIds.add(t.id);
              catalog.tasks.push({
                ...t,
                subject: targetSubj,
                solved: false,
                attempts: [],
              });
            }
          }
        } catch {
          // skip unreadable legacy workspace
        }
      }
    } catch {
      // ignore directory scan error
    }

    const sanitized = sanitizeCatalog(catalog);
    fs.writeFileSync(COURSES_PATH, JSON.stringify(sanitized, null, 2), 'utf8');
    return sanitized;
  }

  try {
    const raw = fs.readFileSync(COURSES_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<KnowledgeBase>;
    return sanitizeCatalog(parsed);
  } catch {
    const fresh = sanitizeCatalog(structuredClone(INITIAL_KNOWLEDGE_BASE));
    fs.writeFileSync(COURSES_PATH, JSON.stringify(fresh, null, 2), 'utf8');
    return fresh;
  }
}

function saveGlobalCatalog(catalog: KnowledgeBase): KnowledgeBase {
  ensureDataDirs();
  const clean = sanitizeCatalog(catalog);
  fs.writeFileSync(COURSES_PATH, JSON.stringify(clean, null, 2), 'utf8');
  return clean;
}

function filterValidSubjectIds(ids: unknown, catalog: KnowledgeBase): string[] {
  if (!Array.isArray(ids)) return [];
  const validSet = new Set(catalog.subjects.map((s) => s.id));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of ids) {
    if (typeof item === 'string' && validSet.has(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function saveStudentWorkspace(accountId: string, ws: StudentWorkspace): void {
  ensureDataDirs();
  const wsPath = getAccountWorkspacePath(accountId);
  fs.writeFileSync(wsPath, JSON.stringify(ws, null, 2), 'utf8');
}

function syncAccountAssignedIds(accountId: string, assignedSubjectIds: string[]): void {
  const accounts = loadAccounts();
  let changed = false;
  for (const acc of accounts) {
    if (acc.id === accountId) {
      acc.assignedSubjectIds = [...assignedSubjectIds];
      changed = true;
    }
  }
  if (changed) saveAccounts(accounts);
}

function loadStudentWorkspace(
  accountId: string,
  catalog: KnowledgeBase,
  fallbackMode?: LearnerMode,
  initialAssignedIds?: string[]
): StudentWorkspace {
  ensureDataDirs();
  const wsPath = getAccountWorkspacePath(accountId);
  const allSubjectIds = catalog.subjects.map((s) => s.id);

  if (!fs.existsSync(wsPath)) {
    const assigned =
      initialAssignedIds !== undefined
        ? filterValidSubjectIds(initialAssignedIds, catalog)
        : allSubjectIds;
    const fresh: StudentWorkspace = {
      assignedSubjectIds: assigned,
      lessonProgress: {},
      taskProgress: {},
    };
    saveStudentWorkspace(accountId, fresh);
    syncAccountAssignedIds(accountId, assigned);
    return fresh;
  }

  try {
    const raw = fs.readFileSync(wsPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StudentWorkspace> & Partial<KnowledgeBase>;

    if (Array.isArray(parsed.assignedSubjectIds)) {
      const assigned = filterValidSubjectIds(parsed.assignedSubjectIds, catalog);
      const ws: StudentWorkspace = {
        assignedSubjectIds: assigned,
        lessonProgress:
          parsed.lessonProgress && typeof parsed.lessonProgress === 'object'
            ? parsed.lessonProgress
            : {},
        taskProgress:
          parsed.taskProgress && typeof parsed.taskProgress === 'object'
            ? parsed.taskProgress
            : {},
      };
      if (assigned.length !== parsed.assignedSubjectIds.length) {
        saveStudentWorkspace(accountId, ws);
        syncAccountAssignedIds(accountId, assigned);
      }
      return ws;
    }

    // Legacy KnowledgeBase migration to StudentWorkspace
    const lessonProgress: StudentWorkspace['lessonProgress'] = {};
    if (Array.isArray(parsed.lessons)) {
      for (const l of parsed.lessons) {
        const count =
          typeof l.completedCount === 'number' && Number.isFinite(l.completedCount) && l.completedCount > 0
            ? Math.floor(l.completedCount)
            : 0;
        if (count > 0 && typeof l.id === 'string') {
          lessonProgress[l.id] = {
            completedCount: count,
            lastCompletedAt: l.lastCompletedAt,
          };
        }
      }
    }

    const taskProgress: StudentWorkspace['taskProgress'] = {};
    if (Array.isArray(parsed.tasks)) {
      for (const t of parsed.tasks) {
        if (!t || typeof t.id !== 'string') continue;
        const attempts = Array.isArray(t.attempts) ? t.attempts : [];
        if (t.solved || attempts.length > 0) {
          taskProgress[t.id] = {
            solved: Boolean(t.solved),
            attempts,
          };
        }
      }
    }

    const legacyAccount = loadAccounts().find((a) => a.id === accountId);
    const effectiveLegacyMode = fallbackMode || legacyAccount?.mode;
    const rawSubjectIds = Array.isArray(parsed.subjects)
      ? parsed.subjects.map((s) => mapLegacySubjectId(s.id, effectiveLegacyMode))
      : allSubjectIds;
    const assigned = filterValidSubjectIds(rawSubjectIds, catalog);

    const migrated: StudentWorkspace = {
      assignedSubjectIds: assigned.length > 0 ? assigned : allSubjectIds,
      lessonProgress,
      taskProgress,
    };
    saveStudentWorkspace(accountId, migrated);
    syncAccountAssignedIds(accountId, migrated.assignedSubjectIds);
    return migrated;
  } catch {
    const fresh: StudentWorkspace = {
      assignedSubjectIds: allSubjectIds,
      lessonProgress: {},
      taskProgress: {},
    };
    saveStudentWorkspace(accountId, fresh);
    syncAccountAssignedIds(accountId, allSubjectIds);
    return fresh;
  }
}

function buildAccountKnowledgeBase(
  accountId: string,
  catalogArg?: KnowledgeBase,
  workspaceArg?: StudentWorkspace
): KnowledgeBase {
  const catalog = catalogArg || loadGlobalCatalog();
  const ws = workspaceArg || loadStudentWorkspace(accountId, catalog);
  const assignedSet = new Set(ws.assignedSubjectIds);

  const subjects: SubjectDefinition[] = catalog.subjects
    .filter((s) => assignedSet.has(s.id))
    .map((s) => ({ ...s }));

  const lessons: Lesson[] = catalog.lessons
    .filter((l) => assignedSet.has(l.subject))
    .map((l) => {
      const prog = ws.lessonProgress[l.id];
      return {
        ...l,
        theorySections: l.theorySections.map((sec) => ({ ...sec })),
        examples: l.examples.map((ex) => ({ ...ex })),
        cheatSheet: l.cheatSheet.map((c) => ({ ...c })),
        completedCount: prog?.completedCount ?? 0,
        lastCompletedAt: prog?.lastCompletedAt,
      };
    });

  const tasks: PracticeTask[] = catalog.tasks
    .filter((t) => assignedSet.has(t.subject))
    .map((t) => {
      const tp = ws.taskProgress[t.id];
      return {
        ...t,
        solved: tp?.solved ?? false,
        attempts: tp?.attempts ? tp.attempts.map((a) => ({ ...a })) : [],
      };
    });

  const suggestions: TopicSuggestion[] = catalog.suggestions
    .filter((s) => assignedSet.has(s.subject))
    .map((s) => ({ ...s }));

  return { subjects, lessons, tasks, suggestions };
}

function loadConnectionSettings(): ConnectionSettings {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(CONN_PATH)) {
    return { ...DEFAULT_CONNECTION };
  }
  try {
    const raw = fs.readFileSync(CONN_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ConnectionSettings>;
    return {
      provider:
        parsed.provider === 'groq' || parsed.provider === 'custom' || parsed.provider === 'gemini'
          ? parsed.provider
          : DEFAULT_CONNECTION.provider,
      groqModel: parsed.groqModel || DEFAULT_CONNECTION.groqModel,
      customBaseUrl: parsed.customBaseUrl || DEFAULT_CONNECTION.customBaseUrl,
      customModel: parsed.customModel || DEFAULT_CONNECTION.customModel,
      customDialect: parsed.customDialect === 'ollama' ? 'ollama' : 'openai',
      responseSpeed: parsed.responseSpeed === 'deep' ? 'deep' : 'fast',
    };
  } catch {
    return { ...DEFAULT_CONNECTION };
  }
}

function saveConnectionSettings(next: Partial<ConnectionSettings>): ConnectionSettings {
  const current = loadConnectionSettings();
  const merged: ConnectionSettings = {
    provider:
      next.provider === 'groq' || next.provider === 'custom' || next.provider === 'gemini'
        ? next.provider
        : current.provider,
    groqModel: typeof next.groqModel === 'string' && next.groqModel.trim() ? next.groqModel.trim() : current.groqModel,
    customBaseUrl:
      typeof next.customBaseUrl === 'string' && next.customBaseUrl.trim()
        ? next.customBaseUrl.trim()
        : current.customBaseUrl,
    customModel:
      typeof next.customModel === 'string' && next.customModel.trim() ? next.customModel.trim() : current.customModel,
    customDialect: next.customDialect === 'ollama' ? 'ollama' : next.customDialect === 'openai' ? 'openai' : current.customDialect,
    responseSpeed: next.responseSpeed === 'deep' ? 'deep' : next.responseSpeed === 'fast' ? 'fast' : current.responseSpeed,
  };
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(CONN_PATH, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

interface ServerConnectionSettings extends ConnectionSettings {
  _serverGroqKey?: string;
}

const runtimeGroqKeys = new Map<string, string>();

function maskSecretKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return '****';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

function resolveGroqKeyInfo(scope = 'default'): {
  apiKey: string;
  keySource: 'runtime' | 'none';
  maskedKey?: string;
} {
  const runtimeKey = runtimeGroqKeys.get(scope);
  if (runtimeKey) {
    return {
      apiKey: runtimeKey,
      keySource: 'runtime',
      maskedKey: maskSecretKey(runtimeKey),
    };
  }
  return { apiKey: '', keySource: 'none' };
}

function setRuntimeGroqKey(scope: string, rawKey: string): void {
  const clean = rawKey.trim();
  if (!clean) return;
  if (clean.length < 8 || clean.length > 256 || /\s/.test(clean)) {
    throw new Error('Некорректный формат ключа Groq API (проверьте длину и отсутствие пробелов).');
  }
  runtimeGroqKeys.set(scope, clean);
}

function clearRuntimeGroqKey(scope: string): void {
  runtimeGroqKeys.delete(scope);
}

function mergeRequestConnection(
  rawBodyConn?: Partial<ConnectionSettings>,
  requestedProvider?: ProviderId,
  scope = 'default',
  overrideGroqKey?: string
): ServerConnectionSettings {
  const saved = loadConnectionSettings();
  const explicitKey = typeof overrideGroqKey === 'string' ? overrideGroqKey.trim() : '';
  const serverKey = explicitKey || resolveGroqKeyInfo(scope).apiKey;
  return {
    provider: requestedProvider || rawBodyConn?.provider || saved.provider,
    groqModel: rawBodyConn?.groqModel || saved.groqModel,
    customBaseUrl: rawBodyConn?.customBaseUrl || saved.customBaseUrl,
    customModel: rawBodyConn?.customModel || saved.customModel,
    customDialect: rawBodyConn?.customDialect || saved.customDialect,
    responseSpeed: rawBodyConn?.responseSpeed || saved.responseSpeed,
    _serverGroqKey: serverKey || undefined,
  };
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-zа-яё0-9]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'topic'
  );
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function getProviders(scope = 'default'): ProviderInfo[] {
  const saved = loadConnectionSettings();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
  const groqInfo = resolveGroqKeyInfo(scope);
  const hasGroq = Boolean(groqInfo.apiKey);
  const hasCustom = Boolean(process.env.CUSTOM_LLM_BASE_URL || saved.customBaseUrl);

  return [
    {
      id: 'gemini',
      label: 'Встроенная нейросеть (Gemini)',
      model: 'gemini-4-hydrogen',
      configured: hasGemini,
      activeByDefault: hasGemini || (!hasGroq && !hasCustom),
      requiresServerEnv: 'GEMINI_API_KEY',
    },
    {
      id: 'groq',
      label: 'Groq Cloud (LPU API)',
      model: saved.groqModel || 'llama-3.3-70b-versatile',
      configured: hasGroq,
      activeByDefault: !hasGemini && hasGroq,
      keySource: groqInfo.keySource,
      maskedKey: groqInfo.maskedKey,
    },
    {
      id: 'custom',
      label: 'Свой удалённый сервер',
      model: saved.customModel || process.env.CUSTOM_LLM_MODEL || 'remote-model',
      configured: hasCustom,
      activeByDefault: false,
      requiresServerEnv: 'CUSTOM_LLM_API_KEY (опционально)',
    },
  ];
}

function validateRemoteUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Некорректный адрес удалённого сервера: «${rawUrl}». Укажите URL вида https://... или http://...`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Адрес удалённого сервера должен начинаться с http:// или https://');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    throw new Error('Указанный служебный адрес запрещён.');
  }
  return parsed;
}

function modeInstructions(mode: LearnerMode): string {
  if (mode === 'kid') {
    return [
      'Аудитория: РЕБЁНОК БЕЗ ОПЫТА программирования (8–13 лет).',
      'Объясняй максимально понятно, дружелюбно, через живые аналогии (игры, роботы, коробки, рецепты).',
      'Не используй сложный жаргон без простого пояснения.',
      'Примеры кода делай короткими и наглядными с комментариями на русском.',
      'Подсказки должны подбадривать и мягко направлять к решению.',
    ].join(' ');
  }
  return [
    'Аудитория: ВЗРОСЛЫЙ ПРОГРАММИСТ С ОПЫТОМ.',
    'Пиши глубоко, технически точно и концентрированно: внутреннее устройство, пограничные случаи, production-паттерны, идиоматичный код.',
    'Избегай лишней «воды» и слишком длинных простыней текста — укладывайся в чёткие 2–3 раздела теории и 2 точных рабочих скрипта/примера.',
    'Подсказки в задачах должны быть точными, как на code review.',
  ].join(' ');
}

function extractJsonObject(rawText: string): unknown {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callRemoteLLMJson(
  conn: ServerConnectionSettings,
  systemInstruction: string,
  userPrompt: string
): Promise<unknown> {
  if (conn.provider === 'groq') {
    const apiKey = conn._serverGroqKey;
    if (!apiKey) {
      throw new Error(
        'Выбран провайдер Groq, но ключ API не задан. Укажите ключ Groq в настройках нейросети (Ctrl+M).'
      );
    }
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: conn.groqModel || 'llama-3.3-70b-versatile',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Groq API вернул ошибку (${response.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new Error('Groq API вернул пустой ответ.');
    }
    return extractJsonObject(content);
  }

  // Custom remote server
  const baseUrl = validateRemoteUrl(conn.customBaseUrl);
  const cleanBase = baseUrl.toString().replace(/\/$/, '');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (process.env.CUSTOM_LLM_API_KEY) {
    headers.Authorization = `Bearer ${process.env.CUSTOM_LLM_API_KEY}`;
  }

  if (conn.customDialect === 'ollama') {
    const endpoint = cleanBase.endsWith('/api/chat')
      ? cleanBase
      : cleanBase.replace(/\/v1$/, '') + '/api/chat';
    let response: globalThis.Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        signal: AbortSignal.timeout(45_000),
        headers,
        body: JSON.stringify({
          model: conn.customModel || 'qwen2.5-coder:7b',
          format: 'json',
          stream: false,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
    } catch (err) {
      throw new Error(
        `Не удалось подключиться к удалённому серверу (${endpoint}): ${err instanceof Error ? err.message : 'сеть недоступна'}`
      );
    }

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Удалённый Ollama-сервер вернул ошибку (${response.status}): ${errText.slice(0, 300)}`);
    }

    const data = (await response.json()) as { message?: { content?: string } };
    if (!data.message?.content) {
      throw new Error('Удалённый сервер вернул пустой ответ.');
    }
    return extractJsonObject(data.message.content);
  }

  // OpenAI-compatible /chat/completions
  const endpoint = cleanBase.endsWith('/chat/completions') ? cleanBase : `${cleanBase}/chat/completions`;
  let response: globalThis.Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(45_000),
      headers,
      body: JSON.stringify({
        model: conn.customModel || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
  } catch (err) {
    throw new Error(
      `Не удалось подключиться к удалённому серверу (${endpoint}): ${err instanceof Error ? err.message : 'сеть недоступна'}`
    );
  }

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Удалённый сервер вернул ошибку (${response.status}): ${errText.slice(0, 300)}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('Удалённый сервер вернул пустой ответ.');
  }
  return extractJsonObject(content);
}

function getGeminiThinkingLevel(conn: ConnectionSettings): ThinkingLevel {
  return conn.responseSpeed === 'deep' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
}

function subjectLabelForPrompt(subject?: SubjectFilter, subjectName?: string): string {
  if (subject === 'python') return 'Предмет: Python.';
  if (subject === 'embedded') return 'Предмет: Встраиваемые системы (микроконтроллеры, C/MicroPython, GPIO/UART/SPI/I2C/RTOS).';
  if (subject === 'linux') return 'Предмет: Линукс (консоль, bash, ядро, процессы, systemd, сети).';
  if (subject && subject !== 'all') return `Предмет: ${subjectName || subject}.`;
  return 'Определи подходящий предмет: python, embedded (встраиваемые системы) или linux.';
}

interface CourseLessonRef {
  id: string;
  title: string;
  shortTitle?: string;
  topic: string;
}

function sanitizeCourseLessons(raw: unknown): CourseLessonRef[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 30)
    .map((item) => ({
      id: String(item.id || '').trim(),
      title: String(item.title || '').trim(),
      shortTitle: typeof item.shortTitle === 'string' ? item.shortTitle.trim() : undefined,
      topic: String(item.topic || item.title || '').trim(),
    }))
    .filter((item) => Boolean(item.id && item.title));
}

function buildTheoryLinksPromptBlock(courseLessons: CourseLessonRef[]): string {
  const listLines =
    courseLessons.length > 0
      ? `\nДоступные темы курса (используй их точные ID для ссылок):\n${courseLessons
          .map((l) => `- ${l.id}: ${l.title}${l.shortTitle ? ` (${l.shortTitle})` : ''}`)
          .join('\n')}`
      : '';
  return `Внутри поля body разделов theorySections органично встраивай 2–4 кликабельные ссылки на смежные темы:
- Если подходящая тема есть в списке курса — пиши [[topic:ID_ТЕМЫ|текст ссылки]].
- Если нужной темы ещё нет в списке, но понятие стоит вынести в отдельную тему — пиши [[topic-query:Название новой темы|текст ссылки]].
Не ставь ссылки внутри блоков кода в обратных кавычках.${listLines}`;
}

async function generateLessonWithAI(
  topic: string,
  mode: LearnerMode,
  conn: ConnectionSettings,
  subjectHint?: SubjectFilter,
  subjectName?: string,
  courseLessons: CourseLessonRef[] = []
): Promise<Omit<Lesson, 'id' | 'slug' | 'createdAt'>> {
  const linksInstruction = buildTheoryLinksPromptBlock(courseLessons);
  const systemInstruction = `Ты — опытный наставник и автор интерактивного консольного Linux-учебника. Все ответы давай на русском языке. Будь лаконичным и практичным (2–3 ёмких раздела теории, 2 рабочих примера кода и 3–4 команды шпаргалки). ${subjectLabelForPrompt(subjectHint, subjectName)} Поле shortTitle должно содержать короткий заголовок строго из 2–3 слов для узкого меню консоли. ${modeInstructions(mode)}\n${linksInstruction}`;
  const prompt = `Пользователь хочет изучить тему: "${topic}".
Сгенерируй структурированный консольный урок с теорией (содержащей перекрёстные ссылки [[topic:...|...]] или [[topic-query:...|...]]), практическими примерами кода/скриптов и шпаргалкой команд.`;

  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON со схемой: {"title": string, "shortTitle": string, "subject": string, "summary": string, "theorySections": [{"heading": string, "body": string}], "examples": [{"title": string, "filename": string, "language": string, "code": string, "explanation": string}], "cheatSheet": [{"cmd": string, "desc": string}]}.`,
      prompt
    )) as Partial<Lesson>;

    const title = parsed.title || topic;
    const subject =
      subjectHint && subjectHint !== 'all'
        ? subjectHint
        : normalizeSubject(parsed.subject, `${topic} ${title}`);
    return {
      title,
      shortTitle: makeShortTitle(title, parsed.shortTitle),
      subject,
      topic,
      mode,
      summary: parsed.summary || '',
      theorySections: Array.isArray(parsed.theorySections) ? parsed.theorySections : [],
      examples: (Array.isArray(parsed.examples) ? parsed.examples : []).map((ex) => ({
        id: makeId('ex'),
        title: ex.title || 'Пример кода',
        filename: ex.filename || 'example.txt',
        language: ex.language || 'bash',
        code: ex.code || '',
        explanation: ex.explanation || '',
      })),
      cheatSheet: Array.isArray(parsed.cheatSheet) ? parsed.cheatSheet : [],
    };
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Заголовок урока' },
          shortTitle: { type: Type.STRING, description: 'Короткий заголовок из 2-3 слов' },
          subject: { type: Type.STRING, description: 'python | embedded | linux' },
          summary: { type: Type.STRING, description: 'Краткое описание (1-2 предложения)' },
          theorySections: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                heading: { type: Type.STRING },
                body: { type: Type.STRING },
              },
              required: ['heading', 'body'],
            },
          },
          examples: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                filename: { type: Type.STRING },
                language: { type: Type.STRING },
                code: { type: Type.STRING },
                explanation: { type: Type.STRING },
              },
              required: ['title', 'filename', 'language', 'code', 'explanation'],
            },
          },
          cheatSheet: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                cmd: { type: Type.STRING },
                desc: { type: Type.STRING },
              },
              required: ['cmd', 'desc'],
            },
          },
        },
        required: ['title', 'shortTitle', 'subject', 'summary', 'theorySections', 'examples', 'cheatSheet'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<Lesson>;
  const title = parsed.title || topic;
  const subject =
    subjectHint && subjectHint !== 'all'
      ? subjectHint
      : normalizeSubject(parsed.subject, `${topic} ${title}`);
  return {
    title,
    shortTitle: makeShortTitle(title, parsed.shortTitle),
    subject,
    topic,
    mode,
    summary: parsed.summary || '',
    theorySections: Array.isArray(parsed.theorySections) ? parsed.theorySections : [],
    examples: (Array.isArray(parsed.examples) ? parsed.examples : []).map((ex) => ({
      id: makeId('ex'),
      title: ex.title || 'Пример кода',
      filename: ex.filename || 'script.sh',
      language: ex.language || 'bash',
      code: ex.code || '',
      explanation: ex.explanation || '',
    })),
    cheatSheet: Array.isArray(parsed.cheatSheet) ? parsed.cheatSheet : [],
  };
}

async function askTheoryQuestionWithAI(params: {
  question: string;
  currentLessonTitle: string;
  currentLessonTopic: string;
  currentLessonSummary: string;
  mode: LearnerMode;
  conn: ConnectionSettings;
  subjectHint?: SubjectFilter;
  subjectName?: string;
  courseLessons: CourseLessonRef[];
}): Promise<Omit<Lesson, 'id' | 'slug' | 'createdAt'>> {
  const {
    question,
    currentLessonTitle,
    currentLessonTopic,
    currentLessonSummary,
    mode,
    conn,
    subjectHint,
    subjectName,
    courseLessons,
  } = params;
  const linksInstruction = buildTheoryLinksPromptBlock(courseLessons);
  const systemInstruction = `Ты — опытный наставник и автор интерактивного консольного учебного курса. Отвечай на русском языке. Пользователь задал уточняющий вопрос по теории — оформи ответ как полноценную, ёмкую новую тему курса (2–3 раздела теории, 1–2 рабочих примера кода и 2–4 пункта шпаргалки). ${subjectLabelForPrompt(subjectHint, subjectName)} Поле shortTitle — 2–3 слова для меню. ${modeInstructions(mode)}\n${linksInstruction}`;

  const prompt = `Текущая тема курса: "${currentLessonTitle}" (${currentLessonTopic}).
${currentLessonSummary ? `Краткое описание текущей темы: ${currentLessonSummary}\n` : ''}Вопрос ученика по теории:
"${question}"

Сформулируй чёткое название новой темы (поле title) и подробный ответ с практическими примерами, шпаргалкой и перекрёстными ссылками [[topic:...|...]] / [[topic-query:...|...]] в theorySections[].body.`;

  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON: {"title": string, "shortTitle": string, "subject": string, "summary": string, "theorySections": [{"heading": string, "body": string}], "examples": [{"title": string, "filename": string, "language": string, "code": string, "explanation": string}], "cheatSheet": [{"cmd": string, "desc": string}]}.`,
      prompt
    )) as Partial<Lesson>;

    const title = (parsed.title || question).trim().slice(0, 150);
    const subject =
      subjectHint && subjectHint !== 'all'
        ? subjectHint
        : normalizeSubject(parsed.subject, `${currentLessonTopic} ${question} ${title}`);
    return {
      title,
      shortTitle: makeShortTitle(title, parsed.shortTitle),
      subject,
      topic: title,
      mode,
      summary: parsed.summary || '',
      theorySections: Array.isArray(parsed.theorySections) ? parsed.theorySections : [],
      examples: (Array.isArray(parsed.examples) ? parsed.examples : []).map((ex) => ({
        id: makeId('ex'),
        title: ex.title || 'Пример кода',
        filename: ex.filename || 'example.txt',
        language: ex.language || 'bash',
        code: ex.code || '',
        explanation: ex.explanation || '',
      })),
      cheatSheet: Array.isArray(parsed.cheatSheet) ? parsed.cheatSheet : [],
    };
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Название новой темы, отвечающей на вопрос' },
          shortTitle: { type: Type.STRING, description: 'Короткий заголовок из 2-3 слов' },
          subject: { type: Type.STRING, description: 'Идентификатор предмета' },
          summary: { type: Type.STRING, description: 'Краткий ответ на вопрос (1-2 предложения)' },
          theorySections: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                heading: { type: Type.STRING },
                body: { type: Type.STRING },
              },
              required: ['heading', 'body'],
            },
          },
          examples: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                filename: { type: Type.STRING },
                language: { type: Type.STRING },
                code: { type: Type.STRING },
                explanation: { type: Type.STRING },
              },
              required: ['title', 'filename', 'language', 'code', 'explanation'],
            },
          },
          cheatSheet: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                cmd: { type: Type.STRING },
                desc: { type: Type.STRING },
              },
              required: ['cmd', 'desc'],
            },
          },
        },
        required: ['title', 'shortTitle', 'subject', 'summary', 'theorySections', 'examples', 'cheatSheet'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<Lesson>;
  const title = (parsed.title || question).trim().slice(0, 150);
  const subject =
    subjectHint && subjectHint !== 'all'
      ? subjectHint
      : normalizeSubject(parsed.subject, `${currentLessonTopic} ${question} ${title}`);
  return {
    title,
    shortTitle: makeShortTitle(title, parsed.shortTitle),
    subject,
    topic: title,
    mode,
    summary: parsed.summary || '',
    theorySections: Array.isArray(parsed.theorySections) ? parsed.theorySections : [],
    examples: (Array.isArray(parsed.examples) ? parsed.examples : []).map((ex) => ({
      id: makeId('ex'),
      title: ex.title || 'Пример кода',
      filename: ex.filename || 'example.txt',
      language: ex.language || 'bash',
      code: ex.code || '',
      explanation: ex.explanation || '',
    })),
    cheatSheet: Array.isArray(parsed.cheatSheet) ? parsed.cheatSheet : [],
  };
}

async function generateTaskWithAI(
  topic: string,
  mode: LearnerMode,
  taskType: TaskType,
  conn: ConnectionSettings,
  customPrompt?: string,
  subjectHint?: SubjectFilter,
  subjectName?: string
): Promise<Omit<PracticeTask, 'id' | 'solved' | 'attempts' | 'createdAt'>> {
  const systemInstruction = `Ты создаёшь интерактивные консольные задачи по программированию на русском языке. ${subjectLabelForPrompt(subjectHint, subjectName)} Поле shortTitle — 2–3 слова. ${modeInstructions(mode)}`;
  const typeInstruction =
    taskType === 'fill_code'
      ? 'Тип задачи: FILL_CODE (дописать недостающий фрагмент кода). В codeSnippet обязательно вставь маркер ___TODO___ в том месте, где пользователь должен дописать код/команду.'
      : 'Тип задачи: PREDICT_OUTPUT (угадать вывод программы). В codeSnippet дай законченный фрагмент кода, а пользователь должен предсказать, что именно программа выведет в консоль.';

  const prompt = `Сгенерируй практическую задачу по теме: "${topic}".
${typeInstruction}
${customPrompt ? `Дополнительное пожелание пользователя к задаче: "${customPrompt}".` : ''}`;

  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON: {"title": string, "shortTitle": string, "subject": string, "language": string, "prompt": string, "codeSnippet": string, "difficulty": "easy"|"middle"|"hard", "referenceHint": string}.`,
      prompt
    )) as Partial<PracticeTask>;

    const title = parsed.title || `Практика: ${topic}`;
    const subject =
      subjectHint && subjectHint !== 'all'
        ? subjectHint
        : normalizeSubject(parsed.subject, `${topic} ${title}`, parsed.language);
    return {
      subject,
      topic,
      title,
      shortTitle: makeShortTitle(title, parsed.shortTitle),
      mode,
      taskType,
      language: parsed.language || 'bash',
      prompt: parsed.prompt || '',
      codeSnippet: parsed.codeSnippet || '',
      starterInput: '',
      difficulty: parsed.difficulty || (mode === 'kid' ? 'easy' : 'middle'),
      referenceHint: parsed.referenceHint || '',
    };
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          shortTitle: { type: Type.STRING },
          subject: { type: Type.STRING },
          language: { type: Type.STRING },
          prompt: { type: Type.STRING },
          codeSnippet: { type: Type.STRING },
          difficulty: { type: Type.STRING },
          referenceHint: { type: Type.STRING },
        },
        required: ['title', 'shortTitle', 'subject', 'language', 'prompt', 'codeSnippet', 'difficulty', 'referenceHint'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<PracticeTask>;
  const title = parsed.title || `Практика: ${topic}`;
  const subject =
    subjectHint && subjectHint !== 'all'
      ? subjectHint
      : normalizeSubject(parsed.subject, `${topic} ${title}`, parsed.language);
  return {
    subject,
    topic,
    title,
    shortTitle: makeShortTitle(title, parsed.shortTitle),
    mode,
    taskType,
    language: parsed.language || 'bash',
    prompt: parsed.prompt || '',
    codeSnippet: parsed.codeSnippet || '',
    starterInput: '',
    difficulty: parsed.difficulty || (mode === 'kid' ? 'easy' : 'middle'),
    referenceHint: parsed.referenceHint || '',
  };
}

async function checkSolutionWithAI(
  task: PracticeTask,
  userAnswer: string,
  conn: ConnectionSettings
): Promise<{ isCorrect: boolean; verdict: string; explanation: string; hints: string[]; referenceAnswer?: string }> {
  const systemInstruction = `Ты — строгий, но справедливый проверяющий в консольном Linux-тренажёре. Отвечай на русском. ${modeInstructions(task.mode)}
Если решение верно по смыслу, поставь isCorrect: true.
Если решение неверно (isCorrect: false): НЕ выдавай готовый ответ (referenceAnswer оставь пустым), а дай 2–3 конкретные подсказки (hints).`;

  const prompt = `Тип задачи: ${task.taskType === 'fill_code' ? 'Дописать недостающий код в ___TODO___' : 'Угадать точный вывод программы'}
Язык: ${task.language}
Задание: ${task.prompt}
Код задачи:
${task.codeSnippet}

Эталонный ориентир: ${task.referenceHint || 'Оцени по коду выше'}
Попытка №${task.attempts.length + 1}. Ответ пользователя:
${userAnswer}`;

  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON: {"isCorrect": boolean, "verdict": string, "explanation": string, "hints": string[], "referenceAnswer": string}.`,
      prompt
    )) as { isCorrect?: boolean; verdict?: string; explanation?: string; hints?: string[]; referenceAnswer?: string };

    return {
      isCorrect: Boolean(parsed.isCorrect),
      verdict: parsed.verdict || (parsed.isCorrect ? 'Решение принято!' : 'Есть ошибка'),
      explanation: parsed.explanation || '',
      hints: Array.isArray(parsed.hints) ? parsed.hints : [],
      referenceAnswer: parsed.isCorrect ? task.referenceHint || parsed.referenceAnswer : undefined,
    };
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          isCorrect: { type: Type.BOOLEAN },
          verdict: { type: Type.STRING },
          explanation: { type: Type.STRING },
          hints: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          referenceAnswer: { type: Type.STRING },
        },
        required: ['isCorrect', 'verdict', 'explanation', 'hints'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    isCorrect?: boolean;
    verdict?: string;
    explanation?: string;
    hints?: string[];
    referenceAnswer?: string;
  };

  return {
    isCorrect: Boolean(parsed.isCorrect),
    verdict: parsed.verdict || (parsed.isCorrect ? 'Решение принято!' : 'Решение требует доработки'),
    explanation: parsed.explanation || '',
    hints: Array.isArray(parsed.hints) ? parsed.hints : [],
    referenceAnswer: parsed.isCorrect ? task.referenceHint || parsed.referenceAnswer : undefined,
  };
}

async function suggestTopicsWithAI(
  mode: LearnerMode,
  existingTopics: string[],
  conn: ConnectionSettings,
  subjectHint?: SubjectFilter,
  subjectName?: string
): Promise<TopicSuggestion[]> {
  const systemInstruction = `Ты подбираешь 5 интересных тем для изучения программирования в консольном Linux-тренажёре на русском языке. ${subjectLabelForPrompt(subjectHint, subjectName)} Поле shortTitle — 2–3 слова, описания короткие (1 предложение). ${modeInstructions(mode)}`;
  const prompt = `Предложи 5 свежих тем, не повторяя уже изученные: ${existingTopics.length ? existingTopics.join(', ') : 'пока нет'}.`;

  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON: {"suggestions": [{"subject": string, "topic": string, "title": string, "shortTitle": string, "description": string, "difficulty": "easy"|"middle"|"hard", "recommendedTaskType": "fill_code"|"predict_output"}]}.`,
      prompt
    )) as { suggestions?: Array<Partial<TopicSuggestion>> };

    return (parsed.suggestions || []).map((item) => {
      const title = item.title || item.topic || 'Новая тема';
      const subject =
        subjectHint && subjectHint !== 'all'
          ? subjectHint
          : normalizeSubject(item.subject, `${item.topic || ''} ${title}`);
      return {
        id: makeId('sug'),
        subject,
        topic: item.topic || 'Linux CLI',
        title,
        shortTitle: makeShortTitle(title, item.shortTitle),
        description: item.description || '',
        difficulty: item.difficulty || (mode === 'kid' ? 'easy' : 'middle'),
        mode,
        recommendedTaskType: item.recommendedTaskType === 'predict_output' ? 'predict_output' : 'fill_code',
      };
    });
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
      thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          suggestions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                subject: { type: Type.STRING },
                topic: { type: Type.STRING },
                title: { type: Type.STRING },
                shortTitle: { type: Type.STRING },
                description: { type: Type.STRING },
                difficulty: { type: Type.STRING },
                recommendedTaskType: { type: Type.STRING },
              },
              required: ['subject', 'topic', 'title', 'shortTitle', 'description', 'difficulty', 'recommendedTaskType'],
            },
          },
        },
        required: ['suggestions'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{"suggestions":[]}').trim()) as {
    suggestions?: Array<Partial<TopicSuggestion>>;
  };

  return (parsed.suggestions || []).map((item) => {
    const title = item.title || item.topic || 'Новая тема';
    const subject =
      subjectHint && subjectHint !== 'all'
        ? subjectHint
        : normalizeSubject(item.subject, `${item.topic || ''} ${title}`);
    return {
      id: makeId('sug'),
      subject,
      topic: item.topic || 'Linux CLI',
      title,
      shortTitle: makeShortTitle(title, item.shortTitle),
      description: item.description || '',
      difficulty: item.difficulty || (mode === 'kid' ? 'easy' : 'middle'),
      mode,
      recommendedTaskType: item.recommendedTaskType === 'predict_output' ? 'predict_output' : 'fill_code',
    };
  });
}

async function proposeSubjectsWithAI(params: {
  mode: LearnerMode;
  requestText?: string;
  isStandard?: boolean;
  existingSubjectNames: string[];
  refinePrompt?: string;
  previousItems?: SubjectDraft[];
  conn: ConnectionSettings;
}): Promise<SubjectDraft[]> {
  const { mode, requestText, isStandard, existingSubjectNames, refinePrompt, previousItems, conn } = params;
  const palette: SubjectColor[] = ['cyan', 'amber', 'emerald', 'purple', 'sky'];
  const systemInstruction = `Ты проектируешь учебные предметы (курсы) на русском языке. ${modeInstructions(mode)} Верни 3–5 подходящих курсов с коротким названием, 2–3-буквенным тегом (латиницей или кириллицей, заглавными) и кратким описанием в 1 предложение.`;

  let prompt = isStandard
    ? `Сформируй стандартный (базовый) набор дополнительных курсов для ученика, не повторяя уже имеющиеся: ${existingSubjectNames.join(', ') || 'нет'}.`
    : `Пожелание к новым курсам: "${requestText || 'программирование и технологии'}". Не повторяй уже имеющиеся: ${existingSubjectNames.join(', ') || 'нет'}.`;

  if (refinePrompt && previousItems && previousItems.length > 0) {
    prompt += `\nПредыдущий список предложений:\n${JSON.stringify(previousItems)}\nДоработай этот список по запросу: "${refinePrompt}".`;
  }

  let rawItems: Array<Partial<SubjectDraft>> = [];
  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON: {"items": [{"name": string, "tag": string, "description": string}]}.`,
      prompt
    )) as { items?: Array<Partial<SubjectDraft>> };
    rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  } else {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  tag: { type: Type.STRING },
                  description: { type: Type.STRING },
                },
                required: ['name', 'tag', 'description'],
              },
            },
          },
          required: ['items'],
        },
      },
    });
    const parsed = JSON.parse((response.text ?? '{"items":[]}').trim()) as { items?: Array<Partial<SubjectDraft>> };
    rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  }

  return rawItems
    .filter((item) => typeof item.name === 'string' && item.name.trim().length >= 2)
    .map((item, idx) => {
      const name = String(item.name).trim();
      const rawTag = String(item.tag || '').replace(/[^a-zA-Zа-яА-ЯёЁ0-9]/g, '').toUpperCase();
      return {
        tempId: makeId('dsub'),
        name,
        tag: rawTag.slice(0, 4) || makeSubjectTagServer(name),
        mode,
        description: String(item.description || '').trim(),
        color: palette[idx % palette.length],
      };
    });
}

async function proposeTopicsWithAI(params: {
  subjectName: string;
  mode: LearnerMode;
  requestText?: string;
  isStandard?: boolean;
  existingTopics: string[];
  refinePrompt?: string;
  previousItems?: TopicDraft[];
  conn: ConnectionSettings;
}): Promise<TopicDraft[]> {
  const { subjectName, mode, requestText, isStandard, existingTopics, refinePrompt, previousItems, conn } = params;
  const systemInstruction = `Ты методист, который составляет план тем для курса «${subjectName}» на русском языке. ${modeInstructions(mode)} Верни 4–6 чётких тем от простого к сложному. Поле shortTitle — строго 2–3 слова для узкой консоли.`;

  let prompt = isStandard
    ? `Сформируй стандартный (базовый) план тем для курса «${subjectName}», избегая дублей с уже существующими: ${existingTopics.join(', ') || 'нет'}.`
    : `Курс: «${subjectName}». Пожелание по темам: "${requestText || subjectName}". Избегай дублей с уже существующими: ${existingTopics.join(', ') || 'нет'}.`;

  if (refinePrompt && previousItems && previousItems.length > 0) {
    prompt += `\nТекущий черновик списка тем:\n${JSON.stringify(previousItems)}\nДоработай этот список по запросу: "${refinePrompt}".`;
  }

  let rawItems: Array<Partial<TopicDraft>> = [];
  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON: {"items": [{"topic": string, "title": string, "shortTitle": string, "description": string}]}.`,
      prompt
    )) as { items?: Array<Partial<TopicDraft>> };
    rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  } else {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  topic: { type: Type.STRING },
                  title: { type: Type.STRING },
                  shortTitle: { type: Type.STRING },
                  description: { type: Type.STRING },
                },
                required: ['topic', 'title', 'shortTitle', 'description'],
              },
            },
          },
          required: ['items'],
        },
      },
    });
    const parsed = JSON.parse((response.text ?? '{"items":[]}').trim()) as { items?: Array<Partial<TopicDraft>> };
    rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  }

  return rawItems
    .filter((item) => (item.title && item.title.trim()) || (item.topic && item.topic.trim()))
    .map((item) => {
      const title = String(item.title || item.topic || 'Новая тема').trim();
      const topic = String(item.topic || title).trim();
      return {
        tempId: makeId('dtop'),
        topic,
        title,
        shortTitle: makeShortTitle(title, item.shortTitle),
        description: String(item.description || '').trim(),
      };
    });
}

async function proposeTasksWithAI(params: {
  subjectName: string;
  topicTitle: string;
  mode: LearnerMode;
  requestText?: string;
  isStandard?: boolean;
  existingTaskTitles: string[];
  refinePrompt?: string;
  previousItems?: TaskDraft[];
  conn: ConnectionSettings;
}): Promise<TaskDraft[]> {
  const { subjectName, topicTitle, mode, requestText, isStandard, existingTaskTitles, refinePrompt, previousItems, conn } = params;
  const systemInstruction = `Ты методист, который планирует список практических задач по теме «${topicTitle}» курса «${subjectName}» на русском языке. ${modeInstructions(mode)} Верни 3–4 варианта задач (комбинация fill_code и predict_output). Поле shortTitle — строго 2–3 слова.`;

  let prompt = isStandard
    ? `Сформируй стандартный (базовый) набор практических задач для темы «${topicTitle}» (${subjectName}), не повторяя: ${existingTaskTitles.join(', ') || 'нет'}.`
    : `Тема: «${topicTitle}» (${subjectName}). Пожелание к задачам: "${requestText || topicTitle}". Не повторяй: ${existingTaskTitles.join(', ') || 'нет'}.`;

  if (refinePrompt && previousItems && previousItems.length > 0) {
    prompt += `\nТекущий черновик задач:\n${JSON.stringify(previousItems)}\nДоработай список по запросу: "${refinePrompt}".`;
  }

  let rawItems: Array<Partial<TaskDraft>> = [];
  if (conn.provider === 'groq' || conn.provider === 'custom') {
    const parsed = (await callRemoteLLMJson(
      conn,
      `${systemInstruction} Верни строго JSON: {"items": [{"title": string, "shortTitle": string, "taskType": "fill_code"|"predict_output", "difficulty": "easy"|"middle"|"hard", "description": string}]}.`,
      prompt
    )) as { items?: Array<Partial<TaskDraft>> };
    rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  } else {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(conn) },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  shortTitle: { type: Type.STRING },
                  taskType: { type: Type.STRING },
                  difficulty: { type: Type.STRING },
                  description: { type: Type.STRING },
                },
                required: ['title', 'shortTitle', 'taskType', 'difficulty', 'description'],
              },
            },
          },
          required: ['items'],
        },
      },
    });
    const parsed = JSON.parse((response.text ?? '{"items":[]}').trim()) as { items?: Array<Partial<TaskDraft>> };
    rawItems = Array.isArray(parsed.items) ? parsed.items : [];
  }

  return rawItems
    .filter((item) => item.title && item.title.trim())
    .map((item) => {
      const title = String(item.title).trim();
      return {
        tempId: makeId('dtsk'),
        title,
        shortTitle: makeShortTitle(title, item.shortTitle),
        taskType: item.taskType === 'predict_output' ? 'predict_output' : 'fill_code',
        difficulty: item.difficulty || (mode === 'kid' ? 'easy' : 'middle'),
        description: String(item.description || '').trim(),
      };
    });
}

async function reviewCourseworkWithAI(params: {
  title: string;
  description: string;
  language: string;
  files: Array<{ filename: string; language: string; code: string }>;
  studentNotes: string;
  conn: ConnectionSettings;
}): Promise<{ verdict: string; comments: string; scoreHint: string }> {
  const filesSummary = params.files
    .slice(0, 10)
    .map((f) => `--- FILE: ${f.filename} (${f.language}) ---\n${f.code.slice(0, 4000)}`)
    .join('\n\n');
  const prompt = `Проведи код-ревью курсового проекта ученика.
Название: ${params.title}
Язык: ${params.language}
Описание: ${params.description || 'не указано'}
Заметки ученика: ${params.studentNotes || 'нет'}

Файлы проекта:
${filesSummary}

Ответь строго на русском языке в формате JSON {"verdict": string, "comments": string, "scoreHint": string}.
В "comments" кратко разбери архитектуру, ошибки/риски и конкретные советы по улучшению.`;

  if (params.conn.provider !== 'gemini') {
    const data = (await callRemoteLLMJson(
      params.conn,
      'Ты строгий, но доброжелательный преподаватель программирования. Отвечай строго валидным JSON без markdown.',
      prompt
    )) as { verdict?: string; comments?: string; scoreHint?: string };
    return {
      verdict: String(data.verdict || 'Код проанализирован'),
      comments: String(data.comments || 'Рекомендуется проверить граничные случаи и обработку ошибок.'),
      scoreHint: String(data.scoreHint || 'Хорошая база'),
    };
  }

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction: 'Ты преподаватель программирования. Проводишь чёткое, практическое ревью учебного проекта на русском языке.',
      thinkingConfig: { thinkingLevel: getGeminiThinkingLevel(params.conn) },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          verdict: { type: Type.STRING },
          comments: { type: Type.STRING },
          scoreHint: { type: Type.STRING },
        },
        required: ['verdict', 'comments', 'scoreHint'],
      },
    },
  });
  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    verdict?: string;
    comments?: string;
    scoreHint?: string;
  };
  return {
    verdict: String(parsed.verdict || 'Проект проверен'),
    comments: String(parsed.comments || ''),
    scoreHint: String(parsed.scoreHint || ''),
  };
}

function stableCatalogItemKey(kind: 'subject' | 'lesson' | 'task', item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  if (kind === 'subject') {
    const s = item as SubjectDefinition;
    return JSON.stringify({
      id: s.id,
      name: s.name,
      tag: s.tag,
      mode: s.mode,
      description: s.description || '',
      color: s.color || 'cyan',
    });
  }
  if (kind === 'lesson') {
    const l = item as Lesson;
    return JSON.stringify({
      id: l.id,
      slug: l.slug,
      title: l.title,
      shortTitle: l.shortTitle || '',
      subject: l.subject,
      topic: l.topic,
      mode: l.mode,
      summary: l.summary || '',
      theorySections: l.theorySections || [],
      examples: l.examples || [],
      cheatSheet: l.cheatSheet || [],
      isGenerated: l.isGenerated !== false,
    });
  }
  const t = item as PracticeTask;
  return JSON.stringify({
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
  });
}

interface CatalogOverlapItem {
  kind: 'subject' | 'lesson' | 'task';
  id: string;
  label: string;
  base: unknown | null;
  local: unknown | null;
  remote: unknown | null;
}

function threeWayPartition<T extends { id: string; title?: string; name?: string }>(
  kind: 'subject' | 'lesson' | 'task',
  baseList: T[],
  localList: T[],
  remoteList: T[]
): {
  merged: Map<string, T>;
  overlaps: CatalogOverlapItem[];
  localChangesCount: number;
  remoteChangesCount: number;
} {
  const baseMap = new Map(baseList.map((item) => [item.id, item]));
  const localMap = new Map(localList.map((item) => [item.id, item]));
  const remoteMap = new Map(remoteList.map((item) => [item.id, item]));
  const allIds = new Set([...baseMap.keys(), ...localMap.keys(), ...remoteMap.keys()]);

  const merged = new Map<string, T>();
  const overlaps: CatalogOverlapItem[] = [];
  let localChangesCount = 0;
  let remoteChangesCount = 0;

  for (const id of allIds) {
    const b = baseMap.get(id) ?? null;
    const l = localMap.get(id) ?? null;
    const r = remoteMap.get(id) ?? null;

    const bk = b ? stableCatalogItemKey(kind, b) : '';
    const lk = l ? stableCatalogItemKey(kind, l) : '';
    const rk = r ? stableCatalogItemKey(kind, r) : '';

    const localChanged = bk !== lk;
    const remoteChanged = bk !== rk;

    if (localChanged) localChangesCount += 1;
    if (remoteChanged) remoteChangesCount += 1;

    if (!localChanged && !remoteChanged) {
      if (r) merged.set(id, r);
    } else if (localChanged && !remoteChanged) {
      if (l) merged.set(id, l);
    } else if (!localChanged && remoteChanged) {
      if (r) merged.set(id, r);
    } else if (lk === rk) {
      if (r) merged.set(id, r);
    } else {
      const label =
        (l as { name?: string; title?: string } | null)?.name ||
        (l as { name?: string; title?: string } | null)?.title ||
        (r as { name?: string; title?: string } | null)?.name ||
        (r as { name?: string; title?: string } | null)?.title ||
        (b as { name?: string; title?: string } | null)?.name ||
        (b as { name?: string; title?: string } | null)?.title ||
        id;
      overlaps.push({ kind, id, label, base: b, local: l, remote: r });
    }
  }

  return { merged, overlaps, localChangesCount, remoteChangesCount };
}

async function mergeCoursesWithAI(params: {
  baseCatalog: KnowledgeBase;
  localCatalog: KnowledgeBase;
  remoteCatalog: KnowledgeBase;
  conn: ConnectionSettings;
}): Promise<{
  canMerge: boolean;
  reason?: string;
  summary?: string;
  conflicts: string[];
  mergedCatalog?: KnowledgeBase;
}> {
  const baseCat = sanitizeCatalog(params.baseCatalog);
  const localCat = sanitizeCatalog(params.localCatalog);
  const remoteCat = sanitizeCatalog(params.remoteCatalog);

  const subPart = threeWayPartition('subject', baseCat.subjects, localCat.subjects, remoteCat.subjects);
  const lesPart = threeWayPartition('lesson', baseCat.lessons, localCat.lessons, remoteCat.lessons);
  const taskPart = threeWayPartition('task', baseCat.tasks, localCat.tasks, remoteCat.tasks);

  const allOverlaps = [...subPart.overlaps, ...lesPart.overlaps, ...taskPart.overlaps];

  // Also check cross-entity referential conflicts (e.g., remote deleted course while local added lessons/tasks inside it)
  const crossConflicts: string[] = [];
  for (const [, lesson] of lesPart.merged) {
    if (!subPart.merged.has(lesson.subject) && !subPart.overlaps.some((o) => o.id === lesson.subject)) {
      crossConflicts.push(`Тема «${lesson.title}» ссылается на удалённый курс (${lesson.subject}).`);
    }
  }
  for (const [, task] of taskPart.merged) {
    if (!subPart.merged.has(task.subject) && !subPart.overlaps.some((o) => o.id === task.subject)) {
      crossConflicts.push(`Задача «${task.title}» ссылается на удалённый курс (${task.subject}).`);
    }
  }

  if (crossConflicts.length > 0) {
    return {
      canMerge: false,
      reason: 'Обнаружены структурные противоречия между удалением курса и добавлением тем/задач в другой версии.',
      conflicts: crossConflicts,
    };
  }

  // Non-overlapping edits on both sides can be cleanly combined without risking data loss
  if (allOverlaps.length === 0) {
    const mergedCatalog = sanitizeCatalog({
      subjects: Array.from(subPart.merged.values()),
      lessons: Array.from(lesPart.merged.values()),
      tasks: Array.from(taskPart.merged.values()),
      suggestions: [],
    });
    return {
      canMerge: true,
      summary: `Автоматическое 3-стороннее слияние без конфликтов (локальных правок: ${
        subPart.localChangesCount + lesPart.localChangesCount + taskPart.localChangesCount
      }, серверных: ${
        subPart.remoteChangesCount + lesPart.remoteChangesCount + taskPart.remoteChangesCount
      }).`,
      conflicts: [],
      mergedCatalog,
    };
  }

  const systemInstruction = `Ты — интеллектуальный движок 3-стороннего слияния учебных курсов (Git-подобный merge).
Тебе даны пересекающиеся элементы (курсы, темы, задачи), которые изменились одновременно локально (local) и в удалённой БД (remote) относительно общей базы (base).
Твоя задача:
1. Попытаться аккуратно объединить локальные и удалённые изменения без потери важных разделов, теории, ссылок [[topic:...|...]], примеров кода и задач.
2. Если изменения взаимоисключающие (например: одна сторона удалила курс/тему/задачу, а другая её изменила; или оба переписали одно и то же условие/код/теорию так, что объединение исказит смысл), обязательно верни "canMerge": false и перечисли конфликты на русском языке.
3. Если же слияние возможно без потери смысла (например, обе стороны добавили разные разделы теории, примеры, шпаргалки или уточнили описание), верни "canMerge": true и список "resolutions" для каждого ID из списка пересечений.`;

  const prompt = `Выполни 3-стороннее слияние для следующих пересекающихся элементов:\n${JSON.stringify(
    allOverlaps.slice(0, 20),
    null,
    2
  ).slice(0, 32000)}\n\nОтветь строго JSON с полями: canMerge (boolean), reason (string), summary (string), conflicts (string[]), resolutions ([{kind, id, action: "keep"|"delete", subject?, lesson?, task?}]).`;

  interface MergeAiPayload {
    canMerge?: boolean;
    reason?: string;
    summary?: string;
    conflicts?: string[];
    resolutions?: Array<{
      kind?: 'subject' | 'lesson' | 'task';
      id?: string;
      action?: 'keep' | 'delete';
      subject?: Partial<SubjectDefinition>;
      lesson?: Partial<Lesson>;
      task?: Partial<PracticeTask>;
    }>;
  }

  let parsed: MergeAiPayload;
  try {
    if (params.conn.provider === 'groq' || params.conn.provider === 'custom') {
      parsed = (await callRemoteLLMJson(params.conn, systemInstruction, prompt)) as MergeAiPayload;
    } else {
      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: prompt,
        system_instruction: systemInstruction,
        generation_config: {
          thinking_level: params.conn.responseSpeed === 'deep' ? 'medium' : 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              canMerge: { type: 'boolean' },
              reason: { type: 'string' },
              summary: { type: 'string' },
              conflicts: { type: 'array', items: { type: 'string' } },
              resolutions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    kind: { type: 'string' },
                    id: { type: 'string' },
                    action: { type: 'string' },
                    subject: { type: 'object' },
                    lesson: { type: 'object' },
                    task: { type: 'object' },
                  },
                  required: ['kind', 'id', 'action'],
                },
              },
            },
            required: ['canMerge', 'conflicts'],
          },
        },
        store: false,
      });
      const rawText = interaction.output_text?.trim() || '{}';
      parsed = extractJsonObject(rawText) as MergeAiPayload;
    }
  } catch (err) {
    return {
      canMerge: false,
      reason: `ИИ не смог выполнить автоматическое слияние: ${
        err instanceof Error ? err.message : 'ошибка нейросети'
      }`,
      conflicts: allOverlaps.map((o) => `${o.kind}: ${o.label}`),
    };
  }

  if (!parsed || parsed.canMerge !== true) {
    return {
      canMerge: false,
      reason:
        typeof parsed?.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : 'Обнаружены несовместимые параллельные изменения в тех же курсах/темах.',
      conflicts:
        Array.isArray(parsed?.conflicts) && parsed.conflicts.length > 0
          ? parsed.conflicts.map((c) => String(c))
          : allOverlaps.map((o) => `${o.kind}: ${o.label}`),
    };
  }

  const resolutions = new Map(
    (Array.isArray(parsed.resolutions) ? parsed.resolutions : [])
      .filter((r) => r && r.kind && r.id)
      .map((r) => [`${r.kind}:${r.id}`, r])
  );

  for (const overlap of allOverlaps) {
    const resItem = resolutions.get(`${overlap.kind}:${overlap.id}`);
    if (!resItem) {
      return {
        canMerge: false,
        reason: `ИИ не вернул итоговое решение для элемента «${overlap.label}».`,
        conflicts: allOverlaps.map((o) => `${o.kind}: ${o.label}`),
      };
    }
    if (resItem.action === 'delete') continue;
    if (overlap.kind === 'subject') {
      const fallback = (overlap.local || overlap.remote || overlap.base) as SubjectDefinition;
      const mergedSubj: SubjectDefinition = {
        ...fallback,
        ...(resItem.subject || {}),
        id: overlap.id,
      };
      subPart.merged.set(overlap.id, mergedSubj);
    } else if (overlap.kind === 'lesson') {
      const fallback = (overlap.local || overlap.remote || overlap.base) as Lesson;
      const mergedLesson: Lesson = {
        ...fallback,
        ...(resItem.lesson || {}),
        id: overlap.id,
        slug: fallback.slug,
        subject: fallback.subject,
        topic: fallback.topic,
        createdAt: fallback.createdAt || new Date().toISOString(),
      };
      lesPart.merged.set(overlap.id, mergedLesson);
    } else if (overlap.kind === 'task') {
      const fallback = (overlap.local || overlap.remote || overlap.base) as PracticeTask;
      const mergedTask: PracticeTask = {
        ...fallback,
        ...(resItem.task || {}),
        id: overlap.id,
        subject: fallback.subject,
        topic: fallback.topic,
        lessonId: fallback.lessonId,
        createdAt: fallback.createdAt || new Date().toISOString(),
      };
      taskPart.merged.set(overlap.id, mergedTask);
    }
  }

  const finalCatalog = sanitizeCatalog({
    subjects: Array.from(subPart.merged.values()),
    lessons: Array.from(lesPart.merged.values()).filter((l) => subPart.merged.has(l.subject)),
    tasks: Array.from(taskPart.merged.values()).filter((t) => subPart.merged.has(t.subject)),
    suggestions: [],
  });

  return {
    canMerge: true,
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim()
        : `ИИ успешно объединил изменения (${allOverlaps.length} пересечений).`,
    conflicts: [],
    mergedCatalog: finalCatalog,
  };
}


async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  // Basic CSRF guard for cookie-authenticated mutations
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') {
      next();
      return;
    }
    const requestedWith = req.get('x-requested-with');
    const origin = req.get('origin');
    const host = req.get('x-forwarded-host') || req.get('host');
    let originMatchesHost = false;
    if (origin && host) {
      try {
        originMatchesHost = new URL(origin).host === host;
      } catch {
        originMatchesHost = false;
      }
    }
    if (requestedWith === '1' || originMatchesHost) {
      next();
      return;
    }
    res.status(403).json({ error: 'Запрос отклонён проверкой безопасности.' });
  });

  ensureDataDirs();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ==================== ACCOUNTS & AUTH ====================
  app.get('/api/auth/status', (req, res) => {
    const catalog = loadGlobalCatalog();
    const accounts = loadAccounts();
    const publicAccounts = accounts.map((acc) => {
      const ws = loadStudentWorkspace(acc.id, catalog, acc.mode);
      return toPublicAccount(acc, ws.assignedSubjectIds);
    });
    const current = getAuthenticatedAccount(req);
    const currentPublic = current
      ? publicAccounts.find((a) => a.id === current.id) || toPublicAccount(current)
      : null;
    res.json({
      initialized: accounts.length > 0,
      currentAccount: currentPublic,
      accounts: publicAccounts,
    });
  });

  app.post('/api/auth/register', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const password = String(req.body?.password || '');
    const confirmPassword =
      req.body?.confirmPassword !== undefined ? String(req.body.confirmPassword) : undefined;
    const requestedRole: AccountRole = req.body?.role === 'admin' ? 'admin' : 'user';

    if (name.length < 2 || name.length > 40) {
      res.status(400).json({ error: 'Имя учётной записи должно содержать от 2 до 40 символов.' });
      return;
    }
    if (password.length < 3) {
      res.status(400).json({ error: 'Пароль должен содержать минимум 3 символа.' });
      return;
    }
    if (confirmPassword !== undefined && password !== confirmPassword) {
      res.status(400).json({ error: 'Пароли не совпадают.' });
      return;
    }

    const accounts = loadAccounts();
    if (accounts.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
      res.status(400).json({ error: 'Учётная запись с таким именем уже существует.' });
      return;
    }

    const caller = getAuthenticatedAccount(req);
    if (accounts.length > 0 && caller?.role !== 'admin') {
      res.status(403).json({ error: 'Только администратор может добавлять новых пользователей.' });
      return;
    }

    const catalog = loadGlobalCatalog();
    const requestedAssigned =
      accounts.length > 0 && caller?.role === 'admin' && Array.isArray(req.body?.assignedSubjectIds)
        ? filterValidSubjectIds(req.body.assignedSubjectIds, catalog)
        : catalog.subjects.map((s) => s.id);

    const assignedRole: AccountRole =
      accounts.length === 0 ? 'admin' : requestedRole;

    const account: StoredAccount = {
      id: makeId('acc'),
      name,
      role: assignedRole,
      assignedSubjectIds: requestedAssigned,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };

    accounts.push(account);
    saveAccounts(accounts);
    loadStudentWorkspace(account.id, catalog, undefined, requestedAssigned);

    const token = createSession(account.id);
    setSessionCookie(req, res, token);

    const publicAccounts = loadAccounts().map((a) => toPublicAccount(a));
    res.json({
      account: toPublicAccount(account),
      accounts: publicAccounts,
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const accountId = String(req.body?.accountId || '').trim();
    const name = String(req.body?.name || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    const accounts = loadAccounts();
    const account = accountId
      ? accounts.find((a) => a.id === accountId)
      : accounts.find((a) => a.name.toLowerCase() === name);

    if (!account || !verifyPassword(password, account.passwordHash)) {
      res.status(401).json({ error: 'Неверное имя или пароль.' });
      return;
    }

    const catalog = loadGlobalCatalog();
    const ws = loadStudentWorkspace(account.id, catalog, account.mode);
    const token = createSession(account.id);
    setSessionCookie(req, res, token);

    const updatedAccounts = loadAccounts();
    const publicAccounts = updatedAccounts.map((acc) => {
      const accWs = acc.id === account.id ? ws : loadStudentWorkspace(acc.id, catalog, acc.mode);
      return toPublicAccount(acc, accWs.assignedSubjectIds);
    });

    res.json({
      account: toPublicAccount(account, ws.assignedSubjectIds),
      accounts: publicAccounts,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    if (cookies.ns_sid) {
      const targetHash = hashSessionToken(cookies.ns_sid);
      const sessions = loadSessions().filter((s) => s.tokenHash !== targetHash);
      saveSessions(sessions);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.patch('/api/accounts/me', (req, res) => {
    const caller = requireAccount(req, res);
    if (!caller) return;

    const accounts = loadAccounts();
    const target = accounts.find((a) => a.id === caller.id);
    if (!target) {
      res.status(404).json({ error: 'Учётная запись не найдена.' });
      return;
    }
    res.json({
      account: toPublicAccount(target),
      accounts: accounts.map((a) => toPublicAccount(a)),
    });
  });

  app.delete('/api/accounts/:id', (req, res) => {
    const caller = requireAccount(req, res);
    if (!caller) return;

    if (caller.role !== 'admin') {
      res.status(403).json({ error: 'Только администратор может удалять учётные записи.' });
      return;
    }

    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, caller.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора.' });
      return;
    }

    const accounts = loadAccounts();
    const target = accounts.find((a) => a.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Учётная запись не найдена.' });
      return;
    }

    const adminCount = accounts.filter((a) => a.role === 'admin').length;
    if (target.role === 'admin' && adminCount <= 1) {
      res.status(400).json({ error: 'Нельзя удалить единственную учётную запись администратора.' });
      return;
    }

    const remaining = accounts.filter((a) => a.id !== target.id);
    saveAccounts(remaining);

    // Delete isolated workspace and active sessions for deleted account
    try {
      const wsPath = getAccountWorkspacePath(target.id);
      if (fs.existsSync(wsPath)) fs.unlinkSync(wsPath);
    } catch {
      // ignore missing workspace
    }
    const remainingSessions = loadSessions().filter((s) => s.accountId !== target.id);
    saveSessions(remainingSessions);

    const deletedSelf = target.id === caller.id;
    if (deletedSelf) {
      clearSessionCookie(req, res);
    }

    res.json({
      ok: true,
      deletedSelf,
      accounts: remaining.map((a) => toPublicAccount(a)),
    });
  });

  // ==================== PROVIDERS & CONNECTION ====================
  app.get('/api/providers', async (req, res) => {
    const scope = await resolveCallerScope(req);
    res.json({
      providers: getProviders(scope),
      connection: loadConnectionSettings(),
    });
  });

  app.get('/api/connection', async (req, res) => {
    const scope = await resolveCallerScope(req);
    res.json({ connection: loadConnectionSettings(), providers: getProviders(scope) });
  });

  app.post('/api/connection', async (req, res) => {
    try {
      const scope = await resolveCallerScope(req);
      const body = (req.body || {}) as Partial<ConnectionUpdatePayload>;
      if (body.provider === 'custom' && body.customBaseUrl) {
        validateRemoteUrl(body.customBaseUrl);
      }
      if (body.clearGroqApiKey) {
        clearRuntimeGroqKey(scope);
      } else if (typeof body.groqApiKey === 'string' && body.groqApiKey.trim()) {
        setRuntimeGroqKey(scope, body.groqApiKey);
      }
      const saved = saveConnectionSettings(body);
      res.json({ connection: saved, providers: getProviders(scope) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Некорректные настройки подключения' });
    }
  });

  app.post('/api/providers/test', async (req, res) => {
    const started = Date.now();
    try {
      const scope = await resolveCallerScope(req);
      const bodyConn = req.body?.connection as Partial<ConnectionUpdatePayload> | undefined;
      const overrideGroqKey =
        typeof bodyConn?.groqApiKey === 'string' && bodyConn.groqApiKey.trim()
          ? bodyConn.groqApiKey.trim()
          : typeof req.body?.groqApiKey === 'string' && req.body.groqApiKey.trim()
            ? String(req.body.groqApiKey).trim()
            : undefined;
      if (overrideGroqKey && (overrideGroqKey.length < 8 || overrideGroqKey.length > 256 || /\s/.test(overrideGroqKey))) {
        throw new Error('Некорректный формат ключа Groq API.');
      }
      const conn = mergeRequestConnection(bodyConn, req.body?.provider, scope, overrideGroqKey);
      if (conn.provider === 'gemini') {
        const resp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: 'Ответь одним словом: OK',
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        res.json({
          ok: true,
          latencyMs: Date.now() - started,
          message: `Gemini API отвечает (${(resp.text || 'OK').trim().slice(0, 40)}).`,
        });
        return;
      }

      const data = (await callRemoteLLMJson(
        conn,
        'Ответь строго JSON {"status": "ok"}.',
        'Проверка связи'
      )) as { status?: string };

      res.json({
        ok: true,
        latencyMs: Date.now() - started,
        message: `Подключение к ${conn.provider === 'groq' ? 'Groq' : conn.customBaseUrl} успешно (${data.status || 'ok'}).`,
      });
    } catch (err) {
      res.status(400).json({
        ok: false,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : 'Ошибка проверки подключения',
      });
    }
  });

  // ==================== SHARED COURSE CATALOG & PER-STUDENT WORKSPACES ====================
  app.get('/api/kb', (req, res) => {
    const account = requireAccount(req, res);
    if (!account) return;
    const kb = buildAccountKnowledgeBase(account.id);
    res.json(kb);
  });

  app.get('/api/kb/search', (req, res) => {
    const account = requireAccount(req, res);
    if (!account) return;
    const q = String(req.query.q || '').trim().toLowerCase();
    const mode = req.query.mode ? String(req.query.mode) : undefined;
    const kb = buildAccountKnowledgeBase(account.id);

    const matchesQuery = (text: string) => !q || text.toLowerCase().includes(q);
    const lessons = kb.lessons.filter(
      (l) =>
        (!mode || l.mode === mode) &&
        (matchesQuery(l.title) || matchesQuery(l.topic) || matchesQuery(l.summary))
    );
    const tasks = kb.tasks.filter(
      (t) =>
        (!mode || t.mode === mode) &&
        (matchesQuery(t.title) || matchesQuery(t.topic) || matchesQuery(t.prompt))
    );

    res.json({ lessons, tasks });
  });

  app.post('/api/kb/subjects', (req, res) => {
    const account = requireAdmin(req, res);
    if (!account) return;
    const name = String(req.body?.name || '').trim();
    if (name.length < 2 || name.length > 48) {
      res.status(400).json({ error: 'Название курса должно быть от 2 до 48 символов.' });
      return;
    }
    const courseMode: LearnerMode = req.body?.mode === 'kid' ? 'kid' : 'pro';

    const catalog = loadGlobalCatalog();
    if (
      catalog.subjects.some(
        (s) => s.name.toLowerCase() === name.toLowerCase() && s.mode === courseMode
      )
    ) {
      res.status(400).json({ error: 'Такой курс уже есть в общем каталоге.' });
      return;
    }

    const palette: SubjectColor[] = ['cyan', 'amber', 'emerald', 'purple', 'sky'];
    const color = palette[catalog.subjects.length % palette.length];
    const subject: SubjectDefinition = {
      id: `subj-${slugify(name)}-${Math.random().toString(36).slice(2, 5)}`,
      name,
      tag: makeSubjectTagServer(name),
      mode: courseMode,
      description: typeof req.body?.description === 'string' ? req.body.description.trim() : undefined,
      color,
      createdAt: new Date().toISOString(),
    };

    catalog.subjects.push(subject);
    const savedCatalog = saveGlobalCatalog(catalog);
    const ws = loadStudentWorkspace(account.id, savedCatalog);
    if (!ws.assignedSubjectIds.includes(subject.id)) {
      ws.assignedSubjectIds.push(subject.id);
      saveStudentWorkspace(account.id, ws);
      syncAccountAssignedIds(account.id, ws.assignedSubjectIds);
    }
    const kb = buildAccountKnowledgeBase(account.id, savedCatalog, ws);
    res.json({ subject, subjects: kb.subjects, catalog: savedCatalog });
  });

  function deleteSharedSubject(subjectId: string): KnowledgeBase {
    const catalog = loadGlobalCatalog();
    catalog.subjects = catalog.subjects.filter((s) => s.id !== subjectId);
    catalog.lessons = catalog.lessons.filter((l) => l.subject !== subjectId);
    catalog.tasks = catalog.tasks.filter((t) => t.subject !== subjectId);
    catalog.suggestions = catalog.suggestions.filter((s) => s.subject !== subjectId);
    const savedCatalog = saveGlobalCatalog(catalog);

    // Strip deleted subject ID from all student workspaces and accounts
    const accounts = loadAccounts();
    for (const acc of accounts) {
      const ws = loadStudentWorkspace(acc.id, savedCatalog, acc.mode);
      if (ws.assignedSubjectIds.includes(subjectId)) {
        ws.assignedSubjectIds = ws.assignedSubjectIds.filter((id) => id !== subjectId);
        saveStudentWorkspace(acc.id, ws);
      }
      acc.assignedSubjectIds = [...ws.assignedSubjectIds];
    }
    saveAccounts(accounts);
    return savedCatalog;
  }

  function deleteSharedLesson(lessonId: string): KnowledgeBase {
    const catalog = loadGlobalCatalog();
    catalog.lessons = catalog.lessons.filter((l) => l.id !== lessonId);
    catalog.tasks = catalog.tasks.filter((t) => t.lessonId !== lessonId);
    return saveGlobalCatalog(catalog);
  }

  function deleteSharedTask(taskId: string): KnowledgeBase {
    const catalog = loadGlobalCatalog();
    catalog.tasks = catalog.tasks.filter((t) => t.id !== taskId);
    return saveGlobalCatalog(catalog);
  }

  app.delete('/api/kb/subjects/:id', (req, res) => {
    const account = requireAdmin(req, res);
    if (!account) return;

    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, account.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора. Удаление курса отменено.' });
      return;
    }

    const catalog = loadGlobalCatalog();
    if (!catalog.subjects.some((s) => s.id === req.params.id)) {
      res.status(404).json({ error: 'Курс не найден.' });
      return;
    }
    if (catalog.subjects.length <= 1) {
      res.status(400).json({ error: 'Нельзя удалить единственный оставшийся курс в каталоге.' });
      return;
    }

    const savedCatalog = deleteSharedSubject(req.params.id);
    const kb = buildAccountKnowledgeBase(account.id, savedCatalog);
    const accounts = loadAccounts().map((a) => toPublicAccount(a));
    res.json({ ok: true, kb, catalog: savedCatalog, accounts });
  });

  app.post('/api/kb/lessons/:id/complete', (req, res) => {
    const account = requireAccount(req, res);
    if (!account) return;
    const catalog = loadGlobalCatalog();
    const ws = loadStudentWorkspace(account.id, catalog, account.mode);
    const baseLesson = catalog.lessons.find((l) => l.id === req.params.id);
    if (!baseLesson || !ws.assignedSubjectIds.includes(baseLesson.subject)) {
      res.status(404).json({ error: 'Урок не найден в назначенных курсах.' });
      return;
    }
    const prev = ws.lessonProgress[baseLesson.id]?.completedCount || 0;
    const nextCount = prev + 1;
    const lastCompletedAt = new Date().toISOString();
    ws.lessonProgress[baseLesson.id] = { completedCount: nextCount, lastCompletedAt };
    saveStudentWorkspace(account.id, ws);
    res.json({
      lesson: {
        ...baseLesson,
        completedCount: nextCount,
        lastCompletedAt,
      },
    });
  });

  app.post('/api/kb/lessons/:id/progress', (req, res) => {
    const account = requireAccount(req, res);
    if (!account) return;
    const catalog = loadGlobalCatalog();
    const ws = loadStudentWorkspace(account.id, catalog, account.mode);
    const baseLesson = catalog.lessons.find((l) => l.id === req.params.id);
    if (!baseLesson || !ws.assignedSubjectIds.includes(baseLesson.subject)) {
      res.status(404).json({ error: 'Урок не найден в назначенных курсах.' });
      return;
    }
    const delta = Number(req.body?.delta) < 0 ? -1 : 1;
    const prev = ws.lessonProgress[baseLesson.id];
    const current =
      prev && typeof prev.completedCount === 'number' && Number.isFinite(prev.completedCount)
        ? Math.max(0, Math.floor(prev.completedCount))
        : 0;
    const nextCount = Math.max(0, current + delta);
    const lastCompletedAt =
      nextCount === 0
        ? undefined
        : delta > 0
          ? new Date().toISOString()
          : prev?.lastCompletedAt;

    if (nextCount === 0) {
      delete ws.lessonProgress[baseLesson.id];
    } else {
      ws.lessonProgress[baseLesson.id] = { completedCount: nextCount, lastCompletedAt };
    }
    saveStudentWorkspace(account.id, ws);
    res.json({
      lesson: {
        ...baseLesson,
        completedCount: nextCount,
        lastCompletedAt,
      },
    });
  });

  app.post('/api/kb/lessons/:id/materialize', async (req, res) => {
    const account = requireAccount(req, res);
    if (!account) return;
    try {
      const catalog = loadGlobalCatalog();
      const ws = loadStudentWorkspace(account.id, catalog, account.mode);
      const lesson = catalog.lessons.find((l) => l.id === req.params.id);
      if (!lesson || (account.role !== 'admin' && !ws.assignedSubjectIds.includes(lesson.subject))) {
        res.status(404).json({ error: 'Тема не найдена в курсе.' });
        return;
      }

      const prog = ws.lessonProgress[lesson.id];
      const alreadyGenerated =
        lesson.isGenerated !== false &&
        (lesson.theorySections.length > 0 || lesson.examples.length > 0);
      if (alreadyGenerated) {
        res.json({
          lesson: {
            ...lesson,
            completedCount: prog?.completedCount ?? 0,
            lastCompletedAt: prog?.lastCompletedAt,
          },
          materialized: false,
        });
        return;
      }

      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, `acc:${account.id}`);
      const subjectDef = catalog.subjects.find((s) => s.id === lesson.subject);
      const courseMode: LearnerMode = subjectDef?.mode || lesson.mode || 'pro';
      const topicPrompt = lesson.summary
        ? `${lesson.topic} — ${lesson.summary}`
        : lesson.topic;
      const generated = await generateLessonWithAI(
        topicPrompt,
        courseMode,
        conn,
        lesson.subject,
        subjectDef?.name
      );

      lesson.summary = generated.summary || lesson.summary;
      lesson.theorySections = generated.theorySections;
      lesson.examples = generated.examples;
      lesson.cheatSheet = generated.cheatSheet;
      lesson.mode = courseMode;
      lesson.isGenerated = true;
      if (!lesson.title) lesson.title = generated.title;
      if (!lesson.shortTitle) lesson.shortTitle = generated.shortTitle;

      saveGlobalCatalog(catalog);
      res.json({
        lesson: {
          ...lesson,
          completedCount: prog?.completedCount ?? 0,
          lastCompletedAt: prog?.lastCompletedAt,
        },
        materialized: true,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка генерации темы' });
    }
  });

  app.post('/api/kb/tasks/:id/materialize', async (req, res) => {
    const account = requireAccount(req, res);
    if (!account) return;
    try {
      const catalog = loadGlobalCatalog();
      const ws = loadStudentWorkspace(account.id, catalog, account.mode);
      const task = catalog.tasks.find((t) => t.id === req.params.id);
      if (!task || (account.role !== 'admin' && !ws.assignedSubjectIds.includes(task.subject))) {
        res.status(404).json({ error: 'Задача не найдена в курсе.' });
        return;
      }

      const tp = ws.taskProgress[task.id];
      const alreadyGenerated =
        task.isGenerated !== false &&
        Boolean(task.codeSnippet.trim() || task.prompt.trim());
      if (alreadyGenerated) {
        res.json({
          task: {
            ...task,
            solved: tp?.solved ?? false,
            attempts: tp?.attempts ?? [],
          },
          materialized: false,
        });
        return;
      }

      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, `acc:${account.id}`);
      const subjectDef = catalog.subjects.find((s) => s.id === task.subject);
      const courseMode: LearnerMode = subjectDef?.mode || task.mode || 'pro';
      const generated = await generateTaskWithAI(
        task.topic,
        courseMode,
        task.taskType,
        conn,
        task.referenceHint || task.title,
        task.subject,
        subjectDef?.name
      );

      task.language = generated.language;
      task.prompt = generated.prompt;
      task.codeSnippet = generated.codeSnippet;
      task.difficulty = generated.difficulty || task.difficulty;
      task.referenceHint = generated.referenceHint;
      task.mode = courseMode;
      task.isGenerated = true;
      if (!task.title) task.title = generated.title;
      if (!task.shortTitle) task.shortTitle = generated.shortTitle;

      saveGlobalCatalog(catalog);
      res.json({
        task: {
          ...task,
          solved: tp?.solved ?? false,
          attempts: tp?.attempts ?? [],
        },
        materialized: true,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка генерации задачи' });
    }
  });

  app.delete('/api/kb/lessons/:id', (req, res) => {
    const account = requireAdmin(req, res);
    if (!account) return;

    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, account.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора. Удаление темы отменено.' });
      return;
    }

    const savedCatalog = deleteSharedLesson(req.params.id);
    const kb = buildAccountKnowledgeBase(account.id, savedCatalog);
    res.json({ ok: true, kb, catalog: savedCatalog });
  });

  app.delete('/api/kb/tasks/:id', (req, res) => {
    const account = requireAdmin(req, res);
    if (!account) return;

    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, account.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора. Удаление задачи отменено.' });
      return;
    }

    const savedCatalog = deleteSharedTask(req.params.id);
    const kb = buildAccountKnowledgeBase(account.id, savedCatalog);
    res.json({ ok: true, kb, catalog: savedCatalog });
  });

  // ==================== ADMIN COURSE CATALOG & STUDENT ASSIGNMENTS ====================
  app.get('/api/admin/courses', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const catalog = loadGlobalCatalog();
    res.json({ catalog });
  });

  app.get('/api/admin/students/:studentId/kb', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const student = loadAccounts().find((a) => a.id === req.params.studentId);
    if (!student) {
      res.status(404).json({ error: 'Ученик не найден.' });
      return;
    }
    const catalog = loadGlobalCatalog();
    const ws = loadStudentWorkspace(student.id, catalog, student.mode);
    const kb = buildAccountKnowledgeBase(student.id, catalog, ws);
    res.json({
      student: toPublicAccount(student, ws.assignedSubjectIds),
      assignedSubjectIds: ws.assignedSubjectIds,
      catalog,
      kb,
    });
  });

  app.put('/api/admin/students/:studentId/assignments', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const accounts = loadAccounts();
    const student = accounts.find((a) => a.id === req.params.studentId);
    if (!student) {
      res.status(404).json({ error: 'Ученик не найден.' });
      return;
    }
    const catalog = loadGlobalCatalog();
    const validAssigned = filterValidSubjectIds(req.body?.assignedSubjectIds, catalog);
    const ws = loadStudentWorkspace(student.id, catalog, student.mode);
    ws.assignedSubjectIds = validAssigned;
    saveStudentWorkspace(student.id, ws);
    student.assignedSubjectIds = [...validAssigned];
    saveAccounts(accounts);

    const kb = buildAccountKnowledgeBase(student.id, catalog, ws);
    res.json({
      student: toPublicAccount(student, validAssigned),
      assignedSubjectIds: validAssigned,
      kb,
      accounts: accounts.map((a) => toPublicAccount(a)),
    });
  });

  app.post('/api/admin/ai/propose-subjects', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    if (caller.kind === 'legacy' && caller.account.role !== 'admin') {
      res.status(403).json({ error: 'Доступно только администратору.' });
      return;
    }
    try {
      const courseMode: LearnerMode = req.body?.courseMode === 'kid' ? 'kid' : 'pro';
      const existingSubjectNames: string[] = Array.isArray(req.body?.existingSubjectNames)
        ? req.body.existingSubjectNames.map((x: unknown) => String(x))
        : loadGlobalCatalog()
            .subjects.filter((s) => s.mode === courseMode)
            .map((s) => s.name);
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));
      const items = await proposeSubjectsWithAI({
        mode: courseMode,
        requestText: typeof req.body?.requestText === 'string' ? req.body.requestText.trim() : undefined,
        isStandard: Boolean(req.body?.isStandard),
        existingSubjectNames,
        refinePrompt: typeof req.body?.refinePrompt === 'string' ? req.body.refinePrompt.trim() : undefined,
        previousItems: Array.isArray(req.body?.previousItems) ? req.body.previousItems : undefined,
        conn,
      });
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка подбора курсов' });
    }
  });

  app.post('/api/admin/ai/propose-topics', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    if (caller.kind === 'legacy' && caller.account.role !== 'admin') {
      res.status(403).json({ error: 'Доступно только администратору.' });
      return;
    }
    try {
      const subjectId = String(req.body?.subjectId || '').trim();
      const bodySubjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName.trim() : '';
      const bodyMode: LearnerMode | undefined =
        req.body?.mode === 'kid' ? 'kid' : req.body?.mode === 'pro' ? 'pro' : undefined;
      const bodyExistingTopics: string[] | null = Array.isArray(req.body?.existingTopics)
        ? req.body.existingTopics.map((x: unknown) => String(x))
        : null;

      let subjectName = bodySubjectName;
      let subjectMode: LearnerMode = bodyMode || 'pro';
      let existingTopics = bodyExistingTopics || [];

      if (!subjectName) {
        const catalog = loadGlobalCatalog();
        const subjectDef = catalog.subjects.find((s) => s.id === subjectId);
        if (!subjectDef) {
          res.status(404).json({ error: 'Курс не найден в общем каталоге.' });
          return;
        }
        subjectName = subjectDef.name;
        subjectMode = subjectDef.mode;
        if (!bodyExistingTopics) {
          existingTopics = catalog.lessons
            .filter((l) => l.subject === subjectDef.id)
            .map((l) => l.title);
        }
      }

      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));
      const items = await proposeTopicsWithAI({
        subjectName,
        mode: subjectMode,
        requestText: typeof req.body?.requestText === 'string' ? req.body.requestText.trim() : undefined,
        isStandard: Boolean(req.body?.isStandard),
        existingTopics,
        refinePrompt: typeof req.body?.refinePrompt === 'string' ? req.body.refinePrompt.trim() : undefined,
        previousItems: Array.isArray(req.body?.previousItems) ? req.body.previousItems : undefined,
        conn,
      });
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка подбора тем' });
    }
  });

  app.post('/api/admin/ai/propose-tasks', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    if (caller.kind === 'legacy' && caller.account.role !== 'admin') {
      res.status(403).json({ error: 'Доступно только администратору.' });
      return;
    }
    try {
      const lessonId = String(req.body?.lessonId || '').trim();
      const bodyTopicTitle = typeof req.body?.topicTitle === 'string' ? req.body.topicTitle.trim() : '';
      const bodySubjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName.trim() : '';
      const bodyMode: LearnerMode | undefined =
        req.body?.mode === 'kid' ? 'kid' : req.body?.mode === 'pro' ? 'pro' : undefined;
      const bodyExistingTaskTitles: string[] | null = Array.isArray(req.body?.existingTaskTitles)
        ? req.body.existingTaskTitles.map((x: unknown) => String(x))
        : null;

      let topicTitle = bodyTopicTitle;
      let subjectName = bodySubjectName;
      let taskMode: LearnerMode = bodyMode || 'pro';
      let existingTaskTitles = bodyExistingTaskTitles || [];

      if (!topicTitle) {
        const catalog = loadGlobalCatalog();
        const lesson = catalog.lessons.find((l) => l.id === lessonId);
        if (!lesson) {
          res.status(404).json({ error: 'Тема не найдена в общем каталоге.' });
          return;
        }
        const subjectDef = catalog.subjects.find((s) => s.id === lesson.subject);
        topicTitle = lesson.title;
        subjectName = subjectDef?.name || lesson.subject;
        taskMode = subjectDef?.mode || lesson.mode;
        if (!bodyExistingTaskTitles) {
          existingTaskTitles = catalog.tasks
            .filter((t) => t.lessonId === lesson.id)
            .map((t) => t.title);
        }
      }

      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));
      const items = await proposeTasksWithAI({
        subjectName: subjectName || 'Программирование',
        topicTitle,
        mode: taskMode,
        requestText: typeof req.body?.requestText === 'string' ? req.body.requestText.trim() : undefined,
        isStandard: Boolean(req.body?.isStandard),
        existingTaskTitles,
        refinePrompt: typeof req.body?.refinePrompt === 'string' ? req.body.refinePrompt.trim() : undefined,
        previousItems: Array.isArray(req.body?.previousItems) ? req.body.previousItems : undefined,
        conn,
      });
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка подбора задач' });
    }
  });

  function handleAddSharedSubjects(req: Request, res: Response, fallbackStudentId?: string) {
    const admin = requireAdmin(req, res);
    if (!admin) return;

    const rawList: Array<Partial<SubjectDraft>> = Array.isArray(req.body?.items)
      ? req.body.items
      : req.body?.name
        ? [
            {
              name: String(req.body.name),
              tag: req.body.tag,
              mode: req.body.mode,
              description: req.body.description,
            },
          ]
        : [];
    if (rawList.length === 0) {
      res.status(400).json({ error: 'Выберите или укажите хотя бы один курс.' });
      return;
    }

    const catalog = loadGlobalCatalog();
    const palette: SubjectColor[] = ['cyan', 'amber', 'emerald', 'purple', 'sky'];
    const added: SubjectDefinition[] = [];

    for (const item of rawList.slice(0, 20)) {
      const name = String(item.name || '').trim();
      if (name.length < 2 || name.length > 48) continue;
      const itemMode: LearnerMode = item.mode === 'kid' ? 'kid' : 'pro';
      if (catalog.subjects.some((s) => s.name.toLowerCase() === name.toLowerCase() && s.mode === itemMode)) {
        continue;
      }
      const subject: SubjectDefinition = {
        id: `subj-${slugify(name)}-${Math.random().toString(36).slice(2, 5)}`,
        name,
        tag:
          typeof item.tag === 'string' && item.tag.trim()
            ? item.tag.trim().toUpperCase().slice(0, 4)
            : makeSubjectTagServer(name),
        mode: itemMode,
        description: typeof item.description === 'string' ? item.description.trim() : undefined,
        color: palette[catalog.subjects.length % palette.length],
        createdAt: new Date().toISOString(),
      };
      catalog.subjects.push(subject);
      added.push(subject);
    }

    if (added.length === 0) {
      res.status(400).json({ error: 'Не удалось добавить курсы (возможно, они уже существуют).' });
      return;
    }

    const savedCatalog = saveGlobalCatalog(catalog);
    const assignTargetId =
      typeof req.body?.assignToStudentId === 'string' && req.body.assignToStudentId.trim()
        ? req.body.assignToStudentId.trim()
        : fallbackStudentId;

    const idsToAssignTo = new Set<string>([admin.id]);
    if (assignTargetId) idsToAssignTo.add(assignTargetId);

    const accounts = loadAccounts();
    let targetAssignedIds: string[] | undefined;
    for (const targetId of idsToAssignTo) {
      const acc = accounts.find((a) => a.id === targetId);
      if (!acc) continue;
      const ws = loadStudentWorkspace(acc.id, savedCatalog, acc.mode);
      for (const s of added) {
        if (!ws.assignedSubjectIds.includes(s.id)) {
          ws.assignedSubjectIds.push(s.id);
        }
      }
      saveStudentWorkspace(acc.id, ws);
      acc.assignedSubjectIds = [...ws.assignedSubjectIds];
      if (assignTargetId && acc.id === assignTargetId) {
        targetAssignedIds = [...ws.assignedSubjectIds];
      }
    }
    saveAccounts(accounts);

    const kb = buildAccountKnowledgeBase(assignTargetId || admin.id, savedCatalog);
    res.json({
      added,
      catalog: savedCatalog,
      kb,
      assignedSubjectIds: targetAssignedIds,
      accounts: accounts.map((a) => toPublicAccount(a)),
    });
  }

  app.post('/api/admin/courses/subjects', (req, res) => {
    handleAddSharedSubjects(req, res);
  });

  app.post('/api/admin/students/:studentId/subjects', (req, res) => {
    handleAddSharedSubjects(req, res, req.params.studentId);
  });

  app.delete('/api/admin/courses/subjects/:subjectId', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, admin.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора.' });
      return;
    }
    const catalog = loadGlobalCatalog();
    if (!catalog.subjects.some((s) => s.id === req.params.subjectId)) {
      res.status(404).json({ error: 'Курс не найден.' });
      return;
    }
    if (catalog.subjects.length <= 1) {
      res.status(400).json({ error: 'Нельзя удалить единственный оставшийся курс в каталоге.' });
      return;
    }
    const savedCatalog = deleteSharedSubject(req.params.subjectId);
    const kb = buildAccountKnowledgeBase(admin.id, savedCatalog);
    const accounts = loadAccounts().map((a) => toPublicAccount(a));
    res.json({ ok: true, catalog: savedCatalog, kb, accounts });
  });

  app.delete('/api/admin/students/:studentId/subjects/:subjectId', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, admin.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора.' });
      return;
    }
    const catalog = loadGlobalCatalog();
    if (!catalog.subjects.some((s) => s.id === req.params.subjectId)) {
      res.status(404).json({ error: 'Курс не найден.' });
      return;
    }
    if (catalog.subjects.length <= 1) {
      res.status(400).json({ error: 'Нельзя удалить единственный оставшийся курс в каталоге.' });
      return;
    }
    const savedCatalog = deleteSharedSubject(req.params.subjectId);
    const kb = buildAccountKnowledgeBase(req.params.studentId, savedCatalog);
    const accounts = loadAccounts().map((a) => toPublicAccount(a));
    res.json({ ok: true, catalog: savedCatalog, kb, accounts });
  });

  function handleAddSharedTopics(req: Request, res: Response, kbAccountId?: string) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const subjectId = String(req.body?.subjectId || '').trim();
    const catalog = loadGlobalCatalog();
    const subjectDef = catalog.subjects.find((s) => s.id === subjectId);
    if (!subjectDef) {
      res.status(404).json({ error: 'Курс не найден в общем каталоге.' });
      return;
    }
    const rawItems: Array<Partial<TopicDraft>> = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Выберите хотя бы одну тему для добавления.' });
      return;
    }

    const added: Lesson[] = [];
    for (const item of rawItems.slice(0, 30)) {
      const title = String(item.title || item.topic || '').trim();
      const topic = String(item.topic || title).trim();
      if (!title) continue;
      const lesson: Lesson = {
        id: makeId('lesson'),
        slug: slugify(topic),
        title,
        shortTitle: makeShortTitle(title, item.shortTitle),
        subject: subjectDef.id,
        topic,
        mode: subjectDef.mode,
        summary: String(item.description || '').trim(),
        theorySections: [],
        examples: [],
        cheatSheet: [],
        isGenerated: false,
        completedCount: 0,
        createdAt: new Date().toISOString(),
      };
      catalog.lessons.push(lesson);
      added.push(lesson);
    }

    if (added.length === 0) {
      res.status(400).json({ error: 'Список выбранных тем пуст.' });
      return;
    }

    const savedCatalog = saveGlobalCatalog(catalog);
    const kb = buildAccountKnowledgeBase(kbAccountId || admin.id, savedCatalog);
    res.json({ added, catalog: savedCatalog, kb });
  }

  app.post('/api/admin/courses/topics', (req, res) => {
    handleAddSharedTopics(req, res);
  });

  app.post('/api/admin/students/:studentId/topics', (req, res) => {
    handleAddSharedTopics(req, res, req.params.studentId);
  });

  app.delete('/api/admin/courses/topics/:lessonId', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, admin.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора.' });
      return;
    }
    const savedCatalog = deleteSharedLesson(req.params.lessonId);
    const kb = buildAccountKnowledgeBase(admin.id, savedCatalog);
    res.json({ ok: true, catalog: savedCatalog, kb });
  });

  app.delete('/api/admin/students/:studentId/topics/:lessonId', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, admin.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора.' });
      return;
    }
    const savedCatalog = deleteSharedLesson(req.params.lessonId);
    const kb = buildAccountKnowledgeBase(req.params.studentId, savedCatalog);
    res.json({ ok: true, catalog: savedCatalog, kb });
  });

  function handleAddSharedTasks(req: Request, res: Response, kbAccountId?: string) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const lessonId = String(req.body?.lessonId || '').trim();
    const catalog = loadGlobalCatalog();
    const lesson = catalog.lessons.find((l) => l.id === lessonId);
    if (!lesson) {
      res.status(404).json({ error: 'Тема не найдена в общем каталоге.' });
      return;
    }
    const subjectDef = catalog.subjects.find((s) => s.id === lesson.subject);
    const courseMode: LearnerMode = subjectDef?.mode || lesson.mode;
    const rawItems: Array<Partial<TaskDraft>> = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({ error: 'Выберите хотя бы одну задачу для добавления.' });
      return;
    }

    const added: PracticeTask[] = [];
    for (const item of rawItems.slice(0, 30)) {
      const title = String(item.title || '').trim();
      if (!title) continue;
      const task: PracticeTask = {
        id: makeId('task'),
        lessonId: lesson.id,
        subject: lesson.subject,
        topic: lesson.topic,
        title,
        shortTitle: makeShortTitle(title, item.shortTitle),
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
        createdAt: new Date().toISOString(),
      };
      catalog.tasks.push(task);
      added.push(task);
    }

    if (added.length === 0) {
      res.status(400).json({ error: 'Список выбранных задач пуст.' });
      return;
    }

    const savedCatalog = saveGlobalCatalog(catalog);
    const kb = buildAccountKnowledgeBase(kbAccountId || admin.id, savedCatalog);
    res.json({ added, catalog: savedCatalog, kb });
  }

  app.post('/api/admin/courses/tasks', (req, res) => {
    handleAddSharedTasks(req, res);
  });

  app.post('/api/admin/students/:studentId/tasks', (req, res) => {
    handleAddSharedTasks(req, res, req.params.studentId);
  });

  app.delete('/api/admin/courses/tasks/:taskId', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, admin.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора.' });
      return;
    }
    const savedCatalog = deleteSharedTask(req.params.taskId);
    const kb = buildAccountKnowledgeBase(admin.id, savedCatalog);
    res.json({ ok: true, catalog: savedCatalog, kb });
  });

  app.delete('/api/admin/students/:studentId/tasks/:taskId', (req, res) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const password = String(req.body?.password || '');
    if (!password || !verifyPassword(password, admin.passwordHash)) {
      res.status(403).json({ error: 'Неверный пароль администратора.' });
      return;
    }
    const savedCatalog = deleteSharedTask(req.params.taskId);
    const kb = buildAccountKnowledgeBase(req.params.studentId, savedCatalog);
    res.json({ ok: true, catalog: savedCatalog, kb });
  });

  // ==================== AI GENERATION (SHARED CATALOG + PER-STUDENT PROGRESS) ====================
  app.post('/api/ai/materialize-lesson', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const topic = String(req.body?.topic || '').trim();
      if (!topic) {
        res.status(400).json({ error: 'Укажите тему для генерации материала.' });
        return;
      }
      const courseMode: LearnerMode = req.body?.mode === 'kid' ? 'kid' : 'pro';
      const subjectId = typeof req.body?.subject === 'string' ? req.body.subject.trim() : undefined;
      const subjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName.trim() : undefined;
      const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
      const courseLessons = sanitizeCourseLessons(req.body?.courseLessons);
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));
      const promptTopic = summary ? `${topic} — ${summary}` : topic;
      const generated = await generateLessonWithAI(
        promptTopic,
        courseMode,
        conn,
        subjectId,
        subjectName,
        courseLessons
      );
      res.json({ generated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка генерации темы' });
    }
  });

  app.post('/api/ai/ask-theory', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const question = String(req.body?.question || '').trim().slice(0, 1000);
      if (!question) {
        res.status(400).json({ error: 'Введите вопрос по теории.' });
        return;
      }
      const currentLessonTitle = String(req.body?.currentLessonTitle || '').trim();
      const currentLessonTopic = String(req.body?.currentLessonTopic || currentLessonTitle || '').trim();
      const currentLessonSummary = String(req.body?.currentLessonSummary || '').trim();
      const rawSubject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
      const subjectHint: SubjectFilter | undefined = rawSubject && rawSubject !== 'all' ? rawSubject : undefined;
      const subjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName.trim() : undefined;
      const effectiveMode: LearnerMode = req.body?.mode === 'kid' ? 'kid' : 'pro';
      const courseLessons = sanitizeCourseLessons(req.body?.courseLessons);
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));

      const generated = await askTheoryQuestionWithAI({
        question,
        currentLessonTitle,
        currentLessonTopic,
        currentLessonSummary,
        mode: effectiveMode,
        conn,
        subjectHint,
        subjectName,
        courseLessons,
      });

      const lesson: Lesson = {
        id: makeId('lesson'),
        slug: slugify(generated.title || question),
        createdAt: new Date().toISOString(),
        ...generated,
        subject: subjectHint || generated.subject,
        mode: effectiveMode,
        isGenerated: true,
        completedCount: 0,
      };

      if (caller.kind === 'legacy') {
        const catalog = loadGlobalCatalog();
        catalog.lessons.unshift(lesson);
        saveGlobalCatalog(catalog);
      }

      res.json({
        lesson,
        providerUsed: conn.provider,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка ответа на вопрос' });
    }
  });

  app.post('/api/ai/materialize-task', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const topic = String(req.body?.topic || '').trim();
      if (!topic) {
        res.status(400).json({ error: 'Укажите тему задачи.' });
        return;
      }
      const courseMode: LearnerMode = req.body?.mode === 'kid' ? 'kid' : 'pro';
      const taskType: TaskType = req.body?.taskType === 'predict_output' ? 'predict_output' : 'fill_code';
      const subjectId = typeof req.body?.subject === 'string' ? req.body.subject.trim() : undefined;
      const subjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName.trim() : undefined;
      const referenceHint = typeof req.body?.referenceHint === 'string' ? req.body.referenceHint.trim() : undefined;
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));
      const generated = await generateTaskWithAI(
        topic,
        courseMode,
        taskType,
        conn,
        referenceHint,
        subjectId,
        subjectName
      );
      res.json({ generated });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка генерации задачи' });
    }
  });

  app.post('/api/ai/review-coursework', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const title = String(req.body?.title || '').trim();
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      if (!title || files.length === 0) {
        res.status(400).json({ error: 'Укажите название и файлы проекта для проверки.' });
        return;
      }
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));
      const review = await reviewCourseworkWithAI({
        title,
        description: String(req.body?.description || ''),
        language: String(req.body?.language || 'python'),
        files: files.map((f: Record<string, unknown>) => ({
          filename: String(f?.filename || 'main.txt'),
          language: String(f?.language || 'text'),
          code: String(f?.code || ''),
        })),
        studentNotes: String(req.body?.studentNotes || ''),
        conn,
      });
      res.json(review);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка ИИ-ревью проекта' });
    }
  });

  app.post('/api/ai/merge-courses', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const baseCatalog = req.body?.baseCatalog as KnowledgeBase | undefined;
      const localCatalog = req.body?.localCatalog as KnowledgeBase | undefined;
      const remoteCatalog = req.body?.remoteCatalog as KnowledgeBase | undefined;
      if (!localCatalog || !remoteCatalog) {
        res.status(400).json({ error: 'Передайте локальный и удалённый каталоги курсов для слияния.' });
        return;
      }
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));
      const result = await mergeCoursesWithAI({
        baseCatalog: baseCatalog || { subjects: [], lessons: [], tasks: [], suggestions: [] },
        localCatalog,
        remoteCatalog,
        conn,
      });
      res.json(result);
    } catch (err) {
      res.json({
        canMerge: false,
        reason: err instanceof Error ? err.message : 'Сбой при попытке ИИ-слияния курсов.',
        conflicts: [],
      });
    }
  });

  app.post('/api/ai/lesson', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const topic = String(req.body?.topic || '').trim();
      const rawSubject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
      const subjectHint: SubjectFilter | undefined = rawSubject && rawSubject !== 'all' ? rawSubject : undefined;
      const forceNew = Boolean(req.body?.forceNew);
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));

      if (!topic) {
        res.status(400).json({ error: 'Укажите тему или навык для изучения.' });
        return;
      }

      const courseLessons = sanitizeCourseLessons(req.body?.courseLessons);

      if (caller.kind === 'firebase') {
        const effectiveMode: LearnerMode = req.body?.mode === 'kid' ? 'kid' : 'pro';
        const subjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName : undefined;
        const generated = await generateLessonWithAI(
          topic,
          effectiveMode,
          conn,
          subjectHint,
          subjectName,
          courseLessons
        );
        const lesson: Lesson = {
          id: makeId('lesson'),
          slug: slugify(topic),
          createdAt: new Date().toISOString(),
          ...generated,
          subject: subjectHint || generated.subject,
          mode: effectiveMode,
          isGenerated: true,
          completedCount: 0,
        };
        res.json({
          fromDatabase: false,
          providerUsed: conn.provider,
          lesson,
          matchingLessons: [lesson],
          relatedTasks: [],
        });
        return;
      }

      const account = caller.account;
      const catalog = loadGlobalCatalog();
      const ws = loadStudentWorkspace(account.id, catalog, account.mode);
      const assignedSet = new Set(ws.assignedSubjectIds);
      const subjectDef = subjectHint ? catalog.subjects.find((s) => s.id === subjectHint) : undefined;
      const effectiveMode: LearnerMode =
        subjectDef?.mode || (req.body?.mode === 'kid' ? 'kid' : 'pro');

      if (!forceNew) {
        const lower = topic.toLowerCase();
        const existingLessons = catalog.lessons.filter(
          (l) =>
            assignedSet.has(l.subject) &&
            (!subjectHint || l.subject === subjectHint) &&
            (l.topic.toLowerCase().includes(lower) ||
              l.title.toLowerCase().includes(lower) ||
              lower.includes(l.topic.toLowerCase()))
        );
        if (existingLessons.length > 0) {
          const mergedLessons = existingLessons.map((l) => {
            const prog = ws.lessonProgress[l.id];
            return {
              ...l,
              completedCount: prog?.completedCount ?? 0,
              lastCompletedAt: prog?.lastCompletedAt,
            };
          });
          const relatedTasks = catalog.tasks
            .filter(
              (t) =>
                assignedSet.has(t.subject) &&
                (existingLessons.some((l) => l.id === t.lessonId) ||
                  t.topic.toLowerCase().includes(lower))
            )
            .map((t) => {
              const tp = ws.taskProgress[t.id];
              return { ...t, solved: tp?.solved ?? false, attempts: tp?.attempts ?? [] };
            });
          res.json({
            fromDatabase: true,
            lesson: mergedLessons[0],
            matchingLessons: mergedLessons,
            relatedTasks,
          });
          return;
        }
      }

      const effectiveCourseLessons =
        courseLessons.length > 0
          ? courseLessons
          : catalog.lessons
              .filter((l) => assignedSet.has(l.subject) && (!subjectHint || l.subject === subjectHint))
              .slice(0, 30)
              .map((l) => ({ id: l.id, title: l.title, shortTitle: l.shortTitle, topic: l.topic }));

      const generated = await generateLessonWithAI(
        topic,
        effectiveMode,
        conn,
        subjectHint,
        subjectDef?.name,
        effectiveCourseLessons
      );
      const targetSubject =
        subjectHint && catalog.subjects.some((s) => s.id === subjectHint)
          ? subjectHint
          : generated.subject;
      const lesson: Lesson = {
        id: makeId('lesson'),
        slug: slugify(topic),
        createdAt: new Date().toISOString(),
        ...generated,
        subject: targetSubject,
        mode: effectiveMode,
        isGenerated: true,
        completedCount: 0,
      };

      catalog.lessons.unshift(lesson);
      saveGlobalCatalog(catalog);

      res.json({
        fromDatabase: false,
        providerUsed: conn.provider,
        lesson,
        matchingLessons: [lesson],
        relatedTasks: catalog.tasks
          .filter((t) => assignedSet.has(t.subject) && t.topic.toLowerCase().includes(topic.toLowerCase()))
          .map((t) => {
            const tp = ws.taskProgress[t.id];
            return { ...t, solved: tp?.solved ?? false, attempts: tp?.attempts ?? [] };
          }),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка генерации урока';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/task', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const topic = String(req.body?.topic || '').trim();
      const rawSubject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
      const subjectHint: SubjectFilter | undefined = rawSubject && rawSubject !== 'all' ? rawSubject : undefined;
      const taskType: TaskType = req.body?.taskType === 'predict_output' ? 'predict_output' : 'fill_code';
      const lessonId = req.body?.lessonId ? String(req.body.lessonId) : undefined;
      const customPrompt = req.body?.customPrompt ? String(req.body.customPrompt).trim() : undefined;
      const forceNew = Boolean(req.body?.forceNew);
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));

      if (!topic) {
        res.status(400).json({ error: 'Укажите тему для задачи.' });
        return;
      }

      if (caller.kind === 'firebase') {
        const effectiveMode: LearnerMode = req.body?.mode === 'kid' ? 'kid' : 'pro';
        const subjectName = typeof req.body?.subjectName === 'string' ? req.body.subjectName : undefined;
        const generated = await generateTaskWithAI(
          topic,
          effectiveMode,
          taskType,
          conn,
          customPrompt,
          subjectHint,
          subjectName
        );
        const task: PracticeTask = {
          id: makeId('task'),
          lessonId,
          solved: false,
          attempts: [],
          createdAt: new Date().toISOString(),
          ...generated,
          subject: subjectHint || generated.subject,
          mode: effectiveMode,
          isGenerated: true,
        };
        res.json({
          fromDatabase: false,
          providerUsed: conn.provider,
          task,
          matchingTasks: [task],
        });
        return;
      }

      const account = caller.account;
      const catalog = loadGlobalCatalog();
      const ws = loadStudentWorkspace(account.id, catalog, account.mode);
      const assignedSet = new Set(ws.assignedSubjectIds);
      const subjectDef = subjectHint ? catalog.subjects.find((s) => s.id === subjectHint) : undefined;
      const effectiveMode: LearnerMode =
        subjectDef?.mode || (req.body?.mode === 'kid' ? 'kid' : 'pro');

      if (!forceNew && !customPrompt) {
        const lower = topic.toLowerCase();
        const existingTasks = catalog.tasks.filter(
          (t) =>
            assignedSet.has(t.subject) &&
            (!subjectHint || t.subject === subjectHint) &&
            t.taskType === taskType &&
            (t.topic.toLowerCase().includes(lower) ||
              t.title.toLowerCase().includes(lower) ||
              (lessonId && t.lessonId === lessonId))
        );
        if (existingTasks.length > 0) {
          const mergedTasks = existingTasks.map((t) => {
            const tp = ws.taskProgress[t.id];
            return { ...t, solved: tp?.solved ?? false, attempts: tp?.attempts ?? [] };
          });
          res.json({
            fromDatabase: true,
            task: mergedTasks[0],
            matchingTasks: mergedTasks,
          });
          return;
        }
      }

      const generated = await generateTaskWithAI(
        topic,
        effectiveMode,
        taskType,
        conn,
        customPrompt,
        subjectHint,
        subjectDef?.name
      );
      const targetSubject =
        subjectHint && catalog.subjects.some((s) => s.id === subjectHint)
          ? subjectHint
          : generated.subject;
      const task: PracticeTask = {
        id: makeId('task'),
        lessonId,
        solved: false,
        attempts: [],
        createdAt: new Date().toISOString(),
        ...generated,
        subject: targetSubject,
        mode: effectiveMode,
        isGenerated: true,
      };

      catalog.tasks.unshift(task);
      saveGlobalCatalog(catalog);

      res.json({
        fromDatabase: false,
        providerUsed: conn.provider,
        task,
        matchingTasks: [task],
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка генерации задачи';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/check', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const taskId = String(req.body?.taskId || '');
      const userAnswer = String(req.body?.userAnswer || '').trim();
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, scopeFromAiCaller(caller));

      if (!userAnswer) {
        res.status(400).json({ error: 'Введите решение перед отправкой на проверку.' });
        return;
      }

      if (caller.kind === 'firebase') {
        const snapshot = req.body?.taskSnapshot as PracticeTask | undefined;
        if (!snapshot || !snapshot.id) {
          res.status(400).json({ error: 'Передайте снимок задачи для проверки.' });
          return;
        }
        const check = await checkSolutionWithAI(snapshot, userAnswer, conn);
        const prevAttempts = Array.isArray(snapshot.attempts) ? snapshot.attempts : [];
        const nextAttempts: TaskAttempt[] = [
          ...prevAttempts,
          {
            id: makeId('att'),
            answer: userAnswer,
            isCorrect: check.isCorrect,
            verdict: check.verdict,
            explanation: check.explanation,
            hints: check.hints,
            createdAt: new Date().toISOString(),
          },
        ];
        res.json({
          ...check,
          task: {
            ...snapshot,
            solved: Boolean(snapshot.solved) || check.isCorrect,
            attempts: nextAttempts,
          },
        });
        return;
      }

      const account = caller.account;
      const catalog = loadGlobalCatalog();
      const ws = loadStudentWorkspace(account.id, catalog, account.mode);
      const baseTask = catalog.tasks.find((t) => t.id === taskId);
      if (!baseTask || (account.role !== 'admin' && !ws.assignedSubjectIds.includes(baseTask.subject))) {
        res.status(404).json({ error: 'Задача не найдена в назначенных курсах.' });
        return;
      }

      const prevProgress = ws.taskProgress[baseTask.id] || { solved: false, attempts: [] };
      const subjectDef = catalog.subjects.find((s) => s.id === baseTask.subject);
      const taskForCheck: PracticeTask = {
        ...baseTask,
        mode: subjectDef?.mode || baseTask.mode,
        solved: prevProgress.solved,
        attempts: [...prevProgress.attempts],
      };

      const check = await checkSolutionWithAI(taskForCheck, userAnswer, conn);

      const nextAttempts: TaskAttempt[] = [
        ...prevProgress.attempts,
        {
          id: makeId('att'),
          answer: userAnswer,
          isCorrect: check.isCorrect,
          verdict: check.verdict,
          explanation: check.explanation,
          hints: check.hints,
          createdAt: new Date().toISOString(),
        },
      ];
      const nextSolved = prevProgress.solved || check.isCorrect;
      ws.taskProgress[baseTask.id] = {
        solved: nextSolved,
        attempts: nextAttempts,
      };

      let updatedLesson: Lesson | undefined;
      if (check.isCorrect && baseTask.lessonId) {
        const linkedBaseLesson = catalog.lessons.find((l) => l.id === baseTask.lessonId);
        if (linkedBaseLesson) {
          const prevLessonProg = ws.lessonProgress[linkedBaseLesson.id];
          if (!prevLessonProg || prevLessonProg.completedCount === 0) {
            const lastCompletedAt = new Date().toISOString();
            ws.lessonProgress[linkedBaseLesson.id] = {
              completedCount: 1,
              lastCompletedAt,
            };
            updatedLesson = {
              ...linkedBaseLesson,
              completedCount: 1,
              lastCompletedAt,
            };
          }
        }
      }
      saveStudentWorkspace(account.id, ws);

      res.json({
        ...check,
        task: {
          ...baseTask,
          solved: nextSolved,
          attempts: nextAttempts,
        },
        updatedLesson,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка проверки решения';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/ai/suggest', async (req, res) => {
    const account = requireAccount(req, res);
    if (!account) return;
    try {
      const rawSubject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
      const subjectHint: SubjectFilter | undefined = rawSubject && rawSubject !== 'all' ? rawSubject : undefined;
      const conn = mergeRequestConnection(req.body?.connection, req.body?.provider, `acc:${account.id}`);
      const catalog = loadGlobalCatalog();
      const subjectDef = subjectHint ? catalog.subjects.find((s) => s.id === subjectHint) : undefined;
      const effectiveMode: LearnerMode =
        subjectDef?.mode || (req.body?.mode === 'kid' ? 'kid' : 'pro');
      const existingTopics = catalog.lessons
        .filter((l) => !subjectHint || l.subject === subjectHint)
        .map((l) => l.topic);

      const newSuggestions = await suggestTopicsWithAI(
        effectiveMode,
        existingTopics,
        conn,
        subjectHint,
        subjectDef?.name
      );
      const normalizedSuggestions = subjectHint
        ? newSuggestions.map((s) => ({ ...s, subject: subjectHint, mode: effectiveMode }))
        : newSuggestions;
      catalog.suggestions = [
        ...normalizedSuggestions,
        ...catalog.suggestions.filter((s) => subjectHint && s.subject !== subjectHint),
      ];
      saveGlobalCatalog(catalog);

      res.json({
        mode: effectiveMode,
        subject: subjectHint || 'all',
        providerUsed: conn.provider,
        suggestions: normalizedSuggestions,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка генерации рекомендаций';
      res.status(500).json({ error: message });
    }
  });

  // ==================== OFFLINE SYNC BUNDLE & CLI EXPORT ====================
  app.get('/api/sync/bundle', (req, res) => {
    const catalog = loadGlobalCatalog();
    const account = getAuthenticatedAccount(req);
    const lessonProgress: OfflineLessonProgressEntry[] = [];
    const taskProgress: OfflineTaskProgressEntry[] = [];

    if (account) {
      const ws = loadStudentWorkspace(account.id, catalog, account.mode);
      for (const [lessonId, lp] of Object.entries(ws.lessonProgress)) {
        lessonProgress.push({
          accountId: account.id,
          lessonId,
          completedCount: lp.completedCount,
          lastCompletedAt: lp.lastCompletedAt,
        });
      }
      for (const [taskId, tp] of Object.entries(ws.taskProgress)) {
        taskProgress.push({
          accountId: account.id,
          taskId,
          solved: tp.solved,
          attempts: tp.attempts,
        });
      }
    }

    const bundle: OfflineSyncBundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      source: 'server',
      catalog: {
        subjects: catalog.subjects,
        lessons: catalog.lessons,
        tasks: catalog.tasks,
        suggestions: [],
      },
      lessonProgress: lessonProgress.length > 0 ? lessonProgress : undefined,
      taskProgress: taskProgress.length > 0 ? taskProgress : undefined,
    };
    res.json(bundle);
  });

  app.post('/api/sync/bundle', async (req, res) => {
    const caller = await requireAiCaller(req, res);
    if (!caller) return;
    try {
      const incoming = req.body as Partial<OfflineSyncBundle> | undefined;
      if (!incoming || incoming.version !== 1 || !incoming.catalog || typeof incoming.catalog !== 'object') {
        res.status(400).json({ error: 'Передайте корректный OfflineSyncBundle (version: 1).' });
        return;
      }

      const currentCatalog = loadGlobalCatalog();
      const incomingCatalog = sanitizeCatalog(incoming.catalog);

      const subjectMap = new Map(currentCatalog.subjects.map((s) => [s.id, s]));
      let addedSubjects = 0;
      for (const s of incomingCatalog.subjects) {
        if (!subjectMap.has(s.id)) {
          subjectMap.set(s.id, s);
          addedSubjects += 1;
        }
      }

      const lessonMap = new Map(currentCatalog.lessons.map((l) => [l.id, l]));
      let addedLessons = 0;
      for (const l of incomingCatalog.lessons) {
        const existing = lessonMap.get(l.id);
        if (!existing) {
          lessonMap.set(l.id, l);
          addedLessons += 1;
        } else if (existing.isGenerated === false && l.isGenerated !== false) {
          lessonMap.set(l.id, {
            ...existing,
            ...l,
            completedCount: 0,
            lastCompletedAt: undefined,
          });
        }
      }

      const taskMap = new Map(currentCatalog.tasks.map((t) => [t.id, t]));
      let addedTasks = 0;
      for (const t of incomingCatalog.tasks) {
        const existing = taskMap.get(t.id);
        if (!existing) {
          taskMap.set(t.id, t);
          addedTasks += 1;
        } else if (existing.isGenerated === false && t.isGenerated !== false) {
          taskMap.set(t.id, {
            ...existing,
            ...t,
            solved: false,
            attempts: [],
          });
        }
      }

      const savedCatalog = saveGlobalCatalog({
        subjects: Array.from(subjectMap.values()),
        lessons: Array.from(lessonMap.values()),
        tasks: Array.from(taskMap.values()),
        suggestions: currentCatalog.suggestions,
      });

      if (caller.kind === 'legacy') {
        const ws = loadStudentWorkspace(caller.account.id, savedCatalog, caller.account.mode);
        let wsChanged = false;
        for (const lp of incoming.lessonProgress || []) {
          if (!lp?.lessonId) continue;
          const prev = ws.lessonProgress[lp.lessonId];
          const maxCount = Math.max(prev?.completedCount || 0, Math.floor(lp.completedCount || 0));
          if (maxCount > (prev?.completedCount || 0)) {
            ws.lessonProgress[lp.lessonId] = {
              completedCount: maxCount,
              lastCompletedAt: lp.lastCompletedAt || prev?.lastCompletedAt,
            };
            wsChanged = true;
          }
        }
        for (const tp of incoming.taskProgress || []) {
          if (!tp?.taskId) continue;
          const prev = ws.taskProgress[tp.taskId] || { solved: false, attempts: [] };
          const attMap = new Map(prev.attempts.map((a) => [a.id, a]));
          for (const a of tp.attempts || []) {
            if (a?.id && !attMap.has(a.id)) attMap.set(a.id, a);
          }
          const nextSolved = Boolean(prev.solved || tp.solved);
          if (attMap.size > prev.attempts.length || nextSolved !== prev.solved) {
            ws.taskProgress[tp.taskId] = {
              solved: nextSolved,
              attempts: Array.from(attMap.values()),
            };
            wsChanged = true;
          }
        }
        if (wsChanged) {
          saveStudentWorkspace(caller.account.id, ws);
        }
      }

      const outBundle: OfflineSyncBundle = {
        version: 1,
        exportedAt: new Date().toISOString(),
        source: 'server',
        catalog: {
          subjects: savedCatalog.subjects,
          lessons: savedCatalog.lessons,
          tasks: savedCatalog.tasks,
          suggestions: [],
        },
      };

      res.json({
        ok: true,
        stats: { addedSubjects, addedLessons, addedTasks },
        bundle: outBundle,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Ошибка синхронизации пакета' });
    }
  });

  app.get('/api/export-cli', (_req, res) => {
    const catalog = loadGlobalCatalog();
    const script = buildLinuxCliScript(catalog);
    res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="linux-trainer-cli.mjs"');
    res.send(script);
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const hmrDisabled =
      process.env.DISABLE_HMR === 'true' ||
      Boolean(process.env.K_SERVICE || process.env.APPLET_ID);
    const vite = await createViteServer({
      server: hmrDisabled
        ? {
            middlewareMode: true,
            hmr: false,
            ws: false,
            watch: null,
          }
        : {
            middlewareMode: { server: httpServer },
            hmr: { server: httpServer },
          },
      appType: 'spa',
    });
    if (hmrDisabled) {
      const noWsViteClient = `
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    sheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute('data-vite-dev-id'), el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === 'undefined' || linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
export function removeStyle(id) {
  if (typeof document === 'undefined') return;
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    decline() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const parsed = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (parsed.search ? '&' + parsed.search.slice(1) : '') + (parsed.hash || '');
}
export class ErrorOverlay {
  constructor(err) {
    const el = typeof document !== 'undefined' ? document.createElement('pre') : null;
    if (el) {
      el.style.cssText = 'padding:16px;font-family:monospace;white-space:pre-wrap;color:#be123c;background:#fff;';
      el.textContent = err && (err.stack || err.message) ? (err.stack || err.message) : String(err || 'Vite error');
    }
    return el || {};
  }
}
`;
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(noWsViteClient);
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`NeuroShell server listening on http://0.0.0.0:${PORT}`);
  });
  httpServer.requestTimeout = 120_000;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
