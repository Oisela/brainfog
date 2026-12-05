// The learner comes first (9. 11.: „Ich habe Vorrang.“): a command of the tutor must
// not tear him out of what he is doing. See docs/format/buehne.md, "Vorrang".

/** A click or a key this recently means he is at work. */
export const RUHE_MS = 5000;

let zuletzt = Number.NEGATIVE_INFINITY;

/** A click or a key in the app; `Buehne` listens for them. */
export function merkeTun(jetzt = performance.now()): void {
  zuletzt = jetzt;
}

/**
 * A click or a key inside a PDF or a tafel (`data-ruhig`) is reading or scrolling, not work: with a
 * PDF on the left and a tafel on the right he clicks there all the time, and every new tafel of
 * the tutor would wait for his answer. Unsent text still counts, see `offeneFelder`.
 */
export function liestNur(ziel: EventTarget | null): boolean {
  return ziel instanceof Element && ziel.closest("[data-ruhig]") !== null;
}

/**
 * Fields with text not sent yet: every textarea (all of them take free text: answer, formula,
 * idea, feedback) and inputs marked `data-entwurf` (questions to the tutor). An attempt sent
 * and still in its field carries `data-gesendet`. Notes save themselves and are not counted.
 */
function offeneFelder(): (HTMLTextAreaElement | HTMLInputElement)[] {
  return [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("textarea, input[data-entwurf]")].filter(
    (f) => f.value.trim() !== "" && !f.disabled && !f.readOnly && !f.hasAttribute("data-gesendet"),
  );
}

/** He clicked or typed just now, or unsent text is on screen. */
export function istBeschaeftigt(jetzt = performance.now()): boolean {
  return jetzt - zuletzt < RUHE_MS || offeneFelder().some((f) => !f.closest("[hidden]"));
}

/**
 * Text a switch would lose: the fields with unsent text in the parts it unmounts (selectors),
 * except those whose owner keeps the draft (`data-bewahrt`, the lesson player's answer).
 */
export function verliertText(teile: readonly string[]): boolean {
  return offeneFelder().some((f) => !f.hasAttribute("data-bewahrt") && teile.some((t) => f.closest(t)));
}
