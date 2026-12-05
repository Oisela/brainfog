import { vorschau } from "./vorschau";

/**
 * BG1: a bigger preparation on a whiteboard. A round of the tutor that still shows nothing after
 * `LANG_AB_MS` (theory, a small lesson, a big tile) goes on in the background: the board reserves a
 * dashed frame for it, the status bar says so, and he can leave. Once the round is over the frame
 * says „Start“, and only his click lets the answer play: the tutor never starts to talk by itself
 * after a long wait. A round that failed shows its error and „Nochmal“.
 */

/** As the core's `bretter::vorbereitung::LANG_AB_MS` (a test reads that line). */
export const LANG_AB_MS = 10_000;

/** As the core's `bretter::vorbereitung::lang`. */
export const lang = (dauerMs: number) => dauerMs >= LANG_AB_MS;

export type Halt = {
  brett: string;
  art: "laeuft" | "fertig" | "fehler";
  /** When the round began, ms. */
  seit: number;
  fehler?: string;
  /** Asks the same once more („Nochmal“). */
  nochmal?: () => void;
};

let jetzt: Halt | null = null;
/** He clicked the status bar: the board glides to the frame once it shows. */
let zeigen = false;
/** The round being watched: its count, board, start and the timer that makes it long. */
let lauf: { n: number; brett: string; seit: number; uhr: ReturnType<typeof setTimeout> } | null = null;
const hoerer = new Set<() => void>();

function setze(h: Halt | null) {
  if (h === jetzt) return;
  jetzt = h;
  for (const fn of hoerer) fn();
}

/** A preview of this board plays already: the tutor talks, this is no waiting. */
const spieltSchon = (brett: string) => {
  const v = vorschau.zustand();
  return !!v && (v.stand.id === brett || v.stand.id === "");
};

export const halten = {
  zustand: (): Halt | null => jetzt,
  /** The board's answer waits: while the round runs and until „Start“. */
  haelt: (brett: string): boolean => jetzt?.brett === brett,
  abonniere(fn: () => void): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  /** Round `n` on `brett` begins (`FreiSteuerung.frage`). */
  beginne(n: number, brett: string | null, nochmal: () => void) {
    if (lauf) clearTimeout(lauf.uhr);
    lauf = null;
    // A question in between replaces the round that prepares: the frame stays and waits for that one.
    if (jetzt?.art === "laeuft" && jetzt.brett === brett) {
      lauf = { n, brett, seit: jetzt.seit, uhr: setTimeout(() => {}, 0) };
      jetzt = { ...jetzt, nochmal };
      return;
    }
    // He asked anew: what waited for „Start“ is his to see with this round.
    setze(null);
    if (!brett) return;
    const seit = Date.now();
    lauf = {
      n,
      brett,
      seit,
      uhr: setTimeout(() => {
        if (lauf?.n !== n || spieltSchon(brett)) return;
        setze({ brett, art: "laeuft", seit, nochmal });
      }, LANG_AB_MS),
    };
  },
  /** Round `n` ended; `fehler` if it failed. A round that was not long leaves nothing behind. */
  ende(n: number, fehler?: string | null) {
    if (lauf?.n !== n) return;
    clearTimeout(lauf.uhr);
    lauf = null;
    if (jetzt?.art !== "laeuft") return;
    setze(fehler ? { ...jetzt, art: "fehler", fehler } : { ...jetzt, art: "fertig" });
  },
  /** „Start“: the answer plays now. */
  start() {
    if (jetzt?.art === "fertig") setze(null);
  },
  /** „Nochmal“ after an error: the same round again, or `anders` (a plan asks its dot itself). */
  nochmal(anders?: () => void) {
    const h = jetzt;
    if (h?.art !== "fehler") return;
    setze(null);
    (anders ?? h.nochmal)?.();
  },
  /** The status bar's click: the frame's board glides there (the frame takes the wish once). */
  zeige() {
    zeigen = true;
    for (const fn of hoerer) fn();
  },
  /** The frame takes the wish to be shown. */
  nimmZeigen(): boolean {
    const z = zeigen;
    zeigen = false;
    return z;
  },
  /** For tests only. */
  leere() {
    zeigen = false;
    if (lauf) clearTimeout(lauf.uhr);
    lauf = null;
    setze(null);
  },
};
