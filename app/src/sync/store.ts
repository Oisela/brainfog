import { lies, schreib } from "../einstellungen/speicher";
import {
  istOfflineFehler,
  letzteDateienAusBericht,
  syncFehlerText,
  syncV2Abgleichen,
  syncV2KonfigLesen,
  type DateikonfliktDto,
  type SyncDateieintrag,
  type SyncV2KonfigAntwort,
  type SyncV2Stand,
} from "./befehle";

const PAUSE_KEY = "lern.syncV2.pausiert";

/** Local timestamp as `YYYY-MM-DDTHH:mm` so `zeitpunktText` shows local time without UTC shift. */
export function lokalZeitIso(d: Date = new Date()): string {
  const z = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
}

export interface SyncV2Zustand {
  stand: SyncV2Stand;
  pausiert: boolean;
  fortschritt: number | null;
  letzteDateien: SyncDateieintrag[];
  zuletzt: string | null;
  fehler: string | null;
  konflikte: DateikonfliktDto[];
  konfigAntwort: SyncV2KonfigAntwort | null;
}

function initialZustand(): SyncV2Zustand {
  return {
    stand: "synchron",
    pausiert: lies(PAUSE_KEY) === "1",
    fortschritt: null,
    letzteDateien: [],
    zuletzt: null,
    fehler: null,
    konflikte: [],
    konfigAntwort: null,
  };
}

let zustand: SyncV2Zustand = initialZustand();
const hoerer = new Set<() => void>();

function melden() {
  for (const fn of hoerer) fn();
}

function aktualisiere(teil: Partial<SyncV2Zustand>) {
  zustand = { ...zustand, ...teil };
  melden();
}

export const syncV2Store = {
  abonniere(fn: () => void): () => void {
    hoerer.add(fn);
    return () => hoerer.delete(fn);
  },

  zustand(): SyncV2Zustand {
    return zustand;
  },

  setzeKonfigAntwort(antwort: SyncV2KonfigAntwort) {
    aktualisiere({ konfigAntwort: antwort });
  },

  async konfigLaden(): Promise<SyncV2KonfigAntwort | null> {
    try {
      const antwort = await syncV2KonfigLesen();
      aktualisiere({ konfigAntwort: antwort });
      return antwort;
    } catch {
      return null;
    }
  },

  setzePausiert(pausiert: boolean) {
    schreib(PAUSE_KEY, pausiert ? "1" : "0");
    aktualisiere({ pausiert });
  },

  togglePause() {
    syncV2Store.setzePausiert(!zustand.pausiert);
  },

  async jetztAbgleichen(): Promise<void> {
    if (zustand.stand === "laeuft" || zustand.pausiert) return;
    aktualisiere({ stand: "laeuft", fortschritt: 20, fehler: null });
    try {
      const bericht = await syncV2Abgleichen();
      const konflikte = bericht.konflikte;
      aktualisiere({
        stand: konflikte.length > 0 ? "konflikt" : "synchron",
        fortschritt: null,
        letzteDateien: letzteDateienAusBericht(bericht),
        zuletzt: lokalZeitIso(),
        konflikte,
        fehler: null,
      });
    } catch (e) {
      const text = syncFehlerText(e);
      aktualisiere({
        stand: istOfflineFehler(text) ? "offline" : "fehler",
        fortschritt: null,
        fehler: text,
      });
    }
  },

  konfliktAlsGeloestEntfernen(pfad: string) {
    const rest = zustand.konflikte.filter((k) => k.pfad !== pfad);
    aktualisiere({
      konflikte: rest,
      stand: rest.length > 0 ? "konflikt" : zustand.stand === "konflikt" ? "synchron" : zustand.stand,
    });
  },

  /** Clears runtime state, conflicts, errors, recent files, timestamp, and pause flag on disconnect. */
  laufzeitZuruecksetzen() {
    schreib(PAUSE_KEY, "0");
    aktualisiere({
      stand: "synchron",
      pausiert: false,
      fortschritt: null,
      letzteDateien: [],
      zuletzt: null,
      fehler: null,
      konflikte: [],
    });
  },

  resetFuerTest() {
    zustand = initialZustand();
    melden();
  },
};
