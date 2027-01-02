import { uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { normalisiere } from "../lernen/liste";
import type { PostenStand } from "./fachApi";
import type { LektionKapitel } from "../../../typen/LektionKapitel";
import type { UebungStand } from "../../../typen/UebungStand";

export type CortexArbeitsModus = "kapitel" | "aufgaben";

export type MultiQuellenTyp = "pdf" | "notiz" | "sprache" | "whiteboard";

export const MULTI_QUELLEN_TYPEN: readonly MultiQuellenTyp[] = [
  "pdf",
  "notiz",
  "sprache",
  "whiteboard",
];

export interface FortschrittThema {
  id?: string;
  thema?: string;
  titel?: string;
  erledigt?: boolean;
  stand?: PostenStand;
  kaestchen?: "sitzt" | "mit_hilfe" | "diese_woche" | "offen";
  anfang?: boolean;
}

export interface FortschrittAufgabe {
  id?: string;
  titel?: string;
  erledigt?: boolean;
  stand?: PostenStand;
  uebung?: UebungStand | null;
}

export interface FortschrittLektion {
  id?: string;
  titel?: string;
  erledigt?: boolean;
  fertig?: boolean;
  status?: "bereit" | "laeuft" | "offen" | "fehler" | "erledigt";
}

export interface FortschrittTeil {
  erledigt: number;
  gesamt: number;
}

export interface CortexFortschritt {
  prozent: number;
  anteil: number;
  erledigt: number;
  gesamt: number;
  themen: FortschrittTeil;
  aufgaben: FortschrittTeil;
  lektionen: FortschrittTeil;
}

export interface MultiQuelleEingabe {
  kennung?: string;
  id?: string;
  pfad: string;
  art?: string | null;
  titel?: string;
}

export interface MultiNotizEingabe {
  id: string;
  titel: string;
  pfad?: string;
  gedanke?: boolean;
}

export interface MultiVorlesungEingabe {
  id: string;
  titel: string;
  pfad?: string;
}

export interface MultiWhiteboardEingabe {
  id: string;
  titel: string;
  cortex?: string | null;
}

export interface MultiQuellenEintrag {
  id: string;
  titel: string;
  typ: MultiQuellenTyp;
  pfad?: string;
  rolle?: string | null;
}

export interface MultiQuellenGruppe {
  typ: MultiQuellenTyp;
  anzahl: number;
  eintraege: MultiQuellenEintrag[];
}

export interface MultiQuellenUeberblick {
  gesamt: number;
  gruppen: MultiQuellenGruppe[];
  zaehler: Record<MultiQuellenTyp, number>;
}

export interface CortexThemaPunkt {
  id: string;
  titel: string;
  kapitel?: number | null;
  kapitelTitel?: string | null;
  erledigt?: boolean;
  stand?: PostenStand;
  kaestchen?: "sitzt" | "mit_hilfe" | "diese_woche" | "offen";
  wichtigkeit?: string;
  pruefungen?: number;
  anfang?: boolean;
  hakte?: string | null;
  datei?: string | null;
}

export interface CortexWhiteboardRef {
  id: string;
  titel: string;
  themaId?: string | null;
  themaTitel?: string | null;
  cortex?: string | null;
  zuletzt?: string;
}

export interface CortexLektionRef {
  id: string;
  titel: string;
  themaId?: string | null;
  themaTitel?: string | null;
  status?: "bereit" | "laeuft" | "offen" | "fehler" | "erledigt";
  erledigt?: boolean;
  fertig?: boolean;
  datei?: string | null;
}

export interface ThemaMaterialGruppe {
  id: string;
  titel: string;
  istFallback: boolean;
  thema: CortexThemaPunkt | null;
  whiteboards: CortexWhiteboardRef[];
  lektionen: CortexLektionRef[];
}

export interface CortexPruefungEintrag {
  id: string;
  titel: string;
  art: "probepruefung" | "altpruefung" | "uebung" | "blatt";
  aufgespart?: boolean;
  pfad?: string;
  themenIds?: readonly string[];
}

export interface CortexAufgabeEintrag {
  id?: string;
  titel: string;
  pruefung?: string | null;
  themaId?: string | null;
  themaTitel?: string | null;
  nr?: string | null;
  lektion?: string | null;
  stand?: PostenStand;
  uebung?: UebungStand | null;
  erledigt?: boolean;
}

export interface ThemaMaterialPunkt extends ThemaMaterialGruppe {
  aufgaben: CortexAufgabeEintrag[];
}

export interface CortexKapitelGruppe {
  id: string;
  nr: number | null;
  titel: string;
  seiteVon?: number;
  seiteBis?: number;
  istFallback: boolean;
  fortschritt: CortexFortschritt;
  punkte: ThemaMaterialPunkt[];
  aufgaben: CortexAufgabeEintrag[];
}

export interface AufgabenModusEintrag {
  id: string;
  titel: string;
  art: CortexPruefungEintrag["art"];
  aufgespart: boolean;
  pfad?: string;
  offeneAufgaben: CortexAufgabeEintrag[];
  erledigteAufgaben: CortexAufgabeEintrag[];
  verknuepfteThemen: CortexThemaPunkt[];
}

const AUDIO_ENDUNGEN = /\.(mp3|wav|m4a|ogg|flac|webm|opus|aac)$/i;
const NOTIZ_ENDUNGEN = /\.(md|markdown|txt|org)$/i;
const SPRACHE_ARTEN = /(vorlesung|audio|sprache|aufnahme|transkript|podcast|diktat)/i;
const NOTIZ_ARTEN = /(notiz|note|zusammenfassung)/i;

function basisName(pfad: string): string {
  const teile = pfad.split(/[\\/]/).filter(Boolean);
  return teile.at(-1) ?? pfad;
}

function istThemaErledigt(t: FortschrittThema): boolean {
  return Boolean(t.erledigt || t.stand === "allein" || t.kaestchen === "sitzt" || t.anfang);
}

function istAufgabeErledigt(a: FortschrittAufgabe): boolean {
  return Boolean(
    a.erledigt || a.stand === "allein" || a.uebung === "gerechnet" || a.uebung === "erklaert",
  );
}

function istLektionErledigt(l: FortschrittLektion): boolean {
  return Boolean(l.erledigt || l.fertig || l.status === "erledigt");
}

/**
 * Computes calm, deterministic overall progress (0–100%, completed/total items)
 * from existing Cortex topics, exercises and lessons.
 */
export function berechneCortexFortschritt(
  themen: readonly FortschrittThema[],
  aufgaben: readonly FortschrittAufgabe[],
  lektionen: readonly FortschrittLektion[],
): CortexFortschritt {
  const tErledigt = themen.filter(istThemaErledigt).length;
  const aErledigt = aufgaben.filter(istAufgabeErledigt).length;
  const lErledigt = lektionen.filter(istLektionErledigt).length;

  const erledigt = tErledigt + aErledigt + lErledigt;
  const gesamt = themen.length + aufgaben.length + lektionen.length;
  const anteil = gesamt > 0 ? Math.min(1, Math.max(0, erledigt / gesamt)) : 0;
  const prozent = gesamt > 0 ? Math.round(anteil * 100) : 0;

  return {
    prozent,
    anteil,
    erledigt,
    gesamt,
    themen: { erledigt: tErledigt, gesamt: themen.length },
    aufgaben: { erledigt: aErledigt, gesamt: aufgaben.length },
    lektionen: { erledigt: lErledigt, gesamt: lektionen.length },
  };
}

function klassifiziereQuelle(q: MultiQuelleEingabe): MultiQuellenTyp {
  const art = q.art ?? "";
  if (AUDIO_ENDUNGEN.test(q.pfad) || SPRACHE_ARTEN.test(art)) return "sprache";
  if (NOTIZ_ENDUNGEN.test(q.pfad) || NOTIZ_ARTEN.test(art)) return "notiz";
  return "pdf";
}

/**
 * Groups all linked multi-sources into typed badges (`pdf`, `notiz`, `sprache`, `whiteboard`)
 * with deterministic counts and deduplication.
 */
export function gruppiereMultiQuellen(
  quellen: readonly MultiQuelleEingabe[],
  notizen: readonly MultiNotizEingabe[] = [],
  vorlesungen: readonly MultiVorlesungEingabe[] = [],
  whiteboards: readonly MultiWhiteboardEingabe[] = [],
): MultiQuellenUeberblick {
  const buckets: Record<MultiQuellenTyp, MultiQuellenEintrag[]> = {
    pdf: [],
    notiz: [],
    sprache: [],
    whiteboard: [],
  };
  const gesehen = new Set<string>();

  const fuegeHinzu = (eintrag: MultiQuellenEintrag) => {
    const schluessel = `${eintrag.typ}:${eintrag.id}`;
    if (gesehen.has(schluessel)) return;
    gesehen.add(schluessel);
    buckets[eintrag.typ].push(eintrag);
  };

  for (const q of quellen) {
    const id = q.kennung ?? q.id ?? q.pfad;
    fuegeHinzu({
      id,
      titel: q.titel?.trim() || basisName(q.pfad),
      typ: klassifiziereQuelle(q),
      pfad: q.pfad,
      rolle: q.art ?? null,
    });
  }

  for (const n of notizen) {
    fuegeHinzu({
      id: n.id,
      titel: n.titel.trim() || n.id,
      typ: n.gedanke ? "sprache" : "notiz",
      pfad: n.pfad,
    });
  }

  for (const v of vorlesungen) {
    fuegeHinzu({
      id: v.id,
      titel: v.titel.trim() || v.id,
      typ: "sprache",
      pfad: v.pfad,
    });
  }

  for (const w of whiteboards) {
    fuegeHinzu({
      id: w.id,
      titel: w.titel.trim() || w.id,
      typ: "whiteboard",
    });
  }

  const zaehler: Record<MultiQuellenTyp, number> = {
    pdf: buckets.pdf.length,
    notiz: buckets.notiz.length,
    sprache: buckets.sprache.length,
    whiteboard: buckets.whiteboard.length,
  };

  const gruppen: MultiQuellenGruppe[] = MULTI_QUELLEN_TYPEN.filter(
    (typ) => buckets[typ].length > 0,
  ).map((typ) => ({
    typ,
    anzahl: buckets[typ].length,
    eintraege: buckets[typ],
  }));

  const gesamt = zaehler.pdf + zaehler.notiz + zaehler.sprache + zaehler.whiteboard;
  return { gesamt, gruppen, zaehler };
}

/** Localized short badge label for a multi-source type. */
export function multiQuellenTypLabel(typ: MultiQuellenTyp, sprache: AppSprache): string {
  switch (typ) {
    case "pdf":
      return uebersetze(sprache, "PDF", "PDF");
    case "notiz":
      return uebersetze(sprache, "Notizen", "Notes");
    case "sprache":
      return uebersetze(sprache, "Sprache", "Audio");
    case "whiteboard":
      return uebersetze(sprache, "Whiteboards", "Whiteboards");
  }
}

function findeThemaIndex(
  themen: readonly CortexThemaPunkt[],
  normTitel: readonly string[],
  themaId?: string | null,
  themaTitel?: string | null,
  itemTitel?: string,
): number {
  if (themaId) {
    const exakt = themen.findIndex((t) => t.id === themaId);
    if (exakt >= 0) return exakt;
  }

  const normZiel = themaTitel ? normalisiere(themaTitel.trim()) : "";
  if (normZiel) {
    const nachTitel = normTitel.findIndex((nt) => nt === normZiel);
    if (nachTitel >= 0) return nachTitel;
  }

  const normItem = itemTitel ? normalisiere(itemTitel.trim()) : "";
  if (normItem) {
    const exaktTitel = normTitel.findIndex((nt) => nt === normItem);
    if (exaktTitel >= 0) return exaktTitel;
    const teil = normTitel.findIndex(
      (nt) => nt.length >= 3 && (normItem.includes(nt) || (normItem.length >= 3 && nt.includes(normItem))),
    );
    if (teil >= 0) return teil;
  }

  return -1;
}

/**
 * Assigns whiteboards and prepared lessons to their matching Cortex topics/points,
 * collecting any unmatched items in a trailing fallback group ("Weitere").
 */
export function ordneMaterialZuThema(
  themen: readonly CortexThemaPunkt[],
  whiteboards: readonly CortexWhiteboardRef[],
  lektionen: readonly CortexLektionRef[],
  fallbackTitel = "Weitere",
): ThemaMaterialGruppe[] {
  const normTitel = themen.map((t) => normalisiere(t.titel.trim()));
  const gruppen: ThemaMaterialGruppe[] = themen.map((t) => ({
    id: t.id,
    titel: t.titel,
    istFallback: false,
    thema: t,
    whiteboards: [],
    lektionen: [],
  }));

  const restWb: CortexWhiteboardRef[] = [];
  const restLekt: CortexLektionRef[] = [];

  for (const wb of whiteboards) {
    const idx = findeThemaIndex(themen, normTitel, wb.themaId, wb.themaTitel, wb.titel);
    if (idx >= 0) gruppen[idx].whiteboards.push(wb);
    else restWb.push(wb);
  }

  for (const l of lektionen) {
    const idx = findeThemaIndex(themen, normTitel, l.themaId, l.themaTitel, l.titel);
    if (idx >= 0) gruppen[idx].lektionen.push(l);
    else restLekt.push(l);
  }

  if (restWb.length > 0 || restLekt.length > 0) {
    gruppen.push({
      id: "__weitere__",
      titel: fallbackTitel,
      istFallback: true,
      thema: null,
      whiteboards: restWb,
      lektionen: restLekt,
    });
  }

  return gruppen;
}

const PRUEFUNG_RANG: Record<CortexPruefungEintrag["art"], number> = {
  probepruefung: 0,
  altpruefung: 1,
  uebung: 2,
  blatt: 3,
};

/**
 * Prepares entries for the "By exercises & mock exams" working mode:
 * exams and exercise sheets first, with open/completed tasks and linked sub-topics
 * so gaps can be closed directly.
 */
export function gruppiereAufgabenModus(
  pruefungen: readonly CortexPruefungEintrag[],
  aufgaben: readonly CortexAufgabeEintrag[],
  themen: readonly CortexThemaPunkt[],
  ohneBlattTitel = "Weitere Aufgaben",
): AufgabenModusEintrag[] {
  const themenNachId = new Map(themen.map((t) => [t.id, t]));
  const normTitel = themen.map((t) => normalisiere(t.titel.trim()));

  const sortierte = [...pruefungen].sort((a, b) => PRUEFUNG_RANG[a.art] - PRUEFUNG_RANG[b.art]);
  const zugeordneteAufgaben = new Set<number>();

  const verknuepfeThemen = (
    direkteIds: readonly string[] | undefined,
    blattAufgaben: readonly CortexAufgabeEintrag[],
  ): CortexThemaPunkt[] => {
    const ids = new Set<string>();
    for (const id of direkteIds ?? []) {
      if (themenNachId.has(id)) ids.add(id);
    }
    for (const a of blattAufgaben) {
      const idx = findeThemaIndex(themen, normTitel, a.themaId, a.themaTitel, a.titel);
      if (idx >= 0) ids.add(themen[idx].id);
    }
    return themen.filter((t) => ids.has(t.id));
  };

  const ergebnis: AufgabenModusEintrag[] = sortierte.map((p) => {
    const normPId = normalisiere(p.id);
    const normPTitel = normalisiere(p.titel);
    const passend: CortexAufgabeEintrag[] = [];

    aufgaben.forEach((a, i) => {
      if (!a.pruefung) return;
      const normRef = normalisiere(a.pruefung);
      if (a.pruefung === p.id || normRef === normPId || normRef === normPTitel) {
        zugeordneteAufgaben.add(i);
        passend.push(a);
      }
    });

    const offeneAufgaben = passend.filter((a) => !istAufgabeErledigt(a));
    const erledigteAufgaben = passend.filter(istAufgabeErledigt);

    return {
      id: p.id,
      titel: p.titel,
      art: p.art,
      aufgespart: Boolean(p.aufgespart),
      pfad: p.pfad,
      offeneAufgaben,
      erledigteAufgaben,
      verknuepfteThemen: verknuepfeThemen(p.themenIds, passend),
    };
  });

  const restAufgaben = aufgaben.filter((_, i) => !zugeordneteAufgaben.has(i));
  if (restAufgaben.length > 0) {
    ergebnis.push({
      id: "__weitere_aufgaben__",
      titel: ohneBlattTitel,
      art: "uebung",
      aufgespart: false,
      offeneAufgaben: restAufgaben.filter((a) => !istAufgabeErledigt(a)),
      erledigteAufgaben: restAufgaben.filter(istAufgabeErledigt),
      verknuepfteThemen: verknuepfeThemen(undefined, restAufgaben),
    });
  }

  return ergebnis;
}

const FUEHRENDE_NR = /^\s*\d+[\s._-]+/;

function bereinigeName(text: string): string {
  return normalisiere(text.trim())
    .replace(/[_./-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function ohneNummerPrefix(text: string): string {
  return bereinigeName(text.replace(FUEHRENDE_NR, ""));
}

function woerter(text: string): string[] {
  return bereinigeName(text).split(" ").filter(Boolean);
}

/**
 * Matches a subject (`Fach`) to its file-vault Cortex folder robustly:
 * exact match on `kurz`/`titel`/`id` first, then stripped numeric prefix (e.g. `10-Quantenmechanik`),
 * then standalone `kurz` token (e.g. `03-T3-Quantenmechanik`), then substring match (>= 3 chars).
 */
export function findePassendenOrdner<T extends { ordner: string }>(
  fach: { id: string; titel: string; kurz?: string | null },
  ordnerCortexe: readonly T[],
): T | null {
  if (ordnerCortexe.length === 0) return null;
  const fTitel = bereinigeName(fach.titel);
  const fKurz = fach.kurz ? bereinigeName(fach.kurz) : "";
  const fId = bereinigeName(fach.id);
  const fTitelOhneKurz = fKurz && fTitel.startsWith(`${fKurz} `) ? fTitel.slice(fKurz.length + 1).trim() : fTitel;

  let bester: T | null = null;
  let besterRang = 99;

  for (const c of ordnerCortexe) {
    const oRoh = bereinigeName(c.ordner);
    if (!oRoh) continue;
    const oOhneNr = ohneNummerPrefix(c.ordner);
    const oWoerter = woerter(c.ordner);

    let rang = 99;
    if ((fKurz && oRoh === fKurz) || oRoh === fTitel || oRoh === fId) {
      rang = 1;
    } else if (
      oOhneNr &&
      ((fKurz && oOhneNr === fKurz) || oOhneNr === fTitel || (fTitelOhneKurz.length >= 3 && oOhneNr === fTitelOhneKurz))
    ) {
      rang = 2;
    } else if (fKurz.length >= 2 && oWoerter.includes(fKurz)) {
      rang = 3;
    } else if (
      oOhneNr.length >= 3 &&
      ((fTitel.length >= 3 && (fTitel.includes(oOhneNr) || oOhneNr.includes(fTitel))) ||
        (fTitelOhneKurz.length >= 3 && (fTitelOhneKurz.includes(oOhneNr) || oOhneNr.includes(fTitelOhneKurz))))
    ) {
      rang = 4;
    }

    if (rang < besterRang) {
      besterRang = rang;
      bester = c;
      if (rang === 1) break;
    }
  }

  return bester;
}

/**
 * Checks whether a whiteboard/lesson Cortex tag belongs to any of a subject's identifiers
 * (`titel`, `kurz`, `id`, or matched folder name).
 */
export function passtCortexName(
  wert: string | null | undefined,
  kandidaten: readonly (string | null | undefined)[],
): boolean {
  if (!wert) return false;
  const ziel = bereinigeName(wert);
  if (!ziel) return false;
  const zielOhneNr = ohneNummerPrefix(wert);
  for (const k of kandidaten) {
    if (!k) continue;
    const norm = bereinigeName(k);
    if (!norm) continue;
    if (ziel === norm || (zielOhneNr && zielOhneNr === norm)) return true;
    const kOhneNr = ohneNummerPrefix(k);
    if (kOhneNr && (ziel === kOhneNr || zielOhneNr === kOhneNr)) return true;
  }
  return false;
}

function extrahiereKapitelNr(titel: string): number | null {
  const m = /^\s*(?:kapitel|chapter|kap\.?|ch\.?)?\s*(\d+)\b/i.exec(titel);
  return m ? Number(m[1]) : null;
}

function hauptTocKapitel(skriptToc: readonly LektionKapitel[] | undefined): LektionKapitel[] {
  if (!skriptToc || skriptToc.length === 0) return [];
  const minEbene = Math.min(...skriptToc.map((k) => k.ebene));
  return skriptToc.filter((k) => k.ebene === minEbene && k.titel.trim().length > 0);
}

/**
 * Groups topics, exercises, whiteboards and lessons into RemNote-style chapters with per-chapter
 * progress bars. Uses subject chapter numbers (`kapitel`) and enriches or falls back to
 * `SkriptCache.toc` of the main script when available.
 */
export function gruppiereNachKapiteln(
  themen: readonly CortexThemaPunkt[],
  aufgaben: readonly CortexAufgabeEintrag[],
  whiteboards: readonly CortexWhiteboardRef[],
  lektionen: readonly CortexLektionRef[],
  skriptToc?: readonly LektionKapitel[],
  optionen?: {
    ohneKapitelTitel?: string;
    fallbackTitel?: string;
    kapitelWort?: string;
  },
): CortexKapitelGruppe[] {
  const ohneTitel = optionen?.ohneKapitelTitel ?? "Weitere Themen";
  const fallbackTitel = optionen?.fallbackTitel ?? "Weitere";
  const kapitelWort = optionen?.kapitelWort ?? "Kapitel";

  const material = ordneMaterialZuThema(themen, whiteboards, lektionen, fallbackTitel);
  const normTitel = themen.map((t) => normalisiere(t.titel.trim()));
  const aufgabenJeThema = new Map<string, CortexAufgabeEintrag[]>();
  const restAufgaben: CortexAufgabeEintrag[] = [];

  for (const a of aufgaben) {
    const idx = findeThemaIndex(themen, normTitel, a.themaId, a.themaTitel, a.titel);
    if (idx >= 0) {
      const id = themen[idx].id;
      const liste = aufgabenJeThema.get(id) ?? [];
      liste.push(a);
      aufgabenJeThema.set(id, liste);
    } else {
      restAufgaben.push(a);
    }
  }

  const punkte: ThemaMaterialPunkt[] = material
    .filter((g) => !g.istFallback)
    .map((g) => ({
      ...g,
      aufgaben: aufgabenJeThema.get(g.id) ?? [],
    }));
  const fallbackMat = material.find((g) => g.istFallback) ?? null;

  const toc = hauptTocKapitel(skriptToc);
  const tocVerwendet = new Set<number>();

  const baueGruppe = (
    id: string,
    nr: number | null,
    titel: string,
    grpPunkte: ThemaMaterialPunkt[],
    extraAufgaben: CortexAufgabeEintrag[] = [],
    istFallback = false,
    seiteVon?: number,
    seiteBis?: number,
  ): CortexKapitelGruppe => {
    const grpThemen = grpPunkte.map((p) => p.thema).filter((t): t is CortexThemaPunkt => t !== null);
    const grpLektionen = grpPunkte.flatMap((p) => p.lektionen);
    const grpAufgaben = [...grpPunkte.flatMap((p) => p.aufgaben), ...extraAufgaben];
    return {
      id,
      nr,
      titel,
      seiteVon,
      seiteBis,
      istFallback,
      fortschritt: berechneCortexFortschritt(grpThemen, grpAufgaben, grpLektionen),
      punkte: grpPunkte,
      aufgaben: grpAufgaben,
    };
  };

  const nachNr = new Map<number, ThemaMaterialPunkt[]>();
  const ohneNr: ThemaMaterialPunkt[] = [];
  for (const p of punkte) {
    const nr = p.thema?.kapitel;
    if (nr != null) {
      const liste = nachNr.get(nr) ?? [];
      liste.push(p);
      nachNr.set(nr, liste);
    } else {
      ohneNr.push(p);
    }
  }

  const kapitelGruppen: CortexKapitelGruppe[] = [];
  const sortierteNrn = [...nachNr.keys()].sort((a, b) => a - b);

  for (const nr of sortierteNrn) {
    const grpPunkte = nachNr.get(nr)!;
    const fachTitel = grpPunkte.find((p) => p.thema?.kapitelTitel?.trim())?.thema?.kapitelTitel?.trim() ?? "";

    // Match corresponding TOC entry by explicit chapter number, normalized title, or 1-based position.
    let tocIdx = toc.findIndex((k, idx) => !tocVerwendet.has(idx) && extrahiereKapitelNr(k.titel) === nr);
    if (tocIdx < 0 && fachTitel) {
      const normFach = bereinigeName(fachTitel);
      tocIdx = toc.findIndex(
        (k, idx) =>
          !tocVerwendet.has(idx) &&
          (ohneNummerPrefix(k.titel) === normFach || bereinigeName(k.titel).includes(normFach)),
      );
    }
    if (tocIdx < 0 && nr >= 1 && nr <= toc.length && !tocVerwendet.has(nr - 1)) {
      tocIdx = nr - 1;
    }

    const tocEintrag = tocIdx >= 0 ? toc[tocIdx] : undefined;
    if (tocIdx >= 0) tocVerwendet.add(tocIdx);

    const titel = fachTitel || tocEintrag?.titel.trim() || `${kapitelWort} ${nr}`;
    kapitelGruppen.push(
      baueGruppe(`kap-${nr}`, nr, titel, grpPunkte, [], false, tocEintrag?.von, tocEintrag?.bis),
    );
  }

  // Remaining TOC chapters (or all TOC chapters when no numbered subject chapters exist).
  const restOhneNr = [...ohneNr];
  const nochRestAufgaben = [...restAufgaben];
  for (let idx = 0; idx < toc.length; idx++) {
    if (tocVerwendet.has(idx)) continue;
    const k = toc[idx];
    const tocOhneNr = ohneNummerPrefix(k.titel);
    const tocNr = extrahiereKapitelNr(k.titel) ?? idx + 1;

    const passPunkte: ThemaMaterialPunkt[] = [];
    for (let i = restOhneNr.length - 1; i >= 0; i--) {
      const pt = bereinigeName(restOhneNr[i].titel);
      if (tocOhneNr.length >= 3 && pt.length >= 3 && (pt.includes(tocOhneNr) || tocOhneNr.includes(pt))) {
        passPunkte.unshift(restOhneNr.splice(i, 1)[0]);
      }
    }
    const passAufgaben: CortexAufgabeEintrag[] = [];
    for (let i = nochRestAufgaben.length - 1; i >= 0; i--) {
      const at = bereinigeName(nochRestAufgaben[i].titel);
      if (tocOhneNr.length >= 3 && at.length >= 3 && (at.includes(tocOhneNr) || tocOhneNr.includes(at))) {
        passAufgaben.unshift(nochRestAufgaben.splice(i, 1)[0]);
      }
    }

    kapitelGruppen.push(
      baueGruppe(`toc-${idx + 1}`, tocNr, k.titel.trim(), passPunkte, passAufgaben, false, k.von, k.bis),
    );
  }

  kapitelGruppen.sort((a, b) => (a.nr ?? Number.MAX_SAFE_INTEGER) - (b.nr ?? Number.MAX_SAFE_INTEGER));

  if (restOhneNr.length > 0) {
    kapitelGruppen.push(baueGruppe("ohne", null, ohneTitel, restOhneNr));
  }

  if (fallbackMat || nochRestAufgaben.length > 0) {
    const fbPunkte: ThemaMaterialPunkt[] = fallbackMat
      ? [{ ...fallbackMat, aufgaben: nochRestAufgaben }]
      : [
          {
            id: "__weitere__",
            titel: fallbackTitel,
            istFallback: true,
            thema: null,
            whiteboards: [],
            lektionen: [],
            aufgaben: nochRestAufgaben,
          },
        ];
    kapitelGruppen.push(baueGruppe("__weitere__", null, fallbackTitel, fbPunkte, [], true));
  }

  return kapitelGruppen;
}

