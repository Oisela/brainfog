import type { BildAnhang } from "./frei/api";

// "weiter": the board asks for its next step (B7); the text goes as it is.
export type TutorAktion = "erklaeren" | "uebersetzen" | "weiter";

export interface TutorAnfrage {
  aktion: TutorAktion;
  text: string;
  /** The place as a picture, where the page has no text layer (WBB3). */
  bild?: BildAnhang;
}

type TutorHoerer = (a: TutorAnfrage) => void;

const hoerer = new Set<TutorHoerer>();
const beobachter = new Set<() => void>();

function melde() {
  for (const b of beobachter) b();
}

/** Whether a tutor sidebar or panel is currently listening for questions. */
export function tutorHoertZu(): boolean {
  return hoerer.size > 0;
}

export function beobachteTutorAnfragen(b: () => void): () => void {
  beobachter.add(b);
  return () => {
    beobachter.delete(b);
  };
}

/**
 * Sends a question for marked text to the active tutor sidebar.
 * Returns true if a sidebar handled it.
 */
export function sendeAnTutor(a: TutorAnfrage): boolean {
  if (hoerer.size === 0) return false;
  for (const h of hoerer) h(a);
  return true;
}

export function hoereTutorAnfragen(h: TutorHoerer): () => void {
  hoerer.add(h);
  melde();
  return () => {
    hoerer.delete(h);
    melde();
  };
}

/** `kennung`: what goes unseen with the question begun by `text` ("Frage dazu" on the board, finding 6). */
type VorlageHoerer = (text: string, kennung?: string) => void;
export interface TutorFokusOptionen {
  wurzel?: ParentNode | null;
  hinweis?: string;
}
type FokusHoerer = (opts?: TutorFokusOptionen) => boolean;
const vorlagen = new Set<VorlageHoerer>();
const oeffner = new Set<() => void>();
const fokusHoerer = new Set<FokusHoerer>();

/** Puts a question into the field of Hans' bar without sending it (the suggestions on the page). */
export function legeVor(text: string, kennung?: string): void {
  for (const h of vorlagen) h(text, kennung);
}

export function hoereVorlagen(h: VorlageHoerer): () => void {
  vorlagen.add(h);
  return () => {
    vorlagen.delete(h);
  };
}

/** Unfolds Hans' bar when a tutor turn starts outside the bar (e.g. Nachübung on Cortex). */
export function oeffneTutorLeiste(): void {
  for (const h of oeffner) h();
}

export function hoereTutorOeffnen(h: () => void): () => void {
  oeffner.add(h);
  return () => {
    oeffner.delete(h);
  };
}

/**
 * Opens the tutor bar if collapsed and focuses `[data-testid="frei-feld"]`.
 * Returns true if the input field was reached and focused, false otherwise.
 */
export function fokussiereTutorFeld(opts?: TutorFokusOptionen): boolean {
  oeffneTutorLeiste();
  for (const h of fokusHoerer) {
    if (h(opts)) return true;
  }
  const feld =
    opts?.wurzel?.querySelector<HTMLElement>('[data-testid="frei-feld"]') ??
    (typeof document !== "undefined" ? document.querySelector<HTMLElement>('[data-testid="frei-feld"]') : null);
  if (!feld || feld.closest(".hans-spalte-zu")) return false;
  feld.scrollIntoView?.({ block: "nearest" });
  feld.focus();
  return true;
}

export function hoereTutorFokus(h: FokusHoerer): () => void {
  fokusHoerer.add(h);
  return () => {
    fokusHoerer.delete(h);
  };
}

/** Formats the question for the tutor. */
export function frageAusAuswahl(aktion: TutorAktion, text: string): string {
  const zitat = text.trim();
  if (aktion === "weiter") return zitat;
  return aktion === "erklaeren"
    ? `Erkläre: „${zitat}“`
    : `Übersetze ins Deutsche (bzw. ins Englische, wenn schon deutsch): „${zitat}“`;
}

/** For tests only. */
export function setzeTutorAnfragenZurueck(): void {
  hoerer.clear();
  beobachter.clear();
  vorlagen.clear();
  oeffner.clear();
  fokusHoerer.clear();
}
