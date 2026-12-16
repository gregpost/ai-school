import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState } from 'react';

export type NavDirection = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

interface ConsoleNavContextValue {
  focusedId: string | null;
  focusById: (id: string) => void;
  moveFocus: (dir: NavDirection) => boolean;
  activateFocused: () => boolean;
  ensureValidFocus: (preferredId?: string) => void;
  setEditingActive: (editing: boolean) => void;
  isEditing: boolean;
}

const ConsoleNavContext = createContext<ConsoleNavContextValue>({
  focusedId: null,
  focusById: () => {},
  moveFocus: () => false,
  activateFocused: () => false,
  ensureValidFocus: () => {},
  setEditingActive: () => {},
  isEditing: false,
});

export function useConsoleNav() {
  return useContext(ConsoleNavContext);
}

export function useIsNavFocused(navId?: string): boolean {
  const { focusedId } = useContext(ConsoleNavContext);
  return Boolean(navId && focusedId === navId);
}

let autoIdCounter = 0;

function getOrAssignNavId(el: HTMLElement): string {
  const existing = el.getAttribute('data-nav-id');
  if (existing) return existing;
  autoIdCounter += 1;
  const generated = `nav-auto-${autoIdCounter}`;
  el.setAttribute('data-nav-id', generated);
  return generated;
}

function isElementDisabled(el: HTMLElement): boolean {
  if ((el as HTMLButtonElement).disabled) return true;
  if (el.getAttribute('aria-disabled') === 'true') return true;
  if (el.getAttribute('data-disabled') === 'true') return true;
  return false;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.closest('[data-nav-exclude="true"]')) return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const style = window.getComputedStyle(el);
  if (style.visibility === 'hidden' || style.display === 'none') return false;
  return true;
}

function getActiveScopeRoot(): HTMLElement | null {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(
    (d) => isElementVisible(d)
  );
  if (dialogs.length > 0) {
    return dialogs[dialogs.length - 1];
  }
  return document.getElementById('neuroshell-workspace') || document.body;
}

function collectNavCandidates(scopeRoot: HTMLElement | null): HTMLElement[] {
  if (!scopeRoot) return [];
  const raw = Array.from(
    scopeRoot.querySelectorAll<HTMLElement>(
      '[data-nav-item="true"], button, summary, [data-ascii-input="true"]'
    )
  );
  const seen = new Set<HTMLElement>();
  const result: HTMLElement[] = [];
  for (const el of raw) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (el.getAttribute('data-nav-skip') === 'true') continue;
    if (isElementDisabled(el)) continue;
    if (!isElementVisible(el)) continue;
    // Skip nested buttons inside an ascii-input unless explicitly marked data-nav-item
    const parentAscii = el.parentElement?.closest('[data-ascii-input="true"]');
    if (parentAscii && parentAscii !== el && el.getAttribute('data-nav-item') !== 'true') {
      continue;
    }
    getOrAssignNavId(el);
    result.push(el);
  }
  return result;
}

interface CandidateBox {
  el: HTMLElement;
  id: string;
  midX: number;
  midY: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  height: number;
}

function toBox(el: HTMLElement): CandidateBox {
  const r = el.getBoundingClientRect();
  return {
    el,
    id: getOrAssignNavId(el),
    midX: r.left + r.width / 2,
    midY: r.top + r.height / 2,
    left: r.left,
    right: r.right,
    top: r.top,
    bottom: r.bottom,
    height: r.height,
  };
}

export function ConsoleNavProvider({
  children,
  scopeTrigger,
}: {
  children: React.ReactNode;
  scopeTrigger?: string;
}) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const focusedIdRef = useRef<string | null>(null);
  focusedIdRef.current = focusedId;

  const applyFocusMarker = useCallback((targetEl: HTMLElement | null) => {
    const prevMarked = document.querySelectorAll<HTMLElement>('[data-tui-focused="true"]');
    prevMarked.forEach((node) => {
      if (node !== targetEl) {
        node.removeAttribute('data-tui-focused');
      }
    });
    if (targetEl) {
      const id = getOrAssignNavId(targetEl);
      targetEl.setAttribute('data-tui-focused', 'true');
      focusedIdRef.current = id;
      setFocusedId(id);
      targetEl.dispatchEvent(new CustomEvent('neuroshell:nav-focus', { bubbles: true }));
    } else {
      focusedIdRef.current = null;
      setFocusedId(null);
    }
  }, []);

  const focusElement = useCallback(
    (el: HTMLElement, scroll = true) => {
      applyFocusMarker(el);
      if (scroll) {
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    },
    [applyFocusMarker]
  );

  const focusById = useCallback(
    (id: string) => {
      const scope = getActiveScopeRoot();
      const candidates = collectNavCandidates(scope);
      const found = candidates.find((el) => el.getAttribute('data-nav-id') === id);
      if (found) {
        focusElement(found, false);
      }
    },
    [focusElement]
  );

  const ensureValidFocus = useCallback(
    (preferredId?: string) => {
      const scope = getActiveScopeRoot();
      const candidates = collectNavCandidates(scope);
      if (candidates.length === 0) {
        applyFocusMarker(null);
        return;
      }

      if (preferredId) {
        const pref = candidates.find((el) => el.getAttribute('data-nav-id') === preferredId);
        if (pref) {
          focusElement(pref, false);
          return;
        }
      }

      const curId = focusedIdRef.current;
      if (curId) {
        const currentEl = candidates.find((el) => el.getAttribute('data-nav-id') === curId);
        if (currentEl) {
          applyFocusMarker(currentEl);
          return;
        }
      }

      const autoTarget =
        candidates.find((el) => el.getAttribute('data-nav-autofocus') === 'true') ||
        candidates.find((el) => Boolean(el.closest('main'))) ||
        candidates[0];
      if (autoTarget) {
        focusElement(autoTarget, false);
      }
    },
    [applyFocusMarker, focusElement]
  );

  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      ensureValidFocus();
    });
    return () => window.cancelAnimationFrame(id);
  }, [ensureValidFocus, scopeTrigger]);

  // Keep focused marker synced with DOM mutations (e.g. dialogs opening/closing, items added/removed)
  useEffect(() => {
    const observer = new MutationObserver(() => {
      const scope = getActiveScopeRoot();
      const candidates = collectNavCandidates(scope);
      const curId = focusedIdRef.current;
      const valid = curId && candidates.some((el) => el.getAttribute('data-nav-id') === curId);
      if (!valid && candidates.length > 0) {
        const autoTarget =
          candidates.find((el) => el.getAttribute('data-nav-autofocus') === 'true') ||
          candidates.find((el) => Boolean(el.closest('main'))) ||
          candidates[0];
        if (autoTarget) focusElement(autoTarget, false);
      } else if (valid && curId) {
        const el = candidates.find((c) => c.getAttribute('data-nav-id') === curId) || null;
        applyFocusMarker(el);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [applyFocusMarker, focusElement]);

  // Sync spatial focus when clicking any button/input with mouse or touch
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-nav-exclude="true"]')) return;
      const navEl = target.closest<HTMLElement>(
        '[data-nav-item="true"], button, summary, [data-ascii-input="true"]'
      );
      if (!navEl || isElementDisabled(navEl)) return;
      focusElement(navEl, false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [focusElement]);

  const moveFocus = useCallback(
    (dir: NavDirection): boolean => {
      const scope = getActiveScopeRoot();
      const candidates = collectNavCandidates(scope);
      if (candidates.length === 0) return false;

      const boxes = candidates.map(toBox);
      const curId = focusedIdRef.current;
      const curIdx = curId ? boxes.findIndex((b) => b.id === curId) : -1;

      if (curIdx === -1) {
        const first =
          boxes.find((b) => Boolean(b.el.closest('main'))) ||
          (dir === 'ArrowUp' || dir === 'ArrowLeft' ? boxes[boxes.length - 1] : boxes[0]);
        focusElement(first.el);
        return true;
      }

      const cur = boxes[curIdx];

      if (dir === 'ArrowLeft' || dir === 'ArrowRight') {
        const rowTolerance = Math.max(12, cur.height * 0.7);
        const sameRow = boxes.filter(
          (b) => b.id !== cur.id && Math.abs(b.midY - cur.midY) <= rowTolerance
        );
        const inDir = sameRow.filter((b) =>
          dir === 'ArrowRight' ? b.midX > cur.midX + 2 : b.midX < cur.midX - 2
        );
        if (inDir.length > 0) {
          inDir.sort((a, b) =>
            dir === 'ArrowRight' ? a.midX - b.midX : b.midX - a.midX
          );
          focusElement(inDir[0].el);
          return true;
        }
        // Step sequentially in DOM order at row edge
        const nextIdx =
          dir === 'ArrowRight'
            ? (curIdx + 1) % boxes.length
            : (curIdx - 1 + boxes.length) % boxes.length;
        focusElement(boxes[nextIdx].el);
        return true;
      }

      // ArrowDown / ArrowUp: group by visual rows using midY
      const verticalDelta = 6;
      const inVertDir = boxes.filter((b) =>
        dir === 'ArrowDown' ? b.midY > cur.midY + verticalDelta : b.midY < cur.midY - verticalDelta
      );

      if (inVertDir.length > 0) {
        inVertDir.sort((a, b) =>
          dir === 'ArrowDown' ? a.midY - b.midY : b.midY - a.midY
        );
        const targetRowY = inVertDir[0].midY;
        const rowGroup = inVertDir.filter((b) => Math.abs(b.midY - targetRowY) <= 12);
        rowGroup.sort((a, b) => Math.abs(a.midX - cur.midX) - Math.abs(b.midX - cur.midX));
        focusElement(rowGroup[0].el);
        return true;
      }

      // Wrap around vertically
      const sortedByY = [...boxes].sort((a, b) => a.midY - b.midY);
      const wrapRowY =
        dir === 'ArrowDown' ? sortedByY[0].midY : sortedByY[sortedByY.length - 1].midY;
      const wrapGroup = sortedByY.filter((b) => Math.abs(b.midY - wrapRowY) <= 12);
      wrapGroup.sort((a, b) => Math.abs(a.midX - cur.midX) - Math.abs(b.midX - cur.midX));
      focusElement(wrapGroup[0].el);
      return true;
    },
    [focusElement]
  );

  const activateFocused = useCallback((): boolean => {
    const scope = getActiveScopeRoot();
    const candidates = collectNavCandidates(scope);
    if (candidates.length === 0) return false;
    const curId = focusedIdRef.current;
    const target =
      (curId ? candidates.find((el) => el.getAttribute('data-nav-id') === curId) : null) ||
      candidates[0];
    if (!target || isElementDisabled(target)) return false;

    if (target.getAttribute('data-ascii-input') === 'true') {
      target.dispatchEvent(new CustomEvent('neuroshell:ascii-edit', { bubbles: false }));
      return true;
    }

    target.click();
    return true;
  }, []);

  return createElement(
    ConsoleNavContext.Provider,
    {
      value: {
        focusedId,
        focusById,
        moveFocus,
        activateFocused,
        ensureValidFocus,
        setEditingActive: setIsEditing,
        isEditing,
      },
    },
    children
  );
}
