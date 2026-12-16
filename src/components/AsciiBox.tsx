import { useEffect, useState } from 'react';

export type AsciiTone = 'cyan' | 'purple' | 'amber' | 'rose' | 'emerald' | 'slate';

const TONE_CLASS: Record<AsciiTone, string> = {
  cyan: 'text-cyan-400',
  purple: 'text-purple-400',
  amber: 'text-amber-300',
  rose: 'text-rose-400',
  emerald: 'text-emerald-400',
  slate: 'text-slate-400',
};

/**
 * Minimalist frameless ASCII section heading (all outer box frames removed per design spec;
 * only CodeBlock preserves ASCII box frames).
 */
export function AsciiBoxTop({
  title,
  tone = 'cyan',
  variant = 'single',
}: {
  title?: string;
  tone?: AsciiTone;
  variant?: 'single' | 'double';
}) {
  if (!title) return null;
  const color = TONE_CLASS[tone];
  return (
    <div
      className={`font-mono text-xs sm:text-[13px] select-text leading-snug pt-1 pb-0.5 font-bold ${color}`}
    >
      {variant === 'double' ? `== ${title} ==` : `-- ${title} --`}
    </div>
  );
}

/**
 * Minimalist spacer replacing old box bottom border.
 */
export function AsciiBoxBottom(_props: {
  tone?: AsciiTone;
  variant?: 'single' | 'double';
}) {
  return <div className="h-1" aria-hidden="true" />;
}

/**
 * Minimalist whitespace separator replacing horizontal ASCII borders.
 */
export function AsciiDivider(_props: {
  tone?: AsciiTone;
  variant?: 'single' | 'double';
  edge?: '|' | '+';
}) {
  return <div className="h-1.5" aria-hidden="true" />;
}

const SPINNER_FRAMES = ['|', '/', '-', '\\'];

export function AsciiSpinner() {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => {
      setFrame((f) => (f + 1) % SPINNER_FRAMES.length);
    }, 140);
    return () => window.clearInterval(id);
  }, []);
  return <span className="inline-block font-bold mr-1.5">[{SPINNER_FRAMES[frame]}]</span>;
}
