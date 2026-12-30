import type { FeedbackArt } from "../../../typen/FeedbackArt";
import type { MarkierungsZiel } from "./markierung";

/**
 * The round button and the "Feedback" button live in their own small React root (so
 * main.tsx needs only one import line). They reach the feedback dialog, which the shell owns,
 * through this channel. Without a shell (vault not yet chosen) nobody listens and the
 * buttons stay hidden: feedback needs an open vault anyway.
 */
export interface FeedbackAnfrage {
  /** Go straight to "Stelle markieren". */
  markieren?: boolean;
  /** A mark that is already known, e.g. from a text selection. */
  markierung?: MarkierungsZiel;
  /** Id of the novelty the feedback is about (Bau › Neuerungen), saved as `neuerung`. */
  neuerung?: string;
  /** Pre-selected feedback kind (e.g. `"fehler"` from the crash banner). */
  art?: FeedbackArt;
  /** Pre-filled feedback sentence (applied only when the current draft text is empty). */
  text?: string;
  /** Automatically tick "Technische Log-Zeilen anhängen (ohne Lerndaten)" (CR2632). */
  mitLog?: boolean;
  /** Pre-formatted, strictly redacted Markdown: crash diagnosis (CR2632) or Glasbox excerpt (GB-03). */
  absturzDiagnose?: string;
  /** Called once `absturzDiagnose` has been saved with the feedback (e.g. to dismiss the crash banner). */
  onGesendet?: () => void;
}

type Hoerer = (a: FeedbackAnfrage) => void;

const hoerer = new Set<Hoerer>();
const beobachter = new Set<() => void>();
let offen = false;

function melde() {
  beobachter.forEach((b) => b());
}

/** Returns false when no dialog listens (no vault open yet). */
export function fordereFeedbackAn(a: FeedbackAnfrage = {}): boolean {
  if (hoerer.size === 0) return false;
  hoerer.forEach((h) => h(a));
  return true;
}

export function hoereFeedbackAnfragen(h: Hoerer): () => void {
  hoerer.add(h);
  melde();
  return () => {
    hoerer.delete(h);
    melde();
  };
}

/** The dialog or the marking layer is showing; the buttons step aside then. */
export function setzeFeedbackOffen(wert: boolean): void {
  if (offen === wert) return;
  offen = wert;
  melde();
}

export interface FeedbackLage {
  bereit: boolean;
  offen: boolean;
}

let lage: FeedbackLage = { bereit: false, offen: false };

/** Snapshot for `useSyncExternalStore`: the same object until something changes. */
export function feedbackLage(): FeedbackLage {
  const bereit = hoerer.size > 0;
  if (lage.bereit !== bereit || lage.offen !== offen) lage = { bereit, offen };
  return lage;
}

export function beobachteFeedback(b: () => void): () => void {
  beobachter.add(b);
  return () => beobachter.delete(b);
}

/** For tests only. */
export function setzeAnfragenZurueck(): void {
  hoerer.clear();
  offen = false;
  lage = { bereit: false, offen: false };
  melde();
}
