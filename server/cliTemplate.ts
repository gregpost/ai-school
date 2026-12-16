import type { KnowledgeBase } from '../src/types.ts';

export function buildLinuxCliScript(seedCatalog?: KnowledgeBase): string {
  const safeSeed = seedCatalog
    ? {
        subjects: seedCatalog.subjects || [],
        lessons: seedCatalog.lessons || [],
        tasks: seedCatalog.tasks || [],
        suggestions: [],
      }
    : { subjects: [], lessons: [], tasks: [], suggestions: [] };

  const template = `#!/usr/bin/env node
/**
 * NeuroShell PC Console Trainer (Standalone Interactive TUI CLI — 100% Offline-Ready)
 * Работает в терминале Linux / macOS / Windows (Node.js >= 18) в интерактивном режиме:
 *   - Все базовые курсы, темы, теория со ссылками и задачи вшиты для работы ОФЛАЙН.
 *   - Поддержка настройки ключа Groq API (сохраняется в ~/.neuroshell/config.json с правами 0600).
 *   - Синхронизация с сервером NeuroShell (/api/sync/bundle) и обмен .json пакетами с Android PWA / Веб-версией.
 *
 * Запуск:
 *   chmod +x linux-trainer-cli.mjs
 *   ./linux-trainer-cli.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { stdin as input, stdout as output } from 'node:process';

const C = {
  reset: '\\x1b[0m',
  bold: '\\x1b[1m',
  dim: '\\x1b[2m',
  green: '\\x1b[32m',
  brightGreen: '\\x1b[92m',
  cyan: '\\x1b[36m',
  brightCyan: '\\x1b[96m',
  yellow: '\\x1b[33m',
  brightYellow: '\\x1b[93m',
  magenta: '\\x1b[35m',
  red: '\\x1b[31m',
  white: '\\x1b[97m',
  bgCyanBlack: '\\x1b[46m\\x1b[30m\\x1b[1m',
  bgGreenBlack: '\\x1b[42m\\x1b[30m\\x1b[1m',
  clearScreen: '\\x1b[2J\\x1b[H',
  hideCursor: '\\x1b[?25l',
  showCursor: '\\x1b[?25h',
};

const SEED_CATALOG = __SEED_CATALOG_JSON__;

const DB_DIR = path.join(os.homedir(), '.neuroshell');
const DB_FILE = path.join(DB_DIR, 'db.json');
const CONFIG_FILE = path.join(DB_DIR, 'config.json');

const GROQ_PRESET_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'qwen-qwq-32b',
  'gemma2-9b-it',
];

function ensureDbDir() {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true, mode: 0o700 });
  }
}

function loadConfig() {
  ensureDbDir();
  const defaults = {
    provider: process.env.LLM_BASE_URL ? 'custom' : 'groq',
    groqBaseUrl: 'https://api.groq.com/openai/v1',
    groqModel: 'llama-3.3-70b-versatile',
    groqApiKey: '',
    customBaseUrl: process.env.LLM_BASE_URL || 'http://127.0.0.1:11434/v1',
    customModel: process.env.LLM_MODEL || 'qwen2.5-coder:7b',
    syncUrl: process.env.NEUROSHELL_SYNC_URL || 'http://127.0.0.1:3000',
    lastSyncedAt: '',
  };
  if (!fs.existsSync(CONFIG_FILE)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return { ...defaults, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return defaults;
  }
}

function saveConfig(cfg) {
  ensureDbDir();
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(CONFIG_FILE, 0o600);
  } catch {
    // ignore chmod failures on non-POSIX filesystems
  }
}

let config = loadConfig();

function effectiveGroqKey() {
  return (config.groqApiKey || '').trim();
}

function maskKey(key) {
  if (!key) return 'не задан';
  if (key.length <= 10) return '****';
  return key.slice(0, 6) + '...' + key.slice(-4);
}

function mergeCatalog(base, incoming) {
  const subjMap = new Map((base.subjects || []).map((s) => [s.id, s]));
  let addedSubjects = 0;
  for (const s of incoming.subjects || []) {
    if (s && s.id && !subjMap.has(s.id)) {
      subjMap.set(s.id, s);
      addedSubjects += 1;
    }
  }

  const lessonMap = new Map((base.lessons || []).map((l) => [l.id, l]));
  let addedLessons = 0;
  for (const l of incoming.lessons || []) {
    if (!l || !l.id) continue;
    const prev = lessonMap.get(l.id);
    if (!prev) {
      lessonMap.set(l.id, l);
      addedLessons += 1;
    } else if (prev.isGenerated === false && l.isGenerated !== false) {
      lessonMap.set(l.id, { ...prev, ...l, completedCount: prev.completedCount || 0 });
    }
  }

  const taskMap = new Map((base.tasks || []).map((t) => [t.id, t]));
  let addedTasks = 0;
  for (const t of incoming.tasks || []) {
    if (!t || !t.id) continue;
    const prev = taskMap.get(t.id);
    if (!prev) {
      taskMap.set(t.id, t);
      addedTasks += 1;
    } else if (prev.isGenerated === false && t.isGenerated !== false) {
      taskMap.set(t.id, { ...prev, ...t, solved: Boolean(prev.solved), attempts: prev.attempts || [] });
    }
  }

  return {
    db: {
      subjects: Array.from(subjMap.values()),
      lessons: Array.from(lessonMap.values()),
      tasks: Array.from(taskMap.values()),
      suggestions: [],
    },
    stats: { addedSubjects, addedLessons, addedTasks },
  };
}

function loadDb() {
  ensureDbDir();
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      subjects: SEED_CATALOG.subjects || [],
      lessons: SEED_CATALOG.lessons || [],
      tasks: SEED_CATALOG.tasks || [],
      suggestions: [],
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (!Array.isArray(raw.subjects) || raw.subjects.length === 0) {
      const merged = mergeCatalog(
        {
          subjects: [],
          lessons: Array.isArray(raw.lessons) ? raw.lessons : [],
          tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
          suggestions: [],
        },
        SEED_CATALOG
      ).db;
      saveDb(merged);
      return merged;
    }
    return {
      subjects: raw.subjects || [],
      lessons: raw.lessons || [],
      tasks: raw.tasks || [],
      suggestions: raw.suggestions || [],
    };
  } catch {
    const fresh = {
      subjects: SEED_CATALOG.subjects || [],
      lessons: SEED_CATALOG.lessons || [],
      tasks: SEED_CATALOG.tasks || [],
      suggestions: [],
    };
    saveDb(fresh);
    return fresh;
  }
}

function saveDb(db) {
  ensureDbDir();
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

function clearAndHeader(subtitle) {
  output.write(C.clearScreen);
  const w = 74;
  console.log(C.brightCyan + '╔' + '═'.repeat(w) + '╗' + C.reset);
  const keyBadge = config.provider === 'groq'
    ? (effectiveGroqKey() ? 'GROQ:OK' : 'GROQ:NO-KEY')
    : 'CUSTOM';
  const title = \`  NEUROSHELL PC CLI [OFFLINE-READY] · \${keyBadge} · \${subtitle}\`;
  console.log(C.brightCyan + '║' + C.bold + C.white + title.padEnd(w, ' ').slice(0, w) + C.reset + C.brightCyan + '║' + C.reset);
  console.log(C.brightCyan + '╚' + '═'.repeat(w) + '╝' + C.reset);
  console.log('');
}

function renderMenuScreen(title, items, selectedIdx, footerHint) {
  clearAndHeader(title);
  const w = 74;
  console.log(C.cyan + '┌─ ' + C.bold + title + C.reset + C.cyan + ' ' + '─'.repeat(Math.max(2, w - title.length - 4)) + '┐' + C.reset);
  items.forEach((label, idx) => {
    const active = idx === selectedIdx;
    if (active) {
      const line = \` >> [ \${label} ] <<\`.padEnd(w, ' ').slice(0, w);
      console.log(C.cyan + '│' + C.reset + C.bgCyanBlack + line + C.reset + C.cyan + '│' + C.reset);
    } else {
      const line = \`    \${label}\`.padEnd(w, ' ').slice(0, w);
      console.log(C.cyan + '│' + C.reset + C.white + line + C.reset + C.cyan + '│' + C.reset);
    }
  });
  console.log(C.cyan + '└' + '─'.repeat(w) + '┘' + C.reset);
  console.log('');
  console.log(C.dim + footerHint + C.reset);
}

function waitMenuChoice(
  title,
  items,
  footerHint = '↑/↓ — перемещение · Enter — выбрать · Ctrl+M — ИИ/Groq · Esc — назад'
) {
  return new Promise((resolve) => {
    if (!items || items.length === 0) {
      resolve({ action: 'back' });
      return;
    }
    let idx = 0;
    if (input.isTTY) input.setRawMode(true);
    readline.emitKeypressEvents(input);
    output.write(C.hideCursor);

    const draw = () => renderMenuScreen(title, items, idx, footerHint);
    draw();

    const onKey = (_str, key) => {
      if (!key) return;
      if (key.ctrl && key.name === 'c') {
        cleanup();
        process.exit(0);
      }
      if (key.ctrl && key.name === 'm') {
        cleanup();
        resolve({ action: 'connection' });
        return;
      }
      if (key.name === 'up' || key.name === 'left') {
        idx = (idx - 1 + items.length) % items.length;
        draw();
      } else if (key.name === 'down' || key.name === 'right') {
        idx = (idx + 1) % items.length;
        draw();
      } else if (key.name === 'return') {
        cleanup();
        resolve({ action: 'select', index: idx });
      } else if (key.name === 'escape') {
        cleanup();
        resolve({ action: 'back' });
      }
    };

    const cleanup = () => {
      input.removeListener('keypress', onKey);
      if (input.isTTY) input.setRawMode(false);
      output.write(C.showCursor);
    };

    input.on('keypress', onKey);
  });
}

async function promptLine(question) {
  const rl = readline.createInterface({ input, output });
  const ans = await new Promise((resolve) => rl.question(question, resolve));
  rl.close();
  return String(ans || '').trim();
}

async function promptSecretLine(question) {
  if (!input.isTTY) return promptLine(question);
  output.write(question);
  return new Promise((resolve) => {
    let buf = '';
    input.setRawMode(true);
    readline.emitKeypressEvents(input);
    const onKey = (str, key) => {
      if (key && key.ctrl && key.name === 'c') {
        cleanup();
        process.exit(0);
      }
      if (key && key.name === 'return') {
        output.write('\\n');
        cleanup();
        resolve(buf.trim());
        return;
      }
      if (key && (key.name === 'backspace' || key.name === 'delete')) {
        if (buf.length > 0) {
          buf = buf.slice(0, -1);
          output.write('\\b \\b');
        }
        return;
      }
      if (key && key.name === 'escape') {
        output.write('\\n');
        cleanup();
        resolve('');
        return;
      }
      if (str && str >= ' ' && !key?.ctrl && !key?.meta) {
        buf += str;
        output.write('*');
      }
    };
    const cleanup = () => {
      input.removeListener('keypress', onKey);
      input.setRawMode(false);
    };
    input.on('keypress', onKey);
  });
}

async function waitAnyKey() {
  console.log(\`\\n\${C.yellow}Нажмите любую клавишу для возврата...\${C.reset}\`);
  return new Promise((resolve) => {
    if (input.isTTY) input.setRawMode(true);
    const onData = () => {
      input.removeListener('data', onData);
      if (input.isTTY) input.setRawMode(false);
      resolve();
    };
    input.once('data', onData);
  });
}

function modeDescription(mode) {
  return mode === 'kid'
    ? 'Ребенок (простые аналогии, пошаговые объяснения без сложного жаргона)'
    : 'Взрослый опытный программист (техническая глубина, системные детали, production-код)';
}

function extractTheoryLinks(lesson) {
  const links = [];
  const regex = /\\[\\[(topic|topic-query):([^|\\]]+)\\|([^\\]]+)\\]\\]/g;
  const sections = Array.isArray(lesson.theorySections) ? lesson.theorySections : [];
  for (const sec of sections) {
    const body = String(sec.body || '');
    let match;
    while ((match = regex.exec(body)) !== null) {
      links.push({ kind: match[1], target: match[2].trim(), label: match[3].trim() });
    }
  }
  return links;
}

function renderTheoryBodyText(body) {
  return String(body || '').replace(/\\[\\[(?:topic|topic-query):[^|\\]]+\\|([^\\]]+)\\]\\]/g, '[$1]');
}

async function callLLM(systemPrompt, userPrompt) {
  const isGroq = config.provider === 'groq';
  const baseUrl = (isGroq ? config.groqBaseUrl : config.customBaseUrl).replace(/\\/$/, '');
  const model = isGroq ? config.groqModel : config.customModel;
  const apiKey = isGroq ? effectiveGroqKey() : (process.env.LLM_API_KEY || '');

  if (isGroq && !apiKey) {
    throw new Error('Ключ Groq API не задан. Нажмите Ctrl+M -> «Задать ключ Groq API» в настройках нейросети.');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = \`Bearer \${apiKey}\`;

  const res = await fetch(\`\${baseUrl}/chat/completions\`, {
    method: 'POST',
    signal: AbortSignal.timeout(45000),
    headers,
    body: JSON.stringify({
      model,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(\`LLM API ошибка (\${res.status}): \${text.slice(0, 300)}\`);
  }
  const data = await res.json();
  const fence = String.fromCharCode(96).repeat(3);
  const content = String(data?.choices?.[0]?.message?.content || '{}')
    .trim()
    .replace(new RegExp('^' + fence + '(?:json)?\\\\s*', 'i'), '')
    .replace(new RegExp('\\\\s*' + fence + '$', 'i'), '');
  return JSON.parse(content);
}

async function connectionMenuLoop() {
  while (true) {
    const groqKey = effectiveGroqKey();
    const keySource = config.groqApiKey ? 'настройки ИИ (config.json 0600)' : 'не задан';
    const res = await waitMenuChoice('Настройка подключения к ИИ / Groq', [
      \`\${config.provider === 'groq' ? '(o)' : '( )'} Groq Cloud (\${config.groqModel}) [ключ: \${maskKey(groqKey)}]\`,
      \`\${config.provider === 'custom' ? '(o)' : '( )'} Свой сервер (\${config.customBaseUrl} | \${config.customModel})\`,
      \`Задать ключ Groq API (статус: \${keySource})\`,
      'Выбрать / ввести модель Groq',
      'Очистить сохранённый ключ Groq API',
      'Настроить URL и модель своего сервера',
      'Проверить подключение к ИИ',
      'Назад в главное меню',
    ]);
    if (res.action === 'back' || (res.action === 'select' && res.index === 7)) return;
    if (res.action === 'select' && res.index === 0) {
      config.provider = 'groq';
      saveConfig(config);
    } else if (res.action === 'select' && res.index === 1) {
      config.provider = 'custom';
      saveConfig(config);
    } else if (res.action === 'select' && res.index === 2) {
      clearAndHeader('Ключ Groq API');
      console.log(C.dim + 'Ключ сохраняется локально в ~/.neuroshell/config.json с правами доступа 0600.' + C.reset);
      const nextKey = await promptSecretLine(C.cyan + 'Введите ключ Groq API (пусто = отмена): ' + C.reset);
      if (nextKey) {
        config.groqApiKey = nextKey;
        config.provider = 'groq';
        saveConfig(config);
        console.log(C.brightGreen + '\\n[+] Ключ Groq API сохранён (' + maskKey(nextKey) + ').' + C.reset);
        await waitAnyKey();
      }
    } else if (res.action === 'select' && res.index === 3) {
      const mRes = await waitMenuChoice('Модель Groq', [
        ...GROQ_PRESET_MODELS,
        'Ввести имя модели вручную',
        'Назад',
      ]);
      if (mRes.action === 'select' && mRes.index < GROQ_PRESET_MODELS.length) {
        config.groqModel = GROQ_PRESET_MODELS[mRes.index];
        saveConfig(config);
      } else if (mRes.action === 'select' && mRes.index === GROQ_PRESET_MODELS.length) {
        clearAndHeader('Модель Groq');
        const customM = await promptLine(\`\${C.cyan}Имя модели [\${config.groqModel}]: \${C.reset}\`);
        if (customM) {
          config.groqModel = customM;
          saveConfig(config);
        }
      }
    } else if (res.action === 'select' && res.index === 4) {
      config.groqApiKey = '';
      saveConfig(config);
      clearAndHeader('Ключ удалён');
      console.log(C.yellow + '[*] Локальный ключ Groq удалён из ~/.neuroshell/config.json.' + C.reset);
      await waitAnyKey();
    } else if (res.action === 'select' && res.index === 5) {
      clearAndHeader('Свой удалённый сервер');
      const url = await promptLine(\`\${C.cyan}URL сервера [\${config.customBaseUrl}]: \${C.reset}\`);
      if (url) config.customBaseUrl = url;
      const model = await promptLine(\`\${C.cyan}Имя модели [\${config.customModel}]: \${C.reset}\`);
      if (model) config.customModel = model;
      config.provider = 'custom';
      saveConfig(config);
    } else if (res.action === 'select' && res.index === 6) {
      clearAndHeader('Проверка связи с ИИ');
      console.log(C.dim + 'Отправка тестового запроса...' + C.reset);
      try {
        const started = Date.now();
        const data = await callLLM('Ответь строго JSON {"status":"ok"}.', 'Тест связи');
        console.log(\`\\n\${C.brightGreen}[+] Соединение успешно (\${Date.now() - started} мс): \${data.status || 'ok'}\${C.reset}\`);
      } catch (err) {
        console.log(\`\\n\${C.red}[!] \${err.message}\${C.reset}\`);
      }
      await waitAnyKey();
    }
  }
}

async function syncMenuLoop(db) {
  while (true) {
    const res = await waitMenuChoice('Синхронизация курсов (Сервер / .json)', [
      \`Скачать обновления с сервера (\${config.syncUrl})\`,
      \`Отправить локальный кэш на сервер (\${config.syncUrl})\`,
      'Экспортировать курсы и прогресс в .json файл',
      'Импортировать .json пакет (из Android PWA / Веб)',
      'Изменить URL сервера синхронизации',
      'Назад в главное меню',
    ]);
    if (res.action === 'back' || (res.action === 'select' && res.index === 5)) return db;
    try {
      if (res.action === 'select' && res.index === 0) {
        clearAndHeader('Синхронизация с сервером');
        const targetUrl = config.syncUrl.replace(/\\/$/, '') + '/api/sync/bundle';
        console.log(C.dim + 'Загрузка пакета из ' + targetUrl + '...' + C.reset);
        const resp = await fetch(targetUrl, { signal: AbortSignal.timeout(20000) });
        if (!resp.ok) throw new Error(\`HTTP \${resp.status}\`);
        const bundle = await resp.json();
        if (!bundle || bundle.version !== 1 || !bundle.catalog) {
          throw new Error('Сервер вернул некорректный формат OfflineSyncBundle');
        }
        const merged = mergeCatalog(db, bundle.catalog);
        db = merged.db;
        saveDb(db);
        config.lastSyncedAt = new Date().toISOString();
        saveConfig(config);
        console.log(\`\${C.brightGreen}[+] Синхронизация завершена. Добавлено курсов: \${merged.stats.addedSubjects}, тем: \${merged.stats.addedLessons}, задач: \${merged.stats.addedTasks}.\${C.reset}\`);
        await waitAnyKey();
      } else if (res.action === 'select' && res.index === 1) {
        clearAndHeader('Отправка на сервер');
        const base = config.syncUrl.replace(/\\/$/, '');
        const bundle = {
          version: 1,
          exportedAt: new Date().toISOString(),
          source: 'cli',
          catalog: { subjects: db.subjects, lessons: db.lessons, tasks: db.tasks, suggestions: [] },
        };
        const headers = { 'Content-Type': 'application/json', 'X-Requested-With': '1' };
        let resp = await fetch(base + '/api/sync/bundle', {
          method: 'POST',
          headers,
          body: JSON.stringify(bundle),
          signal: AbortSignal.timeout(20000),
        });
        if (resp.status === 401) {
          console.log(C.yellow + '[*] Сервер требует вход в учётную запись.' + C.reset);
          const loginName = await promptLine('Имя пользователя: ');
          const loginPass = await promptSecretLine('Пароль: ');
          const authResp = await fetch(base + '/api/auth/login', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: loginName, password: loginPass }),
          });
          if (!authResp.ok) throw new Error('Неверное имя пользователя или пароль');
          const setCookie = authResp.headers.get('set-cookie');
          if (setCookie) headers.Cookie = setCookie.split(';')[0];
          resp = await fetch(base + '/api/sync/bundle', {
            method: 'POST',
            headers,
            body: JSON.stringify(bundle),
            signal: AbortSignal.timeout(20000),
          });
        }
        if (!resp.ok) {
          const errBody = await resp.text();
          throw new Error(\`HTTP \${resp.status}: \${errBody.slice(0, 200)}\`);
        }
        const result = await resp.json();
        config.lastSyncedAt = new Date().toISOString();
        saveConfig(config);
        console.log(\`\${C.brightGreen}[+] Отправлено на сервер! Новых элементов на сервере: тем=\${result.stats?.addedLessons || 0}, задач=\${result.stats?.addedTasks || 0}.\${C.reset}\`);
        await waitAnyKey();
      } else if (res.action === 'select' && res.index === 2) {
        clearAndHeader('Экспорт .json пакета');
        const defaultOut = path.join(process.cwd(), 'neuroshell-sync-bundle.json');
        const outPath = (await promptLine(\`\${C.cyan}Путь для сохранения [\${defaultOut}]: \${C.reset}\`)) || defaultOut;
        const bundle = {
          version: 1,
          exportedAt: new Date().toISOString(),
          source: 'cli',
          catalog: { subjects: db.subjects, lessons: db.lessons, tasks: db.tasks, suggestions: [] },
        };
        fs.writeFileSync(outPath, JSON.stringify(bundle, null, 2), 'utf8');
        console.log(\`\${C.brightGreen}[+] Пакет сохранён: \${outPath}\${C.reset}\`);
        await waitAnyKey();
      } else if (res.action === 'select' && res.index === 3) {
        clearAndHeader('Импорт .json пакета');
        const inPath = await promptLine(C.cyan + 'Путь к .json файлу: ' + C.reset);
        if (!inPath) continue;
        const parsed = JSON.parse(fs.readFileSync(path.resolve(inPath), 'utf8'));
        if (!parsed || parsed.version !== 1 || !parsed.catalog) {
          throw new Error('Файл не является пакетом NeuroShell (version: 1).');
        }
        const merged = mergeCatalog(db, parsed.catalog);
        db = merged.db;
        saveDb(db);
        console.log(\`\${C.brightGreen}[+] Импортировано: курсов=\${merged.stats.addedSubjects}, тем=\${merged.stats.addedLessons}, задач=\${merged.stats.addedTasks}.\${C.reset}\`);
        await waitAnyKey();
      } else if (res.action === 'select' && res.index === 4) {
        clearAndHeader('Адрес сервера синхронизации');
        const nextUrl = await promptLine(\`\${C.cyan}URL сервера [\${config.syncUrl}]: \${C.reset}\`);
        if (nextUrl) {
          config.syncUrl = nextUrl;
          saveConfig(config);
        }
      }
    } catch (err) {
      console.log(\`\\n\${C.red}[!] Ошибка синхронизации: \${err.message}\${C.reset}\`);
      await waitAnyKey();
    }
  }
}

async function ensureLessonGenerated(db, lesson, subject) {
  const hasContent = lesson.isGenerated !== false &&
    ((Array.isArray(lesson.theorySections) && lesson.theorySections.length > 0) ||
     (Array.isArray(lesson.examples) && lesson.examples.length > 0));
  if (hasContent) return lesson;

  clearAndHeader('Генерация темы');
  console.log(C.dim + 'Тема ещё не загружена локально. Запрос к ИИ...' + C.reset);
  const generated = await callLLM(
    \`Ты — наставник Linux и программирования. Режим: \${modeDescription(subject?.mode || lesson.mode)}. Верни строго JSON: {"title": string, "shortTitle": string, "summary": string, "theorySections": [{"heading": string, "body": string}], "examples": [{"title": string, "filename": string, "language": string, "code": string, "explanation": string}], "cheatSheet": [{"cmd": string, "desc": string}]}.\`,
    \`Курс: \${subject?.name || lesson.subject}. Тема: \${lesson.topic || lesson.title}\`
  );
  const updated = {
    ...lesson,
    title: generated.title || lesson.title,
    shortTitle: generated.shortTitle || lesson.shortTitle,
    summary: generated.summary || lesson.summary || '',
    theorySections: Array.isArray(generated.theorySections) ? generated.theorySections : [],
    examples: Array.isArray(generated.examples) ? generated.examples : [],
    cheatSheet: Array.isArray(generated.cheatSheet) ? generated.cheatSheet : [],
    isGenerated: true,
  };
  db.lessons = db.lessons.map((l) => (l.id === lesson.id ? updated : l));
  saveDb(db);
  return updated;
}

async function showLessonInteractive(db, lesson, subject) {
  let current = lesson;
  while (true) {
    try {
      current = await ensureLessonGenerated(db, current, subject);
    } catch (err) {
      clearAndHeader(current.title);
      console.log(C.red + '[!] Тема ещё не сгенерирована, а офлайн/ИИ недоступен: ' + err.message + C.reset);
      await waitAnyKey();
      return;
    }

    clearAndHeader(current.title);
    console.log(\`\${C.brightGreen}◈ \${current.title}\${C.reset}  \${C.dim}[повторений: \${current.completedCount || 0}]\${C.reset}\`);
    if (current.summary) console.log(\`\${C.white}\${current.summary}\${C.reset}\\n\`);

    if (Array.isArray(current.theorySections) && current.theorySections.length > 0) {
      for (const sec of current.theorySections) {
        console.log(\`\${C.brightCyan}▸ \${sec.heading}\${C.reset}\`);
        console.log(\`\${C.white}\${renderTheoryBodyText(sec.body)}\${C.reset}\\n\`);
      }
    } else if (Array.isArray(current.theory)) {
      for (const t of current.theory) console.log(\`\${C.cyan}▸ \${t}\${C.reset}\`);
      console.log('');
    }

    for (const ex of current.examples || []) {
      console.log(\`\${C.brightYellow}┌─ Файл: \${ex.filename || 'example'} ─────────────────────────┐\${C.reset}\`);
      console.log(C.brightGreen + (ex.code || '') + C.reset);
      if (ex.explanation) console.log(C.dim + ex.explanation + C.reset);
      console.log('');
    }

    if (Array.isArray(current.cheatSheet) && current.cheatSheet.length > 0) {
      console.log(C.magenta + '◆ Шпаргалка:' + C.reset);
      for (const item of current.cheatSheet) {
        console.log(\`  \${C.cyan}\${item.cmd}\${C.reset} — \${item.desc}\`);
      }
      console.log('');
    }

    const links = extractTheoryLinks(current);
    const actions = [
      '+1 Отметить тему изученной (офлайн)',
      'Задать вопрос нейросети по теории (создаст новую тему)',
      ...links.map((lk) => \`Перейти по ссылке: \${lk.label}\`),
      'Назад к теме/задачам',
    ];
    console.log(C.yellow + 'Нажмите любую клавишу чтобы открыть действия по уроку...' + C.reset);
    await waitAnyKey();

    const act = await waitMenuChoice(\`Действия: \${current.shortTitle || current.title}\`, actions);
    if (act.action === 'back' || (act.action === 'select' && act.index === actions.length - 1)) return;
    if (act.action === 'connection') {
      await connectionMenuLoop();
      continue;
    }
    if (act.action !== 'select') continue;

    if (act.index === 0) {
      current.completedCount = (current.completedCount || 0) + 1;
      current.lastCompletedAt = new Date().toISOString();
      db.lessons = db.lessons.map((l) => (l.id === current.id ? current : l));
      saveDb(db);
    } else if (act.index === 1) {
      clearAndHeader('Вопрос по теории');
      const q = await promptLine(\`\${C.brightGreen}Ваш вопрос по «\${current.shortTitle || current.title}» > \${C.reset}\`);
      if (!q) continue;
      try {
        console.log(C.dim + 'Генерация новой темы-ответа...' + C.reset);
        const ans = await callLLM(
          \`Ответь на вопрос ученика по теории и оформи как отдельный мини-урок. Режим: \${modeDescription(subject?.mode || current.mode)}. JSON: {"title": string, "shortTitle": string, "summary": string, "theorySections": [{"heading": string, "body": string}], "examples": [{"title": string, "filename": string, "language": string, "code": string, "explanation": string}], "cheatSheet": [{"cmd": string, "desc": string}]}.\`,
          \`Текущая тема: \${current.title}. Вопрос: \${q}\`
        );
        const created = {
          id: 'lesson-' + Date.now().toString(36),
          slug: 'q-' + Date.now().toString(36),
          subject: current.subject,
          topic: q,
          mode: current.mode || 'pro',
          isGenerated: true,
          completedCount: 0,
          createdAt: new Date().toISOString(),
          ...ans,
        };
        db.lessons.unshift(created);
        saveDb(db);
        current = created;
      } catch (err) {
        console.log(C.red + '[!] ' + err.message + C.reset);
        await waitAnyKey();
      }
    } else {
      const linkIdx = act.index - 2;
      const chosen = links[linkIdx];
      if (chosen) {
        const targetLesson = db.lessons.find(
          (l) => l.id === chosen.target ||
            l.title.toLowerCase() === chosen.target.toLowerCase() ||
            l.title.toLowerCase() === chosen.label.toLowerCase()
        );
        if (targetLesson) {
          current = targetLesson;
        } else {
          try {
            clearAndHeader('Переход по ссылке');
            console.log(C.dim + \`Создание темы «\${chosen.label}»...\${C.reset}\`);
            const ans = await callLLM(
              \`Учебный урок по теме «\${chosen.target}». Режим: \${modeDescription(subject?.mode || current.mode)}. JSON: {"title": string, "shortTitle": string, "summary": string, "theorySections": [{"heading": string, "body": string}], "examples": [{"title": string, "filename": string, "language": string, "code": string, "explanation": string}], "cheatSheet": [{"cmd": string, "desc": string}]}.\`,
              \`Раскрой понятие: \${chosen.target}\`
            );
            const created = {
              id: 'lesson-' + Date.now().toString(36),
              slug: 'link-' + Date.now().toString(36),
              subject: current.subject,
              topic: chosen.target,
              mode: current.mode || 'pro',
              isGenerated: true,
              completedCount: 0,
              createdAt: new Date().toISOString(),
              ...ans,
            };
            db.lessons.unshift(created);
            saveDb(db);
            current = created;
          } catch (err) {
            console.log(C.red + '[!] Нет локальной темы и нет связи с ИИ: ' + err.message + C.reset);
            await waitAnyKey();
          }
        }
      }
    }
  }
}

async function solveTask(db, task, subject) {
  if (task.isGenerated === false && !task.prompt && !task.codeSnippet) {
    try {
      clearAndHeader('Подготовка задачи');
      console.log(C.dim + 'Генерация условия задачи...' + C.reset);
      const gen = await callLLM(
        \`Создай задачу (\${task.taskType}). Режим: \${modeDescription(subject?.mode || task.mode)}. JSON: {"title": string, "taskType": "\${task.taskType}", "prompt": string, "codeSnippet": string, "referenceHint": string}.\`,
        \`Тема: \${task.topic}\`
      );
      task = { ...task, ...gen, isGenerated: true };
      db.tasks = db.tasks.map((t) => (t.id === task.id ? task : t));
      saveDb(db);
    } catch (err) {
      clearAndHeader(task.title);
      console.log(C.red + '[!] Задача ещё не сгенерирована: ' + err.message + C.reset);
      await waitAnyKey();
      return;
    }
  }

  while (true) {
    clearAndHeader(\`Задача [\${task.taskType}]\`);
    console.log(\`\${C.magenta}◈ \${task.title}\${C.reset}  \${task.solved ? C.brightGreen + '[РЕШЕНА]' + C.reset : C.yellow + '[НЕ РЕШЕНА]' + C.reset}\`);
    console.log(\`\\n\${C.white}\${task.prompt}\${C.reset}\\n\`);
    if (task.codeSnippet) console.log(\`\${C.cyan}\${task.codeSnippet}\${C.reset}\\n\`);
    const answer = await promptLine(\`\${C.brightGreen}Ваш ответ (пусто = назад) > \${C.reset}\`);
    if (!answer) return;

    try {
      console.log(\`\${C.dim}Проверка решения нейросетью...\${C.reset}\`);
      const result = await callLLM(
        \`Ты проверяешь учебную задачу. Режим: \${modeDescription(subject?.mode || task.mode)}. JSON: {"isCorrect": boolean, "verdict": string, "explanation": string, "hints": string[]}.\`,
        \`Задача: \${task.prompt}\\nКод:\\n\${task.codeSnippet}\\nОриентир: \${task.referenceHint || ''}\\nОтвет: \${answer}\`
      );

      if (result.isCorrect) {
        task.solved = true;
        db.tasks = db.tasks.map((t) => (t.id === task.id ? task : t));
        saveDb(db);
        console.log(\`\\n\${C.brightGreen}✔ \${result.verdict}\${C.reset}\\n\${result.explanation}\`);
        await waitAnyKey();
        return;
      }
      console.log(\`\\n\${C.red}✘ \${result.verdict}\${C.reset}\\n\${result.explanation}\`);
      if (Array.isArray(result.hints)) {
        console.log(\`\${C.brightYellow}◆ Подсказки:\${C.reset}\`);
        result.hints.forEach((h, i) => console.log(\`  \${C.yellow}[\${i + 1}]\${C.reset} \${h}\`));
      }
      await waitAnyKey();
    } catch (err) {
      console.log(\`\\n\${C.red}[!] Ошибка проверки (офлайн / ИИ не настроен): \${err.message}\${C.reset}\`);
      if (task.referenceHint) console.log(\`\${C.cyan}Ориентир из локальной базы: \${task.referenceHint}\${C.reset}\`);
      await waitAnyKey();
    }
  }
}

async function browseCoursesLoop(db) {
  while (true) {
    if (!db.subjects || db.subjects.length === 0) {
      clearAndHeader('Нет курсов');
      console.log('Локальная база курсов пуста. Выполните синхронизацию с сервером или импортируйте .json пакет.');
      await waitAnyKey();
      return db;
    }

    const subjLabels = db.subjects.map((s) => {
      const lCount = db.lessons.filter((l) => l.subject === s.id).length;
      return \`[\${s.tag}] \${s.name} (тем: \${lCount})\`;
    });
    const pickSubj = await waitMenuChoice('Предметы обучения (Офлайн-база)', subjLabels);
    if (pickSubj.action === 'connection') {
      await connectionMenuLoop();
      continue;
    }
    if (pickSubj.action !== 'select') return db;

    const subject = db.subjects[pickSubj.index];
    while (true) {
      const lessons = db.lessons.filter((l) => l.subject === subject.id);
      const topicLabels = [
        ...lessons.map((l) => \`\${(l.completedCount || 0) > 0 ? '[✓ ' + l.completedCount + 'x]' : '[   ]'} \${l.shortTitle || l.title}\`),
        '+ Создать новую тему через ИИ',
      ];
      const pickTopic = await waitMenuChoice(\`Темы курса: \${subject.name}\`, topicLabels);
      if (pickTopic.action === 'connection') {
        await connectionMenuLoop();
        continue;
      }
      if (pickTopic.action === 'back') break;
      if (pickTopic.action !== 'select') continue;

      if (pickTopic.index === lessons.length) {
        clearAndHeader('Новая тема');
        const topicName = await promptLine(\`\${C.brightGreen}Название темы > \${C.reset}\`);
        if (!topicName) continue;
        try {
          console.log(C.dim + 'Генерация урока нейросетью...' + C.reset);
          const gen = await callLLM(
            \`Преподаватель. Режим: \${modeDescription(subject.mode)}. JSON: {"title": string, "shortTitle": string, "summary": string, "theorySections": [{"heading": string, "body": string}], "examples": [{"title": string, "filename": string, "language": string, "code": string, "explanation": string}], "cheatSheet": [{"cmd": string, "desc": string}]}.\`,
            \`Курс: \${subject.name}. Тема: \${topicName}\`
          );
          const created = {
            id: 'lesson-' + Date.now().toString(36),
            slug: 'topic-' + Date.now().toString(36),
            subject: subject.id,
            topic: topicName,
            mode: subject.mode,
            isGenerated: true,
            completedCount: 0,
            createdAt: new Date().toISOString(),
            ...gen,
          };
          db.lessons.unshift(created);
          saveDb(db);
          await showLessonInteractive(db, created, subject);
        } catch (err) {
          console.log(C.red + '[!] ' + err.message + C.reset);
          await waitAnyKey();
        }
        continue;
      }

      const lesson = lessons[pickTopic.index];
      while (true) {
        const tasks = db.tasks.filter((t) => t.lessonId === lesson.id || (t.subject === subject.id && t.topic === lesson.topic));
        const itemLabels = [
          \`◈ Теория: \${lesson.shortTitle || lesson.title}\`,
          ...tasks.map((t) => \`\${t.solved ? '[✔]' : '[ ]'} Задача: \${t.shortTitle || t.title}\`),
          '+ Сгенерировать новую задачу по теме',
        ];
        const pickItem = await waitMenuChoice(\`Тема: \${lesson.shortTitle || lesson.title}\`, itemLabels);
        if (pickItem.action === 'connection') {
          await connectionMenuLoop();
          continue;
        }
        if (pickItem.action === 'back') break;
        if (pickItem.action !== 'select') continue;

        if (pickItem.index === 0) {
          await showLessonInteractive(db, lesson, subject);
        } else if (pickItem.index <= tasks.length) {
          await solveTask(db, tasks[pickItem.index - 1], subject);
        } else {
          try {
            clearAndHeader('Новая задача');
            console.log(C.dim + 'Генерация задачи...' + C.reset);
            const gen = await callLLM(
              \`Создай практическую задачу (fill_code). Режим: \${modeDescription(subject.mode)}. JSON: {"title": string, "shortTitle": string, "taskType": "fill_code", "prompt": string, "codeSnippet": string, "referenceHint": string}.\`,
              \`Тема: \${lesson.title}\`
            );
            const createdTask = {
              id: 'task-' + Date.now().toString(36),
              lessonId: lesson.id,
              subject: subject.id,
              topic: lesson.topic,
              mode: subject.mode,
              isGenerated: true,
              solved: false,
              attempts: [],
              createdAt: new Date().toISOString(),
              ...gen,
            };
            db.tasks.unshift(createdTask);
            saveDb(db);
            await solveTask(db, createdTask, subject);
          } catch (err) {
            console.log(C.red + '[!] ' + err.message + C.reset);
            await waitAnyKey();
          }
        }
      }
    }
  }
}

async function main() {
  let db = loadDb();
  while (true) {
    db = loadDb();
    const res = await waitMenuChoice('Главное меню NeuroShell CLI', [
      \`1. Курсы и обучение офлайн (предметов: \${db.subjects.length}, тем: \${db.lessons.length})\`,
      \`2. Синхронизация (Сервер / .json пакет для Android и ПК)\`,
      \`3. Подключение к ИИ и ключ Groq (\${config.provider}: \${config.provider === 'groq' ? config.groqModel : config.customModel})\`,
      '4. Выход',
    ]);

    if (res.action === 'connection' || (res.action === 'select' && res.index === 2)) {
      await connectionMenuLoop();
      continue;
    }
    if (res.action === 'back' || (res.action === 'select' && res.index === 3)) {
      clearAndHeader('Завершение');
      break;
    }
    if (res.action !== 'select') continue;

    if (res.index === 0) {
      db = await browseCoursesLoop(db);
    } else if (res.index === 1) {
      db = await syncMenuLoop(db);
    }
  }
}

main();
`;

  return template.replace('__SEED_CATALOG_JSON__', () =>
    JSON.stringify(safeSeed).replace(/</g, '\\u003c')
  );
}
