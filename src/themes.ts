import type { ThemePresetId, UserThemeSettings } from './types';

export interface ThemePresetDefinition {
  id: Exclude<ThemePresetId, 'custom'>;
  label: string;
  description: string;
  colors: Omit<UserThemeSettings, 'accountId' | 'presetId' | 'updatedAt'>;
}

export const THEME_PRESETS: ThemePresetDefinition[] = [
  {
    id: 'minimal-light',
    label: 'Минимализм Белый (Стандарт)',
    description: 'Чистый белый фон с высокой контрастностью без лишнего визуального шума',
    colors: {
      background: '#ffffff',
      surface: '#f4f6f8',
      textPrimary: '#111827',
      textMuted: '#64748b',
      accent: '#0369a1',
      success: '#047857',
      warning: '#b45309',
      secondary: '#6d28d9',
      danger: '#be123c',
    },
  },
  {
    id: 'tty-classic',
    label: 'Linux TTY (Тёмный)',
    description: 'Классическая тёмная палитра терминала: глубокий чёрный и циан',
    colors: {
      background: '#000000',
      surface: '#070b10',
      textPrimary: '#e2e8f0',
      textMuted: '#94a3b8',
      accent: '#22d3ee',
      success: '#34d399',
      warning: '#fbbf24',
      secondary: '#c084fc',
      danger: '#fb7185',
    },
  },
  {
    id: 'matrix-green',
    label: 'Matrix Зелёный',
    description: 'Люминофорный зелёный монохром в духе старых серверных консолей',
    colors: {
      background: '#020904',
      surface: '#06140a',
      textPrimary: '#d1fae5',
      textMuted: '#6ee7b7',
      accent: '#22c55e',
      success: '#4ade80',
      warning: '#eab308',
      secondary: '#38bdf8',
      danger: '#f87171',
    },
  },
  {
    id: 'amber-crt',
    label: 'Янтарный ЭЛТ (Amber CRT)',
    description: 'Тёплый янтарный терминал с высокой читаемостью без синего свечения',
    colors: {
      background: '#0b0702',
      surface: '#160f05',
      textPrimary: '#fef3c7',
      textMuted: '#d97706',
      accent: '#f59e0b',
      success: '#84cc16',
      warning: '#fde047',
      secondary: '#fb923c',
      danger: '#ef4444',
    },
  },
  {
    id: 'cobalt-term',
    label: 'Кобальт (Cobalt Blue)',
    description: 'Тёмно-синий экран в духе классических инженерных IDE и Norton Commander',
    colors: {
      background: '#050c1a',
      surface: '#0b1830',
      textPrimary: '#e0f2fe',
      textMuted: '#7dd3fc',
      accent: '#38bdf8',
      success: '#2dd4bf',
      warning: '#facc15',
      secondary: '#a78bfa',
      danger: '#fb7185',
    },
  },
  {
    id: 'nord-frost',
    label: 'Полярная ночь (Nord)',
    description: 'Спокойная скандинавская палитра с мягким графитом и ледяными акцентами',
    colors: {
      background: '#161b22',
      surface: '#1f2630',
      textPrimary: '#eceff4',
      textMuted: '#9aa5b4',
      accent: '#88c0d0',
      success: '#a3be8c',
      warning: '#ebcb8b',
      secondary: '#b48ead',
      danger: '#bf616a',
    },
  },
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidHexColor(val: unknown): val is string {
  return typeof val === 'string' && HEX_COLOR_RE.test(val.trim());
}

export function getContrastInk(hexColor: string): '#000000' | '#ffffff' {
  if (!isValidHexColor(hexColor)) return '#ffffff';
  const r = parseInt(hexColor.slice(1, 3), 16);
  const g = parseInt(hexColor.slice(3, 5), 16);
  const b = parseInt(hexColor.slice(5, 7), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.56 ? '#000000' : '#ffffff';
}

export function createDefaultTheme(accountId: string): UserThemeSettings {
  const base = THEME_PRESETS[0].colors;
  return {
    accountId,
    presetId: 'minimal-light',
    ...base,
  };
}

export function normalizeThemeSettings(
  accountId: string,
  raw: unknown
): UserThemeSettings {
  const def = createDefaultTheme(accountId);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return def;
  }
  const obj = raw as Partial<UserThemeSettings>;
  const presetId: ThemePresetId =
    obj.presetId === 'minimal-light' ||
    obj.presetId === 'tty-classic' ||
    obj.presetId === 'matrix-green' ||
    obj.presetId === 'amber-crt' ||
    obj.presetId === 'cobalt-term' ||
    obj.presetId === 'nord-frost' ||
    obj.presetId === 'custom'
      ? obj.presetId
      : 'custom';

  return {
    accountId,
    presetId,
    background: isValidHexColor(obj.background) ? obj.background.toLowerCase() : def.background,
    surface: isValidHexColor(obj.surface) ? obj.surface.toLowerCase() : def.surface,
    textPrimary: isValidHexColor(obj.textPrimary) ? obj.textPrimary.toLowerCase() : def.textPrimary,
    textMuted: isValidHexColor(obj.textMuted) ? obj.textMuted.toLowerCase() : def.textMuted,
    accent: isValidHexColor(obj.accent) ? obj.accent.toLowerCase() : def.accent,
    success: isValidHexColor(obj.success) ? obj.success.toLowerCase() : def.success,
    warning: isValidHexColor(obj.warning) ? obj.warning.toLowerCase() : def.warning,
    secondary: isValidHexColor(obj.secondary) ? obj.secondary.toLowerCase() : def.secondary,
    danger: isValidHexColor(obj.danger) ? obj.danger.toLowerCase() : def.danger,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
}

export function applyThemeToDocument(theme: UserThemeSettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.setProperty('--ns-bg', theme.background);
  root.style.setProperty('--ns-surface', theme.surface);
  root.style.setProperty('--ns-text', theme.textPrimary);
  root.style.setProperty('--ns-muted', theme.textMuted);
  root.style.setProperty('--ns-accent', theme.accent);
  root.style.setProperty('--ns-success', theme.success);
  root.style.setProperty('--ns-warning', theme.warning);
  root.style.setProperty('--ns-secondary', theme.secondary);
  root.style.setProperty('--ns-danger', theme.danger);

  root.style.setProperty('--ns-on-bg', getContrastInk(theme.background));
  root.style.setProperty('--ns-on-text', getContrastInk(theme.textPrimary));
  root.style.setProperty('--ns-on-accent', getContrastInk(theme.accent));
  root.style.setProperty('--ns-on-success', getContrastInk(theme.success));
  root.style.setProperty('--ns-on-warning', getContrastInk(theme.warning));
  root.style.setProperty('--ns-on-secondary', getContrastInk(theme.secondary));
  root.style.setProperty('--ns-on-danger', getContrastInk(theme.danger));

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme.background);
  }
}
