import type { ComponentType } from "react";
import type { Kiste } from "../brett/geometrie";
import type { AnsichtId } from "../layout/ansichten";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { PlanStand } from "../../../typen/PlanStand";

type Leiste = { ansicht: AnsichtId };

/** The slots of the app shell and what each one hands to its parts (0.7, G3; 0.8, A1; docs/KARTE.md). */
export interface Plaetze {
  /** Tutor window, left of the field, after dictation. */
  links: Leiste;
  /** Tutor window, inside the field, right before "Weiter"/"Senden". */
  feld: Leiste;
  /** Tutor window, right of the field, before pause and enlarge. */
  rechts: Leiste;
  /** Tutor window, above the field: at the end of the line with the sign. */
  ueber: Leiste;
  /** Tutor window, its content above the line: questions and the like. */
  inhalt: Leiste;
  /** Tutor column top: compact collapsible overlays like the Vorwissen slip, directly above the chat. */
  oben: Leiste;
  /** Tutor window, action buttons row below Hans' sentence and above the input row (0.8, A1: A2, I2). */
  knoepfe: Leiste;
  /** Tutor window, in what the gear opens. */
  zahnrad: Leiste;
  /** Tutor window, after enlarge, before the gear (feedback, as in the design). */
  hinten: Leiste;
  /** Top bar of a lesson or exercise, right end: status chip ("Anfang allein", "Hilfe 1", …; 0.8, A1). */
  marke: { brett: string | null; stand: PlanStand };
  /** Right edge of the Tutor page: drawer for the Zettel, slides in without covering the board (0.8, A1: I1). */
  rand: { brett: string | null };
  /** Head of the whiteboard top left: one more button in its row. */
  kopf: { brett: string | null };
  /** Top right corner of every tile, with the board it lies on. */
  kachel: { el: BrettLiegend; brett: string };
  /** The solution tile of an exercise (UK1): its foot, and the cover that stands in its place while his start is open. */
  loesung: { brett: string | null; verdeckt: boolean };
  /** The layer above the tiles, in world pixels, with their measured boxes. */
  ebene: { stand: BrettStand; kisten: Map<string, Kiste> };
}

type Teil = { Bauteil: ComponentType<object>; rang: number };
const voll = new Map<keyof Plaetze, Teil[]>();

/**
 * Puts a part into a slot, lower `rang` first. A piece does this once, at the top level of a file of
 * its own named `*.platz.tsx`: `main.tsx` loads every such file before the first render, so no
 * shared file needs a line for it. Gives back how to take the part out again (tests).
 */
export function fuelle<P extends keyof Plaetze>(platz: P, Bauteil: ComponentType<Plaetze[P]>, rang = 0): () => void {
  const teil: Teil = { Bauteil: Bauteil as ComponentType<object>, rang };
  voll.set(platz, [...(voll.get(platz) ?? []), teil].sort((a, b) => a.rang - b.rang));
  return () => void voll.set(platz, (voll.get(platz) ?? []).filter((t) => t !== teil));
}

export const gefuellt = (platz: keyof Plaetze): boolean => !!voll.get(platz)?.length;

/** Everything that fills the slot, in order; nothing while it is empty. */
export function Steckplatz<P extends keyof Plaetze>({ platz, ...mit }: { platz: P } & Plaetze[P]) {
  return (
    <>
      {(voll.get(platz) ?? []).map(({ Bauteil: B }, i) => (
        <B key={i} {...mit} />
      ))}
    </>
  );
}
