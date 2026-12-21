import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";

// Pointer events instead of HTML drag and drop, for the reason in `ansichten/themen-ziehen.ts`:
// on Windows, Tauri's window takes the drag events for file drops.

/** The folder under the pointer, `""` for `notizen/` itself, `null` outside the tree. */
export function abwurfBei(el: Element | null): string | null {
  return el?.closest<HTMLElement>("[data-ablage]")?.dataset.ablage ?? null;
}

/**
 * Dragging a note by its handle into a folder. Esc cancels; `onAbwurf` runs only when the pointer
 * is released over a folder. The handle captures the pointer, so leaving it loses nothing.
 */
export function useNotizZiehen(onAbwurf: (id: string, ablage: string) => void) {
  const [zieht, setZieht] = useState<string | null>(null);
  const [abwurf, setAbwurf] = useState<string | null>(null);
  const stand = useRef<{ id: string; abwurf: string | null } | null>(null);
  const onAbwurfRef = useRef(onAbwurf);
  onAbwurfRef.current = onAbwurf;

  const ende = useCallback(() => {
    stand.current = null;
    setZieht(null);
    setAbwurf(null);
  }, []);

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
  }, [zieht, ende]);

  const griff = useCallback(
    (id: string) => ({
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        stand.current = { id, abwurf: null };
        setZieht(id);
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        if (!stand.current) return;
        const a = abwurfBei(document.elementFromPoint(e.clientX, e.clientY));
        stand.current.abwurf = a;
        setAbwurf(a);
      },
      onPointerUp() {
        const s = stand.current;
        ende();
        if (s && s.abwurf !== null) onAbwurfRef.current(s.id, s.abwurf);
      },
      onPointerCancel: ende,
    }),
    [ende],
  );

  return { griff, zieht, abwurf };
}
