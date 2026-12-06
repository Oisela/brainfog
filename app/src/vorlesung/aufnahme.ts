import { invoke } from "@tauri-apps/api/core";
import { gemerkterTextWeg, vorlesungText } from "./text";

/**
 * Recording a lecture (VL3). The recording itself runs in the shell, written to disk while it
 * goes; here is only what the status bar shows and its buttons. It survives page changes and a
 * reload of the window: `pruefe` asks the shell what runs and what a crash left behind.
 */

export interface AufnahmeStand {
  id: string;
  titel: string;
  sekunden: number;
  pausiert: boolean;
  /** The recording ended on its own; stopping says why. */
  abgebrochen: boolean;
}

/** A recording a crash left behind. */
export interface Angefangen {
  id: string;
  titel: string | null;
}

export interface VorlesungApi {
  start(fach: string): Promise<AufnahmeStand>;
  stand(): Promise<AufnahmeStand | null>;
  pause(an: boolean): Promise<AufnahmeStand>;
  /** Gives the lecture: its ID starts the text. */
  stopp(): Promise<{ id: string } | null>;
  angefangene(): Promise<Angefangen[]>;
  retten(id: string): Promise<unknown>;
}

export const tauriVorlesungApi: VorlesungApi = {
  start: (fach) => invoke("vorlesung_aufnahme_start", { fach }),
  stand: () => invoke("vorlesung_aufnahme_stand"),
  pause: (an) => invoke("vorlesung_aufnahme_pause", { an }),
  stopp: () => invoke("vorlesung_aufnahme_stopp"),
  angefangene: () => invoke("vorlesung_angefangene"),
  retten: (id) => invoke("vorlesung_retten", { id }),
};

export interface VorlesungZustand {
  stand: AufnahmeStand | null;
  angefangene: Angefangen[];
  meldung: string | null;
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
  let z: VorlesungZustand = { stand: null, angefangene: [], meldung: null };
  const hoerer = new Set<() => void>();
  let uhrId: ReturnType<typeof setInterval> | null = null;

  const setze = (neu: Partial<VorlesungZustand>) => {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  };

  const stoppeUhr = () => {
    if (uhrId !== null) clearInterval(uhrId);
    uhrId = null;
  };

  const mitStand = (stand: AufnahmeStand | null) => {
    setze({ stand });
    if (!stand) return stoppeUhr();
    if (stand.abgebrochen) {
      stoppeUhr();
      void a.stopp();
      return;
    }
    uhrId ??= setInterval(() => {
      api.stand().then(mitStand, () => {});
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
      try {
        mitStand((await api.stand()) ?? null);
        const angefangene = await api.angefangene();
        setze({ angefangene: Array.isArray(angefangene) ? angefangene : [] });
      } catch {
        /* no shell: nothing records */
      }
    },
    async start(fach: string) {
      try {
        setze({ meldung: null });
        mitStand(await api.start(fach));
      } catch (e) {
        setze({ meldung: text(e) });
      }
    },
    async pause(an: boolean) {
      try {
        mitStand(await api.pause(an));
      } catch (e) {
        setze({ meldung: text(e) });
      }
    },
    async stopp() {
      stoppeUhr();
      try {
        const v = await api.stopp();
        setze({ stand: null, meldung: null });
        if (v?.id) void nachStopp(v.id);
      } catch (e) {
        setze({ stand: null, meldung: text(e) });
      }
    },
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
