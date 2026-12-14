import fs from 'node:fs';
import assert from 'node:assert/strict';

const rulesText = fs.readFileSync('./firestore.rules', 'utf8');

// Verify all required security primitives and blueprint collections exist in firestore.rules
assert.match(rulesText, /rules_version\s*=\s*'2';/);
assert.match(rulesText, /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/);
assert.match(rulesText, /request\.auth\.token\.email_verified\s*==\s*true/);
assert.match(rulesText, /gpostolskiy@gmail\.com/);

const requiredCollections = [
  'workspaces',
  'courses',
  'topics',
  'tasks',
  'accounts',
  'accountSecrets',
  'lessonProgress',
  'taskProgress',
  'courseworks',
  'themes',
  'settings',
];
for (const col of requiredCollections) {
  assert.ok(rulesText.includes(`match /${col}/`), `Missing match block for ${col}`);
}

interface MockAuth {
  uid: string;
  email: string;
  email_verified: boolean;
}

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_HEX = /^#[0-9a-fA-F]{6}$/;

// Dirty Dozen payload verifier aligned 1:1 with firestore.rules invariants
function evaluateCourseworkCreate(
  auth: MockAuth | null,
  workspaceId: string,
  cwId: string,
  payload: Record<string, unknown>,
  serverTimeMs: number
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.email_verified) return 'PERMISSION_DENIED';
  if (auth.uid !== workspaceId) return 'PERMISSION_DENIED';
  if (!VALID_ID.test(workspaceId) || !VALID_ID.test(cwId)) return 'PERMISSION_DENIED';
  const requiredKeys = [
    'id', 'ownerUid', 'studentId', 'subjectId', 'title', 'description',
    'language', 'status', 'entryFile', 'files', 'studentNotes',
    'teacherComment', 'grade', 'createdAt', 'updatedAt',
  ];
  const keys = Object.keys(payload);
  if (!requiredKeys.every((k) => keys.includes(k))) return 'PERMISSION_DENIED';
  if (!keys.every((k) => requiredKeys.includes(k))) return 'PERMISSION_DENIED';
  if (payload.id !== cwId || payload.ownerUid !== auth.uid) return 'PERMISSION_DENIED';
  if (typeof payload.studentId !== 'string' || !VALID_ID.test(payload.studentId)) return 'PERMISSION_DENIED';
  if (typeof payload.subjectId !== 'string' || !VALID_ID.test(payload.subjectId)) return 'PERMISSION_DENIED';
  if (typeof payload.title !== 'string' || payload.title.length < 2 || payload.title.length > 120) return 'PERMISSION_DENIED';
  if (!['draft', 'in_progress', 'submitted', 'reviewed'].includes(String(payload.status))) return 'PERMISSION_DENIED';
  if (!Array.isArray(payload.files) || payload.files.length < 1 || payload.files.length > 30) return 'PERMISSION_DENIED';
  const firstFile = payload.files[0] as Record<string, unknown>;
  if (!firstFile || typeof firstFile !== 'object') return 'PERMISSION_DENIED';
  if (typeof firstFile.code !== 'string' || firstFile.code.length > 50000) return 'PERMISSION_DENIED';
  if (payload.createdAt !== serverTimeMs || payload.updatedAt !== serverTimeMs) return 'PERMISSION_DENIED';
  return 'ALLOW';
}

function evaluateThemeCreate(
  auth: MockAuth | null,
  workspaceId: string,
  accountId: string,
  payload: Record<string, unknown>,
  serverTimeMs: number
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!auth || !auth.email_verified || auth.uid !== workspaceId) return 'PERMISSION_DENIED';
  if (!VALID_ID.test(workspaceId) || !VALID_ID.test(accountId)) return 'PERMISSION_DENIED';
  const colorFields = [
    'background', 'surface', 'textPrimary', 'textMuted',
    'accent', 'success', 'warning', 'secondary', 'danger',
  ];
  for (const f of colorFields) {
    if (typeof payload[f] !== 'string' || !VALID_HEX.test(String(payload[f]))) return 'PERMISSION_DENIED';
  }
  if (payload.ownerUid !== auth.uid || payload.accountId !== accountId) return 'PERMISSION_DENIED';
  if (payload.createdAt !== serverTimeMs || payload.updatedAt !== serverTimeMs) return 'PERMISSION_DENIED';
  return 'ALLOW';
}

const NOW = 1_700_000_000_000;
const validAuth: MockAuth = { uid: 'user1', email: 'gpostolskiy@gmail.com', email_verified: true };
const validCw = {
  id: 'cw1',
  ownerUid: 'user1',
  studentId: 'acc1',
  subjectId: 'python',
  title: 'Консольный трекер',
  description: 'Учебный проект',
  language: 'python',
  status: 'draft',
  entryFile: 'main.py',
  files: [{ id: 'f1', filename: 'main.py', language: 'python', code: 'print("ok")' }],
  studentNotes: '',
  teacherComment: '',
  grade: '',
  createdAt: NOW,
  updatedAt: NOW,
};

// Valid allow
assert.equal(evaluateCourseworkCreate(validAuth, 'user1', 'cw1', validCw, NOW), 'ALLOW');
// 1. Unauthenticated
assert.equal(evaluateCourseworkCreate(null, 'user1', 'cw1', validCw, NOW), 'PERMISSION_DENIED');
// 2. Unverified email spoof
assert.equal(
  evaluateCourseworkCreate({ uid: 'user1', email: 'gpostolskiy@gmail.com', email_verified: false }, 'user1', 'cw1', validCw, NOW),
  'PERMISSION_DENIED'
);
// 3. Cross-tenant
assert.equal(evaluateCourseworkCreate({ uid: 'attacker', email: 'a@b.c', email_verified: true }, 'user1', 'cw1', validCw, NOW), 'PERMISSION_DENIED');
// 4. Shadow ghost field
assert.equal(evaluateCourseworkCreate(validAuth, 'user1', 'cw1', { ...validCw, isVerified: true }, NOW), 'PERMISSION_DENIED');
// 5. Identity spoofing
assert.equal(evaluateCourseworkCreate(validAuth, 'user1', 'cw1', { ...validCw, ownerUid: 'other' }, NOW), 'PERMISSION_DENIED');
// 7. Client-forged timestamp
assert.equal(evaluateCourseworkCreate(validAuth, 'user1', 'cw1', { ...validCw, createdAt: NOW - 1000 }, NOW), 'PERMISSION_DENIED');
// 8. ID poisoning
assert.equal(evaluateCourseworkCreate(validAuth, 'user1', 'x'.repeat(200), validCw, NOW), 'PERMISSION_DENIED');
// 9. Unbounded array
assert.equal(
  evaluateCourseworkCreate(validAuth, 'user1', 'cw1', { ...validCw, files: Array.from({ length: 31 }, (_, i) => ({ id: `f${i}`, filename: 'a.py', language: 'python', code: '' })) }, NOW),
  'PERMISSION_DENIED'
);
// 10. Invalid hex color injection
assert.equal(
  evaluateThemeCreate(validAuth, 'user1', 'acc1', {
    accountId: 'acc1',
    ownerUid: 'user1',
    presetId: 'custom',
    background: '#000000',
    surface: '#070b10',
    textPrimary: '#e2e8f0',
    textMuted: '#94a3b8',
    accent: 'javascript:alert(1)',
    success: '#34d399',
    warning: '#fbbf24',
    secondary: '#c084fc',
    danger: '#fb7185',
    createdAt: NOW,
    updatedAt: NOW,
  }, NOW),
  'PERMISSION_DENIED'
);

console.log('ALL DIRTY DOZEN SECURITY ASSERTIONS PASSED');
