import { useEffect, useRef, useState, type PointerEvent } from "react";

// Pointer events instead of HTML drag and drop: on Windows, Tauri's window takes the drag events
// for file drops, and WebKitGTK handles them differently. This works alike on both.

/** Where a dragged topic would land: a chapter by its tab key, before a topic or at the end. */
export interface Abwurf {
  kapitel: string;
  vor: string | null;
}

/** The drop place under the pointer: a chapter tab, a row (upper or lower half), or the list. */
export function abwurfBei(el: Element | null, y: number, kapitelJetzt: string): Abwurf | null {
  const reiter = el?.closest<HTMLElement>("[data-reiter]")?.dataset.reiter;
  if (reiter) return { kapitel: reiter, vor: null };
  const zeile = el?.closest<HTMLElement>("[data-thema]");
  if (zeile) {
    const r = zeile.getBoundingClientRect();
    const ziel = y > r.top + r.height / 2 ? zeile.nextElementSibling : zeile;
    return { kapitel: kapitelJetzt, vor: (ziel as HTMLElement | null)?.dataset.thema ?? null };
  }
  return el?.closest(".themen-liste") ? { kapitel: kapitelJetzt, vor: null } : null;
}

/**
 * Dragging a topic by its handle. Esc cancels; `onAbwurf` runs only when the pointer is released
 * over a place. The handle captures the pointer, so leaving it on the way loses nothing.
 */
export function useThemenZiehen(kapitelJetzt: string, onAbwurf: (thema: string, a: Abwurf) => void) {
  const [zieht, setZieht] = useState<string | null>(null);
  const [abwurf, setAbwurf] = useState<Abwurf | null>(null);
  const stand = useRef<{
    thema: string;
    abwurf: Abwurf | null;
    griffEl: HTMLElement;
    pointerId: number;
  } | null>(null);

  function ende() {
    const s = stand.current;
    stand.current = null;
    if (s && (!s.griffEl.hasPointerCapture || s.griffEl.hasPointerCapture(s.pointerId))) {
      s.griffEl.releasePointerCapture?.(s.pointerId);
    }
    setZieht(null);
    setAbwurf(null);
  }

  useEffect(() => {
    if (!zieht) return;
    function onTaste(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      ende();
    }
    window.addEventListener("keydown", onTaste, true);
    return () => window.removeEventListener("keydown", onTaste, true);
  }, [zieht]);

  const griff = (thema: string) => ({
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      stand.current = { thema, abwurf: null, griffEl: e.currentTarget, pointerId: e.pointerId };
      setZieht(thema);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (!stand.current) return;
      const el = document.elementFromPoint?.(e.clientX, e.clientY) ?? null;
      const a = abwurfBei(el, e.clientY, kapitelJetzt);
      stand.current.abwurf = a;
      setAbwurf(a);
    },
    onPointerUp() {
      const s = stand.current;
      ende();
      if (s?.abwurf) onAbwurf(s.thema, s.abwurf);
    },
    onPointerCancel: ende,
  });

  return { griff, zieht, abwurf };
}
