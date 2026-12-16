import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { useConsoleNav, useIsNavFocused, type NavDirection } from '../hooks/useConsoleNav';
import type { AsciiTone } from './AsciiBox';

const TONE_PREFIX_CLASS: Record<AsciiTone, string> = {
  cyan: 'text-cyan-400',
  emerald: 'text-emerald-400',
  purple: 'text-purple-400',
  rose: 'text-rose-400',
  amber: 'text-amber-300',
  slate: 'text-slate-400',
};

interface AsciiInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: 'text' | 'password' | 'url';
  disabled?: boolean;
  prefix?: string;
  maxLength?: number;
  autoComplete?: string;
  spellCheck?: boolean;
  onSubmit?: () => void;
  onArrowHistory?: (dir: 'up' | 'down') => boolean;
  autoFocusEdit?: boolean;
  navId?: string;
  autoFocusNav?: boolean;
  tone?: AsciiTone;
  className?: string;
  widthClass?: string;
  externalRef?: React.RefObject<HTMLInputElement | null>;
}

/**
 * Pure ASCII console single-line screen field.
 * No web borders or browser box styling: renders value as selectable ASCII characters
 * with a blinking block cursor when editing. Supports Mouse click, Enter to edit,
 * Esc to exit edit mode, and Arrow keys for spatial console navigation.
 */
export function AsciiInput({
  value,
  onChange,
  placeholder = 'введите текст...',
  type = 'text',
  disabled = false,
  prefix = '>',
  maxLength,
  autoComplete = 'off',
  spellCheck = false,
  onSubmit,
  onArrowHistory,
  autoFocusEdit = false,
  navId,
  autoFocusNav = false,
  tone = 'cyan',
  className = '',
  widthClass = 'flex-1 min-w-0',
  externalRef,
}: AsciiInputProps) {
  const autoId = useId();
  const resolvedNavId = navId || `ascii-in-${autoId}`;
  const isNavFocused = useIsNavFocused(resolvedNavId);
  const { focusById, moveFocus, setEditingActive } = useConsoleNav();

  const internalInputRef = useRef<HTMLInputElement>(null);
  const inputRef = externalRef || internalInputRef;
  const wrapRef = useRef<HTMLDivElement>(null);

  const [editing, setEditing] = useState(false);
  const [caretPos, setCaretPos] = useState(value.length);

  const syncCaret = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    setCaretPos(el.selectionStart ?? el.value.length);
  }, [inputRef]);

  const startEditing = useCallback(() => {
    if (disabled) return;
    focusById(resolvedNavId);
    setEditing(true);
    setEditingActive(true);
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const pos = el.value.length;
      try {
        el.setSelectionRange(pos, pos);
      } catch {
        // ignore selection errors on non-text types
      }
      setCaretPos(pos);
    });
  }, [disabled, focusById, inputRef, resolvedNavId, setEditingActive]);

  const stopEditing = useCallback(
    (moveDir?: NavDirection) => {
      setEditing(false);
      setEditingActive(false);
      inputRef.current?.blur();
      if (moveDir) {
        window.requestAnimationFrame(() => {
          moveFocus(moveDir);
        });
      }
    },
    [inputRef, moveFocus, setEditingActive]
  );

  useEffect(() => {
    if (!autoFocusEdit || disabled) return;
    const id = window.setTimeout(() => startEditing(), 30);
    return () => window.clearTimeout(id);
  }, [autoFocusEdit, disabled, startEditing]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onEnterEdit = () => startEditing();
    el.addEventListener('neuroshell:ascii-edit', onEnterEdit);
    return () => el.removeEventListener('neuroshell:ascii-edit', onEnterEdit);
  }, [startEditing]);

  useEffect(() => {
    setCaretPos((prev) => Math.min(prev, value.length));
  }, [value.length]);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stopEditing();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (onSubmit) {
        onSubmit();
      } else {
        stopEditing();
      }
      return;
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      if (onArrowHistory && onArrowHistory(e.key === 'ArrowUp' ? 'up' : 'down')) {
        e.preventDefault();
        e.stopPropagation();
        window.requestAnimationFrame(syncCaret);
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      stopEditing(e.key === 'ArrowUp' ? 'ArrowUp' : 'ArrowDown');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      stopEditing('ArrowRight');
      return;
    }
    window.requestAnimationFrame(syncCaret);
  };

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    onChange(e.target.value);
    setCaretPos(e.target.selectionStart ?? e.target.value.length);
  };

  const displayStr = type === 'password' ? '*'.repeat(value.length) : value;
  const clampedCaret = Math.max(0, Math.min(caretPos, displayStr.length));
  const before = displayStr.slice(0, clampedCaret);
  const atCursor = displayStr.slice(clampedCaret, clampedCaret + 1);
  const after = displayStr.slice(clampedCaret + 1);

  return (
    <div
      ref={wrapRef}
      data-nav-item={disabled ? undefined : 'true'}
      data-nav-id={resolvedNavId}
      data-nav-autofocus={autoFocusNav ? 'true' : undefined}
      data-ascii-input="true"
      data-disabled={disabled ? 'true' : undefined}
      data-tui-editing={editing ? 'true' : undefined}
      onClick={() => {
        if (disabled) return;
        const sel = window.getSelection()?.toString();
        if (sel && sel.length > 0) return;
        startEditing();
      }}
      className={`relative flex items-center gap-1.5 px-1.5 py-0.5 font-mono text-xs sm:text-[13px] cursor-text select-text ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      } ${
        !editing && isNavFocused
          ? 'font-bold'
          : 'bg-[#070b10] text-slate-100'
      } ${widthClass} ${className}`}
    >
      <span className={`shrink-0 font-bold select-text ${TONE_PREFIX_CLASS[tone]}`}>
        {isNavFocused && !editing ? '>>' : prefix}
      </span>
      <span className="shrink-0 opacity-60 select-text">[</span>
      <span className="flex-1 min-w-0 whitespace-pre-wrap break-all leading-relaxed select-text">
        {editing ? (
          <>
            <span>{before}</span>
            <span className="tty-cursor-char">{atCursor || ' '}</span>
            <span>{after}</span>
          </>
        ) : displayStr.length > 0 ? (
          <span>{displayStr}</span>
        ) : (
          <span className="opacity-55">{placeholder}</span>
        )}
      </span>
      {editing && (
        <span className="shrink-0 text-[10px] opacity-65 select-text hidden sm:inline">
          [Esc]
        </span>
      )}
      <span className="shrink-0 opacity-60 select-text">]</span>

      <input
        ref={inputRef}
        type={type}
        value={value}
        disabled={disabled}
        maxLength={maxLength}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
        aria-label={placeholder}
        onFocus={() => {
          setEditing(true);
          setEditingActive(true);
          focusById(resolvedNavId);
          window.requestAnimationFrame(syncCaret);
        }}
        onBlur={() => {
          setEditing(false);
          setEditingActive(false);
        }}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onSelect={syncCaret}
        onKeyUp={syncCaret}
        onClick={syncCaret}
        className={`absolute inset-0 w-full h-full opacity-0 m-0 p-0 border-0 ${
          editing ? 'cursor-text' : 'pointer-events-none'
        }`}
      />
    </div>
  );
}

interface AsciiTextareaProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
  disabled?: boolean;
  spellCheck?: boolean;
  codeFrame?: boolean;
  filename?: string;
  language?: string;
  onSubmit?: () => void;
  onTabIndent?: boolean;
  navId?: string;
  tone?: AsciiTone;
  className?: string;
}

/**
 * Pure ASCII console multi-line screen region.
 * Uses an ASCII code-block frame ONLY when codeFrame={true}; otherwise frameless minimalist ASCII.
 */
export function AsciiTextarea({
  id,
  value,
  onChange,
  rows = 4,
  placeholder = 'введите текст...',
  disabled = false,
  spellCheck = false,
  codeFrame = false,
  filename,
  language,
  onSubmit,
  onTabIndent = false,
  navId,
  tone = 'emerald',
  className = '',
}: AsciiTextareaProps) {
  const autoId = useId();
  const resolvedNavId = navId || `ascii-ta-${autoId}`;
  const isNavFocused = useIsNavFocused(resolvedNavId);
  const { focusById, moveFocus, setEditingActive } = useConsoleNav();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [editing, setEditing] = useState(false);
  const [caretPos, setCaretPos] = useState(value.length);

  const syncCaret = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    setCaretPos(el.selectionStart ?? el.value.length);
  }, []);

  const startEditing = useCallback(() => {
    if (disabled) return;
    focusById(resolvedNavId);
    setEditing(true);
    setEditingActive(true);
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      const pos = el.value.length;
      try {
        el.setSelectionRange(pos, pos);
      } catch {
        // ignore
      }
      setCaretPos(pos);
    });
  }, [disabled, focusById, resolvedNavId, setEditingActive]);

  const stopEditing = useCallback(
    (moveDir?: NavDirection) => {
      setEditing(false);
      setEditingActive(false);
      textareaRef.current?.blur();
      if (moveDir) {
        window.requestAnimationFrame(() => {
          moveFocus(moveDir);
        });
      }
    },
    [moveFocus, setEditingActive]
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onEnterEdit = () => startEditing();
    el.addEventListener('neuroshell:ascii-edit', onEnterEdit);
    return () => el.removeEventListener('neuroshell:ascii-edit', onEnterEdit);
  }, [startEditing]);

  useEffect(() => {
    setCaretPos((prev) => Math.min(prev, value.length));
  }, [value.length]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stopEditing();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && onSubmit) {
      e.preventDefault();
      e.stopPropagation();
      onSubmit();
      return;
    }
    if (e.key === 'Tab' && onTabIndent) {
      e.preventDefault();
      e.stopPropagation();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = value.slice(0, start) + '    ' + value.slice(end);
      onChange(next);
      window.requestAnimationFrame(() => {
        target.selectionStart = start + 4;
        target.selectionEnd = start + 4;
        setCaretPos(start + 4);
      });
      return;
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !value) {
      e.preventDefault();
      e.stopPropagation();
      stopEditing(e.key === 'ArrowUp' ? 'ArrowUp' : 'ArrowDown');
      return;
    }
    window.requestAnimationFrame(syncCaret);
  };

  const lines = value.split('\n');
  const clampedCaret = Math.max(0, Math.min(caretPos, value.length));
  const beforeCaret = value.slice(0, clampedCaret);
  const caretLineIdx = beforeCaret.split('\n').length - 1;
  const lastNl = beforeCaret.lastIndexOf('\n');
  const caretCol = lastNl === -1 ? clampedCaret : clampedCaret - lastNl - 1;

  const minLines = Math.max(rows, lines.length);
  const paddedLines = Array.from({ length: minLines }, (_, i) => lines[i] ?? '');

  return (
    <div
      ref={wrapRef}
      data-nav-item={disabled ? undefined : 'true'}
      data-nav-id={resolvedNavId}
      data-ascii-input="true"
      data-disabled={disabled ? 'true' : undefined}
      data-tui-editing={editing ? 'true' : undefined}
      onClick={() => {
        if (disabled) return;
        const sel = window.getSelection()?.toString();
        if (sel && sel.length > 0) return;
        startEditing();
      }}
      className={`relative font-mono text-xs sm:text-[13px] leading-relaxed cursor-text select-text ${
        disabled ? 'opacity-50 cursor-not-allowed' : ''
      } ${!editing && isNavFocused ? 'font-bold' : 'bg-[#070b10] text-slate-100'} ${className}`}
    >
      {codeFrame && (
        <div className="flex items-center text-amber-300 select-text overflow-hidden whitespace-nowrap leading-none py-0.5 px-1">
          <span className="shrink-0">+-- </span>
          <span className="font-bold truncate">{filename || 'editor'}</span>
          {language && <span className="text-purple-400 shrink-0 ml-1.5">({language})</span>}
          <span className="flex-1 overflow-hidden mx-1 text-amber-400/70">
            {'-'.repeat(100)}
          </span>
          <span className="shrink-0 text-[10px]">
            {editing ? '[ВВОД | Esc]' : '[Enter -> ввод]'}
          </span>
          <span className="shrink-0">-+</span>
        </div>
      )}

      <div className="px-1.5 py-1 space-y-0.5 max-h-96 overflow-y-auto term-scroll">
        {!codeFrame && (
          <div className="flex items-center justify-between text-[11px] opacity-75">
            <span className={TONE_PREFIX_CLASS[tone]}>
              {isNavFocused && !editing ? '>> ввод текста' : '> область ввода'}
            </span>
            <span>{editing ? '[редактирование | Esc — выход]' : '[Enter или клик — ввод]'}</span>
          </div>
        )}

        {value.length === 0 && !editing ? (
          <div className="opacity-55 whitespace-pre-wrap py-1">
            {codeFrame ? '1 | ' : '> '}
            {placeholder}
          </div>
        ) : (
          paddedLines.map((lineText, idx) => {
            const isCaretLine = editing && idx === caretLineIdx;
            return (
              <div key={idx} className="flex items-start whitespace-pre-wrap break-all">
                <span className="shrink-0 mr-2 opacity-60 tabular-nums select-text">
                  {codeFrame ? `${String(idx + 1).padStart(2, ' ')} |` : isCaretLine ? '>' : ' '}
                </span>
                <span className="flex-1 min-w-0">
                  {isCaretLine ? (
                    <>
                      <span>{lineText.slice(0, caretCol)}</span>
                      <span className="tty-cursor-char">
                        {lineText.slice(caretCol, caretCol + 1) || ' '}
                      </span>
                      <span>{lineText.slice(caretCol + 1)}</span>
                    </>
                  ) : (
                    <span>{lineText || ' '}</span>
                  )}
                </span>
              </div>
            );
          })
        )}
      </div>

      {codeFrame && (
        <div className="flex items-center text-amber-400/70 select-text overflow-hidden whitespace-nowrap leading-none py-0.5 px-1">
          <span className="shrink-0">+</span>
          <span className="flex-1 overflow-hidden">{'-'.repeat(120)}</span>
          <span className="shrink-0">+</span>
        </div>
      )}

      <textarea
        id={id}
        ref={textareaRef}
        rows={rows}
        value={value}
        disabled={disabled}
        spellCheck={spellCheck}
        aria-label={placeholder}
        onFocus={() => {
          setEditing(true);
          setEditingActive(true);
          focusById(resolvedNavId);
          window.requestAnimationFrame(syncCaret);
        }}
        onBlur={() => {
          setEditing(false);
          setEditingActive(false);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setCaretPos(e.target.selectionStart ?? e.target.value.length);
        }}
        onKeyDown={handleKeyDown}
        onSelect={syncCaret}
        onKeyUp={syncCaret}
        onClick={syncCaret}
        className={`absolute inset-0 w-full h-full opacity-0 m-0 p-0 border-0 resize-none ${
          editing ? 'cursor-text' : 'pointer-events-none'
        }`}
      />
    </div>
  );
}

export interface AsciiSelectOption {
  value: string;
  label: string;
}

interface AsciiSelectProps {
  value: string;
  options: AsciiSelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  navId?: string;
}

/**
 * Pure ASCII expandable console selector replacing native browser <select>.
 */
export function AsciiSelect({
  value,
  options,
  onChange,
  disabled = false,
  navId,
}: AsciiSelectProps) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value) || options[0];

  return (
    <div className="space-y-1 font-mono text-xs sm:text-[13px]">
      <button
        type="button"
        disabled={disabled}
        data-nav-id={navId}
        onClick={() => setOpen((v) => !v)}
        className="w-full text-left bg-[#070b10] px-2 py-1 text-slate-200 hover:bg-cyan-400 hover:text-black flex items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
      >
        <span className="truncate">[ {current?.label || value} ]</span>
        <span className="shrink-0 opacity-75">{open ? '[^]' : '[v]'}</span>
      </button>

      {open && !disabled && (
        <div className="pl-2 space-y-0.5 bg-[#070b10] py-1">
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`w-full text-left px-2 py-0.5 cursor-pointer flex items-center gap-2 ${
                  selected
                    ? 'bg-cyan-400 text-black font-bold'
                    : 'text-slate-200 hover:bg-[#0c141d]'
                }`}
              >
                <span className="shrink-0">{selected ? '(o)' : '( )'}</span>
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
