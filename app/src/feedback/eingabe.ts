import { istAltGr, type Taste } from "../layout/tastatur";

export type FeedbackTaste = "senden" | "schliessen" | "markieren";

/**
 * Keys inside the feedback field. Plain Enter stays a line break, because a
 * feedback may be more than one line; sending needs Ctrl+Enter (Cmd on a Mac).
 * Alt+M starts marking; plain M must stay a letter, the focus is in a text field.
 */
export function feedbackTaste(t: Taste): FeedbackTaste | null {
  if (istAltGr(t)) return null;
  const strg = t.ctrlKey || t.metaKey;
  if (t.key === "Enter" && strg && !t.altKey && !t.shiftKey) return "senden";
  if (t.key === "Escape" && !strg && !t.altKey && !t.shiftKey) return "schliessen";
  // On a Mac, Option+M types "µ".
  if (t.altKey && !strg && !t.shiftKey && (t.key.toLowerCase() === "m" || t.key === "µ")) return "markieren";
  return null;
}

export function kannSenden(text: string, sendet: boolean): boolean {
  return !sendet && text.trim().length > 0;
}
