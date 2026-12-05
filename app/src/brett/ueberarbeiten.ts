import { sendeAnTutor } from "../tutor/anfrage";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { protokolliere, type BrettEreignis } from "./api";

/** How long a redrawn tile stays blurred at most when the round never reports its end. */
export const UEBERARBEITUNG_MAX_MS = 10 * 60 * 1000;

export type Ueberarbeitung = "laeuft" | "fertig";

/**
 * The tiles the tutor redraws at his request (KU1), from the log of one whiteboard: the last
 * `wb_ueberarbeitung` of a tile says `laeuft` (blurred, not usable) or `fertig` ("Von hier weiter");
 * `weiter` takes it out again. Computed, never stored.
 */
export function ueberarbeitungen(verlauf: BrettEreignis[]): Map<string, Ueberarbeitung> {
  const aus = new Map<string, Ueberarbeitung>();
  for (const e of verlauf) {
    if (e.art !== "wb_ueberarbeitung") continue;
    const { kachel, zustand } = e as unknown as { kachel: string; zustand: string };
    if (zustand === "laeuft" || zustand === "fertig") aus.set(kachel, zustand);
    else aus.delete(kachel);
  }
  return aus;
}

/**
 * Asks the tutor to redraw a tile and logs that it is at work (`laeuft`); when his round ends it
 * logs `fertig`. `false` when no tutor listens: then nothing is logged and nothing blurs.
 */
export function ueberarbeiteKachel(brett: string, kachel: string, auftrag: string): boolean {
  if (!sendeAnTutor({ aktion: "weiter", text: auftrag })) return false;
  const schreibe = (zustand: "laeuft" | "fertig" | "weiter") => protokolliere({ art: "wb_ueberarbeitung", brett, kachel, zustand }).catch(() => {});
  void schreibe("laeuft");
  let lief = false;
  let abbestellen = () => {};
  const frist = setTimeout(() => ende(), UEBERARBEITUNG_MAX_MS);
  function ende() {
    clearTimeout(frist);
    abbestellen();
    void schreibe("fertig");
  }
  abbestellen = freiSteuerung.abonniere(() => {
    if (freiSteuerung.laeuft()) lief = true;
    else if (lief) ende();
  });
  return true;
}

/** "Von hier weiter" (KU1): the tutor goes on from the block that holds the tile; the mark is taken off. */
export function vonHierWeiter(brett: string, kachel: string): boolean {
  const text = `Die Kachel ${kachel} ist überarbeitet. Mach von dort weiter: spiel die Lektion ab dem Block, in dem sie liegt, noch einmal weiter.`;
  if (!sendeAnTutor({ aktion: "weiter", text })) return false;
  void protokolliere({ art: "wb_ueberarbeitung", brett, kachel, zustand: "weiter" }).catch(() => {});
  return true;
}
