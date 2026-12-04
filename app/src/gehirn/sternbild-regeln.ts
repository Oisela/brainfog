import type { GehirnAufgabe } from "../../../typen/GehirnAufgabe";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { GehirnVerweis } from "../../../typen/GehirnVerweis";
import type { KantenStand } from "../../../typen/KantenStand";
import type { KnotenVorschlag } from "../../../typen/KnotenVorschlag";
import { kantenSchluessel } from "./wolke-kraefte";

// The rules of the constellation. All of it is code on data the core sent: no model, nothing
// stored but the day of the last visit, and no drawing or React here.

/** The panel stays short: what fades is a nudge, not a list to work through. */
const VERBLASST_ANZAHL = 5;
/**
 * "Used to sit", from the strength of today: two clean days are still above this after the four
 * weeks that make something fade (the core calls it `verblasst`), one clean day no longer is.
 */
const GUT_AB = 0.5;

/** The local calendar day, the way `seit` and `zuletzt` count. */
export function heuteTag(jetzt: Date = new Date()): string {
  const m = String(jetzt.getMonth() + 1).padStart(2, "0");
  const t = String(jetzt.getDate()).padStart(2, "0");
  return `${jetzt.getFullYear()}-${m}-${t}`;
}

/** Whole days between two ISO days, whatever the clocks did in between. */
export function tageSeit(tag: string, heute: string): number {
  return Math.round((Date.parse(`${heute}T00:00:00Z`) - Date.parse(`${tag}T00:00:00Z`)) / 86_400_000);
}

export function zuletztWort(zuletzt: string | null, heute: string): string {
  if (!zuletzt) return "noch nicht geübt";
  const tage = tageSeit(zuletzt, heute);
  if (tage <= 0) return "zuletzt heute";
  return tage === 1 ? "zuletzt gestern" : `zuletzt vor ${tage} Tagen`;
}

export interface Verblasst {
  knoten: GehirnKnoten;
  tage: number;
}

/** What used to sit and has not been seen for weeks. What was held best and left longest comes first. */
export function verblasst(knoten: readonly GehirnKnoten[], heute: string): Verblasst[] {
  const liste: Verblasst[] = [];
  for (const k of knoten) {
    const { frische, staerke, zuletzt } = k.stand;
    if (frische === "verblasst" && zuletzt && staerke >= GUT_AB) liste.push({ knoten: k, tage: tageSeit(zuletzt, heute) });
  }
  const wert = (v: Verblasst) => v.knoten.stand.staerke * v.tage;
  return liste.sort((a, b) => wert(b) - wert(a) || (a.knoten.id < b.knoten.id ? -1 : 1)).slice(0, VERBLASST_ANZAHL);
}

/**
 * The last visit on this device. The core knows days only, so `gezeigt` names what was already
 * there on that day: a second look on the same day shows only what came after the first.
 */
export interface Besuch {
  tag: string;
  gezeigt: readonly string[];
}

export interface Aenderungen {
  knoten: ReadonlySet<string>;
  /** Keys of `kantenSchluessel`. */
  kanten: ReadonlySet<string>;
}

export const KEINE_AENDERUNGEN: Aenderungen = { knoten: new Set(), kanten: new Set() };

/** What came since the last visit. The first visit knows nothing to compare with, so nothing lights up. */
export function aenderungenSeit(
  knoten: readonly GehirnKnoten[],
  kanten: readonly KantenStand[],
  besuch: Besuch | null,
): Aenderungen {
  if (!besuch) return KEINE_AENDERUNGEN;
  const gezeigt = new Set(besuch.gezeigt);
  const neu = (seit: string | null, schluessel: string) =>
    seit !== null && (seit > besuch.tag || (seit === besuch.tag && !gezeigt.has(schluessel)));
  return {
    knoten: new Set(knoten.filter((k) => neu(k.stand.seit, k.id)).map((k) => k.id)),
    kanten: new Set(kanten.map(kantenSchluessel).filter((s, i) => neu(kanten[i].seit, s))),
  };
}

export function besuchVon(knoten: readonly GehirnKnoten[], kanten: readonly KantenStand[], heute: string): Besuch {
  const gezeigt = [
    ...knoten.filter((k) => (k.stand.seit ?? "") >= heute).map((k) => k.id),
    ...kanten.filter((k) => (k.seit ?? "") >= heute).map(kantenSchluessel),
  ];
  return { tag: heute, gezeigt };
}

/** The sentence beside the lit-up points; `null` when nothing changed. */
export function aenderungenSatz(a: Aenderungen): string | null {
  const punkte = a.knoten.size === 1 ? "1 neuer Punkt" : `${a.knoten.size} neue Punkte`;
  const linien = a.kanten.size === 1 ? "1 neue Verbindung" : `${a.kanten.size} neue Verbindungen`;
  const teile = [a.knoten.size > 0 ? punkte : null, a.kanten.size > 0 ? linien : null].filter(Boolean);
  return teile.length > 0 ? `Seit deinem letzten Besuch: ${teile.join(", ")}` : null;
}

export interface Verbindung {
  andere: GehirnKnoten;
  kante: KantenStand;
  grund: string;
}

function namen(ids: readonly string[], alle: ReadonlyMap<string, GehirnKnoten>): string {
  const titel = ids.flatMap((id) => alle.get(id)?.titel ?? []);
  return titel.length > 2 ? `${titel.slice(0, 2).join(", ")} und ${titel.length - 2} weiteren` : titel.join(" und ");
}

/**
 * Why two nodes are connected, seen from `id`. No file gives a line a reason of its own: what the
 * brain knows is the premise set in `folgt_aus`, `verwechselbar_mit` and the days both were used.
 */
export function grundVon(k: KantenStand, id: string, alle: ReadonlyMap<string, GehirnKnoten>): string {
  let grund = "leicht zu verwechseln";
  if (k.art === "folgt") {
    const menge = alle.get(k.nach)?.folgt_aus.find((m) => m.includes(k.von)) ?? [];
    const mit = namen(menge.filter((p) => p !== k.von && p !== id), alle);
    grund = k.nach === id ? "folgt daraus" : "folgt hieraus";
    if (mit) grund += `, zusammen mit ${mit}`;
  }
  if (k.gemeinsam === 0) return grund;
  return `${grund} · ${k.gemeinsam === 1 ? "an einem Tag" : `an ${k.gemeinsam} Tagen`} zusammen geübt`;
}

/** The lines of a node, strongest first. */
export function verbindungenVon(id: string, kanten: readonly KantenStand[], alle: ReadonlyMap<string, GehirnKnoten>): Verbindung[] {
  const liste: Verbindung[] = [];
  for (const kante of kanten) {
    if (kante.von !== id && kante.nach !== id) continue;
    const andere = alle.get(kante.von === id ? kante.nach : kante.von);
    if (andere) liste.push({ andere, kante, grund: grundVon(kante, id, alle) });
  }
  return liste.sort((a, b) => b.kante.staerke - a.kante.staerke);
}

export type Sprung =
  | { art: "wiederholen" }
  | { art: "aufgabe"; aufgabe: GehirnAufgabe }
  | { art: "lektion"; verweis: Extract<GehirnVerweis, { art: "schritt" | "lektion" }> }
  | { art: "tutor" };

/**
 * Where a node can lead, the most useful first, and only what is really there. The core leaves out
 * what is held back: a card waiting for stage A is in no round, and a lesson of an exam kept back
 * is no target. A task opens through its own start, so the attempt still comes first.
 */
export function sprungZiele(k: GehirnKnoten, tutorDa: boolean): Sprung[] {
  const ziele: Sprung[] = [];
  if (k.wiederholen) ziele.push({ art: "wiederholen" });
  if (k.aufgabe) ziele.push({ art: "aufgabe", aufgabe: k.aufgabe });
  for (const v of k.verweise) {
    if ((v.art === "schritt" || v.art === "lektion") && v.lektion !== k.aufgabe?.lektion) {
      ziele.push({ art: "lektion", verweis: v });
      break;
    }
  }
  if (tutorDa) ziele.push({ art: "tutor" });
  return ziele;
}

export function sprungText(s: Sprung): string {
  switch (s.art) {
    case "wiederholen":
      return "Karten wiederholen";
    case "aufgabe":
      return "Aufgabe dazu rechnen";
    case "lektion":
      return s.verweis.art === "schritt" ? "Zum Schritt in der Lektion" : "Zur Lektion";
    case "tutor":
      return "Zum Tutor";
  }
}

/** Proposals in the inbox on the topic of a node: they are real, but not in the brain yet. */
export function vorschlaegeZu(k: GehirnKnoten, vorschlaege: readonly KnotenVorschlag[]): KnotenVorschlag[] {
  return k.thema ? vorschlaege.filter((v) => v.themen.some((t) => t.id === k.thema)) : [];
}
