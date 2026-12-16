import { useRef, useState, type ChangeEvent } from 'react';
import type { KnowledgeBase, OfflineSyncBundle } from '../types';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';
import { PWAInstallButton } from './PWAInstallButton';

interface OfflineSyncPanelProps {
  isOnline: boolean;
  isOfflineMode: boolean;
  hasCloudAuth: boolean;
  cloudEmail?: string | null;
  catalog: KnowledgeBase;
  courseworkCount: number;
  pendingCount: number;
  hasLocalCourseEdits: boolean;
  lastSyncedAt?: string;
  syncing: boolean;
  pushingCourses: boolean;
  syncMessage: string | null;
  syncError: string | null;
  onSyncNow: () => Promise<void>;
  onPushCoursesToCloud: () => Promise<void>;
  onExportBundle: () => void;
  onImportBundle: (bundle: OfflineSyncBundle) => Promise<void>;
  onDownloadCli: () => void;
  onConnectCloud?: () => void;
  onBack: () => void;
}

export function OfflineSyncPanel({
  isOnline,
  isOfflineMode,
  hasCloudAuth,
  cloudEmail,
  catalog,
  courseworkCount,
  pendingCount,
  hasLocalCourseEdits,
  lastSyncedAt,
  syncing,
  pushingCourses,
  syncMessage,
  syncError,
  onSyncNow,
  onPushCoursesToCloud,
  onExportBundle,
  onImportBundle,
  onDownloadCli,
  onConnectCloud,
  onBack,
}: OfflineSyncPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const generatedLessonsCount = catalog.lessons.filter(
    (l) => l.isGenerated !== false && (l.theorySections.length > 0 || l.examples.length > 0)
  ).length;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as OfflineSyncBundle;
      if (!parsed || parsed.version !== 1 || !parsed.catalog) {
        throw new Error('Файл не является корректным офлайн-пакетом NeuroShell (version: 1).');
      }
      await onImportBundle(parsed);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Не удалось прочитать файл пакета.');
    }
  };

  return (
    <div className="space-y-5 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={onBack}
          className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1.5 py-0.5 cursor-pointer"
        >
          &lt;- Назад
        </button>
        <PWAInstallButton compact />
      </div>

      <div className="space-y-1.5">
        <AsciiBoxTop title="ОФЛАЙН-ХРАНИЛИЩЕ И СИНХРОНИЗАЦИЯ С БД" tone="cyan" variant="double" />
        <div className="space-y-1.5 text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Сеть:{' '}
              <span className={isOnline ? 'text-emerald-400 font-bold' : 'text-amber-300 font-bold'}>
                {isOnline ? '[ONLINE]' : '[OFFLINE]'}
              </span>
            </span>
            <span>·</span>
            <span>
              Облако Firestore:{' '}
              <span className={hasCloudAuth && !isOfflineMode ? 'text-emerald-400 font-bold' : 'text-amber-300'}>
                {hasCloudAuth && !isOfflineMode
                  ? `подключено (${cloudEmail || 'Google'})`
                  : 'автономный локальный кэш'}
              </span>
            </span>
            <span>·</span>
            <span>
              Правки курсов:{' '}
              <span className={hasLocalCourseEdits ? 'text-amber-300 font-bold' : 'text-emerald-400'}>
                {hasLocalCourseEdits ? 'есть локальные изменения' : 'синхронизированы'}
              </span>
            </span>
            <span>·</span>
            <span>
              Очередь профиля:{' '}
              <span className={pendingCount > 0 ? 'text-amber-300 font-bold' : 'text-emerald-400'}>
                {pendingCount}
              </span>
            </span>
          </div>
          <div className="text-slate-400">
            Последняя синхронизация с удалённой БД:{' '}
            <span className="text-slate-200 tabular-nums">
              {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString('ru-RU') : 'ещё не выполнялась'}
            </span>
          </div>
        </div>
        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      <div className="space-y-1">
        <AsciiBoxTop title="Локальный офлайн-кэш курсов (IndexedDB)" tone="emerald" variant="single" />
        <div className="space-y-1 text-slate-300">
          <div>Предметов / курсов в памяти: <span className="text-cyan-300 font-bold tabular-nums">{catalog.subjects.length}</span></div>
          <div>Тем теории: <span className="text-cyan-300 font-bold tabular-nums">{catalog.lessons.length}</span> (готовых с теорией: {generatedLessonsCount})</div>
          <div>Практических задач: <span className="text-cyan-300 font-bold tabular-nums">{catalog.tasks.length}</span></div>
          <div>Курсовых проектов в кэше: <span className="text-cyan-300 font-bold tabular-nums">{courseworkCount}</span></div>
          <div className="text-slate-400 text-xs pt-1">
            Приложение работает в офлайн-режиме по умолчанию для мгновенного запуска. Перед изменением курсов выполняется подтягивание последней версии из БД (при наличии сети), а выгрузка правок запускается кнопкой «Отправить в удалённую БД» с проверкой версий и ИИ-слиянием.
          </div>
        </div>
        <AsciiBoxBottom tone="emerald" variant="single" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={syncing || pushingCourses || !isOnline}
          data-nav-autofocus="true"
          onClick={() => void onSyncNow()}
          className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
        >
          {syncing ? '[ Синхронизация... ]' : '[ Синхронизировать с БД ]'}
        </button>

        <button
          type="button"
          disabled={pushingCourses || syncing || !isOnline}
          onClick={() => void onPushCoursesToCloud()}
          className={`font-bold px-2.5 py-1 disabled:opacity-40 cursor-pointer ${
            hasLocalCourseEdits
              ? 'bg-amber-400 text-black hover:bg-amber-300'
              : 'bg-cyan-950 text-cyan-300 hover:bg-cyan-400 hover:text-black'
          }`}
        >
          {pushingCourses ? '[ Отправка в БД... ]' : '[ Отправить в удалённую БД ]'}
        </button>

        {!hasCloudAuth && onConnectCloud && (
          <button
            type="button"
            disabled={!isOnline}
            onClick={onConnectCloud}
            className="text-emerald-300 font-bold px-2.5 py-1 hover:bg-emerald-400 hover:text-black disabled:opacity-40 cursor-pointer"
          >
            [ Подключить Google ]
          </button>
        )}

        <button
          type="button"
          onClick={onExportBundle}
          className="bg-cyan-400 text-black font-bold px-2.5 py-1 hover:bg-cyan-300 cursor-pointer"
        >
          [ Экспорт пакета курсов (.json) ]
        </button>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="text-cyan-300 font-bold px-2.5 py-1 hover:bg-cyan-400 hover:text-black cursor-pointer"
        >
          [ Импорт пакета (.json) ]
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => void handleFileChange(e)}
        />

        <button
          type="button"
          onClick={onDownloadCli}
          className="text-purple-300 font-bold px-2.5 py-1 hover:bg-purple-400 hover:text-black cursor-pointer"
        >
          [ Скачать ПК консоль (.mjs) ]
        </button>

        <PWAInstallButton />
      </div>

      {syncMessage && <div className="text-emerald-400">[+] {syncMessage}</div>}
      {(syncError || localError) && (
        <div className="text-rose-400">[!] {localError || syncError}</div>
      )}

      <div className="space-y-1">
        <AsciiBoxTop title="Синхронизация между Android, ПК-консолью и Вебом" tone="slate" variant="single" />
        <div className="space-y-1 text-slate-400 text-xs">
          <div>1. Android: нажмите «Установить на Android / ПК» или «Добавить на главный экран» — приложение откроется без браузера и без сети.</div>
          <div>2. ПК консоль: скачайте .mjs файл — стартовые курсы уже вшиты внутрь для 100% офлайн-работы, а в меню CLI доступна синхронизация с сервером и импорт/экспорт .json пакета.</div>
          <div>3. Веб + Облако: при появлении интернета несинхронизированные изменения автоматически отправляются в Firestore, а обновления курсов подтягиваются с сервера.</div>
        </div>
        <AsciiBoxBottom tone="slate" variant="single" />
      </div>
    </div>
  );
}
