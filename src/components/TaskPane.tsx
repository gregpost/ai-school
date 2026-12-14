import { useState, type KeyboardEvent } from 'react';
import { DEFAULT_SUBJECTS, getSubjectName, getSubjectTag } from '../subjects';
import { getTaskProgress, isTaskGenerated } from '../treeCatalog';
import type { PracticeTask, SubjectDefinition } from '../types';
import { AsciiBoxBottom, AsciiBoxTop, AsciiDivider, AsciiSpinner } from './AsciiBox';
import { CodeBlock } from './CodeBlock';

interface TaskPaneProps {
  task: PracticeTask;
  subjects?: SubjectDefinition[];
  isBusy: boolean;
  isMaterializing?: boolean;
  materializeError?: string | null;
  onRetryMaterialize?: () => void;
  onBackToConsole: () => void;
  onSubmitSolution: (task: PracticeTask, answer: string) => Promise<void>;
}

export function TaskPane({
  task,
  subjects = DEFAULT_SUBJECTS,
  isBusy,
  isMaterializing = false,
  materializeError = null,
  onRetryMaterialize,
  onBackToConsole,
  onSubmitSolution,
}: TaskPaneProps) {
  const [answer, setAnswer] = useState('');

  const latestAttempt = task.attempts.length > 0 ? task.attempts[task.attempts.length - 1] : null;
  const previousAttempts = task.attempts.slice(0, -1).reverse();

  const handleSubmit = async () => {
    if (!answer.trim() || isBusy) return;
    await onSubmitSolution(task, answer);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  };

  const typeTitle =
    task.taskType === 'fill_code'
      ? 'ДОПИСАТЬ КОД (___TODO___)'
      : 'УГАДАТЬ ВЫВОД ПРОГРАММЫ (stdout)';
  const progress = getTaskProgress(task);
  const generated = isTaskGenerated(task);
  const subjectName = getSubjectName(task.subject, subjects);
  const subjectTag = getSubjectTag(task.subject, subjects);

  return (
    <div className="space-y-4 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={onBackToConsole}
          className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer whitespace-nowrap"
        >
          &lt;- К меню темы
        </button>
        <div className="text-slate-400 flex flex-wrap items-center gap-2">
          <span className="text-cyan-300 font-bold">[{subjectTag}]</span>
          <span className={progress.badgeColorClass}>[{progress.label}]</span>
          <span>| попыток:</span>
          <span className="tabular-nums">{task.attempts.length}</span>
        </div>
      </div>

      {/* Box Header */}
      <div>
        <AsciiBoxTop
          title={`ПРАКТИЧЕСКАЯ ЗАДАЧА | ${subjectName.toUpperCase()}`}
          tone="purple"
          variant="double"
        />
        <div className="bg-black px-2 py-2 space-y-1">
          <div className="text-xs text-cyan-300">
            <span className="text-purple-400 select-none mr-1.5">|</span>
            {typeTitle} | {subjectName}
            {task.language ? ` | ${task.language}` : ''} | сложность: {task.difficulty}
          </div>
          <h1 className="text-sm sm:text-base font-bold text-slate-100">
            <span className="text-purple-400 select-none mr-1.5">|</span>
            {task.title}
          </h1>
          {task.prompt && (
            <p className="text-slate-300 whitespace-pre-line">
              <span className="text-purple-400 select-none mr-1.5">|</span>
              {task.prompt}
            </p>
          )}
        </div>
        <AsciiBoxBottom tone="purple" variant="double" />
      </div>

      {isMaterializing ? (
        <div>
          <AsciiBoxTop title="ГЕНЕРАЦИЯ ЗАДАЧИ" tone="amber" variant="single" />
          <div className="bg-black px-2 py-2 text-amber-300 space-y-1">
            <div>
              <span className="select-none mr-1.5">|</span>
              <AsciiSpinner />
              Первое открытие задачи -- нейросеть готовит условие и код...
            </div>
            <div className="text-slate-400 text-xs">
              | После сохранения задача будет открываться мгновенно.
            </div>
          </div>
          <AsciiBoxBottom tone="amber" variant="single" />
        </div>
      ) : !generated ? (
        <div>
          <AsciiBoxTop title="ЗАДАЧА НЕ СГЕНЕРИРОВАНА" tone="rose" variant="single" />
          <div className="bg-black px-2 py-2 space-y-2">
            <div className="text-rose-400">
              | [!] {materializeError || 'Условие задачи ещё не сгенерировано.'}
            </div>
            {onRetryMaterialize && (
              <button
                type="button"
                disabled={isBusy}
                onClick={onRetryMaterialize}
                className="bg-purple-400 text-black font-bold px-2 py-0.5 hover:bg-purple-300 disabled:opacity-40 cursor-pointer"
              >
                [ Сгенерировать задачу ]
              </button>
            )}
          </div>
          <AsciiBoxBottom tone="rose" variant="single" />
        </div>
      ) : (
        <>
          {/* Code Snippet */}
          <CodeBlock
            code={task.codeSnippet}
            filename={`challenge.${
              task.language === 'python'
                ? 'py'
                : task.language === 'javascript'
                  ? 'js'
                  : task.language === 'c'
                    ? 'c'
                    : task.language === 'cpp'
                      ? 'cpp'
                      : 'sh'
            }`}
            language={task.language || 'bash'}
            highlightTodo={task.taskType === 'fill_code'}
          />

          {/* Inline Console Solution Prompt */}
          <div>
            <AsciiBoxTop title="ВАШЕ РЕШЕНИЕ" tone="emerald" variant="single" />
            <div className="bg-black px-2 py-2 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="solution-editor" className="text-emerald-400 font-bold">
                  | {task.taskType === 'fill_code'
                    ? 'Введите недостающий код вместо ___TODO___:'
                    : 'Введите ожидаемый вывод программы:'}
                </label>
              </div>
              <div className="flex items-start gap-1.5">
                <span className="text-emerald-400 font-bold select-none shrink-0">&gt;</span>
                <textarea
                  id="solution-editor"
                  rows={4}
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={
                    task.taskType === 'fill_code'
                      ? 'Например: sort | uniq -c | sort -rn'
                      : 'Напишите точный вывод программы...'
                  }
                  className="w-full bg-[#070b10] focus:outline-none p-2 text-emerald-300 placeholder:text-slate-600 font-mono leading-relaxed resize-y caret-emerald-400"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-500">| Тема: {task.topic}</span>
                <button
                  type="button"
                  disabled={isBusy || !answer.trim()}
                  onClick={handleSubmit}
                  className="bg-emerald-400 text-black font-bold px-2 py-0.5 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  [ {isBusy ? 'Проверка ответа...' : 'Отправить на проверку'} ]
                </button>
              </div>
            </div>
            <AsciiBoxBottom tone="emerald" variant="single" />
          </div>

          {/* Latest Attempt Verdict & Hints */}
          {latestAttempt && (
            <div>
              <AsciiBoxTop
                title={latestAttempt.isCorrect ? 'РЕЗУЛЬТАТ: ВЕРНО' : 'РЕЗУЛЬТАТ: ОШИБКА'}
                tone={latestAttempt.isCorrect ? 'emerald' : 'rose'}
                variant="single"
              />
              <div className="bg-black px-2 py-2 space-y-2">
                <div className={`font-bold ${latestAttempt.isCorrect ? 'text-emerald-400' : 'text-rose-400'}`}>
                  | {latestAttempt.isCorrect ? '[+]' : '[!]'} {latestAttempt.verdict}
                </div>
                <p className="text-slate-200 whitespace-pre-line">
                  <span className="select-none text-slate-500 mr-1.5">|</span>
                  {latestAttempt.explanation}
                </p>
                {!latestAttempt.isCorrect && latestAttempt.hints.length > 0 && (
                  <div className="pt-1 space-y-1">
                    <AsciiDivider tone="slate" />
                    <div className="text-amber-300 font-bold">* Подсказки нейросети:</div>
                    {latestAttempt.hints.map((hint, i) => (
                      <div key={i} className="text-amber-200 pl-2">
                        <span className="text-amber-400 tabular-nums mr-1.5">[{i + 1}]</span>
                        <span>{hint}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <AsciiBoxBottom
                tone={latestAttempt.isCorrect ? 'emerald' : 'rose'}
                variant="single"
              />
            </div>
          )}

          {/* History */}
          {previousAttempts.length > 0 && (
            <details className="bg-black text-xs">
              <summary className="cursor-pointer text-slate-400 hover:text-slate-200 select-none">
                +-- Предыдущие попытки ({previousAttempts.length})
              </summary>
              <div className="mt-1.5 pl-2 space-y-2">
                {previousAttempts.map((att) => (
                  <div key={att.id} className="pt-1 space-y-0.5">
                    <div className="flex items-center justify-between text-slate-400">
                      <span className={att.isCorrect ? 'text-emerald-400' : 'text-rose-400'}>
                        {att.isCorrect ? '[+]' : '[!]'} {att.verdict}
                      </span>
                      <span className="tabular-nums">
                        {new Date(att.createdAt).toLocaleTimeString('ru-RU')}
                      </span>
                    </div>
                    <pre className="text-slate-300 whitespace-pre-wrap break-all">| {att.answer}</pre>
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
