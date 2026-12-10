import { lies, schreib } from "../../einstellungen/speicher";
import type { AdminAbBereich } from "./AdminRegieDaten";
import { erzeugeLiveAbVarianten, type LiveAbAnfrage, type LiveAbVariante } from "./kalibrierungStore";

export interface BgLaufendJob {
  id: string;
  key: string;
  titel: string;
  bereich: AdminAbBereich;
  gestartetAm: number;
}

export interface BgBereitJob {
  id: string;
  key: string;
  bereich: AdminAbBereich;
  titel: string;
  paar: [LiveAbVariante, LiveAbVariante];
  runde: number;
  stammbaum: string[];
  modell: string;
  kostenUsd: number;
}

export interface BgFehlerJob {
  id: string;
  key: string;
  titel: string;
  fehler: string;
}

export interface AbHintergrundStand {
  laufend: readonly BgLaufendJob[];
  bereit: readonly BgBereitJob[];
  fehler: readonly BgFehlerJob[];
  adminConf: number;
  indConf: number;
  letzterAdminBereich: AdminAbBereich;
  letzterAdminKey: string | null;
  letzterRegieKey: string | null;
}

const BEREIT_KEY = "brainfog.ab.bg.bereit.v1";
const ADMIN_CONF_KEY = "brainfog.ab.conf.admin.v1";
const IND_CONF_KEY = "brainfog.ab.conf.ind.v1";
const LETZTER_KEY = "brainfog.ab.letzter.key.v1";
const LETZTER_REGIE_KEY = "brainfog.ab.letzter.regie.v1";
const LETZTER_BEREICH_KEY = "brainfog.ab.letzter.bereich.v1";

function ladeZahl(key: string, fallback: number): number {
  const roh = Number(lies(key));
  return Number.isFinite(roh) && roh >= 20 && roh <= 100 ? roh : fallback;
}

function ladeBereit(): BgBereitJob[] {
  try {
    const roh = lies(BEREIT_KEY);
    if (!roh) return [];
    const arr = JSON.parse(roh);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function speichereBereit(liste: readonly BgBereitJob[]) {
  try {
    // Keep up to 12 ready background generations in localStorage so navigation/reloads never lose work.
    schreib(BEREIT_KEY, JSON.stringify(liste.slice(-12)));
  } catch {
    // Ignore quota errors in restricted contexts.
  }
}

function ladeBereich(): AdminAbBereich {
  const roh = lies(LETZTER_BEREICH_KEY);
  return roh === "regie" || roh === "minilektion" ? roh : "kacheln";
}

let stand: AbHintergrundStand = {
  laufend: [],
  bereit: ladeBereit(),
  fehler: [],
  adminConf: ladeZahl(ADMIN_CONF_KEY, 80),
  indConf: ladeZahl(IND_CONF_KEY, 80),
  letzterAdminBereich: ladeBereich(),
  letzterAdminKey: lies(LETZTER_KEY) || null,
  letzterRegieKey: lies(LETZTER_REGIE_KEY) || null,
};

const hoerer = new Set<() => void>();

function aktualisiere(teil: Partial<AbHintergrundStand>) {
  stand = { ...stand, ...teil };
  for (const h of hoerer) h();
}

/**
 * Module-level persistent store for Admin & Individual A/B training:
 * keeps background LLM generations running across tab/page switches, persists finished pairs
 * and confidence levels in localStorage, and remembers the last active item.
 */
export const abHintergrundStore = {
  abonniere(fn: () => void): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },

  stand(): AbHintergrundStand {
    return stand;
  },

  setzeAdminConf(wert: number) {
    schreib(ADMIN_CONF_KEY, String(wert));
    aktualisiere({ adminConf: wert });
  },

  setzeIndConf(wert: number) {
    schreib(IND_CONF_KEY, String(wert));
    aktualisiere({ indConf: wert });
  },

  merkePosition(bereich: AdminAbBereich, key: string) {
    schreib(LETZTER_BEREICH_KEY, bereich);
    if (bereich === "kacheln") {
      schreib(LETZTER_KEY, key);
      aktualisiere({ letzterAdminBereich: bereich, letzterAdminKey: key });
    } else {
      schreib(LETZTER_REGIE_KEY, key);
      aktualisiere({ letzterAdminBereich: bereich, letzterRegieKey: key });
    }
  },

  starteHintergrundJob(opts: {
    anfrage: LiveAbAnfrage;
    bereich: AdminAbBereich;
    titel: string;
    rundeNachher: number;
    basisStammbaum: readonly string[];
    gewinnerTitel: string;
    keinePasst: boolean;
  }): string {
    const jobId = `bg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const eintrag: BgLaufendJob = {
      id: jobId,
      key: opts.anfrage.vorlage_key,
      titel: opts.titel,
      bereich: opts.bereich,
      gestartetAm: Date.now(),
    };
    aktualisiere({ laufend: [...stand.laufend, eintrag] });

    void erzeugeLiveAbVarianten(opts.anfrage)
      .then((res) => {
        const logZeile = opts.keinePasst
          ? `Runde ${opts.rundeNachher + 1} (${res.modell}): 2 komplett neue Live-Varianten („${opts.anfrage.feedback}“)`
          : `Runde ${opts.rundeNachher + 1} (${res.modell}): Gewinner „${opts.gewinnerTitel}“ im Hintergrund verbessert („${opts.anfrage.feedback}“)`;
        const bereitNeu: BgBereitJob[] = [
          ...stand.bereit.filter((b) => b.key !== opts.anfrage.vorlage_key),
          {
            id: jobId,
            key: opts.anfrage.vorlage_key,
            bereich: opts.bereich,
            titel: opts.titel,
            paar: [res.variante_a, res.variante_b],
            runde: opts.rundeNachher,
            stammbaum: [...opts.basisStammbaum, logZeile],
            modell: res.modell,
            kostenUsd: res.kosten_usd,
          },
        ];
        speichereBereit(bereitNeu);
        aktualisiere({
          laufend: stand.laufend.filter((j) => j.id !== jobId),
          bereit: bereitNeu,
        });
      })
      .catch((err) => {
        aktualisiere({
          laufend: stand.laufend.filter((j) => j.id !== jobId),
          fehler: [
            ...stand.fehler,
            { id: jobId, key: opts.anfrage.vorlage_key, titel: opts.titel, fehler: String(err) },
          ],
        });
      });

    return jobId;
  },

  entnehmeBereit(jobId: string): BgBereitJob | null {
    const gefunden = stand.bereit.find((b) => b.id === jobId) ?? null;
    if (!gefunden) return null;
    const rest = stand.bereit.filter((b) => b.id !== jobId);
    speichereBereit(rest);
    aktualisiere({ bereit: rest });
    return gefunden;
  },

  entnehmeErstenBereit(): BgBereitJob | null {
    const erster = stand.bereit[0] ?? null;
    if (!erster) return null;
    const rest = stand.bereit.slice(1);
    speichereBereit(rest);
    aktualisiere({ bereit: rest });
    return erster;
  },

  schliesseFehler(jobId: string) {
    aktualisiere({ fehler: stand.fehler.filter((f) => f.id !== jobId) });
  },
};
