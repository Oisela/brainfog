import type { RefObject } from "react";

const SATZZEICHEN = /^[.,;:!?)\]}]/;
const OEFFNEND = /[([{„"'$]$/;

/** `text` with the spaces it needs between `davor` and `danach`, so words do not run together. */
export function mitAbstand(davor: string, text: string, danach: string): string {
  const vorne = davor !== "" && !/\s$/.test(davor) && !OEFFNEND.test(davor) ? " " : "";
  const hinten = danach !== "" && !/^\s/.test(danach) && !SATZZEICHEN.test(danach) ? " " : "";
  return `${vorne}${text}${hinten}`;
}

/** `wert` with `text` in place of the selection `von`–`bis`, and the cursor behind it. */
export function fuegeEin(wert: string, von: number, bis: number, text: string): { wert: string; cursor: number } {
  const stueck = mitAbstand(wert.slice(0, von), text, wert.slice(bis));
  return { wert: wert.slice(0, von) + stueck + wert.slice(bis), cursor: von + stueck.length };
}

type Feld = HTMLTextAreaElement | HTMLInputElement;

/** Inserts at the cursor of a React-controlled field; without a field, at the end of the text. */
export function fuegeInFeldEin(feld: RefObject<Feld | null>, wert: string, onWert: (t: string) => void, text: string): string {
  const f = feld.current;
  const von = f?.selectionStart ?? wert.length;
  const bis = f?.selectionEnd ?? wert.length;
  const neu = fuegeEin(wert, von, bis, text);
  onWert(neu.wert);
  // After React wrote the new value: the text stays open for correcting right there.
  requestAnimationFrame(() => {
    const jetzt = feld.current;
    if (!jetzt) return;
    jetzt.focus();
    jetzt.setSelectionRange(neu.cursor, neu.cursor);
  });
  return neu.wert;
}

const NICHT_TEXT_TYPEN = new Set([
  "button",
  "checkbox",
  "color",
  "date",
  "datetime-local",
  "file",
  "hidden",
  "image",
  "month",
  "password",
  "radio",
  "range",
  "reset",
  "submit",
  "time",
  "week",
]);

/** True for editable text-like `<input>` elements (excludes passwords, checkboxes, files, etc.). */
export function istTextInput(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly) return false;
  return !NICHT_TEXT_TYPEN.has((el.type || "text").toLowerCase());
}

/**
 * Inserts dictated text into any DOM text field (React-controlled `<input>`/`<textarea>` or `contentEditable`)
 * that does not have its own `FeldDiktat` wrapper (FB3460).
 */
export function fuegeInDomFeldEin(el: HTMLElement, text: string): boolean {
  if (!el.isConnected || !text.trim()) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    if (el instanceof HTMLInputElement ? !istTextInput(el) : el.disabled || el.readOnly) return false;
    const wert = el.value;
    const von = el.selectionStart ?? wert.length;
    const bis = el.selectionEnd ?? wert.length;
    const neu = fuegeEin(wert, von, bis, text);
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, neu.wert);
    else el.value = neu.wert;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.focus();
    try {
      el.setSelectionRange(neu.cursor, neu.cursor);
    } catch {
      // Input types like email/number disallow setSelectionRange.
    }
    return true;
  }
  if (el.isContentEditable) {
    el.focus();
    if (typeof document.execCommand === "function" && document.execCommand("insertText", false, text)) {
      return true;
    }
    const auswahl = window.getSelection();
    if (auswahl && auswahl.rangeCount > 0 && el.contains(auswahl.anchorNode)) {
      const bereich = auswahl.getRangeAt(0);
      bereich.deleteContents();
      const knoten = document.createTextNode(text);
      bereich.insertNode(knoten);
      bereich.setStartAfter(knoten);
      bereich.collapse(true);
      auswahl.removeAllRanges();
      auswahl.addRange(bereich);
    } else {
      el.append(document.createTextNode(mitAbstand(el.textContent ?? "", text, "")));
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  return false;
}
