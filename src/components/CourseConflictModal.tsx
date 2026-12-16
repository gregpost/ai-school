import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';

interface CourseConflictModalProps {
  reason: string;
  conflicts: string[];
  localCount: { subjects: number; lessons: number; tasks: number };
  remoteCount: { subjects: number; lessons: number; tasks: number };
  busy: boolean;
  error: string | null;
  onForcePushLocal: () => Promise<void>;
  onRollbackToRemote: () => Promise<void>;
  onCancel: () => void;
}

export function CourseConflictModal({
  reason,
  conflicts,
  localCount,
  remoteCount,
  busy,
  error,
  onForcePushLocal,
  onRollbackToRemote,
  onCancel,
}: CourseConflictModalProps) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4 font-mono"
    >
      <div className="w-full max-w-[76ch] bg-black p-4 text-xs sm:text-[13px] leading-relaxed space-y-3">
        <AsciiBoxTop title="КОНФЛИКТ ВЕРСИЙ КУРСОВ В УДАЛЁННОЙ БД" tone="rose" variant="double" />
        <div className="space-y-3">
          <div className="text-rose-400">
            За время локального редактирования версия курсов в облачной БД обновилась, и автоматическое ИИ-слияние не удалось.
          </div>

          <div className="text-amber-300">
            Причина: <span className="text-slate-200">{reason}</span>
          </div>

          {conflicts.length > 0 && (
            <div className="bg-[#070b10] px-3 py-2 space-y-1 text-slate-300 max-h-40 overflow-y-auto term-scroll">
              <div className="text-rose-400 font-bold">Конфликтующие элементы:</div>
              {conflicts.map((item, idx) => (
                <div key={`${idx}-${item}`}>- {item}</div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-300">
            <div className="bg-[#070b10] px-3 py-2">
              <div className="text-amber-300 font-bold">Локальная версия:</div>
              <div className="tabular-nums">
                Курсов: {localCount.subjects} · Тем: {localCount.lessons} · Задач: {localCount.tasks}
              </div>
            </div>
            <div className="bg-[#070b10] px-3 py-2">
              <div className="text-cyan-300 font-bold">Версия на сервере:</div>
              <div className="tabular-nums">
                Курсов: {remoteCount.subjects} · Тем: {remoteCount.lessons} · Задач: {remoteCount.tasks}
              </div>
            </div>
          </div>

          {error && <div className="text-rose-400">[!] {error}</div>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              data-nav-autofocus="true"
              onClick={() => void onForcePushLocal()}
              className="bg-amber-400 text-black font-bold px-2.5 py-1 hover:bg-amber-300 disabled:opacity-40 cursor-pointer"
            >
              {busy ? '[ Выгрузка... ]' : '[ Залить локальную версию на сервер ]'}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void onRollbackToRemote()}
              className="bg-cyan-400 text-black font-bold px-2.5 py-1 hover:bg-cyan-300 disabled:opacity-40 cursor-pointer"
            >
              {busy ? '[ Откат... ]' : '[ Откатить локальные правки и затянуть с сервера ]'}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="text-slate-300 px-2.5 py-1 hover:bg-slate-200 hover:text-black disabled:opacity-40 cursor-pointer"
            >
              [ Отмена ]
            </button>
          </div>
        </div>
        <AsciiBoxBottom tone="rose" variant="double" />
      </div>
    </div>
  );
}
