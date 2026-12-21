import { istAltGr, istTextfeld } from "../../layout/tastatur";

export const STANDARD_VERLAUF_GRENZE = 100;

export type StiftKuerzelAktion = "stift" | "marker" | "radierer" | "gerade";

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

/**
 * Classifies single-key tool shortcuts for the writing sheet (S = Stift, M = Marker, R = Radierer,
 * L = Gerade/Lineal), disabled whenever a text field is focused or Ctrl/Cmd/Alt/AltGr is held.
 */
export function stiftWerkzeugKuerzel(
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey" | "key"> & {
    target?: EventTarget | null;
    isComposing?: boolean;
    defaultPrevented?: boolean;
    getModifierState?: (keyArg: "AltGraph") => boolean;
  },
): StiftKuerzelAktion | null {
  if (e.defaultPrevented || e.isComposing) return null;
  if (e.ctrlKey || e.metaKey || e.altKey || istAltGr(e)) return null;
  if (istTextfeld(e.target ?? null)) return null;
  switch (e.key.toLowerCase()) {
    case "s":
      return "stift";
    case "m":
      return "marker";
    case "r":
      return "radierer";
    case "l":
      return "gerade";
    default:
      return null;
  }
}
