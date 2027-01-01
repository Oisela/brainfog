import { uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { normalisiere } from "../lernen/liste";
import type { PostenStand } from "./fachApi";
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
  stand?: PostenStand;
  uebung?: UebungStand | null;
  erledigt?: boolean;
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
