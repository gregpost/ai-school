import { useCallback, useState, type FormEvent } from 'react';
import { useConsoleNav, useIsNavFocused } from '../hooks/useConsoleNav';
import type { LearnerMode, SubjectDraft, TaskDraft, TopicDraft } from '../types';
import { AsciiBoxBottom, AsciiBoxTop, AsciiDivider, AsciiSpinner } from './AsciiBox';
import { AsciiInput, AsciiTextarea } from './AsciiField';

export type DraftKind = 'subject' | 'topic' | 'task';
export type AnyDraft = SubjectDraft | TopicDraft | TaskDraft;

interface CourseDraftBuilderProps {
  kind: DraftKind;
  contextTitle: string;
  onPropose: (params: {
    requestText?: string;
    isStandard?: boolean;
    refinePrompt?: string;
    previousItems?: AnyDraft[];
    courseMode?: LearnerMode;
  }) => Promise<AnyDraft[]>;
  onApprove: (selectedItems: AnyDraft[]) => Promise<void>;
  onCancel: () => void;
}

export function CourseDraftBuilder({
  kind,
  contextTitle,
  onPropose,
  onApprove,
  onCancel,
}: CourseDraftBuilderProps) {
  const { focusedId, focusById } = useConsoleNav();

  const [courseMode, setCourseMode] = useState<LearnerMode>('pro');
  const [requestText, setRequestText] = useState('');
  const [refineText, setRefineText] = useState('');
  const [drafts, setDrafts] = useState<AnyDraft[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const labels =
    kind === 'subject'
      ? {
          boxTitle: `ДОБАВИТЬ ПРЕДМЕТЫ | ${contextTitle}`,
          placeholder:
            'Опишите текстом, что хотите изучать (например: основы сетей, веб-разработка на Python, Docker)...',
          proposeBtn: 'Подобрать предметы',
          standardBtn: 'Сформировать стандартный (базовый) курс',
          approveBtn: 'Утвердить и добавить предметы',
        }
      : kind === 'topic'
        ? {
            boxTitle: `ДОБАВИТЬ НОВЫЕ ТЕМЫ | ${contextTitle}`,
            placeholder:
              'Опишите текстом, какие темы добавить в курс (например: работа с файлами, словари и функции)...',
            proposeBtn: 'Предложить темы',
            standardBtn: 'Сформировать стандартный (базовый) курс',
            approveBtn: 'Утвердить и добавить темы',
          }
        : {
            boxTitle: `ДОБАВИТЬ ЗАДАЧИ | ${contextTitle}`,
            placeholder:
              'Опишите текстом, какие практические задачи нужны (например: задачи на циклы и фильтрацию)...',
            proposeBtn: 'Предложить задачи',
            standardBtn: 'Сформировать стандартный (базовый) курс',
            approveBtn: 'Утвердить и добавить задачи',
          };

  const runPropose = useCallback(
    async (opts: {
      requestText?: string;
      isStandard?: boolean;
      refinePrompt?: string;
      previousItems?: AnyDraft[];
    }) => {
      setLoading(true);
      setError(null);
      try {
        const items = await onPropose({
          ...opts,
          courseMode: kind === 'subject' ? courseMode : undefined,
        });
        setDrafts(items);
        setSelectedIds(new Set(items.map((item) => item.tempId)));
        if (items.length > 0) {
          window.requestAnimationFrame(() => {
            focusById(`builder-draft-${items[0].tempId}`);
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ошибка подбора вариантов');
      } finally {
        setLoading(false);
      }
    },
    [courseMode, focusById, kind, onPropose]
  );

  const handleRequestSubmit = (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!requestText.trim() || loading || approving) return;
    void runPropose({ requestText: requestText.trim(), isStandard: false });
  };

  const handleRefineSubmit = (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!refineText.trim() || loading || approving || drafts.length === 0) return;
    const text = refineText.trim();
    setRefineText('');
    void runPropose({
      requestText: requestText.trim() || undefined,
      refinePrompt: text,
      previousItems: drafts,
    });
  };

  const toggleSelect = useCallback((tempId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tempId)) next.delete(tempId);
      else next.add(tempId);
      return next;
    });
  }, []);

  const selectAll = useCallback(() => {
    setSelectedIds(new Set(drafts.map((d) => d.tempId)));
  }, [drafts]);

  const clearAll = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const handleApproveClick = useCallback(async () => {
    const chosen = drafts.filter((d) => selectedIds.has(d.tempId));
    if (chosen.length === 0 || approving) return;
    setApproving(true);
    setError(null);
    try {
      await onApprove(chosen);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить выбранное');
    } finally {
      setApproving(false);
    }
  }, [approving, drafts, onApprove, selectedIds]);

  const modeProFocused = useIsNavFocused('builder-mode-pro');
  const modeKidFocused = useIsNavFocused('builder-mode-kid');
  const proposeFocused = useIsNavFocused('builder-propose');
  const standardFocused = useIsNavFocused('builder-standard');
  const cancelFocused = useIsNavFocused('builder-cancel');
  const selectAllFocused = useIsNavFocused('builder-select-all');
  const clearAllFocused = useIsNavFocused('builder-clear-all');
  const refineBtnFocused = useIsNavFocused('builder-refine-btn');
  const approveBtnFocused = useIsNavFocused('builder-approve-btn');

  return (
    <div className="font-mono text-xs sm:text-[13px] pt-1">
      <AsciiBoxTop title={labels.boxTitle} tone="purple" variant="double" />

      <div className="bg-black py-1.5 space-y-2.5">
        <form onSubmit={handleRequestSubmit} className="space-y-2">
          {kind === 'subject' && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400 shrink-0">Тип курса (стиль):</span>
              <button
                type="button"
                data-nav-id="builder-mode-pro"
                data-nav-autofocus="true"
                disabled={loading || approving}
                onClick={() => setCourseMode('pro')}
                className={`px-1.5 py-0.5 font-bold cursor-pointer whitespace-nowrap ${
                  modeProFocused
                    ? 'bg-cyan-400 text-black'
                    : courseMode === 'pro'
                      ? 'bg-cyan-950/60 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {modeProFocused ? '>> ' : ''}
                {courseMode === 'pro' ? '(o) ' : '( ) '}Взрослый
                {modeProFocused ? ' <<' : ''}
              </button>
              <button
                type="button"
                data-nav-id="builder-mode-kid"
                disabled={loading || approving}
                onClick={() => setCourseMode('kid')}
                className={`px-1.5 py-0.5 font-bold cursor-pointer whitespace-nowrap ${
                  modeKidFocused
                    ? 'bg-cyan-400 text-black'
                    : courseMode === 'kid'
                      ? 'bg-amber-950/60 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {modeKidFocused ? '>> ' : ''}
                {courseMode === 'kid' ? '(o) ' : '( ) '}Ребенок
                {modeKidFocused ? ' <<' : ''}
              </button>
            </div>
          )}

          <AsciiTextarea
            navId="builder-request-input"
            rows={2}
            value={requestText}
            disabled={loading || approving}
            onChange={setRequestText}
            onSubmit={() => handleRequestSubmit()}
            placeholder={labels.placeholder}
            tone="purple"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              data-nav-id="builder-propose"
              disabled={loading || approving || !requestText.trim()}
              className={`font-bold px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                proposeFocused
                  ? 'bg-cyan-400 text-black'
                  : 'text-purple-300 hover:bg-purple-400 hover:text-black'
              }`}
            >
              {proposeFocused ? '>> ' : ''}
              [ {loading ? 'Подбор...' : labels.proposeBtn} ]
              {proposeFocused ? ' <<' : ''}
            </button>
            <button
              type="button"
              data-nav-id="builder-standard"
              disabled={loading || approving}
              onClick={() => void runPropose({ isStandard: true })}
              className={`font-bold px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                standardFocused
                  ? 'bg-cyan-400 text-black'
                  : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
              }`}
            >
              {standardFocused ? '>> ' : ''}
              [ {labels.standardBtn} ]
              {standardFocused ? ' <<' : ''}
            </button>
            <button
              type="button"
              data-nav-id="builder-cancel"
              disabled={loading || approving}
              onClick={onCancel}
              className={`px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                cancelFocused
                  ? 'bg-cyan-400 text-black font-bold'
                  : 'text-slate-400 hover:bg-slate-300 hover:text-black'
              }`}
            >
              {cancelFocused ? '>> ' : ''}
              [ Отмена ]
              {cancelFocused ? ' <<' : ''}
            </button>
          </div>
        </form>

        {loading && (
          <div className="text-amber-300">
            <AsciiSpinner />
            Нейросеть подбирает варианты...
          </div>
        )}

        {error && <div className="text-rose-400">[!] {error}</div>}

        {drafts.length > 0 && !loading && (
          <div className="space-y-2 pt-1">
            <AsciiDivider tone="slate" />

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-cyan-300">
                <span className="font-bold">
                  Предложенные варианты (отметьте нужные или доработайте):
                </span>
                <span className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    data-nav-id="builder-select-all"
                    onClick={selectAll}
                    className={`px-1 cursor-pointer ${
                      selectAllFocused
                        ? 'bg-cyan-400 text-black font-bold'
                        : 'text-emerald-400 hover:bg-emerald-400 hover:text-black'
                    }`}
                  >
                    [X] Все
                  </button>
                  <button
                    type="button"
                    data-nav-id="builder-clear-all"
                    onClick={clearAll}
                    className={`px-1 cursor-pointer ${
                      clearAllFocused
                        ? 'bg-cyan-400 text-black font-bold'
                        : 'text-slate-400 hover:bg-slate-300 hover:text-black'
                    }`}
                  >
                    [ ] Снять
                  </button>
                  <span className="text-slate-400 tabular-nums">
                    ({selectedIds.size}/{drafts.length})
                  </span>
                </span>
              </div>

              <div aria-label="Список предложенных вариантов" className="space-y-0.5">
                <AsciiBoxTop
                  title="Список для выбора ([Enter] / клик)"
                  tone="cyan"
                  variant="single"
                />
                {drafts.map((item, idx) => {
                  const checked = selectedIds.has(item.tempId);
                  const navId = `builder-draft-${item.tempId}`;
                  const isFocused = focusedId === navId;
                  const title =
                    'name' in item
                      ? `[${item.tag}] ${item.name}`
                      : item.title;
                  const meta =
                    'taskType' in item
                      ? `${item.taskType === 'fill_code' ? 'дописать код' : 'угадать вывод'} | ${item.difficulty}`
                      : 'mode' in item
                        ? item.mode === 'kid'
                          ? 'Ребенок'
                          : 'Взрослый'
                        : undefined;

                  return (
                    <button
                      key={item.tempId}
                      type="button"
                      data-nav-id={navId}
                      onClick={() => toggleSelect(item.tempId)}
                      className={`w-full text-left px-1.5 py-1 cursor-pointer focus-visible:outline-none ${
                        isFocused ? 'bg-[#0b1620]' : 'bg-black hover:bg-[#0d1c29]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="flex items-start gap-1.5 min-w-0 flex-1">
                          <span className="shrink-0 select-text font-bold">
                            {isFocused ? '>' : ' '}
                          </span>
                          <span
                            className={`shrink-0 font-bold select-text ${
                              checked ? 'text-emerald-400' : 'text-slate-500'
                            }`}
                          >
                            {checked ? '[X]' : '[ ]'}
                          </span>
                          <span className="text-slate-500 tabular-nums shrink-0">{idx + 1}.</span>
                          <span
                            className={`min-w-0 break-words ${
                              checked ? 'text-slate-100 font-bold' : 'text-slate-500'
                            }`}
                          >
                            {title}
                          </span>
                        </span>
                        {meta && (
                          <span className="text-[11px] text-purple-300 shrink-0 whitespace-nowrap">
                            [{meta}]
                          </span>
                        )}
                      </div>
                      {item.description && (
                        <div
                          className={`text-xs pl-10 pt-0.5 break-words ${
                            checked ? 'text-slate-400' : 'text-slate-600'
                          }`}
                        >
                          -- {item.description}
                        </div>
                      )}
                    </button>
                  );
                })}
                <AsciiBoxBottom tone="cyan" variant="single" />
              </div>
            </div>

            <form onSubmit={handleRefineSubmit} className="flex flex-col sm:flex-row sm:items-center gap-2">
              <AsciiInput
                navId="builder-refine-input"
                value={refineText}
                disabled={loading || approving}
                onChange={setRefineText}
                onSubmit={() => handleRefineSubmit()}
                placeholder="Доработка списка (например: сделай проще, добавь практику)..."
                tone="amber"
              />
              <button
                type="submit"
                data-nav-id="builder-refine-btn"
                disabled={loading || approving || !refineText.trim()}
                className={`font-bold px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 text-left ${
                  refineBtnFocused
                    ? 'bg-cyan-400 text-black'
                    : 'text-amber-300 hover:bg-amber-300 hover:text-black'
                }`}
              >
                {refineBtnFocused ? '>> ' : ''}
                [ Доработать список ]
                {refineBtnFocused ? ' <<' : ''}
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                data-nav-id="builder-approve-btn"
                disabled={approving || selectedIds.size === 0}
                onClick={handleApproveClick}
                className={`font-bold px-2 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                  approveBtnFocused
                    ? 'bg-cyan-400 text-black'
                    : 'bg-emerald-400 text-black hover:bg-emerald-300'
                }`}
              >
                {approveBtnFocused ? '>> ' : ''}
                [ {approving ? 'Сохранение...' : `${labels.approveBtn} (${selectedIds.size})`} ]
                {approveBtnFocused ? ' <<' : ''}
              </button>
            </div>
          </div>
        )}
      </div>

      <AsciiBoxBottom tone="purple" variant="double" />
    </div>
  );
}
