import type { FachZeile } from "../api";
import type { Entscheidung, LernmittelZeile } from "../cortex/fachApi";
import { uebersetze, type AppSprache } from "../einstellungen/appSprache";
import type { PlanVorschlag } from "../tag/planApi";
import { postenVon, wocheVon } from "../tag/teile";
import type { PlanWizardDatei } from "./api";

// Pure helpers of the plan wizard; the wizard itself only shows and calls existing commands.

export type Modus = "neu" | "update";

export const LERNMODI = ["Übungen", "Altklausuren", "Skript-Theorie", "Mix"] as const;
export type Lernmodus = (typeof LERNMODI)[number];
export const LERNMODUS_EN: Record<Lernmodus, string> = { "Übungen": "Exercises", Altklausuren: "Past exams", "Skript-Theorie": "Lecture theory", Mix: "Mix" };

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

export const PRIO_EN = { hoch: "high", mittel: "medium", niedrig: "low" } as const;

/** Why a subject's block comes now, from what the core already knows. */
export function wiesoText(fach: FachZeile, modus: string | null, sprache: AppSprache = "de"): string {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const teile: string[] = [];
  if (fach.tage_bis != null && fach.tage_bis >= 0) {
    teile.push(
      fach.tage_bis === 0
        ? t("Prüfung heute", "Exam today")
        : fach.tage_bis === 1
          ? t("Prüfung morgen", "Exam tomorrow")
          : t(`Prüfung in ${fach.tage_bis} Tagen`, `Exam in ${fach.tage_bis} days`),
    );
  }
  if (fach.prio) teile.push(t(`Priorität ${fach.prio}`, `Priority ${PRIO_EN[fach.prio]}`));
  if (modus) teile.push(t(`Lernmodus ${modus}`, `Learning mode ${LERNMODUS_EN[modus as Lernmodus] ?? modus}`));
  return teile.join(" · ");
}

/** Maps legacy 5-step backend indices (`PlanAenderungen.schritte`) into the 4-step wizard. */
export function zuWizardSchritt(alt: number): number {
  switch (alt) {
    case 0:
      return 1;
    case 2:
      return 0;
    case 1:
    case 3:
      return 2;
    case 4:
      return 3;
    default:
      return Math.max(0, Math.min(3, alt));
  }
}

/** One document row shown in Step 1 ("Stoff Fach für Fach"), merging file-vault files and `lernmittel`. */
export interface CortexDokument {
  datei: string;
  titel: string;
  /** Vault-relative path when backed by a file-vault entry; `null` for core-only sheets/past exams. */
  pfad: string | null;
  /** Backing file-vault ID when present; `null` for core-only sheets/past exams. */
  vaultId: string | null;
  cortex: string | null;
  dateiArt: string | null;
  lernmittelArt: LernmittelZeile["art"] | null;
  entscheidung: Entscheidung | null;
  da: boolean;
  quelle: "datei" | "lernmittel" | "beides";
}

const APP_DATEI_ARTEN = new Set(["whiteboard", "applet", "lektion"]);

function dateiBasisname(pfad: string): string {
  const i = pfad.lastIndexOf("/");
  return i >= 0 ? pfad.slice(i + 1) : pfad;
}

/** Normalized basename of a PDF source path without fragment, matching Explorer & QuellenPriorisierung. */
export function kurzQuelle(pfad: string): string {
  return (
    (pfad.split("#")[0] ?? "")
      .split(/[/\\]/)
      .pop()
      ?.trim()
      .toLowerCase() ?? ""
  );
}

/** Whether a Cortex document is a present PDF eligible as Prio-1 `hauptskriptum` (not `.original.pdf`, not app-owned). */
export function istPdfDokument(d: Pick<CortexDokument, "da" | "pfad" | "dateiArt">): boolean {
  if (!d.da || !d.pfad || APP_DATEI_ARTEN.has(d.dateiArt ?? "")) return false;
  const k = d.pfad.trim().toLowerCase();
  return k.endsWith(".pdf") && !k.endsWith(".original.pdf");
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
      pfad: d.pfad,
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
      pfad: null,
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

/** How much Step 2 left for one subject. */
export function umfangVon(doks: readonly Pick<CortexDokument, "entscheidung">[]) {
  const mit = (e: Entscheidung | null) => doks.filter((d) => d.entscheidung === e).length;
  return { dokumente: doks.length, prio1: mit("durcharbeiten"), prio2: mit("nachschlagen"), ignoriert: mit("nicht"), offen: mit(null) };
}

/** Minutes per weekday (Monday first, `null` = daily limit) and that limit (`null` = none). */
export interface Lernzeit {
  jeTag: readonly (number | null)[];
  grenze: number | null;
}

/** Minutes that hold on each of the seven weekdays; `null` where nothing is set at all. */
const minutenJeTag = (z: Lernzeit) => Array.from({ length: 7 }, (_, i) => z.jeTag[i] ?? z.grenze);

/** Learning days typed for one subject: `null` when empty, `NaN` when unusable. */
export function lerntageVon(eingabe: string | undefined): number | null {
  const roh = eingabe?.trim().replace(",", ".") ?? "";
  if (!roh) return null;
  const n = Number(roh);
  return /^\d*\.?\d+$/.test(roh) && n <= 7 ? n : NaN;
}

export interface ZeitVorschau {
  /** Known learning time of a week in minutes. */
  wochenMinuten: number;
  /** Weekdays that are not free. */
  tageFrei: number;
  /** Weekdays without any limit, so their hours are unknown. */
  ohneVorgabe: number;
  /** Average minutes of a learning day; `null` while no time is set. */
  jeLerntag: number | null;
  verplant: number;
  /** Per subject with a budget: days a week and days until its exam (`null` without a coming exam). */
  faecher: { id: string; lerntage: number; bisPruefung: number | null }[];
}

/** What the budgets of Step 3 add up to per week and until each exam.
 *  A learning day counts as the average of the days with a set time: the plan format has days, no hours. */
export function zeitVorschau(zeit: Lernzeit, faecher: readonly FachZeile[], budget: Record<string, string>): ZeitVorschau {
  const minuten = minutenJeTag(zeit);
  const gesetzt = minuten.filter((m): m is number => m !== null && m > 0);
  const wochenMinuten = gesetzt.reduce((a, b) => a + b, 0);
  const zeilen = faecher
    .filter((f) => !f.pausiert)
    .map((f) => ({ f, lerntage: lerntageVon(budget[f.id]) || 0 }))
    .filter(({ lerntage }) => lerntage > 0)
    .map(({ f, lerntage }) => ({
      id: f.id,
      lerntage,
      bisPruefung: f.tage_bis != null && f.tage_bis >= 0 ? (lerntage * f.tage_bis) / 7 : null,
    }));
  return {
    wochenMinuten,
    tageFrei: minuten.filter((m) => m !== 0).length,
    ohneVorgabe: minuten.filter((m) => m === null).length,
    jeLerntag: gesetzt.length ? wochenMinuten / gesetzt.length : null,
    verplant: zeilen.reduce((a, z) => a + z.lerntage, 0),
    faecher: zeilen,
  };
}

/** What the tutor cannot read itself from the plan view: per subject its Cortex rules and its sources, keyed by subject ID. */
export interface FachKontext {
  regeln: readonly { text: string }[];
  quellen: readonly LernmittelZeile[];
  hauptskriptum?: string | null;
}

/** The request the tutor gets; it answers with a proposal via `plan_vorschlagen`, nothing is written before "Plan übernehmen".
 *  The settings of steps 1-3 and planning chat notes go along as text: in the plan view the tutor sees no Cortex rules or sources. */
export function planAuftrag(
  modus: Modus | "feinschliff",
  faecher: readonly FachZeile[],
  budget: Record<string, string>,
  kontext: Record<string, FachKontext> = {},
  profil?: string | null,
  chatKontext: readonly string[] = [],
  zeit: Lernzeit | null = null,
): string {
  const name = (f: FachZeile) => f.kurz ?? f.titel;
  const zeilen = [
    modus === "neu"
      ? "Plan-Assistent: Schlag mir mit plan_vorschlagen einen ganz neuen Plan vor."
      : modus === "update"
        ? "Plan-Assistent: Aktualisiere meinen bestehenden Plan mit plan_vorschlagen."
        : "Plan-Assistent: Überarbeite den letzten Vorschlag nach dem Wunsch am Ende und leg ihn mit plan_vorschlagen als neuen Vorschlag ab. Alles, was der Wunsch nicht betrifft, bleibt gleich.",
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
      k?.hauptskriptum && `Hauptskriptum (Prio 1): ${dateiBasisname(k.hauptskriptum)}`,
      titel("durcharbeiten").length && `Prio 1: ${titel("durcharbeiten").join(", ")}`,
      titel("nicht").length && `Ignorieren: ${titel("nicht").join(", ")}`,
    ].filter(Boolean);
    if (teile.length) zeilen.push(`${name(f)}: ${teile.join(" · ")}.`);
  }
  const minuten = zeit ? minutenJeTag(zeit) : [];
  if (minuten.some((m) => m !== null)) {
    const tage = minuten.map((m, i) => `${["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"][i]} ${m === null ? "ohne Vorgabe" : m === 0 ? "frei" : `${m} min`}`);
    zeilen.push(`Lernzeit je Wochentag: ${tage.join(", ")}.`);
  }
  const budgets = faecher.filter((f) => !f.pausiert && lerntageVon(budget[f.id]) != null && !Number.isNaN(lerntageVon(budget[f.id]))).map((f) => `${name(f)}: ${budget[f.id].trim()} Lerntage`);
  if (budgets.length) zeilen.push(`Wochen-Budget: ${budgets.join(", ")}.`);
  const pausiert = faecher.filter((f) => f.pausiert).map(name);
  if (pausiert.length) zeilen.push(`Pausiert: ${pausiert.join(", ")} (nicht einplanen).`);
  zeilen.push("Verteile je Woche so: nahe Prüfungen zuerst, dann Fälliges und Lücken; Grundlagen vor Aufbauthemen; nach neuem Stoff etwas Kurzes zum Wiederholen; Fächer abwechseln statt eines Fachs am Stück.");
  zeilen.push("Schreib in bedacht je Block einen kurzen Satz, wieso genau dieses Thema oder Blatt jetzt dran ist.");
  return zeilen.join("\n");
}

/** The request for a refinement: the settings again, the proposal it is about, and the wish. The proposal goes along as
 *  text because the tutor's plan tool shows the plan in force, not an open proposal. */
export function feinschliffAuftrag(
  angaben: string,
  v: PlanVorschlag,
  wunsch: string,
  faecher: readonly FachZeile[],
  titel: Record<string, string>,
): string {
  const zeilen = [angaben, "Letzter Vorschlag:"];
  const fach = (id: string) => {
    const f = faecher.find((x) => x.id === id);
    return f ? (f.kurz ?? f.titel) : id;
  };
  for (const w of v.vergleich.wochen) {
    if (w.nachher) zeilen.push(`- Woche ${w.ab}: ${w.nachher.faecher.map((f) => `${fach(f.fach)} ${f.lerntage} Lerntage`).join(", ") || "keine Lerntage"}`);
  }
  for (const a of v.vergleich.posten) {
    const p = postenVon(a);
    const art = { hinzugefuegt: "neu", entfernt: "fällt weg", geaendert: "geändert", verschoben: "verschoben" }[a.art];
    zeilen.push(`- Woche ${wocheVon(a)}, ${fach(a.art === "verschoben" ? a.nach_fach : a.fach)}: ${titel[p.id] ?? p.text ?? "Posten"} (${art})`);
  }
  zeilen.push(`Wunsch: ${wunsch.trim()}`);
  return zeilen.join("\n");
}
