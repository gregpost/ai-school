import { useEffect, useState } from 'react';

export type AsciiTone = 'cyan' | 'purple' | 'amber' | 'rose' | 'emerald' | 'slate';

const TONE_CLASS: Record<AsciiTone, string> = {
  cyan: 'text-cyan-400',
  purple: 'text-purple-400',
  amber: 'text-amber-300',
  rose: 'text-rose-400',
  emerald: 'text-emerald-400',
  slate: 'text-slate-600',
};

export function AsciiBoxTop({
  title,
  tone = 'cyan',
  variant = 'single',
}: {
  title?: string;
  tone?: AsciiTone;
  variant?: 'single' | 'double';
}) {
  const fill = variant === 'double' ? '=' : '-';
  const color = TONE_CLASS[tone];
  return (
    <div
      className={`flex items-center ${color} font-mono text-xs sm:text-[13px] select-none overflow-hidden whitespace-nowrap leading-none py-0.5`}
    >
      <span className="shrink-0">+{fill}</span>
      {title && (
        <>
          <span className="shrink-0">{fill} </span>
          <span className="font-bold shrink-0">{title}</span>
          <span className="shrink-0"> </span>
        </>
      )}
      <span className="flex-1 overflow-hidden">{fill.repeat(140)}</span>
      <span className="shrink-0">+</span>
    </div>
  );
}

export function AsciiBoxBottom({
  tone = 'cyan',
  variant = 'single',
}: {
  tone?: AsciiTone;
  variant?: 'single' | 'double';
}) {
  const fill = variant === 'double' ? '=' : '-';
  const color = TONE_CLASS[tone];
  return (
    <div
      className={`flex items-center ${color} font-mono text-xs sm:text-[13px] select-none overflow-hidden whitespace-nowrap leading-none py-0.5`}
    >
      <span className="shrink-0">+</span>
      <span className="flex-1 overflow-hidden">{fill.repeat(140)}</span>
      <span className="shrink-0">+</span>
    </div>
  );
}

export function AsciiDivider({
  tone = 'slate',
  variant = 'single',
  edge = '|',
}: {
  tone?: AsciiTone;
  variant?: 'single' | 'double';
  edge?: '|' | '+';
}) {
  const fill = variant === 'double' ? '=' : '-';
  return (
    <div
      className={`flex items-center ${TONE_CLASS[tone]} font-mono text-xs sm:text-[13px] select-none overflow-hidden whitespace-nowrap leading-none py-0.5`}
    >
      <span className="shrink-0">{edge}</span>
      <span className="flex-1 overflow-hidden">{fill.repeat(140)}</span>
      <span className="shrink-0">{edge}</span>
    </div>
  );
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
