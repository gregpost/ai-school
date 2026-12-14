import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AsciiBoxBottom, AsciiBoxTop } from './AsciiBox';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Неизвестная ошибка приложения',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App ErrorBoundary:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let friendly = this.state.message;
    try {
      const parsed = JSON.parse(this.state.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed && parsed.error) {
        friendly = `Ошибка базы данных (${parsed.operationType || 'op'} ${parsed.path || ''}): ${parsed.error}`;
      }
    } catch {
      // keep raw message
    }

    return (
      <div className="min-h-screen bg-black text-slate-200 font-mono text-xs sm:text-[13px] p-4 flex items-center justify-center">
        <div className="w-full max-w-[72ch]">
          <AsciiBoxTop title="СБОЙ РАБОТЫ ПРИЛОЖЕНИЯ" tone="rose" variant="double" />
          <div className="bg-black px-3 py-3 space-y-3">
            <div className="text-rose-400">| [!] {friendly}</div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="bg-cyan-400 text-black font-bold px-2 py-1 hover:bg-cyan-300 cursor-pointer"
              >
                [ Перезагрузить приложение ]
              </button>
            </div>
          </div>
          <AsciiBoxBottom tone="rose" variant="double" />
        </div>
      </div>
    );
  }
}
