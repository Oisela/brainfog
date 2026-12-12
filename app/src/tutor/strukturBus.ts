import type { PlanStand } from "../../../typen/PlanStand";
import { tutorBrett, type BrettStrukturMeta } from "../brett/seite";
import type { HansKachelArt } from "./frei/hansKachelBus";

export type StrukturModus = "chat" | "lektion" | "mindmap" | "uebung" | "uebung_mindmap" | null;

export interface UebernommeneTafelDaten {
  art: HansKachelArt;
  html?: string;
  regler?: readonly number[];
  mcWahl?: string | null;
}

export interface UebernommeneKachel {
  id: string;
  titel: string;
  vorlageKey: string;
  quelleHinweis: string;
  tafel?: UebernommeneTafelDaten;
}

export interface PausierterAnker {
  modus: "uebung" | "lektion";
  kapitelIdx: number;
  aufgabeIdx: number;
  titel: string;
  /** Remembered board ID when paused so returning restores the real Vault board too. */
  brettId?: string | null;
  brettTitel?: string | null;
}

export interface StrukturStand {
  modus: StrukturModus;
  kapitelIdx: number;
  aufgabeIdx: number;
  pdfOffen: boolean;
  /** Remembered return anchor when the learner jumps from Übung → Lektion (or back) mid-session. */
  pausiert: PausierterAnker | null;
  /** Tiles explicitly moved from the temporary right-hand Tafel into a Lektion chapter. */
  uebernommen: Record<number, readonly UebernommeneKachel[]>;
  /** Active Vault board ID and dynamic labels synced from the running lesson/exercise. */
  brettId?: string | null;
  titel?: string | null;
  cortex?: string | null;
  kapitelAnzahl?: number | null;
  aufgabeKurz?: string | null;
  alleAufgedeckt?: boolean;
}

export interface WbSpur {
  id: string;
  art: "stift" | "zeigen";
  punkte: Array<{ x: number; y: number }>;
}

export interface WbPfeil {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface WbNotiz {
  id: string;
  art: "text" | "formel";
  x: number;
  y: number;
  inhalt: string;
}

export interface WbZeichnungen {
  pos: Record<string, { x: number; y: number }>;
  spuren: WbSpur[];
  pfeile: WbPfeil[];
  notizen: WbNotiz[];
}

const SPEICHER_KEY = "brainfog.strukturStand";
const WB_SPEICHER_KEY = "brainfog.wbZeichnungen";

const LEER: StrukturStand = {
  modus: null,
  kapitelIdx: 0,
  aufgabeIdx: 0,
  pdfOffen: false,
  pausiert: null,
  uebernommen: {},
  brettId: null,
  titel: null,
  cortex: null,
  kapitelAnzahl: null,
  aufgabeKurz: null,
  alleAufgedeckt: false,
};

function liesGespeichert(): StrukturStand {
  try {
    if (typeof sessionStorage === "undefined") return LEER;
    const roh = sessionStorage.getItem(SPEICHER_KEY);
    if (!roh) return LEER;
    const p = JSON.parse(roh) as Partial<StrukturStand>;
    if (!p || typeof p !== "object") return LEER;
    return {
      ...LEER,
      modus: p.modus ?? null,
      kapitelIdx: typeof p.kapitelIdx === "number" ? p.kapitelIdx : 0,
      aufgabeIdx: typeof p.aufgabeIdx === "number" ? p.aufgabeIdx : 0,
      pdfOffen: Boolean(p.pdfOffen),
      pausiert: p.pausiert && typeof p.pausiert === "object" ? p.pausiert : null,
      uebernommen: p.uebernommen && typeof p.uebernommen === "object" ? p.uebernommen : {},
      brettId: typeof p.brettId === "string" ? p.brettId : null,
      titel: typeof p.titel === "string" ? p.titel : null,
      cortex: typeof p.cortex === "string" ? p.cortex : null,
      kapitelAnzahl: typeof p.kapitelAnzahl === "number" ? p.kapitelAnzahl : null,
      aufgabeKurz: typeof p.aufgabeKurz === "string" ? p.aufgabeKurz : null,
    };
  } catch {
    return LEER;
  }
}

function speichereStand(s: StrukturStand) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (s.modus === null && !s.pausiert) sessionStorage.removeItem(SPEICHER_KEY);
    else sessionStorage.setItem(SPEICHER_KEY, JSON.stringify(s));
  } catch {
    // Storage unavailable in restricted contexts; in-memory state still works.
  }
}

function liesWbZeichnungen(): Record<string, WbZeichnungen> {
  try {
    if (typeof sessionStorage === "undefined") return {};
    const roh = sessionStorage.getItem(WB_SPEICHER_KEY);
    if (!roh) return {};
    const p = JSON.parse(roh) as Record<string, WbZeichnungen>;
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

function speichereWbZeichnungen(w: Record<string, WbZeichnungen>) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (Object.keys(w).length === 0) sessionStorage.removeItem(WB_SPEICHER_KEY);
    else sessionStorage.setItem(WB_SPEICHER_KEY, JSON.stringify(w));
  } catch {
    // Storage unavailable in restricted contexts; in-memory state still works.
  }
}

type Hoerer = () => void;
const hoerer = new Set<Hoerer>();

let uebernommenSeq = 0;
let stand: StrukturStand = liesGespeichert();
let wbZeichnungen: Record<string, WbZeichnungen> = liesWbZeichnungen();

function melde() {
  speichereStand(stand);
  for (const h of hoerer) h();
}

export function strukturKontextText(s: StrukturStand): string | null {
  const hatBrett = Boolean(s.brettId);
  const fachTitel = s.titel?.trim() || (hatBrett ? "Lektion" : "Optik");
  const blattTitel = s.titel?.trim() || (hatBrett ? "Übung" : "Blatt 9");
  const spalten = s.kapitelAnzahl && s.kapitelAnzahl > 0 ? s.kapitelAnzahl : hatBrett ? 1 : 5;
  if (s.modus === "lektion") return `Lektion · ${fachTitel} · Spalte ${s.kapitelIdx + 1}/${spalten}`;
  if (s.modus === "mindmap") return `Lektion · ${fachTitel} · Übersichts-Whiteboard`;
  if (s.modus === "uebung") {
    if (s.aufgabeIdx === 0) return `Übung · ${blattTitel} · Spalte 1 (Theorie)`;
    const nr = s.aufgabeKurz?.trim() || (hatBrett ? String(s.aufgabeIdx) : s.aufgabeIdx === 1 ? "1a" : s.aufgabeIdx === 2 ? "1b" : "2");
    return `Übung · ${blattTitel} · Lösungsblatt (Aufg. ${nr})`;
  }
  if (s.modus === "uebung_mindmap") return `Übung · ${blattTitel} · Abschluss-Whiteboard`;
  return null;
}

/** Maps a real Vault lesson or exercise plan to StrukturArbeitsflaeche state and opens it. */
export function oeffneStrukturFuerPlan(
  brettId: string,
  titel: string,
  p: Pick<PlanStand, "ablauf" | "schritte" | "theorie"> | null,
  cortex?: string | null,
  meta?: BrettStrukturMeta | null,
): boolean {
  if (!p || (p.ablauf !== "lektion" && p.ablauf !== "uebung")) return false;
  const schritte = Array.isArray(p.schritte) ? p.schritte : [];
  const aktIdx = schritte.findIndex((s) => s.stand === "aktuell");
  if (p.ablauf === "lektion") {
    strukturBus.oeffne("lektion", {
      brettId,
      titel,
      cortex: cortex ?? meta?.cortex ?? null,
      kapitelIdx: meta?.kapitelIdx ?? Math.max(0, aktIdx),
    });
    return true;
  }
  // KT1830: exercises (including „Erst Theorie“) start by showing Task 1 first so the tutor can tailor theory tiles to real gaps.
  const aufgabeIdx = meta?.aufgabeIdx ?? (aktIdx >= 0 ? aktIdx + 1 : 1);
  strukturBus.oeffne("uebung", {
    brettId,
    titel,
    cortex: cortex ?? meta?.cortex ?? null,
    aufgabeIdx,
  });
  return true;
}

/**
 * Shared state for the structured Tutor workspace (chapter columns + stacked tiles for Lektion,
 * 2-column Übung with Lösungsblatt, pause/return anchors so the Tutor always knows where we are).
 */
export const strukturBus = {
  abonniere(fn: Hoerer): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  stand(): StrukturStand {
    return stand;
  },
  /** Reloads persisted anchor state from sessionStorage (e.g. after a view remount or in tests). */
  neuLaden() {
    stand = liesGespeichert();
    wbZeichnungen = liesWbZeichnungen();
    for (const h of hoerer) h();
  },
  wbStand(schluessel: string): WbZeichnungen | null {
    return wbZeichnungen[schluessel] ?? null;
  },
  setzeWbStand(schluessel: string, wert: WbZeichnungen | null) {
    if (!wert) {
      if (!(schluessel in wbZeichnungen)) return;
      const neu = { ...wbZeichnungen };
      delete neu[schluessel];
      wbZeichnungen = neu;
    } else {
      wbZeichnungen = { ...wbZeichnungen, [schluessel]: wert };
    }
    speichereWbZeichnungen(wbZeichnungen);
  },
  setzeKontext(daten: {
    brettId?: string | null;
    titel?: string | null;
    cortex?: string | null;
    kapitelAnzahl?: number | null;
    aufgabeKurz?: string | null;
    alleAufgedeckt?: boolean;
  }) {
    const naechster: StrukturStand = {
      ...stand,
      brettId: daten.brettId !== undefined ? daten.brettId : stand.brettId,
      titel: daten.titel !== undefined ? daten.titel : stand.titel,
      cortex: daten.cortex !== undefined ? daten.cortex : stand.cortex,
      kapitelAnzahl: daten.kapitelAnzahl !== undefined ? daten.kapitelAnzahl : stand.kapitelAnzahl,
      aufgabeKurz: daten.aufgabeKurz !== undefined ? daten.aufgabeKurz : stand.aufgabeKurz,
      alleAufgedeckt: daten.alleAufgedeckt !== undefined ? daten.alleAufgedeckt : stand.alleAufgedeckt,
    };
    if (
      naechster.brettId === stand.brettId &&
      naechster.titel === stand.titel &&
      naechster.cortex === stand.cortex &&
      naechster.kapitelAnzahl === stand.kapitelAnzahl &&
      naechster.aufgabeKurz === stand.aufgabeKurz &&
      naechster.alleAufgedeckt === stand.alleAufgedeckt
    ) {
      return;
    }
    stand = naechster;
    melde();
  },
  oeffne(
    modus: Exclude<StrukturModus, null>,
    opts?: {
      kapitelIdx?: number;
      aufgabeIdx?: number;
      pdfOffen?: boolean;
      brettId?: string | null;
      titel?: string | null;
      cortex?: string | null;
    },
  ) {
    const wechselBrett = opts?.brettId !== undefined && opts.brettId !== stand.brettId;
    stand = {
      ...stand,
      modus,
      kapitelIdx: opts?.kapitelIdx ?? (modus === stand.modus && !wechselBrett ? stand.kapitelIdx : 0),
      aufgabeIdx: opts?.aufgabeIdx ?? (modus === stand.modus && !wechselBrett ? stand.aufgabeIdx : 0),
      pdfOffen: opts?.pdfOffen ?? false,
      // #1927: switching to another board (e.g. from VERLAUF) drops any stale return anchor.
      pausiert: wechselBrett ? null : stand.pausiert,
      brettId: opts?.brettId !== undefined ? opts.brettId : stand.brettId,
      titel: opts?.titel !== undefined ? opts.titel : wechselBrett ? null : stand.titel,
      cortex: opts?.cortex !== undefined ? opts.cortex : wechselBrett ? null : stand.cortex,
      kapitelAnzahl: wechselBrett ? null : stand.kapitelAnzahl,
      aufgabeKurz: wechselBrett ? null : stand.aufgabeKurz,
      alleAufgedeckt: wechselBrett ? false : stand.alleAufgedeckt,
    };
    melde();
  },
  loescheRuecksprung() {
    if (!stand.pausiert) return;
    stand = { ...stand, pausiert: null };
    melde();
  },
  wechsleMitRuecksprung(ziel: "lektion" | "uebung", opts?: { kapitelIdx?: number; aufgabeIdx?: number }) {
    const aktBrett = tutorBrett.zustand();
    const vorher: PausierterAnker | null =
      stand.modus === "uebung" || stand.modus === "lektion"
        ? {
            modus: stand.modus,
            kapitelIdx: stand.kapitelIdx,
            aufgabeIdx: stand.aufgabeIdx,
            titel: strukturKontextText(stand) ?? (stand.modus === "uebung" ? "Übung · Blatt 9" : "Lektion · Optik"),
            brettId: stand.brettId ?? aktBrett?.brett ?? null,
            brettTitel: stand.titel ?? aktBrett?.titel ?? null,
          }
        : stand.pausiert;
    stand = {
      ...stand,
      modus: ziel,
      kapitelIdx: opts?.kapitelIdx ?? (ziel === "lektion" ? stand.kapitelIdx : 0),
      aufgabeIdx: opts?.aufgabeIdx ?? (ziel === "uebung" ? stand.aufgabeIdx : 0),
      pausiert: vorher,
    };
    melde();
  },
  zurueckZumPausierten() {
    if (!stand.pausiert) return;
    const ziel = stand.pausiert;
    if (ziel.brettId && tutorBrett.zustand()?.brett !== ziel.brettId) {
      tutorBrett.setze({ art: "brett", brett: ziel.brettId, titel: ziel.brettTitel ?? ziel.titel });
    }
    stand = {
      ...stand,
      modus: ziel.modus,
      kapitelIdx: ziel.kapitelIdx,
      aufgabeIdx: ziel.aufgabeIdx,
      brettId: ziel.brettId ?? stand.brettId ?? null,
      titel: ziel.brettTitel ?? stand.titel ?? null,
      pausiert: null,
    };
    melde();
  },
  setzeKapitel(idx: number) {
    stand = { ...stand, kapitelIdx: idx };
    melde();
  },
  setzeAufgabe(idx: number) {
    stand = { ...stand, aufgabeIdx: idx };
    melde();
  },
  togglePdf() {
    stand = { ...stand, pdfOffen: !stand.pdfOffen };
    melde();
  },
  uebernehmeVonTafel(kachel: Omit<UebernommeneKachel, "id">) {
    const kap = stand.kapitelIdx;
    const bisher = stand.uebernommen[kap] ?? [];
    const neu: UebernommeneKachel = { ...kachel, id: `tafel-${Date.now()}-${++uebernommenSeq}` };
    stand = {
      ...stand,
      modus: stand.modus ?? "lektion",
      uebernommen: { ...stand.uebernommen, [kap]: [...bisher, neu] },
    };
    melde();
  },
  /** Persists post-transfer slider or Multiple Choice edits inside an adopted lesson tile (#1733). */
  aktualisiereUebernommen(
    kapitelIdx: number,
    kachelId: string,
    aenderung: Partial<Pick<UebernommeneTafelDaten, "mcWahl" | "regler">>,
  ) {
    const bisher = stand.uebernommen[kapitelIdx];
    if (!bisher) return;
    let geaendert = false;
    const neuListe = bisher.map((k) => {
      if (k.id !== kachelId) return k;
      const basis: UebernommeneTafelDaten | null =
        k.tafel ??
        (k.vorlageKey.startsWith("tafel:") ? { art: k.vorlageKey.slice("tafel:".length) as HansKachelArt } : null);
      if (!basis) return k;
      const selbeWahl = aenderung.mcWahl === undefined || basis.mcWahl === aenderung.mcWahl;
      const selbeRegler =
        aenderung.regler === undefined ||
        (basis.regler !== undefined &&
          basis.regler.length === aenderung.regler.length &&
          basis.regler.every((v, i) => Math.abs(v - aenderung.regler![i]) < 1e-6));
      if (selbeWahl && selbeRegler) return k;
      geaendert = true;
      return { ...k, tafel: { ...basis, ...aenderung } };
    });
    if (!geaendert) return;
    stand = {
      ...stand,
      uebernommen: { ...stand.uebernommen, [kapitelIdx]: neuListe },
    };
    melde();
  },
  schliesse() {
    wbZeichnungen = {};
    speichereWbZeichnungen(wbZeichnungen);
    const warLeer =
      stand.modus === null &&
      !stand.pausiert &&
      !stand.brettId &&
      !stand.titel &&
      !stand.cortex &&
      stand.kapitelAnzahl === null &&
      stand.aufgabeKurz === null;
    stand = { ...LEER };
    if (warLeer) {
      speichereStand(LEER);
      return;
    }
    melde();
  },
};

// Keep StrukturArbeitsflaeche in sync when an entry point opens a lesson, exercise, or free whiteboard via tutorBrett.
if (typeof tutorBrett?.abonniere === "function") {
  tutorBrett.abonniere(() => {
    const b = tutorBrett.zustand();
    const meta = typeof tutorBrett.meta === "function" ? tutorBrett.meta() : null;
    if (!b || !meta) return;
    if (meta.ablauf === "frei") {
      strukturBus.schliesse();
      return;
    }
    oeffneStrukturFuerPlan(b.brett, b.titel, { ablauf: meta.ablauf, schritte: [] }, null, meta);
  });
}
