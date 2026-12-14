import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { DEFAULT_SUBJECTS, getSubjectModeLabel, getSubjectName, getSubjectTag } from '../subjects';
import { parseTheoryBody, type ParsedTheoryLink, type TheorySegment } from '../theoryLinks';
import {
  getLessonProgress,
  getTaskProgress,
  getTopicProgress,
  isLessonGenerated,
  isTaskGenerated,
} from '../treeCatalog';
import type { Lesson, PracticeTask, SubjectDefinition, TaskDraft } from '../types';
import { AdaptiveMenuLabel } from './AdaptiveMenuLabel';
import { AsciiBoxBottom, AsciiBoxTop, AsciiSpinner } from './AsciiBox';
import { CodeBlock } from './CodeBlock';
import { CourseDraftBuilder, type AnyDraft } from './CourseDraftBuilder';
import type { VirtualKey } from './VirtualKeypad';

interface LessonPaneProps {
  lesson: Lesson;
  courseLessons?: Lesson[];
  subjects?: SubjectDefinition[];
  relatedTasks: PracticeTask[];
  previousLesson?: Lesson;
  isBusy: boolean;
  isMaterializing?: boolean;
  materializeError?: string | null;
  isAskingQuestion?: boolean;
  askQuestionError?: string | null;
  isAdmin?: boolean;
  onRetryMaterialize?: () => void;
  onBackToConsole: () => void;
  onBackToPreviousLesson?: () => void;
  onFollowTheoryLink?: (link: ParsedTheoryLink) => void;
  onAskTheoryQuestion?: (question: string) => Promise<void>;
  onOpenTask: (task: PracticeTask) => void;
  onChangeLessonProgress: (lessonId: string, delta: 1 | -1) => void;
  onHoverDeleteTask?: (task: PracticeTask | null) => void;
  onRequestDeleteTask?: (task: PracticeTask) => void;
  onProposeTasks?: (opts: {
    requestText?: string;
    isStandard?: boolean;
    refinePrompt?: string;
    previousItems?: TaskDraft[];
  }) => Promise<TaskDraft[]>;
  onApproveTasks?: (items: TaskDraft[]) => Promise<void>;
}

interface ParsedSection {
  heading: string;
  segments: Array<
    | { type: 'text'; text: string }
    | { type: 'link'; link: ParsedTheoryLink; linkIndex: number }
  >;
}

export function LessonPane({
  lesson,
  courseLessons = [],
  subjects = DEFAULT_SUBJECTS,
  relatedTasks,
  previousLesson,
  isBusy,
  isMaterializing = false,
  materializeError = null,
  isAskingQuestion = false,
  askQuestionError = null,
  isAdmin = false,
  onRetryMaterialize,
  onBackToConsole,
  onBackToPreviousLesson,
  onFollowTheoryLink,
  onAskTheoryQuestion,
  onOpenTask,
  onChangeLessonProgress,
  onHoverDeleteTask,
  onRequestDeleteTask,
  onProposeTasks,
  onApproveTasks,
}: LessonPaneProps) {
  const [showAddTasks, setShowAddTasks] = useState(false);
  const [activeLinkIndex, setActiveLinkIndex] = useState(0);
  const [questionText, setQuestionText] = useState('');
  const [localQuestionError, setLocalQuestionError] = useState<string | null>(null);

  const linkRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const didNavigateLinkRef = useRef(false);

  const progress = getLessonProgress(lesson);
  const topicProgress = getTopicProgress(lesson, relatedTasks);
  const generated = isLessonGenerated(lesson);
  const subjectDef = subjects.find((s) => s.id === lesson.subject);
  const subjectName = getSubjectName(lesson.subject, subjects);
  const subjectTag = getSubjectTag(lesson.subject, subjects);
  const subjectModeLabel = getSubjectModeLabel(subjectDef?.mode || lesson.mode);

  const { parsedSections, allLinks } = useMemo(() => {
    const collectedLinks: ParsedTheoryLink[] = [];
    const sections: ParsedSection[] = (lesson.theorySections || []).map((sec) => {
      const rawSegments: TheorySegment[] = parseTheoryBody(sec.body, lesson.id, courseLessons);
      const indexedSegments: ParsedSection['segments'] = rawSegments.map((seg) => {
        if (seg.type === 'text') return seg;
        const linkIndex = collectedLinks.length;
        collectedLinks.push(seg.link);
        return { type: 'link', link: seg.link, linkIndex };
      });
      return {
        heading: sec.heading,
        segments: indexedSegments,
      };
    });
    return { parsedSections: sections, allLinks: collectedLinks };
  }, [courseLessons, lesson.id, lesson.theorySections]);

  useEffect(() => {
    setActiveLinkIndex(0);
    setQuestionText('');
    setLocalQuestionError(null);
    didNavigateLinkRef.current = false;
  }, [lesson.id]);

  useEffect(() => {
    if (allLinks.length === 0) {
      setActiveLinkIndex(0);
    } else if (activeLinkIndex >= allLinks.length) {
      setActiveLinkIndex(allLinks.length - 1);
    }
  }, [activeLinkIndex, allLinks.length]);

  useEffect(() => {
    if (!didNavigateLinkRef.current) return;
    const btn = linkRefs.current.get(activeLinkIndex);
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeLinkIndex]);

  useEffect(() => {
    if (isMaterializing || showAddTasks || isAskingQuestion || allLinks.length === 0) {
      return;
    }

    const onVirtualKey = (ev: Event) => {
      const customEv = ev as CustomEvent<{ key: VirtualKey }>;
      const key = customEv.detail?.key;
      if (!key) return;

      if (key === 'ArrowDown' || key === 'ArrowRight') {
        ev.preventDefault();
        didNavigateLinkRef.current = true;
        setActiveLinkIndex((prev) => (prev + 1) % allLinks.length);
        return;
      }

      if (key === 'ArrowUp' || key === 'ArrowLeft') {
        ev.preventDefault();
        didNavigateLinkRef.current = true;
        setActiveLinkIndex((prev) => (prev - 1 + allLinks.length) % allLinks.length);
        return;
      }

      if (key === 'Enter' && !isBusy && onFollowTheoryLink) {
        const targetLink = allLinks[activeLinkIndex];
        if (targetLink) {
          ev.preventDefault();
          onFollowTheoryLink(targetLink);
        }
      }
    };

    window.addEventListener('neuroshell:virtual-key', onVirtualKey);
    return () => window.removeEventListener('neuroshell:virtual-key', onVirtualKey);
  }, [
    activeLinkIndex,
    allLinks,
    isAskingQuestion,
    isBusy,
    isMaterializing,
    onFollowTheoryLink,
    showAddTasks,
  ]);

  const handleSubmitQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!onAskTheoryQuestion || isAskingQuestion || isBusy) return;
    const trimmed = questionText.trim();
    if (!trimmed) {
      setLocalQuestionError('Введите вопрос по теории.');
      return;
    }
    setLocalQuestionError(null);
    await onAskTheoryQuestion(trimmed);
  };

  const activeLink = allLinks[activeLinkIndex];

  return (
    <div className="space-y-4 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBackToConsole}
            className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer whitespace-nowrap"
          >
            &lt;- К меню темы
          </button>
          {previousLesson && onBackToPreviousLesson && (
            <button
              type="button"
              onClick={onBackToPreviousLesson}
              className="text-amber-300 hover:bg-amber-300 hover:text-black px-1 cursor-pointer whitespace-nowrap"
            >
              [ &lt;- К теме: {previousLesson.shortTitle || previousLesson.title} ]
            </button>
          )}
        </div>
        <div className="text-slate-400 flex flex-wrap items-center gap-2">
          <span className="text-cyan-300 font-bold">
            [{subjectTag} | {subjectModeLabel}]
          </span>
          <span className={topicProgress.badgeColorClass}>[{topicProgress.label}]</span>
          <span className="tabular-nums">
            {new Date(lesson.createdAt).toLocaleDateString('ru-RU')}
          </span>
        </div>
      </div>

      {/* Console Box Header */}
      <div>
        <AsciiBoxTop title={`ТЕМА | ${subjectName.toUpperCase()}`} tone="cyan" variant="double" />
        <div className="bg-black px-2 py-2 space-y-1.5">
          <h1 className="text-sm sm:text-base font-bold text-slate-100">
            <span className="text-cyan-400 select-none mr-1.5">|</span>
            {lesson.title}
          </h1>
          {lesson.summary && (
            <p className="text-slate-300">
              <span className="text-cyan-400 select-none mr-1.5">|</span>
              {lesson.summary}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-0.5">
            <div>
              <span className="text-cyan-400 select-none mr-1.5">|</span>
              Курс: <span className="text-cyan-300">{subjectName}</span>
              <span className="mx-2">|</span>
              Стиль: <span className="text-amber-300">{subjectModeLabel}</span>
              <span className="mx-2">|</span>
              Прогресс темы: <span className={topicProgress.badgeColorClass}>{topicProgress.percent}%</span>
            </div>
            <div className="flex items-center gap-1.5">
              {progress.count === 0 ? (
                <button
                  type="button"
                  disabled={isMaterializing}
                  onClick={() => onChangeLessonProgress(lesson.id, 1)}
                  className="px-2 py-0.5 font-bold cursor-pointer whitespace-nowrap bg-emerald-400 text-black hover:bg-emerald-300 disabled:opacity-40"
                >
                  [ Отметить урок пройденным ]
                </button>
              ) : (
                <>
                  <span className="px-1.5 py-0.5 text-emerald-300 font-bold whitespace-nowrap tabular-nums">
                    [+] Пройден x{progress.count}
                  </span>
                  <button
                    type="button"
                    title="Уменьшить количество прохождений на 1"
                    onClick={() => onChangeLessonProgress(lesson.id, -1)}
                    className="px-1.5 py-0.5 text-amber-300 font-bold hover:bg-amber-300 hover:text-black cursor-pointer whitespace-nowrap tabular-nums"
                  >
                    [ -1 ]
                  </button>
                  <button
                    type="button"
                    title="Добавить прохождение (+1)"
                    onClick={() => onChangeLessonProgress(lesson.id, 1)}
                    className="px-1.5 py-0.5 text-emerald-300 font-bold hover:bg-emerald-400 hover:text-black cursor-pointer whitespace-nowrap tabular-nums"
                  >
                    [ +1 ]
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      {/* Lazy Generation State on First Open */}
      {isMaterializing ? (
        <div>
          <AsciiBoxTop title="ГЕНЕРАЦИЯ МАТЕРИАЛА" tone="amber" variant="single" />
          <div className="bg-black px-2 py-2 text-amber-300 space-y-1">
            <div>
              <span className="select-none mr-1.5">|</span>
              <AsciiSpinner />
              Первое открытие темы -- нейросеть готовит теорию и примеры...
            </div>
            <div className="text-slate-400 text-xs">
              | После сохранения тема будет открываться мгновенно без повторного запроса.
            </div>
          </div>
          <AsciiBoxBottom tone="amber" variant="single" />
        </div>
      ) : !generated ? (
        <div>
          <AsciiBoxTop title="МАТЕРИАЛ НЕ СГЕНЕРИРОВАН" tone="rose" variant="single" />
          <div className="bg-black px-2 py-2 space-y-2">
            <div className="text-rose-400">
              | [!] {materializeError || 'Материал темы ещё не сгенерирован.'}
            </div>
            {onRetryMaterialize && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRetryMaterialize}
                className="bg-cyan-400 text-black font-bold px-2 py-0.5 hover:bg-cyan-300 disabled:opacity-40 cursor-pointer"
              >
                [ Сгенерировать материал темы ]
              </button>
            )}
          </div>
          <AsciiBoxBottom tone="rose" variant="single" />
        </div>
      ) : (
        <>
          {/* Theory with Navigable ASCII Cross-Links */}
          {parsedSections.length > 0 && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-emerald-400 font-bold">
                  +-- Теория и ключевые концепции
                </div>
                {allLinks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="text-amber-300 tabular-nums">
                      [Ссылки: {activeLinkIndex + 1}/{allLinks.length} | Стрелки + Enter]
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        didNavigateLinkRef.current = true;
                        setActiveLinkIndex((prev) => (prev - 1 + allLinks.length) % allLinks.length);
                      }}
                      className="px-1 text-cyan-300 hover:bg-cyan-400 hover:text-black cursor-pointer"
                    >
                      [&lt; Пред.]
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        didNavigateLinkRef.current = true;
                        setActiveLinkIndex((prev) => (prev + 1) % allLinks.length);
                      }}
                      className="px-1 text-cyan-300 hover:bg-cyan-400 hover:text-black cursor-pointer"
                    >
                      [След. &gt;]
                    </button>
                    {activeLink && onFollowTheoryLink && (
                      <button
                        type="button"
                        disabled={isBusy || isAskingQuestion}
                        onClick={() => onFollowTheoryLink(activeLink)}
                        className="px-1.5 bg-amber-300 text-black font-bold hover:bg-amber-200 disabled:opacity-40 cursor-pointer"
                      >
                        {isBusy ? '[ Открытие темы... ]' : '[ Перейти -> ]'}
                      </button>
                    )}
                    {isBusy && (
                      <span className="text-amber-300">
                        <AsciiSpinner />
                        Загрузка связанной темы...
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-3 pl-2 sm:pl-3">
                {parsedSections.map((sec, idx) => (
                  <div key={idx} className="space-y-1">
                    <h2 className="text-amber-300 font-bold">&gt; {sec.heading}</h2>
                    <p className="text-slate-200 whitespace-pre-line pl-3">
                      <span className="select-none mr-1">|</span>
                      {sec.segments.map((seg, segIdx) => {
                        if (seg.type === 'text') {
                          return <span key={segIdx}>{seg.text}</span>;
                        }
                        const isActive = seg.linkIndex === activeLinkIndex;
                        const prefix = seg.link.kind === 'topic' ? '->' : '+?';
                        return (
                          <button
                            key={segIdx}
                            ref={(el) => {
                              if (el) linkRefs.current.set(seg.linkIndex, el);
                              else linkRefs.current.delete(seg.linkIndex);
                            }}
                            type="button"
                            disabled={isBusy || isAskingQuestion}
                            title={
                              seg.link.kind === 'topic'
                                ? 'Перейти к теме курса (Enter)'
                                : 'Создать и открыть тему по понятию (Enter)'
                            }
                            onMouseEnter={() => {
                              didNavigateLinkRef.current = false;
                              setActiveLinkIndex(seg.linkIndex);
                            }}
                            onClick={() => {
                              setActiveLinkIndex(seg.linkIndex);
                              onFollowTheoryLink?.(seg.link);
                            }}
                            className={`inline font-mono px-1 mx-0.5 cursor-pointer disabled:opacity-50 ${
                              isActive
                                ? 'bg-amber-300 text-black font-bold'
                                : seg.link.kind === 'topic'
                                  ? 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
                                  : 'text-purple-300 hover:bg-purple-400 hover:text-black'
                            }`}
                          >
                            {isActive
                              ? `>> [${prefix} ${seg.link.label}] <<`
                              : `[${prefix} ${seg.link.label}]`}
                          </button>
                        );
                      })}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Code Examples */}
          {lesson.examples.length > 0 && (
            <section className="space-y-3">
              <div className="text-cyan-400 font-bold">
                +-- Примеры кода и скрипты
              </div>
              <div className="space-y-4">
                {lesson.examples.map((ex) => (
                  <div key={ex.id} className="space-y-1.5">
                    <div className="text-slate-100 font-bold">
                      <span className="text-emerald-400 mr-1.5">*</span>
                      {ex.title}
                    </div>
                    <CodeBlock code={ex.code} filename={ex.filename} language={ex.language} />
                    {ex.explanation && (
                      <p className="text-slate-400 pl-2">
                        <span className="text-cyan-400">+-- Пояснение: </span>
                        {ex.explanation}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Cheat Sheet */}
          {lesson.cheatSheet.length > 0 && (
            <section className="space-y-1">
              <AsciiBoxTop title="Шпаргалка команд" tone="purple" variant="single" />
              <div className="bg-black px-2 py-1.5 space-y-1">
                {lesson.cheatSheet.map((item, idx) => (
                  <div key={idx} className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
                    <span className="text-purple-400 select-none hidden sm:inline">|</span>
                    <code className="text-emerald-400 font-bold shrink-0">{item.cmd}</code>
                    <span className="text-slate-400">-- {item.desc}</span>
                  </div>
                ))}
              </div>
              <AsciiBoxBottom tone="purple" variant="single" />
            </section>
          )}
        </>
      )}

      {/* Ask AI Theory Question -> Creates New Topic in Course */}
      {onAskTheoryQuestion && !isMaterializing && (
        <section>
          <AsciiBoxTop title="ВОПРОС ПО ТЕОРИИ (НЕЙРОСЕТЬ -> НОВАЯ ТЕМА)" tone="emerald" variant="single" />
          <form onSubmit={handleSubmitQuestion} className="bg-black px-2 py-2 space-y-2">
            <div className="text-slate-300">
              | Задайте вопрос по теории — нейросеть создаст новую тему в этом курсе и добавит перекрёстные ссылки.
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex-1 flex items-center gap-1.5 min-w-0">
                <span className="text-emerald-400 select-none shrink-0">| ?&gt;</span>
                <input
                  type="text"
                  value={questionText}
                  disabled={isAskingQuestion || isBusy}
                  onChange={(e) => setQuestionText(e.target.value)}
                  placeholder="Например: Как работает GIL или зачем нужен async/await?"
                  className="flex-1 min-w-0 bg-black text-slate-100 placeholder:text-slate-600 focus:outline-none border-b border-slate-700 focus:border-emerald-400 py-0.5 caret-emerald-400"
                />
              </div>
              <button
                type="submit"
                disabled={isAskingQuestion || isBusy || !questionText.trim()}
                className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isAskingQuestion ? '[ Создаём тему... ]' : '[ Спросить и создать тему ]'}
              </button>
            </div>
            {isAskingQuestion && (
              <div className="text-amber-300">
                | <AsciiSpinner />
                Нейросеть готовит подробный ответ и сохраняет новую тему в курс...
              </div>
            )}
            {(localQuestionError || askQuestionError) && (
              <div className="text-rose-400">
                | [!] {localQuestionError || askQuestionError}
              </div>
            )}
          </form>
          <AsciiBoxBottom tone="emerald" variant="single" />
        </section>
      )}

      {/* Level 4: Practice Tasks for Topic */}
      <section className="space-y-2.5 pt-1">
        <div>
          <AsciiBoxTop title="Задачи по теме" tone="purple" variant="single" />
          <div className="bg-black">
            {relatedTasks.length === 0 ? (
              <div className="px-2 py-1.5 text-slate-500">
                | По этой теме пока нет практических задач.
              </div>
            ) : (
              relatedTasks.map((t, idx) => {
                const tp = getTaskProgress(t);
                const taskReady = isTaskGenerated(t);
                return (
                  <div
                    key={t.id}
                    onMouseEnter={isAdmin ? () => onHoverDeleteTask?.(t) : undefined}
                    onMouseLeave={isAdmin ? () => onHoverDeleteTask?.(null) : undefined}
                    className="flex items-stretch bg-black"
                  >
                    <span className="text-purple-400 select-none shrink-0 flex items-center">|</span>
                    <button
                      type="button"
                      onClick={() => {
                        onHoverDeleteTask?.(null);
                        onOpenTask(t);
                      }}
                      className={`flex-1 min-w-0 text-left flex items-center justify-between gap-2 px-2 py-1 hover:bg-purple-400 hover:text-black ${tp.rowTintClass} text-slate-200 cursor-pointer`}
                    >
                      <span className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="tabular-nums opacity-75 shrink-0">{idx + 1}.</span>
                        <span className={`shrink-0 tabular-nums ${tp.badgeColorClass}`}>
                          [{tp.shortLabel}]
                        </span>
                        <AdaptiveMenuLabel fullText={t.title} shortText={t.shortTitle} />
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0 whitespace-nowrap text-[11px]">
                        {!taskReady && <span className="text-slate-500">[план]</span>}
                        <span>[{t.taskType === 'fill_code' ? 'Дописать код' : 'Угадать вывод'}]</span>
                      </span>
                    </button>
                    {isAdmin && onRequestDeleteTask && (
                      <button
                        type="button"
                        title="Удалить задачу (потребуется пароль)"
                        onClick={() => onRequestDeleteTask(t)}
                        className="px-2 text-xs text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                      >
                        [x]
                      </button>
                    )}
                    <span className="text-purple-400 select-none shrink-0 flex items-center">|</span>
                  </div>
                );
              })
            )}
          </div>
          <AsciiBoxBottom tone="purple" variant="single" />
        </div>

        {isAdmin && onProposeTasks && onApproveTasks && (
          !showAddTasks ? (
            <div>
              <button
                type="button"
                onClick={() => setShowAddTasks(true)}
                className="bg-purple-400 text-black font-bold px-2 py-1 hover:bg-purple-300 cursor-pointer"
              >
                [ + Добавить задачи ]
              </button>
            </div>
          ) : (
            <CourseDraftBuilder
              kind="task"
              contextTitle={lesson.title}
              onPropose={(opts) =>
                onProposeTasks({
                  ...opts,
                  previousItems: opts.previousItems as TaskDraft[] | undefined,
                })
              }
              onApprove={async (items: AnyDraft[]) => {
                await onApproveTasks(items as TaskDraft[]);
                setShowAddTasks(false);
              }}
              onCancel={() => setShowAddTasks(false)}
            />
          )
        )}
      </section>
    </div>
  );
}
