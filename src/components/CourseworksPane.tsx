import { useMemo, useState } from 'react';
import { getSubjectTag } from '../subjects';
import type {
  AccountProfile,
  CourseworkFile,
  CourseworkProject,
  CourseworkStatus,
  SubjectDefinition,
} from '../types';
import { AsciiBoxBottom, AsciiBoxTop, AsciiSpinner } from './AsciiBox';
import { AsciiInput, AsciiSelect, AsciiTextarea } from './AsciiField';

interface CourseworksPaneProps {
  currentAccount: AccountProfile;
  accounts: AccountProfile[];
  subjects: SubjectDefinition[];
  courseworks: CourseworkProject[];
  loading?: boolean;
  onCreateCoursework: (input: {
    subjectId: string;
    title: string;
    description: string;
    language: string;
    entryFile: string;
    initialCode: string;
  }) => Promise<CourseworkProject>;
  onSaveCoursework: (project: CourseworkProject) => Promise<void>;
  onReviewCoursework?: (
    courseworkId: string,
    review: { status: CourseworkStatus; teacherComment: string; grade: string }
  ) => Promise<void>;
  onDeleteCoursework: (courseworkId: string) => Promise<void>;
  onAiReviewCoursework?: (
    project: CourseworkProject
  ) => Promise<{ verdict: string; comments: string; scoreHint: string }>;
  onBack: () => void;
}

const LANGUAGE_TEMPLATES: Record<string, { ext: string; entry: string; code: string }> = {
  python: {
    ext: 'py',
    entry: 'main.py',
    code: 'def main() -> None:\n    print("Привет! Это мой курсовой проект на Python.")\n\nif __name__ == "__main__":\n    main()\n',
  },
  c: {
    ext: 'c',
    entry: 'main.c',
    code: '#include <stdio.h>\n\nint main(void) {\n    printf("Курсовой проект на C\\n");\n    return 0;\n}\n',
  },
  cpp: {
    ext: 'cpp',
    entry: 'main.cpp',
    code: '#include <iostream>\n\nint main() {\n    std::cout << "Курсовой проект на C++" << std::endl;\n    return 0;\n}\n',
  },
  bash: {
    ext: 'sh',
    entry: 'run.sh',
    code: '#!/usr/bin/env bash\nset -euo pipefail\necho "Курсовой скрипт Linux запущен"\n',
  },
  javascript: {
    ext: 'js',
    entry: 'index.js',
    code: 'function main() {\n  console.log("Курсовой проект на JavaScript");\n}\n\nmain();\n',
  },
  typescript: {
    ext: 'ts',
    entry: 'index.ts',
    code: 'function main(): void {\n  console.log("Курсовой проект на TypeScript");\n}\n\nmain();\n',
  },
};

const LANGUAGE_OPTIONS = [
  { value: 'python', label: 'Python' },
  { value: 'c', label: 'C (Embedded)' },
  { value: 'cpp', label: 'C++' },
  { value: 'bash', label: 'Bash / Linux Shell' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'typescript', label: 'TypeScript' },
];

function getStatusLabel(status: CourseworkStatus): string {
  if (status === 'in_progress') return 'В работе';
  if (status === 'submitted') return 'На проверке';
  if (status === 'reviewed') return 'Проверено';
  return 'Черновик';
}

export function CourseworksPane({
  currentAccount,
  accounts,
  subjects,
  courseworks,
  loading = false,
  onCreateCoursework,
  onSaveCoursework,
  onReviewCoursework,
  onDeleteCoursework,
  onAiReviewCoursework,
  onBack,
}: CourseworksPaneProps) {
  const isAdmin = currentAccount.role === 'admin';
  const [studentFilter, setStudentFilter] = useState<string>(isAdmin ? 'all' : currentAccount.id);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [newTitle, setNewTitle] = useState('');
  const [newSubjectId, setNewSubjectId] = useState<string>(subjects[0]?.id || 'general');
  const [newLanguage, setNewLanguage] = useState<string>('python');
  const [newEntryFile, setNewEntryFile] = useState<string>('main.py');
  const [newDescription, setNewDescription] = useState('');
  const [newInitialCode, setNewInitialCode] = useState(LANGUAGE_TEMPLATES.python.code);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Editor draft state
  const [draft, setDraft] = useState<CourseworkProject | null>(null);
  const [activeFileIdx, setActiveFileIdx] = useState(0);
  const [newFileName, setNewFileName] = useState('');
  const [showAddFile, setShowAddFile] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Review & AI review state
  const [reviewGrade, setReviewGrade] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiFeedback, setAiFeedback] = useState<{
    verdict: string;
    comments: string;
    scoreHint: string;
  } | null>(null);

  const subjectOptions = useMemo(
    () => [
      { value: 'general', label: 'Общий проект' },
      ...subjects.map((s) => ({ value: s.id, label: `[${s.tag}] ${s.name}` })),
    ],
    [subjects]
  );

  const visibleCourseworks = useMemo(() => {
    if (!isAdmin) {
      return courseworks.filter((cw) => cw.studentId === currentAccount.id);
    }
    if (studentFilter === 'all') return courseworks;
    return courseworks.filter((cw) => cw.studentId === studentFilter);
  }, [courseworks, currentAccount.id, isAdmin, studentFilter]);

  const activeProject = useMemo(
    () => (activeId ? courseworks.find((cw) => cw.id === activeId) || null : null),
    [activeId, courseworks]
  );

  const openProjectEditor = (proj: CourseworkProject) => {
    setActiveId(proj.id);
    setDraft(structuredClone(proj));
    setActiveFileIdx(0);
    setSaveNotice(null);
    setSaveError(null);
    setAiFeedback(null);
    setConfirmDeleteId(null);
    setReviewGrade(proj.grade || '');
    setReviewComment(proj.teacherComment || '');
  };

  const handleLanguageChange = (lang: string) => {
    setNewLanguage(lang);
    const tpl = LANGUAGE_TEMPLATES[lang];
    if (tpl) {
      setNewEntryFile(tpl.entry);
      setNewInitialCode(tpl.code);
    }
  };

  const handleCreateSubmit = async () => {
    if (!newTitle.trim() || createBusy) return;
    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await onCreateCoursework({
        subjectId: newSubjectId || 'general',
        title: newTitle.trim(),
        description: newDescription.trim(),
        language: newLanguage,
        entryFile: newEntryFile.trim() || 'main.py',
        initialCode: newInitialCode,
      });
      setNewTitle('');
      setNewDescription('');
      setShowCreate(false);
      openProjectEditor(created);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Ошибка создания курсовой');
    } finally {
      setCreateBusy(false);
    }
  };

  const currentFile: CourseworkFile | undefined =
    draft?.files[activeFileIdx] || draft?.files[0];

  const updateCurrentFile = (patch: Partial<CourseworkFile>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      files: draft.files.map((f, idx) => (idx === activeFileIdx ? { ...f, ...patch } : f)),
    });
    setSaveNotice(null);
  };

  const handleAddFile = () => {
    if (!draft) return;
    const clean = newFileName.trim();
    if (!clean) return;
    if (draft.files.length >= 30) {
      setSaveError('Максимум 30 файлов в одном курсовом проекте.');
      return;
    }
    const ext = clean.split('.').pop()?.toLowerCase() || '';
    const inferredLang =
      ext === 'py'
        ? 'python'
        : ext === 'c' || ext === 'h'
          ? 'c'
          : ext === 'cpp' || ext === 'hpp'
            ? 'cpp'
            : ext === 'sh'
              ? 'bash'
              : ext === 'ts'
                ? 'typescript'
                : ext === 'js'
                  ? 'javascript'
                  : draft.language || 'text';
    const nextFiles: CourseworkFile[] = [
      ...draft.files,
      {
        id: `file-${Date.now().toString(36)}`,
        filename: clean.slice(0, 80),
        language: inferredLang,
        code: '',
      },
    ];
    setDraft({ ...draft, files: nextFiles });
    setActiveFileIdx(nextFiles.length - 1);
    setNewFileName('');
    setShowAddFile(false);
    setSaveNotice(null);
  };

  const handleRemoveFile = (idx: number) => {
    if (!draft || draft.files.length <= 1) return;
    const nextFiles = draft.files.filter((_, i) => i !== idx);
    const nextEntry = nextFiles.some((f) => f.filename === draft.entryFile)
      ? draft.entryFile
      : nextFiles[0].filename;
    setDraft({ ...draft, files: nextFiles, entryFile: nextEntry });
    setActiveFileIdx(Math.max(0, Math.min(idx, nextFiles.length - 1)));
    setSaveNotice(null);
  };

  const handleSave = async (nextStatus?: CourseworkStatus) => {
    if (!draft || saveBusy) return;
    setSaveBusy(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const updated: CourseworkProject = {
        ...draft,
        status: nextStatus || draft.status,
      };
      await onSaveCoursework(updated);
      setDraft(updated);
      setSaveNotice(
        nextStatus === 'submitted'
          ? '[OK] Проект сохранён и отправлен на проверку.'
          : '[OK] Код и заметки сохранены в базе данных.'
      );
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Ошибка сохранения курсовой');
    } finally {
      setSaveBusy(false);
    }
  };

  const handleSubmitReview = async (status: CourseworkStatus) => {
    if (!draft || !onReviewCoursework || reviewBusy) return;
    setReviewBusy(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      await onReviewCoursework(draft.id, {
        status,
        teacherComment: reviewComment.trim(),
        grade: reviewGrade.trim(),
      });
      setDraft({
        ...draft,
        status,
        teacherComment: reviewComment.trim(),
        grade: reviewGrade.trim(),
      });
      setSaveNotice('[OK] Оценка и отзыв преподавателя сохранены.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Ошибка сохранения оценки');
    } finally {
      setReviewBusy(false);
    }
  };

  const handleRunAiReview = async () => {
    if (!draft || !onAiReviewCoursework || aiBusy) return;
    setAiBusy(true);
    setSaveError(null);
    try {
      const res = await onAiReviewCoursework(draft);
      setAiFeedback(res);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Ошибка ИИ-проверки');
    } finally {
      setAiBusy(false);
    }
  };

  const handleDownloadFile = (file: CourseworkFile) => {
    const blob = new Blob([file.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const getAccountName = (studentId: string) =>
    accounts.find((a) => a.id === studentId)?.name || 'Ученик';

  const getCourseLabel = (subjectId: string) => {
    if (!subjectId || subjectId === 'general') return '[ОБЩ] Общий проект';
    const found = subjects.find((s) => s.id === subjectId);
    if (!found) return `[${getSubjectTag(subjectId, subjects)}]`;
    return `[${found.tag}] ${found.name}`;
  };

  // ==================== PROJECT EDITOR VIEW ====================
  if (draft && activeProject) {
    const isLockedForStudent = draft.status === 'reviewed';
    const ownerName = getAccountName(draft.studentId);
    const canEditCode =
      !isLockedForStudent && (draft.studentId === currentAccount.id || isAdmin);

    return (
      <div className="space-y-4 font-mono text-xs sm:text-[13px] leading-relaxed">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setActiveId(null);
              setDraft(null);
            }}
            className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
          >
            &lt;- К списку курсовых
          </button>
          <div className="flex items-center gap-2 text-slate-400">
            <span>Ученик: <span className="text-emerald-400 font-bold">{ownerName}</span></span>
            <span>/</span>
            <span className="text-amber-300">[{getStatusLabel(draft.status)}]</span>
            {draft.grade && <span className="text-emerald-300">[Оценка: {draft.grade}]</span>}
          </div>
        </div>

        <div>
          <AsciiBoxTop title={`КУРСОВОЙ ПРОЕКТ: ${draft.title}`} tone="cyan" variant="double" />
          <div className="bg-black py-1.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
              <span>Курс: {getCourseLabel(draft.subjectId)} / Язык: {draft.language}</span>
              <span>Точка входа: {draft.entryFile}</span>
            </div>

            {isLockedForStudent && (
              <div className="text-emerald-400 text-xs">
                [OK] Проект проверен и зафиксирован. При необходимости нового варианта создайте новый проект.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <div className="text-slate-400">Название проекта:</div>
                <AsciiInput
                  value={draft.title}
                  disabled={!canEditCode}
                  onChange={(v) => setDraft({ ...draft, title: v })}
                  placeholder="Название проекта..."
                />
              </div>
              <div className="space-y-1">
                <div className="text-slate-400">Привязка к курсу:</div>
                <AsciiSelect
                  value={draft.subjectId}
                  disabled={!canEditCode}
                  options={subjectOptions}
                  onChange={(v) => setDraft({ ...draft, subjectId: v })}
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-slate-400">Описание и цель курсовой работы:</div>
              <AsciiTextarea
                rows={2}
                value={draft.description}
                disabled={!canEditCode}
                onChange={(v) => setDraft({ ...draft, description: v })}
                placeholder="Кратко опишите задачу, архитектуру и как запускать проект..."
                tone="cyan"
              />
            </div>
          </div>
          <AsciiBoxBottom tone="cyan" variant="double" />
        </div>

        {/* Code Files Workspace */}
        <div>
          <AsciiBoxTop
            title={`ИСХОДНЫЙ КОД (${draft.files.length} файл.)`}
            tone="emerald"
            variant="single"
          />
          <div className="bg-black py-1.5 space-y-2">
            {/* File Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {draft.files.map((file, idx) => {
                const isActive = idx === activeFileIdx;
                return (
                  <div key={file.id} className="flex items-center">
                    <button
                      type="button"
                      onClick={() => setActiveFileIdx(idx)}
                      className={`px-2 py-0.5 text-xs font-bold cursor-pointer ${
                        isActive
                          ? 'bg-emerald-400 text-black'
                          : 'bg-[#070b10] text-slate-300 hover:bg-cyan-400 hover:text-black'
                      }`}
                    >
                      [{file.filename}{file.filename === draft.entryFile ? '*' : ''}]
                    </button>
                    {canEditCode && draft.files.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(idx)}
                        title="Удалить файл"
                        className="px-1 text-xs text-slate-500 hover:text-rose-400 cursor-pointer"
                      >
                        [x]
                      </button>
                    )}
                  </div>
                );
              })}

              {canEditCode && (
                <button
                  type="button"
                  onClick={() => setShowAddFile((v) => !v)}
                  className="bg-purple-400 text-black font-bold px-2 py-0.5 text-xs hover:bg-purple-300 cursor-pointer"
                >
                  [ + Файл ]
                </button>
              )}
            </div>

            {showAddFile && canEditCode && (
              <div className="flex flex-wrap items-center gap-2 bg-[#070b10] p-2">
                <AsciiInput
                  value={newFileName}
                  onChange={setNewFileName}
                  onSubmit={handleAddFile}
                  placeholder="Например: utils.py или sensor.c"
                  tone="purple"
                />
                <button
                  type="button"
                  onClick={handleAddFile}
                  className="bg-purple-400 text-black font-bold px-2 py-1 hover:bg-purple-300 cursor-pointer"
                >
                  [ Добавить ]
                </button>
              </div>
            )}

            {currentFile && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate-400">Файл:</span>
                    <AsciiInput
                      value={currentFile.filename}
                      disabled={!canEditCode}
                      widthClass="w-[24ch]"
                      onChange={(nextName) => {
                        const prevName = currentFile.filename;
                        setDraft({
                          ...draft,
                          entryFile: draft.entryFile === prevName ? nextName : draft.entryFile,
                          files: draft.files.map((f, idx) =>
                            idx === activeFileIdx ? { ...f, filename: nextName } : f
                          ),
                        });
                      }}
                      placeholder="Имя файла"
                    />
                    <AsciiInput
                      value={currentFile.language}
                      disabled={!canEditCode}
                      widthClass="w-[15ch]"
                      onChange={(lang) => updateCurrentFile({ language: lang })}
                      placeholder="Язык"
                    />
                    {canEditCode && draft.entryFile !== currentFile.filename && (
                      <button
                        type="button"
                        onClick={() => setDraft({ ...draft, entryFile: currentFile.filename })}
                        className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
                      >
                        [ Сделать главным ]
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-slate-400">
                    <span>
                      строк: {currentFile.code.split('\n').length} / симв: {currentFile.code.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDownloadFile(currentFile)}
                      className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
                    >
                      [ Скачать ]
                    </button>
                  </div>
                </div>

                {/* Code Block Frame preserved intentionally for source code editor */}
                <AsciiTextarea
                  rows={14}
                  codeFrame={true}
                  filename={currentFile.filename}
                  language={currentFile.language}
                  onTabIndent={true}
                  value={currentFile.code}
                  disabled={!canEditCode}
                  onChange={(code) => updateCurrentFile({ code })}
                  placeholder="// Введите программный код курсового проекта..."
                />
              </div>
            )}

            <div className="space-y-1">
              <div className="text-slate-400">Комментарий ученика к коду:</div>
              <AsciiTextarea
                rows={2}
                value={draft.studentNotes}
                disabled={!canEditCode}
                onChange={(v) => setDraft({ ...draft, studentNotes: v })}
                placeholder="Что уже реализовано, какие есть вопросы к преподавателю..."
                tone="emerald"
              />
            </div>

            {saveError && <div className="text-rose-400">[!] {saveError}</div>}
            {saveNotice && <div className="text-emerald-400">{saveNotice}</div>}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {canEditCode && (
                  <>
                    <button
                      type="button"
                      disabled={saveBusy}
                      onClick={() => void handleSave('in_progress')}
                      className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
                    >
                      [ {saveBusy ? 'Сохранение...' : 'Сохранить код'} ]
                    </button>
                    <button
                      type="button"
                      disabled={saveBusy}
                      onClick={() => void handleSave('submitted')}
                      className="bg-cyan-400 text-black font-bold px-2.5 py-1 hover:bg-cyan-300 disabled:opacity-40 cursor-pointer"
                    >
                      [ Отправить на проверку ]
                    </button>
                  </>
                )}

                {onAiReviewCoursework && (
                  <button
                    type="button"
                    disabled={aiBusy}
                    onClick={() => void handleRunAiReview()}
                    className="bg-purple-400 text-black font-bold px-2.5 py-1 hover:bg-purple-300 disabled:opacity-40 cursor-pointer"
                  >
                    {aiBusy ? (
                      <span className="inline-flex items-center gap-1">
                        <AsciiSpinner /> Анализ кода...
                      </span>
                    ) : (
                      '[ ИИ-ревью кода ]'
                    )}
                  </button>
                )}
              </div>

              {(isAdmin || draft.studentId === currentAccount.id) && (
                <div>
                  {confirmDeleteId === draft.id ? (
                    <div className="flex items-center gap-1.5">
                      <span className="text-rose-400">Удалить проект?</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteCoursework(draft.id);
                          setActiveId(null);
                          setDraft(null);
                        }}
                        className="bg-rose-400 text-black font-bold px-2 py-0.5 hover:bg-rose-300 cursor-pointer"
                      >
                        [ Да, удалить ]
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="text-slate-400 px-2 py-0.5 hover:text-slate-200 cursor-pointer"
                      >
                        [ Отмена ]
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(draft.id)}
                      className="text-rose-400 hover:bg-rose-400 hover:text-black px-2 py-1 cursor-pointer"
                    >
                      [ x Удалить курсовую ]
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
          <AsciiBoxBottom tone="emerald" variant="single" />
        </div>

        {/* AI Review Result */}
        {aiFeedback && (
          <div>
            <AsciiBoxTop title="ИИ-РЕВЬЮ КУРСОВОГО ПРОЕКТА" tone="purple" variant="single" />
            <div className="bg-black py-1.5 space-y-1.5 text-slate-200">
              <div className="text-purple-300 font-bold">Вывод: {aiFeedback.verdict}</div>
              {aiFeedback.scoreHint && (
                <div className="text-amber-300">Рекомендация: {aiFeedback.scoreHint}</div>
              )}
              <div className="whitespace-pre-wrap text-slate-300">{aiFeedback.comments}</div>
            </div>
            <AsciiBoxBottom tone="purple" variant="single" />
          </div>
        )}

        {/* Teacher Review */}
        {(isAdmin || draft.teacherComment || draft.grade) && (
          <div>
            <AsciiBoxTop title="ПРОВЕРКА ПРЕПОДАВАТЕЛЯ" tone="amber" variant="single" />
            <div className="bg-black py-1.5 space-y-2">
              {isAdmin && onReviewCoursework ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <div className="text-slate-400">Оценка / статус зачёта:</div>
                      <AsciiInput
                        value={reviewGrade}
                        onChange={setReviewGrade}
                        placeholder="Например: 5 (Отлично) или Зачёт"
                        tone="amber"
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="text-slate-400">Замечания и отзыв:</div>
                    <AsciiTextarea
                      rows={3}
                      value={reviewComment}
                      onChange={setReviewComment}
                      placeholder="Разбор сильных сторон и рекомендации по доработке..."
                      tone="amber"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={reviewBusy}
                      onClick={() => void handleSubmitReview('in_progress')}
                      className="bg-amber-300 text-black font-bold px-2 py-1 hover:bg-amber-400 disabled:opacity-40 cursor-pointer"
                    >
                      [ Вернуть на доработку ]
                    </button>
                    <button
                      type="button"
                      disabled={reviewBusy}
                      onClick={() => void handleSubmitReview('reviewed')}
                      className="bg-emerald-400 text-black font-bold px-2 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
                    >
                      [ Утвердить оценку (Проверено) ]
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-1">
                  {draft.grade && (
                    <div className="text-emerald-400 font-bold">Оценка: {draft.grade}</div>
                  )}
                  {draft.teacherComment && (
                    <div className="text-slate-200 whitespace-pre-wrap">
                      Комментарий: {draft.teacherComment}
                    </div>
                  )}
                </div>
              )}
            </div>
            <AsciiBoxBottom tone="amber" variant="single" />
          </div>
        )}
      </div>
    );
  }

  // ==================== COURSEWORK LIST VIEW ====================
  return (
    <div className="space-y-4 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={onBack}
          className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
        >
          &lt;- Назад к предметам
        </button>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="bg-emerald-400 text-black font-bold px-2 py-0.5 hover:bg-emerald-300 cursor-pointer"
        >
          [ {showCreate ? 'Скрыть форму' : '+ Новая курсовая'} ]
        </button>
      </div>

      <div>
        <AsciiBoxTop title="КУРСОВЫЕ ПРОЕКТЫ С КОДОМ" tone="cyan" variant="double" />
        <div className="bg-black py-1.5 space-y-2">
          <div className="text-slate-300">
            Хранение исходного кода, многофайловых проектов и отзывов для каждого ученика.
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-slate-400">Ученик:</span>
              <button
                type="button"
                onClick={() => setStudentFilter('all')}
                className={`px-1.5 py-0.5 cursor-pointer ${
                  studentFilter === 'all'
                    ? 'bg-cyan-400 text-black font-bold'
                    : 'text-slate-300 hover:bg-cyan-400 hover:text-black'
                }`}
              >
                {studentFilter === 'all' ? '(o) ' : '( ) '}Все ({courseworks.length})
              </button>
              {accounts.map((acc) => {
                const count = courseworks.filter((cw) => cw.studentId === acc.id).length;
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => setStudentFilter(acc.id)}
                    className={`px-1.5 py-0.5 cursor-pointer ${
                      studentFilter === acc.id
                        ? 'bg-emerald-400 text-black font-bold'
                        : 'text-slate-300 hover:bg-emerald-400 hover:text-black'
                    }`}
                  >
                    {studentFilter === acc.id ? '(o) ' : '( ) '}
                    {acc.name} ({count})
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      {showCreate && (
        <div>
          <AsciiBoxTop title="НОВЫЙ КУРСОВОЙ ПРОЕКТ" tone="purple" variant="single" />
          <div className="bg-black py-1.5 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <div className="text-slate-400">Название курсовой:</div>
                <AsciiInput
                  value={newTitle}
                  onChange={setNewTitle}
                  placeholder="Например: Сетевой сканер портов"
                  tone="purple"
                />
              </div>
              <div className="space-y-1">
                <div className="text-slate-400">Курс обучения:</div>
                <AsciiSelect
                  value={newSubjectId}
                  options={subjectOptions}
                  onChange={setNewSubjectId}
                />
              </div>
              <div className="space-y-1">
                <div className="text-slate-400">Язык программирования:</div>
                <AsciiSelect
                  value={newLanguage}
                  options={LANGUAGE_OPTIONS}
                  onChange={handleLanguageChange}
                />
              </div>
              <div className="space-y-1">
                <div className="text-slate-400">Главный файл:</div>
                <AsciiInput
                  value={newEntryFile}
                  onChange={setNewEntryFile}
                  placeholder="main.py"
                  tone="cyan"
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-slate-400">Описание задачи:</div>
              <AsciiTextarea
                rows={2}
                value={newDescription}
                onChange={setNewDescription}
                placeholder="Что делает программа, входные и выходные данные..."
                tone="purple"
              />
            </div>

            <div className="space-y-1">
              <div className="text-slate-400">Начальный код ({newEntryFile}):</div>
              <AsciiTextarea
                rows={6}
                codeFrame={true}
                filename={newEntryFile || 'main'}
                language={newLanguage}
                onTabIndent={true}
                value={newInitialCode}
                onChange={setNewInitialCode}
                placeholder="// Начальный код..."
              />
            </div>

            {createError && <div className="text-rose-400">[!] {createError}</div>}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={createBusy || newTitle.trim().length < 2}
                onClick={() => void handleCreateSubmit()}
                className="bg-purple-400 text-black font-bold px-2.5 py-1 hover:bg-purple-300 disabled:opacity-40 cursor-pointer"
              >
                [ {createBusy ? 'Создание...' : 'Создать курсовую'} ]
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-slate-400 px-2 py-1 hover:text-slate-200 cursor-pointer"
              >
                [ Отмена ]
              </button>
            </div>
          </div>
          <AsciiBoxBottom tone="purple" variant="single" />
        </div>
      )}

      <div>
        <AsciiBoxTop title={`СПИСОК ПРОЕКТОВ (${visibleCourseworks.length})`} tone="emerald" variant="single" />
        {loading ? (
          <div className="bg-black py-3 text-cyan-300">
            <AsciiSpinner /> Загрузка курсовых из базы данных...
          </div>
        ) : visibleCourseworks.length === 0 ? (
          <div className="bg-black py-3 text-slate-400 space-y-1">
            <div>Курсовых проектов пока нет.</div>
            <div>Нажмите [ + Новая курсовая ], чтобы создать первый проект.</div>
          </div>
        ) : (
          <div className="bg-black space-y-0.5">
            {visibleCourseworks.map((cw, idx) => (
              <button
                key={cw.id}
                type="button"
                onClick={() => openProjectEditor(cw)}
                className="w-full text-left px-2 py-1.5 flex flex-wrap items-center justify-between gap-2 text-slate-200 hover:bg-[#0c141d] cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-cyan-400 tabular-nums shrink-0">{idx + 1}.</span>
                  <span className="text-amber-300 shrink-0">
                    [{cw.subjectId === 'general' ? 'ОБЩ' : getSubjectTag(cw.subjectId, subjects)}]
                  </span>
                  <span className="font-bold truncate">{cw.title}</span>
                  {isAdmin && (
                    <span className="text-emerald-400 text-[11px] shrink-0">
                      ({getAccountName(cw.studentId)})
                    </span>
                  )}
                </span>
                <span className="flex items-center gap-2 text-[11px] shrink-0">
                  <span className="text-slate-400">[{cw.language}]</span>
                  <span className="text-slate-400">[файлов: {cw.files.length}]</span>
                  <span
                    className={
                      cw.status === 'reviewed'
                        ? 'text-emerald-400 font-bold'
                        : cw.status === 'submitted'
                          ? 'text-cyan-300 font-bold'
                          : 'text-amber-300'
                    }
                  >
                    [{getStatusLabel(cw.status)}
                    {cw.grade ? `: ${cw.grade}` : ''}]
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
        <AsciiBoxBottom tone="emerald" variant="single" />
      </div>
    </div>
  );
}
