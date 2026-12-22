import { istAltGr, type Taste } from "../layout/tastatur";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import type { HaengerWahl, Phase } from "./typen";

/** What a key does in the player. The core decides whether it is allowed. */
export type SpielerTaste =
  | { art: "weiter" }
  | { art: "ueberspringen" }
  | { art: "hinweis" }
  | { art: "weiss_nicht" }
  | { art: "papier" }
  | { art: "option"; nr: number }
  /** Alt+1/2/3 while the Haenger line shows. */
  | { art: "haenger"; wahl: HaengerWahl }
  /** Esc while the Haenger line shows: it goes away, nothing is logged. */
  | { art: "haenger_weg" }
  /** Esc while „Woran lag's?“ shows: the question goes away, nothing is logged. */
  | { art: "woran_weg" }
  | { art: "pause_ende" }
  /** Strg+Enter outside a text field: sends a choice (a text field sends itself). */
  | { art: "abschicken" };

export interface TastenKontext {
  phase: Phase;
  /** Focus is in a text field: letters, space and arrows belong to the text. */
  imTextfeld: boolean;
  /** Focus is on a button or checkbox: space and Enter keep their default. */
  aufBedienelement: boolean;
  papier: boolean;
  /** The break of the Haenger line runs. */
  pause: boolean;
  /** The Haenger line „Kleiner machen · Parken · Pause“ shows. */
  haengerZeile: boolean;
  /** „Woran lag's?“ shows under the result. */
  woranFrage?: boolean;
}

/** Arrows, letters and digits belong to these elements: a slider moves, a select picks by letter. */
export function istTextfeld(el: Element | null): boolean {
  if (!el) return false;
  if (istTextEingabeAktiv(el)) return true;
  if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName !== "INPUT") return false;
  const typ = (el as HTMLInputElement).type;
  return typ === "text" || typ === "number" || typ === "search" || typ === "range";
}

/** Space keeps its default here: it presses, ticks or opens a fold. */
export function istBedienelement(el: Element | null): boolean {
  return !!el && ["BUTTON", "INPUT", "SELECT", "SUMMARY"].includes(el.tagName);
}

/** Alt+digit for the line: plain digits belong to the step (options, bets) even then. */
const HAENGER_ZIFFERN: Record<string, HaengerWahl> = {
  "1": "kleiner_machen",
  "2": "parken",
  "3": "pause",
};

/**
 * Keyboard first (docs/PLAN.md §4). Plain letters only outside text fields, so typing an `h`
 * in the thinking field never opens a hint; there the same actions are on Alt+letter.
 * Esc ends paper mode or the break first, then dismisses the Haenger line, then „Woran lag's?“, then leaves the step
 * without penalty; outside a step it is left to the shell (end of focus mode). Ctrl+Enter is
 * handled by the field that sends.
 */
export function spielerTaste(
  t: Taste & { repeat?: boolean; code?: string; isComposing?: boolean },
  k: TastenKontext,
): SpielerTaste | null {
  if (t.repeat || t.isComposing || istAltGr(t)) return null;
  const strg = t.ctrlKey || t.metaKey;
  const buchstabe = t.key.length === 1 ? t.key.toLowerCase() : "";
  const esc = t.key === "Escape" && !t.altKey && !t.shiftKey && !strg;

  // Paper mode and the break hide the step: a stray key must not reveal, skip or log a hint
  // unseen while „Die Uhr steht“ shows. Only the ways out stay.
  if (k.papier || k.pause) {
    if (esc) return k.papier ? { art: "papier" } : { art: "pause_ende" };
    const p = buchstabe === "p" && !strg && !t.shiftKey && (t.altKey || !k.imTextfeld);
    return k.papier && p ? { art: "papier" } : null;
  }
  if (strg) return t.key === "Enter" && !t.altKey && !k.imTextfeld ? { art: "abschicken" } : null;

  if (esc) {
    if (k.haengerZeile) return { art: "haenger_weg" };
    if (k.woranFrage) return { art: "woran_weg" };
    return k.phase === "schritt" ? { art: "ueberspringen" } : null;
  }
  if (t.altKey) {
    // `code` as a fallback: on a Mac Option+1 gives "¡" in `key`.
    const ziffer = /^[1-9]$/.test(t.key) ? t.key : (/^Digit([1-9])$/.exec(t.code ?? "")?.[1] ?? "");
    if (k.haengerZeile && !t.shiftKey && ziffer in HAENGER_ZIFFERN) {
      return { art: "haenger", wahl: HAENGER_ZIFFERN[ziffer] };
    }
    // Alt+letter works everywhere, also while typing. `code` would be layout independent,
    // but Alt+H etc. on a German layout give the plain letter in `key` on Windows and Linux.
    if (buchstabe === "h") return { art: "hinweis" };
    if (buchstabe === "w") return { art: "weiss_nicht" };
    if (buchstabe === "p") return { art: "papier" };
    return null;
  }
  if (k.imTextfeld || t.shiftKey) return null;
  if (t.key === "ArrowRight") return { art: "weiter" };
  if (t.key === " " && !k.aufBedienelement) return { art: "weiter" };
  if (buchstabe === "h") return { art: "hinweis" };
  if (buchstabe === "w") return { art: "weiss_nicht" };
  if (buchstabe === "p") return { art: "papier" };
  if (/^[1-9]$/.test(t.key)) return { art: "option", nr: Number(t.key) - 1 };
  return null;
}
