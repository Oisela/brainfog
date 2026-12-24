import { enthaelt, normalisiere } from "../lernen/liste";
import type { KartenZeile } from "../wiederholen/api";

/** Value of the topic choice for all topics. */
export const ALLE_THEMEN = "";

const ARTEN: Record<string, string> = {
  mc: "MC",
  formel: "Formel",
  begriff: "Begriff",
  groessenordnung: "Größenordnung",
  verwechslung: "Verwechslung",
  fallen: "Fallen",
  variante: "Variante",
  ansatz: "Ansatz",
};

export function artText(art: string): string {
  return ARTEN[art] ?? art;
}

/** The topics of the list in its order, each once. */
export function themenVon(zeilen: readonly KartenZeile[]): { id: string; titel: string }[] {
  const gesehen = new Map<string, string>();
  for (const z of zeilen) {
    if (z.thema && !gesehen.has(z.thema)) gesehen.set(z.thema, z.thema_titel ?? "Ohne Titel");
  }
  return [...gesehen].map(([id, titel]) => ({ id, titel }));
}

/** Every word has to appear in the card or its topic, in any order, case and umlauts aside. */
export function filtere(zeilen: readonly KartenZeile[], suche: string, thema: string): KartenZeile[] {
  const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
  return zeilen.filter((z) => {
    if (thema !== ALLE_THEMEN && z.thema !== thema) return false;
    const text = normalisiere(`${z.frage} ${z.suchtext} ${z.thema_titel ?? ""}`);
    return woerter.every((w) => enthaelt(text, w));
  });
}

const TAG_MS = 24 * 60 * 60 * 1000;

function tage(von: string, bis: string): number {
  return Math.round((Date.parse(bis) - Date.parse(von)) / TAG_MS);
}

/** "heute fällig · wackelig", "in 3 Tagen", "neu"; `null` for what is never asked (0.8.20, S5). */
export function standText(z: KartenZeile, heute: string): string | null {
  if (z.art === "fallen" || z.gesperrt) return null;
  const wann = z.faellig_am === null ? "neu" : z.faellig_am <= heute ? "heute fällig" : tage(heute, z.faellig_am) === 1 ? "morgen" : `in ${tage(heute, z.faellig_am)} Tagen`;
  return z.wackelig ? `${wann} · wackelig` : wann;
}

/** Due today or earlier; locked cards never come, so they are never due. Traps have no day (core). */
function istFaellig(z: KartenZeile, heute: string): boolean {
  return !z.gesperrt && z.faellig_am !== null && z.faellig_am <= heute;
}

/** Cards due today or earlier. */
export function faelligHeute(zeilen: readonly KartenZeile[], heute: string): number {
  return zeilen.filter((z) => istFaellig(z, heute)).length;
}

export type KartenStatus = "alle" | "faellig" | "gesperrt";

/** Without `heute` nothing counts as due. */
export function nachStatus(zeilen: readonly KartenZeile[], status: KartenStatus, heute: string | null): KartenZeile[] {
  return zeilen.filter((z) => {
    if (status === "faellig") return heute !== null && istFaellig(z, heute);
    return status === "alle" || z.gesperrt;
  });
}
