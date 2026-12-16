import { useState } from 'react';

interface CodeBlockProps {
  code: string;
  filename?: string;
  language?: string;
  highlightTodo?: boolean;
}

function renderHighlightedLine(line: string, highlightTodo: boolean) {
  if (highlightTodo && line.includes('___TODO___')) {
    const parts = line.split('___TODO___');
    return (
      <>
        {parts.map((part, idx) => (
          <span key={idx}>
            <span>{part}</span>
            {idx < parts.length - 1 && (
              <span className="bg-amber-400 text-black font-bold px-1">
                ___TODO___
              </span>
            )}
          </span>
        ))}
      </>
    );
  }

  const trimmed = line.trimStart();
  if (trimmed.startsWith('#!') || trimmed.startsWith('#') || trimmed.startsWith('//')) {
    return <span className="text-slate-500">{line}</span>;
  }

  return <span className="text-emerald-300">{line}</span>;
}

export function CodeBlock({
  code,
  filename,
  language = 'bash',
  highlightTodo = false,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const lines = code.split('\n');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API may be blocked in restricted frames
    }
  };

  return (
    <div className="font-mono text-xs sm:text-[13px] leading-relaxed select-text">
      <div className="flex items-center text-amber-300 select-text overflow-hidden whitespace-nowrap leading-none py-0.5">
        <span className="shrink-0">+-- </span>
        <span className="text-slate-100 font-bold truncate">
          {filename || `snippet.${language}`}
        </span>
        <span className="text-purple-400 shrink-0 ml-1.5">({language})</span>
        <span className="flex-1 overflow-hidden mx-1 text-amber-400/70">
          {'-'.repeat(120)}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="shrink-0 px-1 text-xs cursor-pointer hover:bg-cyan-400 hover:text-black whitespace-nowrap"
        >
          {copied ? '[OK скопировано]' : '[копировать]'}
        </button>
        <span className="shrink-0">-+</span>
      </div>

      <div className="overflow-x-auto term-scroll bg-[#070b10] py-1">
        <table className="w-full border-collapse">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-[#0d1117]">
                <td className="select-text pr-2 text-right text-slate-500 tabular-nums w-12 align-top whitespace-nowrap">
                  <span className="text-amber-400/50 mr-1">|</span>
                  {idx + 1}
                  <span className="text-slate-600 ml-1">|</span>
                </td>
                <td className="whitespace-pre font-mono align-top pr-2">
                  {renderHighlightedLine(line, highlightTodo)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center text-amber-400/70 select-text overflow-hidden whitespace-nowrap leading-none py-0.5">
        <span className="shrink-0">+</span>
        <span className="flex-1 overflow-hidden">{'-'.repeat(140)}</span>
        <span className="shrink-0">+</span>
      </div>
    </div>
  );
}
