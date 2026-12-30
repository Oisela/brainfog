import type { FachZeile } from "../api";
import type { Entscheidung, LernmittelZeile } from "../cortex/fachApi";
import type { PlanWizardDatei } from "./api";

// Pure helpers of the plan wizard; the wizard itself only shows and calls existing commands.

export type Modus = "neu" | "update";

export const LERNMODI = ["Übungen", "Altklausuren", "Skript-Theorie", "Mix"] as const;
export type Lernmodus = (typeof LERNMODI)[number];

/** Mode and examiner focus live as Cortex learning rules with these prefixes (no new format). */
export const MODUS_PRAEFIX = "Lernmodus: ";
export const SCHWERPUNKT_PRAEFIX = "Prüfer-Schwerpunkt: ";
export const QUELLE = "Plan-Assistent";

const klein = (s: string) => s.trim().toLowerCase();
const ohneNummer = (s: string) => klein(s).replace(/^[0-9]+[-_ ]*/, "");

/** The Cortex folder a subject's rules belong to: matched like the Cortex view does (title, short name, id; ignoring leading sort digits like `09-`). */
export function cortexVon(fach: FachZeile, bekannte: readonly string[]): string {
  const namen = new Set([fach.titel, fach.kurz ?? "", fach.id].map(klein).filter(Boolean));
  return bekannte.find((b) => namen.has(klein(b)) || (ohneNummer(b) !== "" && namen.has(ohneNummer(b)))) ?? fach.kurz ?? fach.titel;
}

/** The newest rule naming the learning mode, `null` without one; `seit` is only a date, so the ULID decides within a day. */
export function lernmodusVon<R extends { id: string; text: string; seit: string }>(regeln: readonly R[]): R | null {
  return regeln.filter((r) => r.text.startsWith(MODUS_PRAEFIX)).sort((a, b) => b.seit.localeCompare(a.seit) || b.id.localeCompare(a.id))[0] ?? null;
}

/** The IDs stored at the last check; `null` without a (readable) one. */
export function bekannteIds(gespeichert: string | null): string[] | null {
  try {
    const ids: unknown = JSON.parse(gespeichert ?? "null");
    return Array.isArray(ids) && ids.every((i) => typeof i === "string") ? ids : null;
  } catch {
    return null;
  }
}

/** Entries not known at the last check (by ID, so additions on the same day count); without a check nothing counts as new. */
export function neuSeit<E extends { id: string }>(eintraege: readonly E[], bekannt: readonly string[] | null): E[] {
  if (!bekannt) return [];
  const alt = new Set(bekannt);
  return eintraege.filter((e) => !alt.has(e.id));
}

/** Why a subject's block comes now, from what the core already knows. */
export function wiesoText(fach: FachZeile, modus: string | null): string {
  const teile: string[] = [];
  if (fach.tage_bis != null && fach.tage_bis >= 0) teile.push(fach.tage_bis === 0 ? "Prüfung heute" : fach.tage_bis === 1 ? "Prüfung morgen" : `Prüfung in ${fach.tage_bis} Tagen`);
  if (fach.prio) teile.push(`Priorität ${fach.prio}`);
  if (modus) teile.push(`Lernmodus ${modus}`);
  return teile.join(" · ");
}

/** Maps legacy 5-step backend indices (`PlanAenderungen.schritte`) into the 4-step wizard. */
export function zuWizardSchritt(alt: number): number {
  switch (alt) {
    case 0:
      return 0;
    case 2:
      return 1;
    case 1:
    case 3:
      return 2;
    case 4:
      return 3;
    default:
      return Math.max(0, Math.min(3, alt));
  }
}

/** One document row shown in Step 2 ("Stoff Fach für Fach"), merging file-vault files and `lernmittel`. */
export interface CortexDokument {
  datei: string;
  titel: string;
  /** Backing file-vault ID when present; `null` for core-only sheets/past exams. */
  vaultId: string | null;
  cortex: string | null;
  dateiArt: string | null;
  lernmittelArt: LernmittelZeile["art"] | null;
  entscheidung: Entscheidung | null;
  da: boolean;
  quelle: "datei" | "lernmittel" | "beides";
}

function dateiBasisname(pfad: string): string {
  const i = pfad.lastIndexOf("/");
  return i >= 0 ? pfad.slice(i + 1) : pfad;
}

/** Matches all file-vault documents of a subject's Cortex and merges them with `lernmittel` (no duplicates). */
export function dokumenteFuerFach(
  fach: FachZeile,
  bekannte: readonly string[],
  dateien: readonly PlanWizardDatei[],
  lernmittel: readonly LernmittelZeile[],
): CortexDokument[] {
  const ziel = new Set([cortexVon(fach, bekannte), fach.kurz ?? "", fach.titel, fach.id].map(klein).filter(Boolean));
  const zielOhneNummer = new Set([...ziel].map(ohneNummer).filter(Boolean));
  const trifft = (wert: string) => {
    const k = klein(wert);
    if (!k) return false;
    const o = ohneNummer(k);
    return ziel.has(k) || (o !== "" && zielOhneNummer.has(o));
  };
  const lernMap = new Map(lernmittel.map((l) => [l.datei, l]));
  const aus: CortexDokument[] = [];
  const gesehen = new Set<string>();

  for (const d of dateien) {
    const ordner = d.pfad.includes("/") ? d.pfad.slice(0, d.pfad.indexOf("/")) : "";
    const zuordnung = d.cortex?.trim() ? d.cortex : ordner;
    if (!trifft(zuordnung)) continue;
    const lm = lernMap.get(d.kennung);
    gesehen.add(d.kennung);
    aus.push({
      datei: d.kennung,
      titel: lm?.titel ?? dateiBasisname(d.pfad),
      vaultId: d.vaultId,
      cortex: d.cortex,
      dateiArt: d.art,
      lernmittelArt: lm?.art ?? null,
      entscheidung: lm?.entscheidung ?? null,
      da: d.da,
      quelle: lm ? "beides" : "datei",
    });
  }

  for (const lm of lernmittel) {
    if (gesehen.has(lm.datei)) continue;
    aus.push({
      datei: lm.datei,
      titel: lm.titel,
      vaultId: null,
      cortex: null,
      dateiArt: null,
      lernmittelArt: lm.art,
      entscheidung: lm.entscheidung,
      da: true,
      quelle: "lernmittel",
    });
  }

  return aus;
}

/** What the tutor cannot read itself from the plan view: per subject its Cortex rules and its sources, keyed by subject ID. */
export interface FachKontext {
  regeln: readonly { text: string }[];
  quellen: readonly LernmittelZeile[];
}

/** The request the tutor gets; it answers with a proposal via `plan_vorschlagen`, nothing is written before "Plan übernehmen".
 *  The settings of steps 1-3 and planning chat notes go along as text: in the plan view the tutor sees no Cortex rules or sources. */
export function planAuftrag(
  modus: Modus,
  faecher: readonly FachZeile[],
  budget: Record<string, string>,
  kontext: Record<string, FachKontext> = {},
  profil?: string | null,
  chatKontext: readonly string[] = [],
): string {
  const name = (f: FachZeile) => f.kurz ?? f.titel;
  const zeilen = [
    modus === "neu"
      ? "Plan-Assistent: Schlag mir mit plan_vorschlagen einen ganz neuen Plan vor."
      : "Plan-Assistent: Aktualisiere meinen bestehenden Plan mit plan_vorschlagen.",
    "Halte dich an mein Lernprofil, die Cortex-Lernregeln (auch Lernmodus und Prüfer-Schwerpunkte), die Quellen-Prioritäten (Prio 1 zuerst, Ignoriertes weglassen) und die Prüfungsangaben.",
  ];
  if (profil?.trim()) zeilen.push(`Lernprofil: ${profil.trim()}`);
  const hinweise = chatKontext.map((s) => s.trim()).filter(Boolean);
  if (hinweise.length > 0) {
    zeilen.push("Planungs-Chat-Kontext:");
    for (const h of hinweise) zeilen.push(`- ${h}`);
  }
  for (const f of faecher.filter((f) => !f.pausiert)) {
    const k = kontext[f.id];
    const titel = (e: LernmittelZeile["entscheidung"]) => (k?.quellen ?? []).filter((q) => q.entscheidung === e).map((q) => q.titel);
    const teile = [
      f.datum && `Prüfung am ${f.datum}`,
      f.prio && `Priorität ${f.prio}`,
      k?.regeln.length && `Regeln: ${k.regeln.map((r) => r.text).join("; ")}`,
      titel("durcharbeiten").length && `Prio 1: ${titel("durcharbeiten").join(", ")}`,
      titel("nicht").length && `Ignorieren: ${titel("nicht").join(", ")}`,
    ].filter(Boolean);
    if (teile.length) zeilen.push(`${name(f)}: ${teile.join(" · ")}.`);
  }
  const budgets = faecher.filter((f) => !f.pausiert && budget[f.id]?.trim()).map((f) => `${name(f)}: ${budget[f.id].trim()} Lerntage`);
  if (budgets.length) zeilen.push(`Wochen-Budget: ${budgets.join(", ")}.`);
  const pausiert = faecher.filter((f) => f.pausiert).map(name);
  if (pausiert.length) zeilen.push(`Pausiert: ${pausiert.join(", ")} (nicht einplanen).`);
  zeilen.push("Verteile je Woche so: nahe Prüfungen zuerst, dann Fälliges und Lücken; Grundlagen vor Aufbauthemen; nach neuem Stoff etwas Kurzes zum Wiederholen; Fächer abwechseln statt eines Fachs am Stück.");
  zeilen.push("Schreib in bedacht je Block einen kurzen Satz, wieso genau dieses Thema oder Blatt jetzt dran ist.");
  return zeilen.join("\n");
}
