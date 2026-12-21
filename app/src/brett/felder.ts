import type { BrettLiegend } from "../../../typen/BrettLiegend";

/**
 * Dual coding on the board (0.8.55, D2; 0.8.56, D2b): a physics explanation in four fields
 * („Feld A“ … „Feld D“, boxes the tutor titles so), drawn a little at a time, the newest piece
 * highlighted. Translation rules, breaking points, and field membership live in the core
 * (`lern_core::bretter::felder`) so app and MCP always agree.
 */
export type Feld = "A" | "B" | "C" | "D";

/** Tutor elements highlighted at once: the newest of a step, as many as one move may lay. */
const MAX_AKTIV = 2;

/** The field a box title names („Feld B: Skizze“), so a reference in the chat finds its box. */
export function feldVon(titel: string | undefined): Feld | undefined {
  return /^feld ([a-d])\b/i.exec(titel?.trim() ?? "")?.[1].toUpperCase() as Feld | undefined;
}

/**
 * Which tutor elements to highlight: the one he looks at (`blick`, also a tile of a block, which
 * has no step), else the newest step (or the last `MAX_AKTIV` tutor content elements when none has
 * a step), at most the last `MAX_AKTIV` (segmenting). Field boxes are frame, not drawing; older
 * ones stay as they are: dimmed text would fall below 4.5 : 1 (DESIGN.md D17).
 */
export function signal(elemente: BrettLiegend[], blick?: { id: string; mit?: string[] }): string[] {
  const seine = elemente.filter((e) => e.wer === "tutor");
  if (blick && seine.some((e) => e.id === blick.id)) {
    const aktiv = new Set([blick.id, ...(blick.mit ?? [])]);
    return seine.filter((e) => aktiv.has(e.id)).map((e) => e.id);
  }
  const inhalt = seine.filter((e) => !(e.art === "kasten" && feldVon(e.titel)));
  const mitSchritt = inhalt.filter((e) => e.schritt !== undefined);
  const quelle =
    mitSchritt.length > 0
      ? mitSchritt.filter((e) => e.schritt === Math.max(...mitSchritt.map((e) => e.schritt!)))
      : inhalt;
  return quelle.slice(-MAX_AKTIV).map((e) => e.id);
}
