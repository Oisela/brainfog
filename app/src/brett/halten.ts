import { invoke } from "@tauri-apps/api/core";
import { neueId } from "./api";
import { chat } from "./chat";
import { vorschau } from "./vorschau";
import type { BrettHalt } from "../../../typen/BrettHalt";

/**
 * BG1: a bigger preparation on a whiteboard. A round of the tutor for something bigger (theory, Go
 * of a lesson or exercise, a big tile or small lesson asked for) that still shows nothing after
 * `LANG_AB_MS` goes on in the background: the board reserves a dashed frame for it, the status bar
 * says so, and he can leave. Once the round is over the frame says „Start“, and only his click lets
 * the answer play: the tutor never starts to talk by itself after a long wait. A round that failed
 * shows its error and „Nochmal“. Ordinary rounds (a step of a lesson) play through as before (LA1).
 * The frame is the app's, the run is in the log (`bretter::vorbereitung::halt`), so the frame comes
 * back after a reload or a new start.
 */

/** As the core's `bretter::vorbereitung::LANG_AB_MS` (a test reads that line). */
export const LANG_AB_MS = 10_000;

/** As the core's `bretter::vorbereitung::lang`. */
export const lang = (dauerMs: number) => dauerMs >= LANG_AB_MS;

export type Halt = {
  /** The run's ID in the log. */
  id: string;
  brett: string;
  art: "laeuft" | "fertig" | "fehler";
  /** When the round began, ms. */
  seit: number;
  fehler?: string;
  /** Asks the same once more („Nochmal“). */
  nochmal?: () => void;
};

let jetzt: Halt | null = null;
/** The round being watched: its count, board, start and the timer that makes it long. */
let lauf: { n: number; brett: string; seit: number; uhr?: ReturnType<typeof setTimeout> } | null = null;
/** Boards whose next round prepares something bigger (Theorie, Go). */
const gross = new Set<string>();
/** Boards that currently show an unconfirmed block (playing or waiting for „Weiter“). */
const offeneBloecke = new Set<string>();
/** He clicked the status bar: the board glides to the frame once it shows. */
let zeigen = false;
const hoerer = new Set<() => void>();

function setze(h: Halt | null) {
  if (h === jetzt) return;
  jetzt = h;
  for (const fn of hoerer) fn();
}

/** The log line goes with the frame; a line that cannot be written only costs the way back after a reload. */
const schreibe = (befehl: string, args: Record<string, unknown>) => void Promise.resolve(invoke(befehl, args)).catch(() => {});

/** The frame goes away, and so does its run in the log. */
function weg() {
  if (jetzt) schreibe("tutor_halt_weg", { id: jetzt.id });
  setze(null);
}

/** A preview of this board plays already: the tutor talks, this is no waiting. */
const spieltSchon = (brett: string) => {
  const v = vorschau.zustand();
  return !!v && (v.stand.id === brett || v.stand.id === "");
};

export const halten = {
  zustand: (): Halt | null => jetzt,
  /** The board's answer waits: while the round runs and until „Start“. */
  haelt: (brett: string): boolean => jetzt?.brett === brett && (jetzt.art === "laeuft" || jetzt.art === "fertig"),
  abonniere(fn: () => void): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  /**
   * BG2: a bigger free question runs in the background run `id`, the tutor stays free to talk.
   * The hint stands until the run ends; there is no frame and no „Start“, the tile or the answer
   * shows by itself.
   */
  hintergrund(id: string) {
    setze({ id, brett: "", art: "laeuft", seit: Date.now() });
  },
  hintergrundEnde(id: string) {
    if (jetzt?.id === id) setze(null);
  },
  /** The next round on `brett` prepares something bigger: Theorie, Go of a lesson or an exercise. */
  gross(brett: string) {
    gross.add(brett);
  },
  /** Tracks whether an unconfirmed block sits on `brett` (playing or waiting for „Weiter“). */
  blockOffen(brett: string, offen: boolean) {
    if (offen) offeneBloecke.add(brett);
    else offeneBloecke.delete(brett);
  },
  /**
   * Round `n` on `brett` begins (`FreiSteuerung.frage`); `frei`: the core found his own question
   * bigger by its words (`tutor_hintergrund_ansage`). A round without a board leaves the frame alone.
   */
  beginne(n: number, brett: string | null, nochmal: () => void, frei = false) {
    if (!brett) return;
    const ausGross = gross.delete(brett);
    const istGrossNun = ausGross || frei;
    if (lauf?.uhr) clearTimeout(lauf.uhr);
    lauf = null;
    // A question in between replaces the round that prepares: the frame stays and waits for that one.
    if (jetzt?.art === "laeuft" && jetzt.brett === brett) {
      lauf = { n, brett, seit: jetzt.seit };
      jetzt = { ...jetzt, nochmal };
      return;
    }
    // He asked anew on a board: what waited for „Start“ is his to see with this round.
    if (jetzt) weg();
    // A free question while an unconfirmed block sits on this board must not trigger BG1 and hide it.
    if (!istGrossNun || (!ausGross && (offeneBloecke.has(brett) || chat.zustand().spielt?.brett === brett))) return;
    const seit = Date.now();
    lauf = {
      n,
      brett,
      seit,
      uhr: setTimeout(() => {
        if (lauf?.n !== n || spieltSchon(brett)) return;
        const id = neueId();
        setze({ id, brett, art: "laeuft", seit, nochmal });
        schreibe("tutor_halt_beginne", { id, brett, seit: new Date(seit).toISOString() });
      }, LANG_AB_MS),
    };
  },
  /** Round `n` ended; `fehler` if it failed. A round that was not long leaves nothing behind. */
  ende(n: number, fehler?: string | null) {
    if (lauf?.n !== n) return;
    if (lauf.uhr) clearTimeout(lauf.uhr);
    lauf = null;
    // The hint of a background run (BG2) belongs to that run; only its end takes it away.
    if (jetzt?.art !== "laeuft" || jetzt.brett === "") return;
    schreibe("tutor_halt_ende", { id: jetzt.id, fehler: fehler ?? null });
    setze(fehler ? { ...jetzt, art: "fehler", fehler } : { ...jetzt, art: "fertig" });
  },
  /** „Start“: the answer plays now. */
  start() {
    if (jetzt?.art === "fertig") weg();
  },
  /** „Nochmal“ after an error: the same round again, or `anders` (a plan asks its dot itself). */
  nochmal(anders?: () => void) {
    const h = jetzt;
    if (h?.art !== "fehler") return;
    weg();
    (anders ?? h.nochmal)?.();
  },
  /** The status bar's cross after an error or ready mark: the frame and its run go away. */
  verwirf() {
    if (jetzt?.art === "fehler" || jetzt?.art === "fertig") weg();
  },
  /** After a start or a reload: the frame that still waits comes back from the log. */
  async zurueck() {
    const h = await Promise.resolve(invoke<BrettHalt | null>("tutor_halt_offen")).catch(() => null);
    if (!h || jetzt) return;
    const seit = Date.parse(h.seit) || Date.now();
    // A round in flight did not survive the reload of the view: nobody here waits for its answer.
    if (h.art === "bereit") setze({ id: h.id, brett: h.brett, art: "fertig", seit });
    else setze({ id: h.id, brett: h.brett, art: "fehler", seit, fehler: h.fehler ?? "Die Vorbereitung ist abgebrochen." });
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
    gross.clear();
    offeneBloecke.clear();
    if (lauf?.uhr) clearTimeout(lauf.uhr);
    lauf = null;
    setze(null);
  },
};
