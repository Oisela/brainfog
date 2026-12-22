/**
 * Central keyboard shortcut guard and conflict checker (#2663).
 * Prevents global shortcuts from firing inside text inputs (including Shadow DOM and CodeMirror)
 * and detects conflicting shortcut registrations deterministically.
 */

export type KuerzelKontext = "global" | (string & {});

export interface KuerzelKombination {
  taste: string;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
  shift?: boolean;
}

export interface KuerzelEintrag extends KuerzelKombination {
  id: string;
  kontext: KuerzelKontext;
  /** When true, the shortcut may fire even while a text input is active (e.g. Alt+T). */
  erlaubtInEingabe?: boolean;
  beschreibung: string;
}

export interface KuerzelEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  target?: EventTarget | null;
  composedPath?: () => EventTarget[];
}

export type KonfliktArt = "gleicher-kontext" | "global-kollision";

export interface KuerzelKonflikt {
  kuerzel: string;
  art: KonfliktArt;
  erster: KuerzelEintrag;
  zweiter: KuerzelEintrag;
}

export interface KonfliktPruefOptionen {
  /** Also report collisions between `"global"` and a specific context. Defaults to `true`. */
  pruefeGlobalKollision?: boolean;
}

const NICHT_TEXT_INPUT_TYPEN = new Set([
  "button",
  "checkbox",
  "radio",
  "submit",
  "reset",
  "hidden",
  "file",
  "image",
]);

const EINGABE_SELEKTOR =
  '[role="textbox"], [role="combobox"], [role="searchbox"], .cm-editor, .cm-content';

function zuElement(ziel: EventTarget | null | undefined): Element | null {
  if (!ziel || typeof Element === "undefined") return null;
  if (ziel instanceof Element) return ziel;
  if (typeof Node !== "undefined" && ziel instanceof Node) return ziel.parentElement;
  return null;
}

function loeseZielElement(
  quelle: EventTarget | KuerzelEvent | null | undefined,
): Element | null {
  if (!quelle || typeof quelle !== "object") return null;

  // Check DOM nodes first: elements like <a>/<form>/<area>/<base> have their own string `target` property.
  const direkt = zuElement(quelle as EventTarget);
  if (direkt) return direkt;

  // Prefer the innermost composedPath entry so events crossing a Shadow DOM boundary keep the real target.
  if ("composedPath" in quelle && typeof quelle.composedPath === "function") {
    const pfad = quelle.composedPath();
    if (pfad.length > 0) {
      const innerstes = zuElement(pfad[0]);
      if (innerstes) return innerstes;
    }
  }
  if ("target" in quelle) {
    return zuElement(quelle.target);
  }
  return null;
}

function istContentEditable(el: Element): boolean {
  let cur: Element | null = el;
  while (cur) {
    const attr = cur.getAttribute("contenteditable");
    if (attr !== null) {
      const wert = attr.trim().toLowerCase();
      if (wert === "false") return false;
      if (wert === "" || wert === "true" || wert === "plaintext-only") return true;
    }
    cur = cur.parentElement;
  }
  return typeof HTMLElement !== "undefined" && el instanceof HTMLElement && el.isContentEditable;
}

/**
 * Returns true if the event or target points to an active text input where plain shortcuts must not fire:
 * text-like `<input>`, `<textarea>`, `<select>`, `contentEditable` (incl. ancestors),
 * ARIA text roles (`textbox`/`combobox`/`searchbox`), CodeMirror (`.cm-editor`/`.cm-content`),
 * and inputs inside open Shadow DOMs.
 */
export function istTextEingabeAktiv(
  quelle: EventTarget | KuerzelEvent | null | undefined,
): boolean {
  let el = loeseZielElement(quelle);
  if (!el) return false;

  // Follow nested open shadow roots when called with a shadow host (e.g. document.activeElement).
  while (el.shadowRoot?.activeElement) {
    el = el.shadowRoot.activeElement;
  }

  const tag = el.tagName.toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") {
    const typ = ((el as HTMLInputElement).type || "text").toLowerCase();
    return !NICHT_TEXT_INPUT_TYPEN.has(typ);
  }
  if (istContentEditable(el)) return true;
  if (typeof el.closest === "function" && el.closest(EINGABE_SELEKTOR) !== null) return true;
  return false;
}

function normalisiereTaste(taste: string): string {
  if (taste === " ") return "space";
  const norm = taste.trim().toLowerCase();
  if (norm === "space" || norm === "spacebar") return "space";
  if (norm === "esc") return "escape";
  return norm;
}

/**
 * Produces a canonical shortcut string (e.g. `"ctrl+shift+f"`, `"space"`, `"alt+arrowup"`),
 * independent of key casing or modifier property order.
 */
export function normalisiereKuerzel(k: KuerzelKombination): string {
  const taste = normalisiereTaste(k.taste);
  if (!taste) return "";
  const teile: string[] = [];
  if (k.ctrl) teile.push("ctrl");
  if (k.meta) teile.push("meta");
  if (k.alt) teile.push("alt");
  if (k.shift) teile.push("shift");
  teile.push(taste);
  return teile.join("+");
}

/**
 * Checks whether a keyboard event matches the given shortcut entry, respecting `erlaubtInEingabe`
 * and ignoring IME composition events.
 */
export function passtKuerzel(
  event: KuerzelEvent,
  eintrag: KuerzelKombination & { erlaubtInEingabe?: boolean },
): boolean {
  if (event.isComposing) return false;
  const ziel = normalisiereKuerzel(eintrag);
  if (!ziel) return false;
  if (!eintrag.erlaubtInEingabe && istTextEingabeAktiv(event)) return false;

  const aktuell = normalisiereKuerzel({
    taste: event.key,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    alt: event.altKey,
    shift: event.shiftKey,
  });
  return aktuell === ziel;
}

/**
 * Deterministically finds conflicting shortcut pairs in a registry:
 * duplicate normalized shortcuts in the same context, and (by default) collisions between
 * `"global"` and any specific context.
 */
export function findeKuerzelKonflikte(
  eintraege: readonly KuerzelEintrag[],
  optionen: KonfliktPruefOptionen = {},
): KuerzelKonflikt[] {
  const pruefeGlobal = optionen.pruefeGlobalKollision ?? true;
  const gruppen = new Map<string, KuerzelEintrag[]>();

  for (const eintrag of eintraege) {
    const schluessel = normalisiereKuerzel(eintrag);
    if (!schluessel) continue;
    const liste = gruppen.get(schluessel);
    if (liste) liste.push(eintrag);
    else gruppen.set(schluessel, [eintrag]);
  }

  const konflikte: KuerzelKonflikt[] = [];
  for (const [kuerzel, gruppe] of gruppen) {
    for (let i = 0; i < gruppe.length; i++) {
      for (let j = i + 1; j < gruppe.length; j++) {
        const erster = gruppe[i];
        const zweiter = gruppe[j];
        if (erster.kontext === zweiter.kontext) {
          konflikte.push({ kuerzel, art: "gleicher-kontext", erster, zweiter });
        } else if (pruefeGlobal && (erster.kontext === "global" || zweiter.kontext === "global")) {
          konflikte.push({ kuerzel, art: "global-kollision", erster, zweiter });
        }
      }
    }
  }
  return konflikte;
}
