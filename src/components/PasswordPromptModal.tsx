import { useState, type FormEvent } from 'react';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';
import { AsciiInput } from './AsciiField';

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

  const submitForm = () => {
    if (!password || isBusy) return;
    onConfirm(password);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitForm();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 font-mono text-xs sm:text-[13px]"
    >
      <div className="w-full max-w-md bg-black p-4 space-y-3">
        <AsciiBoxTop title={title} tone="rose" variant="double" />

        <form onSubmit={handleSubmit} className="space-y-3">
          <p className="text-slate-200 leading-relaxed">{description}</p>

          <div className="space-y-1">
            <div className="text-slate-400">Введите пароль учётной записи:</div>
            <AsciiInput
              type="password"
              value={password}
              disabled={isBusy}
              onChange={setPassword}
              onSubmit={submitForm}
              autoFocusEdit
              autoComplete="current-password"
              placeholder="пароль..."
              tone="rose"
              prefix=">"
            />
          </div>

          {error && <div className="text-rose-400">[!] {error}</div>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={isBusy || !password}
              className="bg-rose-400 text-black font-bold px-2 py-1 hover:bg-rose-300 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              [ {isBusy ? 'Проверка...' : confirmLabel} ]
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={onCancel}
              className="text-slate-300 hover:bg-slate-200 hover:text-black px-2 py-1 disabled:opacity-40 cursor-pointer whitespace-nowrap"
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
