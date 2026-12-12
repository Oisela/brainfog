import type { Frist } from "../../../typen/Frist";
import type { LeseAbschnitt } from "../../../typen/LeseAbschnitt";
import type { AppSprache } from "../einstellungen/appSprache";
import type { BlockAufgabe, Kaestchen, ThemenBlock } from "./fachApi";

// Words and small sums for "Fach: Themen" and the Cortex overview (0.8.20, S4). The state of a
// topic and of a task comes from the core (F1); nothing here decides it.

export const KAESTCHEN_WORT: Record<Kaestchen, string> = {
  sitzt: "sitzt (allein)",
  mit_hilfe: "mit Hilfe",
  diese_woche: "diese Woche dran",
  offen: "offen",
};

const KAESTCHEN_WORT_EN: Record<Kaestchen, string> = {
  sitzt: "solid (solo)",
  mit_hilfe: "with help",
  diese_woche: "planned this week",
  offen: "open",
};

export function kaestchenWort(k: Kaestchen, sprache: AppSprache = "de"): string {
  return sprache === "en" ? KAESTCHEN_WORT_EN[k] : KAESTCHEN_WORT[k];
}

/** "3 von 21 Themen sitzen". */
export function sitzenText(bloecke: readonly Pick<ThemenBlock, "kaestchen">[], sprache: AppSprache = "de"): string {
  const n = bloecke.filter((b) => b.kaestchen === "sitzt").length;
  if (sprache === "en") return `${n} of ${bloecke.length} ${bloecke.length === 1 ? "topic solid" : "topics solid"}`;
  return `${n} von ${bloecke.length} ${bloecke.length === 1 ? "Thema sitzt" : "Themen sitzen"}`;
}

/** "1 von 2 allein" over the tasks to master; `null` when the topic has none. */
export function alleinText(aufgaben: readonly Pick<BlockAufgabe, "zweck" | "stand">[], sprache: AppSprache = "de"): string | null {
  const koennen = aufgaben.filter((a) => a.zweck === "koennen");
  if (koennen.length === 0) return null;
  const done = koennen.filter((a) => a.stand === "allein").length;
  return sprache === "en" ? `${done} of ${koennen.length} solo` : `${done} von ${koennen.length} allein`;
}

/** "Skript S. 12–18", or the title of a section without pages. */
export function skriptText(a: Pick<LeseAbschnitt, "quelle" | "seiten" | "titel">, sprache: AppSprache = "de"): string {
  if (!a.seiten) return a.titel;
  return sprache === "en" ? `${a.quelle ?? "Notes"} p. ${a.seiten}` : `${a.quelle ?? "Skript"} S. ${a.seiten}`;
}

/** The sheets behind a topic's tasks, once each: id and title ("Blatt 2, 2.1" gives "Blatt 2"). */
export function blaetterVon(aufgaben: readonly BlockAufgabe[]): { id: string; titel: string }[] {
  const seen = new Map<string, string>();
  for (const a of aufgaben) {
    if (a.herkunft !== "blatt" || !a.pruefung || seen.has(a.pruefung)) continue;
    const komma = a.titel.lastIndexOf(", ");
    seen.set(a.pruefung, komma > 0 ? a.titel.slice(0, komma) : a.titel);
  }
  return [...seen].map(([id, titel]) => ({ id, titel }));
}

/** The next deadline of a subject; exam dates stand in their own column. */
export function naechsteFrist(fristen: readonly Frist[], fach: string): Frist | null {
  return fristen.filter((f) => f.fach === fach && f.art !== "termin").sort((a, b) => a.tage - b.tage)[0] ?? null;
}
