import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { tauriBrettApi, type BrettApi } from "../brett/api";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import type { ZettelAntwort } from "../../../typen/ZettelAntwort";
import type { ZettelEintrag } from "../../../typen/ZettelEintrag";
import type { ZettelStand } from "../../../typen/ZettelStand";

/** Hans' opening question when the prior-knowledge slip is open at the start of a lesson (0.8, I3). */
export const VORWISSEN_SATZ =
  "Ich habe gesammelt, was das Gehirn schon weiß. **Stimmt das so? Was weißt du noch dazu?**";

export const VORWISSEN_SATZ_EN =
  "I gathered what your brain already knows. **Does this look right? What else do you know about it?**";

export function vorwissenSatz(sprache: AppSprache = leseAppSprache()): string {
  return uebersetze(sprache, VORWISSEN_SATZ, VORWISSEN_SATZ_EN);
}

/** The commands of `app/src-tauri/src/zettel.rs` (0.8, I1/I2/I3); the rules are in the core. */
export const zettelApi = {
  stand: (brett: string) =>
    invoke<ZettelStand | null>("zettel_stand", { brett }),
  antworten: (brett: string) =>
    invoke<ZettelAntwort[]>("zettel_antworten", { brett }),
  tippen: (brett: string, eintrag: string) =>
    invoke<void>("zettel_tippen", { brett, eintrag }),
  ueberspringen: (brett: string) =>
    invoke<void>("zettel_vorwissen_ueberspringen", { brett }),
  schliessen: (brett: string) => invoke<void>("zettel_schliessen", { brett }),
};

/** The slip of board `brett`, read again whenever its history may have grown (the tutor wrote on it). */
export function useZettel(
  brett: string | null,
  api: BrettApi = tauriBrettApi,
): ZettelStand | null {
  return useGelesen(brett, zettelApi.stand, api);
}

function useGelesen<T>(
  brett: string | null,
  lese: (brett: string) => Promise<T | null>,
  api: BrettApi,
): T | null {
  const [stand, setStand] = useState<T | null>(null);
  useEffect(() => {
    setStand(null);
    if (!brett) return;
    let aus = false;
    let weg: (() => void) | undefined;
    let gefragt = 0;
    let gezeigt = 0;
    const lies = () => {
      const nr = ++gefragt;
      // Reads can overtake each other: never go back behind the newest one shown.
      const setze = (s: T | null) => {
        if (aus || nr < gezeigt) return;
        gezeigt = nr;
        setStand(s);
      };
      // Outside the app or a board without a log: no slip.
      void lese(brett).then(setze, () => setze(null));
    };
    lies();
    api.beiVerlauf(lies).then(
      (w) => (aus ? w() : (weg = w)),
      () => {},
    );
    return () => {
      aus = true;
      weg?.();
    };
  }, [brett, lese, api]);
  return stand;
}

export const abgehakt = (s: ZettelStand) =>
  s.eintraege.filter((e) => e.abgehakt).length;
export const fertig = (s: ZettelStand) =>
  s.eintraege.length > 0 && abgehakt(s) === s.eintraege.length;

/** The question currently being discussed: first un-ticked question that already has an answer tile. */
export function aktuelleFrage(s: ZettelStand): ZettelEintrag | null {
  if (s.zettelart !== "frage") return null;
  return s.eintraege.find((e) => !e.abgehakt && e.kachel) ?? null;
}

/**
 * Every question answer tile of board `brett` (0.8, I2), as the core folds it from the history
 * (`zettel::antworten`): the violet number stays after the slip closes or a later one starts.
 */
export function fragenAntworten(
  brett: string | null,
  api: BrettApi = tauriBrettApi,
): ZettelAntwort[] {
  return useGelesen(brett, zettelApi.antworten, api) ?? [];
}
