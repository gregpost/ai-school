import { useEffect, useRef, useState } from 'react';
import { useIsNavFocused } from '../hooks/useConsoleNav';
import { getSubjectName } from '../subjects';
import {
  getLessonProgress,
  getSortedTopicsWithProgress,
  getSubjectProgressPercent,
  getTaskProgress,
  getTasksForLesson,
} from '../treeCatalog';
import type {
  AccountProfile,
  KnowledgeBase,
  LearnerMode,
  Lesson,
  PracticeTask,
  SubjectDefinition,
  SubjectDraft,
  SubjectId,
  TaskDraft,
  TopicDraft,
} from '../types';
import { AdaptiveMenuLabel, useIsNarrowByChars } from './AdaptiveMenuLabel';
import { AsciiBoxBottom, AsciiBoxTop, AsciiSpinner } from './AsciiBox';
import { CourseDraftBuilder, type AnyDraft, type DraftKind } from './CourseDraftBuilder';

export type TuiSubScreen = 'subjects_menu' | 'topics_menu' | 'topic_menu';
export type TuiFocusZone = 'list' | 'builder' | 'footer';

export type HoverDeleteTarget =
  | { kind: 'subject'; subject: SubjectDefinition }
  | { kind: 'lesson'; lesson: Lesson }
  | { kind: 'task'; task: PracticeTask };

interface TuiInteractiveMenuProps {
  kb: KnowledgeBase;
  selectedSubjectId: SubjectId;
  activeLessonId?: string;
  currentAccount: AccountProfile | null;
  isBusy: boolean;
  subScreen: TuiSubScreen;
  redrawTick: number;
  activeDraftKind?: DraftKind | null;
  onChangeActiveDraftKind?: (kind: DraftKind | null) => void;
  onChangeSubScreen: (sub: TuiSubScreen) => void;
  onSelectSubject: (subjectId: SubjectId) => void;
  onSelectTopic: (lesson: Lesson) => void;
  onOpenTheory: (lesson: Lesson) => void;
  onOpenTask: (task: PracticeTask) => void;
  onOpenAccounts?: () => void;
  onHoverDeleteTarget?: (target: HoverDeleteTarget | null) => void;
  onRequestDeleteSubject: (subject: SubjectDefinition) => void;
  onRequestDeleteLesson: (lesson: Lesson) => void;
  onRequestDeleteTask: (task: PracticeTask) => void;
  onProposeSubjects: (opts: {
    requestText?: string;
    isStandard?: boolean;
    refinePrompt?: string;
    previousItems?: SubjectDraft[];
    courseMode?: LearnerMode;
  }) => Promise<SubjectDraft[]>;
  onApproveSubjects: (items: SubjectDraft[]) => Promise<void>;
  onProposeTopics: (opts: {
    subjectId: SubjectId;
    requestText?: string;
    isStandard?: boolean;
    refinePrompt?: string;
    previousItems?: TopicDraft[];
  }) => Promise<TopicDraft[]>;
  onApproveTopics: (subjectId: SubjectId, items: TopicDraft[]) => Promise<void>;
  onProposeTasks: (
    lessonId: string,
    opts: {
      requestText?: string;
      isStandard?: boolean;
      refinePrompt?: string;
      previousItems?: TaskDraft[];
    }
  ) => Promise<TaskDraft[]>;
  onApproveTasks: (lessonId: string, items: TaskDraft[]) => Promise<void>;
}

function ConsoleMenuRow({
  navId,
  index,
  autoFocusNav = false,
  compact = false,
  label,
  shortLabel,
  prefix,
  extraTag,
  meta,
  metaClassName,
  rowTintClass,
  disabled,
  onClick,
  onMouseEnter,
  onMouseLeave,
  onRemove,
  removeDisabled,
  removeTitle,
}: {
  navId: string;
  index: number;
  autoFocusNav?: boolean;
  compact?: boolean;
  label: string;
  shortLabel?: string;
  prefix?: string;
  extraTag?: string;
  meta?: string;
  metaClassName?: string;
  rowTintClass?: string;
  disabled?: boolean;
  onClick: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onRemove?: () => void;
  removeDisabled?: boolean;
  removeTitle?: string;
}) {
  const active = useIsNavFocused(navId);
  const rowBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (active) {
      rowBtnRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [active]);

  return (
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="flex items-stretch bg-black"
    >
      <button
        ref={rowBtnRef}
        type="button"
        data-nav-id={navId}
        data-nav-autofocus={autoFocusNav ? 'true' : undefined}
        data-tui-row-index={index}
        disabled={disabled}
        onClick={onClick}
        className={`flex-1 min-w-0 text-left font-mono text-xs sm:text-[13px] ${
          compact ? 'px-1.5' : 'px-2'
        } py-1 flex items-center justify-between gap-2 cursor-pointer focus-visible:outline-none ${
          active
            ? 'bg-cyan-400 text-black font-bold'
            : `${rowTintClass || 'bg-black'} text-slate-200 hover:bg-[#0c141d] hover:text-cyan-300`
        }`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1">
          {!compact && (
            <span className="hidden sm:inline-block shrink-0 select-text w-[2ch]">
              {active ? '>>' : '  '}
            </span>
          )}
          <span className="tabular-nums shrink-0 opacity-85">{index + 1}.</span>
          {prefix && <span className="shrink-0">{prefix}</span>}
          <AdaptiveMenuLabel fullText={label} shortText={shortLabel} />
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {extraTag && (
            <span
              className={`text-[11px] whitespace-nowrap ${
                active ? 'opacity-90' : 'text-slate-500'
              }`}
            >
              [{extraTag}]
            </span>
          )}
          {meta && (
            <span
              className={`text-[11px] whitespace-nowrap tabular-nums ${
                active ? 'font-bold' : metaClassName || 'text-slate-400'
              }`}
            >
              [{meta}]
            </span>
          )}
          {!compact && (
            <span className="hidden sm:inline-block select-text w-[2ch] text-right">
              {active ? '<<' : '  '}
            </span>
          )}
        </span>
      </button>
      {onRemove && (
        <button
          type="button"
          disabled={removeDisabled}
          title={removeTitle || 'Удалить (Delete)'}
          onClick={onRemove}
          className="px-1.5 text-xs font-mono shrink-0 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer bg-black text-slate-500 hover:text-rose-400"
        >
          [x]
        </button>
      )}
    </div>
  );
}

export function TuiInteractiveMenu({
  kb,
  selectedSubjectId,
  activeLessonId,
  currentAccount,
  isBusy,
  subScreen,
  redrawTick,
  activeDraftKind,
  onChangeActiveDraftKind,
  onChangeSubScreen,
  onSelectSubject,
  onSelectTopic,
  onOpenTheory,
  onOpenTask,
  onOpenAccounts,
  onHoverDeleteTarget,
  onRequestDeleteSubject,
  onRequestDeleteLesson,
  onRequestDeleteTask,
  onProposeSubjects,
  onApproveSubjects,
  onProposeTopics,
  onApproveTopics,
  onProposeTasks,
  onApproveTasks,
}: TuiInteractiveMenuProps) {
  const [internalDraftKind, setInternalDraftKind] = useState<DraftKind | null>(null);
  const currentDraftKind = activeDraftKind !== undefined ? activeDraftKind : internalDraftKind;
  const setCurrentDraftKind = (kind: DraftKind | null) => {
    if (onChangeActiveDraftKind) onChangeActiveDraftKind(kind);
    else setInternalDraftKind(kind);
  };
  const showAddSubjects = currentDraftKind === 'subject';
  const showAddTopics = currentDraftKind === 'topic';
  const showAddTasks = currentDraftKind === 'task';

  const menuContainerRef = useRef<HTMLDivElement>(null);
  const compactMeasureRef = useRef<HTMLSpanElement>(null);
  const isCompactWidth = useIsNarrowByChars(menuContainerRef, compactMeasureRef);

  const addSubjectFocused = useIsNavFocused('tui-add-subject');
  const addTopicFocused = useIsNavFocused('tui-add-topic');
  const addTaskFocused = useIsNavFocused('tui-add-task');

  const isAdmin = currentAccount?.role === 'admin';
  const subjects = kb.subjects || [];
  const activeSubjectDef =
    subjects.find((s) => s.id === selectedSubjectId) || subjects[0];
  const activeSubjectId = activeSubjectDef?.id || selectedSubjectId;
  const activeSubjectName = getSubjectName(activeSubjectId, subjects);

  const sortedTopics = activeSubjectDef
    ? getSortedTopicsWithProgress(kb.lessons, kb.tasks, activeSubjectId)
    : [];

  const activeTopicLesson =
    kb.lessons.find((l) => l.id === activeLessonId) || sortedTopics[0]?.lesson;
  const activeTopicTasks = activeTopicLesson
    ? getTasksForLesson(activeTopicLesson, kb.tasks)
    : [];

  return (
    <div
      ref={menuContainerRef}
      data-redraw={redrawTick}
      className="relative space-y-3 font-mono text-xs sm:text-[13px]"
    >
      <span
        ref={compactMeasureRef}
        aria-hidden="true"
        className="invisible absolute left-0 top-0 whitespace-nowrap pointer-events-none select-none"
      >
        {'M'.repeat(58)}
      </span>

      {isBusy && (
        <div className="text-amber-300 px-1">
          <AsciiSpinner />
          Подготовка материала...
        </div>
      )}

      {subScreen === 'subjects_menu' && (
        <div className="space-y-3">
          {subjects.length === 0 ? (
            <div>
              <AsciiBoxTop title="Выбор курса обучения" tone="slate" variant="single" />
              <div className="py-2 text-slate-400">
                {isAdmin
                  ? 'Вам пока не назначен ни один курс. Нажмите [+ Добавить предметы] или откройте [Доработка курсов] внизу.'
                  : 'Администратор ещё не назначил вам курсы. Обратитесь к администратору.'}
              </div>
              <AsciiBoxBottom tone="slate" variant="single" />
            </div>
          ) : (
            <div>
              <AsciiBoxTop title="Выбор предмета обучения" tone="cyan" variant="single" />
              {subjects.map((subj, idx) => {
                const subjPercent = getSubjectProgressPercent(kb.lessons, kb.tasks, subj.id);
                const metaColor =
                  subjPercent === 100
                    ? 'text-emerald-400'
                    : subjPercent > 0
                      ? 'text-amber-300'
                      : 'text-slate-400';

                return (
                  <ConsoleMenuRow
                    key={subj.id}
                    navId={`tui-subject-${subj.id}`}
                    index={idx}
                    autoFocusNav={idx === 0}
                    compact={isCompactWidth}
                    prefix={`[${subj.tag}]`}
                    label={subj.name}
                    shortLabel={subj.name}
                    meta={`${subjPercent}%`}
                    metaClassName={metaColor}
                    onClick={() => {
                      onHoverDeleteTarget?.(null);
                      setCurrentDraftKind(null);
                      onSelectSubject(subj.id);
                    }}
                    onMouseEnter={
                      isAdmin
                        ? () => onHoverDeleteTarget?.({ kind: 'subject', subject: subj })
                        : undefined
                    }
                    onMouseLeave={isAdmin ? () => onHoverDeleteTarget?.(null) : undefined}
                    onRemove={isAdmin ? () => onRequestDeleteSubject(subj) : undefined}
                    removeTitle="Удалить курс для всех пользователей (Delete)"
                  />
                );
              })}
              <AsciiBoxBottom tone="cyan" variant="single" />
            </div>
          )}

          {isAdmin && (
            !showAddSubjects ? (
              <div>
                <button
                  type="button"
                  data-nav-id="tui-add-subject"
                  data-nav-autofocus={subjects.length === 0 ? 'true' : undefined}
                  onClick={() => setCurrentDraftKind('subject')}
                  className={`font-bold px-2 py-1 cursor-pointer ${
                    addSubjectFocused
                      ? 'bg-cyan-400 text-black'
                      : 'bg-purple-400 text-black hover:bg-purple-300'
                  }`}
                >
                  {addSubjectFocused ? '>> ' : ''}
                  [ + Добавить предметы ]
                  {addSubjectFocused ? ' <<' : ''}
                </button>
              </div>
            ) : (
              <CourseDraftBuilder
                kind="subject"
                contextTitle="Общий каталог курсов"
                onPropose={(opts) =>
                  onProposeSubjects({
                    ...opts,
                    previousItems: opts.previousItems as SubjectDraft[] | undefined,
                  })
                }
                onApprove={async (items: AnyDraft[]) => {
                  await onApproveSubjects(items as SubjectDraft[]);
                  setCurrentDraftKind(null);
                }}
                onCancel={() => setCurrentDraftKind(null)}
              />
            )
          )}
        </div>
      )}

      {subScreen === 'topics_menu' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                onHoverDeleteTarget?.(null);
                setCurrentDraftKind(null);
                onChangeSubScreen('subjects_menu');
              }}
              className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
            >
              &lt;- К выбору предмета
            </button>
            <span className="text-cyan-300 font-bold">
              {activeSubjectName}
            </span>
          </div>

          {!activeSubjectDef ? (
            <div>
              <AsciiBoxTop title="Курс не выбран" tone="slate" variant="single" />
              <div className="py-2 text-slate-400">
                Для вашего профиля ещё не назначены курсы. Обратитесь к администратору.
              </div>
              <AsciiBoxBottom tone="slate" variant="single" />
            </div>
          ) : sortedTopics.length === 0 ? (
            <div>
              <AsciiBoxTop title={`Темы | ${activeSubjectName}`} tone="slate" variant="single" />
              <div className="py-2 text-slate-400">
                {isAdmin
                  ? `В курсе "${activeSubjectName}" пока нет тем. Нажмите [+ Добавить новые темы], чтобы подобрать список тем.`
                  : `В курсе "${activeSubjectName}" пока нет тем. Обратитесь к администратору для добавления тем.`}
              </div>
              <AsciiBoxBottom tone="slate" variant="single" />
            </div>
          ) : (
            <div>
              <AsciiBoxTop title={`Темы | ${activeSubjectName}`} tone="cyan" variant="single" />
              {sortedTopics.map(({ lesson, progress }, idx) => (
                <ConsoleMenuRow
                  key={lesson.id}
                  navId={`tui-topic-${lesson.id}`}
                  index={idx}
                  autoFocusNav={idx === 0}
                  compact={isCompactWidth}
                  label={lesson.title}
                  shortLabel={lesson.shortTitle}
                  meta={progress.label}
                  metaClassName={progress.badgeColorClass}
                  rowTintClass={progress.rowTintClass}
                  onClick={() => {
                    onHoverDeleteTarget?.(null);
                    setCurrentDraftKind(null);
                    onSelectTopic(lesson);
                  }}
                  onMouseEnter={
                    isAdmin
                      ? () => onHoverDeleteTarget?.({ kind: 'lesson', lesson })
                      : undefined
                  }
                  onMouseLeave={isAdmin ? () => onHoverDeleteTarget?.(null) : undefined}
                  onRemove={isAdmin ? () => onRequestDeleteLesson(lesson) : undefined}
                  removeTitle="Удалить тему для всех пользователей (Delete)"
                />
              ))}
              <AsciiBoxBottom tone="cyan" variant="single" />
            </div>
          )}

          {isAdmin && activeSubjectDef && (
            !showAddTopics ? (
              <div>
                <button
                  type="button"
                  data-nav-id="tui-add-topic"
                  data-nav-autofocus={sortedTopics.length === 0 ? 'true' : undefined}
                  onClick={() => setCurrentDraftKind('topic')}
                  className={`font-bold px-2 py-1 cursor-pointer ${
                    addTopicFocused
                      ? 'bg-cyan-400 text-black'
                      : 'bg-purple-400 text-black hover:bg-purple-300'
                  }`}
                >
                  {addTopicFocused ? '>> ' : ''}
                  [ + Добавить новые темы ]
                  {addTopicFocused ? ' <<' : ''}
                </button>
              </div>
            ) : (
              <CourseDraftBuilder
                kind="topic"
                contextTitle={activeSubjectName}
                onPropose={(opts) =>
                  onProposeTopics({
                    subjectId: activeSubjectId,
                    ...opts,
                    previousItems: opts.previousItems as TopicDraft[] | undefined,
                  })
                }
                onApprove={async (items: AnyDraft[]) => {
                  await onApproveTopics(activeSubjectId, items as TopicDraft[]);
                  setCurrentDraftKind(null);
                }}
                onCancel={() => setCurrentDraftKind(null)}
              />
            )
          )}
        </div>
      )}

      {subScreen === 'topic_menu' && activeTopicLesson && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                onHoverDeleteTarget?.(null);
                setCurrentDraftKind(null);
                onChangeSubScreen('topics_menu');
              }}
              className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
            >
              &lt;- К выбору темы
            </button>
            <span className="text-cyan-300 font-bold truncate">
              {activeTopicLesson.title}
            </span>
          </div>

          <div>
            <AsciiBoxTop title={`Тема | ${activeTopicLesson.shortTitle}`} tone="cyan" variant="single" />
            {(() => {
              const lessonProg = getLessonProgress(activeTopicLesson);
              return (
                <ConsoleMenuRow
                  navId={`tui-theory-${activeTopicLesson.id}`}
                  index={0}
                  autoFocusNav={true}
                  compact={isCompactWidth}
                  prefix="[ТЕОРИЯ]"
                  label="Теория"
                  shortLabel="Теория"
                  meta={lessonProg.shortLabel}
                  metaClassName={lessonProg.badgeColorClass}
                  rowTintClass={lessonProg.rowTintClass}
                  onClick={() => {
                    onHoverDeleteTarget?.(null);
                    onOpenTheory(activeTopicLesson);
                  }}
                />
              );
            })()}

            {activeTopicTasks.map((task, tIdx) => {
              const tp = getTaskProgress(task);
              return (
                <ConsoleMenuRow
                  key={task.id}
                  navId={`tui-task-${task.id}`}
                  index={tIdx + 1}
                  compact={isCompactWidth}
                  prefix="[ЗАДАЧА]"
                  label={task.title}
                  shortLabel={task.shortTitle}
                  meta={tp.shortLabel}
                  metaClassName={tp.badgeColorClass}
                  rowTintClass={tp.rowTintClass}
                  onClick={() => {
                    onHoverDeleteTarget?.(null);
                    onOpenTask(task);
                  }}
                  onMouseEnter={
                    isAdmin
                      ? () => onHoverDeleteTarget?.({ kind: 'task', task })
                      : undefined
                  }
                  onMouseLeave={isAdmin ? () => onHoverDeleteTarget?.(null) : undefined}
                  onRemove={isAdmin ? () => onRequestDeleteTask(task) : undefined}
                  removeTitle="Удалить задачу для всех пользователей (Delete)"
                />
              );
            })}
            <AsciiBoxBottom tone="cyan" variant="single" />
          </div>

          {isAdmin && (
            !showAddTasks ? (
              <div>
                <button
                  type="button"
                  data-nav-id="tui-add-task"
                  onClick={() => setCurrentDraftKind('task')}
                  className={`font-bold px-2 py-1 cursor-pointer ${
                    addTaskFocused
                      ? 'bg-cyan-400 text-black'
                      : 'bg-purple-400 text-black hover:bg-purple-300'
                  }`}
                >
                  {addTaskFocused ? '>> ' : ''}
                  [ + Добавить ]
                  {addTaskFocused ? ' <<' : ''}
                </button>
              </div>
            ) : (
              <CourseDraftBuilder
                kind="task"
                contextTitle={activeTopicLesson.title}
                onPropose={(opts) =>
                  onProposeTasks(activeTopicLesson.id, {
                    ...opts,
                    previousItems: opts.previousItems as TaskDraft[] | undefined,
                  })
                }
                onApprove={async (items: AnyDraft[]) => {
                  await onApproveTasks(activeTopicLesson.id, items as TaskDraft[]);
                  setCurrentDraftKind(null);
                }}
                onCancel={() => setCurrentDraftKind(null)}
              />
            )
          )}
        </div>
      )}
    </div>
  );
}
