import { invoke } from "@tauri-apps/api/core";
import { leseAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";

/**
 * The text of a recorded lecture (VL4), written in the shell in the background. Here is what the
 * status bar shows: how far it is, stop, go on, and Scribe with its price before.
 */

export type TextWeg = "lokal" | "scribe";

export const VORLESUNG_WEG_KEY = "lern.vorlesungWeg";

/** How a lecture is written after the recording, his choice in Einstellungen › Sprache. */
export function gemerkterTextWeg(): TextWeg {
  return lies(VORLESUNG_WEG_KEY) === "scribe" ? "scribe" : "lokal";
}

export function merkeTextWeg(weg: TextWeg): void {
  schreib(VORLESUNG_WEG_KEY, weg);
}

export interface TextStand {
  id: string;
  titel: string;
  weg: TextWeg;
  bis: number;
  dauer: number;
  fertig: boolean;
  abgebrochen: boolean;
  fehler: string | null;
}

export interface TextOffen {
  id: string;
  titel: string;
  bis: number;
  dauer: number;
}

export interface ScribePreis {
  usd: number;
  fachwoerter: number;
  ausgegeben_usd: number;
  grenze_usd: number;
}

export interface TextApi {
  start(id: string, weg: TextWeg): Promise<TextStand>;
  stand(): Promise<TextStand | null>;
  abbrechen(): Promise<TextStand | null>;
  quittieren(): Promise<void>;
  offen(): Promise<TextOffen[]>;
  preis(id: string): Promise<ScribePreis>;
}

export const tauriTextApi: TextApi = {
  start: (id, weg) => invoke("vorlesung_text_start", { id, weg }),
  stand: () => invoke("vorlesung_text_stand"),
  abbrechen: () => invoke("vorlesung_text_abbrechen"),
  quittieren: () => invoke("vorlesung_text_quittieren"),
  offen: () => invoke("vorlesung_text_offen"),
  preis: (id) => invoke("vorlesung_scribe_preis", { id }),
};

export interface TextZustand {
  stand: TextStand | null;
  offen: TextOffen[];
  /** Scribe's price, asked for before he says yes. */
  frage: { id: string; preis: ScribePreis } | null;
  meldung: string | null;
}

/** Percent of the recording that has text. */
export const prozent = (bis: number, dauer: number) => (dauer > 0 ? Math.min(100, Math.floor((bis / dauer) * 100)) : 100);

/** `0,38 $` in German, `$0.38` in English. */
export const dollar = (usd: number, sprache: AppSprache = leseAppSprache()) =>
  sprache === "en" ? `$${usd.toFixed(2)}` : `${usd.toFixed(2).replace(".", ",")} $`;

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function bauVorlesungText(api: TextApi, takt = 2000) {
  let z: TextZustand = { stand: null, offen: [], frage: null, meldung: null };
  const hoerer = new Set<() => void>();
  let uhrId: ReturnType<typeof setInterval> | null = null;
  let gen = 0;
  let frageGen = 0;

  const setze = (neu: Partial<TextZustand>) => {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  };
  const stoppeUhr = () => {
    if (uhrId !== null) clearInterval(uhrId);
    uhrId = null;
  };
  const mitStand = (stand: TextStand | null, meinGen = gen) => {
    if (meinGen !== gen) return;
    setze({ stand: stand ?? null });
    if (!stand || stand.fertig) return stoppeUhr();
    uhrId ??= setInterval(() => {
      const g = gen;
      api.stand().then((s) => mitStand(s, g), () => {});
    }, takt);
  };
  const offenNeu = async (meinGen: number) => {
    const offen = await api.offen();
    if (meinGen !== gen) return;
    setze({ offen: Array.isArray(offen) ? offen : [] });
  };

  const t = {
    abonniere(f: () => void) {
      hoerer.add(f);
      return () => void hoerer.delete(f);
    },
    zustand: (): TextZustand => z,
    /** What runs and what stopped half way. Quiet without a shell. */
    async pruefe() {
      const g = ++gen;
      try {
        mitStand((await api.stand()) ?? null, g);
        await offenNeu(g);
      } catch {
        /* no shell */
      }
    },
    async start(id: string, weg: TextWeg) {
      const g = ++gen;
      frageGen++;
      try {
        setze({ meldung: null, frage: null });
        mitStand(await api.start(id, weg), g);
        if (g === gen) setze({ offen: z.offen.filter((o) => o.id !== id) });
      } catch (e) {
        if (g === gen) setze({ meldung: text(e) });
      }
    },
    async abbrechen() {
      const g = ++gen;
      try {
        stoppeUhr();
        mitStand(await api.abbrechen(), g);
      } catch (e) {
        if (g === gen) setze({ meldung: text(e) });
      }
    },
    /** Takes a finished run off the bar; one that stopped half way shows as "go on" again. */
    async schliessen() {
      const g = ++gen;
      frageGen++;
      stoppeUhr();
      try {
        await api.quittieren();
        if (g !== gen) return;
        setze({ stand: null, meldung: null });
        await offenNeu(g);
      } catch (e) {
        if (g === gen) setze({ meldung: text(e) });
      }
    },
    /** First step of "Mit Scribe neu schreiben": the price, before anything is sent. */
    async fragScribe(id: string) {
      const fg = ++frageGen;
      try {
        const preis = await api.preis(id);
        if (fg !== frageGen) return;
        setze({ frage: { id, preis }, meldung: null });
      } catch (e) {
        if (fg === frageGen) setze({ meldung: text(e) });
      }
    },
    verwirf() {
      frageGen++;
      setze({ frage: null, meldung: null });
    },
  };
  return t;
}

export const vorlesungText = bauVorlesungText(tauriTextApi);
