import { AsciiDivider } from './AsciiBox';

export type VirtualKey =
  | 'ArrowUp'
  | 'ArrowDown'
  | 'ArrowLeft'
  | 'ArrowRight'
  | 'Enter'
  | 'Escape'
  | 'Tab'
  | 'CtrlM'
  | 'F1'
  | 'F2'
  | 'F3'
  | 'F4'
  | 'F5';

interface VirtualKeypadProps {
  visible: boolean;
  onPressKey: (key: VirtualKey) => void;
}

export function VirtualKeypad({ visible, onPressKey }: VirtualKeypadProps) {
  if (!visible) return null;

  return (
    <div data-nav-exclude="true" className="bg-black px-2 pb-1.5 font-mono text-xs select-text">
      <AsciiDivider tone="cyan" edge="+" />
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {/* Console D-Pad */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Стрелка влево"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('ArrowLeft')}
            className="min-w-[44px] min-h-[40px] bg-black active:bg-cyan-400 active:text-black text-cyan-300 font-bold cursor-pointer"
          >
            [&lt;-]
          </button>
          <button
            type="button"
            aria-label="Стрелка вверх"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('ArrowUp')}
            className="min-w-[44px] min-h-[40px] bg-black active:bg-cyan-400 active:text-black text-cyan-300 font-bold cursor-pointer"
          >
            [^]
          </button>
          <button
            type="button"
            aria-label="Стрелка вниз"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('ArrowDown')}
            className="min-w-[44px] min-h-[40px] bg-black active:bg-cyan-400 active:text-black text-cyan-300 font-bold cursor-pointer"
          >
            [v]
          </button>
          <button
            type="button"
            aria-label="Стрелка вправо"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('ArrowRight')}
            className="min-w-[44px] min-h-[40px] bg-black active:bg-cyan-400 active:text-black text-cyan-300 font-bold cursor-pointer"
          >
            [-&gt;]
          </button>
        </div>

        {/* Control Keys */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('Enter')}
            className="min-h-[40px] px-2 bg-black active:bg-emerald-400 active:text-black text-emerald-300 font-bold cursor-pointer whitespace-nowrap"
          >
            [Enter]
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('Escape')}
            className="min-h-[40px] px-2 bg-black active:bg-amber-300 active:text-black text-amber-300 font-bold cursor-pointer whitespace-nowrap"
          >
            [Esc]
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('Tab')}
            className="min-h-[40px] px-2 bg-black active:bg-slate-300 active:text-black text-slate-200 cursor-pointer whitespace-nowrap"
          >
            [Tab]
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPressKey('CtrlM')}
            className="min-h-[40px] px-2 bg-black active:bg-purple-400 active:text-black text-purple-300 font-bold cursor-pointer whitespace-nowrap"
          >
            [Ctrl+M]
          </button>
        </div>
      </div>
    </div>
  );
}
