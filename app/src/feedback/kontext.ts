/**
 * The context the app attaches to every feedback, so the learner only has to write
 * one sentence. Views fill it in (the shell sets `ansicht`, the lesson player later
 * `lektion`, `schritt`, `stufe` and `letzte_eingabe`); the overlay only reads it.
 * The app version is not here on purpose: the Tauri side adds it.
 */
export interface FeedbackKontext {
  ansicht: string;
  lektion: string | null;
  schritt: string | null;
  stufe: string | null;
  letzte_eingabe: string | null;
}

/** An answer can be long (a derivation); a feedback file needs only the beginning. */
export const EINGABE_MAX = 500;

const LEER: FeedbackKontext = {
  ansicht: "",
  lektion: null,
  schritt: null,
  stufe: null,
  letzte_eingabe: null,
};

/** Keys that only make sense inside a lesson; they are cleared together. */
const LEKTION_KEYS = ["lektion", "schritt", "stufe", "letzte_eingabe"] as const;

export function kuerzeEingabe(text: string): string {
  const zeichen = Array.from(text);
  return zeichen.length <= EINGABE_MAX ? text : zeichen.slice(0, EINGABE_MAX).join("") + "…";
}

/**
 * Pure merge: `undefined` leaves a field as it is, `null` (or an empty string) clears it.
 * Returns a new object, the input is never changed.
 */
export function mische(alt: FeedbackKontext, teil: Partial<FeedbackKontext>): FeedbackKontext {
  const neu: FeedbackKontext = { ...alt };
  if (teil.ansicht !== undefined) neu.ansicht = teil.ansicht;
  for (const key of LEKTION_KEYS) {
    const wert = teil[key];
    if (wert === undefined) continue;
    neu[key] = wert === null || wert === "" ? null : key === "letzte_eingabe" ? kuerzeEingabe(wert) : wert;
  }
  return neu;
}

/** Leaving a lesson: nothing of it may leak into feedback written elsewhere. */
export function ohneLektion(k: FeedbackKontext): FeedbackKontext {
  return { ...k, lektion: null, schritt: null, stufe: null, letzte_eingabe: null };
}

let aktuell: FeedbackKontext = { ...LEER };
const hoerer = new Set<(k: FeedbackKontext) => void>();

/** Where the learner is changed (view, lesson or step): the voice feedback traces that. */
function setzeAktuell(neu: FeedbackKontext): void {
  const wechsel = neu.ansicht !== aktuell.ansicht || neu.lektion !== aktuell.lektion || neu.schritt !== aktuell.schritt;
  aktuell = neu;
  if (wechsel) hoerer.forEach((h) => h({ ...neu }));
}

export function setzeKontext(teil: Partial<FeedbackKontext>): void {
  setzeAktuell(mische(aktuell, teil));
}

export function loescheLektionKontext(): void {
  setzeAktuell(ohneLektion(aktuell));
}

/** Hears every change of view, lesson or step (not of the last input: that is typed text). */
export function beobachteOrt(h: (k: FeedbackKontext) => void): () => void {
  hoerer.add(h);
  return () => hoerer.delete(h);
}

/** A copy, so callers cannot change the store by accident. */
export function leseKontext(): FeedbackKontext {
  return { ...aktuell };
}

/**
 * Which context belongs to the draft being written. A draft keeps the context of the
 * place where it was started, even if the learner changes lesson before sending it.
 * A new draft (empty text) always starts with the current context.
 */
export function entwurfKontext(
  gemerkt: FeedbackKontext | null,
  text: string,
  jetzt: FeedbackKontext,
): FeedbackKontext {
  if (text.trim() === "") return jetzt;
  return gemerkt ?? jetzt;
}

/** For tests only. */
export function setzeKontextZurueck(): void {
  aktuell = { ...LEER };
}
