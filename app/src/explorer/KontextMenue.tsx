import { useCallback, useLayoutEffect, useRef, useState, type PointerEventHandler, type ReactNode } from "react";

const RAND = 8;

/** Keeps a fixed context menu inside the viewport, flipping upward when opening downward would clip it. */
export function klemmeKontextPosition(
  x: number,
  y: number,
  breite: number,
  hoehe: number,
  vpBreite: number,
  vpHoehe: number,
  rand = RAND,
): { left: number; top: number } {
  const maxLeft = Math.max(rand, vpBreite - breite - rand);
  const left = Math.max(rand, Math.min(x, maxLeft));
  let top = Math.max(rand, y);
  if (y + hoehe > vpHoehe - rand) {
    top = y - hoehe >= rand ? y - hoehe : Math.max(rand, vpHoehe - hoehe - rand);
  }
  return { left: Math.round(left), top: Math.round(top) };
}

/** Shared fixed-position context menu for Explorer and ReiterLinks that never overflows the viewport. */
export function KontextMenue({
  x,
  y,
  ariaLabel,
  onPointerDown,
  children,
}: {
  x: number;
  y: number;
  ariaLabel: string;
  onPointerDown?: PointerEventHandler<HTMLDivElement>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [ort, setOrt] = useState({ left: x, top: y });

  const aktualisiere = useCallback(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const w = el.offsetWidth || rect.width;
    const h = el.offsetHeight || rect.height;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if ((!w && !h) || !vw || !vh) {
      setOrt((alt) => (alt.left === x && alt.top === y ? alt : { left: x, top: y }));
      return;
    }
    const neu = klemmeKontextPosition(x, y, w, h, vw, vh);
    setOrt((alt) => (alt.left === neu.left && alt.top === neu.top ? alt : neu));
  }, [x, y]);

  useLayoutEffect(() => {
    aktualisiere();
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return;
    window.addEventListener("resize", aktualisiere);
    const beob = typeof ResizeObserver === "function" ? new ResizeObserver(aktualisiere) : null;
    beob?.observe(el);
    return () => {
      window.removeEventListener("resize", aktualisiere);
      beob?.disconnect();
    };
  }, [aktualisiere]);

  return (
    <div
      ref={ref}
      className="explorer-menue explorer-kontext"
      role="menu"
      aria-label={ariaLabel}
      style={{ left: ort.left, top: ort.top }}
      onPointerDown={onPointerDown}
    >
      {children}
    </div>
  );
}
