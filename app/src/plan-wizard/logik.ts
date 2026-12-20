import type { FachZeile } from "../api";

// Pure helpers of the plan wizard; the wizard itself only shows and calls existing commands.

export type Modus = "neu" | "update";

export const LERNMODI = ["Übungen", "Altklausuren", "Skript-Theorie", "Mix"] as const;
export type Lernmodus = (typeof LERNMODI)[number];

/** Mode and examiner focus live as Cortex learning rules with these prefixes (no new format). */
export const MODUS_PRAEFIX = "Lernmodus: ";
export const SCHWERPUNKT_PRAEFIX = "Prüfer-Schwerpunkt: ";
export const QUELLE = "Plan-Assistent";

const klein = (s: string) => s.trim().toLowerCase();

/** The Cortex folder a subject's rules belong to: matched like the Cortex view does (title, short name, id). */
export function cortexVon(fach: FachZeile, bekannte: readonly string[]): string {
  const namen = [fach.titel, fach.kurz ?? "", fach.id].map(klein).filter(Boolean);
  return bekannte.find((b) => namen.includes(klein(b))) ?? fach.kurz ?? fach.titel;
}

/** The newest rule naming the learning mode, `null` without one. */
export function lernmodusVon<R extends { text: string; seit: string }>(regeln: readonly R[]): R | null {
  return regeln.filter((r) => r.text.startsWith(MODUS_PRAEFIX)).sort((a, b) => b.seit.localeCompare(a.seit))[0] ?? null;
}

/** Entries added after the last check; without one nothing counts as new. */
export function neuSeit<E extends { seit: string }>(eintraege: readonly E[], zuletzt: string | null): E[] {
  if (!zuletzt) return [];
  const ab = Date.parse(zuletzt);
  return eintraege.filter((e) => Date.parse(e.seit) > ab);
}

/** Why a subject's block comes now, from what the core already knows. */
export function wiesoText(fach: FachZeile, modus: string | null): string {
  const teile: string[] = [];
  if (fach.tage_bis != null && fach.tage_bis >= 0) teile.push(fach.tage_bis === 1 ? "Prüfung morgen" : `Prüfung in ${fach.tage_bis} Tagen`);
  if (fach.prio) teile.push(`Priorität ${fach.prio}`);
  if (modus) teile.push(`Lernmodus ${modus}`);
  return teile.join(" · ");
}

/** The request the tutor gets; it answers with a proposal via `plan_vorschlagen`, nothing is written before "Plan übernehmen". */
export function planAuftrag(modus: Modus, faecher: readonly FachZeile[], budget: Record<string, string>): string {
  const name = (f: FachZeile) => f.kurz ?? f.titel;
  const zeilen = [
    modus === "neu"
      ? "Plan-Assistent: Schlag mir mit plan_vorschlagen einen ganz neuen Plan vor."
      : "Plan-Assistent: Aktualisiere meinen bestehenden Plan mit plan_vorschlagen.",
    "Halte dich an mein Lernprofil, die Cortex-Lernregeln (auch Lernmodus und Prüfer-Schwerpunkte), die Quellen-Prioritäten (Prio 1 zuerst, Ignoriertes weglassen) und die Prüfungsangaben.",
  ];
  const budgets = faecher.filter((f) => !f.pausiert && budget[f.id]?.trim()).map((f) => `${name(f)}: ${budget[f.id].trim()} Lerntage`);
  if (budgets.length) zeilen.push(`Wochen-Budget: ${budgets.join(", ")}.`);
  const pausiert = faecher.filter((f) => f.pausiert).map(name);
  if (pausiert.length) zeilen.push(`Pausiert: ${pausiert.join(", ")} (nicht einplanen).`);
  zeilen.push("Schreib in bedacht je Block einen kurzen Satz, wieso genau dieses Thema oder Blatt jetzt dran ist.");
  return zeilen.join("\n");
}
