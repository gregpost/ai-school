import { useState } from 'react';
import { isTaskGenerated } from '../treeCatalog';
import type { PracticeTask, SubjectDefinition } from '../types';
import { AsciiBoxBottom, AsciiBoxTop, AsciiDivider, AsciiSpinner } from './AsciiBox';
import { AsciiTextarea } from './AsciiField';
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

  const generated = isTaskGenerated(task);

  return (
    <div className="space-y-5 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={onBackToConsole}
          className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1.5 py-0.5 cursor-pointer whitespace-nowrap"
        >
          &lt;- К меню темы
        </button>
      </div>

      <div className="space-y-1.5">
        <h1 className="text-sm sm:text-base font-bold text-slate-100">
          {task.title}
        </h1>
        {task.prompt && (
          <p className="text-slate-300 whitespace-pre-line">
            {task.prompt}
          </p>
        )}
      </div>

      {isMaterializing ? (
        <div className="text-amber-300 space-y-1">
          <div>
            <AsciiSpinner />
            Первое открытие задачи -- нейросеть готовит условие и код...
          </div>
        </div>
      ) : !generated ? (
        <div className="space-y-2">
          <div className="text-rose-400">
            [!] {materializeError || 'Условие задачи ещё не сгенерировано.'}
          </div>
          {onRetryMaterialize && (
            <button
              type="button"
              disabled={isBusy}
              onClick={onRetryMaterialize}
              className="bg-purple-400 text-black font-bold px-2.5 py-1 hover:bg-purple-300 disabled:opacity-40 cursor-pointer"
            >
              [ Сгенерировать задачу ]
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Code Snippet (keeps ASCII frame) */}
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

          {/* Console ASCII Solution Editor */}
          <div className="space-y-2">
            <div className="text-emerald-400 font-bold text-xs">
              {task.taskType === 'fill_code'
                ? 'Введите недостающий код вместо ___TODO___:'
                : 'Введите ожидаемый вывод программы:'}
            </div>
            <AsciiTextarea
              id="solution-editor"
              rows={4}
              value={answer}
              onChange={setAnswer}
              onSubmit={() => void handleSubmit()}
              codeFrame={task.taskType === 'fill_code'}
              filename={task.taskType === 'fill_code' ? 'solution' : undefined}
              language={task.taskType === 'fill_code' ? task.language || 'bash' : undefined}
              onTabIndent={task.taskType === 'fill_code'}
              placeholder={
                task.taskType === 'fill_code'
                  ? 'Например: sort | uniq -c | sort -rn'
                  : 'Напишите точный вывод программы...'
              }
              tone="emerald"
            />
            <div className="flex items-center justify-end">
              <button
                type="button"
                disabled={isBusy || !answer.trim()}
                onClick={handleSubmit}
                className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                [ {isBusy ? 'Проверка ответа...' : 'Отправить на проверку'} ]
              </button>
            </div>
          </div>

          {latestAttempt && (
            <div className="space-y-2">
              <AsciiBoxTop
                title={latestAttempt.isCorrect ? 'РЕЗУЛЬТАТ: ВЕРНО' : 'РЕЗУЛЬТАТ: ОШИБКА'}
                tone={latestAttempt.isCorrect ? 'emerald' : 'rose'}
                variant="single"
              />
              <div className={`font-bold ${latestAttempt.isCorrect ? 'text-emerald-400' : 'text-rose-400'}`}>
                {latestAttempt.isCorrect ? '[+]' : '[!]'} {latestAttempt.verdict}
              </div>
              <p className="text-slate-200 whitespace-pre-line">
                {latestAttempt.explanation}
              </p>
              {!latestAttempt.isCorrect && latestAttempt.hints.length > 0 && (
                <div className="pt-1 space-y-1">
                  <AsciiDivider tone="slate" />
                  <div className="text-amber-300 font-bold">* Подсказки:</div>
                  {latestAttempt.hints.map((hint, i) => (
                    <div key={i} className="text-amber-200 pl-2">
                      <span className="text-amber-400 tabular-nums mr-1.5">[{i + 1}]</span>
                      <span>{hint}</span>
                    </div>
                  ))}
                </div>
              )}
              <AsciiBoxBottom
                tone={latestAttempt.isCorrect ? 'emerald' : 'rose'}
                variant="single"
              />
            </div>
          )}

          {previousAttempts.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer text-slate-400 hover:text-slate-200 select-text px-1 py-0.5">
                Предыдущие попытки ({previousAttempts.length})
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
                    <pre className="text-slate-300 whitespace-pre-wrap break-all">{att.answer}</pre>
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
