import { lies, loesche, schreib } from "../../einstellungen/speicher";
import { istFormWerkzeug, type FormWerkzeug } from "./formen";

export type SchreibWerkzeug = "stift" | "marker" | "radierer" | "auswahl" | FormWerkzeug;
export type StiftFarbeId = "ink" | "blau" | "rot" | "gruen" | "ocker";
export type StiftStaerkeId = "fein" | "mittel" | "dick";
export type RadierModus = "strich" | "punkt";

export interface StiftFarbeOption {
  id: StiftFarbeId;
  label: string;
  labelEn: string;
  cssVar: string;
  exportHex: string;
  markerCssVar?: string;
  markerExportHex: string;
}

export interface StiftStaerkeOption {
  id: StiftStaerkeId;
  label: string;
  labelEn: string;
  breite: number;
}

export interface StiftWerkzeugStand {
  werkzeug: SchreibWerkzeug;
  farbe: StiftFarbeId;
  staerke: StiftStaerkeId;
  radierModus: RadierModus;
}

export type StiftFarbPalette = Partial<Record<StiftFarbeId, string>> & { markerInk?: string };

export const STIFT_WERKZEUG_KEY = "brainfog.brett.stift.werkzeug";
export const TEXTMARKER_DECKKRAFT = 0.35;
export const TEXTMARKER_BREITE_FAKTOR = 6;

export const STIFT_FARBEN: readonly StiftFarbeOption[] = [
  { id: "ink", label: "Schwarz", labelEn: "Black", cssVar: "--ink", exportHex: "#111827", markerCssVar: "--pdf-marke", markerExportHex: "#ffd400" },
  { id: "blau", label: "Blau", labelEn: "Blue", cssVar: "--x1", exportHex: "#1d4ed8", markerExportHex: "#3b82f6" },
  { id: "rot", label: "Rot", labelEn: "Red", cssVar: "--bad", exportHex: "#b91c1c", markerExportHex: "#ef4444" },
  { id: "gruen", label: "Grün", labelEn: "Green", cssVar: "--ok", exportHex: "#15803d", markerExportHex: "#22c55e" },
  { id: "ocker", label: "Ocker", labelEn: "Ochre", cssVar: "--x3", exportHex: "#b45309", markerExportHex: "#f97316" },
];

export const STIFT_STAERKEN: readonly StiftStaerkeOption[] = [
  { id: "fein", label: "Dünn", labelEn: "Thin", breite: 1.2 },
  { id: "mittel", label: "Normal", labelEn: "Medium", breite: 2 },
  { id: "dick", label: "Dick", labelEn: "Thick", breite: 4 },
];

export const RADIER_MODI: readonly { id: RadierModus; label: string; labelEn: string }[] = [
  { id: "strich", label: "Strich", labelEn: "Stroke" },
  { id: "punkt", label: "Bereich", labelEn: "Area" },
];

export const STANDARD_STIFT_WERKZEUG: StiftWerkzeugStand = {
  werkzeug: "stift",
  farbe: "ink",
  staerke: "mittel",
  radierModus: "strich",
};

const FARBE_NACH_ID = new Map<string, StiftFarbeOption>(STIFT_FARBEN.map((f) => [f.id, f]));
const STAERKE_NACH_ID = new Map<string, StiftStaerkeOption>(STIFT_STAERKEN.map((s) => [s.id, s]));

function istWerkzeug(v: unknown): v is SchreibWerkzeug {
  return v === "stift" || v === "marker" || v === "radierer" || v === "auswahl" || istFormWerkzeug(v);
}

function istFarbe(v: unknown): v is StiftFarbeId {
  return typeof v === "string" && FARBE_NACH_ID.has(v);
}

function istStaerke(v: unknown): v is StiftStaerkeId {
  return typeof v === "string" && STAERKE_NACH_ID.has(v);
}

function istRadierModus(v: unknown): v is RadierModus {
  return v === "strich" || v === "punkt";
}

function parseStand(roh: string | null): StiftWerkzeugStand {
  if (!roh) return STANDARD_STIFT_WERKZEUG;
  try {
    const parsed = JSON.parse(roh) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return STANDARD_STIFT_WERKZEUG;
    return {
      werkzeug: istWerkzeug(parsed.werkzeug) ? parsed.werkzeug : STANDARD_STIFT_WERKZEUG.werkzeug,
      farbe: istFarbe(parsed.farbe) ? parsed.farbe : STANDARD_STIFT_WERKZEUG.farbe,
      staerke: istStaerke(parsed.staerke) ? parsed.staerke : STANDARD_STIFT_WERKZEUG.staerke,
      radierModus: istRadierModus(parsed.radierModus) ? parsed.radierModus : STANDARD_STIFT_WERKZEUG.radierModus,
    };
  } catch {
    return STANDARD_STIFT_WERKZEUG;
  }
}

let cacheRoh: string | null | undefined;
let cacheStand: StiftWerkzeugStand = STANDARD_STIFT_WERKZEUG;
const hoerer = new Set<() => void>();

function syncCache(): StiftWerkzeugStand {
  const roh = lies(STIFT_WERKZEUG_KEY);
  if (cacheRoh === roh) return cacheStand;
  cacheRoh = roh;
  cacheStand = parseStand(roh);
  return cacheStand;
}

/** Stable snapshot for `useSyncExternalStore`; auto-syncs if `localStorage` changes externally. */
export function leseStiftWerkzeug(): StiftWerkzeugStand {
  return syncCache();
}

export function setzeStiftWerkzeug(teil: Partial<StiftWerkzeugStand>): StiftWerkzeugStand {
  const alt = syncCache();
  const neu: StiftWerkzeugStand = {
    werkzeug: istWerkzeug(teil.werkzeug) ? teil.werkzeug : alt.werkzeug,
    farbe: istFarbe(teil.farbe) ? teil.farbe : alt.farbe,
    staerke: istStaerke(teil.staerke) ? teil.staerke : alt.staerke,
    radierModus: istRadierModus(teil.radierModus) ? teil.radierModus : alt.radierModus,
  };
  if (
    neu.werkzeug === alt.werkzeug &&
    neu.farbe === alt.farbe &&
    neu.staerke === alt.staerke &&
    neu.radierModus === alt.radierModus &&
    cacheRoh !== null &&
    cacheRoh !== undefined
  ) {
    return alt;
  }
  const roh = JSON.stringify(neu);
  schreib(STIFT_WERKZEUG_KEY, roh);
  cacheRoh = lies(STIFT_WERKZEUG_KEY);
  cacheStand = neu;
  for (const fn of hoerer) fn();
  return neu;
}

export function abonniereStiftWerkzeug(fn: () => void): () => void {
  hoerer.add(fn);
  return () => {
    hoerer.delete(fn);
  };
}

/** Computes canonical logical stroke width for the chosen thickness preset and pen/marker mode. */
export function staerkeZuBreite(staerke: StiftStaerkeId, art: "stift" | "marker" = "stift"): number {
  const basis = STAERKE_NACH_ID.get(staerke)?.breite ?? 2;
  return art === "marker" ? basis * TEXTMARKER_BREITE_FAKTOR : basis;
}

/** Resolves semantic ink/marker color IDs to theme palette colors (or crisp export colors on white paper). */
export function loeseStrichFarbe(
  farbe: string | undefined,
  art: "stift" | "marker" | undefined,
  palette?: StiftFarbPalette,
  fuerExport = false,
): string {
  const id = !farbe || farbe === "ink" ? "ink" : farbe;
  const opt = FARBE_NACH_ID.get(id);
  if (!opt) return id;
  if (art === "marker") {
    if (fuerExport) return opt.markerExportHex;
    if (opt.id === "ink") return palette?.markerInk ?? opt.markerExportHex;
    return palette?.[opt.id] ?? opt.markerExportHex;
  }
  if (fuerExport) return opt.exportHex;
  return palette?.[opt.id] ?? opt.exportHex;
}

/** For tests only. */
export function leereStiftWerkzeugFuerTest(): void {
  cacheRoh = undefined;
  cacheStand = STANDARD_STIFT_WERKZEUG;
  loesche(STIFT_WERKZEUG_KEY);
  for (const fn of hoerer) fn();
}
