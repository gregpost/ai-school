import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';

interface PasswordPromptModalProps {
  title: string;
  description: string;
  confirmLabel?: string;
  isBusy: boolean;
  error: string | null;
  onConfirm: (password: string) => void;
  onCancel: () => void;
}

export function PasswordPromptModal({
  title,
  description,
  confirmLabel = 'Подтвердить удаление',
  isBusy,
  error,
  onConfirm,
  onCancel,
}: PasswordPromptModalProps) {
  const [password, setPassword] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!password || isBusy) return;
    onConfirm(password);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-3 font-mono text-xs sm:text-[13px]"
    >
      <div className="w-full max-w-md bg-black">
        <AsciiBoxTop title={title} tone="rose" variant="double" />

        <form onSubmit={handleSubmit} className="bg-black py-2.5 px-1 space-y-2.5">
          <p className="text-slate-200 leading-relaxed">
            <span className="text-rose-400 select-none mr-1.5">|</span>
            {description}
          </p>

          <label className="block space-y-1">
            <span className="text-slate-400 block">
              <span className="text-rose-400 select-none mr-1.5">|</span>
              Введите пароль учётной записи:
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-rose-400 select-none shrink-0">|&gt;</span>
              <input
                ref={inputRef}
                type="password"
                value={password}
                disabled={isBusy}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Пароль..."
                autoComplete="current-password"
                className="flex-1 bg-[#0b0d12] px-2 py-1 text-slate-100 placeholder:text-slate-600 focus:outline-none caret-rose-400"
              />
            </div>
          </label>

          {error && (
            <div className="text-rose-400">
              <span className="select-none mr-1.5">|</span>
              [!] {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-rose-400 select-none">|</span>
            <button
              type="submit"
              disabled={isBusy || !password}
              className="bg-rose-400 text-black font-bold px-2 py-0.5 hover:bg-rose-300 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              [ {isBusy ? 'Проверка...' : confirmLabel} ]
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={onCancel}
              className="text-slate-300 hover:bg-slate-200 hover:text-black px-2 py-0.5 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              [ Отмена ]
            </button>
          </div>
        </form>

        <AsciiBoxBottom tone="rose" variant="double" />
      </div>
    </div>
  );
}
