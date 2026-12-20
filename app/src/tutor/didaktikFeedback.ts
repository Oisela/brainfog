import { invoke } from "@tauri-apps/api/core";
import { lies, schreib } from "../einstellungen/speicher";

export type DiagnoseArt =
  | "schritt_zu_gross"
  | "schon_bekannt"
  | "whiteboard_unklar"
  | "fachlich_zweifelhaft";

export interface DiagnoseChip {
  art: DiagnoseArt;
  label: string;
  steuersignal: string;
  regelKandidat: string;
}

/** Four sharp diagnostic chips for tutor messages; each yields a steering hint and a Cortex rule candidate. */
export const DIAGNOSE_CHIPS: readonly DiagnoseChip[] = [
  {
    art: "schritt_zu_gross",
    label: "Schritt zu groß",
    steuersignal: "Schrittweite verkleinern, stärkeres Fading nutzen.",
    regelKandidat: "Schritte kleiner teilen und Zwischenschritte vormachen, bevor gefragt wird.",
  },
  {
    art: "schon_bekannt",
    label: "Schon bekannt",
    steuersignal: "Tempo straffen, Bekanntes kurz fassen und weitergehen.",
    regelKandidat: "Bekannte Grundlagen straffen und rascher zu neuen Fällen übergehen.",
  },
  {
    art: "whiteboard_unklar",
    label: "Whiteboard unklar",
    steuersignal: "Whiteboard-Skizze klären, beschriften und gezielt hervorheben.",
    regelKandidat: "Whiteboard-Skizzen klar beschriften und Kernbezüge gezielt hervorheben.",
  },
  {
    art: "fachlich_zweifelhaft",
    label: "Fachlich zweifelhaft",
    steuersignal: "Aussage fachlich gegenprüfen, Quelle und Annahmen nennen.",
    regelKandidat: "Bei zweifelhaften Aussagen Herleitung, Annahmen und Quellen offenlegen.",
  },
];

export type TempoPassung = "zu_leicht" | "genau_richtig" | "zu_schwer";

export interface PassungOption {
  wert: TempoPassung;
  label: string;
  steuersignal: string;
}

export const PASSUNG_OPTIONEN: readonly PassungOption[] = [
  {
    wert: "zu_leicht",
    label: "zu leicht",
    steuersignal: "Nächstes Mal schneller einsteigen und weniger Grundlagenschritte zeigen.",
  },
  {
    wert: "genau_richtig",
    label: "genau richtig",
    steuersignal: "Nächstes Mal Tempo und Schrittweite beibehalten.",
  },
  {
    wert: "zu_schwer",
    label: "zu schwer",
    steuersignal: "Nächstes Mal kleineres Fading und mehr Zwischenschritte einplanen.",
  },
];

export const ONBOARDING_HINWEIS_TEXT =
  "Eigenes Nachdenken fühlt sich anstrengender an als Lesen, bringt aber den echten Prüfungsgewinn.";

/** Matches `MAX_STIFT_ORT` in `app/src-tauri/src/tutor_frei.rs`. */
export const MAX_STRUKTUR_ZEICHEN = 300;
/** Matches `MAX_REGEL_ZEICHEN` in `crates/lern-core/src/lehrhinweise.rs`. */
const MAX_REGEL_ZEICHEN = 300;
const MAX_FREITEXT_ZEICHEN = 200;
const MAX_AUSZUG_ZEICHEN = 160;
const MAX_DIAGNOSEN = 200;
const MAX_ABSCHLUESSE = 100;

const DIAGNOSE_KEY = "lern.didaktikFeedback.v1";
const ABSCHLUSS_KEY = "lern.didaktikAbschluss.v1";
const HINWEIS_KEY = "lern.didaktikHinweisGesehen.v1";

export interface DiagnoseEintrag {
  id: string;
  zeit: string;
  art: DiagnoseArt;
  label: string;
  freitext: string | null;
  nachrichtId: string;
  nachrichtAuszug: string;
  phase: string | null;
  modus: string | null;
  brettId: string | null;
  cortex: string | null;
  steuersignal: string;
  regelKandidat: string;
  alsRegelUebernommen: boolean;
  steuersignalVerbraucht: boolean;
}

export interface AbschlussSignal {
  id: string;
  zeit: string;
  brettId: string | null;
  titel: string;
  cortex: string | null;
  modus: "lektion" | "uebung" | "sitzung";
  transferFrage: string;
  transferAntwort: string;
  dauerSek: number;
  passung: TempoPassung | null;
  erklaerZutrauen: number | null;
  steuersignal: string | null;
  steuersignalVerbraucht: boolean;
}

export interface SteuersignalQuelle {
  id: string;
  art: "diagnose" | "abschluss";
  zeit: string;
  text: string;
}

type RegelSpeichernFn = (cortex: string, text: string, quelle: string | null) => Promise<unknown>;

function einzeilig(text: string, max: number): string {
  const sauber = text.replace(/\s+/g, " ").trim();
  if (sauber.length <= max) return sauber;
  return `${sauber.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function neueSignalId(praefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${praefix}-${Date.now().toString(36)}-${rand}`;
}

function leseListe<T>(key: string): T[] {
  const roh = lies(key);
  if (!roh) return [];
  try {
    const parsed: unknown = JSON.parse(roh);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function speichereListe<T>(key: string, liste: T[], max: number): void {
  schreib(key, JSON.stringify(liste.slice(-max)));
}

function chipFuer(art: DiagnoseArt): DiagnoseChip {
  return DIAGNOSE_CHIPS.find((c) => c.art === art) ?? DIAGNOSE_CHIPS[0];
}

function formatSteuersignal(e: Pick<DiagnoseEintrag, "label" | "steuersignal" | "freitext">): string {
  const basis = `Lern-Feedback „${e.label}“: ${e.steuersignal}`;
  if (!e.freitext) return einzeilig(basis, 240);
  return einzeilig(`${basis} (Hinweis: ${e.freitext})`, 240);
}

export function ladeDiagnosen(): DiagnoseEintrag[] {
  return leseListe<DiagnoseEintrag>(DIAGNOSE_KEY);
}

export function speichereDiagnose(eingabe: {
  art: DiagnoseArt;
  freitext?: string | null;
  nachrichtId: string;
  nachrichtText: string;
  phase?: string | null;
  modus?: string | null;
  brettId?: string | null;
  cortex?: string | null;
}): DiagnoseEintrag {
  const chip = chipFuer(eingabe.art);
  const freitext = eingabe.freitext ? einzeilig(eingabe.freitext, MAX_FREITEXT_ZEICHEN) || null : null;
  const eintrag: DiagnoseEintrag = {
    id: neueSignalId("df"),
    zeit: new Date().toISOString(),
    art: chip.art,
    label: chip.label,
    freitext,
    nachrichtId: eingabe.nachrichtId,
    nachrichtAuszug: einzeilig(eingabe.nachrichtText, MAX_AUSZUG_ZEICHEN),
    phase: eingabe.phase ?? null,
    modus: eingabe.modus ?? null,
    brettId: eingabe.brettId ?? null,
    cortex: eingabe.cortex?.trim() || null,
    steuersignal: chip.steuersignal,
    regelKandidat: einzeilig(chip.regelKandidat, MAX_REGEL_ZEICHEN),
    alsRegelUebernommen: false,
    steuersignalVerbraucht: false,
  };
  const liste = ladeDiagnosen();
  liste.push(eintrag);
  speichereListe(DIAGNOSE_KEY, liste, MAX_DIAGNOSEN);
  return eintrag;
}

export function aktualisiereDiagnoseFreitext(id: string, freitext: string): DiagnoseEintrag | null {
  const sauber = einzeilig(freitext, MAX_FREITEXT_ZEICHEN) || null;
  const liste = ladeDiagnosen();
  const idx = liste.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const aktualisiert: DiagnoseEintrag = { ...liste[idx], freitext: sauber, steuersignalVerbraucht: false };
  liste[idx] = aktualisiert;
  speichereListe(DIAGNOSE_KEY, liste, MAX_DIAGNOSEN);
  return aktualisiert;
}

export function ladeLernregelKandidaten(cortex?: string | null): DiagnoseEintrag[] {
  const ziel = cortex?.trim();
  return ladeDiagnosen().filter((e) => !e.alsRegelUebernommen && (!ziel || e.cortex === ziel));
}

export async function uebernimmAlsCortexRegel(
  eintrag: DiagnoseEintrag,
  speichern?: RegelSpeichernFn,
): Promise<{ ok: boolean; fehler?: string }> {
  const cortex = eintrag.cortex?.trim();
  if (!cortex) return { ok: false, fehler: "Kein Cortex zugeordnet." };
  const text = einzeilig(eintrag.regelKandidat, MAX_REGEL_ZEICHEN);
  try {
    if (speichern) {
      await speichern(cortex, text, "diagnose-feedback");
    } else {
      await invoke("cortex_lernregel_speichern", { cortex, text, quelle: "diagnose-feedback" });
    }
    const liste = ladeDiagnosen();
    const idx = liste.findIndex((e) => e.id === eintrag.id);
    if (idx >= 0) {
      liste[idx] = { ...liste[idx], alsRegelUebernommen: true };
      speichereListe(DIAGNOSE_KEY, liste, MAX_DIAGNOSEN);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, fehler: e instanceof Error ? e.message : String(e) };
  }
}

export function ladeAbschlussSignale(): AbschlussSignal[] {
  return leseListe<AbschlussSignal>(ABSCHLUSS_KEY);
}

export function erzeugeTransferFrage(titel: string, kern?: string | null): string {
  const k = kern ? einzeilig(kern, 90) : "";
  if (k) {
    return `Grenzfall-Check (ohne Hilfe): Was passiert bei „${k}“, wenn eine Voraussetzung wegfällt oder gegen einen Extremwert geht?`;
  }
  const t = einzeilig(titel || "diesem Thema", 90);
  return `Vorhersage-Check (ohne Hilfe): Welcher Grenzfall bei „${t}“ würde die Grundannahme brechen, und was erwartest du dann?`;
}

export function speichereAbschlussSignal(eingabe: {
  brettId: string | null;
  titel: string;
  kern?: string | null;
  cortex?: string | null;
  modus: "lektion" | "uebung" | "sitzung";
  transferFrage: string;
  transferAntwort: string;
  dauerSek: number;
  passung: TempoPassung | null;
  erklaerZutrauen: number | null;
}): AbschlussSignal {
  const option = PASSUNG_OPTIONEN.find((o) => o.wert === eingabe.passung) ?? null;
  const signal: AbschlussSignal = {
    id: neueSignalId("ac"),
    zeit: new Date().toISOString(),
    brettId: eingabe.brettId,
    titel: einzeilig(eingabe.titel, 120),
    cortex: eingabe.cortex?.trim() || null,
    modus: eingabe.modus,
    transferFrage: einzeilig(eingabe.transferFrage, 220),
    transferAntwort: einzeilig(eingabe.transferAntwort, 400),
    dauerSek: Math.min(60, Math.max(0, Math.round(eingabe.dauerSek))),
    passung: eingabe.passung,
    erklaerZutrauen:
      eingabe.erklaerZutrauen === null ? null : Math.min(5, Math.max(1, Math.round(eingabe.erklaerZutrauen))),
    steuersignal: option ? `Passung „${option.label}“: ${option.steuersignal}` : null,
    steuersignalVerbraucht: false,
  };
  const liste = ladeAbschlussSignale();
  liste.push(signal);
  speichereListe(ABSCHLUSS_KEY, liste, MAX_ABSCHLUESSE);
  return signal;
}

/** Returns the newest unconsumed steering signal from either message feedback or the 2s fit check. */
export function holeAktivesSteuersignal(): SteuersignalQuelle | null {
  const diagnose = [...ladeDiagnosen()].reverse().find((e) => !e.steuersignalVerbraucht);
  const abschluss = [...ladeAbschlussSignale()]
    .reverse()
    .find((e) => !e.steuersignalVerbraucht && Boolean(e.steuersignal));
  if (!diagnose && !abschluss) return null;
  if (diagnose && (!abschluss || diagnose.zeit >= abschluss.zeit)) {
    return { id: diagnose.id, art: "diagnose", zeit: diagnose.zeit, text: formatSteuersignal(diagnose) };
  }
  return { id: abschluss!.id, art: "abschluss", zeit: abschluss!.zeit, text: abschluss!.steuersignal! };
}

export function markiereSteuersignalVerbraucht(id: string): void {
  const diagnosen = ladeDiagnosen();
  const dIdx = diagnosen.findIndex((e) => e.id === id);
  if (dIdx >= 0) {
    diagnosen[dIdx] = { ...diagnosen[dIdx], steuersignalVerbraucht: true };
    speichereListe(DIAGNOSE_KEY, diagnosen, MAX_DIAGNOSEN);
    return;
  }
  const abschluesse = ladeAbschlussSignale();
  const aIdx = abschluesse.findIndex((e) => e.id === id);
  if (aIdx >= 0) {
    abschluesse[aIdx] = { ...abschluesse[aIdx], steuersignalVerbraucht: true };
    speichereListe(ABSCHLUSS_KEY, abschluesse, MAX_ABSCHLUESSE);
  }
}

/** Puts the fresh steering signal first so the backend's 300-char cap never trims it away. */
export function merkeMitSteuersignal(struktur: string | null | undefined, signal: string | null): string | undefined {
  const s = struktur?.trim() || "";
  const f = signal?.trim() || "";
  if (!f) return struktur ?? undefined;
  const kombiniert = s ? `${f} | ${s}` : f;
  return einzeilig(kombiniert, MAX_STRUKTUR_ZEICHEN);
}

export function istOnboardingHinweisGesehen(): boolean {
  return lies(HINWEIS_KEY) === "1";
}

export function schliesseOnboardingHinweis(): void {
  schreib(HINWEIS_KEY, "1");
}
