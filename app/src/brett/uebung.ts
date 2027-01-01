import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { tauriBrettApi, useVerlauf, type BrettApi, type BrettEreignis } from "./api";
import type { Kiste } from "./geometrie";
import { kanal, kontext, lektionFenster, plan, type LektionVorbereitet } from "./lektion";
import type { FreiErgebnis, FreiKontext } from "../tutor/frei/api";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { LektionModell } from "../tutor/frei/modellwahl.platz";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { LektionBegonnen } from "../../../typen/LektionBegonnen";
import type { LektionPlan } from "../../../typen/LektionPlan";
import type { PlanStand } from "../../../typen/PlanStand";
import type { UebungImChat } from "../../../typen/UebungImChat";
import type { UebungWunsch } from "../../../typen/UebungWunsch";
import type { WbAnsatzUrteil } from "../../../typen/WbAnsatzUrteil";

type Stueck = (text: string) => void;

/** The commands of `app/src-tauri/src/tutor_uebung.rs` (0.7, K6); "Weiter" is the lesson's, the core tells them apart. */
export const uebungApi = {
  // `gelesen`, `aktion` and `aktivesModell` forward the stream of `tutor_uebung_vorbereiten` (#1807).
  // T6n: `modell` is his pick for this one exercise, as the lesson's (MW1); none takes the preparation default.
  vorbereiten: (
    wunsch: UebungWunsch,
    kontext: FreiKontext,
    stueck: Stueck,
    gelesen?: (zeile: string) => void,
    aktion?: (text: string) => void,
    vorbereitung?: string,
    modell?: LektionModell | null,
    aktivesModell?: (name: string) => void,
    lebt?: () => void,
    verbrauch?: (v: { tokens_ein: number; tokens_aus: number; cache_treffer?: number }) => void,
  ) =>
    invoke<LektionVorbereitet>("tutor_uebung_vorbereiten", {
      wunsch,
      kontext,
      kanal: kanal(stueck, gelesen, aktion, aktivesModell, lebt, verbrauch),
      vorbereitung: vorbereitung ?? null,
      modell: modell ?? null,
    }),
  go: (wunsch: UebungWunsch, plan: LektionPlan, chat: string | null, vorbereitung?: string) =>
    invoke<LektionBegonnen>("tutor_uebung_go", { wunsch, plan, chat, vorbereitung: vorbereitung ?? null }),
  hilfe: (brett: string, kontext: FreiKontext, stueck: Stueck) => invoke<FreiErgebnis>("tutor_uebung_hilfe", { brett, kontext, kanal: kanal(stueck) }),
  theorie: (brett: string, kontext: FreiKontext, stueck: Stueck) => invoke<FreiErgebnis>("tutor_uebung_theorie", { brett, kontext, kanal: kanal(stueck) }),
  /** 0.8.21, A2a: a stage of the help ladder he picks (1 script … 4 first step), the core's `hilfe_waehlen`. */
  hilfeWaehlen: (brett: string, stufe: number, kontext: FreiKontext, stueck: Stueck) =>
    invoke<FreiErgebnis>("tutor_uebung_hilfe_waehlen", { brett, stufe, kontext, kanal: kanal(stueck) }),
  /** 0.8.21, A2a: „Zeitdruck“, the whole solution of the task; the core logs it. */
  zeitdruck: (brett: string, kontext: FreiKontext, stueck: Stueck) => invoke<FreiErgebnis>("tutor_uebung_zeitdruck", { brett, kontext, kanal: kanal(stueck) }),
  zeile: (brett: string, kachel: string, zeile: number, kontext: FreiKontext, stueck: Stueck) =>
    invoke<FreiErgebnis>("tutor_uebung_zeile", { brett, kachel, zeile, kontext, kanal: kanal(stueck) }),
  /** 0.8 K2: his start in one sentence; „Weiß nicht“ and „Noch nicht“ are `hilfe`. */
  ansatz: (brett: string, satz: string, kontext: FreiKontext, stueck: Stueck) =>
    invoke<FreiErgebnis>("tutor_uebung_ansatz", { brett, satz, kontext, kanal: kanal(stueck) }),
  ueberspringen: (brett: string, kontext: FreiKontext, stueck: Stueck) => invoke<FreiErgebnis>("tutor_uebung_ueberspringen", { brett, kontext, kanal: kanal(stueck) }),
  selbst: (brett: string, selbst: boolean) => invoke<void>("tutor_uebung_selbst", { brett, selbst }),
  /** 0.8.21, A2b: „Ich erkläre den Schritt selbst“, the tutor listens to his explanation of the part just done. */
  erklaeren: (brett: string, kontext: FreiKontext, stueck: Stueck) => invoke<FreiErgebnis>("tutor_uebung_erklaeren", { brett, kontext, kanal: kanal(stueck) }),
  /** 0.8.21, A2b: not explaining it, counted without a word. */
  erklaerenUeberspringen: (brett: string) => invoke<void>("tutor_uebung_erklaeren_ueberspringen", { brett }),
  /** UE7: the plan starts again under a new ID, the tutor's talk of this board starts empty; the new plan ID. */
  vonVorn: (brett: string) => invoke<string>("tutor_uebung_von_vorn", { brett }),
  imChat: () => invoke<UebungImChat | null>("tutor_uebung_im_chat"),
};

// shortcut: only in memory, as the lesson's (A9): the same line twice in a row opens once; upgrade if the core gives the line an ID.
let imChatGesehen: string | null = null;

/**
 * "ich will Blatt 5 rechnen" (0.7, A8, test point 31): the core's open `wb_uebung_start` line opens
 * the exercise's window once, unless one is open. `merken` only notes the line, as on mounting: a
 * line from before a restart opens nothing.
 */
export async function uebungImChat(merken = false, beiOeffnen?: () => void): Promise<void> {
  const z = await uebungApi.imChat().catch(() => null);
  const schluessel = z && JSON.stringify(z);
  // A window open: the line stays unseen, so the next line of the log opens it after.
  if (schluessel === imChatGesehen || (!merken && z && lektionFenster.gezeigt())) return;
  imChatGesehen = schluessel;
  if (z && !merken) {
    lektionFenster.oeffne({ datei: z.datei, cortex: z.cortex, uebung: true, theorie: z.theorie_zuerst, schreibort: z.schreibort });
    beiOeffnen?.();
  }
}

/** Listens for `uebungImChat` while the app shell runs, after noting any open line from before. */
export function useUebungImChat(beiOeffnen?: () => void, api: BrettApi = tauriBrettApi) {
  const beiRef = useRef(beiOeffnen);
  beiRef.current = beiOeffnen;
  useEffect(() => {
    let aus = false;
    let weg: (() => void) | undefined;
    const gemerkt = uebungImChat(true);
    api.beiVerlauf(() => void gemerkt.then(() => (aus ? undefined : uebungImChat(false, beiRef.current)))).then(
      (w) => (aus ? w() : (weg = w)),
      () => {},
    );
    return () => {
      aus = true;
      weg?.();
    };
  }, [api]);
}

/** What each action asks, as the question in the tutor window; the core writes the real order. */
export const UEBUNG_HILFE = "Hilfe zur nächsten Zeile.";
export const UEBUNG_THEORIE = "Ich brauche doch die Theorie.";
export const uebungZeileFrage = (zeile: number) => `Zeile ${zeile + 1} verstehe ich nicht.`;
export const UEBUNG_ZEITDRUCK = "Zeitdruck.";
export const UEBUNG_ERKLAEREN = "Ich erkläre den Schritt selbst.";
export const STILLER_MODUS_KEY = "uebung.stillerModus";
export const RECHENWEG_VERGLEICHEN = "Schau mal, so habe ich es gerechnet — bitte prüfen und vergleichen.";

function leseStillerModus(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(STILLER_MODUS_KEY) === "an";
  } catch {
    return false;
  }
}

const stillerModusLauscher = new Set<() => void>();
/** Device-local quiet exercise mode: stored in localStorage without changing any backend schema. */
export const stillerModus = {
  wert: leseStillerModus,
  setze(an: boolean) {
    try {
      if (typeof localStorage !== "undefined") localStorage.setItem(STILLER_MODUS_KEY, an ? "an" : "aus");
    } catch {
      // Storage unavailable: keep default off.
    }
    for (const l of stillerModusLauscher) l();
  },
  abonniere(l: () => void) {
    stillerModusLauscher.add(l);
    return () => void stillerModusLauscher.delete(l);
  },
};

export const useStillerModus = () => useSyncExternalStore(stillerModus.abonniere, stillerModus.wert);
/** The stages of the help ladder he can pick at once (0.8.21, A2a), in the core's numbers. */
export const HILFE_STUFEN = ["Stelle im Skriptum", "Theorie zur Aufgabe", "Leitfrage", "Erster Schritt"] as const;
export const HILFE_STUFEN_EN = ["Passage in notes", "Theory for exercise", "Guiding question", "First step"] as const;
/** One of the above is in flight: the whiteboard says the tutor lays the next step. */
export const istUebungFrage = (f: string) =>
  f === UEBUNG_HILFE || f === UEBUNG_THEORIE || f === UEBUNG_ZEITDRUCK || HILFE_STUFEN.some((t) => f === `${t}.`) || /^Zeile \d+ verstehe ich nicht\.$/.test(f);

/** A part of the exercise on board `brett` is under way: then "Hilfe", "Theorie" and tapping a line work (K6: not before the first "Weiter"). */
export function uebungLaeuft(brett: string | null): boolean {
  const s = plan.stand(brett);
  return !!s && s.ablauf === "uebung" && !s.fertig && s.schritte.some((p) => p.stand === "aktuell");
}

/** Text tiles laid by the tutor holding the exercise's data or sheet hint, so they stay in view (0.7, Z3-A); not Hilfe 1, which starts with „Gegeben“ too (0.8, F5). */
export function uebungAngaben(stand: BrettStand): Extract<BrettLiegend, { art: "text" }>[] {
  const hilfe1 = hilfe1Paare(stand.elemente);
  return stand.elemente.filter(
    (e): e is Extract<BrettLiegend, { art: "text" }> =>
      e.art === "text" && e.wer !== "ich" && /^\s*(angaben?|hinweis|gegeben)\b/i.test(e.text) && !hilfe1.koepfe.has(e.id),
  );
}

/**
 * "Hilfe", "Theorie", a tapped line (`kachel`, `zeile` from 0), his start (`satz`) or skipping it, as a
 * round of the free tutor; never while one runs. `frage` is what the tutor window shows he asked.
 */
export async function uebungFrage(
  brett: string,
  was: "hilfe" | "theorie" | "ueberspringen" | "zeitdruck" | "erklaeren" | { kachel: string; zeile: number } | { satz: string } | { stufe: number },
  frage?: string,
): Promise<boolean> {
  if (freiSteuerung.laeuft()) return false;
  const text =
    frage ??
    (was === "hilfe"
      ? UEBUNG_HILFE
      : was === "theorie"
        ? UEBUNG_THEORIE
        : was === "ueberspringen"
          ? "Überspringen."
          : was === "zeitdruck"
            ? UEBUNG_ZEITDRUCK
            : was === "erklaeren"
              ? UEBUNG_ERKLAEREN
              : "satz" in was
              ? `Du: ${was.satz}`
              : "stufe" in was
                ? `${HILFE_STUFEN[was.stufe - 1]}.`
                : uebungZeileFrage(was.zeile));
  const ok = await freiSteuerung.frage(text, kontext(brett), (_f, k, stueck) =>
    was === "hilfe" || was === "theorie" || was === "ueberspringen" || was === "zeitdruck" || was === "erklaeren"
      ? uebungApi[was](brett, k, stueck)
      : "satz" in was
        ? uebungApi.ansatz(brett, was.satz, k, stueck)
        : "stufe" in was
          ? uebungApi.hilfeWaehlen(brett, was.stufe, k, stueck)
          : uebungApi.zeile(brett, was.kachel, was.zeile, k, stueck),
  );
  await plan.lies(brett);
  return ok;
}

// shortcut: the chat stores the order as his question, so the orders of the exercise are known by
// marks in their words (pinned by a test in `bretter/uebung/tests.rs`); upgrade when the shell
// keeps what he asked beside the order (`tutor_frei.rs`).
const AUFTRAG = /^Bereite eine Übung vor|^Go: Die Übung beginnt|Dann halte an\.|und halte an;|`ansatz_bewerten`|`abschluss_festhalten`|^Karten-Kette/;

/** The round that prepared the exercise: its answer holds results, so the chat shows none of it (F1, finding 2). */
export const istVorbereitung = (frage: string) => frage.startsWith("Bereite eine Übung vor");

/** The round that judged his start: its first sentence is the verdict (F1, finding 7). */
export const istAnsatzRunde = (frage: string) => frage.includes("`ansatz_bewerten`");

/** What the chat shows as his question: his start as „Du: …“, nothing for an order of the exercise, else his words. */
export function chatFrage(frage: string): string | null {
  const satz = istAnsatzRunde(frage) && frage.match(/<daten art="ansatz">\n([\s\S]*?)\n<\/daten>/)?.[1];
  return satz ? `Du: ${satz}` : AUFTRAG.test(frage) ? null : frage;
}

/** Where the part now stands with „Wie fängst du an?“ (0.8, A2), from the board's log. */
export interface AnsatzStand {
  /** The question is open: he computes himself, no line is out and no `wb_ansatz` stands (core `ansatz_offen`). */
  offen: boolean;
  /** The stage of the help ladder reached before his start, 0–4 (core `leiter`). */
  stufe: number;
  /** His start at this part, once the core wrote it. */
  urteil: WbAnsatzUrteil | null;
  /** Starts found alone in this exercise: the dots at „Anfang allein“. */
  allein: number;
  /** A new task lies and he reads it first (UE6, core `lesen_offen`): his next „Weiter“ means „gelesen“. */
  lesen: boolean;
  /** The short lesson „Theorie zuerst“ (UE5, core `theorie_stand`): at step n, `null` none. */
  theorie: number | null;
}

/** Steps of that lesson, as the core's `THEORIE_SCHRITTE`. */
export const THEORIE_SCHRITTE = 4;

/** The core's `theorie_stand` over the log since the part began. */
export function theorieStand(seit: BrettEreignis[], plan: string): number | null {
  let stand: number | null = null;
  for (const e of seit) {
    if (e.art === "wb_ansatz") stand = null;
    const tat = e.art === "wb_uebung" && e.plan === plan ? e.tat : undefined;
    if (tat === "theorie_lektion") stand = (stand ?? 0) + 1;
    else if (tat === "theorie_vorbereitet") stand = THEORIE_SCHRITTE;
    else if (tat === "theorie_ende" || tat === "weiter" || tat === "zeitdruck") stand = null;
  }
  return stand;
}

/** The part of a running exercise as `bretter::uebung` counts it; `null` outside one or before its first part. */
export function ansatzStand(verlauf: BrettEreignis[], s: PlanStand): AnsatzStand | null {
  if (s.ablauf !== "uebung" || s.fertig) return null;
  let ab = verlauf.length;
  while (ab-- > 0 && !(verlauf[ab].art === "wb_schritt" && verlauf[ab].plan === s.plan));
  if (ab < 0) return null;
  const seit = verlauf.slice(ab + 1);
  const tat = (e: BrettEreignis) => (e.art === "wb_uebung" ? e.tat : undefined);
  const bis = seit.findIndex((e) => tat(e) === "weiter");
  const stufe = (bis < 0 ? seit : seit.slice(0, bis)).reduce<number>((n, e) => (tat(e) === "hilfe" ? Math.min(n + 1, 4) : tat(e) === "theorie" ? Math.max(n, 2) : n), 0);
  const istAnsatz = (e: BrettEreignis) => e.art === "wb_ansatz" && e.plan === s.plan;
  const ansatz = seit.find(istAnsatz);
  const neueAufgabe = ((verlauf[ab].teil as number | undefined) ?? 0) === 0;
  const lesen = neueAufgabe && bis < 0 && !ansatz && !seit.some((e) => tat(e) === "gelesen");
  const theorie = theorieStand(seit, s.plan);
  return {
    offen: s.selbst && bis < 0 && !ansatz && theorie === null,
    lesen,
    theorie,
    stufe,
    urteil: (ansatz?.urteil as WbAnsatzUrteil | undefined) ?? null,
    allein: verlauf.filter((e) => istAnsatz(e) && e.urteil === "allein").length,
  };
}

/** Index of the current part's `wb_schritt` of `plan` in `verlauf`, -1 before one. */
export function aufgabeAb(verlauf: BrettEreignis[], plan: string): number {
  let ab = verlauf.length;
  while (ab-- > 0 && !(verlauf[ab].art === "wb_schritt" && verlauf[ab].plan === plan));
  return ab;
}

/**
 * #1904: the board moved on since the part began (help, theory, a line out), so „Lies die Aufgabe
 * durch“ goes away. Display only: `lesen` stays the core's `lesen_offen`, else „Weiter“ hangs.
 */
export function lesenHinweisWeg(verlauf: BrettEreignis[], plan: string): boolean {
  const ab = aufgabeAb(verlauf, plan);
  return verlauf.slice(ab + 1).some(
    (e) =>
      e.art === "wb_blatt_aufgedeckt" ||
      e.art === "wb_blatt_geaendert" ||
      e.art === "wb_teilaufgabe" ||
      (e.art === "wb_uebung" && e.plan === plan && ["hilfe", "zeitdruck", "angesagt", "theorie", "theorie_lektion", "theorie_vorbereitet"].includes(String(e.tat))),
  );
}

/** The part's „Wie fängst du an?“ on board `brett` (0.8, A2). */
export function useAnsatz(brett: string | null): AnsatzStand | null {
  return useAnsatzMitTheorie(brett).ansatz;
}

/**
 * BG1: the next „Weiter“ of the exercise brings a step of the short lesson on the theory (UE5): he
 * reads the task and wanted „Erst die Theorie“, or the lesson runs. That round is a bigger preparation.
 */
export function theorieKommt(verlauf: BrettEreignis[], s: PlanStand, a: AnsatzStand | null): boolean {
  if (!a) return false;
  if (a.theorie !== null) return true;
  return a.lesen && verlauf.some((e) => e.art === "wb_plan" && e.plan === s.plan && e.theorie_zuerst === true);
}

/** `useAnsatz` and whether the next „Weiter“ brings theory, from one read of the log. */
export function useAnsatzMitTheorie(brett: string | null): { ansatz: AnsatzStand | null; theorieKommt: boolean } {
  const verlauf = useVerlauf(brett);
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const ansatz = s ? ansatzStand(verlauf, s) : null;
  return { ansatz, theorieKommt: !!s && theorieKommt(verlauf, s, ansatz) };
}

/**
 * A free place of `b` × `h` right of `neben` (F1, finding 4): below whatever lies there, so the
 * cover never hides a tile (it lay on Hilfe 1).
 */
export function freierPlatz(neben: Kiste, alle: Iterable<Kiste>, b: number, h: number, abstand: number): Kiste {
  const k = { x: neben.x + neben.b + abstand, y: neben.y, b, h };
  const rest = [...alle].sort((p, q) => p.y - q.y);
  // Top to bottom: each tile in the way pushes the place below it once.
  for (const a of rest) if (a.x < k.x + k.b && k.x < a.x + a.b && a.y < k.y + k.h && k.y < a.y + a.h) k.y = a.y + a.h + abstand / 2;
  return k;
}

/** Help stage 1 on the board: the tutor's tile with the task in plain words, „Gegeben: … Gesucht: …“. */
export const istHilfe1 = (e: BrettLiegend) => e.art === "text" && e.wer !== "ich" && /^\s*gegeben\b/i.test(e.text) && /\bgesucht\b/i.test(e.text);

/**
 * Groups Hilfe 1 tiles (0.8, F5, point 2): either one tile with Gegeben + Gesucht, or two separate
 * tutor text tiles („Gegeben: …“ directly followed by „Gesucht: …“) merged into one tile in the help colour.
 * Only while an exercise runs: elsewhere „Gegeben/Gesucht“ is a worked example, no help.
 */
export function hilfe1Paare(elemente: readonly BrettLiegend[]): { koepfe: Map<string, string>; verschluckt: Map<string, string> } {
  const koepfe = new Map<string, string>();
  const verschluckt = new Map<string, string>();
  let offen: Extract<BrettLiegend, { art: "text" }> | null = null;
  for (const e of elemente) {
    if (e.wer === "ich") continue;
    if (e.art !== "text") offen = null;
    else if (istHilfe1(e)) {
      koepfe.set(e.id, e.text);
      offen = null;
    } else if (/^\s*gegeben\b/i.test(e.text)) {
      offen = e;
    } else if (offen && /^\s*gesucht\b/i.test(e.text)) {
      koepfe.set(offen.id, `${offen.text}\n${e.text}`);
      verschluckt.set(e.id, offen.id);
      offen = null;
    } else offen = null;
  }
  return { koepfe, verschluckt };
}

/**
 * The part he may explain now (0.8.21, A2b, test point 14), as the core's `zu_erklaeren`: the last
 * `wb_teilaufgabe` of the exercise, while no `wb_erklaeren` names it; also after its end. Its key, or `null`.
 */
export function zuErklaeren(verlauf: BrettEreignis[], s: PlanStand | null): string | null {
  if (s?.ablauf !== "uebung") return null;
  const von = (e: BrettEreignis, art: string) => e.art === art && e.plan === s.plan;
  const fertig = [...verlauf].reverse().find((e) => von(e, "wb_teilaufgabe"));
  if (!fertig) return null;
  const gleich = (e: BrettEreignis) => e.schritt === fertig.schritt && (e.teil ?? null) === (fertig.teil ?? null);
  return verlauf.some((e) => von(e, "wb_erklaeren") && gleich(e)) ? null : `${s.plan}:${fertig.schritt}:${fertig.teil ?? ""}`;
}

/**
 * NO9b: the Feynman points of the part he explained last, as the preparation laid them
 * (`wb_plan.lehre`), and which of them he said himself (`wb_erklaeren.punkte`, from 1). Shown until
 * his next start; `null` without points or when he skipped the explanation.
 */
export function feynmanStand(verlauf: BrettEreignis[], s: PlanStand | null): { punkt: string; gesagt: boolean }[] | null {
  if (s?.ablauf !== "uebung") return null;
  const von = (e: BrettEreignis, art: string) => e.art === art && e.plan === s.plan;
  const i = verlauf.map((e) => von(e, "wb_erklaeren")).lastIndexOf(true);
  const e = verlauf[i];
  if (!e || e.urteil === "uebersprungen" || verlauf.slice(i).some((x) => von(x, "wb_ansatz"))) return null;
  const lehre = verlauf.find((x) => von(x, "wb_plan"))?.lehre as { schritt: number; feynman?: string[] }[] | undefined;
  const punkte = lehre?.find((l) => l.schritt === e.schritt)?.feynman ?? [];
  const gesagt = (e.punkte as number[] | undefined) ?? [];
  return punkte.length ? punkte.map((punkt, n) => ({ punkt, gesagt: gesagt.includes(n + 1) })) : null;
}

// The part whose explanation he began with „Ich erkläre den Schritt selbst“: the offer goes, the tutor logs the verdict.
let erklaertGerade: string | null = null;
const erklaerLauscher = new Set<() => void>();
export const erklaeren = {
  jetzt: () => erklaertGerade,
  setze(teil: string | null) {
    erklaertGerade = teil;
    for (const l of erklaerLauscher) l();
  },
  abonniere(l: () => void) {
    erklaerLauscher.add(l);
    return () => void erklaerLauscher.delete(l);
  },
};

/** The part on board `brett` he is offered to explain, unless he is explaining it already. */
export function useErklaerAngebot(brett: string | null): string | null {
  const verlauf = useVerlauf(brett);
  const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
  const gerade = useSyncExternalStore(erklaeren.abonniere, erklaeren.jetzt);
  const teil = brett ? zuErklaeren(verlauf, s) : null;
  return teil && teil !== gerade ? teil : null;
}

/**
 * The view is beside the sheet (0.8.21, A2b, test point 11): the tutor laid a block after the
 * sheet's last line, the camera followed him there. Then „Zurück zum Blatt“ brings it back.
 */
export const nebenDemBlatt = (verlauf: BrettEreignis[]): boolean => {
  const zuletzt = (art: string) => verlauf.map((e) => e.art).lastIndexOf(art);
  const blatt = Math.max(zuletzt("wb_blatt_geaendert"), zuletzt("wb_blatt_aufgedeckt"));
  return blatt >= 0 && zuletzt("wb_block") > blatt;
};
