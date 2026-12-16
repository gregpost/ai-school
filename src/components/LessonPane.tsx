import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useConsoleNav } from '../hooks/useConsoleNav';
import { parseTheoryBody, type ParsedTheoryLink, type TheorySegment } from '../theoryLinks';
import { getTaskProgress, isLessonGenerated } from '../treeCatalog';
import type { Lesson, PracticeTask, SubjectDefinition, TaskDraft } from '../types';
import { AdaptiveMenuLabel } from './AdaptiveMenuLabel';
import { AsciiBoxBottom, AsciiBoxTop, AsciiDivider, AsciiSpinner } from './AsciiBox';
import { AsciiInput } from './AsciiField';
import { CodeBlock } from './CodeBlock';
import { CourseDraftBuilder, type AnyDraft } from './CourseDraftBuilder';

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

  const { focusById } = useConsoleNav();
  const linkRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const completedCount = lesson.completedCount || 0;
  const generated = isLessonGenerated(lesson);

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
  }, [lesson.id]);

  useEffect(() => {
    if (allLinks.length === 0) {
      setActiveLinkIndex(0);
    } else if (activeLinkIndex >= allLinks.length) {
      setActiveLinkIndex(allLinks.length - 1);
    }
  }, [activeLinkIndex, allLinks.length]);

  const submitQuestion = async () => {
    if (!onAskTheoryQuestion || isAskingQuestion || isBusy) return;
    const trimmed = questionText.trim();
    if (!trimmed) {
      setLocalQuestionError('Введите вопрос по теории.');
      return;
    }
    setLocalQuestionError(null);
    await onAskTheoryQuestion(trimmed);
  };

  const handleSubmitQuestion = async (e: FormEvent) => {
    e.preventDefault();
    await submitQuestion();
  };

  return (
    <div className="space-y-5 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBackToConsole}
            className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1.5 py-0.5 cursor-pointer whitespace-nowrap"
          >
            &lt;- К меню темы
          </button>
          {previousLesson && onBackToPreviousLesson && (
            <button
              type="button"
              onClick={onBackToPreviousLesson}
              className="text-amber-300 hover:bg-amber-300 hover:text-black px-1.5 py-0.5 cursor-pointer whitespace-nowrap"
            >
              [ &lt;- {previousLesson.shortTitle || previousLesson.title} ]
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {completedCount === 0 ? (
            <button
              type="button"
              disabled={isMaterializing}
              onClick={() => onChangeLessonProgress(lesson.id, 1)}
              className="px-2 py-0.5 font-bold cursor-pointer whitespace-nowrap bg-emerald-400 text-black hover:bg-emerald-300 disabled:opacity-40"
            >
              [ Отметить пройденным ]
            </button>
          ) : (
            <>
              <span className="px-1.5 py-0.5 text-emerald-300 font-bold whitespace-nowrap tabular-nums">
                [+] x{completedCount}
              </span>
              <button
                type="button"
                title="Уменьшить количество прохождений на 1"
                onClick={() => onChangeLessonProgress(lesson.id, -1)}
                className="px-1.5 py-0.5 text-amber-300 font-bold hover:bg-amber-300 hover:text-black cursor-pointer whitespace-nowrap tabular-nums"
              >
                [-1]
              </button>
              <button
                type="button"
                title="Добавить прохождение (+1)"
                onClick={() => onChangeLessonProgress(lesson.id, 1)}
                className="px-1.5 py-0.5 text-emerald-300 font-bold hover:bg-emerald-400 hover:text-black cursor-pointer whitespace-nowrap tabular-nums"
              >
                [+1]
              </button>
            </>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <h1 className="text-sm sm:text-base font-bold text-slate-100">
          {lesson.title}
        </h1>
        {lesson.summary && <p className="text-slate-300">{lesson.summary}</p>}
      </div>

      {isMaterializing ? (
        <div className="space-y-1 text-amber-300">
          <div>
            <AsciiSpinner />
            Первое открытие темы -- нейросеть готовит теорию и примеры...
          </div>
        </div>
      ) : !generated ? (
        <div className="space-y-2">
          <div className="text-rose-400">
            [!] {materializeError || 'Материал темы ещё не сгенерирован.'}
          </div>
          {onRetryMaterialize && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onRetryMaterialize}
              className="bg-cyan-400 text-black font-bold px-2.5 py-1 hover:bg-cyan-300 disabled:opacity-40 cursor-pointer"
            >
              [ Сгенерировать материал темы ]
            </button>
          )}
        </div>
      ) : (
        <>
          {parsedSections.length > 0 && (
            <section className="space-y-3">
              {isBusy && (
                <div className="text-amber-300">
                  <AsciiSpinner />
                  Открытие связанной темы...
                </div>
              )}

              <div className="space-y-3">
                {parsedSections.map((sec, idx) => (
                  <div key={idx} className="space-y-1">
                    <h2 className="text-amber-300 font-bold">&gt; {sec.heading}</h2>
                    <p className="text-slate-200 whitespace-pre-line pl-2">
                      {sec.segments.map((seg, segIdx) => {
                        if (seg.type === 'text') {
                          return <span key={segIdx}>{seg.text}</span>;
                        }
                        const isActive = seg.linkIndex === activeLinkIndex;
                        const prefix = seg.link.kind === 'topic' ? '->' : '+?';
                        const linkNavId = `theory-link-${lesson.id}-${seg.linkIndex}`;
                        return (
                          <button
                            key={segIdx}
                            ref={(el) => {
                              if (el) {
                                linkRefs.current.set(seg.linkIndex, el);
                                el.addEventListener('neuroshell:nav-focus', () => {
                                  setActiveLinkIndex(seg.linkIndex);
                                });
                              } else {
                                linkRefs.current.delete(seg.linkIndex);
                              }
                            }}
                            type="button"
                            data-nav-id={linkNavId}
                            disabled={isBusy || isAskingQuestion}
                            onMouseEnter={() => {
                              setActiveLinkIndex(seg.linkIndex);
                              focusById(linkNavId);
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
                            {`[${prefix} ${seg.link.label}]`}
                          </button>
                        );
                      })}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          )}

          {lesson.examples.length > 0 && (
            <section className="space-y-4">
              {lesson.examples.map((ex) => (
                <div key={ex.id} className="space-y-1.5">
                  <div className="text-slate-100 font-bold">
                    <span className="text-emerald-400 mr-1.5">*</span>
                    {ex.title}
                  </div>
                  <CodeBlock code={ex.code} filename={ex.filename} language={ex.language} />
                  {ex.explanation && (
                    <p className="text-slate-400 pl-2">{ex.explanation}</p>
                  )}
                </div>
              ))}
            </section>
          )}

          {lesson.cheatSheet.length > 0 && (
            <section className="space-y-1.5">
              <AsciiBoxTop title="Шпаргалка команд" tone="purple" variant="single" />
              <div className="space-y-1">
                {lesson.cheatSheet.map((item, idx) => (
                  <div key={idx} className="flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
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

      {onAskTheoryQuestion && !isMaterializing && (
        <section className="space-y-2 pt-1">
          <AsciiDivider tone="slate" />
          <form onSubmit={handleSubmitQuestion} className="space-y-2">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <AsciiInput
                value={questionText}
                disabled={isAskingQuestion || isBusy}
                onChange={setQuestionText}
                onSubmit={() => void submitQuestion()}
                placeholder="Вопрос по теории (создаст новую тему)..."
                tone="emerald"
                prefix="?>"
              />
              <button
                type="submit"
                disabled={isAskingQuestion || isBusy || !questionText.trim()}
                className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isAskingQuestion ? '[ Создаём тему... ]' : '[ Спросить ]'}
              </button>
            </div>
            {isAskingQuestion && (
              <div className="text-amber-300">
                <AsciiSpinner />
                Готовим ответ и сохраняем тему...
              </div>
            )}
            {(localQuestionError || askQuestionError) && (
              <div className="text-rose-400">
                [!] {localQuestionError || askQuestionError}
              </div>
            )}
          </form>
        </section>
      )}

      {(relatedTasks.length > 0 || (isAdmin && onProposeTasks && onApproveTasks)) && (
        <section className="space-y-2.5 pt-1">
          {relatedTasks.length > 0 && (
            <div className="space-y-1">
              <AsciiBoxTop title="Задачи" tone="purple" variant="single" />
              <div>
                {relatedTasks.map((t, idx) => {
                  const tp = getTaskProgress(t);
                  return (
                    <div
                      key={t.id}
                      onMouseEnter={isAdmin ? () => onHoverDeleteTask?.(t) : undefined}
                      onMouseLeave={isAdmin ? () => onHoverDeleteTask?.(null) : undefined}
                      className="flex items-stretch bg-black"
                    >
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
                      </button>
                      {isAdmin && onRequestDeleteTask && (
                        <button
                          type="button"
                          title="Удалить задачу"
                          onClick={() => onRequestDeleteTask(t)}
                          className="px-2 text-xs text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                        >
                          [x]
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <AsciiBoxBottom tone="purple" variant="single" />
            </div>
          )}

          {isAdmin && onProposeTasks && onApproveTasks && (
            !showAddTasks ? (
              <div>
                <button
                  type="button"
                  onClick={() => setShowAddTasks(true)}
                  className="bg-purple-400 text-black font-bold px-2.5 py-1 hover:bg-purple-300 cursor-pointer"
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
      )}
    </div>
  );
}
