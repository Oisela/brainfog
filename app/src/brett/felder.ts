import type { BrettLiegend } from "../../../typen/BrettLiegend";

/**
 * Dual coding on the board (0.8.55, D2; 0.8.56, D2b): a physics explanation in four fields
 * („Feld A“ … „Feld D“, boxes the tutor titles so), drawn a little at a time, the newest piece
 * highlighted, plus everyday-to-physics translations (Feld A), breaking-point marks (Feld B),
 * and the cover switch for self-reconstruction (Feld C). The rules of a move (at most 2 new
 * elements, labels of at most 15 words) are the core's (`lern_core::bretter::felder`).
 */
export type Feld = "A" | "B" | "C" | "D";

export interface Uebersetzung {
  begriff: string;
  muster: RegExp;
  formel: string;
}

/** Everyday wording → physics condition for Feld A („Gegeben & Annahmen“). */
export const UEBERSETZUNGEN: readonly Uebersetzung[] = [
  { begriff: "reibungsfrei", muster: /(?<![\p{L}\p{N}])(?:reibungsfrei\w*|ohne\s+reibung)(?![\p{L}\p{N}])/iu, formel: "$\\mu = 0$" },
  { begriff: "$v_{\\max}$", muster: /(?<![\p{L}\p{N}])(?:v_\{\s*(?:\\max|max)\s*\}|v_max|maximalgeschwindigkeit|maximale[rn]?\s+geschwindigkeit|h[öo]chstgeschwindigkeit)(?![\p{L}\p{N}])/iu, formel: "$dv/dt = 0$" },
  { begriff: "löst nicht ab", muster: /(?<![\p{L}\p{N}])(?:l[öo]st\s+(?:sich\s+)?nicht\s+ab|ohne\s+abzuheben|bleibt\s+in\s+kontakt)(?![\p{L}\p{N}])/iu, formel: "$N \\ge 0$" },
  { begriff: "aus der Ruhe", muster: /(?<![\p{L}\p{N}])(?:aus\s+der\s+ruhe|ruht)(?![\p{L}\p{N}])/iu, formel: "$v_0 = 0$" },
  { begriff: "konstante Geschwindigkeit", muster: /(?<![\p{L}\p{N}])(?:konstante[nr]?\s+geschwindigkeit|gleichf[öo]rmig\w*)(?![\p{L}\p{N}])/iu, formel: "$a = 0$" },
  { begriff: "im Gleichgewicht", muster: /(?<![\p{L}\p{N}])(?:im\s+gleichgewicht|kr[äa]ftegleichgewicht)(?![\p{L}\p{N}])/iu, formel: "$\\sum F = 0$" },
  { begriff: "masselos", muster: /(?<![\p{L}\p{N}])masselos\w*(?![\p{L}\p{N}])/iu, formel: "$m = 0$" },
  { begriff: "stationär", muster: /(?<![\p{L}\p{N}])station[äa]r\w*(?![\p{L}\p{N}])/iu, formel: "$\\partial/\\partial t = 0$" },
];

export interface FeldAnalyse {
  feldA?: string;
  uebersetzungen: Uebersetzung[];
  bruchstellen: Set<string>;
  feldC?: string;
  feldCTutorIds: Set<string>;
}

/** Tutor elements highlighted at once: the newest of a step, as many as one move may lay. */
const MAX_AKTIV = 2;

/** The field a box title names („Feld B: Skizze“), so a reference in the chat finds its box. */
export function feldVon(titel: string | undefined): Feld | undefined {
  return /^feld ([a-d])\b/i.exec(titel?.trim() ?? "")?.[1].toUpperCase() as Feld | undefined;
}

/** Matches everyday physics wording in `text` in canonical order, each rule at most once. */
export function uebersetzungenFuerText(text: string): Uebersetzung[] {
  return UEBERSETZUNGEN.filter((u) => u.muster.test(text));
}

function textVon(el: BrettLiegend): string {
  switch (el.art) {
    case "text":
    case "pfeil":
      return el.text ?? "";
    case "kasten":
      return el.titel ?? "";
    case "formel":
      return [el.formel ?? "", ...(el.zeilen ?? []).flatMap((z) => [z.formel, z.text ?? ""])].join(" ");
    case "zeile":
      return `${el.formel} ${el.warum ?? ""}`;
    case "rechnung":
      return [el.titel ?? "", ...el.zeilen.flatMap((z) => [z.links, z.rechts, z.warum ?? ""])].join(" ");
    case "frage":
      return el.text;
    default:
      return "";
  }
}

type KastenEl = Extract<BrettLiegend, { art: "kasten" }>;

const punktInBox = (x: number, y: number, k: KastenEl) =>
  x >= k.x && x < k.x + k.b && y >= k.y && y < k.y + k.h;

function liegtInFeld(el: BrettLiegend, k: KastenEl, mitPfeilen: boolean): boolean {
  if (el.id === k.id || el.art === "strich") return false;
  if (el.art === "kasten" && feldVon(el.titel)) return false;
  if (el.art === "pfeil") {
    if (!mitPfeilen) return false;
    const mx = (el.von[0] + el.nach[0]) / 2;
    const my = (el.von[1] + el.nach[1]) / 2;
    return punktInBox(mx, my, k) || punktInBox(el.von[0], el.von[1], k) || punktInBox(el.nach[0], el.nach[1], k);
  }
  return punktInBox(el.x, el.y, k);
}

/**
 * Finds the active fields (last box titled „Feld A/B/C“, matching `lern_core::bretter::felder`)
 * and derives Feld A translation hints, Feld B analogy breaking points, and Feld C tutor items.
 */
export function feldAnalyse(elemente: readonly BrettLiegend[]): FeldAnalyse {
  const finde = (f: Feld) =>
    [...elemente].reverse().find((el): el is KastenEl => el.art === "kasten" && feldVon(el.titel) === f);
  const a = finde("A");
  const b = finde("B");
  const c = finde("C");
  const aText = a ? elemente.filter((el) => liegtInFeld(el, a, true)).map(textVon).join("\n") : "";
  const bruchstellen = new Set<string>(
    b
      ? elemente.filter((el) => liegtInFeld(el, b, true) && /bruchstelle/i.test(textVon(el))).map((el) => el.id)
      : [],
  );
  const feldCTutorIds = new Set<string>(
    c
      ? elemente.filter((el) => el.wer === "tutor" && liegtInFeld(el, c, true)).map((el) => el.id)
      : [],
  );
  return {
    feldA: a?.id,
    uebersetzungen: a ? uebersetzungenFuerText(aText) : [],
    bruchstellen,
    feldC: c?.id,
    feldCTutorIds,
  };
}

/**
 * Which tutor elements to highlight: the one he looks at (`blick`, also a tile of a block, which
 * has no step), else the newest step, of it at most the last `MAX_AKTIV` (segmenting). Older ones
 * stay as they are: dimmed text would fall below 4.5 : 1 (DESIGN.md D17).
 */
export function signal(elemente: BrettLiegend[], blick?: { id: string; mit?: string[] }): string[] {
  const seine = elemente.filter((e) => e.wer === "tutor");
  const mitSchritt = seine.filter((e) => e.schritt !== undefined);
  const neuester = Math.max(...mitSchritt.map((e) => e.schritt!));
  const aktiv = new Set(
    blick && seine.some((e) => e.id === blick.id)
      ? [blick.id, ...(blick.mit ?? [])]
      : mitSchritt.filter((e) => e.schritt === neuester).slice(-MAX_AKTIV).map((e) => e.id),
  );
  return seine.filter((e) => aktiv.has(e.id)).map((e) => e.id);
}
