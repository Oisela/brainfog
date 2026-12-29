import type { BrettEreignis } from "./api";
import { skizzeVon, type Kiste } from "./geometrie";
import type { Block } from "../../../typen/Block";
import type { BlockSchritt } from "../../../typen/BlockSchritt";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettOption } from "../../../typen/BrettOption";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Farbe } from "../../../typen/Farbe";
import type { Stelle } from "../../../typen/Stelle";
import type { WbBlock } from "../../../typen/WbBlock";
import type { Zeiger } from "../../../typen/Zeiger";

export type OffeneFrage = {
  frage: string;
  text: string;
  optionen: BrettOption[];
  kachel?: string;
  /** `kontrollfrage` (0.7, K3): stays open after a wrong answer, which points at `nachsehen`. */
  form?: string;
  nachsehen?: Stelle;
};

/**
 * How far each block played in this run of the app (N3): opened again, a block played to its end
 * stays played and does not start over, so a question then is not one in between. Only while the
 * app runs, like the view; a confirmed block (`wb_weiter`) stays done from the log anyway.
 */
export const gespielteBloecke = new Map<string, { n: number; ruht: boolean; runde?: number }>();

/**
 * The block the tutor showed last (docs/format/whiteboard.md) and whether "weiter" confirmed it,
 * from the `wb_…` events of one whiteboard in log order. Computed, never stored. A confirmed block
 * stays the shown one until the next comes, so its bar can wait for the tutor.
 */
export function letzterBlock(verlauf: BrettEreignis[]): { block: Block; bestaetigt: boolean } | null {
  for (let i = verlauf.length - 1; i >= 0; i--) {
    const e = verlauf[i];
    if (e.art !== "wb_block") continue;
    // Written only after the core checked it (parts in the fixed order of their kind), so its form holds.
    const w = e as WbBlock;
    const block: Block = {
      id: w.block,
      ...(w.thema === undefined ? {} : { thema: w.thema }),
      kacheln: w.kacheln,
      schritte: gefaerbt(w.erklaerart, w.schritte),
      ...(w.erklaerart && { art: w.erklaerart }),
      ...(w.genauigkeit && { genauigkeit: w.genauigkeit }),
      ...(w.quelle && { quelle: w.quelle }),
      ...(w.ersetzt && { ersetzt: true }),
    };
    return { block, bestaetigt: verlauf.slice(i).some((w) => w.art === "wb_weiter" && w.block === e.block) };
  }
  return null;
}

/** For each tile of the board's blocks the part it showed first (`teil`), from the log; a note takes its title from it (`rahmenTitel`). */
export function teileDerKacheln(verlauf: BrettEreignis[]): Map<string, string> {
  const teile = new Map<string, string>();
  for (const e of verlauf) if (e.art === "wb_block") for (const s of (e as WbBlock).schritte) if (s.teil && !teile.has(s.kachel)) teile.set(s.kachel, s.teil);
  return teile;
}

/**
 * The stations a red thread ticked off (test point 22: the overview showed none): for each tile
 * the rows (`zeile`) its steps with `teil: "abhaken"` point at, by their ring or by the step itself; -1 for the whole tile.
 */
// shortcut: a tick shows as soon as its block is read, not with its step; upgrade if that is seen.
export function abgehakt(verlauf: BrettEreignis[]): Map<string, Set<number>> {
  const haken = new Map<string, Set<number>>();
  for (const e of verlauf)
    if (e.art === "wb_block")
      for (const s of (e as WbBlock).schritte)
        if (s.teil === "abhaken") for (const o of s.zeiger?.length ? s.zeiger.map((z) => z.stelle) : [s]) haken.set(o.kachel, (haken.get(o.kachel) ?? new Set()).add(o.zeile ?? -1));
  return haken;
}

/**
 * Rule 6 of drawing (0.7, A3): one colour, one meaning on the whole whiteboard. As in the draft
 * (`erklaeren/`), the colour follows the kind of sign, not the part: a strike is orange
 * ("falls away"), every ring, arrow and frame the accent. Colouring (`farbe`) keeps the tutor's
 * colour, because there the colour is the meaning ("gleiche Farbe für dasselbe"); so does showing
 * (`zeigen`, E3): a constant lights up in its own colour.
 */
const farbeDesZeigers = (z: Zeiger): Farbe | undefined => (z.art === "streichen" ? "orange" : z.art === "farbe" || z.art === "zeigen" ? z.farbe : "accent");

/** The steps as they draw: in a block with a kind a strike, ring or arrow takes the colour of its kind, not the tutor's. */
export const gefaerbt = (art: unknown, schritte: BlockSchritt[]): BlockSchritt[] =>
  !art ? schritte : schritte.map((s) => (s.zeiger ? { ...s, zeiger: s.zeiger.map((z) => ({ ...z, farbe: farbeDesZeigers(z) })) } : s));

/** What the tutor writes when he goes on: a new block, Feynman and the like, the summary, a plan, its next step or a Zettel. */
const WEITER_GEGANGEN = new Set(["wb_block", "wb_frage_offen", "wb_abschluss", "wb_plan", "wb_schritt", "wb_zettel_offen", "wb_zettel_angelegt", "wb_zettel_abgehakt"]);

/**
 * The latest `wb_frage` from a board's log without a matching `wb_frage_beantwortet`
 * or `wb_frage_uebergangen` after it; computed, never stored. A check question (0.7, K3) stays
 * open after a wrong answer, until a right one or "Weiter", or until the tutor went on.
 */
export function offeneFrage(verlauf: BrettEreignis[]): OffeneFrage | null {
  let bloeckeDanach = 0;
  let letzterBlock = -1;
  for (let i = verlauf.length - 1; i >= 0; i--) {
    const e = verlauf[i];
    // Once the tutor went on, what came takes the question's place: one thing in the tutor window (test Z2, Z-E3).
    // Only a question's own single block arriving right after it (no prior block in this step, no answer before it) leaves it open (0.7, Z4-A, point 6).
    if (WEITER_GEGANGEN.has(String(e.art))) {
      if (e.art !== "wb_block") return null;
      bloeckeDanach++;
      if (letzterBlock < 0) letzterBlock = i;
      continue;
    }
    if (e.art !== "wb_frage") continue;
    const kontrolle = e.form === "kontrollfrage";
    const danach = verlauf.slice(i + 1);
    const geschlossen = danach.some((w) => w.frage === e.frage && (w.art === "wb_frage_uebergangen" || (w.art === "wb_frage_beantwortet" && (!kontrolle || w.richtig === true))));
    if (geschlossen) return null;
    if (bloeckeDanach > 0) {
      if (bloeckeDanach > 1) return null;
      const handlungDavor = verlauf.slice(i + 1, letzterBlock).some((w) => w.frage === e.frage && (w.art === "wb_frage_beantwortet" || w.art === "wb_frage_uebergangen"));
      if (handlungDavor) return null;
      let blockDavor = false;
      for (let j = i - 1; j >= 0; j--) {
        const art = String(verlauf[j].art);
        if (art === "wb_block") {
          blockDavor = true;
          break;
        }
        if (WEITER_GEGANGEN.has(art)) break;
      }
      if (blockDavor) return null;
    }
    return {
      frage: String(e.frage),
      text: String(e.text ?? ""),
      optionen: (e.optionen as BrettOption[]) ?? [],
      ...(e.kachel === undefined ? {} : { kachel: String(e.kachel) }),
      ...(e.form === undefined ? {} : { form: String(e.form) }),
      ...(e.nachsehen === undefined ? {} : { nachsehen: e.nachsehen as Stelle }),
    };
  }
  return null;
}

/** Where to look after a wrong answer to the open check question (test point 6): its `nachsehen`, else `null`. */
export function nachsehen(verlauf: BrettEreignis[]): Stelle | null {
  const f = offeneFrage(verlauf);
  // Still open after an answer means the answer was wrong.
  return f?.nachsehen && verlauf.some((e) => e.art === "wb_frage_beantwortet" && e.frage === f.frage) ? f.nachsehen : null;
}

/** The answers given wrong to question `frage`, from the log (`richtig: false` set by the core). */
export const falscheAntworten = (verlauf: BrettEreignis[], frage: string): number[] =>
  verlauf.filter((e) => e.art === "wb_frage_beantwortet" && e.frage === frage && e.richtig === false).map((e) => Number(e.gewaehlt));

/** One open question of the tutor (`wb_frage_offen`, 0.7, K3) and what is judged of it so far. */
export type GestellteFrage = {
  frage: string;
  text: string;
  /** In eigenen Worten: each point and what he said to it, `null` while it is empty. */
  punkte?: { text: string; gesagt: string | null }[];
  /** The latest judgement (`allein`, `nachfrage`, `korrigiert`) and its text in short. */
  urteil?: string;
  kurz?: string;
};

export type OffenesGespraech = { form: string; fragen: GestellteFrage[] };

/**
 * The open questions the tutor window shows, computed from the log: the latest `wb_frage_offen`,
 * for Feynman with the run of Feynman questions before it. It stands until the next `wb_block` or
 * `wb_frage`, so the last filled point or answer stays in sight until the tutor goes on.
 */
export function offenesGespraech(verlauf: BrettEreignis[]): OffenesGespraech | null {
  const fragen: GestellteFrage[] = [];
  let form: string | null = null;
  for (let i = verlauf.length - 1; i >= 0; i--) {
    const e = verlauf[i];
    if (e.art === "wb_block" || e.art === "wb_frage") break;
    if (e.art !== "wb_frage_offen") continue;
    if (form && (form !== "feynman" || e.form !== "feynman")) break;
    form = String(e.form);
    // Newest first, so the latest judgement of a point is found first.
    const urteile = verlauf.slice(i + 1).filter((u) => u.art === "wb_frage_bewertet" && u.frage === e.frage).reverse();
    const punkte = e.punkte as string[] | undefined;
    const letztes = urteile[0];
    fragen.unshift({
      frage: String(e.frage),
      text: String(e.text ?? ""),
      ...(punkte && {
        punkte: punkte.map((text, p) => {
          const u = urteile.find((u) => u.punkt === p);
          return { text, gesagt: u ? String(u.text ?? "") : null };
        }),
      }),
      ...(letztes && !punkte && { urteil: String(letztes.urteil), ...(letztes.text === undefined ? {} : { kurz: String(letztes.text) }) }),
    });
  }
  return form ? { form, fragen } : null;
}

/**
 * How long a step stands before the next comes, in ms: a pause plus the time to read its sentence
 * (about 16 characters a second), by the tempo. In 0.6.5 the voice speaking the sentence takes its place.
 */
export const lesezeit = (satz: string | undefined, tempo: number): number => Math.round((1200 + 60 * [...(satz ?? "")].length) / tempo);

/**
 * What lies there once `n` steps of the block are played (`n` from 1): a tile of the block
 * (`block.kacheln`, new or changed) shows from its first step, a `rechnung`, `tabelle` or `formel` with rows stepped by
 * `zeile` up to the line reached. Lines below the first one the block names lay there before and
 * always show. A tile a step only points at (not in `block.kacheln`) lay before and stays whole.
 */
// shortcut: a changed tile stepped without `zeile` hides until its step, `kacheln` does not tell
// new from changed; upgrade when the block says which.
export function imBlock(stand: BrettStand, block: Block, n: number): BrettStand {
  const ab = new Map<string, number>(), bis = new Map<string, number>();
  const eigen = (s: { kachel: string }) => block.kacheln.includes(s.kachel);
  for (const s of block.schritte.filter(eigen)) ab.set(s.kachel, Math.min(ab.get(s.kachel) ?? Infinity, s.zeile ?? 0));
  for (const s of block.schritte.slice(0, n).filter(eigen)) bis.set(s.kachel, Math.max(bis.get(s.kachel) ?? 0, s.zeile === undefined ? Infinity : s.zeile + 1));
  const an = skizzeVon(stand.elemente);
  const kacheln = new Set(block.kacheln);
  // Keep unstepped sketch parts tied to their root drawing and hide waiting block tiles at step 0.
  const zeilen = (id: string): number =>
    bis.get(id) ?? ab.get(id) ?? (kacheln.has(id) ? (an.has(id) ? zeilen(an.get(id)!) : n <= 0 ? 0 : Infinity) : Infinity);
  return {
    ...stand,
    elemente: stand.elemente
      .filter((e) => zeilen(e.id) > 0)
      .map((e) =>
        (e.art === "rechnung" || e.art === "tabelle" || (e.art === "formel" && e.zeilen)) && e.zeilen!.length > zeilen(e.id)
          ? ({ ...e, zeilen: e.zeilen!.slice(0, zeilen(e.id)) } as BrettLiegend)
          : e,
      ),
  };
}

type Rechteck = { left: number; top: number; width: number; height: number };

/** Side of the box a `punkt` is shown with, in world pixels. */
const PUNKT = 24;

/**
 * The box of a place (`Stelle`) in world pixels. `kiste` is its tile's box, `aussen` and `innen`
 * are the tile and the place inside it as measured on screen, at whatever zoom; `punkt` is a point
 * as shares of the tile. Without a measured place it is the whole tile.
 */
export function stelleKiste(kiste: Kiste, aussen: Rechteck, innen: Rechteck | null, punkt?: number[]): Kiste {
  if (punkt?.length === 2) return { x: kiste.x + punkt[0] * kiste.b - PUNKT / 2, y: kiste.y + punkt[1] * kiste.h - PUNKT / 2, b: PUNKT, h: PUNKT };
  const k = aussen.width / kiste.b;
  if (!innen || !(k > 0)) return kiste;
  return { x: kiste.x + (innen.left - aussen.left) / k, y: kiste.y + (innen.top - aussen.top) / k, b: innen.width / k, h: innen.height / k };
}

/**
 * Whether the signs of step `j` (from 1) stand on through the next step: only at the same tile
 * ("circle, arrow, insert, then gone", test point 6), and not when the next step circles there
 * too. Then the old circle goes first, so two never cover each other (UZ1).
 */
export function zeichenBleiben(schritte: readonly BlockSchritt[], j: number): boolean {
  const naechster = schritte[j];
  return !!naechster && naechster.kachel === schritte[j - 1]?.kachel && !naechster.zeiger?.some((z) => z.art === "kreis");
}

/**
 * Where the tutor's mouse points in step `n` (from 1), as in a lesson (UZ1): the first sign's
 * place, without one the line or tile the step talks about.
 */
export function mausStelle(schritte: readonly BlockSchritt[], n: number): Stelle | null {
  const s = schritte[n - 1];
  if (!s) return null;
  return s.zeiger?.[0]?.stelle ?? { kachel: s.kachel, ...(s.zeile !== undefined && { zeile: s.zeile }) };
}
