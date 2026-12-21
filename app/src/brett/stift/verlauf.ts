/** Immutable bounded Undo/Redo stack state. */
export interface VerlaufZustand<T> {
  readonly zurueck: readonly T[];
  readonly vorwaerts: readonly T[];
  readonly grenze: number;
}

export const STANDARD_VERLAUF_GRENZE = 100;

export function neuerVerlauf<T>(grenze = STANDARD_VERLAUF_GRENZE): VerlaufZustand<T> {
  return { zurueck: [], vorwaerts: [], grenze: Math.max(1, Math.floor(grenze)) };
}

/** Pushes a new move onto the undo stack, enforcing `grenze` and clearing the redo branch. */
export function merkeZug<T>(stand: VerlaufZustand<T>, eintrag: T): VerlaufZustand<T> {
  return {
    zurueck: [...stand.zurueck, eintrag].slice(-stand.grenze),
    vorwaerts: [],
    grenze: stand.grenze,
  };
}

export function kannZurueck<T>(stand: VerlaufZustand<T>): boolean {
  return stand.zurueck.length > 0;
}

export function kannVorwaerts<T>(stand: VerlaufZustand<T>): boolean {
  return stand.vorwaerts.length > 0;
}

export function schrittZurueck<T>(stand: VerlaufZustand<T>): { stand: VerlaufZustand<T>; eintrag: T } | null {
  if (stand.zurueck.length === 0) return null;
  const eintrag = stand.zurueck[stand.zurueck.length - 1];
  return {
    eintrag,
    stand: {
      zurueck: stand.zurueck.slice(0, -1),
      vorwaerts: [...stand.vorwaerts, eintrag].slice(-stand.grenze),
      grenze: stand.grenze,
    },
  };
}

export function schrittVorwaerts<T>(stand: VerlaufZustand<T>): { stand: VerlaufZustand<T>; eintrag: T } | null {
  if (stand.vorwaerts.length === 0) return null;
  const eintrag = stand.vorwaerts[stand.vorwaerts.length - 1];
  return {
    eintrag,
    stand: {
      zurueck: [...stand.zurueck, eintrag].slice(-stand.grenze),
      vorwaerts: stand.vorwaerts.slice(0, -1),
      grenze: stand.grenze,
    },
  };
}

export function leereVerlauf<T>(stand: VerlaufZustand<T>): VerlaufZustand<T> {
  return { zurueck: [], vorwaerts: [], grenze: stand.grenze };
}

/** Classifies standard Undo/Redo keyboard shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z). */
export function verlaufKuerzel(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "key">,
): "undo" | "redo" | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && !e.shiftKey) return "redo";
  return null;
}
