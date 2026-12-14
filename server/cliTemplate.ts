export function buildLinuxCliScript(): string {
  return `#!/usr/bin/env node
/**
 * NeuroShell Linux Console Trainer (Standalone Interactive TUI CLI)
 * Работает в терминале Linux в полноэкранном интерактивном режиме (стрелки ↑/↓, Enter, Esc, Ctrl+M)
 * с очисткой экрана (\\x1b[2J\\x1b[H) и перерисовкой через ANSI-цвета и спецсимволы.
 *
 * Запуск:
 *   chmod +x neuroshell-cli.mjs
 *   export GROQ_API_KEY="ваш_ключ"   # либо LLM_BASE_URL + LLM_API_KEY + LLM_MODEL
 *   ./neuroshell-cli.mjs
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

const DB_DIR = path.join(os.homedir(), '.neuroshell');
const DB_FILE = path.join(DB_DIR, 'db.json');

let config = {
  provider: process.env.LLM_BASE_URL ? 'custom' : 'groq',
  groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqModel: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
  customBaseUrl: process.env.LLM_BASE_URL || 'http://127.0.0.1:11434/v1',
  customModel: process.env.LLM_MODEL || 'qwen2.5-coder:7b',
  mode: 'pro', // 'pro' | 'kid'
};

function loadDb() {
  if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    const empty = { lessons: [], tasks: [], suggestions: [] };
    fs.writeFileSync(DB_FILE, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDb(db) {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

function clearAndHeader(subtitle) {
  output.write(C.clearScreen);
  const w = 74;
  console.log(C.brightCyan + '╔' + '═'.repeat(w) + '╗' + C.reset);
  const title = \`  NEUROSHELL LINUX CONSOLE  ·  [\${config.mode.toUpperCase()}]  ·  \${subtitle}\`;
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
      const line = \` ▶▶ ◈ \${label} ◄◄\`.padEnd(w, ' ').slice(0, w);
      console.log(C.cyan + '│' + C.reset + C.bgCyanBlack + line + C.reset + C.cyan + '│' + C.reset);
    } else {
      const line = \`      \${label}\`.padEnd(w, ' ').slice(0, w);
      console.log(C.cyan + '│' + C.reset + C.white + line + C.reset + C.cyan + '│' + C.reset);
    }
  });
  console.log(C.cyan + '└' + '─'.repeat(w) + '┘' + C.reset);
  console.log('');
  console.log(C.dim + footerHint + C.reset);
}

function waitMenuChoice(title, items, footerHint = '↑/↓ — перемещение · Enter — выбрать · Ctrl+M — подключение · Esc — назад') {
  return new Promise((resolve) => {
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
      if (key.name === 'up') {
        idx = (idx - 1 + items.length) % items.length;
        draw();
      } else if (key.name === 'down') {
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

async function waitAnyKey() {
  console.log(\`\\n\${C.yellow}Нажмите любую клавишу для возврата в меню...\${C.reset}\`);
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

function modeDescription() {
  return config.mode === 'pro'
    ? 'Взрослый опытный программист (техническая глубина, системные детали, production-код)'
    : 'Ребенок (простые аналогии, пошаговые объяснения без сложного жаргона)';
}

async function callLLM(systemPrompt, userPrompt) {
  const isGroq = config.provider === 'groq';
  const baseUrl = (isGroq ? config.groqBaseUrl : config.customBaseUrl).replace(/\\/$/, '');
  const model = isGroq ? config.groqModel : config.customModel;
  const apiKey = isGroq ? process.env.GROQ_API_KEY : (process.env.LLM_API_KEY || '');

  if (isGroq && !apiKey) {
    throw new Error('Не задана переменная GROQ_API_KEY. Нажмите Ctrl+M чтобы переключиться на свой сервер.');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = \`Bearer \${apiKey}\`;

  const res = await fetch(\`\${baseUrl}/chat/completions\`, {
    method: 'POST',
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
    throw new Error(\`LLM API ошибка (\${res.status}): \${text}\`);
  }
  const data = await res.json();
  return JSON.parse(data?.choices?.[0]?.message?.content || '{}');
}

async function connectionMenuLoop() {
  while (true) {
    const res = await waitMenuChoice('Меню подключения к нейросети', [
      \`\${config.provider === 'groq' ? '●' : '○'} Groq Cloud (\${config.groqModel})\`,
      \`\${config.provider === 'custom' ? '●' : '○'} Свой удалённый сервер (\${config.customBaseUrl})\`,
      '✎ Изменить URL удалённого сервера и модель',
      '← Назад в главное меню',
    ]);
    if (res.action === 'back' || (res.action === 'select' && res.index === 3)) return;
    if (res.action === 'select' && res.index === 0) config.provider = 'groq';
    if (res.action === 'select' && res.index === 1) config.provider = 'custom';
    if (res.action === 'select' && res.index === 2) {
      clearAndHeader('Настройка удалённого сервера');
      const url = await promptLine(\`\${C.cyan}URL сервера [\${config.customBaseUrl}]: \${C.reset}\`);
      if (url) config.customBaseUrl = url;
      const model = await promptLine(\`\${C.cyan}Имя модели [\${config.customModel}]: \${C.reset}\`);
      if (model) config.customModel = model;
      config.provider = 'custom';
    }
  }
}

async function showLesson(lesson) {
  clearAndHeader(lesson.title);
  console.log(\`\${C.brightGreen}◈ \${lesson.title}\${C.reset}\\n\${C.white}\${lesson.summary}\${C.reset}\\n\`);
  for (const t of lesson.theory || []) {
    console.log(\`\${C.cyan}▸ \${t}\${C.reset}\`);
  }
  for (const ex of lesson.examples || []) {
    console.log(\`\\n\${C.brightYellow}┌─ Файл: \${ex.filename} ─────────────────────────┐\${C.reset}\`);
    console.log(C.brightGreen + ex.code + C.reset);
    console.log(C.dim + ex.explanation + C.reset);
  }
  await waitAnyKey();
}

async function solveTask(db, task) {
  while (true) {
    clearAndHeader(\`Задача [\${task.taskType}]\`);
    console.log(\`\${C.magenta}◈ \${task.title}\${C.reset}\\n\${C.white}\${task.prompt}\${C.reset}\\n\`);
    console.log(\`\${C.cyan}\${task.codeSnippet}\${C.reset}\\n\`);
    const answer = await promptLine(\`\${C.brightGreen}Ваш ответ (пусто = назад) > \${C.reset}\`);
    if (!answer) return;

    console.log(\`\${C.dim}Проверка решения нейросетью...\${C.reset}\`);
    const result = await callLLM(
      \`Ты проверяешь учебную задачу. Режим: \${modeDescription()}. JSON: {"isCorrect": boolean, "verdict": string, "explanation": string, "hints": string[]}.\`,
      \`Задача: \${task.prompt}\\nКод:\\n\${task.codeSnippet}\\nОриентир: \${task.referenceHint || ''}\\nОтвет: \${answer}\`
    );

    if (result.isCorrect) {
      task.solved = true;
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
  }
}

async function main() {
  while (true) {
    const db = loadDb();
    const res = await waitMenuChoice('Главное меню', [
      '1. Изучить новый навык или тему',
      '2. Создать практическую задачу (код / вывод)',
      \`3. Открыть сохранённые уроки (\${db.lessons.length})\`,
      \`4. Решать задачи из базы (\${db.tasks.length})\`,
      '5. Предложить темы от нейросети',
      \`6. Режим: \${config.mode === 'pro' ? 'Опытный программист' : 'Ребенок'}\`,
      \`7. Подключение к ИИ (\${config.provider})\`,
      '8. Выход',
    ]);

    if (res.action === 'connection' || (res.action === 'select' && res.index === 6)) {
      await connectionMenuLoop();
      continue;
    }
    if (res.action === 'back' || (res.action === 'select' && res.index === 7)) {
      clearAndHeader('Завершение');
      break;
    }
    if (res.action !== 'select') continue;

    try {
      if (res.index === 0) {
        clearAndHeader('Изучение темы');
        const topic = await promptLine(\`\${C.brightGreen}Какой навык изучить? > \${C.reset}\`);
        if (!topic) continue;
        const existing = db.lessons.find((l) => l.mode === config.mode && l.topic.toLowerCase().includes(topic.toLowerCase()));
        if (existing) {
          await showLesson(existing);
          continue;
        }
        console.log(\`\${C.dim}Генерация урока нейросетью...\${C.reset}\`);
        const lesson = await callLLM(
          \`Преподаватель Linux и программирования. Режим: \${modeDescription()}. JSON: {"title": string, "summary": string, "theory": string[], "examples": [{"filename": string, "code": string, "explanation": string}]}.\`,
          \`Урок по теме: \${topic}\`
        );
        const saved = { id: 'L' + Date.now().toString(36), topic, mode: config.mode, ...lesson };
        db.lessons.unshift(saved);
        saveDb(db);
        await showLesson(saved);
      } else if (res.index === 1) {
        const typeRes = await waitMenuChoice('Тип задачи', [
          'Дописать недостающий код (___TODO___)',
          'Угадать вывод программы',
        ]);
        if (typeRes.action !== 'select') continue;
        const taskType = typeRes.index === 1 ? 'predict_output' : 'fill_code';
        clearAndHeader('Новая задача');
        const topic = await promptLine(\`\${C.cyan}Тема задачи > \${C.reset}\`);
        if (!topic) continue;
        console.log(\`\${C.dim}Генерация задачи...\${C.reset}\`);
        const t = await callLLM(
          \`Создай задачу (\${taskType}). Режим: \${modeDescription()}. JSON: {"title": string, "taskType": "\${taskType}", "prompt": string, "codeSnippet": string, "referenceHint": string}.\`,
          \`Тема: \${topic}\`
        );
        const savedTask = { id: 'T' + Date.now().toString(36), topic, mode: config.mode, solved: false, ...t };
        db.tasks.unshift(savedTask);
        saveDb(db);
        await solveTask(db, savedTask);
      } else if (res.index === 2) {
        if (db.lessons.length === 0) {
          clearAndHeader('База пуста');
          console.log('Уроков пока нет.');
          await waitAnyKey();
          continue;
        }
        const pick = await waitMenuChoice('Сохранённые уроки', db.lessons.map((l) => \`[\${l.mode}] \${l.title}\`));
        if (pick.action === 'select') await showLesson(db.lessons[pick.index]);
      } else if (res.index === 3) {
        if (db.tasks.length === 0) {
          clearAndHeader('База пуста');
          console.log('Задач пока нет.');
          await waitAnyKey();
          continue;
        }
        const pick = await waitMenuChoice('Задачи в базе', db.tasks.map((t) => \`\${t.solved ? '✔' : '○'} [\${t.mode}] \${t.title}\`));
        if (pick.action === 'select') await solveTask(db, db.tasks[pick.index]);
      } else if (res.index === 4) {
        clearAndHeader('Подбор тем');
        console.log(\`\${C.dim}Нейросеть подбирает темы...\${C.reset}\`);
        const s = await callLLM(
          \`Предложи 5 тем. Режим: \${modeDescription()}. JSON: {"topics": [{"topic": string, "why": string}]}.\`,
          \`Изучено: \${db.lessons.map((l) => l.topic).join(', ') || 'нет'}\`
        );
        const topics = s.topics || [];
        const pick = await waitMenuChoice('Рекомендуемые темы', topics.map((t) => \`\${t.topic} — \${t.why}\`));
        if (pick.action === 'select' && topics[pick.index]) {
          const chosen = topics[pick.index].topic;
          const lesson = await callLLM(
            \`Преподаватель. Режим: \${modeDescription()}. JSON: {"title": string, "summary": string, "theory": string[], "examples": [{"filename": string, "code": string, "explanation": string}]}.\`,
            \`Урок по теме: \${chosen}\`
          );
          const saved = { id: 'L' + Date.now().toString(36), topic: chosen, mode: config.mode, ...lesson };
          db.lessons.unshift(saved);
          saveDb(db);
          await showLesson(saved);
        }
      } else if (res.index === 5) {
        config.mode = config.mode === 'pro' ? 'kid' : 'pro';
      }
    } catch (err) {
      clearAndHeader('Ошибка');
      console.log(\`\${C.red}✘ \${err.message}\${C.reset}\`);
      await waitAnyKey();
    }
  }
}

main();
`;
}
