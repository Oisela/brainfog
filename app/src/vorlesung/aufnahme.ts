import { invoke } from "@tauri-apps/api/core";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { gemerkterTextWeg, vorlesungText } from "./text";

/**
 * Recording a lecture (VL3). The recording itself runs in the shell, written to disk while it
 * goes; here is only what the status bar shows and its buttons. It survives page changes and a
 * reload of the window: `pruefe` asks the shell what runs and what a crash left behind.
 */

export type AufnahmeQuelle = "mikro" | "pc";

export interface PcTonStand {
  verfuegbar: boolean;
  /** One-sentence reason when `verfuegbar` is false. */
  grund: string | null;
}

export interface AufnahmeStand {
  id: string;
  titel: string;
  sekunden: number;
  audio_ms: number;
  pausiert: boolean;
  /** The recording ended on its own; stopping says why. */
  abgebrochen: boolean;
}

/** A recording a crash left behind. */
export interface Angefangen {
  id: string;
  titel: string | null;
}

/** What a marker says: the four buttons, and the line for a note, a todo or an idea (VL5). */
export type MarkerWas = "nicht_verstanden" | "nachdenken" | "spaeter_pruefen" | "merken" | "notiz" | "todo" | "idee";

export const MARKER_WORT: Record<MarkerWas, string> = {
  nicht_verstanden: "Nicht verstanden",
  nachdenken: "Mehr nachdenken",
  spaeter_pruefen: "Später prüfen",
  merken: "Merken",
  notiz: "Notiz",
  todo: "Todo",
  idee: "Idee",
};

const MARKER_WORT_EN: Record<MarkerWas, string> = {
  nicht_verstanden: "Not understood",
  nachdenken: "Think deeper",
  spaeter_pruefen: "Check later",
  merken: "Remember",
  notiz: "Note",
  todo: "Todo",
  idee: "Idea",
};

export function markerWort(was: MarkerWas, sprache: AppSprache = leseAppSprache()): string {
  return sprache === "en" ? MARKER_WORT_EN[was] : MARKER_WORT[was];
}

export interface Marker {
  id: string;
  was: MarkerWas;
  sekunde: number;
  text: string;
}

export interface VorlesungApi {
  start(fach: string, quelle?: AufnahmeQuelle): Promise<AufnahmeStand>;
  pcTonStand(): Promise<PcTonStand>;
  stand(): Promise<AufnahmeStand | null>;
  pause(an: boolean): Promise<AufnahmeStand>;
  /** Gives the lecture: its ID starts the text. */
  stopp(): Promise<{ id: string } | null>;
  angefangene(): Promise<Angefangen[]>;
  retten(id: string): Promise<unknown>;
  marker(was: MarkerWas, text?: string): Promise<Marker>;
  markerListe(): Promise<Marker[]>;
  vorschlag(fach: string): Promise<string>;
}

export const tauriVorlesungApi: VorlesungApi = {
  start: (fach, quelle = "mikro") => invoke("vorlesung_aufnahme_start", { fach, quelle }),
  pcTonStand: () => invoke("vorlesung_pc_ton_stand"),
  stand: () => invoke("vorlesung_aufnahme_stand"),
  pause: (an) => invoke("vorlesung_aufnahme_pause", { an }),
  stopp: () => invoke("vorlesung_aufnahme_stopp"),
  angefangene: () => invoke("vorlesung_angefangene"),
  retten: (id) => invoke("vorlesung_retten", { id }),
  marker: (was, text) => invoke("vorlesung_marker_setzen", { was, text: text ?? null }),
  markerListe: () => invoke("vorlesung_marker_laufend"),
  vorschlag: (fach) => invoke("vorlesung_vorschlag", { fach }),
};

export interface VorlesungZustand {
  stand: AufnahmeStand | null;
  angefangene: Angefangen[];
  meldung: string | null;
  /** The markers of the running recording, by second. */
  marker: Marker[];
  /** The window with the four buttons is open; the recording runs on without it. */
  fenster: boolean;
}

/** `1:02:03`, under an hour `12:34`: a lecture runs past the hour. */
export function uhr(sekunden: number): string {
  const s = Math.max(0, Math.floor(sekunden));
  const zwei = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  return h > 0 ? `${h}:${zwei(m)}:${zwei(s % 60)}` : `${zwei(m)}:${zwei(s % 60)}`;
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** After a stop the text is written right away, the way he chose (VL4). */
const textStarten = (id: string) => vorlesungText.start(id, gemerkterTextWeg());

export function bauVorlesungAufnahme(api: VorlesungApi, takt = 1000, nachStopp: (id: string) => unknown = textStarten) {
  let z: VorlesungZustand = { stand: null, angefangene: [], meldung: null, marker: [], fenster: false };
  const hoerer = new Set<() => void>();
  let uhrId: ReturnType<typeof setInterval> | null = null;
  let gen = 0;

  const setze = (neu: Partial<VorlesungZustand>) => {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  };

  const stoppeUhr = () => {
    if (uhrId !== null) clearInterval(uhrId);
    uhrId = null;
  };

  const mitStand = (stand: AufnahmeStand | null, meinGen = gen) => {
    if (meinGen !== gen) return;
    setze({ stand });
    if (!stand) return stoppeUhr();
    if (stand.abgebrochen) {
      stoppeUhr();
      void a.stopp();
      return;
    }
    uhrId ??= setInterval(() => {
      const g = gen;
      api.stand().then((s) => mitStand(s, g), () => {});
    }, takt);
  };

  const a = {
    abonniere(f: () => void) {
      hoerer.add(f);
      return () => void hoerer.delete(f);
    },
    zustand: (): VorlesungZustand => z,
    /** What runs now and what a crash left behind. Quiet without a shell (tests, a browser). */
    async pruefe() {
      const g = ++gen;
      try {
        const stand = (await api.stand()) ?? null;
        if (g !== gen) return;
        mitStand(stand, g);
        // After a reload of the window the markers set so far are back in the list.
        if (stand && !stand.abgebrochen) {
          const marker = (await api.markerListe()) ?? [];
          if (g === gen) setze({ marker });
        }
        const angefangene = await api.angefangene();
        if (g !== gen) return;
        setze({ angefangene: Array.isArray(angefangene) ? angefangene : [] });
      } catch {
        /* no shell: nothing records */
      }
    },
    async start(fach: string, quelle: AufnahmeQuelle = "mikro") {
      const g = ++gen;
      try {
        setze({ meldung: null, marker: [] });
        mitStand(await api.start(fach, quelle), g);
        if (g === gen) setze({ fenster: true });
      } catch (e) {
        if (g === gen) setze({ meldung: text(e) });
      }
    },
    pcTonStand: (): Promise<PcTonStand> =>
      api.pcTonStand().catch(() => ({
        verfuegbar: false,
        grund: uebersetze(
          leseAppSprache(),
          "PC-Ton konnte auf diesem System nicht geprüft werden.",
          "System audio could not be checked on this system.",
        ),
      })),
    async pause(an: boolean) {
      const g = gen;
      try {
        mitStand(await api.pause(an), g);
      } catch (e) {
        if (g === gen) setze({ meldung: text(e) });
      }
    },
    async stopp() {
      gen++;
      stoppeUhr();
      try {
        const v = await api.stopp();
        setze({ stand: null, meldung: null, marker: [], fenster: false });
        if (v?.id) void nachStopp(v.id);
      } catch (e) {
        setze({ stand: null, meldung: text(e), marker: [], fenster: false });
      }
    },
    /** One tap sets the marker at the second the recording stands at. */
    async marker(was: MarkerWas, wort?: string) {
      const g = gen;
      try {
        const m = await api.marker(was, wort);
        if (g !== gen) return;
        setze({ marker: [...z.marker, m].sort((x, y) => x.sekunde - y.sekunde), meldung: null });
      } catch (e) {
        if (g === gen) setze({ meldung: text(e) });
      }
    },
    /** Opens or closes the window of the running recording. */
    zeige(fenster: boolean) {
      setze({ fenster });
    },
    vorschlag: (fach: string) => api.vorschlag(fach),
    /** Puts the message away. */
    vergiss() {
      setze({ meldung: null });
    },
    async retten(id: string) {
      try {
        await api.retten(id);
        setze({ angefangene: z.angefangene.filter((x) => x.id !== id), meldung: null });
      } catch (e) {
        setze({ meldung: text(e) });
      }
    },
  };
  return a;
}

export const vorlesungAufnahme = bauVorlesungAufnahme(tauriVorlesungApi);
