import type {
  LearnerMode,
  Lesson,
  PracticeTask,
  SubjectDefinition,
  SubjectFilter,
  SubjectId,
  TopicSuggestion,
} from './types';

export interface SubjectMeta {
  id: SubjectFilter;
  label: string;
  shortLabel: string;
  tag: string;
}

export const DEFAULT_SUBJECTS: SubjectDefinition[] = [
  { id: 'python', name: 'Python (Взрослый)', tag: 'PY', mode: 'pro', color: 'cyan' },
  { id: 'python-kid', name: 'Python (Ребенок)', tag: 'PYK', mode: 'kid', color: 'amber' },
  { id: 'embedded', name: 'Встраиваемые системы (Взрослый)', tag: 'EMB', mode: 'pro', color: 'emerald' },
  { id: 'embedded-kid', name: 'Встраиваемые системы (Ребенок)', tag: 'EMK', mode: 'kid', color: 'amber' },
  { id: 'linux', name: 'Линукс (Взрослый)', tag: 'LNX', mode: 'pro', color: 'sky' },
  { id: 'linux-kid', name: 'Линукс (Ребенок)', tag: 'LNK', mode: 'kid', color: 'purple' },
];

export const SUBJECT_OPTIONS: SubjectMeta[] = [
  { id: 'all', label: 'Все предметы', shortLabel: 'Все', tag: 'ALL' },
  { id: 'python', label: 'Python (Взрослый)', shortLabel: 'Python (Взрослый)', tag: 'PY' },
  { id: 'python-kid', label: 'Python (Ребенок)', shortLabel: 'Python (Ребенок)', tag: 'PYK' },
  { id: 'embedded', label: 'Встраиваемые системы (Взрослый)', shortLabel: 'Встраиваемые (Взрослый)', tag: 'EMB' },
  { id: 'embedded-kid', label: 'Встраиваемые системы (Ребенок)', shortLabel: 'Встраиваемые (Ребенок)', tag: 'EMK' },
  { id: 'linux', label: 'Линукс (Взрослый)', shortLabel: 'Линукс (Взрослый)', tag: 'LNX' },
  { id: 'linux-kid', label: 'Линукс (Ребенок)', shortLabel: 'Линукс (Ребенок)', tag: 'LNK' },
];

export const SUBJECT_CYCLE_ORDER: SubjectFilter[] = ['all', 'python', 'embedded', 'linux'];

export function getNextSubject(
  current: SubjectFilter,
  step: 1 | -1 = 1,
  subjects: SubjectDefinition[] = DEFAULT_SUBJECTS
): SubjectFilter {
  const order: SubjectFilter[] = ['all', ...subjects.map((s) => s.id)];
  const idx = order.indexOf(current);
  const safeIdx = idx === -1 ? 0 : idx;
  return order[(safeIdx + step + order.length) % order.length];
}

export function getSubjectName(
  subject: SubjectFilter,
  subjects: SubjectDefinition[] = DEFAULT_SUBJECTS
): string {
  if (subject === 'all') return 'Все предметы';
  const custom = subjects.find((s) => s.id === subject);
  if (custom) return custom.name;
  return SUBJECT_OPTIONS.find((s) => s.id === subject)?.label || subject;
}

export function getSubjectShortName(
  subject: SubjectFilter,
  subjects: SubjectDefinition[] = DEFAULT_SUBJECTS
): string {
  if (subject === 'all') return 'Все';
  const custom = subjects.find((s) => s.id === subject);
  if (custom) return custom.name;
  return SUBJECT_OPTIONS.find((s) => s.id === subject)?.shortLabel || subject;
}

export function getSubjectTag(
  subject: SubjectId,
  subjects: SubjectDefinition[] = DEFAULT_SUBJECTS
): string {
  const custom = subjects.find((s) => s.id === subject);
  if (custom) return custom.tag;
  if (subject === 'python') return 'PY';
  if (subject === 'python-kid') return 'PYK';
  if (subject === 'embedded') return 'EMB';
  if (subject === 'embedded-kid') return 'EMK';
  if (subject === 'linux') return 'LNX';
  if (subject === 'linux-kid') return 'LNK';
  return subject.slice(0, 3).toUpperCase();
}

export function getSubjectModeLabel(mode?: LearnerMode): string {
  return mode === 'kid' ? 'Ребенок' : 'Взрослый';
}

export function makeSubjectTag(name: string): string {
  const letters = name
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9]/g, '')
    .toUpperCase();
  if (letters.length >= 3) return letters.slice(0, 3);
  return letters || 'SUB';
}

export function inferSubjectFromText(text: string, language?: string): SubjectId {
  const hay = `${text} ${language || ''}`.toLowerCase();
  if (
    /stm32|esp32|arduino|micropython|rtos|freertos|gpio|uart|spi|i2c|dma|isr|pwm|шим|регистр|микроконтроллер|встраиваем|embedded|volatile|mcu|\bc\b/.test(
      hay
    ) ||
    language?.toLowerCase() === 'c'
  ) {
    return 'embedded';
  }
  if (
    /python|asyncio|pytest|питон|пайтон|\.py|yield|dict|списк|цикл/.test(hay) ||
    language?.toLowerCase() === 'python'
  ) {
    return 'python';
  }
  return 'linux';
}

export interface QuickTopicItem {
  topic: string;
  shortTitle: string;
  subject: SubjectId;
  mode: LearnerMode;
}

const QUICK_TOPICS_CATALOG: QuickTopicItem[] = [
  // Python — PRO
  {
    topic: 'Асинхронное программирование asyncio и корутины в Python',
    shortTitle: 'Asyncio в Python',
    subject: 'python',
    mode: 'pro',
  },
  {
    topic: 'Генераторы, yield и ленивые потоки данных в Python',
    shortTitle: 'Генераторы в Python',
    subject: 'python',
    mode: 'pro',
  },
  {
    topic: 'Декораторы, замыкания и аннотации типов в Python',
    shortTitle: 'Декораторы Python',
    subject: 'python',
    mode: 'pro',
  },
  {
    topic: 'Системные скрипты на Python: subprocess и pathlib',
    shortTitle: 'Python и ОС',
    subject: 'python',
    mode: 'pro',
  },

  // Embedded — PRO
  {
    topic: 'Работа с регистрами GPIO и битовыми масками в C',
    shortTitle: 'Регистры GPIO C',
    subject: 'embedded',
    mode: 'pro',
  },
  {
    topic: 'Прерывания (ISR), volatile и DMA в микроконтроллерах',
    shortTitle: 'Прерывания и DMA',
    subject: 'embedded',
    mode: 'pro',
  },
  {
    topic: 'Интерфейсы UART, SPI и I2C во встраиваемых системах',
    shortTitle: 'Шины UART SPI',
    subject: 'embedded',
    mode: 'pro',
  },
  {
    topic: 'FreeRTOS: задачи, очереди и семафоры на MCU',
    shortTitle: 'Задачи FreeRTOS',
    subject: 'embedded',
    mode: 'pro',
  },

  // Linux — PRO
  {
    topic: 'Bash и awk / sed конвейеры для обработки логов',
    shortTitle: 'Bash и awk',
    subject: 'linux',
    mode: 'pro',
  },
  {
    topic: 'systemd сервисы, юниты и journalctl',
    shortTitle: 'systemd и логи',
    subject: 'linux',
    mode: 'pro',
  },
  {
    topic: 'Docker сети, namespaces и правила iptables',
    shortTitle: 'Docker и iptables',
    subject: 'linux',
    mode: 'pro',
  },
  {
    topic: 'Права доступа Linux, chmod, chown и ACL',
    shortTitle: 'Права в Linux',
    subject: 'linux',
    mode: 'pro',
  },

  // Python — KID
  {
    topic: 'Циклы for и while в Python на примере игр',
    shortTitle: 'Циклы в Python',
    subject: 'python',
    mode: 'kid',
  },
  {
    topic: 'Списки и словари для инвентаря героя в Python',
    shortTitle: 'Списки и словари',
    subject: 'python',
    mode: 'kid',
  },
  {
    topic: 'Условия if / else и мини-квест на Python',
    shortTitle: 'Условия if/else',
    subject: 'python',
    mode: 'kid',
  },
  {
    topic: 'Функции def и свои команды в Python',
    shortTitle: 'Функции в Python',
    subject: 'python',
    mode: 'kid',
  },

  // Embedded — KID
  {
    topic: 'Мигание светодиодом и пины GPIO на плате ESP32',
    shortTitle: 'Светодиод и GPIO',
    subject: 'embedded',
    mode: 'kid',
  },
  {
    topic: 'Кнопка, антидребезг и управление яркостью ШИМ (PWM)',
    shortTitle: 'Кнопка и ШИМ',
    subject: 'embedded',
    mode: 'kid',
  },
  {
    topic: 'Датчик температуры и вывод данных в UART порт',
    shortTitle: 'Датчик и UART',
    subject: 'embedded',
    mode: 'kid',
  },
  {
    topic: 'MicroPython на плате ESP32: первые эксперименты',
    shortTitle: 'MicroPython ESP32',
    subject: 'embedded',
    mode: 'kid',
  },

  // Linux — KID
  {
    topic: 'Первые команды Linux: ls, cd, pwd и cat',
    shortTitle: 'Команды ls, cd',
    subject: 'linux',
    mode: 'kid',
  },
  {
    topic: 'Создание папок, файлов и поиск текста grep в Linux',
    shortTitle: 'Файлы и grep',
    subject: 'linux',
    mode: 'kid',
  },
  {
    topic: 'Первый скрипт на Bash с переменными и выводом',
    shortTitle: 'Первый скрипт Bash',
    subject: 'linux',
    mode: 'kid',
  },
  {
    topic: 'Как смотреть и останавливать программы: ps, htop и kill',
    shortTitle: 'Процессы в Linux',
    subject: 'linux',
    mode: 'kid',
  },
];

export function getQuickTopics(
  mode: LearnerMode,
  subjectFilter: SubjectFilter,
  lessons: Lesson[] = [],
  subjectName?: string
): QuickTopicItem[] {
  const byMode = QUICK_TOPICS_CATALOG.filter((item) => item.mode === mode);
  if (subjectFilter === 'all') {
    const py = byMode.filter((i) => i.subject === 'python').slice(0, 2);
    const emb = byMode.filter((i) => i.subject === 'embedded').slice(0, 2);
    const lnx = byMode.filter((i) => i.subject === 'linux').slice(0, 2);
    return [...py, ...emb, ...lnx];
  }
  const builtIn = byMode.filter((item) => item.subject === subjectFilter);
  if (builtIn.length > 0) return builtIn;

  const fromLessons = lessons
    .filter((l) => l.subject === subjectFilter)
    .slice(0, 4)
    .map((l) => ({
      topic: l.topic,
      shortTitle: l.shortTitle || l.title,
      subject: subjectFilter,
      mode: l.mode,
    }));
  if (fromLessons.length > 0) return fromLessons;

  const label = subjectName || subjectFilter;
  return [
    {
      topic: `Основы предмета «${label}»: первые шаги`,
      shortTitle: `Основы ${label}`.slice(0, 22),
      subject: subjectFilter,
      mode,
    },
    {
      topic: `Практические примеры по предмету «${label}»`,
      shortTitle: `Примеры ${label}`.slice(0, 22),
      subject: subjectFilter,
      mode,
    },
  ];
}

export function filterLessonsBySubject(
  lessons: Lesson[],
  subjectFilter: SubjectFilter
): Lesson[] {
  return lessons.filter((l) => subjectFilter === 'all' || l.subject === subjectFilter);
}

export function filterTasksBySubject(
  tasks: PracticeTask[],
  subjectFilter: SubjectFilter
): PracticeTask[] {
  return tasks.filter((t) => subjectFilter === 'all' || t.subject === subjectFilter);
}

export function filterSuggestionsBySubject(
  suggestions: TopicSuggestion[],
  subjectFilter: SubjectFilter
): TopicSuggestion[] {
  return suggestions.filter((s) => subjectFilter === 'all' || s.subject === subjectFilter);
}
