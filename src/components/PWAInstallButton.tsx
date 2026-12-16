import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`bg-emerald-400 text-black font-bold hover:bg-emerald-300 cursor-pointer whitespace-nowrap ${
          compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-1 text-xs'
        }`}
      >
        [ Установить на Android / ПК ]
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`text-cyan-300 font-bold hover:bg-cyan-400 hover:text-black cursor-pointer whitespace-nowrap ${
            compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-1 text-xs'
          }`}
        >
          [ Установить на iPhone / iPad ]
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 font-mono text-xs"
          >
            <div className="w-full max-w-[54ch] bg-black p-4 space-y-2.5">
              <AsciiBoxTop title="УСТАНОВКА НА IPHONE / IPAD" tone="cyan" variant="double" />
              <div className="space-y-2 text-slate-200">
                <div>1. Нажмите кнопку «Поделиться» в нижней панели Safari.</div>
                <div>2. Выберите пункт «На экран «Домой» (Add to Home Screen).</div>
                <div>3. Запустите NeuroShell с рабочего стола — курсы работают офлайн.</div>
                <div className="pt-1">
                  <button
                    type="button"
                    data-nav-autofocus="true"
                    onClick={() => setShowIOSGuide(false)}
                    className="bg-cyan-400 text-black font-bold px-2 py-1 hover:bg-cyan-300 cursor-pointer"
                  >
                    [ Закрыть ]
                  </button>
                </div>
              </div>
              <AsciiBoxBottom tone="cyan" variant="double" />
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
