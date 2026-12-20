import { invoke } from "@tauri-apps/api/core";
import type { AbschlussModus } from "../../../typen/AbschlussModus";
import type { AbschlussSignal } from "../../../typen/AbschlussSignal";
import type { DiagnoseArt } from "../../../typen/DiagnoseArt";
import type { DiagnoseEintrag } from "../../../typen/DiagnoseEintrag";
import type { TempoPassung } from "../../../typen/TempoPassung";
import { lies, schreib } from "../einstellungen/speicher";

export type {
  AbschlussModus,
  AbschlussSignal,
  DiagnoseArt,
  DiagnoseEintrag,
  TempoPassung,
};

/** UI labels for the four diagnostic chips; steering and rule texts live in `lern-core`. */
export const DIAGNOSE_CHIPS: readonly { art: DiagnoseArt; label: string }[] = [
  { art: "schritt_zu_gross", label: "Schritt zu groß" },
  { art: "schon_bekannt", label: "Schon bekannt" },
  { art: "whiteboard_unklar", label: "Whiteboard unklar" },
  { art: "fachlich_zweifelhaft", label: "Fachlich zweifelhaft" },
];

/** UI labels for the 2s pacing fit check; steering texts live in `lern-core`. */
export const PASSUNG_OPTIONEN: readonly { wert: TempoPassung; label: string }[] = [
  { wert: "zu_leicht", label: "zu leicht" },
  { wert: "genau_richtig", label: "genau richtig" },
  { wert: "zu_schwer", label: "zu schwer" },
];

export const ONBOARDING_HINWEIS_TEXT =
  "Eigenes Nachdenken fühlt sich anstrengender an als Lesen, bringt aber den echten Prüfungsgewinn.";

const HINWEIS_KEY = "lern.didaktikHinweisGesehen.v1";
const hinweisLauscher = new Set<() => void>();

export interface DiagnoseEingabe {
  art: DiagnoseArt;
  freitext: string | null;
  nachricht_id: string;
  nachricht_text: string;
  phase: string | null;
  modus: string | null;
  brett_id: string | null;
  cortex: string | null;
}

export interface AbschlussEingabe {
  brett_id: string | null;
  titel: string;
  cortex: string | null;
  modus: AbschlussModus;
  transfer_frage: string;
  transfer_antwort: string;
  dauer_sek: number;
  passung: TempoPassung | null;
  erklaer_zutrauen: number | null;
}

function kurzZeile(text: string, max: number): string {
  const sauber = text.replace(/\s+/g, " ").trim();
  if (sauber.length <= max) return sauber;
  return `${sauber.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

export function erzeugeTransferFrage(titel: string, kern?: string | null): string {
  const k = kern ? kurzZeile(kern, 90) : "";
  if (k) {
    return `Grenzfall-Check (ohne Hilfe): Was passiert bei „${k}“, wenn eine Voraussetzung wegfällt oder gegen einen Extremwert geht?`;
  }
  const t = kurzZeile(titel || "diesem Thema", 90);
  return `Vorhersage-Check (ohne Hilfe): Welcher Grenzfall bei „${t}“ würde die Grundannahme brechen, und was erwartest du dann?`;
}

/** Shared message ID format for free chats so `FreiPanel` and `HansLeiste` target the same log entry. */
export function freieNachrichtId(chatId: string | null | undefined, index: number): string | null {
  return chatId ? `frei-${chatId}-${index}` : null;
}

export function speichereDiagnose(eingabe: DiagnoseEingabe): Promise<DiagnoseEintrag> {
  return invoke<DiagnoseEintrag>("didaktik_diagnose_speichern", { eingabe });
}

export function aktualisiereDiagnoseFreitext(id: string, freitext: string): Promise<DiagnoseEintrag> {
  return invoke<DiagnoseEintrag>("didaktik_diagnose_freitext_setzen", { id, freitext });
}

export function uebernimmAlsCortexRegel(id: string): Promise<DiagnoseEintrag> {
  return invoke<DiagnoseEintrag>("didaktik_regel_uebernehmen", { id });
}

export function speichereAbschlussSignal(eingabe: AbschlussEingabe): Promise<AbschlussSignal> {
  return invoke<AbschlussSignal>("didaktik_abschluss_speichern", { eingabe });
}

export function abonniereOnboardingHinweis(lauscher: () => void): () => void {
  hinweisLauscher.add(lauscher);
  return () => {
    hinweisLauscher.delete(lauscher);
  };
}

export function istOnboardingHinweisGesehen(): boolean {
  return lies(HINWEIS_KEY) === "1";
}

export function schliesseOnboardingHinweis(): void {
  schreib(HINWEIS_KEY, "1");
  for (const lauscher of hinweisLauscher) lauscher();
}
