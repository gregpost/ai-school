import { useEffect, useState } from 'react';
import { getSubjectModeLabel } from '../subjects';
import { getSortedTopicsWithProgress, isLessonGenerated, isTaskGenerated } from '../treeCatalog';
import type {
  AccountProfile,
  ConnectionSettings,
  KnowledgeBase,
  Lesson,
  PracticeTask,
  SubjectDefinition,
  SubjectDraft,
  TaskDraft,
  TopicDraft,
} from '../types';
import { AdaptiveMenuLabel } from './AdaptiveMenuLabel';
import { AsciiBoxBottom, AsciiBoxTop, AsciiSpinner } from './AsciiBox';
import { CourseDraftBuilder, type AnyDraft, type DraftKind } from './CourseDraftBuilder';

interface AdminCourseStudioProps {
  accounts: AccountProfile[];
  connection: ConnectionSettings;
  hasLocalCourseEdits: boolean;
  pushingCourses: boolean;
  syncMessage: string | null;
  syncError: string | null;
  apiFetch: <T>(url: string, options?: RequestInit) => Promise<T>;
  onUpdatedCatalog: (catalog: KnowledgeBase, nextAccounts?: AccountProfile[]) => void;
  onPushCoursesToCloud: () => Promise<void>;
  onRequestDeleteSharedItem: (params: {
    kind: 'subject' | 'lesson' | 'task';
    id: string;
    title: string;
    description: string;
    onAfterDelete: (catalog: KnowledgeBase) => void;
  }) => void;
  onBack: () => void;
}

type StudioLevel = 'students' | 'subjects' | 'topics' | 'tasks';

export function AdminCourseStudio({
  accounts,
  connection,
  hasLocalCourseEdits,
  pushingCourses,
  syncMessage,
  syncError,
  apiFetch,
  onUpdatedCatalog,
  onPushCoursesToCloud,
  onRequestDeleteSharedItem,
  onBack,
}: AdminCourseStudioProps) {
  const [level, setLevel] = useState<StudioLevel>('students');
  const [globalMode, setGlobalMode] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<AccountProfile | null>(null);
  const [assignedSubjectIds, setAssignedSubjectIds] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<KnowledgeBase | null>(null);
  const [studentKb, setStudentKb] = useState<KnowledgeBase | null>(null);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [selectedLessonId, setSelectedLessonId] = useState<string | null>(null);
  const [builderKind, setBuilderKind] = useState<DraftKind | null>(null);
  const [loadingKb, setLoadingKb] = useState(false);
  const [savingAssignments, setSavingAssignments] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredDelete, setHoveredDelete] = useState<{
    kind: 'subject' | 'lesson' | 'task';
    id: string;
    title: string;
    description: string;
  } | null>(null);

  const openGlobalCatalog = async () => {
    setGlobalMode(true);
    setSelectedStudent(null);
    setStudentKb(null);
    setSelectedSubjectId(null);
    setSelectedLessonId(null);
    setBuilderKind(null);
    setLoadingKb(true);
    setError(null);
    try {
      const data = await apiFetch<{ catalog: KnowledgeBase }>('/api/admin/courses');
      setCatalog(data.catalog);
      setLevel('subjects');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить общий каталог курсов');
    } finally {
      setLoadingKb(false);
    }
  };

  const openStudent = async (student: AccountProfile) => {
    setGlobalMode(false);
    setSelectedStudent(student);
    setSelectedSubjectId(null);
    setSelectedLessonId(null);
    setBuilderKind(null);
    setLoadingKb(true);
    setError(null);
    try {
      const data = await apiFetch<{
        student: AccountProfile;
        assignedSubjectIds: string[];
        catalog: KnowledgeBase;
        kb: KnowledgeBase;
      }>(`/api/admin/students/${encodeURIComponent(student.id)}/kb`);
      setSelectedStudent(data.student);
      setAssignedSubjectIds(data.assignedSubjectIds);
      setCatalog(data.catalog);
      setStudentKb(data.kb);
      setLevel('subjects');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить курсы ученика');
    } finally {
      setLoadingKb(false);
    }
  };

  useEffect(() => {
    if (!globalMode && selectedStudent && !accounts.some((a) => a.id === selectedStudent.id)) {
      setSelectedStudent(null);
      setStudentKb(null);
      setLevel('students');
    }
  }, [accounts, globalMode, selectedStudent]);

  useEffect(() => {
    setHoveredDelete(null);
  }, [level, globalMode, selectedStudent, selectedSubjectId, selectedLessonId]);

  const applyCatalogUpdate = (nextCatalog: KnowledgeBase, nextAccounts?: AccountProfile[]) => {
    setCatalog(nextCatalog);
    onUpdatedCatalog(nextCatalog, nextAccounts);
  };

  useEffect(() => {
    if (!hoveredDelete) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Delete') return;
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          Boolean(target.closest('[data-tui-editing="true"]')));
      if (isTyping) return;
      e.preventDefault();
      onRequestDeleteSharedItem({
        kind: hoveredDelete.kind,
        id: hoveredDelete.id,
        title: hoveredDelete.title,
        description: hoveredDelete.description,
        onAfterDelete: (nextCatalog) => applyCatalogUpdate(nextCatalog),
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const activeSubject: SubjectDefinition | undefined = catalog?.subjects.find(
    (s) => s.id === selectedSubjectId
  );
  const activeLesson: Lesson | undefined = catalog?.lessons.find(
    (l) => l.id === selectedLessonId
  );

  const lessonsForView: Lesson[] = catalog
    ? catalog.lessons.map((l) => {
        const stuLesson = !globalMode ? studentKb?.lessons.find((sl) => sl.id === l.id) : undefined;
        return stuLesson || l;
      })
    : [];

  const tasksForView: PracticeTask[] = catalog
    ? catalog.tasks.map((t) => {
        const stuTask = !globalMode ? studentKb?.tasks.find((st) => st.id === t.id) : undefined;
        return stuTask || t;
      })
    : [];

  const sortedTopics = activeSubject
    ? getSortedTopicsWithProgress(lessonsForView, tasksForView, activeSubject.id)
    : [];

  const topicTasks: PracticeTask[] = activeLesson
    ? tasksForView.filter((t) => t.lessonId === activeLesson.id)
    : [];

  const toggleStudentSubjectAssignment = async (subjectId: string) => {
    if (!selectedStudent || savingAssignments) return;
    const nextIds = assignedSubjectIds.includes(subjectId)
      ? assignedSubjectIds.filter((id) => id !== subjectId)
      : [...assignedSubjectIds, subjectId];

    setSavingAssignments(true);
    setError(null);
    try {
      const res = await apiFetch<{
        student: AccountProfile;
        assignedSubjectIds: string[];
        kb: KnowledgeBase;
        accounts: AccountProfile[];
      }>(`/api/admin/students/${encodeURIComponent(selectedStudent.id)}/assignments`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignedSubjectIds: nextIds }),
      });
      setSelectedStudent(res.student);
      setAssignedSubjectIds(res.assignedSubjectIds);
      setStudentKb(res.kb);
      if (catalog) {
        onUpdatedCatalog(catalog, res.accounts);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось обновить назначенные курсы');
    } finally {
      setSavingAssignments(false);
    }
  };

  return (
    <div className="space-y-4 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setBuilderKind(null);
              if (level === 'tasks') setLevel('topics');
              else if (level === 'topics') setLevel('subjects');
              else if (level === 'subjects') setLevel('students');
              else onBack();
            }}
            className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
          >
            &lt;- {level === 'students' ? 'Назад в кабинет' : 'Назад'}
          </button>
          {level !== 'students' && (
            globalMode ? (
              <span className="text-purple-300 font-bold">
                [Общий каталог курсов для всех]
              </span>
            ) : selectedStudent ? (
              <span className="text-slate-400">
                Ученик: <span className="text-emerald-400 font-bold">{selectedStudent.name}</span>{' '}
                [назначено курсов: {assignedSubjectIds.length}/{catalog?.subjects.length ?? 0}]
              </span>
            ) : null
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasLocalCourseEdits && (
            <span className="text-amber-300 font-bold">[есть локальные правки]</span>
          )}
          <button
            type="button"
            disabled={pushingCourses}
            onClick={() => void onPushCoursesToCloud()}
            className={`font-bold px-2 py-0.5 disabled:opacity-40 cursor-pointer ${
              hasLocalCourseEdits
                ? 'bg-amber-400 text-black hover:bg-amber-300'
                : 'bg-emerald-950 text-emerald-300 hover:bg-emerald-400 hover:text-black'
            }`}
          >
            {pushingCourses ? '[ Выгрузка в БД... ]' : '[ Отправить в удалённую БД ]'}
          </button>
        </div>
      </div>

      {syncMessage && <div className="text-emerald-400">[+] {syncMessage}</div>}
      {syncError && <div className="text-rose-400">[!] {syncError}</div>}

      <div>
        <AsciiBoxTop title="УПРАВЛЕНИЕ И НАЗНАЧЕНИЕ КУРСОВ" tone="cyan" variant="double" />
        <div className="bg-black py-1 text-slate-300 space-y-1">
          <div>
            {level === 'students' &&
              'Все курсы едины для всех пользователей. Выберите ученика, чтобы назначить ему курсы, или откройте общий каталог.'}
            {level === 'subjects' &&
              (globalMode
                ? 'Общий каталог: добавляйте и удаляйте курсы (для всех), или перейдите к темам курса.'
                : `Назначение курсов для "${selectedStudent?.name || ''}": отмечайте [X]/[ ], какие курсы отображаются ученику, или редактируйте темы курса.`)}
            {level === 'topics' &&
              `Темы общего курса "${activeSubject?.name || ''}" [${getSubjectModeLabel(activeSubject?.mode)}]. Изменения видны всем ученикам с этим курсом.`}
            {level === 'tasks' &&
              `Задачи общей темы "${activeLesson?.title || ''}" [${getSubjectModeLabel(activeSubject?.mode || activeLesson?.mode)}].`}
          </div>
        </div>
        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      {loadingKb && (
        <div className="text-amber-300">
          <AsciiSpinner />
          Загрузка каталога курсов...
        </div>
      )}

      {error && <div className="text-rose-400">[!] {error}</div>}

      {/* LEVEL 1: STUDENTS + GLOBAL CATALOG SHORTCUT */}
      {level === 'students' && (
        <div className="space-y-3">
          <div>
            <button
              type="button"
              onClick={openGlobalCatalog}
              className="bg-purple-400 text-black font-bold px-2 py-1 hover:bg-purple-300 cursor-pointer"
            >
              [ Управление общим каталогом курсов ]
            </button>
          </div>

          <div>
            <AsciiBoxTop title="Назначение курсов ученикам" tone="cyan" variant="single" />
            <div className="space-y-0.5">
              {accounts.map((acc, idx) => (
                <button
                  key={acc.id}
                  type="button"
                  onClick={() => openStudent(acc)}
                  className="w-full text-left px-2 py-1 flex items-center justify-between gap-2 bg-black text-slate-200 hover:bg-cyan-400 hover:text-black cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="tabular-nums opacity-80">{idx + 1}.</span>
                    <span className="font-bold truncate">{acc.name}</span>
                  </span>
                  <span className="text-[11px] shrink-0">
                    [курсов: {acc.assignedSubjectIds ? acc.assignedSubjectIds.length : 'все'} /{' '}
                    {acc.role === 'admin' ? 'Админ' : 'Пользователь'}]
                  </span>
                </button>
              ))}
            </div>
            <AsciiBoxBottom tone="cyan" variant="single" />
          </div>
        </div>
      )}

      {/* LEVEL 2: SHARED COURSES + STUDENT ASSIGNMENTS */}
      {level === 'subjects' && catalog && (
        <div className="space-y-3">
          <div>
            <AsciiBoxTop
              title={
                globalMode
                  ? 'Общий каталог курсов'
                  : `Курсы для ученика: ${selectedStudent?.name || ''}`
              }
              tone="cyan"
              variant="single"
            />
            {catalog.subjects.map((subj, idx) => {
              const isAssigned = !globalMode && assignedSubjectIds.includes(subj.id);
              const modeLabel = getSubjectModeLabel(subj.mode);
              return (
                <div
                  key={subj.id}
                  onMouseEnter={() => {
                    if (catalog.subjects.length > 1) {
                      setHoveredDelete({
                        kind: 'subject',
                        id: subj.id,
                        title: 'УДАЛЕНИЕ КУРСА ДЛЯ ВСЕХ ПОЛЬЗОВАТЕЛЕЙ',
                        description: `Удалить курс "${subj.name}" [${modeLabel}] и все его темы/задачи для всех пользователей?`,
                      });
                    }
                  }}
                  onMouseLeave={() => setHoveredDelete(null)}
                  className="flex items-stretch bg-black"
                >
                  {!globalMode && selectedStudent && (
                    <button
                      type="button"
                      disabled={savingAssignments}
                      onClick={() => toggleStudentSubjectAssignment(subj.id)}
                      title={
                        isAssigned
                          ? 'Скрыть курс у этого ученика'
                          : 'Показывать курс этому ученику'
                      }
                      className={`px-2 py-1 text-xs font-bold shrink-0 cursor-pointer disabled:opacity-50 ${
                        isAssigned
                          ? 'text-emerald-400 hover:bg-emerald-950/60'
                          : 'text-slate-500 hover:text-amber-300'
                      }`}
                    >
                      {isAssigned ? '[X] Назначен' : '[ ] Скрыт   '}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setHoveredDelete(null);
                      setSelectedSubjectId(subj.id);
                      setBuilderKind(null);
                      setLevel('topics');
                    }}
                    className="flex-1 min-w-0 text-left px-2 py-1 flex items-center justify-between gap-2 text-slate-200 hover:bg-cyan-400 hover:text-black cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="tabular-nums opacity-80">{idx + 1}.</span>
                      <span className="text-cyan-300 shrink-0">[{subj.tag}]</span>
                      <AdaptiveMenuLabel fullText={subj.name} shortText={subj.name} />
                    </span>
                    <span className="flex items-center gap-1.5 text-[11px] shrink-0">
                      <span className={subj.mode === 'kid' ? 'text-amber-300' : 'text-sky-300'}>
                        [{modeLabel}]
                      </span>
                      <span>[темы]</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={catalog.subjects.length <= 1}
                    title={
                      catalog.subjects.length <= 1
                        ? 'Нельзя удалить последний курс в каталоге'
                        : 'Удалить курс для всех пользователей (потребуется пароль админа)'
                    }
                    onClick={() =>
                      onRequestDeleteSharedItem({
                        kind: 'subject',
                        id: subj.id,
                        title: 'УДАЛЕНИЕ КУРСА ДЛЯ ВСЕХ ПОЛЬЗОВАТЕЛЕЙ',
                        description: `Удалить курс "${subj.name}" [${modeLabel}] и все его темы/задачи для всех пользователей?`,
                        onAfterDelete: (nextCatalog) => applyCatalogUpdate(nextCatalog),
                      })
                    }
                    className="px-2 text-xs text-slate-500 hover:text-rose-400 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0"
                  >
                    [x]
                  </button>
                </div>
              );
            })}
            <AsciiBoxBottom tone="cyan" variant="single" />
          </div>

          {builderKind !== 'subject' ? (
            <button
              type="button"
              onClick={() => setBuilderKind('subject')}
              className="bg-purple-400 text-black font-bold px-2 py-1 hover:bg-purple-300 cursor-pointer"
            >
              [ + Добавить курс для всех ]
            </button>
          ) : (
            <CourseDraftBuilder
              kind="subject"
              contextTitle="Общий каталог курсов"
              onPropose={async (opts) => {
                const res = await apiFetch<{ items: SubjectDraft[] }>(
                  '/api/admin/ai/propose-subjects',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      ...opts,
                      provider: connection.provider,
                      connection,
                    }),
                  }
                );
                return res.items;
              }}
              onApprove={async (items: AnyDraft[]) => {
                const res = await apiFetch<{
                  catalog: KnowledgeBase;
                  accounts: AccountProfile[];
                  assignedSubjectIds?: string[];
                }>('/api/admin/courses/subjects', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    items,
                    assignToStudentId: !globalMode ? selectedStudent?.id : undefined,
                  }),
                });
                if (res.assignedSubjectIds) {
                  setAssignedSubjectIds(res.assignedSubjectIds);
                }
                applyCatalogUpdate(res.catalog, res.accounts);
                setBuilderKind(null);
              }}
              onCancel={() => setBuilderKind(null)}
            />
          )}
        </div>
      )}

      {/* LEVEL 3: TOPICS IN SHARED COURSE */}
      {level === 'topics' && catalog && activeSubject && (
        <div className="space-y-3">
          {sortedTopics.length === 0 ? (
            <div>
              <AsciiBoxTop title={`Темы курса | ${activeSubject.name}`} tone="slate" variant="single" />
              <div className="py-2 text-slate-400">
                В курсе "{activeSubject.name}" пока нет тем. Нажмите [+ Добавить новые темы], чтобы создать план курса.
              </div>
              <AsciiBoxBottom tone="slate" variant="single" />
            </div>
          ) : (
            <div>
              <AsciiBoxTop
                title={`Темы курса | ${activeSubject.name} [${getSubjectModeLabel(activeSubject.mode)}]`}
                tone="cyan"
                variant="single"
              />
              {sortedTopics.map(({ lesson, progress }, idx) => {
                const ready = isLessonGenerated(lesson);
                return (
                  <div
                    key={lesson.id}
                    onMouseEnter={() =>
                      setHoveredDelete({
                        kind: 'lesson',
                        id: lesson.id,
                        title: 'УДАЛЕНИЕ ТЕМЫ ДЛЯ ВСЕХ ПОЛЬЗОВАТЕЛЕЙ',
                        description: `Удалить тему "${lesson.title}" и её задачи из общего курса "${activeSubject.name}"?`,
                      })
                    }
                    onMouseLeave={() => setHoveredDelete(null)}
                    className="flex items-stretch bg-black"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setHoveredDelete(null);
                        setSelectedLessonId(lesson.id);
                        setBuilderKind(null);
                        setLevel('tasks');
                      }}
                      className={`flex-1 min-w-0 text-left px-2 py-1 flex items-center justify-between gap-2 ${progress.rowTintClass || 'bg-black'} text-slate-200 hover:bg-cyan-400 hover:text-black cursor-pointer`}
                    >
                      <span className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="tabular-nums opacity-80">{idx + 1}.</span>
                        <AdaptiveMenuLabel fullText={lesson.title} shortText={lesson.shortTitle} />
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0 text-[11px]">
                        {!ready && <span className="text-slate-500">[план]</span>}
                        {!globalMode && (
                          <span className={progress.badgeColorClass}>[{progress.label}]</span>
                        )}
                        <span>[задачи]</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Удалить тему для всех пользователей (потребуется пароль админа)"
                      onClick={() =>
                        onRequestDeleteSharedItem({
                          kind: 'lesson',
                          id: lesson.id,
                          title: 'УДАЛЕНИЕ ТЕМЫ ДЛЯ ВСЕХ ПОЛЬЗОВАТЕЛЕЙ',
                          description: `Удалить тему "${lesson.title}" и её задачи из общего курса "${activeSubject.name}"?`,
                          onAfterDelete: (nextCatalog) => applyCatalogUpdate(nextCatalog),
                        })
                      }
                      className="px-2 text-xs text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                    >
                      [x]
                    </button>
                  </div>
                );
              })}
              <AsciiBoxBottom tone="cyan" variant="single" />
            </div>
          )}

          {builderKind !== 'topic' ? (
            <button
              type="button"
              onClick={() => setBuilderKind('topic')}
              className="bg-purple-400 text-black font-bold px-2 py-1 hover:bg-purple-300 cursor-pointer"
            >
              [ + Добавить новые темы ]
            </button>
          ) : (
            <CourseDraftBuilder
              kind="topic"
              contextTitle={`${activeSubject.name} [${getSubjectModeLabel(activeSubject.mode)}]`}
              onPropose={async (opts) => {
                const res = await apiFetch<{ items: TopicDraft[] }>(
                  '/api/admin/ai/propose-topics',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      subjectId: activeSubject.id,
                      ...opts,
                      provider: connection.provider,
                      connection,
                    }),
                  }
                );
                return res.items;
              }}
              onApprove={async (items: AnyDraft[]) => {
                const res = await apiFetch<{ catalog: KnowledgeBase }>(
                  '/api/admin/courses/topics',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      subjectId: activeSubject.id,
                      items,
                    }),
                  }
                );
                applyCatalogUpdate(res.catalog);
                setBuilderKind(null);
              }}
              onCancel={() => setBuilderKind(null)}
            />
          )}
        </div>
      )}

      {/* LEVEL 4: TASKS IN SHARED TOPIC */}
      {level === 'tasks' && catalog && activeLesson && (
        <div className="space-y-3">
          {topicTasks.length === 0 ? (
            <div>
              <AsciiBoxTop title="Задачи темы" tone="slate" variant="single" />
              <div className="py-2 text-slate-400">
                По теме "{activeLesson.title}" задач пока нет. Нажмите [+ Добавить новые задачи].
              </div>
              <AsciiBoxBottom tone="slate" variant="single" />
            </div>
          ) : (
            <div>
              <AsciiBoxTop title="Задачи темы" tone="purple" variant="single" />
              {topicTasks.map((task, idx) => {
                const ready = isTaskGenerated(task);
                return (
                  <div
                    key={task.id}
                    onMouseEnter={() =>
                      setHoveredDelete({
                        kind: 'task',
                        id: task.id,
                        title: 'УДАЛЕНИЕ ЗАДАЧИ ДЛЯ ВСЕХ ПОЛЬЗОВАТЕЛЕЙ',
                        description: `Удалить задачу "${task.title}" для всех пользователей?`,
                      })
                    }
                    onMouseLeave={() => setHoveredDelete(null)}
                    className="flex items-stretch bg-black"
                  >
                    <div className="flex-1 min-w-0 px-2 py-1 flex items-center justify-between gap-2 text-slate-200">
                      <span className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="tabular-nums opacity-80">{idx + 1}.</span>
                        <AdaptiveMenuLabel fullText={task.title} shortText={task.shortTitle} />
                      </span>
                      <span className="flex items-center gap-1.5 shrink-0 text-[11px]">
                        {!ready && <span className="text-slate-500">[план]</span>}
                        {!globalMode && (
                          <span className={task.solved ? 'text-emerald-400' : 'text-slate-400'}>
                            [{task.solved ? '[+] решена' : '[ ] не решена'}]
                          </span>
                        )}
                      </span>
                    </div>
                    <button
                      type="button"
                      title="Удалить задачу для всех пользователей (потребуется пароль админа)"
                      onClick={() =>
                        onRequestDeleteSharedItem({
                          kind: 'task',
                          id: task.id,
                          title: 'УДАЛЕНИЕ ЗАДАЧИ ДЛЯ ВСЕХ ПОЛЬЗОВАТЕЛЕЙ',
                          description: `Удалить задачу "${task.title}" для всех пользователей?`,
                          onAfterDelete: (nextCatalog) => applyCatalogUpdate(nextCatalog),
                        })
                      }
                      className="px-2 text-xs text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"
                    >
                      [x]
                    </button>
                  </div>
                );
              })}
              <AsciiBoxBottom tone="purple" variant="single" />
            </div>
          )}

          {builderKind !== 'task' ? (
            <button
              type="button"
              onClick={() => setBuilderKind('task')}
              className="bg-purple-400 text-black font-bold px-2 py-1 hover:bg-purple-300 cursor-pointer"
            >
              [ + Добавить новые задачи ]
            </button>
          ) : (
            <CourseDraftBuilder
              kind="task"
              contextTitle={activeLesson.title}
              onPropose={async (opts) => {
                const res = await apiFetch<{ items: TaskDraft[] }>(
                  '/api/admin/ai/propose-tasks',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      lessonId: activeLesson.id,
                      ...opts,
                      provider: connection.provider,
                      connection,
                    }),
                  }
                );
                return res.items;
              }}
              onApprove={async (items: AnyDraft[]) => {
                const res = await apiFetch<{ catalog: KnowledgeBase }>(
                  '/api/admin/courses/tasks',
                  {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      lessonId: activeLesson.id,
                      items,
                    }),
                  }
                );
                applyCatalogUpdate(res.catalog);
                setBuilderKind(null);
              }}
              onCancel={() => setBuilderKind(null)}
            />
          )}
        </div>
      )}
    </div>
  );
}
