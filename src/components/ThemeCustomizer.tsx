import { useState } from 'react';
import { createDefaultTheme, isValidHexColor, THEME_PRESETS } from '../themes';
import type { AccountProfile, UserThemeSettings } from '../types';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';

interface ThemeCustomizerProps {
  currentAccount: AccountProfile;
  theme: UserThemeSettings;
  onPreviewTheme: (next: UserThemeSettings) => void;
  onSaveTheme: (next: UserThemeSettings) => Promise<UserThemeSettings>;
  onBack: () => void;
}

type ColorFieldKey =
  | 'background'
  | 'surface'
  | 'textPrimary'
  | 'textMuted'
  | 'accent'
  | 'success'
  | 'warning'
  | 'secondary'
  | 'danger';

const COLOR_FIELDS: Array<{ key: ColorFieldKey; label: string; hint: string }> = [
  { key: 'background', label: 'Фон экрана', hint: 'Основной фон консоли' },
  { key: 'surface', label: 'Фон полей', hint: 'Поля ввода и кода' },
  { key: 'textPrimary', label: 'Основной текст', hint: 'Текст уроков и списков' },
  { key: 'textMuted', label: 'Приглушённый текст', hint: 'Подсказки и разделители' },
  { key: 'accent', label: 'Главный акцент', hint: 'Рамки, активные кнопки' },
  { key: 'success', label: 'Успех / Профиль', hint: 'Имя учётки, решённые задачи' },
  { key: 'warning', label: 'Курсор / Выделение', hint: 'Стрелки >> << и статусы' },
  { key: 'secondary', label: 'Вторичный акцент', hint: 'Кнопки создания и админа' },
  { key: 'danger', label: 'Ошибки / Удаление', hint: 'Предупреждения и [x]' },
];

export function ThemeCustomizer({
  currentAccount,
  theme,
  onPreviewTheme,
  onSaveTheme,
  onBack,
}: ThemeCustomizerProps) {
  const [draft, setDraft] = useState<UserThemeSettings>(theme);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectPreset = (presetId: (typeof THEME_PRESETS)[number]['id']) => {
    const preset = THEME_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const next: UserThemeSettings = {
      accountId: currentAccount.id,
      presetId: preset.id,
      ...preset.colors,
    };
    setDraft(next);
    onPreviewTheme(next);
    setNotice(null);
    setError(null);
  };

  const updateColorField = (key: ColorFieldKey, rawVal: string) => {
    const next: UserThemeSettings = {
      ...draft,
      presetId: 'custom',
      [key]: rawVal,
    };
    setDraft(next);
    if (isValidHexColor(rawVal)) {
      onPreviewTheme({ ...next, [key]: rawVal.toLowerCase() });
    }
    setNotice(null);
    setError(null);
  };

  const handleSave = async () => {
    for (const f of COLOR_FIELDS) {
      if (!isValidHexColor(draft[f.key])) {
        setError(`Некорректный HEX-цвет в поле «${f.label}» (нужен формат #RRGGBB).`);
        return;
      }
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await onSaveTheme(draft);
      setDraft(saved);
      onPreviewTheme(saved);
      setNotice(`[OK] Цветовая схема пользователя «${currentAccount.name}» сохранена в базе данных.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить тему');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    const def = createDefaultTheme(currentAccount.id);
    setDraft(def);
    onPreviewTheme(def);
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await onSaveTheme(def);
      setDraft(saved);
      setNotice('[OK] Установлена стандартная палитра Linux TTY.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка сброса темы');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 font-mono text-xs sm:text-[13px] leading-relaxed">
      <div className="flex items-center justify-between text-xs">
        <button
          type="button"
          onClick={onBack}
          className="text-cyan-400 hover:bg-cyan-400 hover:text-black px-1 cursor-pointer"
        >
          &lt;- Назад
        </button>
        <span className="text-emerald-400 font-bold">
          Профиль оформления: {currentAccount.name}
        </span>
      </div>

      <div>
        <AsciiBoxTop title="ЦВЕТА ОФОРМЛЕНИЯ ПРИЛОЖЕНИЯ" tone="cyan" variant="double" />
        <div className="bg-black px-2 py-2 space-y-2">
          <div className="text-slate-300">
            | Настройте палитру терминала для учётной записи «{currentAccount.name}». У каждого пользователя сохраняются свои цвета в базе данных.
          </div>

          <div className="space-y-1 pt-1">
            <div className="text-slate-400">| Готовые схемы:</div>
            <div className="space-y-1 pl-2">
              {THEME_PRESETS.map((preset) => {
                const selected = draft.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => selectPreset(preset.id)}
                    className={`w-full text-left px-2 py-1 flex flex-wrap items-center justify-between gap-2 cursor-pointer ${
                      selected
                        ? 'bg-cyan-400 text-black font-bold'
                        : 'bg-[#070b10] text-slate-200 hover:bg-[#0c141d]'
                    }`}
                  >
                    <span>
                      {selected ? '(o) ' : '( ) '}
                      {preset.label}
                    </span>
                    <span className="text-[11px] opacity-85">{preset.description}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <AsciiBoxBottom tone="cyan" variant="double" />
      </div>

      <div>
        <AsciiBoxTop title="ТОЧНАЯ НАСТРОЙКА ЦВЕТОВ (#RRGGBB)" tone="purple" variant="single" />
        <div className="bg-black px-2 py-2 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {COLOR_FIELDS.map((field) => {
              const val = draft[field.key];
              const valid = isValidHexColor(val);
              return (
                <div key={field.key} className="bg-[#070b10] p-2 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-bold">{field.label}</span>
                    <input
                      type="color"
                      aria-label={field.label}
                      value={valid ? val : '#000000'}
                      onChange={(e) => updateColorField(field.key, e.target.value)}
                      className="w-7 h-5 bg-transparent cursor-pointer border-0 p-0"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-purple-400">&gt;</span>
                    <input
                      type="text"
                      value={val}
                      onChange={(e) => updateColorField(field.key, e.target.value)}
                      maxLength={7}
                      className={`w-full bg-black px-2 py-0.5 font-mono text-xs focus:outline-none ${
                        valid ? 'text-slate-100' : 'text-rose-400'
                      }`}
                    />
                  </div>
                  <div className="text-[11px] text-slate-400">{field.hint}</div>
                </div>
              );
            })}
          </div>

          {error && <div className="text-rose-400">| [!] {error}</div>}
          {notice && <div className="text-emerald-400">| {notice}</div>}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSave()}
              className="bg-emerald-400 text-black font-bold px-3 py-1 hover:bg-emerald-300 disabled:opacity-40 cursor-pointer"
            >
              [ {busy ? 'Сохранение...' : 'Сохранить цвета в БД'} ]
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReset()}
              className="text-slate-300 px-2 py-1 hover:bg-slate-200 hover:text-black cursor-pointer"
            >
              [ Сбросить по умолчанию ]
            </button>
          </div>
        </div>
        <AsciiBoxBottom tone="purple" variant="single" />
      </div>
    </div>
  );
}
