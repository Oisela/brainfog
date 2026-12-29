import { lies, schreib } from "../einstellungen/speicher";
import {
  istOfflineFehler,
  letzteDateienAusBericht,
  syncFehlerText,
  syncV2Abgleichen,
  syncV2KonfigLesen,
  type DateikonfliktDto,
  type SyncDateieintrag,
  type SyncV2Konfig,
  type SyncV2KonfigAntwort,
  type SyncV2Stand,
} from "./befehle";

const PAUSE_KEY = "lern.syncV2.pausiert";
const STANDARD_TAKT_S = 30;
const MIN_TAKT_S = 5;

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
let schedulerNutzer = 0;
let autoTimer: number | null = null;
let geplanterTaktMs: number | null = null;
let konfigLaedt: Promise<SyncV2KonfigAntwort | null> | null = null;

function melden() {
  for (const fn of hoerer) fn();
}

function taktMs(konfig: SyncV2Konfig | undefined): number {
  const sek = konfig?.takt_s;
  const gueltig = typeof sek === "number" && Number.isFinite(sek) && sek >= MIN_TAKT_S ? sek : STANDARD_TAKT_S;
  return gueltig * 1000;
}

function darfAutoSyncen(): boolean {
  const ziel = zustand.konfigAntwort?.konfig?.ziel;
  return (
    schedulerNutzer > 0 &&
    ziel !== undefined &&
    ziel !== "aus" &&
    !zustand.pausiert &&
    zustand.stand !== "konflikt" &&
    zustand.stand !== "fehler"
  );
}

function stoppeTimer() {
  if (autoTimer !== null) {
    window.clearTimeout(autoTimer);
    autoTimer = null;
  }
  geplanterTaktMs = null;
}

function planeAutoSync() {
  if (!darfAutoSyncen() || zustand.stand === "laeuft") {
    stoppeTimer();
    return;
  }
  const ms = taktMs(zustand.konfigAntwort?.konfig);
  if (autoTimer !== null && geplanterTaktMs === ms) return;
  stoppeTimer();
  geplanterTaktMs = ms;
  autoTimer = window.setTimeout(() => {
    autoTimer = null;
    geplanterTaktMs = null;
    if (darfAutoSyncen()) void syncV2Store.jetztAbgleichen(true);
  }, ms);
}

function beiOnline() {
  if (darfAutoSyncen() && zustand.stand !== "laeuft") {
    void syncV2Store.jetztAbgleichen(true);
  }
}

function aktualisiere(teil: Partial<SyncV2Zustand>) {
  zustand = { ...zustand, ...teil };
  planeAutoSync();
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

  /** Starts the central periodic Sync v2 scheduler (and online listener); returns its stop handle. */
  autoSyncStarten(): () => void {
    let aktiv = true;
    schedulerNutzer += 1;
    if (schedulerNutzer === 1) {
      window.addEventListener("online", beiOnline);
      planeAutoSync();
    }
    void syncV2Store.konfigLaden();
    return () => {
      if (!aktiv) return;
      aktiv = false;
      schedulerNutzer = Math.max(0, schedulerNutzer - 1);
      if (schedulerNutzer === 0) {
        stoppeTimer();
        window.removeEventListener("online", beiOnline);
      }
    };
  },

  setzeKonfigAntwort(antwort: SyncV2KonfigAntwort, fehlerZuruecksetzen = false) {
    const teil: Partial<SyncV2Zustand> = { konfigAntwort: antwort };
    if (fehlerZuruecksetzen && zustand.stand === "fehler") {
      teil.stand = "synchron";
      teil.fehler = null;
    }
    aktualisiere(teil);
  },

  konfigLaden(): Promise<SyncV2KonfigAntwort | null> {
    if (konfigLaedt) return konfigLaedt;
    konfigLaedt = (async () => {
      try {
        const antwort = await syncV2KonfigLesen();
        aktualisiere({ konfigAntwort: antwort });
        return antwort;
      } catch {
        return null;
      } finally {
        konfigLaedt = null;
      }
    })();
    return konfigLaedt;
  },

  setzePausiert(pausiert: boolean) {
    schreib(PAUSE_KEY, pausiert ? "1" : "0");
    aktualisiere({ pausiert });
  },

  togglePause() {
    syncV2Store.setzePausiert(!zustand.pausiert);
  },

  async jetztAbgleichen(automatisch = false): Promise<void> {
    if (zustand.stand === "laeuft" || zustand.pausiert) return;
    aktualisiere({ stand: "laeuft", fortschritt: 20, fehler: null });
    try {
      const bericht = await syncV2Abgleichen(automatisch);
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
    stoppeTimer();
    konfigLaedt = null;
    if (schedulerNutzer > 0) {
      window.removeEventListener("online", beiOnline);
      schedulerNutzer = 0;
    }
    zustand = initialZustand();
    melden();
  },
};
