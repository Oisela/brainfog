import type { Heute } from "../api";

/** Label of the main button. The title stands right above it, so the button names only the step. */
export function weiterText(h: Heute): string {
  const w = h.weiter;
  if (!w) return "Lektion wählen";
  return w.schritte > 0 ? `Weiter bei Schritt ${w.nummer}/${w.schritte}` : "Weiterlernen";
}

/** One quiet line under the button when the coach moved the start after a break. */
export function einstiegHinweis(h: Heute): string | null {
  return h.weiter?.sicher
    ? "Nach der Pause steigst du mit einem Schritt ein, den du schon kennst."
    : null;
}

/** Pre-filled check-out line (key statement or where to go on), computed in the core. */
export function checkoutVorschlag(h: Heute): string {
  return h.checkout.vorschlag;
}

/** Lesson and step stored with the check-out: where the learner really was, not the safe start. */
export function checkoutZiel(h: Heute): { lektion: string | null; schritt: string | null } {
  return { lektion: h.checkout.lektion, schritt: h.checkout.schritt };
}
