import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { neueId, tauriBrettApi, type BrettApi } from "./api";
import { chat, spricht } from "./chat";
import { EINHEIT, KACHEL_FAHREN, KAPITEL_ZEIGEN } from "./geometrie";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { LektionGliederung } from "../../../typen/LektionGliederung";
import type { Befehl } from "../applet/protokoll";
import type { Bruecke } from "../applet/bruecke";
import type { ErklaerAbschnitt } from "../../../typen/ErklaerAbschnitt";
import type { ErklaerDrehbuchSchritt } from "../../../typen/ErklaerDrehbuchSchritt";
import type { ErklaerFrage } from "../../../typen/ErklaerFrage";
import type { ErklaerVorbereitung } from "../../../typen/ErklaerVorbereitung";
import { gezeigtesBrett } from "../buehne/zustand";
import { meldeErklaerOrtLeser, offeneDatei, type ErklaerOrt, type FreiErgebnis, type FreiKontext } from "../tutor/frei/api";
import { mitUebungLiveBlick } from "../liveblick/uebungBruecke";
import { hansKachelBus } from "../tutor/frei/hansKachelBus";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { planKontextText, planOrt } from "./planOrt";
import { tutorBrett } from "./seite";
import { leiste } from "../sprache/LeisteKnoepfe";
import { liveModus } from "../sprache/live";
import { istVerdeckteRunde } from "../tutor/frei/verdeckt";
import type { LektionModell } from "../tutor/frei/modellwahl.platz";
import { stueckOderVorschau, type Vorschau } from "./vorschau";
import type { LektionAngebot } from "../../../typen/LektionAngebot";
import type { LektionBegonnen } from "../../../typen/LektionBegonnen";
import type { LektionPlan } from "../../../typen/LektionPlan";
import type { LektionWunsch } from "../../../typen/LektionWunsch";
import type { PlanPunkt } from "../../../typen/PlanPunkt";
import type { PlanStand } from "../../../typen/PlanStand";
import type { Schreibort } from "../../../typen/Schreibort";
import type { WegBefehl } from "../../../typen/WegBefehl";
import type { Vorbereitung } from "../../../typen/Vorbereitung";

/** Mirrors `tutor_lektion.rs::LektionVorbereitet`: the plan for Go, a line per source read, the chat it ran in. */
export interface LektionVorbereitet {
  plan: LektionPlan;
  gelesen: string[];
  antwort: FreiErgebnis;
  chat: string | null;
  /** The ID the sections were built under (0.8.9, H5); none for an exercise or an older preparation. */
  abschnitte?: string | null;
}

/** A `wb_probe_bitte` the app still has to answer (`erklaer_proben_offen`). */
export interface ProbeBitte {
  plan: string;
  tafel: string;
  brett?: string;
  breite?: number;
  hoehe?: number;
  t: string;
}

/** A `wb_befehl` event delivered via `erklaer_proben_offen({ plan })` on `VERLAUF_EREIGNIS` (Karte 3323). */
export interface ErklaerBefehlEvent {
  art?: string;
  plan: string;
  punkt?: number;
  zeile?: number;
  tafel: string;
  befehle: Befehl[];
  t?: string;
}

/** The stream of a turn; while preparing, `gelesen` is a source just read (K4b), `aktion` live activity (LZ1), `modell` the running model (T6p), `lebt` a stream heartbeat (LV1982) and `verbrauch` AI token usage (#3103). */
export function kanal(
  stueck: (text: string) => void,
  gelesen?: (zeile: string) => void,
  aktion?: (text: string) => void,
  modell?: (name: string) => void,
  lebt?: () => void,
  verbrauch?: (v: { tokens_ein: number; tokens_aus: number; cache_treffer?: number }) => void,
) {
  const k = new Channel<{
    text: string;
    gelesen?: string;
    vorschau?: Vorschau;
    aktion?: string;
    modell?: string;
    lebt?: boolean;
    verbrauch?: { tokens_ein: number; tokens_aus: number; cache_treffer?: number };
  }>();
  k.onmessage = (m) => {
    if (m.gelesen !== undefined) gelesen?.(m.gelesen);
    else if (m.aktion !== undefined) aktion?.(m.aktion);
    else if (m.modell !== undefined) modell?.(m.modell);
    else if (m.verbrauch !== undefined) verbrauch?.(m.verbrauch);
    else if (m.lebt) lebt?.();
    else stueckOderVorschau(m, stueck);
  };
  return k;
}

/** The commands of `app/src-tauri/src/tutor_lektion.rs` (0.7, K4); the rules are in the core. */
export const lektionApi = {
  start: (wo: LektionWo) => invoke<LektionAngebot>("tutor_lektion_start", { datei: wo.datei ?? null, cortex: wo.cortex ?? null }),
  gliederung: (datei: string, nurQuelle = false) =>
    invoke<LektionGliederung | null>("tutor_lektion_gliederung", nurQuelle ? { datei, nurQuelle: true } : { datei }),
  /** QE2: the model reads the first pages; only on a click, where neither bookmarks nor contents exist. */
  gliederungErkennen: (datei: string) => invoke<LektionGliederung>("tutor_lektion_gliederung_erkennen", { datei }),
  vorbereiten: (
    wunsch: LektionWunsch,
    kontext: FreiKontext,
    stueck: (text: string) => void,
    gelesen: (zeile: string) => void,
    aktion?: (text: string) => void,
    vorbereitung?: string,
    modell?: LektionModell | null,
    aktivesModell?: (name: string) => void,
    lebt?: () => void,
    verbrauch?: (v: { tokens_ein: number; tokens_aus: number; cache_treffer?: number }) => void,
  ) =>
    invoke<LektionVorbereitet>("tutor_lektion_vorbereiten", {
      wunsch,
      kontext,
      kanal: kanal(stueck, gelesen, aktion, aktivesModell, lebt, verbrauch),
      rueckfrage: null,
      vorbereitung: vorbereitung ?? null,
      // MW1: his pick for this one lesson; without it the core takes the preparation default.
      modell: modell ?? null,
    }),
  go: (wunsch: LektionWunsch, plan: LektionPlan, chat: string | null, vorbereitung?: string) =>
    invoke<LektionBegonnen>("tutor_lektion_go", { wunsch, plan, chat, vorbereitung: vorbereitung ?? null }),
  weiter: (brett: string, nochmal: boolean, kontext: FreiKontext, stueck: (text: string) => void) =>
    invoke<FreiErgebnis>("tutor_lektion_weiter", { brett, nochmal, kontext, kanal: kanal(stueck) }),
  stand: (brett: string) => invoke<PlanStand | null>("tutor_lektion_stand", { brett }),
  planFrei: (brett: string, text: string) => invoke<string>("tutor_plan_frei", { brett, text }),
  /** 0.8.9, H5: the next step of a played lesson begun without the model; `null` at the end. */
  abschnitt: (brett: string) => invoke<number | null>("tutor_lektion_abschnitt", { brett }),
  abschnitte: (plan: string) => invoke<ErklaerAbschnitt[]>("erklaer_abschnitte", { plan }),
  vorbereitung: (plan: string, geplant: number) => invoke<ErklaerVorbereitung>("erklaer_stand", { plan, geplant }),
  probenOffen: () => invoke<ProbeBitte[]>("erklaer_proben_offen"),
  /** Live `wb_befehl` events for `plan` delivered over the existing `erklaer_proben_offen` command (Karte 3323). */
  befehle: (plan: string) => invoke<ErklaerBefehlEvent[]>("erklaer_proben_offen", { plan }),
};

/** VH1: the runs the core logs; their list, and the way back after a reload or a restart. */
export const vorbereitungApi = {
  stand: (id: string) => invoke<Vorbereitung | null>("tutor_vorbereitung_stand", { id }),
  offene: () => invoke<Vorbereitung[]>("tutor_vorbereitungen"),
  weg: (id: string) => invoke<void>("tutor_vorbereitung_weg", { id }),
};

const LAUFEND_KEY = "lern.vorbereitung.laufend";
type LaufendEintrag = { id: string; was: "lektion" | "uebung"; wunsch: unknown };

function liesLaufende(): LaufendEintrag[] {
  try {
    const roh = typeof sessionStorage === "undefined" ? null : sessionStorage.getItem(LAUFEND_KEY);
    if (!roh) return [];
    const parsed = JSON.parse(roh);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is LaufendEintrag => !!x && typeof x.id === "string" && (x.was === "lektion" || x.was === "uebung"))
      : [];
  } catch {
    return [];
  }
}

function schreibLaufende(liste: LaufendEintrag[]) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (liste.length === 0) sessionStorage.removeItem(LAUFEND_KEY);
    else sessionStorage.setItem(LAUFEND_KEY, JSON.stringify(liste));
  } catch {
    // Storage unavailable (private mode or restricted environment): core log still covers restarts.
  }
}

/** Keeps running preparations across unexpected UI reloads so they come back as interrupted with Retry. */
export const laufSpeicher = {
  merke(id: string, was: "lektion" | "uebung", wunsch: unknown) {
    schreibLaufende([...liesLaufende().filter((x) => x.id !== id), { id, was, wunsch }]);
  },
  weg(id: string) {
    const alt = liesLaufende();
    const neu = alt.filter((x) => x.id !== id);
    if (neu.length !== alt.length) schreibLaufende(neu);
  },
  alle: (): LaufendEintrag[] => liesLaufende(),
  leere() {
    schreibLaufende([]);
  },
};

/**
 * After a start or a reload (VH1): each run not taken by Go nor put away comes back as its window,
 * put away, so the header shows where it stands (VH2: all of them, not only the newest).
 */
export async function vorbereitungZurueck(): Promise<void> {
  const offene = await vorbereitungApi.offene().catch(() => []);
  const ausSpeicher: Vorbereitung[] = [];
  for (const s of laufSpeicher.alle()) {
    const imKern = offene.find((v) => v.id === s.id);
    if (imKern) {
      if (imKern.art !== "laeuft") laufSpeicher.weg(s.id);
      continue;
    }
    ausSpeicher.push({
      id: s.id,
      was: s.was,
      art: "unterbrochen",
      zeilen: [],
      wunsch: s.wunsch,
      ergebnis: null,
      fehler: "Die Vorbereitung wurde unterbrochen.",
    });
  }
  const alle = [...offene, ...ausSpeicher];
  // Oldest first, so the newest ends up the current one.
  // Free background questions (`was: "frage"`) answer directly into the free chat, never a lesson window.
  for (const v of [...alle].reverse()) {
    if (v.was !== "lektion" && v.was !== "uebung") continue;
    if (lektionFenster.fenster().some((f) => f.wo.wieder?.id === v.id)) continue;
    const w = (v.wunsch ?? {}) as { cortex?: string | null; quellen?: string[]; was?: string; blatt?: string; pruefung?: string };
    lektionFenster.oeffne({
      cortex: w.cortex ?? null,
      dateien: w.quellen,
      datei: w.blatt,
      pruefung: w.pruefung,
      was: w.was,
      seite: "start",
      uebung: v.was === "uebung",
      wieder: v,
    });
    lektionFenster.setzeKlein(true);
  }
}

/** What "Weiter" of a plan asks, as the question in the tutor window; the core writes the real order. */
export const LEKTION_WEITER = "Weiter: der nächste Punkt.";

/** Where the lesson window was opened: at a file of the Cortex, or the book with the board's Cortex. */
export interface LektionWo {
  datei?: string;
  cortex?: string | null;
  /** The pen or "Übung daraus" (0.7, A7): the window of the exercise instead. */
  uebung?: boolean;
  /** UE5: he asked for the theory first in the chat, so the window starts with „Erst die Theorie“. */
  theorie?: boolean;
  /** WBA2/WBD: where he writes (`app` or `papier`), when started from chat or restored. */
  schreibort?: Schreibort;
  /** Started in the chat (0.7, A9): the sources the core found ticked, "Was daraus?" filled, on that page. */
  dateien?: string[];
  was?: string;
  /** Optional exercise sheet / past exam ID (`typ: pruefung`) when started from Home or Cortex. */
  pruefung?: string | null;
  /** Optional task number pre-filled in "Übung starten" (e.g. "3.1", "1a"). */
  aufgabe?: string;
  seite?: "start" | "quellen";
  /** VH1: a run brought back after a reload or a restart, with his wish and, once ready, its plan. */
  wieder?: Vorbereitung;
}

/** The last `wb_lektion_start` line no lesson has begun after, as `tutor_lektion_im_chat` gives it (Z2b-K). */
export interface LektionImChat {
  dateien: string[];
  was: string;
  seite: "start" | "quellen";
  cortex: string | null;
  /** When the line was written: two equal requests are two lines (Vorab-Prüfung #673, M1). */
  t: string;
}

/** What the header shows of a preparation: it runs, it is ready, it waits for him, or it failed. */
export interface FensterLauf {
  was: "Lektion" | "Übung";
  art: "laeuft" | "bereit" | "wartet" | "fehler";
}

/** One window and its run (VH2): several prepare side by side, one is shown, the others are put away. */
interface Eintrag {
  key: string;
  wo: LektionWo;
  klein: boolean;
  lauf: FensterLauf | null;
  /** The run's ID in the core's log, and how many of its steps are done, for the header. */
  vid: string | null;
  fertig: number;
  gesamt: number;
  /** Sections of a lesson ready of those planned (H5): „fertig“ only when all are (T6f). */
  abschnitte: Abschnitte | null;
  /** The steps of the run as the core counts them, for the small field under its mark (NO2). */
  schritte: KopfSchritt[];
  /** Reason shown in the error mark's small field when a preparation failed (NO2b). */
  fehler: string | null;
  /** Calm wait-time hint while a preparation is still running (LV1982). */
  warnung: string | null;
}

/** One step of a preparation as the header lists it (NO2): its text and where it stands. */
export type KopfSchritt = { text: string; stand: "offen" | "laeuft" | "fertig" | "fehler" };

type Abschnitte = { geplant: number; bereitePunkte: number[]; laedt?: true };

/** What the header shows per run (VH2). */
export interface LaufAnzeige extends FensterLauf {
  /** Put away: the header shows only its dot (7. 12.). */
  klein: boolean;
  key: string;
  fertig: number;
  gesamt: number;
  abschnitte: Abschnitte | null;
  schritte: KopfSchritt[];
  fehler: string | null;
  warnung: string | null;
}

let eintraege: Eintrag[] = [];
// The one a call without a key means: the last one opened or brought back.
let aktuell: string | null = null;
let laufAnzeigen: LaufAnzeige[] = [];
let fensterZaehler = 0;
const fensterHoerer = new Set<() => void>();
const fensterMelde = () => {
  const neu = eintraege.flatMap((e) => (e.lauf ? [{ ...e.lauf, key: e.key, fertig: e.fertig, gesamt: e.gesamt, abschnitte: e.abschnitte, schritte: e.schritte, fehler: e.fehler, warnung: e.warnung, klein: e.klein }] : []));
  const gleich = neu.length === laufAnzeigen.length && neu.every((n, i) => JSON.stringify(n) === JSON.stringify(laufAnzeigen[i]));
  if (!gleich) laufAnzeigen = neu;
  for (const l of fensterHoerer) l();
};
const eintrag = (key?: string): Eintrag | undefined => eintraege.find((e) => e.key === (key ?? aktuell));
const aenderung = (key: string | undefined, f: (e: Eintrag) => void) => {
  const e = eintrag(key);
  if (!e) return;
  f(e);
  // A new object per change: `fenster()` is a snapshot for `useSyncExternalStore`.
  eintraege = eintraege.map((x) => (x === e ? { ...e } : x));
  fensterMelde();
};
let fensterListe: { key: string; wo: LektionWo }[] = [];
// „Los“ under a ready mark (NO2), „Neu versuchen“ and „Anderes Modell“ under an error mark (NO2b).
const starter = new Map<string, () => void>();
const wiederholer = new Map<string, () => void>();
const modellWechsler = new Map<string, () => void>();
const liste = () => {
  fensterListe = eintraege.map((e) => ({ key: e.key, wo: e.wo }));
};

/** The lesson and exercise windows (0.7, A5; VH2: several at once): the head shows them. */
export const lektionFenster = {
  /** The window a call without a key means. */
  zustand: (): LektionWo | null => eintrag()?.wo ?? null,
  /** The window shown, not put away. */
  gezeigt: (): LektionWo | null => eintraege.find((e) => !e.klein)?.wo ?? null,
  /** All windows, each with the key it asks its own state by. Same array until one is added or goes. */
  fenster: () => fensterListe,
  abonniere(l: () => void) {
    fensterHoerer.add(l);
    return () => void fensterHoerer.delete(l);
  },
  /** A new window, shown; those with a run are put away and go on, those without are done with. */
  oeffne(wo: LektionWo): string {
    const schon = wo.wieder && eintraege.find((e) => e.vid === wo.wieder?.id);
    if (schon) {
      this.setzeKlein(false, schon.key);
      return schon.key;
    }
    const key = `fenster-${++fensterZaehler}`;
    eintraege = [
      ...eintraege.filter((e) => e.lauf || e.wo.wieder).map((e) => ({ ...e, klein: true })),
      { key, wo, klein: false, lauf: null, vid: wo.wieder?.id ?? null, fertig: 0, gesamt: 0, abschnitte: null, schritte: [], fehler: null, warnung: null },
    ];
    aktuell = key;
    liste();
    fensterMelde();
    return key;
  },
  schliesse(key?: string) {
    const k = key ?? aktuell;
    eintraege = eintraege.filter((e) => e.key !== k);
    if (k) {
      starter.delete(k);
      wiederholer.delete(k);
      modellWechsler.delete(k);
    }
    if (aktuell === k) aktuell = eintraege.at(-1)?.key ?? null;
    liste();
    fensterMelde();
  },
  /** „Von vorn“ in the header (7. 12.): the run goes, a fresh window with the same wish opens. */
  vonVorn(key: string) {
    const wo = eintrag(key)?.wo;
    if (!wo) return;
    this.schliesse(key);
    this.oeffne({ ...wo, wieder: undefined });
  },
  /** Put away while it prepares (4. 12.): it stays mounted and works on, the header brings it back. */
  klein: (key?: string): boolean => eintrag(key)?.klein ?? false,
  setzeKlein(klein: boolean, key?: string) {
    const e = eintrag(key);
    if (!e || e.klein === klein) return;
    if (klein) return aenderung(e.key, (x) => (x.klein = true));
    // One shown at a time: the one that was shown goes away, or is gone if it never ran.
    eintraege = eintraege.filter((x) => x === e || x.lauf || x.wo.wieder).map((x) => (x === e ? { ...x, klein: false } : { ...x, klein: true }));
    aktuell = e.key;
    liste();
    fensterMelde();
  },
  lauf: (key?: string): FensterLauf | null => eintrag(key)?.lauf ?? null,
  /** The runs the header lists. Same array until one changes. */
  laeufe: (): LaufAnzeige[] => laufAnzeigen,
  /** The window's start while its run is ready, so the header's „Los“ can call it; null when not ready. */
  setzeStart(key: string | undefined, start: (() => void) | null) {
    const k = key ?? aktuell;
    if (!k) return;
    if (start) starter.set(k, start);
    else starter.delete(k);
  },
  /** „Los“ in the header (NO2): starts the ready run; false when it has no start (not ready). */
  starte(key: string): boolean {
    const start = starter.get(key);
    if (!start) return false;
    start();
    return true;
  },
  /** „Neu versuchen“ under an error mark (NO2b): restarts the preparation with the same wish. */
  setzeWiederholen(key: string | undefined, fn: (() => void) | null) {
    const k = key ?? aktuell;
    if (!k) return;
    if (fn) wiederholer.set(k, fn);
    else wiederholer.delete(k);
  },
  nochmal(key: string): boolean {
    const fn = wiederholer.get(key);
    if (!fn) return false;
    fn();
    return true;
  },
  /** „Anderes Modell“ under an error mark (NO2b): opens the window to pick another model. */
  setzeModellWechsel(key: string | undefined, fn: (() => void) | null) {
    const k = key ?? aktuell;
    if (!k) return;
    if (fn) modellWechsler.set(k, fn);
    else modellWechsler.delete(k);
  },
  anderesModell(key: string): boolean {
    const fn = modellWechsler.get(key);
    if (!fn) return false;
    fn();
    return true;
  },
  melde(lauf: FensterLauf | null, key?: string, fortschritt?: { vid: string | null; fertig: number; gesamt: number; schritte?: KopfSchritt[]; fehler?: string | null; warnung?: string | null }) {
    aenderung(key, (e) => {
      e.lauf = lauf;
      if (fortschritt) Object.assign(e, fortschritt);
    });
  },
  /** The planned and ready sections of this window’s lesson, for the header. */
  meldeAbschnitte(a: Abschnitte | null, key?: string) {
    const e = eintrag(key);
    if (!e || (e.abschnitte?.geplant === a?.geplant &&
      e.abschnitte?.laedt === a?.laedt &&
      e.abschnitte?.bereitePunkte.join(",") === a?.bereitePunkte.join(","))) return;
    aenderung(key, (x) => (x.abschnitte = a));
  },
  /** Whether a window key is still open in the store (false after an explicit `schliesse`). */
  hat: (key?: string): boolean => eintraege.some((e) => e.key === (key ?? aktuell)),
  /** Unexpected unmount mid-run: keep the window as interrupted so a remount offers Retry instead of dropping it. */
  unterbrich(key: string | undefined, v: Vorbereitung) {
    const e = eintrag(key);
    if (!e) return;
    e.wo = { ...e.wo, wieder: v };
    e.klein = true;
    e.vid = v.id;
    e.lauf = { was: v.was === "uebung" ? "Übung" : "Lektion", art: "fehler" };
    e.fehler = v.fehler;
    eintraege = eintraege.map((x) => (x === e ? { ...e } : x));
    liste();
    fensterMelde();
  },
  /** For tests only. */
  leere() {
    eintraege = [];
    starter.clear();
    wiederholer.clear();
    modellWechsler.clear();
    aktuell = null;
    laufSpeicher.leere();
    liste();
    fensterMelde();
  },
};

// The `t` of the line last seen: the line he closed without Go stays open in the core.
let imChatGesehen: string | null = null;

/**
 * "Mit diesen Quellen" or "Anpassen" in the chat (0.7, A9): on each grown log, the core's open
 * `wb_lektion_start` line opens the lesson window once, unless one is open already. `merken`
 * only notes the line, as on mounting: a line from before a restart opens nothing.
 */
export async function lektionImChat(merken = false, beiOeffnen?: () => void): Promise<void> {
  const z = await invoke<LektionImChat | null>("tutor_lektion_im_chat").catch(() => null);
  const schluessel = z?.t ?? null;
  // A window open: the line stays unseen, so the next line of the log opens it after.
  if (schluessel === imChatGesehen || (!merken && z && lektionFenster.gezeigt())) return;
  imChatGesehen = schluessel;
  if (z && !merken) {
    lektionFenster.oeffne({ cortex: z.cortex, dateien: z.dateien, was: z.was, seite: z.seite });
    beiOeffnen?.();
  }
}

/** Listens for `lektionImChat` while the app shell runs, after noting any open line from before. */
export function useLektionImChat(beiOeffnen?: () => void, api: BrettApi = tauriBrettApi) {
  const beiRef = useRef(beiOeffnen);
  beiRef.current = beiOeffnen;
  useEffect(() => {
    let aus = false;
    let weg: (() => void) | undefined;
    const gemerkt = lektionImChat(true);
    api.beiVerlauf(() => void gemerkt.then(() => (aus ? undefined : lektionImChat(false, beiRef.current)))).then(
      (w) => (aus ? w() : (weg = w)),
      () => {},
    );
    return () => {
      aus = true;
      weg?.();
    };
  }, [api]);
}

// The plan of each board as last read, and the boards whose last "Weiter" failed: the next one
// asks for the same dot again (`nochmal`, K4 M2), as the core wrote that dot already.
const staende = new Map<string, PlanStand | null>();
const leseGen = new Map<string, number>();
const wieder = new Set<string>();
const hoerer = new Set<() => void>();
const melde = () => hoerer.forEach((l) => l());

export const plan = {
  stand: (brett: string | null): PlanStand | null => (brett && staende.get(brett)) || null,
  /** The last "Weiter" of this board failed: the next one asks for the same dot again. */
  nochmal: (brett: string): boolean => wieder.has(brett),
  abonniere(l: () => void) {
    hoerer.add(l);
    return () => void hoerer.delete(l);
  },
  async lies(brett: string): Promise<void> {
    const gen = (leseGen.get(brett) ?? 0) + 1;
    leseGen.set(brett, gen);
    let neu: PlanStand | null = null;
    try {
      neu = await lektionApi.stand(brett);
    } catch {
      // Outside the app or a board without a log: no dots, the board works as before.
    }
    if (leseGen.get(brett) !== gen) return;
    staende.set(brett, neu);
    melde();
  },
  /** For tests only. */
  leere() {
    staende.clear();
    leseGen.clear();
    wieder.clear();
    melde();
  },
};

/** NO9c: task number of the active exercise step, matching the core's `aufgabe_nr` (first number in title, else 1-based index). */
export function aktuelleAufgabeNr(s: PlanStand | null): string | undefined {
  if (s?.ablauf !== "uebung" || s.fertig) return undefined;
  const i = s.schritte.findIndex((p) => p.stand === "aktuell");
  if (i < 0) return undefined;
  return s.schritte[i].titel.match(/\d+/)?.[0] ?? String(i + 1);
}

/** The dots of board `brett`, read again whenever its events may have grown (a step, a block). */
export function usePlanStand(brett: string | null, api: BrettApi = tauriBrettApi): PlanStand | null {
  useEffect(() => {
    if (!brett) return;
    void plan.lies(brett);
    let aus = false;
    let weg: (() => void) | undefined;
    api
      .beiVerlauf(() => {
        void plan.lies(brett);
        void liefereErklaerBefehle(brett);
      })
      .then(
        (w) => (aus ? w() : (weg = w)),
        () => {},
      );
    return () => {
      aus = true;
      weg?.();
    };
  }, [brett, api]);
  return useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
}

/** "Daraus mache ich drei Schritte: 1. … Passt das?" (skills/whiteboard.md): the tutor proposes a plan in free mode. */
export const istVorschlag = (antwort: string): boolean => /Daraus mache ich\b/i.test(antwort) && /^\s*1[.)]\s/m.test(antwort);

/** The steps of a proposal, its numbered lines without the number, for the tutor window. */
export const vorschlagSchritte = (antwort: string): string[] =>
  antwort.split("\n").flatMap((z) => {
    const m = /^\s*\d+[.)]\s+(.*)$/.exec(z);
    return m ? [m[1].trim()] : [];
  });

const letzteAntwort = () =>
  freiSteuerung
    .zustand()
    .stand?.verlauf?.filter((e) => !istVerdeckteRunde(e.frage))
    .at(-1)?.antwort ?? "";

/**
 * What "Weiter" on board `brett` does now: `plan` goes to the next dot of the running plan,
 * `vorschlag` turns the tutor's proposal into the plan first (test point 12), `null` is the
 * whiteboard's own "Weiter" as before.
 */
export function planDran(brett: string): "plan" | "vorschlag" | null {
  const s = plan.stand(brett);
  // After the last Weiter the core wrote `wb_plan_ende`; a failed round of the end is asked for again (#643).
  if (s && (!s.fertig || wieder.has(brett))) return "plan";
  return istVorschlag(letzteAntwort()) ? "vorschlag" : null;
}

/** Calls `l` when `planDran` may have changed: the plan or the talk moved. */
export function abonniereDran(l: () => void): () => void {
  const a = plan.abonniere(l);
  const b = freiSteuerung.abonniere(l);
  return () => {
    a();
    b();
  };
}

/** What the tutor sees beside the order: the board by its ID even before the page reported it (right after Go). */
export function kontext(brett: string): FreiKontext {
  const sicht = gezeigtesBrett();
  const struktur = planKontextText(planOrt.stand());
  const erklaer_ort = abspiel.ort(brett);
  return mitUebungLiveBlick({
    ansicht: "tutor",
    fach: null,
    blatt: null,
    brett: sicht?.id === brett ? sicht : { id: brett, schritt: null, schritte: 0 },
    datei: offeneDatei(),
    stift: null,
    tafel_offen: hansKachelBus.standFuer("tutor").offen,
    vorlesen_an: leiste.zustand().vorlesen || liveModus.zustand().an,
    ...(struktur ? { struktur } : {}),
    ...(erklaer_ort ? { erklaer_ort } : {}),
  });
}

// ---- Playing a prepared lesson (0.8.9, H5) ----
// The preparation built a section per step: a tile and its Drehbuch. „Weiter“ plays it sentence by
// sentence, with no model: the sentence to the tutor bar and the voice, the commands to the tile.

/** How big a section's tile is laid: the size the probe ran at (docs/format/erklaerkachel.md). */
const KACHEL = { b: 960 / EINHEIT, h: 540 / EINHEIT };
/** Between two chapters on the board, in units (rule 6: the next one to the right). */
const ABSTAND = 4;

export type AbspielOrt = {
  brett: string;
  plan: string | null;
  punkt: number;
  zeile: number;
  tafel: string | null;
};

interface Abspiel {
  brett: string;
  abschnitte: ErklaerAbschnitt[];
  /** The step of the plan played now, `null` before the first. */
  punkt: number | null;
  zeile: number;
  /** Index of the active section question (`ab.fragen[frageIndex]`), or `null` while playing Drehbuch. */
  frageIndex: number | null;
  tafel: string | null;
  /** T6k: while the tile plays its sentences one after another; `Weiter` then stops it. */
  lauf?: AbortController;
  /** Stopped by pause, so resuming continues right here. */
  pausiert?: boolean;
  /** Paused coordinates during a side-question branch (Karte 3352). */
  seitenast?: AbspielOrt;
}
export type AbspielFrageStand = {
  brett: string;
  frage: ErklaerFrage;
  index: number;
  gesamt: number;
};
const abspiele = new Map<string, Abspiel>();
const frageStaende = new Map<string, AbspielFrageStand>();
const frageHoerer = new Set<() => void>();
const meldeFrage = () => {
  for (const l of frageHoerer) l();
};
function setzeAbspielFrage(brett: string, a?: Abspiel) {
  const ab = a ? abschnittVon(a) : undefined;
  const idx = a?.frageIndex ?? null;
  const frage = ab && idx !== null ? ab.fragen[idx] : undefined;
  const alt = frageStaende.get(brett);
  if (!frage || idx === null || !ab) {
    if (!alt) return;
    frageStaende.delete(brett);
    meldeFrage();
    return;
  }
  if (alt && alt.index === idx && alt.frage === frage && alt.gesamt === ab.fragen.length) return;
  frageStaende.set(brett, { brett, frage, index: idx, gesamt: ab.fragen.length });
  meldeFrage();
}
/** Reactive store for the active prepared-section question (`drehbuch_schreiben.fragen`, BF-T09). */
export const abspielFrage = {
  stand: (brett: string | null): AbspielFrageStand | null => (brett ? (frageStaende.get(brett) ?? null) : null),
  abonniere(l: () => void) {
    frageHoerer.add(l);
    return () => void frageHoerer.delete(l);
  },
};
  /** The explanation tiles on screen, by tafel: the bridge to send commands through. */
const kacheln = new Map<string, Bruecke>();
/** The whiteboard element ID per tafel, so `spieleKachel` can center an already-mounted tile too. */
const kachelEl = new Map<string, string>();

const istSchritt = (b: Befehl): b is { schritt: number } => "schritt" in b;

/** Where the Drehbuch stands after line `bis`: the tile's step and each slider's last value. */
function standBis(d: ErklaerDrehbuchSchritt[], bis: number) {
  let schritt = 0;
  const regler = new Map<string, number>();
  for (const z of d.slice(0, bis + 1))
    for (const b of (z.befehle ?? []) as Befehl[]) {
      if (istSchritt(b)) schritt = b.schritt;
      if ("regler" in b) regler.set(b.regler.name, b.regler.wert);
    }
  return { schritt, regler };
}

/**
 * The commands for line `zeile`: without a step of its own the last sentence's marks go first
 * (strikes stay). A jump other than one forward lays the tile's sliders anew, so the values the
 * Drehbuch set before come again right after it (Für H5, items 2 and 4).
 */
export function befehleFuer(d: ErklaerDrehbuchSchritt[], zeile: number): Befehl[] {
  const eigene = (d[zeile]?.befehle ?? []) as Befehl[];
  const vorher = standBis(d, zeile - 1);
  const aus: Befehl[] = eigene.some(istSchritt) ? [] : [{ weg: "fluechtig" }];
  for (const b of eigene) {
    aus.push(b);
    if (istSchritt(b) && b.schritt !== vorher.schritt + 1) for (const [name, wert] of vorher.regler) aus.push({ regler: { name, wert } });
  }
  return aus;
}

/** What brings a tile that (re)started to where the Drehbuch stands: step, sliders, this sentence's marks. */
export function nachspielen(d: ErklaerDrehbuchSchritt[], zeile: number): Befehl[] {
  const { schritt, regler } = standBis(d, zeile);
  const zeichen = ((d[zeile]?.befehle ?? []) as Befehl[]).filter((b) => "zeige" in b);
  return [...(schritt ? [{ schritt }] : []), ...[...regler].map(([name, wert]) => ({ regler: { name, wert } })), ...zeichen];
}

const abschnittVon = (a: Abspiel) => a.abschnitte.find((x) => x.punkt === a.punkt);
const sende = (tafel: string | null, befehle: Befehl[]) => {
  const b = tafel ? kacheln.get(tafel) : undefined;
  for (const x of befehle) b?.befehl(x);
};

function istAbspielSpielt(brett: string): boolean {
  const s = chat.zustand().spielt;
  return !!s && s.brett === brett && s.block.startsWith("abspiel:");
}

function setzeAbspielSpielt(a: Abspiel, aktiv: boolean) {
  if (aktiv && a.tafel) {
    chat.setze({
      spielt: {
        brett: a.brett,
        block: `abspiel:${a.punkt ?? 0}`,
        kachel: kachelEl.get(a.tafel) ?? a.tafel,
      },
    });
    return;
  }
  if (istAbspielSpielt(a.brett)) chat.setze({ spielt: null });
}

function leereAbspielSeitenast(a: Abspiel) {
  a.seitenast = undefined;
  const s = chat.zustand().seitenast;
  if (s && s.brett === a.brett && s.punkt !== undefined) chat.setze({ seitenast: null });
}

function spiele(a: Abspiel, ende?: AbortSignal): Promise<void> | undefined {
  const ab = abschnittVon(a);
  const zeile = ab?.drehbuch[a.zeile];
  if (!ab || !zeile) return;
  chat.setze({ satz: zeile.satz });
  sende(ab.tafel, befehleFuer(ab.drehbuch, a.zeile));
  return spricht(zeile.satz, ende);
}

/** Stops the tile that plays its sentences by itself, if one does. */
function halte(a: Abspiel) {
  a.lauf?.abort();
  a.lauf = undefined;
}

chat.abonniere(() => {
  if (chat.zustand().angehalten) {
    const manuell = !!chat.zustand().halt;
    for (const a of abspiele.values()) {
      const lief = !!a.lauf;
      halte(a);
      if (lief) {
        a.pausiert = true;
        if (!manuell && a.punkt !== null) {
          const ort: AbspielOrt = {
            brett: a.brett,
            plan: plan.stand(a.brett)?.plan ?? null,
            punkt: a.punkt,
            zeile: a.zeile,
            tafel: a.tafel,
          };
          a.seitenast = ort;
          chat.setze({
            seitenast: {
              brett: a.brett,
              plan: ort.plan,
              punkt: ort.punkt,
              zeile: ort.zeile,
              zurueck: () => void abspiel.zurueck(a.brett),
            },
          });
        }
      }
    }
  } else {
    const aktiv = tutorBrett.zustand()?.brett;
    for (const [brett, a] of abspiele) {
      if (a.pausiert && !gestoppteBretter.has(brett) && brett === aktiv && a.tafel && kacheln.has(a.tafel)) {
        const ort = a.seitenast;
        a.pausiert = false;
        leereAbspielSeitenast(a);
        if (ort) {
          a.punkt = ort.punkt;
          a.zeile = ort.zeile;
          a.tafel = ort.tafel;
          const ab = abschnittVon(a);
          if (ab && a.tafel) sende(a.tafel, nachspielen(ab.drehbuch, a.zeile));
        }
        spieleKachel(a);
      }
    }
  }
});

/** Remembers the setup wish per created whiteboard so „Neu erstellen (anderes Modell …)“ pre-fills it. */
const brettWuensche = new Map<string, LektionWo>();
export const merkeBrettWunsch = (brett: string, wo: LektionWo) => void brettWuensche.set(brett, wo);
export const brettWunsch = (brett: string): LektionWo | undefined => brettWuensche.get(brett);

/** Boards whose playback stays paused when opened again (from Verlauf or after Anhalten) until „Weiter“. */
const gestoppteBretter = new Set<string>();
export const halteBrett = (brett: string) => {
  gestoppteBretter.add(brett);
  const a = abspiele.get(brett);
  if (a) {
    a.pausiert = false;
    leereAbspielSeitenast(a);
    a.frageIndex = null;
    setzeAbspielFrage(brett);
    halte(a);
    setzeAbspielSpielt(a, false);
  }
};
export const starteBrett = (brett: string) => void gestoppteBretter.delete(brett);
export const istBrettGestoppt = (brett: string) => gestoppteBretter.has(brett);

/**
 * T6k (decided 5. 12.): one „Weiter“ is one whole tile. From line `a.zeile` the section plays
 * through by itself, each sentence once the one before is said; then it waits for „Weiter“.
 */
function spieleKachel(a: Abspiel, weiterlaufen = true) {
  halte(a);
  const el = a.tafel ? kachelEl.get(a.tafel) : undefined;
  if (el) document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: el }));
  setzeAbspielSpielt(a, true);
  const lauf = (a.lauf = new AbortController());
  void (async () => {
    for (;;) {
      await spiele(a, lauf.signal);
      const ab = abschnittVon(a);
      if (!weiterlaufen || lauf.signal.aborted || !ab || a.zeile + 1 >= ab.drehbuch.length) break;
      a.zeile++;
    }
    if (a.lauf === lauf) {
      a.lauf = undefined;
      if (!a.pausiert) setzeAbspielSpielt(a, false);
    }
  })();
}

/**
 * The section's tile at the room the core keeps (`weg.platz`, carrying `weg.matrix` when laid in
 * the 2D Matrix-Raster), else right of all that lies; skipped when laid already.
 */
async function lege(brett: string, tafel: string, api: BrettApi, punkt: number) {
  const st = await api.lesen(brett);
  if (st.elemente.some((e) => e.art === "tafel" && e.ziel === tafel)) return;
  const rechts = Math.max(0, ...st.elemente.map((e) => ("x" in e && "b" in e && typeof e.b === "number" ? e.x + e.b + ABSTAND : 0)));
  const weg = plan.stand(brett)?.schritte?.[punkt]?.weg;
  const [x, y, b, h] = weg?.platz ?? [rechts, 0, KACHEL.b, KACHEL.h];
  await api.anhaengen(brett, {
    art: "brett_lege",
    wer: "tutor",
    element: { art: "tafel", id: neueId(), ziel: tafel, x, y, b, h, ...(weg?.matrix ?? {}) },
  });
}

type LegeFehler = { punkt: number; tafel: string; text: string };
const legeFehler = new Map<string, LegeFehler>();
const fehlerHoerer = new Set<() => void>();
const setzeLegeFehler = (brett: string, fehler?: LegeFehler) => {
  if (fehler) legeFehler.set(brett, fehler);
  else if (!legeFehler.delete(brett)) return;
  for (const l of fehlerHoerer) l();
};

/** Reactive store for a failed prepared-lesson tile placement so `weg.platz.tsx` shows an error + retry. */
export const kachelFehler = {
  stand: (brett: string): LegeFehler | null => legeFehler.get(brett) ?? null,
  abonniere(l: () => void) {
    fehlerHoerer.add(l);
    return () => void fehlerHoerer.delete(l);
  },
};

/** Retries placing a prepared-lesson tile that previously failed, then refreshes `plan` and starts playback. */
export async function wiederholeKachel(brett: string, api: BrettApi = tauriBrettApi): Promise<void> {
  const f = legeFehler.get(brett);
  if (!f) return;
  try {
    await lege(brett, f.tafel, api, f.punkt);
  } catch (e) {
    setzeLegeFehler(brett, { ...f, text: String(e) });
    throw e;
  }
  setzeLegeFehler(brett);
  await plan.lies(brett);
  const a = abspiele.get(brett);
  if (a && a.punkt === f.punkt) {
    a.tafel = f.tafel;
    a.pausiert = false;
    spieleKachel(a);
  }
}

export const abspiel = {
  /** After Go: the board plays the sections of the preparation `plan`. */
  beginne(brett: string, abschnitte: ErklaerAbschnitt[]) {
    setzeLegeFehler(brett);
    abspiele.set(brett, { brett, abschnitte, punkt: null, zeile: 0, frageIndex: null, tafel: null });
    setzeAbspielFrage(brett);
  },
  /** Stops running playback and clears pause state when leaving `brett`. */
  verlasse(brett: string) {
    const a = abspiele.get(brett);
    if (!a) return;
    a.pausiert = false;
    leereAbspielSeitenast(a);
    halte(a);
    setzeAbspielSpielt(a, false);
  },
  /** E5: the board's pointer hands over to the explanation tile laid as element `el`, at `punkt` (shares of the tile). */
  mausAn(el: string, punkt: [number, number]) {
    for (const [tafel, e] of kachelEl) if (e === el) kacheln.get(tafel)?.befehl({ maus: punkt });
  },
  /** An explanation tile signs on with its bridge once ready (again after „Neu starten“), off with `null`. */
  kachel(tafel: string, bruecke: Bruecke | null, el?: string) {
    if (!bruecke) {
      kacheln.delete(tafel);
      kachelEl.delete(tafel);
      for (const a of abspiele.values()) {
        if (a.tafel === tafel) {
          a.pausiert = false;
          leereAbspielSeitenast(a);
          halte(a);
          setzeAbspielSpielt(a, false);
        }
      }
      return;
    }
    kacheln.set(tafel, bruecke);
    if (el) kachelEl.set(tafel, el);
    let gespielt = false;
    for (const a of abspiele.values()) {
      const ab = a.tafel === tafel ? abschnittVon(a) : undefined;
      if (!ab) continue;
      gespielt = true;
      sende(tafel, nachspielen(ab.drehbuch, a.zeile));
      // The view glides to the tile Hans speaks about and keeps following him.
      if (el) document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: el }));
    }
    // A frame starts at step 0, where every `data-schritt` is hidden: without a sentence about it
    // (after a restart, a section not yet or no longer played) only title and sliders would show (LK1).
    if (!gespielt) bruecke.befehl({ ende: true });
  },
  /** Sends live commands (e.g. `wb_befehl` pointer, step, slider) directly to a mounted tile. */
  sende(tafel: string, befehle: Befehl[]) {
    sende(tafel, befehle);
  },
  /** Active prepared-lesson coordinates `{ plan, punkt, zeile }` for live `erklaer_befehl`, or `null` (Karte 3323). */
  ort(brett: string): ErklaerOrt | null {
    const a = abspiele.get(brett);
    if (!a || a.punkt === null) return null;
    const ab = abschnittVon(a);
    if (!ab || a.zeile < 0 || a.zeile >= ab.drehbuch.length) return null;
    const st = plan.stand(brett);
    const planId = st?.abschnitte ?? st?.plan ?? a.seitenast?.plan ?? null;
    if (!planId) return null;
    return { plan: planId, punkt: a.punkt, zeile: a.zeile };
  },
  /** The tafel the played lesson on `brett` speaks about now, so "Zum Schritt" finds its tile. */
  tafel: (brett: string): string | null => abspiele.get(brett)?.tafel ?? null,
  /** Paused `(plan, punkt, zeile)` coordinates during an active side-question branch, or `null`. */
  pausiertOrt: (brett: string): AbspielOrt | null => abspiele.get(brett)?.seitenast ?? null,
  /** Returns from a side-question branch to the exact paused `(punkt, zeile)` and tile. */
  zurueck(brett: string): boolean {
    const a = abspiele.get(brett);
    if (!a || !a.pausiert) return false;
    const ort = a.seitenast;
    if (ort) {
      a.punkt = ort.punkt;
      a.zeile = ort.zeile;
      a.tafel = ort.tafel;
    }
    const ab = abschnittVon(a);
    if (!ab) {
      a.pausiert = false;
      leereAbspielSeitenast(a);
      setzeAbspielSpielt(a, false);
      return false;
    }
    a.pausiert = false;
    leereAbspielSeitenast(a);
    starteBrett(brett);
    freiSteuerung.gestoppt = null;
    if (a.tafel && kacheln.has(a.tafel)) sende(a.tafel, nachspielen(ab.drehbuch, a.zeile));
    chat.setze({ angehalten: false, halt: false });
    if (!a.lauf) spieleKachel(a);
    return true;
  },
  /** Whether any prepared lesson tile is actively playing its sentences right now. */
  laeuft: (): boolean => [...abspiele.values()].some((a) => !!a.lauf),
  /** For tests only. */
  leere() {
    for (const a of abspiele.values()) {
      a.pausiert = false;
      leereAbspielSeitenast(a);
      halte(a);
      setzeAbspielSpielt(a, false);
    }
    abspiele.clear();
    kacheln.clear();
    kachelEl.clear();
    gestoppteBretter.clear();
    geseheneBefehle.clear();
    befehlLaufend.clear();
    befehlNochmal.clear();
    if (legeFehler.size > 0) {
      legeFehler.clear();
      for (const l of fehlerHoerer) l();
    }
    if (frageStaende.size > 0) {
      frageStaende.clear();
      meldeFrage();
    }
  },
};

meldeErklaerOrtLeser((brett) => abspiel.ort(brett));

const geseheneBefehle = new Set<string>();
const befehlLaufend = new Map<string, boolean>();
const befehlNochmal = new Map<string, boolean>();

function befehlSchluessel(ev: ErklaerBefehlEvent, idx: number): string {
  return ev.t
    ? `${ev.plan}|${ev.tafel}|${ev.punkt ?? ""}|${ev.zeile ?? ""}|${ev.t}`
    : `${ev.plan}|${ev.tafel}|${ev.punkt ?? ""}|${ev.zeile ?? ""}|#${idx}|${JSON.stringify(ev.befehle)}`;
}

/** Fetches `wb_befehl` events for the active prepared lesson on `brett` and forwards each new one once via `abspiel.sende` (Karte 3323). */
export async function liefereErklaerBefehle(brett: string): Promise<void> {
  const ort = abspiel.ort(brett);
  const st = plan.stand(brett);
  const planId = ort?.plan ?? st?.abschnitte ?? st?.plan ?? null;
  if (!planId || !abspiele.has(brett)) return;
  if (befehlLaufend.get(planId)) {
    befehlNochmal.set(planId, true);
    return;
  }
  befehlLaufend.set(planId, true);
  try {
    const liste = await lektionApi.befehle(planId).catch(() => []);
    if (!Array.isArray(liste)) return;
    for (let i = 0; i < liste.length; i++) {
      const ev = liste[i];
      if (!ev || (ev.art && ev.art !== "wb_befehl") || typeof ev.tafel !== "string" || !Array.isArray(ev.befehle) || ev.befehle.length === 0) {
        continue;
      }
      if (ort && typeof ev.punkt === "number" && typeof ev.zeile === "number" && (ev.punkt !== ort.punkt || ev.zeile !== ort.zeile)) {
        continue;
      }
      if (!kacheln.has(ev.tafel)) continue;
      const key = befehlSchluessel(ev, i);
      if (geseheneBefehle.has(key)) continue;
      geseheneBefehle.add(key);
      abspiel.sende(ev.tafel, ev.befehle);
    }
  } finally {
    befehlLaufend.delete(planId);
    if (befehlNochmal.delete(planId)) {
      void liefereErklaerBefehle(brett);
    }
  }
}

/**
 * The built sections of the preparation `abschnitte` play on `brett` (0.8.9, H5), those before step
 * `bis` only („Rest neu bauen“, KW3). One whose probe only found a flaw plays too (`spielbar`, T6g):
 * otherwise the model builds its tile anew while he waits. Whether any play.
 */
export async function ladeAbspiel(brett: string, abschnitte: string, geplant: number, bis?: number | null): Promise<boolean> {
  const [alle, stand] = await Promise.all([lektionApi.abschnitte(abschnitte), lektionApi.vorbereitung(abschnitte, geplant)]);
  const bereit = alle.filter((a) => (bis == null || a.punkt < bis) && stand.abschnitte.some((s) => s.punkt === a.punkt && s.spielbar));
  if (bereit.length) {
    abspiel.beginne(brett, bereit);
    // SL2239 (#2239): after a restart / next day, restore the current step & tile from the core plan
    // so playback never loses its exact position or rewinds to completed chapters.
    // For exercises, keep `punkt: null` so `uebungAbspielWeiter` asks `tutor_uebung_theorie_abschnitt` first.
    const st = plan.stand(brett);
    const aktIdx = st && !st.fertig && st.ablauf !== "uebung" ? st.schritte.findIndex((s) => s.stand === "aktuell") : -1;
    const a = abspiele.get(brett);
    if (a && aktIdx >= 0) {
      const ab = bereit.find((x) => x.punkt === aktIdx);
      Object.assign(a, { punkt: aktIdx, tafel: ab?.tafel ?? null, zeile: ab?.drehbuch.length ?? 0 });
    }
  }
  return bereit.length > 0;
}

/** KW3: the log keeps which sections the lesson `plan` plays, so it plays them taken up again, days later too. */
export const merkeAbspiel = (brett: string, plan: string, abschnitte: string, bis?: number, teil?: number) =>
  invoke("wb_protokoll", {
    ereignis: { art: "wb_abspiel", brett, plan, abschnitte, ...(bis == null ? {} : { bis }), ...(teil == null ? {} : { teil }) },
  }).catch(() => {});

/** The tiles of step `s`; in an exercise without the ones of the theory beside the task, unless there are no others. */
export function schrittKacheln(st: PlanStand, s: PlanPunkt): string[] {
  const theorie = new Set((st.theorie ?? []).map((t) => t.weg?.hauptkachel));
  const alle = s.kacheln ?? [];
  const ohne = alle.filter((id) => !theorie.has(id));
  return ohne.length > 0 ? ohne : alle;
}

/** `detail` of `KAPITEL_ZEIGEN`: step `nummer` of the plan on `brett`, and its part `abschnitt` (both from 1). */
export type KapitelSprung = { brett: string; nummer: number; abschnitt?: number | null };

/** Where a chapter lies among `elemente`: the tile that plays, the task's sheet, the main tile, else all it laid. Empty while nothing lies there. */
export function kapitelKacheln({ brett, nummer, abschnitt }: KapitelSprung, elemente: BrettLiegend[]): string[] {
  const st = plan.stand(brett);
  const s = st?.schritte[nummer - 1];
  if (!st || !s) return [];
  const a = abspiele.get(brett);
  const gespielt = a?.punkt === nummer - 1 && a.tafel ? elemente.find((e) => e.art === "tafel" && e.ziel === a.tafel) : undefined;
  // The core lays the sheets of all tasks at once, so they are no tiles of a later step.
  const blaetter = st.ablauf === "uebung" ? (elemente as { art: string; id: string; aufgabe?: string }[]).filter((e) => e.art === "loesungsblatt") : [];
  const nr = aktuelleAufgabeNr(st);
  const blatt = blaetter.find((e) => e.aufgabe === nr) ?? blaetter.find((e) => e.aufgabe === undefined);
  const haupt = gespielt?.id ?? blatt?.id ?? s.teile[(abschnitt ?? 1) - 1]?.weg?.hauptkachel ?? s.weg?.hauptkachel;
  return haupt ? [haupt] : schrittKacheln(st, s);
}

export const zeigeKapitel = (sprung: KapitelSprung) => void document.dispatchEvent(new CustomEvent(KAPITEL_ZEIGEN, { detail: sprung }));

/**
 * KW3: after the core moved the lesson to tile `b.nummer` (menu or his words): sections play again
 * without the model, a lesson whose playing was lost (restart, days later) gets it back. „Von hier
 * weiter“ goes on after the tile; „nochmal“ plays its section from the start, else asks the model
 * for the order of that dot again.
 */
export async function nachWegBefehl(brett: string, b: WegBefehl, api: BrettApi = tauriBrettApi): Promise<void> {
  setzeLegeFehler(brett);
  await plan.lies(brett);
  const st = plan.stand(brett);
  if (st?.abschnitte && !abspiele.has(brett)) await ladeAbspiel(brett, st.abschnitte, st.schritte.length, st.abspiel_bis);
  const k = b.nummer - 1;
  const a = abspiele.get(brett);
  // The section of a task is its theory, which only the core lays and logs, once he has read the task
  // (`uebungAbspielWeiter`): the jump gives the task's own order again, „Weiter“ then asks for the theory.
  const aufgabe = b.nochmal && st?.ablauf === "uebung";
  const ab = aufgabe ? undefined : a?.abschnitte.find((x) => x.punkt === k);
  if (a) {
    a.pausiert = false;
    leereAbspielSeitenast(a);
    halte(a);
    setzeAbspielSpielt(a, false);
    sende(a.tafel, [{ maus: false }]);
    Object.assign(a, { punkt: aufgabe ? null : k, tafel: ab?.tafel ?? null, zeile: b.nochmal ? -1 : (ab?.drehbuch.length ?? 0), frageIndex: null });
    setzeAbspielFrage(brett);
  }
  if (b.nochmal && !ab) wieder.add(brett);
  // A chapter not reached yet has no tile: its section would only be said, with nothing on the board.
  if (b.nochmal && ab) {
    await lege(brett, ab.tafel, api, k);
    await plan.lies(brett);
  }
  zeigeKapitel({ brett, ...b });
  await planWeiter(brett, api);
}

/** KW3: menu of a big tile. The core moves the lesson, running or ended; then it goes on. */
export async function abKachel(brett: string, nummer: number, nochmal: boolean, api: BrettApi = tauriBrettApi, abschnitt?: number): Promise<void> {
  // KW5c: in a chapter „Von hier weiter“ at section 2.1 goes on after that section, not after the chapter.
  const ziel = abschnitt == null ? {} : { abschnitt };
  await invoke("wb_ab_punkt", { brett, nummer, nochmal, ...ziel });
  await nachWegBefehl(brett, { nummer, nochmal, abschnitt: abschnitt ?? null }, api);
}

/** KW3: his words before they go to the tutor; `true` when the core took them as a command on the way. */
export async function wegBefehl(brett: string, text: string): Promise<boolean> {
  const b = await invoke<WegBefehl | null>("wb_weg_befehl", { brett, text }).catch(() => null);
  if (!b) return false;
  await nachWegBefehl(brett, b);
  return true;
}

/**
 * KW3, „Rest neu bauen“ at tile `nummer` (in a chapter its section `abschnitt`, from 1): its section
 * and the later ones no longer play; the model explains them anew, starting with this tile. The
 * core takes the tiles laid so far from this tile on out of the way (B4), so the new ones are the
 * main tiles and the way points to them.
 */
export async function restNeu(brett: string, nummer: number, abschnitt?: number): Promise<void> {
  const st = plan.stand(brett);
  if (!st?.abschnitte) return;
  const bis = nummer - 1;
  await merkeAbspiel(brett, st.plan, st.abschnitte, bis, abschnitt == null ? undefined : abschnitt - 1);
  const a = abspiele.get(brett);
  if (a) a.abschnitte = a.abschnitte.filter((x) => x.punkt < bis);
  await abKachel(brett, nummer, true, undefined, abschnitt);
}

/**
 * „Weiter“ in a played lesson: the next sentence of the section, then its prepared questions
 * (`ab.fragen`, BF-T09), else the next step with its tile. `nochmal`: the step has no section,
 * the model explains it; `modell`: the model's next dot of such a step; `ende`: no step left.
 */
async function abspielWeiter(brett: string, api: BrettApi): Promise<"gespielt" | "nochmal" | "modell" | "ende"> {
  const a = abspiele.get(brett)!;
  const offenFehler = legeFehler.get(brett);
  if (offenFehler && a.punkt === offenFehler.punkt) {
    await wiederholeKachel(brett, api);
    return "gespielt";
  }
  if (a.pausiert && abspiel.zurueck(brett)) return "gespielt";
  const ab = abschnittVon(a);
  if (ab && a.frageIndex === null && a.zeile + 1 < ab.drehbuch.length) {
    // #1928: step through the Drehbuch line-by-line on manual Weiter without auto-advancing afterwards.
    const neustart = a.zeile < 0;
    halte(a);
    a.zeile++;
    spieleKachel(a, neustart);
    return "gespielt";
  }
  if (ab) {
    halte(a);
    setzeAbspielSpielt(a, false);
  }
  if (ab && ab.fragen.length > 0) {
    if (a.frageIndex === null && a.zeile < ab.drehbuch.length) {
      a.frageIndex = 0;
      setzeAbspielFrage(brett, a);
      return "gespielt";
    }
    if (a.frageIndex !== null) {
      if (a.frageIndex + 1 < ab.fragen.length) {
        a.frageIndex++;
        setzeAbspielFrage(brett, a);
        return "gespielt";
      }
      a.frageIndex = null;
      setzeAbspielFrage(brett);
    }
  }
  // A step without a section goes dot by dot with the model: `abschnitt` would skip its open parts.
  if (a.punkt !== null && !ab) {
    const st = await lektionApi.stand(brett);
    if (st?.schritte[a.punkt]?.teile.some((t) => t.stand === "kommend")) {
      chat.setze({ satz: null });
      return "modell";
    }
  }
  const s = await lektionApi.abschnitt(brett);
  setzeLegeFehler(brett);
  // Hans leaves the tile: the whiteboard has one mouse (Für H5, item 1).
  sende(a.tafel, [{ maus: false }]);
  if (s === null) {
    leereAbspielSeitenast(a);
    setzeAbspielSpielt(a, false);
    abspiele.delete(brett);
    setzeAbspielFrage(brett);
    chat.setze({ satz: null });
    return "ende";
  }
  Object.assign(a, { punkt: s, zeile: 0, frageIndex: null, tafel: null });
  setzeAbspielFrage(brett);
  const neu = abschnittVon(a);
  await plan.lies(brett);
  if (!neu) {
    chat.setze({ satz: null });
    return "nochmal";
  }
  try {
    await lege(brett, neu.tafel, api, s);
  } catch (e) {
    // Never narrate over an unlaid placeholder: keep the error visible on the tile for retry.
    a.tafel = null;
    chat.setze({ satz: null });
    setzeLegeFehler(brett, { punkt: s, tafel: neu.tafel, text: String(e) });
    throw e;
  }
  setzeLegeFehler(brett);
  // `brett_lege` updates the board log, not `sitzungen/`, so refresh `plan` to link `weg.hauptkachel`.
  await plan.lies(brett);
  a.tafel = neu.tafel;
  a.pausiert = false;
  spieleKachel(a);
  return "gespielt";
}

/**
 * UE3: „Weiter“ in an exercise with prepared theory sections (`wb_abschnitt`). When a prepared
 * theory tile is playing, finishes it and hands over to the exercise model (`theorie_ende` →
 * „Wie fängst du an?“); otherwise asks the core whether the current task now starts its prepared
 * theory (which lays the `tafel` left of the task sheet) and plays its Drehbuch with voice/pointer.
 */
async function uebungAbspielWeiter(brett: string): Promise<"gespielt" | "modell"> {
  const a = abspiele.get(brett)!;
  if (a.pausiert && abspiel.zurueck(brett)) return "gespielt";
  const ab = abschnittVon(a);
  if (ab) {
    if (a.zeile + 1 < ab.drehbuch.length) {
      const neustart = a.zeile < 0;
      halte(a);
      a.zeile++;
      spieleKachel(a, neustart);
      return "gespielt";
    }
    halte(a);
    leereAbspielSeitenast(a);
    setzeAbspielSpielt(a, false);
    sende(a.tafel, [{ maus: false }]);
    Object.assign(a, { punkt: null, zeile: 0, frageIndex: null, tafel: null });
    setzeAbspielFrage(brett);
    chat.setze({ satz: null });
    return "modell";
  }
  const s = await invoke<number | null>("tutor_uebung_theorie_abschnitt", { brett });
  if (s === null) return "modell";
  Object.assign(a, { punkt: s, zeile: 0, frageIndex: null, tafel: null });
  setzeAbspielFrage(brett);
  const neu = abschnittVon(a);
  await plan.lies(brett);
  if (!neu) {
    Object.assign(a, { punkt: null, zeile: 0, frageIndex: null, tafel: null });
    setzeAbspielFrage(brett);
    chat.setze({ satz: null });
    return "modell";
  }
  a.tafel = neu.tafel;
  spieleKachel(a);
  return "gespielt";
}

/**
 * "Weiter" of a plan: the next dot, as a round of the free tutor, so the tutor window shows it.
 * Never while a round runs (K4: it would cut that one off and swap the order). A round that failed
 * makes the next "Weiter" ask for the same dot. A proposal the core refuses rejects with its message.
 */
let zieht = false;
export async function planWeiter(brett: string, api: BrettApi = tauriBrettApi): Promise<void> {
  // `laeuft()` is still false while the proposal becomes the plan (two awaits before `frage`), so a
  // second Enter in that gap would write a second plan and skip step one.
  if (zieht || freiSteuerung.laeuft()) return;
  zieht = true;
  try {
    if (planDran(brett) === "vorschlag") {
      await lektionApi.planFrei(brett, letzteAntwort());
      await plan.lies(brett);
    }
    let gerufen = false;
    let nochmal = wieder.has(brett);
    // A restart loses the playing in memory; the plan still knows its sections, so take them up
    // again as „Von hier weiter“ does, instead of asking the model for what is ready (FX1, B2).
    const st = plan.stand(brett);
    if (st?.abschnitte && !abspiele.has(brett)) await ladeAbspiel(brett, st.abschnitte, st.schritte.length, st.abspiel_bis);
    if (abspiele.has(brett) && !nochmal) {
      const r = st?.ablauf === "uebung" ? await uebungAbspielWeiter(brett) : await abspielWeiter(brett, api);
      if (r === "gespielt") return;
      nochmal = r === "nochmal";
    }
    // #1928: clear the last Drehbuch sentence before starting a model turn so chat stays chronological.
    chat.setze({ satz: null });
    const ok = await freiSteuerung.frage(LEKTION_WEITER, kontext(brett), (_f, k, stueck) => {
      gerufen = true;
      return lektionApi.weiter(brett, nochmal, k, stueck);
    });
    if (ok) wieder.delete(brett);
    else if (gerufen) wieder.add(brett);
    await plan.lies(brett);
    if (!ok && !gerufen) {
      const z = freiSteuerung.zustand();
      throw new Error(z.blatt?.art === "liest" ? "Ein Blatt wird gerade noch gelesen." : (z.stand?.grund ?? "Der Tutor ist gerade nicht bereit."));
    }
  } finally {
    zieht = false;
  }
}
