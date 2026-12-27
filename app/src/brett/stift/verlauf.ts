import { istAltGr } from "../../layout/tastatur";
import { istTextEingabeAktiv } from "../../tastatur/kuerzelSchutz";
import { STIFT_FARBEN, type StiftFarbeId } from "./werkzeug";

export const STANDARD_VERLAUF_GRENZE = 100;

/** Never spread a DOM KeyboardEvent (`{ ...e }`): `target` and `composedPath` live on the prototype. */
function inTextEingabe(e: { target?: EventTarget | null; composedPath?: () => EventTarget[] }): boolean {
  return istTextEingabeAktiv(e as Parameters<typeof istTextEingabeAktiv>[0]);
}

export type StiftKuerzelAktion = "stift" | "marker" | "radierer" | "auswahl" | "gerade";

/** Classifies standard Undo/Redo keyboard shortcuts (Ctrl/Cmd+Z, Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z). */
export function verlaufKuerzel(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "key"> & {
    isComposing?: boolean;
    defaultPrevented?: boolean;
    getModifierState?: (keyArg: "AltGraph") => boolean;
  },
): "undo" | "redo" | null {
  if (e.defaultPrevented || e.isComposing || istAltGr(e)) return null;
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && !e.shiftKey) return "redo";
  return null;
}

/**
 * Classifies single-key tool shortcuts for the writing sheet (S = Stift, M = Marker, R = Radierer,
 * V = Auswahl, L = Gerade/Lineal), disabled whenever a text field is focused or Ctrl/Cmd/Alt/AltGr is held.
 */
export function stiftWerkzeugKuerzel(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "key"> & {
    shiftKey?: boolean;
    target?: EventTarget | null;
    isComposing?: boolean;
    defaultPrevented?: boolean;
    getModifierState?: (keyArg: "AltGraph") => boolean;
  },
): StiftKuerzelAktion | null {
  if (e.defaultPrevented || e.isComposing) return null;
  if (e.ctrlKey || e.metaKey || e.altKey || istAltGr(e)) return null;
  if (inTextEingabe(e)) return null;
  switch (e.key.toLowerCase()) {
    case "s":
      return "stift";
    case "m":
      return "marker";
    case "r":
      return "radierer";
    case "v":
      return "auswahl";
    case "l":
      return "gerade";
    default:
      return null;
  }
}

/** Maps the plain digits 1-5 to the pen colors in palette order, with the same guards as the tool shortcuts. */
export function stiftFarbKuerzel(e: Parameters<typeof stiftWerkzeugKuerzel>[0]): StiftFarbeId | null {
  if (e.defaultPrevented || e.isComposing) return null;
  if (e.ctrlKey || e.metaKey || e.altKey || istAltGr(e)) return null;
  if (inTextEingabe(e)) return null;
  return /^[1-5]$/.test(e.key) ? STIFT_FARBEN[Number(e.key) - 1].id : null;
}

/** True when Delete or Backspace should delete selected strokes (never inside text fields or with modifiers). */
export function istLoeschTaste(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "key"> & {
    shiftKey?: boolean;
    target?: EventTarget | null;
    isComposing?: boolean;
    defaultPrevented?: boolean;
    getModifierState?: (keyArg: "AltGraph") => boolean;
  },
): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  if (e.ctrlKey || e.metaKey || e.altKey || istAltGr(e)) return false;
  if (inTextEingabe(e)) return false;
  return e.key === "Delete" || e.key === "Backspace";
}

/** True when Ctrl/Cmd+D should duplicate selected strokes (never inside text fields). */
export function istDuplizierTaste(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "key"> & {
    target?: EventTarget | null;
    isComposing?: boolean;
    defaultPrevented?: boolean;
    getModifierState?: (keyArg: "AltGraph") => boolean;
  },
): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || istAltGr(e)) return false;
  if (istTextEingabeAktiv(e)) return false;
  return e.key.toLowerCase() === "d";
}

const PFEIL_RICHTUNG: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Direction in which an arrow key nudges selected strokes (Shift allowed), with the same guards as the tool shortcuts. */
export function pfeilRichtung(e: Parameters<typeof stiftWerkzeugKuerzel>[0]): readonly [number, number] | null {
  if (e.defaultPrevented || e.isComposing) return null;
  if (e.ctrlKey || e.metaKey || e.altKey || istAltGr(e)) return null;
  if (inTextEingabe(e)) return null;
  return PFEIL_RICHTUNG[e.key] ?? null;
}
