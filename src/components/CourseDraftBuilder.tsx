import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { LearnerMode, SubjectDraft, TaskDraft, TopicDraft } from '../types';
import { AsciiBoxBottom, AsciiBoxTop, AsciiDivider, AsciiSpinner } from './AsciiBox';
import type { VirtualKey } from './VirtualKeypad';

export type DraftKind = 'subject' | 'topic' | 'task';
export type AnyDraft = SubjectDraft | TopicDraft | TaskDraft;

type NavKey =
  | 'modeProBtn'
  | 'modeKidBtn'
  | 'requestInput'
  | 'proposeBtn'
  | 'standardBtn'
  | 'cancelBtn'
  | 'selectAllBtn'
  | 'clearAllBtn'
  | `draft:${string}`
  | 'refineInput'
  | 'refineBtn'
  | 'approveBtn';

interface CourseDraftBuilderProps {
  kind: DraftKind;
  contextTitle: string;
  isZoneActive?: boolean;
  activeNavIndex?: number | null;
  onNavIndexChange?: (index: number) => void;
  onNavCountChange?: (count: number) => void;
  onBoundaryExit?: (dir: 'up' | 'down' | 'left' | 'right') => void;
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
  isZoneActive = true,
  activeNavIndex,
  onNavIndexChange,
  onNavCountChange,
  onBoundaryExit,
  onPropose,
  onApprove,
  onCancel,
}: CourseDraftBuilderProps) {
  const [courseMode, setCourseMode] = useState<LearnerMode>('pro');
  const [requestText, setRequestText] = useState('');
  const [refineText, setRefineText] = useState('');
  const [drafts, setDrafts] = useState<AnyDraft[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [internalNavKey, setInternalNavKey] = useState<NavKey>(
    kind === 'subject' ? 'modeProBtn' : 'requestInput'
  );
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const elRefs = useRef<Map<NavKey, HTMLElement | null>>(new Map());
  const setElRef = (key: NavKey) => (el: HTMLElement | null) => {
    elRefs.current.set(key, el);
  };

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

  const navOrder = useMemo<NavKey[]>(() => {
    const order: NavKey[] = [];
    if (!loading && !approving) {
      if (kind === 'subject') {
        order.push('modeProBtn', 'modeKidBtn');
      }
      order.push('requestInput');
      if (requestText.trim().length > 0) {
        order.push('proposeBtn');
      }
      order.push('standardBtn');
      order.push('cancelBtn');
    }
    if (drafts.length > 0 && !loading) {
      order.push('selectAllBtn', 'clearAllBtn');
      for (const d of drafts) {
        order.push(`draft:${d.tempId}`);
      }
      if (!approving) {
        order.push('refineInput');
        if (refineText.trim().length > 0) {
          order.push('refineBtn');
        }
        if (selectedIds.size > 0) {
          order.push('approveBtn');
        }
      }
    }
    return order;
  }, [approving, drafts, kind, loading, refineText, requestText, selectedIds.size]);

  useEffect(() => {
    onNavCountChange?.(navOrder.length);
  }, [navOrder.length, onNavCountChange]);

  const isControlled = activeNavIndex !== undefined && activeNavIndex !== null;
  const effectiveNavKey: NavKey | null = !isZoneActive
    ? null
    : isControlled
      ? navOrder[Math.max(0, Math.min(activeNavIndex, Math.max(0, navOrder.length - 1)))] || null
      : internalNavKey;

  const setActiveByKey = useCallback(
    (key: NavKey) => {
      setInternalNavKey(key);
      if (onNavIndexChange) {
        const idx = navOrder.indexOf(key);
        onNavIndexChange(idx >= 0 ? idx : 0);
      }
    },
    [navOrder, onNavIndexChange]
  );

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
          const firstKey: NavKey = `draft:${items[0].tempId}`;
          setInternalNavKey(firstKey);
          if (onNavIndexChange) {
            const hasRequest = Boolean(opts.requestText?.trim() || requestText.trim());
            const offset =
              (kind === 'subject' ? 2 : 0) +
              1 +
              (hasRequest ? 1 : 0) +
              2 +
              2;
            onNavIndexChange(offset);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Ошибка подбора вариантов');
      } finally {
        setLoading(false);
      }
    },
    [courseMode, kind, onNavIndexChange, onPropose, requestText]
  );

  const handleRequestSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!requestText.trim() || loading || approving) return;
    void runPropose({ requestText: requestText.trim(), isStandard: false });
  };

  const handleRefineSubmit = (e: FormEvent) => {
    e.preventDefault();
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

  const focusNavElement = useCallback((key: NavKey, focusInput: boolean) => {
    window.requestAnimationFrame(() => {
      const el = elRefs.current.get(key);
      if (!el) return;
      el.scrollIntoView({ block: 'nearest' });
      const isField = el.tagName === 'TEXTAREA' || el.tagName === 'INPUT';
      if (!isField) {
        const active = document.activeElement as HTMLElement | null;
        if (active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT')) {
          active.blur();
        }
        el.focus({ preventScroll: true });
      } else if (focusInput) {
        el.focus({ preventScroll: true });
      }
    });
  }, []);

  useEffect(() => {
    if (!isZoneActive) {
      const active = document.activeElement as HTMLElement | null;
      if (active) {
        for (const el of elRefs.current.values()) {
          if (el && el === active) {
            active.blur();
            break;
          }
        }
      }
      return;
    }
    if (!effectiveNavKey) return;
    focusNavElement(effectiveNavKey, false);
  }, [effectiveNavKey, focusNavElement, isZoneActive]);

  const moveNav = useCallback(
    (step: 1 | -1) => {
      if (navOrder.length === 0) {
        if (onBoundaryExit) {
          onBoundaryExit(step > 0 ? 'down' : 'up');
        }
        return;
      }
      const curIdx = effectiveNavKey ? navOrder.indexOf(effectiveNavKey) : -1;
      if (curIdx === -1) {
        const nextKey = step > 0 ? navOrder[0] : navOrder[navOrder.length - 1];
        setActiveByKey(nextKey);
        return;
      }
      const nextRaw = curIdx + step;
      if (nextRaw < 0) {
        if (onBoundaryExit) {
          onBoundaryExit('up');
          return;
        }
        setActiveByKey(navOrder[navOrder.length - 1]);
        return;
      }
      if (nextRaw >= navOrder.length) {
        if (onBoundaryExit) {
          onBoundaryExit('down');
          return;
        }
        setActiveByKey(navOrder[0]);
        return;
      }
      setActiveByKey(navOrder[nextRaw]);
    },
    [effectiveNavKey, navOrder, onBoundaryExit, setActiveByKey]
  );

  const activateNavKey = useCallback(
    (key: NavKey | null) => {
      if (!key) return;
      if (key === 'modeProBtn') {
        setCourseMode('pro');
        return;
      }
      if (key === 'modeKidBtn') {
        setCourseMode('kid');
        return;
      }
      if (key === 'requestInput') {
        focusNavElement('requestInput', true);
        return;
      }
      if (key === 'proposeBtn') {
        if (requestText.trim() && !loading && !approving) {
          void runPropose({ requestText: requestText.trim(), isStandard: false });
        }
        return;
      }
      if (key === 'standardBtn') {
        if (!loading && !approving) {
          void runPropose({ isStandard: true });
        }
        return;
      }
      if (key === 'cancelBtn') {
        if (!loading && !approving) {
          onCancel();
        }
        return;
      }
      if (key === 'selectAllBtn') {
        selectAll();
        return;
      }
      if (key === 'clearAllBtn') {
        clearAll();
        return;
      }
      if (key.startsWith('draft:')) {
        toggleSelect(key.slice('draft:'.length));
        return;
      }
      if (key === 'refineInput') {
        focusNavElement('refineInput', true);
        return;
      }
      if (key === 'refineBtn') {
        if (refineText.trim() && !loading && !approving && drafts.length > 0) {
          const text = refineText.trim();
          setRefineText('');
          void runPropose({
            requestText: requestText.trim() || undefined,
            refinePrompt: text,
            previousItems: drafts,
          });
        }
        return;
      }
      if (key === 'approveBtn') {
        void handleApproveClick();
      }
    },
    [
      approving,
      clearAll,
      drafts,
      focusNavElement,
      handleApproveClick,
      loading,
      onCancel,
      refineText,
      requestText,
      runPropose,
      selectAll,
      toggleSelect,
    ]
  );

  useEffect(() => {
    if (!isZoneActive) return;

    const onVirtualKey = (rawEvent: Event) => {
      const ev = rawEvent as CustomEvent<{ key: VirtualKey }>;
      const key = ev.detail?.key;
      if (!key) return;

      if (key === 'Escape') {
        ev.preventDefault();
        if (!loading && !approving) onCancel();
        return;
      }
      if (key === 'ArrowLeft') {
        ev.preventDefault();
        if (onBoundaryExit) onBoundaryExit('left');
        else moveNav(-1);
        return;
      }
      if (key === 'ArrowRight') {
        ev.preventDefault();
        if (onBoundaryExit) onBoundaryExit('right');
        else moveNav(1);
        return;
      }
      if (key === 'ArrowDown') {
        ev.preventDefault();
        moveNav(1);
        return;
      }
      if (key === 'ArrowUp') {
        ev.preventDefault();
        moveNav(-1);
        return;
      }
      if (key === 'Enter') {
        ev.preventDefault();
        activateNavKey(effectiveNavKey);
      }
    };

    window.addEventListener('neuroshell:virtual-key', onVirtualKey);
    return () => window.removeEventListener('neuroshell:virtual-key', onVirtualKey);
  }, [
    activateNavKey,
    approving,
    effectiveNavKey,
    isZoneActive,
    loading,
    moveNav,
    onBoundaryExit,
    onCancel,
  ]);

  const handleRequestTextareaKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'ArrowDown' && !requestText.trim()) {
      e.preventDefault();
      moveNav(1);
    } else if (e.key === 'ArrowUp' && !requestText.trim()) {
      e.preventDefault();
      moveNav(-1);
    } else if (e.key === 'ArrowLeft' && !requestText && onBoundaryExit) {
      e.preventDefault();
      e.currentTarget.blur();
      onBoundaryExit('left');
    } else if (e.key === 'ArrowRight' && !requestText && onBoundaryExit) {
      e.preventDefault();
      e.currentTarget.blur();
      onBoundaryExit('right');
    }
  };

  const handleRefineInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveNav(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveNav(-1);
    } else if (e.key === 'ArrowLeft' && !refineText && onBoundaryExit) {
      e.preventDefault();
      e.currentTarget.blur();
      onBoundaryExit('left');
    } else if (e.key === 'ArrowRight' && !refineText && onBoundaryExit) {
      e.preventDefault();
      e.currentTarget.blur();
      onBoundaryExit('right');
    }
  };

  const handleListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (drafts.length === 0) return;
    if (e.key === ' ') {
      e.preventDefault();
      if (effectiveNavKey && effectiveNavKey.startsWith('draft:')) {
        toggleSelect(effectiveNavKey.slice('draft:'.length));
      }
    }
  };

  return (
    <div className="font-mono text-xs sm:text-[13px]">
      <AsciiBoxTop title={labels.boxTitle} tone="purple" variant="double" />

      <div className="bg-black py-2 space-y-2">
        <form onSubmit={handleRequestSubmit} className="space-y-2">
          {kind === 'subject' && (
            <div className="flex flex-wrap items-center gap-2 px-1">
              <span className="text-purple-400 select-none shrink-0">|</span>
              <span className="text-slate-400 shrink-0">Тип курса (стиль):</span>
              <button
                ref={setElRef('modeProBtn')}
                type="button"
                disabled={loading || approving}
                onFocus={() => setActiveByKey('modeProBtn')}
                onClick={() => {
                  setActiveByKey('modeProBtn');
                  setCourseMode('pro');
                }}
                className={`px-1.5 py-0.5 font-bold cursor-pointer whitespace-nowrap ${
                  effectiveNavKey === 'modeProBtn'
                    ? 'bg-cyan-400 text-black'
                    : courseMode === 'pro'
                      ? 'bg-cyan-950/60 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {effectiveNavKey === 'modeProBtn' ? '>> ' : ''}
                {courseMode === 'pro' ? '(o) ' : '( ) '}Взрослый
                {effectiveNavKey === 'modeProBtn' ? ' <<' : ''}
              </button>
              <button
                ref={setElRef('modeKidBtn')}
                type="button"
                disabled={loading || approving}
                onFocus={() => setActiveByKey('modeKidBtn')}
                onClick={() => {
                  setActiveByKey('modeKidBtn');
                  setCourseMode('kid');
                }}
                className={`px-1.5 py-0.5 font-bold cursor-pointer whitespace-nowrap ${
                  effectiveNavKey === 'modeKidBtn'
                    ? 'bg-cyan-400 text-black'
                    : courseMode === 'kid'
                      ? 'bg-amber-950/60 text-amber-300'
                      : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {effectiveNavKey === 'modeKidBtn' ? '>> ' : ''}
                {courseMode === 'kid' ? '(o) ' : '( ) '}Ребенок
                {effectiveNavKey === 'modeKidBtn' ? ' <<' : ''}
              </button>
            </div>
          )}

          <div className="flex items-start gap-2 px-1">
            <span
              className={`font-bold select-none shrink-0 ${
                effectiveNavKey === 'requestInput' ? 'text-cyan-400' : 'text-purple-400'
              }`}
            >
              {effectiveNavKey === 'requestInput' ? '|>>' : '|>'}
            </span>
            <textarea
              ref={setElRef('requestInput')}
              rows={2}
              value={requestText}
              disabled={loading || approving}
              onFocus={() => setActiveByKey('requestInput')}
              onChange={(e) => setRequestText(e.target.value)}
              onKeyDown={handleRequestTextareaKeyDown}
              placeholder={labels.placeholder}
              className="w-full bg-[#070b10] px-2 py-1 text-slate-100 placeholder:text-slate-600 focus:outline-none caret-purple-400 resize-y"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 px-1">
            <span className="text-purple-400 select-none shrink-0">|</span>
            <button
              ref={setElRef('proposeBtn')}
              type="submit"
              disabled={loading || approving || !requestText.trim()}
              onFocus={() => setActiveByKey('proposeBtn')}
              className={`font-bold px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                effectiveNavKey === 'proposeBtn'
                  ? 'bg-cyan-400 text-black'
                  : 'text-purple-300 hover:bg-purple-400 hover:text-black'
              }`}
            >
              {effectiveNavKey === 'proposeBtn' ? '>> ' : ''}
              [ {loading ? 'Подбор...' : labels.proposeBtn} ]
              {effectiveNavKey === 'proposeBtn' ? ' <<' : ''}
            </button>
            <button
              ref={setElRef('standardBtn')}
              type="button"
              disabled={loading || approving}
              onFocus={() => setActiveByKey('standardBtn')}
              onClick={() => {
                setActiveByKey('standardBtn');
                void runPropose({ isStandard: true });
              }}
              className={`font-bold px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                effectiveNavKey === 'standardBtn'
                  ? 'bg-cyan-400 text-black'
                  : 'text-cyan-300 hover:bg-cyan-400 hover:text-black'
              }`}
            >
              {effectiveNavKey === 'standardBtn' ? '>> ' : ''}
              [ {labels.standardBtn} ]
              {effectiveNavKey === 'standardBtn' ? ' <<' : ''}
            </button>
            <button
              ref={setElRef('cancelBtn')}
              type="button"
              disabled={loading || approving}
              onFocus={() => setActiveByKey('cancelBtn')}
              onClick={onCancel}
              className={`px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                effectiveNavKey === 'cancelBtn'
                  ? 'bg-cyan-400 text-black font-bold'
                  : 'text-slate-400 hover:bg-slate-300 hover:text-black'
              }`}
            >
              {effectiveNavKey === 'cancelBtn' ? '>> ' : ''}
              [ Отмена ]
              {effectiveNavKey === 'cancelBtn' ? ' <<' : ''}
            </button>
          </div>
        </form>

        {loading && (
          <div className="text-amber-300 px-1">
            <span className="text-purple-400 select-none mr-2">|</span>
            <AsciiSpinner />
            Нейросеть подбирает варианты...
          </div>
        )}

        {error && (
          <div className="text-rose-400 px-1">
            <span className="text-purple-400 select-none mr-2">|</span>
            [!] {error}
          </div>
        )}

        {drafts.length > 0 && !loading && (
          <div className="space-y-2 pt-1">
            <AsciiDivider tone="slate" />

            <div className="px-1 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-cyan-300">
                <span>
                  <span className="text-purple-400 select-none mr-2">|</span>
                  <span className="font-bold">
                    Предложенные варианты (отметьте нужные или доработайте):
                  </span>
                </span>
                <span className="flex items-center gap-2 text-xs">
                  <button
                    ref={setElRef('selectAllBtn')}
                    type="button"
                    onFocus={() => setActiveByKey('selectAllBtn')}
                    onClick={selectAll}
                    className={`px-1 cursor-pointer ${
                      effectiveNavKey === 'selectAllBtn'
                        ? 'bg-cyan-400 text-black font-bold'
                        : 'text-emerald-400 hover:bg-emerald-400 hover:text-black'
                    }`}
                  >
                    [X] Все
                  </button>
                  <button
                    ref={setElRef('clearAllBtn')}
                    type="button"
                    onFocus={() => setActiveByKey('clearAllBtn')}
                    onClick={clearAll}
                    className={`px-1 cursor-pointer ${
                      effectiveNavKey === 'clearAllBtn'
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

              {/* Pure ASCII Console Multi-Select Checklist */}
              <div
                onKeyDown={handleListKeyDown}
                aria-label="Список предложенных вариантов"
                className="focus:outline-none"
              >
                <AsciiBoxTop title="Список для выбора ([Enter] / [Space] / клик)" tone="cyan" variant="single" />
                {drafts.map((item, idx) => {
                  const checked = selectedIds.has(item.tempId);
                  const rowKey: NavKey = `draft:${item.tempId}`;
                  const isFocused = effectiveNavKey === rowKey;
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
                    <div
                      key={item.tempId}
                      className="flex items-stretch bg-black"
                    >
                      <span className="text-cyan-400 select-none shrink-0 flex items-center">|</span>
                      <button
                        ref={setElRef(rowKey)}
                        type="button"
                        onFocus={() => setActiveByKey(rowKey)}
                        onClick={() => {
                          setActiveByKey(rowKey);
                          toggleSelect(item.tempId);
                        }}
                        onMouseEnter={() => {
                          if (isZoneActive) setActiveByKey(rowKey);
                        }}
                        className={`flex-1 min-w-0 text-left px-1.5 py-1 cursor-pointer focus-visible:outline-none ${
                          isFocused ? 'bg-[#0b1620]' : 'bg-black'
                        } hover:bg-[#0d1c29]`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="flex items-start gap-1.5 min-w-0 flex-1">
                            <span
                              className={`shrink-0 select-none ${
                                isFocused ? 'text-cyan-400 font-bold' : 'text-transparent'
                              }`}
                            >
                              &gt;
                            </span>
                            <span
                              className={`shrink-0 font-bold select-none ${
                                checked ? 'text-emerald-400' : 'text-slate-500'
                              }`}
                            >
                              {checked ? '[X]' : '[ ]'}
                            </span>
                            <span className="text-slate-500 tabular-nums shrink-0">
                              {idx + 1}.
                            </span>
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
                      <span className="text-cyan-400 select-none shrink-0 flex items-center">|</span>
                    </div>
                  );
                })}
                <AsciiBoxBottom tone="cyan" variant="single" />
              </div>
            </div>

            <form onSubmit={handleRefineSubmit} className="flex flex-col sm:flex-row sm:items-center gap-2 px-1">
              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                <span className="text-purple-400 select-none shrink-0">|</span>
                <span
                  className={`font-bold select-none shrink-0 ${
                    effectiveNavKey === 'refineInput' ? 'text-cyan-400' : 'text-amber-300'
                  }`}
                >
                  {effectiveNavKey === 'refineInput' ? '>>' : '>'}
                </span>
                <input
                  ref={setElRef('refineInput')}
                  type="text"
                  value={refineText}
                  disabled={loading || approving}
                  onFocus={() => setActiveByKey('refineInput')}
                  onChange={(e) => setRefineText(e.target.value)}
                  onKeyDown={handleRefineInputKeyDown}
                  placeholder="Доработка списка (например: сделай проще, добавь практику)..."
                  className="flex-1 min-w-0 bg-[#070b10] px-2 py-1 text-slate-100 placeholder:text-slate-600 focus:outline-none caret-amber-300"
                />
              </div>
              <button
                ref={setElRef('refineBtn')}
                type="submit"
                disabled={loading || approving || !refineText.trim()}
                onFocus={() => setActiveByKey('refineBtn')}
                className={`font-bold px-1.5 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 text-left ${
                  effectiveNavKey === 'refineBtn'
                    ? 'bg-cyan-400 text-black'
                    : 'text-amber-300 hover:bg-amber-300 hover:text-black'
                }`}
              >
                {effectiveNavKey === 'refineBtn' ? '>> ' : ''}
                [ Доработать список ]
                {effectiveNavKey === 'refineBtn' ? ' <<' : ''}
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2 px-1 pt-0.5">
              <span className="text-purple-400 select-none">|</span>
              <button
                ref={setElRef('approveBtn')}
                type="button"
                disabled={approving || selectedIds.size === 0}
                onFocus={() => setActiveByKey('approveBtn')}
                onClick={handleApproveClick}
                className={`font-bold px-2 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap ${
                  effectiveNavKey === 'approveBtn'
                    ? 'bg-cyan-400 text-black'
                    : 'bg-emerald-400 text-black hover:bg-emerald-300'
                }`}
              >
                {effectiveNavKey === 'approveBtn' ? '>> ' : ''}
                [ {approving ? 'Сохранение...' : `${labels.approveBtn} (${selectedIds.size})`} ]
                {effectiveNavKey === 'approveBtn' ? ' <<' : ''}
              </button>
            </div>
          </div>
        )}
      </div>

      <AsciiBoxBottom tone="purple" variant="double" />
    </div>
  );
}
