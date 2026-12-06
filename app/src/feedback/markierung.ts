import type { FeedbackMarkierung } from "../../../typen/FeedbackMarkierung";
import type { FeedbackRahmen } from "../../../typen/FeedbackRahmen";

/**
 * Marks: places in the window the learner points at, each with its own comment, like the
 * comments on an artifact. The file stores where (selector, visible text, frame) so the lead
 * can find the component in the code, and the screenshot gets the numbers drawn in.
 */
/** `lage` is the app's own note of the scene the mark was made in; it never goes into the file. */
export type Markierung = FeedbackMarkierung & { lage?: string };
export type Rahmen = FeedbackRahmen;
/** A mark before it has a number and a comment (from a click, a frame or a text selection). */
export type MarkierungsZiel = Omit<Markierung, "nr" | "text">;

/** Every element of the feedback UI carries this, so the screenshot and hit tests skip it. */
export const FEEDBACK_UI = "data-feedback-ui";

/** A selection touching an element with this gets no floating toolbar, e.g. the word the writing
 *  coach is having repaired: the toolbar would cover the next line while he types (UI5). */
export const OHNE_AUSWAHL_LEISTE = "data-ohne-auswahl-leiste";

export const BESCHRIFTUNG_MAX = 80;
/** Same limit as `lern_core::feedback::MARKIERUNGEN_MAX`: more would be drawn but not stored. */
export const MARKIERUNGEN_MAX = 30;
export const ZITAT_MAX = 500;
/** Parts of a selector at most; deeper paths break with every small layout change anyway. */
const TIEFE_MAX = 5;
/**
 * Data attributes that name a thing rather than a state, so a selector built on them survives
 * re-renders. State attributes (`data-laeuft`, `aria-pressed`) would change under it.
 */
export const STABILE_DATEN = [
  "data-bauteil",
  "data-testid",
  "data-ansicht",
  "data-schritt",
  "data-param",
  "data-key",
  "data-id",
] as const;

function attributWert(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\a ");
}

function bezeichner(text: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(text);
  return text.replace(/^(\d)/, "\\3$1 ").replace(/[^\w-]/g, (z) => `\\${z}`);
}

/** Classes that are words of this app, not generated or state classes. */
function ersteKlasse(el: Element): string | null {
  for (const k of Array.from(el.classList)) {
    if (/^[a-zäöüß][a-zäöüß0-9-]*$/i.test(k) && !["aktiv", "offen", "fokus", "an", "aus"].includes(k)) return k;
  }
  return null;
}

function anker(el: Element): string | null {
  const tag = el.tagName.toLowerCase();
  if (el.id && !/\d{3,}/.test(el.id)) return `#${bezeichner(el.id)}`;
  for (const name of STABILE_DATEN) {
    const wert = el.getAttribute(name);
    if (wert) return `${tag}[${name}="${attributWert(wert)}"]`;
  }
  return null;
}

function teil(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const label = el.getAttribute("aria-label");
  const klasse = ersteKlasse(el);
  let s = tag + (klasse ? `.${bezeichner(klasse)}` : "");
  if (label && !klasse) s += `[aria-label="${attributWert(label)}"]`;
  const eltern = el.parentElement;
  if (eltern) {
    const gleiche = Array.from(eltern.children).filter((k) => k.tagName === el.tagName);
    let passende = gleiche.length;
    try {
      passende = gleiche.filter((k) => k.matches(s)).length;
    } catch {
      // An engine that cannot parse the part: the position alone keeps it unique.
    }
    if (passende > 1) s += `:nth-of-type(${gleiche.indexOf(el) + 1})`;
  }
  return s;
}

/**
 * A CSS selector for `el`, anchored at the nearest id or stable data attribute (e.g. the view
 * `[data-ansicht="lernen"]`), otherwise a short path of tag, class and position below it.
 */
export function selektorFuer(el: Element, wurzel: Element | null = el.ownerDocument.body): string {
  const teile: string[] = [];
  let cur: Element | null = el;
  while (cur && cur !== wurzel && teile.length < TIEFE_MAX) {
    const a = anker(cur);
    if (a) {
      teile.unshift(a);
      return teile.join(" > ");
    }
    teile.unshift(teil(cur));
    cur = cur.parentElement;
  }
  // No anchor within reach: the path stands alone (descendant, not child, of what is above).
  return teile.join(" > ");
}

/** Text collapsed to one line and cut to `max` characters (not UTF-16 units: umlauts, emoji). */
export function kuerze(text: string, max: number): string {
  const eine = text.replace(/\s+/g, " ").trim();
  const zeichen = Array.from(eine);
  return zeichen.length <= max ? eine : zeichen.slice(0, max).join("") + "…";
}

/** What the learner sees on the element: its label, its text, or what kind of thing it is. */
export function beschriftungFuer(el: Element): string | null {
  const label = el.getAttribute("aria-label") ?? el.getAttribute("title");
  if (label?.trim()) return kuerze(label, BESCHRIFTUNG_MAX);
  if (el.tagName === "IFRAME") return "Applet (Rahmen)";
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const t = el.placeholder || el.name;
    if (t) return kuerze(t, BESCHRIFTUNG_MAX);
  }
  const text = (el as HTMLElement).innerText ?? el.textContent ?? "";
  return text.trim() ? kuerze(text, BESCHRIFTUNG_MAX) : null;
}

export function rahmenAus(r: { left: number; top: number; width: number; height: number }): Rahmen {
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    b: Math.max(0, Math.round(r.width)),
    h: Math.max(0, Math.round(r.height)),
  };
}

/** A clicked element as a mark target. Applet frames can only be marked as a whole. */
export function zielAusElement(el: Element): MarkierungsZiel {
  const beschriftung = beschriftungFuer(el);
  return {
    ziel: selektorFuer(el),
    ...(beschriftung ? { beschriftung } : {}),
    rahmen: rahmenAus(el.getBoundingClientRect()),
  };
}

/** A frame drawn by hand: the element in its middle names the place. */
export function zielAusRahmen(rahmen: Rahmen, mitte: Element | null): MarkierungsZiel {
  return { ...(mitte ? { ziel: selektorFuer(mitte) } : {}), rahmen };
}

/** A text selection: the quote is what matters, the frame is the selection's box. */
export function zielAusAuswahl(text: string, rahmen: Rahmen, um: Element | null): MarkierungsZiel {
  return { ...(um ? { ziel: selektorFuer(um) } : {}), zitat: kuerze(text, ZITAT_MAX), rahmen };
}

/** Numbers 1..n in order, as the core does; called after every add and delete. */
export function nummeriere(liste: readonly (MarkierungsZiel & { text: string })[]): Markierung[] {
  return liste.map((m, i) => ({ ...m, nr: i + 1 }));
}

/** Adds a mark at the end; a full list stays as it is (see `MARKIERUNGEN_MAX`). */
export function fuegeHinzu(liste: readonly Markierung[], ziel: MarkierungsZiel): Markierung[] {
  if (liste.length >= MARKIERUNGEN_MAX) return [...liste];
  return nummeriere([...liste, { ...ziel, text: "" }]);
}

export function entferne(liste: readonly Markierung[], nr: number): Markierung[] {
  return nummeriere(liste.filter((m) => m.nr !== nr));
}

export function setzeText(liste: readonly Markierung[], nr: number, text: string): Markierung[] {
  return liste.map((m) => (m.nr === nr ? { ...m, text } : m));
}

/** The element under a point, skipping the feedback UI itself (the marking layer lies on top). */
export function elementUnter(x: number, y: number, doc: Document = document): Element | null {
  const alle = doc.elementsFromPoint?.(x, y) ?? [];
  for (const el of alle) {
    if (el.closest(`[${FEEDBACK_UI}]`)) continue;
    if (el === doc.documentElement || el === doc.body) continue;
    return el;
  }
  return null;
}
