import { tauriAufnahmeApi, type AufnahmeApi, type DiktatMeldung } from "./api";

export type Phase = "ruhe" | "hoert" | "schreibt";

export interface AufnahmeZustand {
  phase: Phase;
  /** Who is recording: a dictation button or the collecting of thoughts. */
  besitzer: string | null;
  /** While writing down: how many pieces of how many are done. */
  stand: { fertig: number; gesamt: number } | null;
  /** Words understood so far while speaking (live transcript, e.g. ElevenLabs Scribe). */
  teil: string | null;
  /** Non-fatal German notice, e.g. falling back from Scribe to local recognition. */
  hinweis: { besitzer: string; text: string } | null;
  /** The last failure, one sentence for the one who started it. */
  fehler: { besitzer: string; text: string } | null;
}

/** The shell's limit (`MAX_SEKUNDEN`): stopping here keeps the end of what was said. */
export const MAX_MS = 600_000;
/** How long a dictation error stays visible before clearing on its own (0.8, F5, point 6). */
const FEHLER_MS = 6000;

const RUHE: AufnahmeZustand = { phase: "ruhe", besitzer: null, stand: null, teil: null, hinweis: null, fehler: null };

/** How the shell says that the model is missing (`OHNE_MODELL` in src-tauri/src/sprache.rs), in both UI languages. */
export function fehltModell(text: string): boolean {
  return text.includes("Das Sprachmodell fehlt") || text.includes("The speech model is missing");
}

export interface Aufnahme {
  zustand: () => AufnahmeZustand;
  abonniere: (f: () => void) => () => void;
  /** Starts for `besitzer`; `onText` gets the words. Nothing happens while another one runs. */
  starte: (besitzer: string, onText: (text: string) => void) => Promise<void>;
  beende: () => Promise<void>;
  /** Drops what `besitzer` recorded: the microphone is free again, no text comes. */
  breche: (besitzer: string) => void;
  /** The same key starts and ends. */
  umschalte: (besitzer: string, onText: (text: string) => void) => Promise<void>;
  vergissFehler: () => void;
}

/**
 * The one recording of the app: there is one microphone, so any number of buttons share this.
 * The audio itself stays in the shell, here is only who records and how far it is.
 */
export function neueAufnahme(api: AufnahmeApi = tauriAufnahmeApi): Aufnahme {
  let z = RUHE;
  // Who waits for the shell to start, and whether he left while waiting.
  let beginnt: string | null = null;
  let verlassen = false;
  let epoche = 0;
  let abnehmer: ((text: string) => void) | null = null;
  let uhr: ReturnType<typeof setTimeout> | undefined;
  let fehlerUhr: ReturnType<typeof setTimeout> | undefined;
  const hoerer = new Set<() => void>();

  function setze(neu: Partial<AufnahmeZustand>) {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  }

  function zeigeFehler(besitzer: string, text: string, basis: Partial<AufnahmeZustand> = {}) {
    clearTimeout(fehlerUhr);
    setze({ ...basis, fehler: { besitzer, text }, hinweis: null, teil: null });
    fehlerUhr = setTimeout(() => {
      if (z.fehler?.besitzer === besitzer && z.fehler.text === text) setze({ fehler: null });
    }, FEHLER_MS);
  }

  async function starte(besitzer: string, onText: (text: string) => void) {
    if (z.phase !== "ruhe" || beginnt !== null) return;
    const mein = ++epoche;
    beginnt = besitzer;
    verlassen = false;
    abnehmer = onText;
    clearTimeout(fehlerUhr);
    fehlerUhr = undefined;
    setze({ fehler: null, hinweis: null, teil: null });
    const melde = (m: DiktatMeldung) => {
      if (mein !== epoche) return;
      if (beginnt !== besitzer && z.besitzer !== besitzer) return;
      if (m.art === "teil") setze({ teil: m.text || null });
      else if (m.art === "hinweis") setze({ hinweis: { besitzer, text: m.text } });
    };
    try {
      await api.start(melde);
      if (verlassen || mein !== epoche) {
        // Its button is gone: nobody could end this recording, it would run to the limit.
        abnehmer = null;
        await api.abbruch().catch(() => {});
        return;
      }
      setze({ phase: "hoert", besitzer });
      uhr = setTimeout(() => void beende(), MAX_MS);
    } catch (e) {
      abnehmer = null;
      if (mein === epoche) zeigeFehler(besitzer, String(e));
    } finally {
      if (beginnt === besitzer) beginnt = null;
    }
  }

  async function beende() {
    if (z.phase !== "hoert") return;
    const mein = epoche;
    clearTimeout(uhr);
    uhr = undefined;
    const besitzer = z.besitzer ?? "";
    setze({ phase: "schreibt", stand: null, teil: null });
    try {
      const text = await api.stopp((fertig, gesamt) => {
        if (mein === epoche && abnehmer !== null) setze({ stand: { fertig, gesamt } });
      });
      if (mein !== epoche) return;
      const onText = abnehmer;
      abnehmer = null;
      setze({ ...RUHE, hinweis: onText ? z.hinweis : null, fehler: null });
      onText?.(text);
    } catch (e) {
      const hatteAbnehmer = abnehmer !== null;
      abnehmer = null;
      if (mein !== epoche) return;
      // The shell is done with the recording, whatever went wrong.
      if (hatteAbnehmer) zeigeFehler(besitzer, String(e), RUHE);
      else setze(RUHE);
    }
  }

  function breche(besitzer: string) {
    if (z.fehler?.besitzer === besitzer) {
      clearTimeout(fehlerUhr);
      fehlerUhr = undefined;
    }
    if (beginnt === besitzer) verlassen = true;
    if (z.besitzer !== besitzer) return;
    if (z.phase === "hoert") {
      epoche++;
      clearTimeout(uhr);
      uhr = undefined;
      abnehmer = null;
      void api.abbruch().catch(() => {});
      setze(RUHE);
    } else if (z.phase === "schreibt") {
      // The model finishes on its own; only nobody takes the text anymore.
      abnehmer = null;
    }
  }

  return {
    zustand: () => z,
    abonniere: (f) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    starte,
    beende,
    breche,
    umschalte: async (besitzer, onText) => {
      if (z.phase === "ruhe") await starte(besitzer, onText);
      else if (z.phase === "hoert" && z.besitzer === besitzer) await beende();
    },
    // Called on every key in Hans' field: only an error (or a leftover hint once idle) is cleared, a running dictation's hint stays.
    vergissFehler: () => {
      if (!z.fehler && !(z.phase === "ruhe" && z.hinweis)) return;
      clearTimeout(fehlerUhr);
      setze({ fehler: null, ...(z.phase === "ruhe" ? { hinweis: null } : {}) });
    },
  };
}

export const sprachAufnahme = neueAufnahme();
