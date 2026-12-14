import { useEffect, useRef } from 'react';
import { DEFAULT_SUBJECTS, getSubjectName, getSubjectShortName, getSubjectTag } from '../subjects';
import { buildLearningTreeRows, getLessonProgress, getTaskProgress } from '../treeCatalog';
import type { KnowledgeBase, Lesson, PracticeTask, SubjectDefinition, SubjectFilter, TopicSuggestion } from '../types';
import { AdaptiveMenuLabel } from './AdaptiveMenuLabel';
import { AsciiBoxBottom, AsciiBoxTop, AsciiSpinner } from './AsciiBox';

export type ConsoleEntry =
  | { id: string; kind: 'banner' }
  | { id: string; kind: 'command'; text: string }
  | { id: string; kind: 'info'; text: string; tone?: 'cyan' | 'green' | 'amber' | 'red' | 'muted' }
  | { id: string; kind: 'help' }
  | {
      id: string;
      kind: 'db_hit';
      topic: string;
      lessons: Lesson[];
      tasks: PracticeTask[];
    }
  | {
      id: string;
      kind: 'db_list';
      lessons: Lesson[];
      tasks: PracticeTask[];
    }
  | {
      id: string;
      kind: 'tree';
      kb: KnowledgeBase;
      subjectFilter: SubjectFilter;
    }
  | {
      id: string;
      kind: 'suggestions';
      items: TopicSuggestion[];
    };

interface ConsoleStreamProps {
  entries: ConsoleEntry[];
  subjects?: SubjectDefinition[];
  isBusy: boolean;
  onOpenLesson: (lesson: Lesson) => void;
  onOpenTask: (task: PracticeTask) => void;
  onForceGenerateLesson: (topic: string) => void;
  onRunCommand: (cmd: string) => void;
}

export function ConsoleStream({
  entries,
  subjects = DEFAULT_SUBJECTS,
  isBusy,
  onOpenLesson,
  onOpenTask,
  onForceGenerateLesson,
  onRunCommand,
}: ConsoleStreamProps) {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
  }, [entries.length, isBusy]);

  return (
    <div className="space-y-3 font-mono text-xs sm:text-[13px] leading-relaxed">
      {entries.map((entry) => {
        if (entry.kind === 'banner') {
          return (
            <div key={entry.id} className="space-y-1.5">
              <AsciiBoxTop tone="cyan" variant="double" />
              <div className="px-2 py-0.5 text-slate-100 font-bold">
                | ИНТЕРАКТИВНЫЙ LINUX SHELL (F1 -- меню, help -- команды)
              </div>
              <AsciiBoxBottom tone="cyan" variant="double" />
              <p className="text-slate-300 pt-1">
                Предметы: Python, Встраиваемые системы, Линукс. Пример:{' '}
                <button
                  type="button"
                  onClick={() => onRunCommand('learn asyncio python')}
                  className="text-emerald-400 hover:bg-emerald-400 hover:text-black cursor-pointer"
                >
                  learn asyncio python
                </button>
                ,{' '}
                <button
                  type="button"
                  onClick={() => onRunCommand('learn gpio регистры c')}
                  className="text-cyan-400 hover:bg-cyan-400 hover:text-black cursor-pointer"
                >
                  learn gpio регистры c
                </button>{' '}
                или{' '}
                <button
                  type="button"
                  onClick={() => onRunCommand('learn bash конвейеры и awk')}
                  className="text-amber-300 hover:bg-amber-300 hover:text-black cursor-pointer"
                >
                  learn bash конвейеры и awk
                </button>
                .
              </p>
              <div className="text-slate-400 space-y-0.5">
                <div>
                  <span className="text-cyan-400">  learn &lt;тема&gt;</span>  -- найти урок в базе или создать через ИИ
                </div>
                <div>
                  <span className="text-purple-400">  task &lt;тема&gt;</span>   -- задача "дописать код" (или task output &lt;тема&gt;)
                </div>
                <div>
                  <span className="text-amber-300">  suggest</span>       -- новые темы от нейросети
                </div>
                <div>
                  <span className="text-emerald-400">  menu / Ctrl+M</span> -- выбор подключения (Gemini / Groq / Свой сервер)
                </div>
              </div>
            </div>
          );
        }

        if (entry.kind === 'command') {
          return (
            <div key={entry.id} className="flex items-center gap-1.5 pt-1 text-slate-100">
              <span className="text-emerald-400 shrink-0">student@linux</span>
              <span className="text-slate-500 shrink-0">:</span>
              <span className="text-cyan-400 shrink-0">~$</span>
              <span className="font-bold break-all">{entry.text}</span>
            </div>
          );
        }

        if (entry.kind === 'info') {
          const colorClass =
            entry.tone === 'green'
              ? 'text-emerald-400'
              : entry.tone === 'amber'
                ? 'text-amber-300'
                : entry.tone === 'red'
                  ? 'text-rose-400'
                  : entry.tone === 'muted'
                    ? 'text-slate-400'
                    : 'text-cyan-300';
          return (
            <div key={entry.id} className={`${colorClass} whitespace-pre-wrap`}>
              {entry.text}
            </div>
          );
        }

        if (entry.kind === 'help') {
          return (
            <div key={entry.id} className="space-y-1">
              <AsciiBoxTop title="Справочник команд" tone="cyan" variant="single" />
              <div className="px-2 py-1.5 space-y-1 text-xs">
                <div><span className="text-emerald-400">| learn &lt;тема&gt;</span>        -- урок из базы или генерация ИИ</div>
                <div><span className="text-emerald-400">| learn! &lt;тема&gt;</span>       -- принудительно новый урок от ИИ</div>
                <div><span className="text-purple-400">| task &lt;тема&gt;</span>         -- задача "дописать код"</div>
                <div><span className="text-purple-400">| task output &lt;тема&gt;</span>  -- задача "угадать вывод программы"</div>
                <div><span className="text-amber-300">| suggest</span>             -- предложить темы для изучения</div>
                <div><span className="text-cyan-300">| tree / F6</span>           -- дерево уроков и задач со статусами</div>
                <div><span className="text-cyan-300">| menu / Ctrl+M / F2</span>  -- меню выбора нейросети</div>
                <div><span className="text-cyan-300">| ls</span>                  -- список уроков и задач в базе</div>
                <div><span className="text-cyan-300">| export</span>              -- скачать консольную версию для Linux</div>
                <div><span className="text-slate-400">| clear</span>               -- очистить экран терминала</div>
              </div>
              <AsciiBoxBottom tone="cyan" variant="single" />
            </div>
          );
        }

        if (entry.kind === 'db_hit') {
          return (
            <div key={entry.id} className="space-y-1">
              <div className="text-emerald-400 font-bold">
                * [DB HIT] По запросу "{entry.topic}" найдены записи в базе:
              </div>
              <div className="pl-2 space-y-1">
                {entry.lessons.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => onOpenLesson(l)}
                    className="w-full text-left flex items-center justify-between gap-3 px-2 py-1 hover:bg-cyan-400 hover:text-black text-slate-100 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="text-cyan-400 shrink-0">[{getSubjectTag(l.subject, subjects)} | УРОК]</span>
                      <AdaptiveMenuLabel fullText={l.title} shortText={l.shortTitle} />
                    </span>
                    <span className="shrink-0">[Открыть]</span>
                  </button>
                ))}
                {entry.tasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onOpenTask(t)}
                    className="w-full text-left flex items-center justify-between gap-3 px-2 py-1 hover:bg-purple-400 hover:text-black text-slate-100 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0 flex-1">
                      <span className={`shrink-0 ${t.solved ? 'text-emerald-400' : 'text-amber-300'}`}>
                        {t.solved ? `[+ ${getSubjectTag(t.subject, subjects)}]` : `[  ${getSubjectTag(t.subject, subjects)}]`}
                      </span>
                      <AdaptiveMenuLabel fullText={t.title} shortText={t.shortTitle} />
                    </span>
                    <span className="shrink-0">[Решать]</span>
                  </button>
                ))}
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onForceGenerateLesson(entry.topic)}
                  className="text-left px-2 py-1 text-cyan-300 hover:bg-cyan-400 hover:text-black disabled:opacity-50 cursor-pointer"
                >
                  &gt; Сгенерировать новый вариант урока через ИИ
                </button>
              </div>
            </div>
          );
        }

        if (entry.kind === 'db_list') {
          return (
            <div key={entry.id} className="space-y-1.5">
              <div className="text-cyan-400 font-bold">
                ~/knowledge_base:
              </div>
              <div className="space-y-0.5 pl-2">
                {entry.lessons.map((l) => {
                  const prog = getLessonProgress(l);
                  return (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => onOpenLesson(l)}
                      className={`w-full text-left flex items-center justify-between gap-2 px-1.5 py-0.5 hover:bg-cyan-400 hover:text-black ${prog.rowTintClass} text-slate-200 cursor-pointer`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="shrink-0 text-cyan-300">|-- [{getSubjectTag(l.subject, subjects)}]</span>
                        <AdaptiveMenuLabel fullText={l.title} shortText={l.shortTitle} />
                      </span>
                      <span className={`shrink-0 tabular-nums text-[11px] ${prog.badgeColorClass}`}>
                        [{prog.label}]
                      </span>
                    </button>
                  );
                })}
                {entry.tasks.map((t) => {
                  const prog = getTaskProgress(t);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onOpenTask(t)}
                      className={`w-full text-left flex items-center justify-between gap-2 px-1.5 py-0.5 hover:bg-purple-400 hover:text-black ${prog.rowTintClass} text-slate-200 cursor-pointer`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0 flex-1">
                        <span className="shrink-0 text-purple-300">
                          +-- [{getSubjectTag(t.subject, subjects)}]
                        </span>
                        <AdaptiveMenuLabel fullText={t.title} shortText={t.shortTitle} />
                      </span>
                      <span className={`shrink-0 tabular-nums text-[11px] ${prog.badgeColorClass}`}>
                        [{prog.label}]
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        }

        if (entry.kind === 'tree') {
          const rows = buildLearningTreeRows(entry.kb, entry.subjectFilter, new Set<string>());
          return (
            <div key={entry.id} className="space-y-1">
              <div className="text-cyan-400 font-bold">
                ~/learning_tree ({getSubjectShortName(entry.subjectFilter, subjects)}):
              </div>
              <AsciiBoxTop tone="cyan" variant="single" />
              <div className="bg-black py-0.5">
                {rows.map((row) => {
                  const clickable = Boolean(row.lesson || row.task);
                  if (!clickable) {
                    return (
                      <div key={row.id} className="px-2 py-0.5 flex items-center justify-between gap-2">
                        <span className="flex items-center min-w-0 flex-1">
                          <span className="whitespace-pre shrink-0 text-slate-600">{row.treePrefix}</span>
                          <span className={`truncate ${row.accentClass}`}>{row.title}</span>
                        </span>
                      </div>
                    );
                  }
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => {
                        if (row.lesson) onOpenLesson(row.lesson);
                        else if (row.task) onOpenTask(row.task);
                      }}
                      className={`w-full text-left px-2 py-0.5 flex items-center justify-between gap-2 hover:bg-cyan-400 hover:text-black ${row.progress?.rowTintClass || ''} text-slate-200 cursor-pointer`}
                    >
                      <span className="flex items-center min-w-0 flex-1">
                        <span className="whitespace-pre shrink-0 text-slate-600">{row.treePrefix}</span>
                        <span className={`shrink-0 mr-1.5 ${row.accentClass}`}>
                          {row.kind === 'lesson' ? '[УРОК]' : '[ЗАДАЧА]'}
                        </span>
                        <AdaptiveMenuLabel fullText={row.title} shortText={row.shortTitle} />
                      </span>
                      {row.progress && (
                        <span className={`text-[11px] shrink-0 tabular-nums ${row.progress.badgeColorClass}`}>
                          [{row.progress.label}]
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <AsciiBoxBottom tone="cyan" variant="single" />
            </div>
          );
        }

        if (entry.kind === 'suggestions') {
          return (
            <div key={entry.id} className="space-y-1.5">
              <div className="text-amber-300 font-bold">
                * Рекомендации нейросети:
              </div>
              <div className="space-y-1.5 pl-2">
                {entry.items.map((item, idx) => (
                  <div key={item.id} className="space-y-0.5 pb-1">
                    <div className="text-slate-100">
                      <span className="text-purple-400 mr-2 tabular-nums">[{idx + 1}]</span>
                      <span className="text-cyan-300 mr-2">[{getSubjectName(item.subject, subjects)}]</span>
                      <span className="font-bold">{item.title}</span>
                    </div>
                    <div className="text-slate-400 pl-6">-- {item.description}</div>
                    <div className="flex items-center gap-3 pl-6">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRunCommand(`learn ${item.topic}`)}
                        className="text-emerald-400 hover:bg-emerald-400 hover:text-black px-1 cursor-pointer"
                      >
                        [Урок]
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          onRunCommand(
                            `task ${item.recommendedTaskType === 'predict_output' ? 'output ' : ''}${item.topic}`
                          )
                        }
                        className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
                      >
                        [Задача]
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        }

        return null;
      })}

      {isBusy && (
        <div className="text-cyan-300 py-1">
          <AsciiSpinner />
          <span>Обращение к нейросети и обновление базы данных...</span>
        </div>
      )}

      <div ref={bottomRef} />
    </div>
  );
}
