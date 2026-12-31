import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useState } from "react";
import type { BrettKopf } from "../../../typen/BrettKopf";
import type { BrettStand } from "../../../typen/BrettStand";
import type { QuelleOrt } from "../../../typen/QuelleOrt";
import type { NeueKarte } from "../../../typen/NeueKarte";
import type { WebInhalt } from "../../../typen/WebInhalt";
import type { Whiteboard } from "../../../typen/Whiteboard";
import type { Loesungsblatt } from "./kacheln/Loesungsblatt";

/** The shell's event with the new state of the watched board, see `brett::EREIGNIS` in the shell. */
export const BRETT_EREIGNIS = "brett";

/** The shell's event when the whiteboard's `wb_…` events may have grown, see `brett::VERLAUF_EREIGNIS` in the shell. */
export const VERLAUF_EREIGNIS = "wb";

/** One event as the core takes it (`art`, `wer` and its fields); `t` and `geraet` set the core. */
export type BrettEreignis = Record<string, unknown>;

/** The boards of the open vault (B3). Everything is checked and computed by the core. */
export interface BrettApi {
  liste(): Promise<BrettKopf[]>;
  lesen(id: string): Promise<BrettStand>;
  anlegen(titel: string): Promise<BrettKopf>;
  /** Appends one event; gives the state after it. A refused event rejects with the core's message. */
  anhaengen(id: string, ereignis: BrettEreignis): Promise<BrettStand>;
  /** Watches this board instead of the one before; `null` ends the watch. */
  wache(id: string | null): Promise<void>;
  /** Calls `bei` with each new state of the watched board. The promise gives the function that stops listening. */
  bei(bei: (s: BrettStand) => void): Promise<() => void>;
  /** What happened at this whiteboard: its `wb_…` events in log order (docs/format/whiteboard.md). */
  verlauf(id: string): Promise<BrettEreignis[]>;
  /** Calls `bei` when the events of the watched board may have grown (a block came). */
  beiVerlauf(bei: () => void): Promise<() => void>;
}

// `brett_anhaengen` suppresses its own `Wache` echo (`EigenesSchreiben` in `lern-core`), so callers
// outside `BrettFenster` (e.g. `lektion.ts`'s `lege`) must still push the returned state to `useBrett`.
const standHoerer = new Map<string, Set<(s: BrettStand) => void>>();
const anhaengStart = new Map<string, number>();
const anhaengFertig = new Map<string, number>();
const standFolge = new Map<string, number>();

function meldeBrettStand(stand: BrettStand): void {
  if (!stand || typeof stand !== "object" || !stand.id) return;
  standFolge.set(stand.id, (standFolge.get(stand.id) ?? 0) + 1);
  standHoerer.get(stand.id)?.forEach((fn) => fn(stand));
}

function registriereStandHoerer(id: string, fn: (s: BrettStand) => void): () => void {
  let set = standHoerer.get(id);
  if (!set) {
    set = new Set();
    standHoerer.set(id, set);
  }
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) standHoerer.delete(id);
  };
}

export const tauriBrettApi: BrettApi = {
  liste: () => invoke<BrettKopf[]>("bretter_liste"),
  lesen: (id) => invoke<BrettStand>("brett_lesen", { id }),
  anlegen: (titel) => invoke<BrettKopf>("brett_anlegen", { titel }),
  anhaengen: async (id, ereignis) => {
    const gen = (anhaengStart.get(id) ?? 0) + 1;
    anhaengStart.set(id, gen);
    const s = await invoke<BrettStand>("brett_anhaengen", { id, ereignis });
    if (gen >= (anhaengFertig.get(id) ?? 0)) {
      anhaengFertig.set(id, gen);
      meldeBrettStand(s);
    }
    return s;
  },
  wache: (id) => invoke<void>("brett_wache", { id }),
  bei: (bei) => listen<BrettStand>(BRETT_EREIGNIS, (e) => bei(e.payload)),
  verlauf: (id) => invoke<BrettEreignis[]>("wb_verlauf", { id }),
  beiVerlauf: (bei) => listen(VERLAUF_EREIGNIS, () => bei()),
};

/**
 * Writes what happened at a whiteboard (0.6): one `wb_…` event as in docs/format/whiteboard.md,
 * with `brett`, `cortex` and `datei` where it has them. A refused event rejects with the core's message.
 */
export const protokolliere = (ereignis: BrettEreignis) => invoke<void>("wb_protokoll", { ereignis });

/** A rule as the core gives it back (`erfahrungen::Erfahrung`); `regel` is what the tutor reads. */
export interface Erfahrung {
  id: string;
  regel: string;
  erklaerart?: string;
}

/**
 * The feedback button (0.7, I1): at a tile with `kachel`, in the tutor window without; a `text` of
 * only spaces means no sentence. The core logs
 * the judgement and keeps the rule for the kind of the block (`null` after „gut“ without a
 * sentence: no rule, only the history); it rejects with its reason.
 */
export const feedbackKnopf = (brett: string, kachel: string | null, gut: boolean, betrifft: "darstellung" | "erklaerung", text: string) =>
  invoke<Erfahrung | null>("wb_feedback_knopf", { brett, kachel, gut, betrifft, text });

/** KU1: logs his wish to redraw `kachel`; the tile blurs until the tutor's next block. */
export const ueberarbeite = (brett: string, kachel: string) =>
  invoke("wb_protokoll", { ereignis: { art: "wb_ueberarbeite", brett, kachel } }).catch(() => {});

/** The one companion board of a PDF or note (0.9, WBB3); made the first time, never cleared. */
export const begleitBrett = (datei: string) => invoke<BrettKopf>("begleit_brett", { datei });
/** Where the source of a formula lies today, after any "Datei neu zuordnen". */
export const quelleOrt = (datei: string) => invoke<QuelleOrt>("quelle_ort", { datei });
export const dateiNeuZuordnen = (von: string, datei: string) => invoke<null>("datei_neu_zuordnen", { von, datei });
export const whiteboardsListe = () => invoke<Whiteboard[]>("whiteboards_liste");
/** `cortex` empty: a whiteboard without a Cortex (0.8.11, B5). */
export const whiteboardAnlegen = (cortex: string) => invoke<BrettKopf>("whiteboard_anlegen", { cortex });
export const whiteboardOeffnen = (id: string) => invoke<BrettStand>("whiteboard_oeffnen", { id });
/** Moves the whiteboard to the bin, see `whiteboards::loeschen` in the core. */
export const whiteboardLoeschen = (id: string) => invoke<void>("whiteboard_loeschen", { id });
export const whiteboardUmbenennen = (id: string, titel: string) => invoke<BrettKopf>("whiteboard_umbenennen", { id, titel });
export const whiteboardEinsortieren = (id: string, cortex: string) => invoke<BrettKopf>("whiteboard_einsortieren", { id, cortex });

export interface BrettLektion {
  id: string;
  titel: string;
  text: string;
}

/** Title and Markdown text of a `lektion` tile (0.6, I3); rejects when missing or kept back. */
export const brettLektion = (id: string) => invoke<BrettLektion>("brett_lektion", { id });

/** The solution sheet of a tile `loesungsblatt` as it stands (0.8.21, A1). */
export const loesungsblattLesen = (id: string) => invoke<Loesungsblatt>("loesungsblatt_lesen", { id });
/** His note with LaTeX at line `zeile` of the sheet (0.8.21, A2b); gives the sheet as written. */
export const loesungsblattNotiz = (id: string, zeile: string, text: string) => invoke<Loesungsblatt>("loesungsblatt_notiz", { id, zeile, text });
/** Uncovers the next stage of a prepared sheet (LZ1); counted as help, gives the sheet as written. */
/** The lines the next click would uncover, of the task's tile or running part (LZ1, NO9c); writes nothing. */
export const loesungsblattNaechsteStufe = (id: string, aufgabe?: string) =>
  invoke<string[]>("loesungsblatt_naechste_stufe", aufgabe ? { id, aufgabe } : { id });
export const loesungsblattAufdecken = (id: string, aufgabe?: string) =>
  invoke<Loesungsblatt>("loesungsblatt_aufdecken", aufgabe ? { id, aufgabe } : { id });
/** NO9c: lays (or turns) a script PDF as its own column tile on the exercise whiteboard. */
export const uebungSkriptumSpalte = (brett: string, quelle: string, seite: number, markiere?: string | null) =>
  invoke<boolean>("uebung_skriptum_spalte", { brett, quelle, seite, markiere: markiere ?? null });
/** Changes his own note, `null` takes it away (0.8.21, A2b). */
export const loesungsblattNotizAendern = (id: string, notiz: string, text: string | null) =>
  invoke<Loesungsblatt>("loesungsblatt_notiz_aendern", { id, notiz, text });

/** A pasted picture as base64 (0.7, I4): the core stores it under `anhang/wb/` and gives its path. */
export const brettBildAblegen = (bild: string) => invoke<string>("brett_bild_ablegen", { bild });

/** `kachel`: the ID the app already drew the card under (#2439). */
export const brettKarteAnlegen = (id: string, x: number, y: number, kachel: string, von?: string) =>
  invoke<NeueKarte>("brett_karte_anlegen", { id, x, y, kachel, von });
/** Size of a new card in units, as `KARTE` in the core's `bretter::kacheln`. */
export const KARTE = [26, 14] as const;

/** Reader-mode content, metadata, and PDF/arXiv hint for a whiteboard `web` tile (0.9, RW1). */
export const webKachelLaden = (url: string) => invoke<WebInhalt>("web_kachel_laden", { url });

/** Recording place of a tapped stroke (FL10K/FL10A). */
export interface Tonstelle {
  tonspur_id: string | null;
  audio_ms: number;
}

/** FL10K/FL10A: nearest time-linked stroke within `radius` board units of `(x, y)`. */
export const brettTonstelle = (id: string, x: number, y: number, radius: number) =>
  invoke<Tonstelle | null>("brett_tonstelle", { id, x, y, radius });

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A new ULID for an element or a connection: 48 bits of milliseconds, 80 random bits. */
export function neueId(jetzt = Date.now()): string {
  let zeit = "";
  for (let i = 0, t = jetzt; i < 10; i++, t = Math.floor(t / 32)) zeit = CROCKFORD[t % 32] + zeit;
  const zufall = crypto.getRandomValues(new Uint8Array(16));
  return zeit + Array.from(zufall, (b) => CROCKFORD[b % 32]).join("");
}

const wacheKette = new WeakMap<BrettApi, Promise<void>>();
function reiheWache(api: BrettApi, ziel: string | null): Promise<void> {
  const naechste = (wacheKette.get(api) ?? Promise.resolve())
    .catch(() => {})
    .then(() => api.wache(ziel));
  wacheKette.set(api, naechste);
  return naechste;
}

/**
 * The state of board `id`, kept up to date while it is shown: a line appended by the tutor, a sync
 * or the app itself comes in through the shell's watch. The watch ends when `id` changes or the
 * component goes away.
 */
export function useBrett(api: BrettApi, id: string): { stand: BrettStand | null; fehler: string | null } {
  const [stand, setStand] = useState<BrettStand | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    let aus = false;
    let hoeren: (() => void) | undefined;
    const lokalWeg = api === tauriBrettApi ? registriereStandHoerer(id, (s) => !aus && setStand(s)) : undefined;
    setStand(null);
    setFehler(null);
    (async () => {
      const weg = await api.bei((s) => s.id === id && !aus && setStand(s));
      if (aus) return weg();
      hoeren = weg;
      // Watch first, then read: a line appended in between is in the read or comes as an event.
      await reiheWache(api, id);
      if (aus) return;
      const lesenFolge = standFolge.get(id) ?? 0;
      const s = await api.lesen(id);
      if (!aus && (api !== tauriBrettApi || (standFolge.get(id) ?? 0) === lesenFolge)) setStand(s);
    })().catch((e) => !aus && setFehler(String(e)));
    return () => {
      aus = true;
      hoeren?.();
      lokalWeg?.();
      void reiheWache(api, null).catch(() => {});
    };
  }, [api, id]);
  return { stand, fehler };
}

interface VerlaufEintrag {
  werte: BrettEreignis[];
  hoerer: Set<() => void>;
  gen: number;
}
interface VerlaufSpeicher {
  eintraege: Map<string, VerlaufEintrag>;
  weg: (() => void) | null;
  wartend: boolean;
  refCount: number;
}
const verlaufSpeicher = new WeakMap<BrettApi, VerlaufSpeicher>();

function ladeVerlaufEintrag(api: BrettApi, id: string, eintrag: VerlaufEintrag) {
  const gen = ++eintrag.gen;
  api.verlauf(id).then(
    (v) => {
      if (eintrag.gen !== gen) return;
      eintrag.werte = v;
      for (const fn of eintrag.hoerer) fn();
    },
    () => {
      if (eintrag.gen !== gen) return;
      eintrag.werte = KEIN;
      for (const fn of eintrag.hoerer) fn();
    },
  );
}

/** Pushes freshly read `wb_…` events into active `useVerlauf(id)` subscribers (e.g. right after `protokolliere`). */
export function verlaufAktualisieren(id: string, werte: BrettEreignis[], api: BrettApi = tauriBrettApi): void {
  const eintrag = verlaufSpeicher.get(api)?.eintraege.get(id);
  if (!eintrag) return;
  eintrag.gen++;
  eintrag.werte = werte;
  for (const fn of eintrag.hoerer) fn();
}

/**
 * The `wb_…` events of whiteboard `id`, read again whenever the shell says they may have grown;
 * `[]` without a board or when they cannot be read (outside the app), so what shows them stays away.
 * Shared per `(api, id)` so concurrent consumers trigger one `wb_verlauf` call per change, not 15–20.
 */
export function useVerlauf(id: string | null, api: BrettApi = tauriBrettApi): BrettEreignis[] {
  const [, setTakt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let speicher = verlaufSpeicher.get(api);
    if (!speicher) {
      speicher = { eintraege: new Map(), weg: null, wartend: false, refCount: 0 };
      verlaufSpeicher.set(api, speicher);
    }
    const s = speicher;
    s.refCount++;
    if (!s.weg && !s.wartend) {
      s.wartend = true;
      api.beiVerlauf(() => {
        for (const [eId, e] of s.eintraege) ladeVerlaufEintrag(api, eId, e);
      }).then(
        (w) => {
          s.wartend = false;
          if (s.refCount > 0) s.weg = w;
          else w();
        },
        () => {
          s.wartend = false;
        },
      );
    }
    let eintrag = s.eintraege.get(id);
    const neu = !eintrag;
    if (!eintrag) {
      eintrag = { werte: KEIN, hoerer: new Set(), gen: 0 };
      s.eintraege.set(id, eintrag);
    }
    const melde = () => setTakt((t) => t + 1);
    eintrag.hoerer.add(melde);
    if (neu) ladeVerlaufEintrag(api, id, eintrag);
    else melde();
    return () => {
      eintrag.hoerer.delete(melde);
      if (eintrag.hoerer.size === 0) s.eintraege.delete(id);
      s.refCount--;
      if (s.refCount === 0) {
        s.weg?.();
        s.weg = null;
      }
    };
  }, [api, id]);
  if (!id) return KEIN;
  return verlaufSpeicher.get(api)?.eintraege.get(id)?.werte ?? KEIN;
}
const KEIN: BrettEreignis[] = [];
