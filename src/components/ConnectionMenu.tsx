import { useEffect, useRef, useState } from 'react';
import type {
  ConnectionSettings,
  ConnectionUpdatePayload,
  CustomDialect,
  ProviderId,
  ProviderInfo,
  ResponseSpeed,
} from '../types';
import { AdaptiveMenuLabel, useIsNarrowByChars } from './AdaptiveMenuLabel';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';
import { AsciiInput, AsciiSelect } from './AsciiField';

interface ConnectionMenuProps {
  settings: ConnectionSettings;
  providers: ProviderInfo[];
  onSaveSettings: (next: ConnectionUpdatePayload) => Promise<void>;
  onTestConnection: (next: ConnectionUpdatePayload) => Promise<{ ok: boolean; message: string; latencyMs?: number }>;
  onClose: () => void;
}

const GROQ_PRESET_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'qwen-qwq-32b',
  'gemma2-9b-it',
];

export function ConnectionMenu({
  settings,
  providers,
  onSaveSettings,
  onTestConnection,
  onClose,
}: ConnectionMenuProps) {
  const [draft, setDraft] = useState<ConnectionSettings>(settings);
  const [groqApiKey, setGroqApiKey] = useState('');
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearingKey, setClearingKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const isCompactWidth = useIsNarrowByChars(containerRef, measureRef);

  useEffect(() => {
    setDraft((prev) => ({ ...prev, provider: settings.provider }));
  }, [settings.provider]);

  const groqProvider = providers.find((p) => p.id === 'groq');
  const geminiProvider = providers.find((p) => p.id === 'gemini');

  const updateProvider = (provider: ProviderId) => {
    setDraft((prev) => ({ ...prev, provider }));
    setTestResult(null);
    setSaveMessage(null);
  };

  const buildPayload = (): ConnectionUpdatePayload => ({
    ...draft,
    ...(groqApiKey.trim() ? { groqApiKey: groqApiKey.trim() } : {}),
  });

  const handleSave = async () => {
    setSaving(true);
    setSaveMessage(null);
    setTestResult(null);
    try {
      await onSaveSettings(buildPayload());
      setGroqApiKey('');
      setShowGroqKey(false);
      setSaveMessage('Настройки подключения сохранены и применены.');
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Не удалось сохранить настройки',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleClearGroqKey = async () => {
    setClearingKey(true);
    setSaveMessage(null);
    setTestResult(null);
    try {
      await onSaveSettings({ ...draft, clearGroqApiKey: true });
      setGroqApiKey('');
      setSaveMessage('Серверный ключ Groq удалён.');
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Не удалось удалить ключ Groq',
      });
    } finally {
      setClearingKey(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await onTestConnection(buildPayload());
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

  const groqDetail = groqProvider?.configured
    ? groqProvider.maskedKey
      ? `ключ ${groqProvider.maskedKey}`
      : 'ключ задан'
    : 'нужен ключ Groq';

  const providerRows: Array<{ id: ProviderId; title: string; shortTitle: string; detail: string }> = [
    {
      id: 'gemini',
      title: `Встроенный метод (Gemini API | ${geminiProvider?.model || 'gemini-4-hydrogen'})`,
      shortTitle: 'Встроенная Gemini',
      detail: geminiProvider?.configured ? 'готов' : 'ожидает GEMINI_API_KEY',
    },
    {
      id: 'groq',
      title: `Groq Cloud (LPU API | ${draft.groqModel})`,
      shortTitle: 'Groq Cloud',
      detail: groqDetail,
    },
    {
      id: 'custom',
      title: `Свой удалённый сервер (${draft.customBaseUrl})`,
      shortTitle: 'Свой сервер',
      detail: draft.customModel,
    },
  ];

  const groqModelOptions = [
    ...GROQ_PRESET_MODELS.map((m) => ({ value: m, label: m })),
    { value: '__custom', label: 'Другая модель (ввести вручную)' },
  ];

  return (
    <div ref={containerRef} className="relative space-y-5 font-mono text-xs sm:text-[13px]">
      <span
        ref={measureRef}
        aria-hidden="true"
        className="invisible absolute left-0 top-0 whitespace-nowrap pointer-events-none select-none"
      >
        {'M'.repeat(58)}
      </span>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={onClose}
          className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1.5 py-0.5 cursor-pointer"
        >
          &lt;- Вернуться назад
        </button>
      </div>

      <div className="space-y-1">
        <AsciiBoxTop title="НАСТРОЙКА ПОДКЛЮЧЕНИЯ К НЕЙРОСЕТИ" tone="cyan" variant="double" />
        <div className="text-slate-300">
          Выберите источник нейросети, ключ Groq и скорость ответа.
        </div>
        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      <div className="space-y-1">
        <AsciiBoxTop title="Способ подключения" tone="cyan" variant="single" />
        {providerRows.map((row, idx) => {
          const active = draft.provider === row.id;
          return (
            <button
              key={row.id}
              type="button"
              data-nav-autofocus={idx === 0 ? 'true' : undefined}
              onClick={() => updateProvider(row.id)}
              className={`w-full text-left ${isCompactWidth ? 'px-1.5' : 'px-2'} py-1 flex items-center justify-between gap-2 cursor-pointer ${
                active
                  ? 'bg-cyan-400 text-black font-bold'
                  : 'bg-black text-slate-200 hover:bg-[#0c141d]'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0 flex-1">
                {!isCompactWidth && (
                  <span className="hidden sm:inline-block shrink-0 w-[2ch]">{active ? '>>' : '  '}</span>
                )}
                <span className="shrink-0">{active ? '(o)' : '( )'}</span>
                <span className="tabular-nums shrink-0">{idx + 1}.</span>
                <AdaptiveMenuLabel fullText={row.title} shortText={row.shortTitle} />
              </span>
              <span className="flex items-center gap-2 shrink-0">
                <span className={`text-[11px] hidden sm:inline whitespace-nowrap ${active ? 'opacity-85' : 'text-slate-500'}`}>
                  [{row.detail}]
                </span>
                {!isCompactWidth && (
                  <span className="hidden sm:inline-block w-[2ch] text-right">{active ? '<<' : '  '}</span>
                )}
              </span>
            </button>
          );
        })}
        <AsciiBoxBottom tone="cyan" variant="single" />
      </div>

      {draft.provider === 'groq' && (
        <div className="space-y-3">
          <AsciiBoxTop title="Параметры Groq Cloud" tone="purple" variant="single" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="text-slate-400">Быстрый выбор модели:</div>
              <AsciiSelect
                value={GROQ_PRESET_MODELS.includes(draft.groqModel) ? draft.groqModel : '__custom'}
                options={groqModelOptions}
                onChange={(val) => {
                  if (val !== '__custom') {
                    setDraft((p) => ({ ...p, groqModel: val }));
                  }
                }}
              />
            </div>
            <div className="space-y-1">
              <div className="text-slate-400">Имя модели:</div>
              <AsciiInput
                value={draft.groqModel}
                onChange={(val) => setDraft((p) => ({ ...p, groqModel: val }))}
                placeholder="llama-3.3-70b-versatile"
                tone="purple"
                prefix=">"
              />
            </div>
          </div>

          <div className="space-y-1.5 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-400">Ключ Groq API:</span>
              <span className={groqProvider?.configured ? 'text-emerald-400 text-xs' : 'text-amber-300 text-xs'}>
                {groqProvider?.configured
                  ? `[OK] задан в настройках (${groqProvider.maskedKey || '****'})`
                  : '[!] ключ не задан'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <AsciiInput
                type={showGroqKey ? 'text' : 'password'}
                value={groqApiKey}
                onChange={(val) => {
                  setGroqApiKey(val);
                  if (saveMessage) setSaveMessage(null);
                }}
                placeholder={
                  groqProvider?.configured
                    ? 'Введите новый ключ для замены (gsk_...)'
                    : 'Введите ключ Groq API (gsk_...)'
                }
                tone="purple"
                prefix=">"
                widthClass="flex-1 min-w-[220px]"
              />
              <button
                type="button"
                onClick={() => setShowGroqKey((v) => !v)}
                className="text-slate-400 hover:bg-slate-200 hover:text-black px-2 py-1 text-xs cursor-pointer whitespace-nowrap"
              >
                {showGroqKey ? '[ Скрыть ]' : '[ Показать ]'}
              </button>
              {groqProvider?.configured && (
                <button
                  type="button"
                  disabled={clearingKey}
                  onClick={() => void handleClearGroqKey()}
                  className="text-rose-400 hover:bg-rose-400 hover:text-black px-2 py-1 text-xs disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {clearingKey ? '[ Удаление... ]' : '[ Очистить ключ ]'}
                </button>
              )}
            </div>

            <p className="text-xs text-slate-400">
              Ключ задаётся здесь в настройках нейросети, хранится только в памяти сервера для ваших запросов и не попадает в облачную базу курсов.
            </p>
          </div>
          <AsciiBoxBottom tone="purple" variant="single" />
        </div>
      )}

      {draft.provider === 'custom' && (
        <div className="space-y-3">
          <AsciiBoxTop title="Параметры своего удалённого сервера" tone="cyan" variant="single" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="text-slate-400">URL сервера (Base URL):</div>
              <AsciiInput
                type="url"
                value={draft.customBaseUrl}
                onChange={(val) => setDraft((p) => ({ ...p, customBaseUrl: val }))}
                placeholder="https://my-server.example.com/v1"
                tone="cyan"
                prefix=">"
              />
            </div>
            <div className="space-y-1">
              <div className="text-slate-400">Имя модели:</div>
              <AsciiInput
                value={draft.customModel}
                onChange={(val) => setDraft((p) => ({ ...p, customModel: val }))}
                placeholder="qwen2.5-coder:7b"
                tone="cyan"
                prefix=">"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-slate-400">Протокол API:</span>
            {(['openai', 'ollama'] as CustomDialect[]).map((dialect) => {
              const active = draft.customDialect === dialect;
              return (
                <button
                  key={dialect}
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, customDialect: dialect }))}
                  className={`px-1.5 py-0.5 font-bold cursor-pointer ${
                    active
                      ? 'bg-cyan-400 text-black'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {active ? '(o) ' : '( ) '}
                  {dialect === 'openai' ? 'OpenAI (/v1/chat/completions)' : 'Ollama (/api/chat)'}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-slate-400">
            Для серверов с авторизацией задайте переменную окружения CUSTOM_LLM_API_KEY на сервере.
          </p>
          <AsciiBoxBottom tone="cyan" variant="single" />
        </div>
      )}

      <div className="space-y-1.5">
        <AsciiBoxTop title="Скорость отклика" tone="slate" variant="single" />
        <div className="flex flex-wrap gap-2">
          {([
            { id: 'fast', label: 'Быстрый (2-5 сек)' },
            { id: 'deep', label: 'Глубокий анализ' },
          ] as Array<{ id: ResponseSpeed; label: string }>).map((opt) => {
            const active = draft.responseSpeed === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDraft((p) => ({ ...p, responseSpeed: opt.id }))}
                className={`px-1.5 py-0.5 font-bold cursor-pointer ${
                  active ? 'bg-emerald-400 text-black' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {active ? '(o) ' : '( ) '}
                {opt.label}
              </button>
            );
          })}
        </div>
        <AsciiBoxBottom tone="slate" variant="single" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="bg-emerald-400 text-black font-bold px-2.5 py-1 hover:bg-emerald-300 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {saving ? '[ Сохранение... ]' : '[ Сохранить и применить ]'}
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={handleTest}
          className="text-cyan-300 font-bold px-2.5 py-1 hover:bg-cyan-400 hover:text-black disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {testing ? '[ Проверка связи... ]' : '[ Проверить подключение ]'}
        </button>
      </div>

      {saveMessage && <div className="text-emerald-400">[+] {saveMessage}</div>}
      {testResult && (
        <div className={testResult.ok ? 'text-emerald-400' : 'text-rose-400'}>
          {testResult.ok ? '[+] ' : '[!] '}
          {testResult.message}
          {typeof testResult.latencyMs === 'number' ? ` (${testResult.latencyMs} мс)` : ''}
        </div>
      )}
    </div>
  );
}
