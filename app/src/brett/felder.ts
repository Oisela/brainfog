import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { EINHEIT, type Kiste } from "./geometrie";

/**
 * Dual coding on the board (0.8.55, D2): a physics explanation in four fixed fields, drawn a
 * little at a time, the newest piece highlighted. The board holds keywords and sketches; the
 * story, the analogy and the question stay in the chat or the voice.
 */
export type Feld = "A" | "B" | "C" | "D";

export const FELDER: readonly { feld: Feld; titel: string }[] = [
  { feld: "A", titel: "Gegeben & Annahmen" },
  { feld: "B", titel: "Skizze & Wirkmodell" },
  { feld: "C", titel: "Schritte & Gleichungen" },
  { feld: "D", titel: "Grenzfall & Fazit" },
];

/** New elements of one move: more would be a poster to read, not a drawing to follow. */
export const MAX_NEU_JE_ZUG = 2;
/** Words of one label; above that it is a paragraph, which belongs in the chat. */
export const MAX_WOERTER = 15;

const LUECKE = 2 * EINHEIT;
const RAND = 2 * EINHEIT;
const ZEILE = 6 * EINHEIT;

/** The four fields in a 2 × 2 grid filling `r`, A top left to D bottom right, as box elements are titled. */
export function vierFelder(r: Kiste): { feld: Feld; titel: string; kiste: Kiste }[] {
  const b = (r.b - LUECKE) / 2, h = (r.h - LUECKE) / 2;
  return FELDER.map(({ feld, titel }, i) => ({
    feld,
    titel: `Feld ${feld}: ${titel}`,
    kiste: { x: r.x + (i % 2) * (b + LUECKE), y: r.y + Math.floor(i / 2) * (h + LUECKE), b, h },
  }));
}

/** Where the `n`-th element of `feld` goes: one row each below the field's title. */
export function feldPlatz(feld: Feld, n: number, r: Kiste): { x: number; y: number } {
  const k = vierFelder(r).find((f) => f.feld === feld)!.kiste;
  return { x: k.x + RAND, y: k.y + RAND + n * ZEILE };
}

/** The field a box title names („Feld B: Skizze“), so a reference in the chat finds its box. */
export function feldVon(titel: string | undefined): Feld | undefined {
  return /^feld ([a-d])\b/i.exec(titel?.trim() ?? "")?.[1].toUpperCase() as Feld | undefined;
}

/** The label of an element that is read as words; formulas and drawings have none. */
const label = (el: BrettLiegend): string | undefined =>
  el.art === "text" || el.art === "pfeil" ? el.text : el.art === "kasten" ? el.titel : undefined;

/** What breaks the rules of a move (empty: fine), each as a hint the tutor can act on. */
export function pruefeZug(neu: BrettLiegend[]): string[] {
  const hinweise: string[] = [];
  if (neu.length > MAX_NEU_JE_ZUG) {
    hinweise.push(`Höchstens ${MAX_NEU_JE_ZUG} neue Elemente je Zug, hier sind es ${neu.length}. Den Rest im nächsten Zug zeichnen.`);
  }
  for (const el of neu) {
    const woerter = label(el)?.trim().split(/\s+/).filter(Boolean).length ?? 0;
    if (woerter > MAX_WOERTER) {
      hinweise.push(`„${el.id}“ hat ${woerter} Wörter. Aufs Brett ein Kurzlabel (1–4 Wörter); Erklärung, Analogie und Frage gehören in den Chat.`);
    }
  }
  return hinweise;
}

/**
 * Which tutor elements to highlight and which to dim: the one he looks at (`blick`), else the
 * newest step, of it at most the last `MAX_NEU_JE_ZUG` (segmenting). His own writing and boards
 * without steps stay as they are.
 */
export function signal(elemente: BrettLiegend[], blick?: { id: string; mit?: string[] }): { aktiv: string[]; alt: string[] } {
  const seine = elemente.filter((e) => e.wer === "tutor" && e.schritt !== undefined);
  const neuester = Math.max(...seine.map((e) => e.schritt!));
  const aktiv = new Set(
    blick && seine.some((e) => e.id === blick.id)
      ? [blick.id, ...(blick.mit ?? [])]
      : seine.filter((e) => e.schritt === neuester).slice(-MAX_NEU_JE_ZUG).map((e) => e.id),
  );
  return { aktiv: seine.filter((e) => aktiv.has(e.id)).map((e) => e.id), alt: seine.filter((e) => !aktiv.has(e.id)).map((e) => e.id) };
}
