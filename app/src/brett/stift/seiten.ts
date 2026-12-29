import { invoke } from "@tauri-apps/api/core";
import { lies, loesche } from "../../einstellungen/speicher";
import type { StiftPunkt } from "./eingabe";
import { istSeitenRaster, leseSeitenRaster, schreibeSeitenRaster, type SeitenRaster } from "./raster";

export const SCHREIBBLATT_KEY_PREFIX = "brainfog.brett.schreibblatt.";
export const AUTOSAVE_DEBOUNCE_MS = 400;
/** Semantic ink color resolved to theme `--ink` on screen and dark ink on white export paper. */
export const STANDARD_TINTE = "ink";

const LAST_VAULT_KEY = "lern.letzterVault";
const MAX_BLATT_ID_LEN = 128;
const MAX_DATEI_STAMM_LEN = 200;
const BLATT_TEIL_MUSTER = /^[A-Za-z0-9._-]+$/;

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

export const MAX_SPEICHER_CACHE = 24;

let seitenZaehler = 0;
let aktiverVaultScope: string | null = null;
let vaultScopeGen = 0;
const speicherCache = new Map<string, SchreibblattDaten>();
const schreibKetten = new Map<string, Promise<void>>();
const kettenAbhaengigkeiten = new WeakMap<Promise<void>, Set<Promise<unknown>>>();
const schreibGen = new Map<string, number>();
const cacheGen = new Map<string, number>();
const ungespeichert = new Set<string>();

function kuerzeSpeicherCache(behalten?: string): void {
  if (speicherCache.size <= MAX_SPEICHER_CACHE) return;
  for (const id of speicherCache.keys()) {
    if (speicherCache.size <= MAX_SPEICHER_CACHE) break;
    if (id === behalten || ungespeichert.has(id) || schreibKetten.has(id)) continue;
    speicherCache.delete(id);
  }
}

function leseSpeicherCache(blattId: string): SchreibblattDaten | undefined {
  const wert = speicherCache.get(blattId);
  if (wert !== undefined) {
    speicherCache.delete(blattId);
    speicherCache.set(blattId, wert);
  }
  return wert;
}

function schreibeSpeicherCache(blattId: string, daten: SchreibblattDaten): void {
  speicherCache.delete(blattId);
  speicherCache.set(blattId, daten);
  kuerzeSpeicherCache(blattId);
}

/** Test-only helper to inspect the current in-memory sheet cache size. */
export function speicherCacheGroesseFuerTest(): number {
  return speicherCache.size;
}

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

/** True inside the Tauri desktop shell (checks globals directly so partial `@tauri-apps/api/core` test mocks keep working). */
export function hatTauriSchreibblatt(): boolean {
  if (typeof globalThis === "undefined") return false;
  const g = globalThis as { isTauri?: unknown; __TAURI_INTERNALS__?: unknown };
  return g.isTauri === true || g.__TAURI_INTERNALS__ !== undefined;
}

/** Matches Rust `schreibblatt::schreibblatt_rel_pfad` so invalid/traversal IDs are rejected early. */
export function istGueltigeBlattId(blattId: string): boolean {
  if (!blattId || blattId.length > MAX_BLATT_ID_LEN) return false;
  const teile = blattId.split("::");
  const kodiert: string[] = [];
  for (const teil of teile) {
    if (
      !teil ||
      teil.startsWith(".") ||
      teil.endsWith(".") ||
      teil.includes("..") ||
      !BLATT_TEIL_MUSTER.test(teil)
    ) {
      return false;
    }
    kodiert.push(teil.replace(/_/g, "_u"));
  }
  return `sb-${kodiert.join("_s")}`.length <= MAX_DATEI_STAMM_LEN;
}

/** Sets the active vault scope for browser/test localStorage fallback and clears cached sheets on vault switch. */
export function setzeSchreibblattVaultScope(vaultScope: string | null): void {
  const neu = vaultScope?.trim() || null;
  if (neu !== aktiverVaultScope) {
    aktiverVaultScope = neu;
    vaultScopeGen += 1;
    speicherCache.clear();
    schreibGen.clear();
    cacheGen.clear();
    ungespeichert.clear();
  }
}

/** Test-only helper to clear the in-memory Vault sheet cache between cases. */
export function leereSchreibblattCacheFuerTest(): void {
  vaultScopeGen += 1;
  speicherCache.clear();
  schreibKetten.clear();
  schreibGen.clear();
  cacheGen.clear();
  ungespeichert.clear();
}

function aktuellerVaultScope(): string | null {
  if (aktiverVaultScope) return aktiverVaultScope;
  const gespeichert = lies(LAST_VAULT_KEY)?.trim();
  return gespeichert || null;
}

/** Vault-scoped localStorage key for browser/test fallback, falling back to legacy prefix when unscoped. */
export function schreibblattSpeicherSchluessel(
  blattId: string,
  vaultScope: string | null = aktuellerVaultScope(),
): string {
  if (!vaultScope) return `${SCHREIBBLATT_KEY_PREFIX}${blattId}`;
  return `${SCHREIBBLATT_KEY_PREFIX}${encodeURIComponent(vaultScope)}::${blattId}`;
}

function entferneLegacyLocalStorage(blattId: string): void {
  const alt = `${SCHREIBBLATT_KEY_PREFIX}${blattId}`;
  const aktuell = schreibblattSpeicherSchluessel(blattId);
  loesche(alt);
  if (aktuell !== alt) loesche(aktuell);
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

function bereinigeSchreibblatt(blattId: string, roh: unknown): SchreibblattDaten | null {
  let obj: unknown = roh;
  if (typeof roh === "string") {
    try {
      obj = JSON.parse(roh);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const parsed = obj as Record<string, unknown>;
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
}

function leseAusLocalStorage(blattId: string): SchreibblattDaten | null {
  const schluessel = schreibblattSpeicherSchluessel(blattId);
  const alt = `${SCHREIBBLATT_KEY_PREFIX}${blattId}`;
  const roh = lies(schluessel) ?? (schluessel !== alt ? lies(alt) : null);
  if (!roh) return null;
  return bereinigeSchreibblatt(blattId, roh);
}

/** Loads persisted multi-page sheet state synchronously from cache (Tauri) or vault-scoped localStorage (browser/test). */
export function ladeSchreibblatt(blattId: string): SchreibblattDaten {
  const standard = erstelleSchreibblatt(blattId);
  if (!blattId) return standard;
  if (hatTauriSchreibblatt()) {
    const imCache = leseSpeicherCache(blattId);
    if (imCache) return imCache;
  }
  return leseAusLocalStorage(blattId) ?? standard;
}

/**
 * Loads a sheet from the Vault via Tauri IPC and performs one-time migration of legacy
 * `localStorage` entries (removing the legacy entry only after the Vault write succeeds).
 */
export function ladeSchreibblattAusVault(blattId: string): Promise<SchreibblattDaten> {
  let selbst!: Promise<SchreibblattDaten>;
  selbst = ladeSchreibblattAusVaultIntern(blattId, () => selbst);
  return selbst;
}

async function ladeSchreibblattAusVaultIntern(
  blattId: string,
  eigenesPromise: () => Promise<SchreibblattDaten>,
): Promise<SchreibblattDaten> {
  const standard = erstelleSchreibblatt(blattId);
  if (!blattId) return standard;
  if (!hatTauriSchreibblatt()) return ladeSchreibblatt(blattId);
  if (!istGueltigeBlattId(blattId)) return standard;

  const scopeVorLesen = vaultScopeGen;

  // Drain all writes queued before reading (including W2 behind W1), but never wait on a merge depending on this load.
  let abhaengigerLauf = false;
  let offen = schreibKetten.get(blattId);
  while (offen) {
    await offen.catch(() => {});
    const naechster = schreibKetten.get(blattId);
    if (naechster === offen) break;
    if (naechster && kettenAbhaengigkeiten.get(naechster)?.has(eigenesPromise())) {
      abhaengigerLauf = true;
      break;
    }
    offen = naechster;
  }
  if (vaultScopeGen !== scopeVorLesen) {
    return leseSpeicherCache(blattId) ?? standard;
  }

  // Keep unpersisted in-memory strokes instead of overwriting them with older disk state.
  if (ungespeichert.has(blattId)) {
    const imCache = leseSpeicherCache(blattId);
    if (imCache) return imCache;
  }

  const cacheGenVorLesen = cacheGen.get(blattId) ?? 0;

  try {
    const roh = await invoke<unknown>("schreibblatt_lesen", { blattId });
    const laufender = schreibKetten.get(blattId);
    const hatAbhaengigenMerge =
      abhaengigerLauf ||
      Boolean(laufender && kettenAbhaengigkeiten.get(laufender)?.has(eigenesPromise()));
    if (vaultScopeGen !== scopeVorLesen || (cacheGen.get(blattId) ?? 0) !== cacheGenVorLesen) {
      return leseSpeicherCache(blattId) ?? standard;
    }
    if (ungespeichert.has(blattId)) {
      const imCache = leseSpeicherCache(blattId);
      if (imCache) return imCache;
    }
    if (roh !== null && roh !== undefined) {
      const geladen = bereinigeSchreibblatt(blattId, roh);
      if (geladen) {
        if (!hatAbhaengigenMerge) {
          schreibeSpeicherCache(blattId, geladen);
          entferneLegacyLocalStorage(blattId);
        }
        return geladen;
      }
    } else {
      const imCache = leseSpeicherCache(blattId);
      if (imCache) return imCache;
      const lokal = leseAusLocalStorage(blattId);
      if (lokal) {
        if (!hatAbhaengigenMerge) {
          schreibeSpeicherCache(blattId, lokal);
          // One-time migration: legacy localStorage is removed only inside speichereSchreibblattImVault on success.
          await speichereSchreibblattImVault(lokal);
        }
        return lokal;
      }
      return standard;
    }
  } catch {
    // Fall back to in-memory cache or unmigrated localStorage when no vault is open yet.
  }
  return leseSpeicherCache(blattId) ?? leseAusLocalStorage(blattId) ?? standard;
}

async function schreibeSchreibblattInVaultDirekt(
  blattId: string,
  daten: SchreibblattDaten,
  scopeVorSchreiben: number,
  meineGen: number,
): Promise<boolean> {
  if (vaultScopeGen !== scopeVorSchreiben) return false;
  try {
    await invoke<void>("schreibblatt_speichern", { blattId, daten });
    if (vaultScopeGen === scopeVorSchreiben) {
      entferneLegacyLocalStorage(blattId);
      if (schreibGen.get(blattId) === meineGen) {
        ungespeichert.delete(blattId);
      }
    }
    return true;
  } catch {
    if (vaultScopeGen === scopeVorSchreiben && schreibGen.get(blattId) === meineGen) {
      ungespeichert.add(blattId);
    }
    return false;
  }
}

/**
 * Atomically persists sheet data into the Vault (Tauri) with per-sheet write serialization,
 * or into vault-scoped `localStorage` in browser/test mode. Never writes strokes to `localStorage` in Tauri.
 */
export async function speichereSchreibblattImVault(daten: SchreibblattDaten): Promise<boolean> {
  if (!daten.blattId) return false;
  if (!hatTauriSchreibblatt()) return speichereSchreibblatt(daten);
  if (!istGueltigeBlattId(daten.blattId)) return false;

  schreibeSeitenRaster(daten.blattId, daten.raster);
  const blattId = daten.blattId;
  const scopeVorSchreiben = vaultScopeGen;
  const meineGen = (schreibGen.get(blattId) ?? 0) + 1;
  schreibGen.set(blattId, meineGen);
  cacheGen.set(blattId, (cacheGen.get(blattId) ?? 0) + 1);
  schreibeSpeicherCache(blattId, daten);

  const vorgaenger = schreibKetten.get(blattId);
  let ok = false;
  const lauf = (vorgaenger ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      ok = await schreibeSchreibblattInVaultDirekt(blattId, daten, scopeVorSchreiben, meineGen);
    });
  const vorgaengerAbh = vorgaenger ? kettenAbhaengigkeiten.get(vorgaenger) : undefined;
  if (vorgaengerAbh) kettenAbhaengigkeiten.set(lauf, vorgaengerAbh);
  schreibKetten.set(blattId, lauf);
  await lauf;
  if (schreibKetten.get(blattId) === lauf) {
    schreibKetten.delete(blattId);
    kuerzeSpeicherCache();
  }
  return ok;
}

/** Merges pending local edits onto an in-flight initial Vault load before writing so flushes never clobber disk strokes. */
export function planeMergeSpeichernNachLaden(
  blattId: string,
  ladenPromise: Promise<SchreibblattDaten>,
  lokal: SchreibblattDaten,
  ausgangsStrichIds: ReadonlySet<string>,
): Promise<boolean> {
  if (!blattId || !hatTauriSchreibblatt() || !istGueltigeBlattId(blattId)) {
    return Promise.resolve(false);
  }
  const scopeVorMerge = vaultScopeGen;
  const meineGen = (schreibGen.get(blattId) ?? 0) + 1;
  schreibGen.set(blattId, meineGen);

  const vorgaenger = schreibKetten.get(blattId);
  const geladenSicher = ladenPromise.catch(() => null);
  let ok = false;
  const lauf = Promise.all([(vorgaenger ?? Promise.resolve()).catch(() => {}), geladenSicher]).then(
    async ([, geladen]) => {
      if (vaultScopeGen !== scopeVorMerge) return;
      const ziel = geladen
        ? fuehreSchreibblaetterZusammen(geladen, lokal, ausgangsStrichIds)
        : lokal;
      if (schreibGen.get(blattId) === meineGen) {
        schreibeSeitenRaster(blattId, ziel.raster);
        cacheGen.set(blattId, (cacheGen.get(blattId) ?? 0) + 1);
        schreibeSpeicherCache(blattId, ziel);
      }
      ok = await schreibeSchreibblattInVaultDirekt(blattId, ziel, scopeVorMerge, meineGen);
    },
  );
  const abh = new Set<Promise<unknown>>(vorgaenger ? kettenAbhaengigkeiten.get(vorgaenger) : undefined);
  abh.add(ladenPromise);
  kettenAbhaengigkeiten.set(lauf, abh);
  schreibKetten.set(blattId, lauf);
  return lauf.then(() => {
    if (schreibKetten.get(blattId) === lauf) {
      schreibKetten.delete(blattId);
      kuerzeSpeicherCache();
    }
    return ok;
  });
}

export function speichereSchreibblatt(daten: SchreibblattDaten): boolean {
  if (!daten.blattId) return false;
  if (hatTauriSchreibblatt()) {
    if (!istGueltigeBlattId(daten.blattId)) return false;
    void speichereSchreibblattImVault(daten);
    return true;
  }
  schreibeSeitenRaster(daten.blattId, daten.raster);
  const schluessel = schreibblattSpeicherSchluessel(daten.blattId);
  const alt = `${SCHREIBBLATT_KEY_PREFIX}${daten.blattId}`;
  try {
    localStorage.setItem(schluessel, JSON.stringify(daten));
    if (schluessel !== alt) loesche(alt);
    return true;
  } catch {
    return false;
  }
}

/** Merges Vault strokes underneath concurrent local edits without resurrecting strokes deleted since `bekannteBasisIds`. */
export function fuehreSchreibblaetterZusammen(
  basis: SchreibblattDaten,
  lokal: SchreibblattDaten,
  bekannteBasisIds?: ReadonlySet<string>,
): SchreibblattDaten {
  const anzahl = Math.max(basis.seiten.length, lokal.seiten.length);
  const seiten: SchreibSeite[] = [];
  for (let i = 0; i < anzahl; i++) {
    const b = basis.seiten[i];
    const l = lokal.seiten[i];
    if (b && l) {
      const lokalIds = new Set(l.striche.map((s) => s.id));
      const fehlendeBasis = b.striche.filter((s) => !lokalIds.has(s.id) && !bekannteBasisIds?.has(s.id));
      seiten.push({ id: l.id || b.id, striche: [...fehlendeBasis, ...l.striche] });
    } else if (l) {
      seiten.push(l);
    } else if (b) {
      const striche = bekannteBasisIds ? b.striche.filter((s) => !bekannteBasisIds.has(s.id)) : b.striche;
      seiten.push({ id: b.id, striche });
    }
  }
  return {
    ...lokal,
    seiten: seiten.length > 0 ? seiten : [erstelleLeereSeite("s-1")],
    aktiveSeite: Math.min(Math.max(0, seiten.length - 1), Math.max(0, lokal.aktiveSeite)),
  };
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
  speicherCache.delete(blattId);
  ungespeichert.delete(blattId);
  schreibGen.set(blattId, (schreibGen.get(blattId) ?? 0) + 1);
  cacheGen.set(blattId, (cacheGen.get(blattId) ?? 0) + 1);
  entferneLegacyLocalStorage(blattId);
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
