import { lies, loesche } from "../../einstellungen/speicher";
import type { StiftPunkt } from "./eingabe";
import { istSeitenRaster, leseSeitenRaster, schreibeSeitenRaster, type SeitenRaster } from "./raster";

export const SCHREIBBLATT_KEY_PREFIX = "brainfog.brett.schreibblatt.";
export const AUTOSAVE_DEBOUNCE_MS = 400;
/** Semantic ink color resolved to theme `--ink` on screen and dark ink on white export paper. */
export const STANDARD_TINTE = "ink";

/** One committed pen/mouse stroke in canonical logical A4 page coordinates. */
export interface SchreibStrich {
  id: string;
  punkte: StiftPunkt[];
  zeigerArt?: string;
  art?: "stift" | "marker";
  /** Draw straight polyline segments instead of quadratic smoothing (used for geometric shapes). */
  eckig?: true;
  farbe: string;
  basisBreite: number;
}

export interface SchreibSeite {
  id: string;
  striche: SchreibStrich[];
}

export interface SchreibblattDaten {
  fassung: 1;
  blattId: string;
  raster: SeitenRaster;
  aktiveSeite: number;
  seiten: SchreibSeite[];
  aktualisiertMs: number;
}

let seitenZaehler = 0;

function neueSeitenId(): string {
  seitenZaehler += 1;
  return `s-${Date.now().toString(36)}-${seitenZaehler}`;
}

export function erstelleLeereSeite(id: string = neueSeitenId()): SchreibSeite {
  return { id, striche: [] };
}

export function erstelleSchreibblatt(blattId: string, raster?: SeitenRaster): SchreibblattDaten {
  return {
    fassung: 1,
    blattId,
    raster: raster ?? leseSeitenRaster(blattId),
    aktiveSeite: 0,
    seiten: [erstelleLeereSeite("s-1")],
    aktualisiertMs: Date.now(),
  };
}

function bereinigeStrich(roh: unknown): SchreibStrich | null {
  if (!roh || typeof roh !== "object") return null;
  const s = roh as Partial<SchreibStrich>;
  if (typeof s.id !== "string" || !Array.isArray(s.punkte)) return null;
  const punkte: StiftPunkt[] = [];
  for (const pt of s.punkte) {
    if (
      pt &&
      typeof pt === "object" &&
      typeof pt.x === "number" &&
      Number.isFinite(pt.x) &&
      typeof pt.y === "number" &&
      Number.isFinite(pt.y)
    ) {
      const p = typeof pt.pressure === "number" && Number.isFinite(pt.pressure) ? pt.pressure : 0.5;
      punkte.push({ x: pt.x, y: pt.y, pressure: p });
    }
  }
  if (punkte.length === 0) return null;
  return {
    id: s.id,
    punkte,
    ...(typeof s.zeigerArt === "string" ? { zeigerArt: s.zeigerArt } : {}),
    ...(s.art === "marker" ? { art: "marker" as const } : {}),
    ...(s.eckig === true ? { eckig: true as const } : {}),
    farbe: typeof s.farbe === "string" && s.farbe.trim() ? s.farbe : STANDARD_TINTE,
    basisBreite: typeof s.basisBreite === "number" && Number.isFinite(s.basisBreite) && s.basisBreite > 0 ? s.basisBreite : 2,
  };
}

/** Loads persisted multi-page sheet state for `blattId`, falling back safely on missing or corrupt data. */
export function ladeSchreibblatt(blattId: string): SchreibblattDaten {
  const standard = erstelleSchreibblatt(blattId);
  if (!blattId) return standard;
  const roh = lies(`${SCHREIBBLATT_KEY_PREFIX}${blattId}`);
  if (!roh) return standard;
  try {
    const parsed = JSON.parse(roh) as Record<string, unknown>;
    const seiten: SchreibSeite[] = Array.isArray(parsed.seiten)
      ? parsed.seiten
          .filter((s: unknown): s is Partial<SchreibSeite> => !!s && typeof s === "object")
          .map((s, idx) => ({
            id: typeof s.id === "string" && s.id ? s.id : `s-${idx + 1}`,
            striche: Array.isArray(s.striche)
              ? s.striche.map(bereinigeStrich).filter((x): x is SchreibStrich => x !== null)
              : [],
          }))
      : [];
    if (seiten.length === 0) seiten.push(erstelleLeereSeite("s-1"));
    const raster = istSeitenRaster(parsed.raster) ? parsed.raster : leseSeitenRaster(blattId);
    const rohIndex = typeof parsed.aktiveSeite === "number" && Number.isInteger(parsed.aktiveSeite) ? parsed.aktiveSeite : 0;
    const aktiveSeite = Math.min(seiten.length - 1, Math.max(0, rohIndex));
    return {
      fassung: 1,
      blattId,
      raster,
      aktiveSeite,
      seiten,
      aktualisiertMs: typeof parsed.aktualisiertMs === "number" ? parsed.aktualisiertMs : Date.now(),
    };
  } catch {
    return standard;
  }
}

export function speichereSchreibblatt(daten: SchreibblattDaten): boolean {
  if (!daten.blattId) return false;
  schreibeSeitenRaster(daten.blattId, daten.raster);
  try {
    localStorage.setItem(`${SCHREIBBLATT_KEY_PREFIX}${daten.blattId}`, JSON.stringify(daten));
    return true;
  } catch {
    return false;
  }
}

const aktiveFlusher = new Map<string, Set<() => void>>();

/** Registers a mounted writing sheet's autosave flush callback so multi-task PDF export flushes sibling tiles too. */
export function registriereSchreibblattFlush(blattId: string, flush: () => void): () => void {
  if (!blattId) return () => {};
  let menge = aktiveFlusher.get(blattId);
  if (!menge) {
    menge = new Set();
    aktiveFlusher.set(blattId, menge);
  }
  menge.add(flush);
  return () => {
    menge.delete(flush);
    if (menge.size === 0) aktiveFlusher.delete(blattId);
  };
}

/** Synchronously flushes all mounted writing sheets matching `basisBlattId` or any `${basisBlattId}::*` task tile. */
export function flusheSchreibblaetterFuerBlatt(basisBlattId: string): void {
  if (!basisBlattId) return;
  const praefix = `${basisBlattId}::`;
  for (const [id, menge] of aktiveFlusher) {
    if (id === basisBlattId || id.startsWith(praefix)) {
      for (const fn of menge) fn();
    }
  }
}

export function loescheSchreibblatt(blattId: string): void {
  if (!blattId) return;
  loesche(`${SCHREIBBLATT_KEY_PREFIX}${blattId}`);
}

export function hatSchreibblattInhalt(daten: SchreibblattDaten): boolean {
  return daten.seiten.length > 1 || daten.seiten.some((s) => s.striche.length > 0);
}

export function setzeBlattRaster(daten: SchreibblattDaten, raster: SeitenRaster): SchreibblattDaten {
  if (daten.raster === raster) return daten;
  return { ...daten, raster, aktualisiertMs: Date.now() };
}

export function wechsleSeite(daten: SchreibblattDaten, index: number): SchreibblattDaten {
  const ziel = Math.min(daten.seiten.length - 1, Math.max(0, Math.trunc(index)));
  if (ziel === daten.aktiveSeite) return daten;
  return { ...daten, aktiveSeite: ziel, aktualisiertMs: Date.now() };
}

export function fuegeSeiteHinzu(daten: SchreibblattDaten): SchreibblattDaten {
  const neu = erstelleLeereSeite();
  const seiten = [...daten.seiten, neu];
  return { ...daten, seiten, aktiveSeite: seiten.length - 1, aktualisiertMs: Date.now() };
}

export function fuegeStrichHinzu(daten: SchreibblattDaten, strich: SchreibStrich): SchreibblattDaten {
  const seiten = daten.seiten.map((s, idx) =>
    idx === daten.aktiveSeite ? { ...s, striche: [...s.striche, strich] } : s,
  );
  return { ...daten, seiten, aktualisiertMs: Date.now() };
}

export function entferneStriche(daten: SchreibblattDaten, ids: ReadonlySet<string>): SchreibblattDaten {
  if (ids.size === 0) return daten;
  const aktuell = daten.seiten[daten.aktiveSeite];
  if (!aktuell || !aktuell.striche.some((s) => ids.has(s.id))) return daten;
  const seiten = daten.seiten.map((s, idx) =>
    idx === daten.aktiveSeite ? { ...s, striche: s.striche.filter((st) => !ids.has(st.id)) } : s,
  );
  return { ...daten, seiten, aktualisiertMs: Date.now() };
}

export function setzeAktiveSeitenStriche(daten: SchreibblattDaten, striche: SchreibStrich[]): SchreibblattDaten {
  const seiten = daten.seiten.map((s, idx) => (idx === daten.aktiveSeite ? { ...s, striche } : s));
  return { ...daten, seiten, aktualisiertMs: Date.now() };
}

export interface AutosavePuffer<T> {
  /** Buffers the latest value and schedules a debounced save. */
  plane(wert: T): void;
  /** Synchronously persists any buffered value and cancels pending timers. Returns true if data was written. */
  flush(): boolean;
  /** True while unsaved changes are buffered. */
  istOffen(): boolean;
  /** Flushes any pending changes before disposal (page switch / unmount). */
  beende(): boolean;
}

/**
 * Lossless debounced autosave buffer: rapid edits coalesce into one save after `verzoegerungMs`,
 * while `flush()` / `beende()` synchronously persist pending data on page switch or unmount.
 */
export function erstelleAutosave<T>(
  speichern: (wert: T) => void,
  verzoegerungMs = AUTOSAVE_DEBOUNCE_MS,
): AutosavePuffer<T> {
  let offen = false;
  let letzter: T | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const loescheTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const flush = (): boolean => {
    loescheTimer();
    if (!offen) return false;
    const wert = letzter as T;
    offen = false;
    speichern(wert);
    return true;
  };

  const plane = (wert: T): void => {
    letzter = wert;
    offen = true;
    loescheTimer();
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, Math.max(0, verzoegerungMs));
  };

  return {
    plane,
    flush,
    istOffen: () => offen,
    beende: flush,
  };
}
