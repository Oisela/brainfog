import type { BildVerdeckung } from "../../../typen/BildVerdeckung";
import type { VerdeckFeld } from "../../../typen/VerdeckFeld";
import { istAnhangPfad } from "../bild/bild";

export type MaskenZustand = "verdeckt" | "ziel" | "aufgedeckt";

export interface Maske {
  id: string;
  zustand: MaskenZustand;
}

const MIN_MASKE = 0.02;

function begrenze(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function runde(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Mirrors `lern_core::karten::bild_verdeckung::abfrage_masken`; when revealed, all masks lift. */
export function abfrageMasken(
  v: BildVerdeckung,
  aktivId: string,
  nurAktivesVerdecken: boolean,
  aufgedeckt: boolean,
): Maske[] {
  return v.felder.map((f) => ({
    id: f.id,
    zustand: aufgedeckt
      ? "aufgedeckt"
      : f.id === aktivId
        ? "ziel"
        : nurAktivesVerdecken
          ? "aufgedeckt"
          : "verdeckt",
  }));
}

/** Clamps a pointer drag into normalized 0..1 coordinates; ignores tiny accidental clicks. */
export function normiereRechteck(
  startX: number,
  startY: number,
  endeX: number,
  endeY: number,
): { x: number; y: number; breite: number; hoehe: number } | null {
  const x1 = begrenze(startX);
  const y1 = begrenze(startY);
  const x2 = begrenze(endeX);
  const y2 = begrenze(endeY);
  const x = runde(Math.min(x1, x2));
  const y = runde(Math.min(y1, y2));
  const breite = runde(Math.abs(x2 - x1));
  const hoehe = runde(Math.abs(y2 - y1));
  if (breite < MIN_MASKE || hoehe < MIN_MASKE) return null;
  return { x, y, breite, hoehe };
}

/** Next unused short field id (`f1`, `f2`, …). */
export function naechsteFeldId(felder: readonly VerdeckFeld[]): string {
  const vergeben = new Set(felder.map((f) => f.id));
  let i = 1;
  while (vergeben.has(`f${i}`)) i += 1;
  return `f${i}`;
}

/** Client-side pre-check matching `pruefe_bild_verdeckung` in the core. */
export function pruefeVerdeckungEntwurf(v: BildVerdeckung): string | null {
  if (!istAnhangPfad(v.bild_pfad.trim())) {
    return "Der Bildpfad muss unter anhang/ liegen und eine Bildendung (png, jpg, webp, svg) haben.";
  }
  if (v.felder.length === 0) {
    return "Mindestens eine Maske auf dem Bild aufziehen.";
  }
  for (let i = 0; i < v.felder.length; i += 1) {
    const f = v.felder[i];
    if (!f.loesung.trim()) {
      return `Feld ${i + 1} braucht eine Lösung.`;
    }
  }
  return null;
}
