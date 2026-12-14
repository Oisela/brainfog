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
