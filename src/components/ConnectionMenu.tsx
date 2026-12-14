import { useEffect, useRef, useState } from 'react';
import type {
  ConnectionSettings,
  CustomDialect,
  ProviderId,
  ProviderInfo,
  ResponseSpeed,
} from '../types';
import { AdaptiveMenuLabel, useIsNarrowByChars } from './AdaptiveMenuLabel';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';

interface ConnectionMenuProps {
  settings: ConnectionSettings;
  providers: ProviderInfo[];
  onSaveSettings: (next: ConnectionSettings) => Promise<void>;
  onTestConnection: (next: ConnectionSettings) => Promise<{ ok: boolean; message: string; latencyMs?: number }>;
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
  const [saving, setSaving] = useState(false);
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

  const handleSave = async () => {
    setSaving(true);
    setSaveMessage(null);
    try {
      await onSaveSettings(draft);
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

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await onTestConnection(draft);
      setTestResult(result);
    } finally {
      setTesting(false);
    }
  };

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
      detail: groqProvider?.configured ? 'GROQ_API_KEY задан' : 'нужен GROQ_API_KEY',
    },
    {
      id: 'custom',
      title: `Свой удалённый сервер (${draft.customBaseUrl})`,
      shortTitle: 'Свой сервер',
      detail: draft.customModel,
    },
  ];

  return (
    <div ref={containerRef} className="relative space-y-4 font-mono text-xs sm:text-[13px]">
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
          className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
        >
          &lt;- Вернуться назад
        </button>
      </div>

      {/* Console Box Header */}
      <div>
        <AsciiBoxTop title="НАСТРОЙКА ПОДКЛЮЧЕНИЯ К НЕЙРОСЕТИ" tone="cyan" variant="double" />
        <div className="px-2 py-1 text-slate-300">
          | Выберите источник нейросети и скорость ответа.
        </div>
        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      {/* Provider Selector */}
      <div>
        <AsciiBoxTop title="Способ подключения" tone="cyan" variant="single" />
        {providerRows.map((row, idx) => {
          const active = draft.provider === row.id;
          return (
            <div key={row.id} className="flex items-stretch bg-black">
              <span className="text-cyan-400 select-none shrink-0 flex items-center">|</span>
              <button
                type="button"
                onClick={() => updateProvider(row.id)}
                className={`flex-1 min-w-0 text-left ${isCompactWidth ? 'px-1.5' : 'px-2'} py-1 flex items-center justify-between gap-2 cursor-pointer ${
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
                  <span className={`text-[11px] hidden sm:inline whitespace-nowrap ${active ? 'text-black/80' : 'text-slate-500'}`}>
                    [{row.detail}]
                  </span>
                  {!isCompactWidth && (
                    <span className="hidden sm:inline-block w-[2ch] text-right">{active ? '<<' : '  '}</span>
                  )}
                </span>
              </button>
              <span className="text-cyan-400 select-none shrink-0 flex items-center">|</span>
            </div>
          );
        })}
        <AsciiBoxBottom tone="cyan" variant="single" />
      </div>

      {/* Provider Settings */}
      {draft.provider === 'groq' && (
        <div>
          <AsciiBoxTop title="Параметры Groq Cloud" tone="purple" variant="single" />
          <div className="bg-black px-2 py-2 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-400 block">| Быстрый выбор модели:</span>
                <select
                  value={GROQ_PRESET_MODELS.includes(draft.groqModel) ? draft.groqModel : '__custom'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom') {
                      setDraft((p) => ({ ...p, groqModel: e.target.value }));
                    }
                  }}
                  className="w-full bg-[#070b10] px-2 py-1 text-slate-200 focus:outline-none"
                >
                  {GROQ_PRESET_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                  <option value="__custom">Другая модель (ввести вручную)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block">| Имя модели:</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-purple-400 select-none">&gt;</span>
                  <input
                    type="text"
                    value={draft.groqModel}
                    onChange={(e) => setDraft((p) => ({ ...p, groqModel: e.target.value }))}
                    placeholder="llama-3.3-70b-versatile"
                    className="w-full bg-[#070b10] px-2 py-1 text-slate-200 focus:outline-none"
                  />
                </div>
              </label>
            </div>
            {!groqProvider?.configured && (
              <p className="text-amber-300 text-xs">
                [!] Переменная GROQ_API_KEY не задана на сервере. Экспортируйте её в Linux: export GROQ_API_KEY=...
              </p>
            )}
          </div>
          <AsciiBoxBottom tone="purple" variant="single" />
        </div>
      )}

      {draft.provider === 'custom' && (
        <div>
          <AsciiBoxTop title="Параметры своего удалённого сервера" tone="cyan" variant="single" />
          <div className="bg-black px-2 py-2 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-slate-400 block">| URL сервера (Base URL):</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-cyan-400 select-none">&gt;</span>
                  <input
                    type="url"
                    value={draft.customBaseUrl}
                    onChange={(e) => setDraft((p) => ({ ...p, customBaseUrl: e.target.value }))}
                    placeholder="https://my-server.example.com/v1"
                    className="w-full bg-[#070b10] px-2 py-1 text-slate-200 focus:outline-none"
                  />
                </div>
              </label>
              <label className="space-y-1">
                <span className="text-slate-400 block">| Имя модели:</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-cyan-400 select-none">&gt;</span>
                  <input
                    type="text"
                    value={draft.customModel}
                    onChange={(e) => setDraft((p) => ({ ...p, customModel: e.target.value }))}
                    placeholder="qwen2.5-coder:7b"
                    className="w-full bg-[#070b10] px-2 py-1 text-slate-200 focus:outline-none"
                  />
                </div>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400">| Протокол API:</span>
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
            <p className="text-xs text-slate-500">
              | Для серверов с авторизацией задайте переменную окружения CUSTOM_LLM_API_KEY на сервере.
            </p>
          </div>
          <AsciiBoxBottom tone="cyan" variant="single" />
        </div>
      )}

      {/* Response Speed */}
      <div>
        <AsciiBoxTop title="Скорость отклика" tone="slate" variant="single" />
        <div className="bg-black px-2 py-1.5 flex flex-wrap gap-2">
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

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="bg-emerald-400 text-black font-bold px-2 py-1 hover:bg-emerald-300 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          {saving ? '[ Сохранение... ]' : '[ Сохранить и применить ]'}
        </button>
        <button
          type="button"
          disabled={testing}
          onClick={handleTest}
          className="text-cyan-300 font-bold px-2 py-1 hover:bg-cyan-400 hover:text-black disabled:opacity-50 cursor-pointer whitespace-nowrap"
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
