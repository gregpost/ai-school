import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

export function useIsNarrowByChars(
  containerRef: RefObject<HTMLElement | null>,
  measureRef: RefObject<HTMLElement | null>
): boolean {
  const [isNarrow, setIsNarrow] = useState(false);

  useLayoutEffect(() => {
    const containerEl = containerRef.current;
    const measureEl = measureRef.current;
    if (!containerEl || !measureEl) return;

    const evaluate = () => {
      const availableWidth = containerEl.clientWidth;
      const thresholdWidth = measureEl.getBoundingClientRect().width;
      if (availableWidth <= 0 || thresholdWidth <= 0) return;
      const next = availableWidth < thresholdWidth;
      setIsNarrow((prev) => (prev === next ? prev : next));
    };

    evaluate();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => evaluate());
      ro.observe(containerEl);
    }

    window.addEventListener('resize', evaluate);
    if (typeof document !== 'undefined' && 'fonts' in document && document.fonts?.ready) {
      document.fonts.ready.then(evaluate).catch(() => {});
    }

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', evaluate);
    };
  }, [containerRef, measureRef]);

  return isNarrow;
}

export function toShortMenuTitle(fullText: string, explicitShort?: string): string {
  const cleanExplicit = (explicitShort || '').trim();
  if (cleanExplicit) {
    return cleanExplicit;
  }
  const words = fullText
    .replace(/[«»"'():.,!?[\]]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length <= 2) {
    return words.join(' ') || fullText;
  }
  const threeWords = words.slice(0, 3).join(' ');
  return threeWords.length <= 24 ? threeWords : words.slice(0, 2).join(' ');
}

interface AdaptiveMenuLabelProps {
  fullText: string;
  shortText?: string;
  className?: string;
}

export function AdaptiveMenuLabel({
  fullText,
  shortText,
  className = '',
}: AdaptiveMenuLabelProps) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [useShort, setUseShort] = useState(false);

  const resolvedShort = toShortMenuTitle(fullText, shortText);

  useLayoutEffect(() => {
    const containerEl = containerRef.current;
    const measureEl = measureRef.current;
    if (!containerEl || !measureEl) return;

    const evaluateFit = () => {
      const availableWidth = containerEl.clientWidth;
      const fullWidth = measureEl.getBoundingClientRect().width;
      if (availableWidth <= 0) return;
      const shouldUseShort = fullWidth > availableWidth - 2;
      setUseShort((prev) => (prev === shouldUseShort ? prev : shouldUseShort));
    };

    evaluateFit();

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => evaluateFit());
      ro.observe(containerEl);
    }

    window.addEventListener('resize', evaluateFit);
    if (typeof document !== 'undefined' && 'fonts' in document && document.fonts?.ready) {
      document.fonts.ready.then(evaluateFit).catch(() => {});
    }

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', evaluateFit);
    };
  }, [fullText, resolvedShort]);

  return (
    <span
      ref={containerRef}
      className={`relative flex-1 min-w-0 block overflow-hidden whitespace-nowrap ${className}`}
      title={fullText}
    >
      <span
        ref={measureRef}
        aria-hidden="true"
        className="invisible absolute left-0 top-0 whitespace-nowrap pointer-events-none select-none"
      >
        {fullText}
      </span>
      <span className="block truncate">
        {useShort ? resolvedShort : fullText}
      </span>
    </span>
  );
}
