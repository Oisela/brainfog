import type { BrettLiegend } from "../../../typen/BrettLiegend";

/**
 * Dual coding on the board (0.8.55, D2): a physics explanation in four fields („Feld A“ … „Feld D“,
 * boxes the tutor titles so), drawn a little at a time, the newest piece highlighted. The rules of
 * a move (at most 2 new elements, labels of at most 15 words) are the core's
 * (`lern_core::bretter::felder`).
 */
export type Feld = "A" | "B" | "C" | "D";

/** Tutor elements highlighted at once: the newest of a step, as many as one move may lay. */
const MAX_AKTIV = 2;

/** The field a box title names („Feld B: Skizze“), so a reference in the chat finds its box. */
export function feldVon(titel: string | undefined): Feld | undefined {
  return /^feld ([a-d])\b/i.exec(titel?.trim() ?? "")?.[1].toUpperCase() as Feld | undefined;
}

/**
 * Which tutor elements to highlight and which are older: the one he looks at (`blick`, also a
 * tile of a block, which has no step), else the newest step, of it at most the last `MAX_AKTIV`
 * (segmenting). Older means an earlier step; his own writing and boards without steps stay as
 * they are.
 */
export function signal(elemente: BrettLiegend[], blick?: { id: string; mit?: string[] }): { aktiv: string[]; alt: string[] } {
  const seine = elemente.filter((e) => e.wer === "tutor");
  const mitSchritt = seine.filter((e) => e.schritt !== undefined);
  const neuester = Math.max(...mitSchritt.map((e) => e.schritt!));
  const aktiv = new Set(
    blick && seine.some((e) => e.id === blick.id)
      ? [blick.id, ...(blick.mit ?? [])]
      : mitSchritt.filter((e) => e.schritt === neuester).slice(-MAX_AKTIV).map((e) => e.id),
  );
  return { aktiv: seine.filter((e) => aktiv.has(e.id)).map((e) => e.id), alt: mitSchritt.filter((e) => !aktiv.has(e.id)).map((e) => e.id) };
}
