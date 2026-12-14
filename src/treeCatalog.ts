import { getSubjectName, getSubjectTag } from './subjects';
import type { KnowledgeBase, LearnerMode, Lesson, PracticeTask, SubjectFilter, SubjectId } from './types';

export interface ItemProgress {
  status: 'passed' | 'attempted' | 'todo';
  count: number;
  attempts: number;
  label: string;
  shortLabel: string;
  badgeColorClass: string;
  rowTintClass: string;
}

export function getLessonProgress(lesson: Lesson): ItemProgress {
  const count =
    typeof lesson.completedCount === 'number' && Number.isFinite(lesson.completedCount) && lesson.completedCount > 0
      ? Math.floor(lesson.completedCount)
      : 0;
  if (count > 0) {
    return {
      status: 'passed',
      count,
      attempts: count,
      label: `[+] ПРОЙДЕН x${count}`,
      shortLabel: `[+] x${count}`,
      badgeColorClass: 'text-emerald-400 font-bold',
      rowTintClass: 'bg-emerald-950/25',
    };
  }
  return {
    status: 'todo',
    count: 0,
    attempts: 0,
    label: '[ ] НЕ ПРОЙДЕН 0x',
    shortLabel: '[ ] 0x',
    badgeColorClass: 'text-slate-500',
    rowTintClass: '',
  };
}

export function getTaskProgress(task: PracticeTask): ItemProgress {
  const attempts = Array.isArray(task.attempts) ? task.attempts.length : 0;
  const correctAttempts = Array.isArray(task.attempts)
    ? task.attempts.filter((a) => a.isCorrect).length
    : 0;
  const count = task.solved ? Math.max(correctAttempts, 1) : 0;

  if (task.solved) {
    return {
      status: 'passed',
      count,
      attempts: Math.max(attempts, count),
      label: `[+] РЕШЕНО x${count}`,
      shortLabel: `[+] x${count}`,
      badgeColorClass: 'text-emerald-400 font-bold',
      rowTintClass: 'bg-emerald-950/25',
    };
  }

  if (attempts > 0) {
    return {
      status: 'attempted',
      count: 0,
      attempts,
      label: `[~] ПОПЫТОК x${attempts}`,
      shortLabel: `[~] x${attempts}`,
      badgeColorClass: 'text-amber-300 font-bold',
      rowTintClass: 'bg-amber-950/25',
    };
  }

  return {
    status: 'todo',
    count: 0,
    attempts: 0,
    label: '[ ] НЕ РЕШЕНО 0x',
    shortLabel: '[ ] 0x',
    badgeColorClass: 'text-slate-500',
    rowTintClass: '',
  };
}

export type TreeRowKind = 'subject' | 'mode_branch' | 'lesson' | 'task';

export interface TreeCatalogRow {
  id: string;
  parentId?: string;
  kind: TreeRowKind;
  depth: number;
  treePrefix: string;
  title: string;
  shortTitle: string;
  accentClass: string;
  expanded?: boolean;
  subject?: SubjectId;
  mode?: LearnerMode;
  lesson?: Lesson;
  task?: PracticeTask;
  progress?: ItemProgress;
  branchStats?: {
    lessonsCount: number;
    tasksCount: number;
    passedCount: number;
    totalCount: number;
  };
}

const MODE_ORDER: LearnerMode[] = ['pro', 'kid'];

function getSubjectBranchAccent(subject: SubjectId, subjects: KnowledgeBase['subjects']): string {
  const def = subjects.find((s) => s.id === subject);
  if (def?.color === 'cyan' || subject === 'python') return 'text-cyan-400 font-bold';
  if (def?.color === 'amber' || subject === 'embedded') return 'text-amber-300 font-bold';
  if (def?.color === 'purple') return 'text-purple-400 font-bold';
  if (def?.color === 'sky') return 'text-sky-400 font-bold';
  return 'text-emerald-400 font-bold';
}

function getModeBranchAccent(mode: LearnerMode): string {
  return mode === 'pro' ? 'text-sky-300 font-bold' : 'text-amber-200 font-bold';
}

export function isLessonGenerated(lesson: Lesson): boolean {
  if (lesson.isGenerated === false) return false;
  return Boolean(
    (lesson.theorySections && lesson.theorySections.length > 0) ||
      (lesson.examples && lesson.examples.length > 0)
  );
}

export function isTaskGenerated(task: PracticeTask): boolean {
  if (task.isGenerated === false) return false;
  return Boolean(task.codeSnippet.trim() || task.prompt.trim());
}

export function taskBelongsToLesson(task: PracticeTask, lesson: Lesson): boolean {
  if (task.lessonId && task.lessonId === lesson.id) return true;
  if (task.lessonId) return false;
  if (task.subject !== lesson.subject) return false;
  const lt = lesson.topic.toLowerCase();
  const tt = task.topic.toLowerCase();
  return lt.includes(tt) || tt.includes(lt);
}

export function getTasksForLesson(lesson: Lesson, allTasks: PracticeTask[]): PracticeTask[] {
  return allTasks.filter((t) => taskBelongsToLesson(t, lesson));
}

export interface TopicProgressInfo {
  percent: number;
  state: 'in_progress' | 'not_started' | 'completed';
  lessonDone: boolean;
  completedCount: number;
  solvedTasksCount: number;
  totalTasksCount: number;
  attemptedTasksCount: number;
  generated: boolean;
  label: string;
  shortLabel: string;
  badgeColorClass: string;
  rowTintClass: string;
}

export function getTopicProgress(lesson: Lesson, allTasks: PracticeTask[]): TopicProgressInfo {
  const related = getTasksForLesson(lesson, allTasks);
  const completedCount =
    typeof lesson.completedCount === 'number' && Number.isFinite(lesson.completedCount) && lesson.completedCount > 0
      ? Math.floor(lesson.completedCount)
      : 0;
  const lessonDone = completedCount > 0;
  const solvedTasksCount = related.filter((t) => t.solved).length;
  const attemptedTasksCount = related.filter(
    (t) => !t.solved && Array.isArray(t.attempts) && t.attempts.length > 0
  ).length;
  const totalTasksCount = related.length;
  const generated = isLessonGenerated(lesson);

  const totalSteps = 1 + totalTasksCount;
  const doneSteps = (lessonDone ? 1 : 0) + solvedTasksCount;
  const percent = totalSteps > 0 ? Math.round((doneSteps / totalSteps) * 100) : lessonDone ? 100 : 0;

  if (percent >= 100) {
    return {
      percent: 100,
      state: 'completed',
      lessonDone,
      completedCount,
      solvedTasksCount,
      totalTasksCount,
      attemptedTasksCount,
      generated,
      label: '[+] 100%',
      shortLabel: '[+] 100%',
      badgeColorClass: 'text-emerald-400 font-bold',
      rowTintClass: 'bg-emerald-950/25',
    };
  }

  if (percent > 0 || attemptedTasksCount > 0) {
    return {
      percent,
      state: 'in_progress',
      lessonDone,
      completedCount,
      solvedTasksCount,
      totalTasksCount,
      attemptedTasksCount,
      generated,
      label: percent > 0 ? `[>] ${percent}%` : '[~] В процессе',
      shortLabel: percent > 0 ? `[>] ${percent}%` : '[~] ~%',
      badgeColorClass: 'text-amber-300 font-bold',
      rowTintClass: 'bg-amber-950/25',
    };
  }

  return {
    percent: 0,
    state: 'not_started',
    lessonDone,
    completedCount,
    solvedTasksCount,
    totalTasksCount,
    attemptedTasksCount,
    generated,
    label: '[ ] 0%',
    shortLabel: '[ ] 0%',
    badgeColorClass: 'text-slate-500',
    rowTintClass: '',
  };
}

export interface TopicEntryWithProgress {
  lesson: Lesson;
  tasks: PracticeTask[];
  progress: TopicProgressInfo;
}

export function getSortedTopicsWithProgress(
  lessons: Lesson[],
  allTasks: PracticeTask[],
  subjectId: SubjectId
): TopicEntryWithProgress[] {
  const subjectLessons = lessons.filter((l) => l.subject === subjectId);
  const rank: Record<TopicProgressInfo['state'], number> = {
    in_progress: 0,
    not_started: 1,
    completed: 2,
  };
  return subjectLessons
    .map((lesson, originalIndex) => ({
      lesson,
      tasks: getTasksForLesson(lesson, allTasks),
      progress: getTopicProgress(lesson, allTasks),
      originalIndex,
    }))
    .sort((a, b) => {
      const stateDiff = rank[a.progress.state] - rank[b.progress.state];
      if (stateDiff !== 0) return stateDiff;
      if (a.progress.state === 'in_progress' && b.progress.percent !== a.progress.percent) {
        return b.progress.percent - a.progress.percent;
      }
      return a.originalIndex - b.originalIndex;
    })
    .map(({ lesson, tasks, progress }) => ({ lesson, tasks, progress }));
}

export function getSubjectProgressPercent(
  lessons: Lesson[],
  tasks: PracticeTask[],
  subjectId: SubjectId
): number {
  const items = getSortedTopicsWithProgress(lessons, tasks, subjectId);
  if (items.length === 0) return 0;
  const total = items.reduce((acc, item) => acc + item.progress.percent, 0);
  return Math.round(total / items.length);
}

export function buildLearningTreeRows(
  kb: KnowledgeBase,
  subjectFilter: SubjectFilter,
  collapsedIds: ReadonlySet<string>
): TreeCatalogRow[] {
  const accountSubjects = kb.subjects && kb.subjects.length > 0 ? kb.subjects : [];
  const subjectsToShow: SubjectId[] =
    subjectFilter === 'all'
      ? accountSubjects.map((s) => s.id)
      : accountSubjects.some((s) => s.id === subjectFilter)
        ? [subjectFilter]
        : [];
  const rows: TreeCatalogRow[] = [];

  subjectsToShow.forEach((subject, sIdx) => {
    const isLastSubject = sIdx === subjectsToShow.length - 1;
    const def = accountSubjects.find((s) => s.id === subject);
    const subjectLessons = kb.lessons.filter((l) => l.subject === subject);
    const subjectTasks = kb.tasks.filter((t) => t.subject === subject);
    const subjectPassed =
      subjectLessons.filter((l) => getLessonProgress(l).status === 'passed').length +
      subjectTasks.filter((t) => getTaskProgress(t).status === 'passed').length;
    const subjectTotal = subjectLessons.length + subjectTasks.length;

    const subjectId = `branch-subj-${subject}`;
    const subjectExpanded = !collapsedIds.has(subjectId);
    const subjectLabel = getSubjectName(subject, accountSubjects);
    const subjectTag = getSubjectTag(subject, accountSubjects);
    const modeBadge = def?.mode === 'kid' ? 'Ребенок' : 'Взрослый';

    rows.push({
      id: subjectId,
      kind: 'subject',
      depth: 0,
      treePrefix: isLastSubject ? '+-- ' : '|-- ',
      title: `[${subjectTag} | ${modeBadge}] ${subjectLabel}/`,
      shortTitle: `[${subjectTag}] ${subjectLabel}`,
      accentClass: getSubjectBranchAccent(subject, accountSubjects),
      expanded: subjectExpanded,
      subject,
      mode: def?.mode,
      branchStats: {
        lessonsCount: subjectLessons.length,
        tasksCount: subjectTasks.length,
        passedCount: subjectPassed,
        totalCount: subjectTotal,
      },
    });

    if (!subjectExpanded) return;

    const subjectIndent = isLastSubject ? '    ' : '|   ';
    const usedTaskIds = new Set<string>();
    const lessonWithChildren = subjectLessons.map((lesson) => {
      const children = subjectTasks.filter((t) => {
        if (usedTaskIds.has(t.id)) return false;
        if (taskBelongsToLesson(t, lesson)) {
          usedTaskIds.add(t.id);
          return true;
        }
        return false;
      });
      return { lesson, children };
    });
    const orphanTasks = subjectTasks.filter((t) => !usedTaskIds.has(t.id));
    const totalTopEntries = lessonWithChildren.length + orphanTasks.length;

    lessonWithChildren.forEach(({ lesson, children }, lIdx) => {
      const isLastTopEntry = lIdx === totalTopEntries - 1;
      const lessonProgress = getLessonProgress(lesson);

      rows.push({
        id: `tree-lesson-${lesson.id}`,
        parentId: subjectId,
        kind: 'lesson',
        depth: 1,
        treePrefix: `${subjectIndent}${isLastTopEntry ? '+-- ' : '|-- '}`,
        title: lesson.title,
        shortTitle: lesson.shortTitle || lesson.title,
        accentClass: 'text-cyan-300',
        subject,
        mode: lesson.mode,
        lesson,
        progress: lessonProgress,
      });

      const lessonIndent = `${subjectIndent}${isLastTopEntry ? '    ' : '|   '}`;
      children.forEach((task, cIdx) => {
        const isLastChild = cIdx === children.length - 1;
        rows.push({
          id: `tree-task-${task.id}`,
          parentId: subjectId,
          kind: 'task',
          depth: 2,
          treePrefix: `${lessonIndent}${isLastChild ? '+-- ' : '|-- '}`,
          title: task.title,
          shortTitle: task.shortTitle || task.title,
          accentClass: 'text-purple-300',
          subject,
          mode: task.mode,
          task,
          progress: getTaskProgress(task),
        });
      });
    });

    orphanTasks.forEach((task, tIdx) => {
      const isLastTopEntry = lessonWithChildren.length + tIdx === totalTopEntries - 1;
      rows.push({
        id: `tree-task-${task.id}`,
        parentId: subjectId,
        kind: 'task',
        depth: 1,
        treePrefix: `${subjectIndent}${isLastTopEntry ? '+-- ' : '|-- '}`,
        title: task.title,
        shortTitle: task.shortTitle || task.title,
        accentClass: 'text-purple-300',
        subject,
        mode: task.mode,
        task,
        progress: getTaskProgress(task),
      });
    });
  });

  return rows;
}
