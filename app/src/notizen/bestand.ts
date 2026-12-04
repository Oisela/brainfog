import { useSyncExternalStore } from "react";
import { faecherUebersicht, notizenListe, type FachZeile, type NotizListe } from "../api";

/** What the sidebar's tree, the view "Notizen" and the quick switcher all show. */
export interface Bestand {
  /** `null` while the notes are read the first time. */
  liste: NotizListe | null;
  /** Subjects and fields; empty if unreadable, every note is a free note then. */
  faecher: readonly FachZeile[];
  fehler: string | null;
}

export interface NotizBestand {
  zustand: () => Bestand;
  abonniere: (f: () => void) => () => void;
  /** Reads the notes again, after anything that changed them. */
  laden: () => Promise<void>;
  /** Reads the subjects again: a priority or a new field moves them. */
  ladeFaecher: () => Promise<void>;
  /** Forgets everything (tests). */
  vonVorn: () => void;
}

const LEER: Bestand = { liste: null, faecher: [], fehler: null };

/**
 * One copy of the notes for every place that shows them: the tree lives in the sidebar, the page
 * in the main area, and a move in one must show in the other at once.
 */
export function neuerBestand(): NotizBestand {
  let z = LEER;
  const hoerer = new Set<() => void>();
  function setze(neu: Partial<Bestand>) {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  }
  return {
    zustand: () => z,
    abonniere: (f) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    laden: () =>
      notizenListe().then(
        (liste) => setze({ liste, fehler: null }),
        (e) => setze({ fehler: String(e) }),
      ),
    // Subjects only group and name: without them every note still shows.
    ladeFaecher: () =>
      faecherUebersicht().then(
        (u) => setze({ faecher: u.faecher }),
        () => {},
      ),
    vonVorn: () => setze(LEER),
  };
}

export const notizBestand = neuerBestand();

export function useNotizBestand(): Bestand {
  return useSyncExternalStore(notizBestand.abonniere, notizBestand.zustand);
}
