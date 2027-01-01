import { leseAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { lies, loesche, schreib } from "../../einstellungen/speicher";

export type LatexPanelId = "gliederung" | "editor" | "pdf";

export const LAYOUT_KEY = "lern.latex.layout";

export const PANEL_NAMEN: Record<LatexPanelId, string> = {
  gliederung: "Gliederung",
  editor: ".tex-Editor",
  pdf: "PDF-Vorschau",
};

const PANEL_NAMEN_EN: Record<LatexPanelId, string> = {
  gliederung: "Outline",
  editor: ".tex editor",
  pdf: "PDF preview",
};

export function panelNamenFuer(sprache: AppSprache = leseAppSprache()): Record<LatexPanelId, string> {
  return sprache === "en" ? PANEL_NAMEN_EN : PANEL_NAMEN;
}

export const LAYOUT_GRENZEN = {
  gliederungMin: 120,
  gliederungMax: 420,
  gliederungStandard: 224,
  splitMin: 20,
  splitMax: 80,
  splitStandard: 50,
  konsoleMin: 72,
  konsoleMax: 480,
  konsoleStandard: 160,
} as const;

export interface LatexLayout {
  reihenfolge: LatexPanelId[];
  gliederungBreite: number;
  splitProzent: number;
  konsoleHoehe: number | null;
  gliederungMinimiert: boolean;
  minimiert: LatexPanelId[];
}

const ALLE_PANELS: readonly LatexPanelId[] = ["gliederung", "editor", "pdf"];

export const DEFAULT_LAYOUT: LatexLayout = {
  reihenfolge: [...ALLE_PANELS],
  gliederungBreite: LAYOUT_GRENZEN.gliederungStandard,
  splitProzent: LAYOUT_GRENZEN.splitStandard,
  konsoleHoehe: null,
  gliederungMinimiert: false,
  minimiert: [],
};

export const klemme = (wert: number, min: number, max: number) => Math.min(Math.max(wert, min), max);

function istPanelId(x: unknown): x is LatexPanelId {
  return x === "gliederung" || x === "editor" || x === "pdf";
}

function sauberReihenfolge(raw: unknown): LatexPanelId[] {
  if (!Array.isArray(raw) || raw.length !== ALLE_PANELS.length) return [...ALLE_PANELS];
  const gesehen = new Set<LatexPanelId>();
  for (const x of raw) {
    if (!istPanelId(x) || gesehen.has(x)) return [...ALLE_PANELS];
    gesehen.add(x);
  }
  return raw as LatexPanelId[];
}

function sauberMinimiert(raw: unknown): LatexPanelId[] {
  if (!Array.isArray(raw)) return [];
  const liste = [...new Set(raw.filter((x): x is LatexPanelId => x === "editor" || x === "pdf"))];
  // Never hide both editor and PDF at once.
  return liste.length >= 2 ? ["pdf"] : liste;
}

export function liesLatexLayout(): LatexLayout {
  const raw = lies(LAYOUT_KEY);
  if (!raw) return { ...DEFAULT_LAYOUT, reihenfolge: [...DEFAULT_LAYOUT.reihenfolge], minimiert: [] };
  try {
    const p = JSON.parse(raw) as Partial<Record<keyof LatexLayout, unknown>>;
    const gliederungBreite =
      typeof p.gliederungBreite === "number" && Number.isFinite(p.gliederungBreite)
        ? Math.round(klemme(p.gliederungBreite, LAYOUT_GRENZEN.gliederungMin, LAYOUT_GRENZEN.gliederungMax))
        : LAYOUT_GRENZEN.gliederungStandard;
    const splitProzent =
      typeof p.splitProzent === "number" && Number.isFinite(p.splitProzent)
        ? Math.round(klemme(p.splitProzent, LAYOUT_GRENZEN.splitMin, LAYOUT_GRENZEN.splitMax))
        : LAYOUT_GRENZEN.splitStandard;
    const konsoleHoehe =
      typeof p.konsoleHoehe === "number" && Number.isFinite(p.konsoleHoehe)
        ? Math.round(klemme(p.konsoleHoehe, LAYOUT_GRENZEN.konsoleMin, LAYOUT_GRENZEN.konsoleMax))
        : null;
    return {
      reihenfolge: sauberReihenfolge(p.reihenfolge),
      gliederungBreite,
      splitProzent,
      konsoleHoehe,
      gliederungMinimiert: p.gliederungMinimiert === true,
      minimiert: sauberMinimiert(p.minimiert),
    };
  } catch {
    return { ...DEFAULT_LAYOUT, reihenfolge: [...DEFAULT_LAYOUT.reihenfolge], minimiert: [] };
  }
}

export function schreibLatexLayout(layout: LatexLayout): void {
  schreib(LAYOUT_KEY, JSON.stringify(layout));
}

export function loescheLatexLayout(): void {
  loesche(LAYOUT_KEY);
}

export function istStandardLayout(l: LatexLayout): boolean {
  return (
    l.reihenfolge.every((id, i) => id === DEFAULT_LAYOUT.reihenfolge[i]) &&
    l.gliederungBreite === DEFAULT_LAYOUT.gliederungBreite &&
    l.splitProzent === DEFAULT_LAYOUT.splitProzent &&
    l.konsoleHoehe === DEFAULT_LAYOUT.konsoleHoehe &&
    !l.gliederungMinimiert &&
    l.minimiert.length === 0
  );
}

/** Swaps `id` with its nearest neighbor (optionally restricted to `sichtbar`) in direction `-1` or `1`. */
export function verschiebePanel(
  reihenfolge: readonly LatexPanelId[],
  id: LatexPanelId,
  richtung: -1 | 1,
  sichtbar?: readonly LatexPanelId[],
): LatexPanelId[] {
  const pos = reihenfolge.indexOf(id);
  if (pos < 0) return [...reihenfolge];
  let ziel = pos + richtung;
  while (ziel >= 0 && ziel < reihenfolge.length && sichtbar && !sichtbar.includes(reihenfolge[ziel])) {
    ziel += richtung;
  }
  if (ziel < 0 || ziel >= reihenfolge.length) return [...reihenfolge];
  const neu = [...reihenfolge];
  [neu[pos], neu[ziel]] = [neu[ziel], neu[pos]];
  return neu;
}

/** Swaps two panels in `reihenfolge` (used for drag-and-drop reordering). */
export function tauschePanels(
  reihenfolge: readonly LatexPanelId[],
  quelle: LatexPanelId,
  ziel: LatexPanelId,
): LatexPanelId[] {
  if (quelle === ziel) return [...reihenfolge];
  const i = reihenfolge.indexOf(quelle);
  const j = reihenfolge.indexOf(ziel);
  if (i < 0 || j < 0) return [...reihenfolge];
  const neu = [...reihenfolge];
  [neu[i], neu[j]] = [neu[j], neu[i]];
  return neu;
}
