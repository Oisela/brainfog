import { youtubeVideo } from "../youtube/adresse";
import { invoke } from "@tauri-apps/api/core";
import type { BrettEreignis } from "./api";
import { ausweichen } from "./ausweichen";
import { EINHEIT, huelle, type Kiste } from "./geometrie";
import type { Datei } from "../../../typen/Datei";
import type { Farbe } from "../../../typen/Farbe";

// The right-click menu on the plane and groups (0.8.9, A6; docs/nachbau/obsidian-canvas.md, Teile 6
// und 7): what it lays and how a group finds its tiles. Behaviour after Obsidian Canvas, nothing taken from it.

/** Board element `gruppe` (0.8.9, G1): a frame with a title; what belongs to it is never stored. */
export interface GruppeEl {
  art: "gruppe";
  id: string;
  titel?: string;
  x: number;
  y: number;
  b: number;
  h: number;
  farbe?: Farbe;
}

// Not a type guard: `BrettLiegend` (generated) does not know the art yet, a guard would narrow to `never`.
export const istGruppe = (el: { art: string }) => el.art === "gruppe";

/**
 * Whether a `loesungsblatt` tile is a prepared sheet (LZ1 / AT1673): once loaded (`.lb-titel` in
 * the DOM), only lines with `schicht` (`[data-schicht]` or `.lb-verdeckt` bars) decide — an
 * unprepared growing sheet whose tile was re-laid can also carry `aufgabe` / `angabe` /
 * `ausschnitte`. Before the sheet finishes loading, tile metadata acts only as the initial hint.
 */
export function istVorbereitetesBlatt(
  el: { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] },
  knoten?: ParentNode | null,
): boolean {
  const geladen = !!knoten?.querySelector(".lb-titel");
  const zeile = !!(knoten?.querySelector(".lb-verdeckt") || knoten?.querySelector("[data-schicht]"));
  return geladen ? zeile : !!(zeile || el.aufgabe || el.angabe || el.ausschnitte?.length);
}

/** The title a group shows without one of its own. */
export const GRUPPE = "Gruppe";

/** How far a frame laid around tiles reaches past them, in units; the top leaves room for the title. */
const RAND = 2;
const KOPF = 4;

/**
 * The tiles of group `g` by where they lie (bretter.md: one wholly inside the frame belongs to it),
 * in the measured world pixels of `kisten`; never the group itself.
 */
export function mitglieder(g: string, kisten: ReadonlyMap<string, Kiste>): string[] {
  const r = kisten.get(g);
  if (!r) return [];
  const drin = (k: Kiste) => k.x >= r.x && k.y >= r.y && k.x + k.b <= r.x + r.b && k.y + k.h <= r.y + r.h;
  return [...kisten].filter(([id, k]) => id !== g && drin(k)).map(([id]) => id);
}

/** A new group with `wer: ich`: around these boxes (world pixels) with a margin, or empty at world pixel (px, py). */
export function gruppeLegen(id: string, um: Kiste[], px = 0, py = 0): BrettEreignis {
  const k = huelle(um);
  const rahmen = k
    ? {
        x: Math.floor(k.x / EINHEIT) - RAND,
        y: Math.floor(k.y / EINHEIT) - KOPF,
        b: Math.ceil(k.b / EINHEIT) + 2 * RAND,
        h: Math.ceil(k.h / EINHEIT) + KOPF + RAND,
      }
    : { x: Math.round(px / EINHEIT), y: Math.round(py / EINHEIT), b: 40, h: 30 };
  return { art: "brett_lege", wer: "ich", element: { art: "gruppe", id, titel: GRUPPE, ...rahmen } };
}

/** His new title for a group (point 37): one line of at most 60 characters; `null` for a blank one or the same. */
export function titelNeu(g: GruppeEl, text: string): BrettEreignis | null {
  const t = [...text.replace(/\s+/g, " ").trim()].slice(0, 60).join("");
  return !t || t === (g.titel ?? GRUPPE) ? null : { art: "brett_aendere", wer: "ich", id: g.id, felder: { titel: t } };
}

/** Harmonized default sizes of new tiles laid from the menu, in units (1 unit = 10 px at 100 %; #2451).
 * Notes (`.md` imports) use A4 portrait (60 × 85 -> 600 × 850 px), matching solution sheets (`blatt.rs`). */
const GROESSE = { notiz: [60, 85], pdf: [56, 76], brett: [40, 28], tafel: [96, 54] } as const;

/** A note, a PDF or a whiteboard from the Cortex as a tile with `wer: ich`, its top left at world pixel (px, py). */
export function dateiKachel(art: keyof typeof GROESSE, ziel: string, px: number, py: number, id: string): BrettEreignis {
  const [b, h] = GROESSE[art];
  return { art: "brett_lege", wer: "ich", element: { art, id, ziel, x: Math.round(px / EINHEIT), y: Math.round(py / EINHEIT), b, h } };
}

function istOeffentlicheIpv4(a: number, b: number, c: number): boolean {
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if ((a === 192 && b === 0 && c === 2) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) {
    return false;
  }
  return a < 224;
}

export function istOeffentlicheUrl(roh: string): boolean {
  if (!/^https?:\/\/\S+$/i.test(roh) || /["<>\\`^{}|]/.test(roh)) return false;
  let parsed: URL;
  try {
    parsed = new URL(roh);
  } catch {
    return false;
  }
  if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) {
    return false;
  }
  const rest = roh.slice(parsed.protocol.length + 2);
  const authority = rest.split(/[/?#\\]/, 1)[0];
  if (!authority || authority.includes("@")) return false;
  const host = parsed.hostname.replace(/\.+$/, "").toLowerCase();
  if (!host || host.includes("%")) return false;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  if (host.startsWith("[") && host.endsWith("]")) {
    const ip = host.slice(1, -1);
    if (ip === "::" || ip === "::1") return false;
    const v4Mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(ip);
    if (v4Mapped) {
      const hi = parseInt(v4Mapped[1], 16);
      const lo = parseInt(v4Mapped[2], 16);
      return istOeffentlicheIpv4((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff);
    }
    const first = parseInt(ip.split(":", 1)[0] || "0", 16);
    return (first & 0xfe00) !== 0xfc00 && (first & 0xffc0) !== 0xfe80 && (first & 0xff00) !== 0xff00;
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const oct = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
    return oct.every((n) => n >= 0 && n <= 255) && istOeffentlicheIpv4(oct[0], oct[1], oct[2]);
  }
  const labels = host.split(".");
  return labels.every((l) => l.length > 0) && !labels.every((l) => /^(?:\d+|0x[0-9a-f]*)$/.test(l));
}

/** A web tile with `wer: ich` at world pixel (px, py) (0.9, RW1); `null` if blank or not a public http(s) URL. */
export function webKachel(roh: string, px: number, py: number, id: string): BrettEreignis | null {
  const url = roh.trim();
  if (!istOeffentlicheUrl(url)) return null;
  // A video also needs room for its notes (#1873).
  const [b, h] = youtubeVideo(url) ? [64, 52] : [40, 30];
  return { art: "brett_lege", wer: "ich", element: { art: "web", id, url, x: Math.round(px / EINHEIT), y: Math.round(py / EINHEIT), b, h } };
}

/** A cut-out pulled from a web tile (0.9, RW2), sent from the tile to the board's plane (bubbles). */
export const WEB_ABWURF = "lern:web-ausschnitt";
/** Back from a cut-out to its source (0.9, RW2): the web tile `id` lights up block `stelle`. */
export const WEB_STELLE = "lern:web-stelle";
export interface WebAbwurf {
  von: string;
  url: string;
  titel?: string;
  auszug?: string;
  bild?: string;
  stelle: number;
}

/**
 * The web cut-out `d` as a tile with `wer: ich`, right of its source tile `quelle` (world pixels) and
 * giving way to `andere` like a dropped tile; `heute` is the day it was taken (`YYYY-MM-DD`).
 */
export function webAusschnitt(d: WebAbwurf, quelle: Kiste | undefined, andere: readonly Kiste[], id: string, heute: string): BrettEreignis {
  const [b, h] = d.bild ? [24, 20] : [24, 10];
  const k = { x: quelle ? quelle.x + quelle.b + 2 * EINHEIT : 0, y: quelle?.y ?? 0, b: b * EINHEIT, h: h * EINHEIT };
  // With room for the source line, which stands above a cut-out: several notes land one over the other.
  const zeile = 3 * EINHEIT;
  const [dx, dy] = ausweichen({ ...k, y: k.y - zeile, h: k.h + 2 * zeile }, andere, EINHEIT, EINHEIT);
  // By characters, not UTF-16 units; the core takes a title of 60 and a cut-out of 2000.
  const kurz = (t: string | undefined, n: number) => (t ? [...t].slice(0, n).join("") : undefined);
  const element = {
    art: "web",
    id,
    url: d.url,
    titel: kurz(d.titel, 60),
    auszug: kurz(d.auszug, 2000),
    bild: d.bild,
    stelle: d.stelle,
    von: d.von,
    abgerufen: heute,
    x: Math.round((k.x + dx) / EINHEIT),
    y: Math.round((k.y + dy) / EINHEIT),
    b,
    h,
  };
  return { art: "brett_lege", wer: "ich", element: Object.fromEntries(Object.entries(element).filter(([, v]) => v !== undefined && v !== "")) };
}

/** The dot grid of the plane, in world pixels (`BrettFlaeche`, `raster`). */
export const RASTER = 40;

/**
 * Where a tile with box `k` dragged by (dx, dy) world pixels comes to rest (point 33): with `objekte`
 * an edge or middle closer than `fang` to one of `andere` snaps to it, else with `raster` its corner
 * to the dot grid; each axis on its own.
 */
export function einrasten(k: Kiste, dx: number, dy: number, andere: Kiste[], an: { raster: boolean; objekte: boolean }, fang = 8): [number, number] {
  const achse = (start: number, groesse: number, d: number, linien: number[]) => {
    const ort = start + d;
    if (an.objekte) {
      let best: number | null = null;
      for (const kante of [0, groesse / 2, groesse]) {
        for (const l of linien) {
          const n = l - kante - ort;
          if (Math.abs(n) <= fang && (best === null || Math.abs(n) < Math.abs(best))) best = n;
        }
      }
      if (best !== null) return d + best;
    }
    return an.raster ? Math.round(ort / RASTER) * RASTER - start : d;
  };
  return [
    achse(k.x, k.b, dx, andere.flatMap((o) => [o.x, o.x + o.b / 2, o.x + o.b])),
    achse(k.y, k.h, dy, andere.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])),
  ];
}

/** Pictures the core stores under `anhang/wb/` (`brett_bild_ablegen`), by their ending. */
export const BILD = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" } as const;

let cacheStand = 0;
const dateienCache = new Map<string, Promise<{ vault: string; datei: Datei }[]>>();
const vaultDateienAufgeloest = new Map<string, Datei[]>();
const kachelDateiCache = new Map<string, Promise<[string, Datei] | null>>();
const kachelDateiAufgeloest = new Map<string, [string, Datei]>();
export function leereDateienCache() {
  cacheStand++;
  dateienCache.clear();
  vaultDateienAufgeloest.clear();
  kachelDateiCache.clear();
  kachelDateiAufgeloest.clear();
}
if (typeof window !== "undefined") {
  // Same event name as DATEIEN_GEAENDERT in ../explorer/api; kept literal so partial mocks of ../explorer/api keep working.
  window.addEventListener("lern:dateien-geaendert", leereDateienCache);
}

/** Cached file lookup for a note/PDF tile target (`brett_kachel_datei`), cleared on `DATEIEN_GEAENDERT`. */
export function kachelDatei(ziel: string): Promise<[string, Datei] | null> {
  const hit = kachelDateiCache.get(ziel);
  if (hit) return hit;
  const stand = cacheStand;
  const p = invoke<[string, Datei] | null>("brett_kachel_datei", { ziel })
    .then((gefunden) => {
      if (stand === cacheStand) {
        // Keep only files present on this device; an external sync (e.g. Drive) emits no local event.
        if (gefunden?.[1].da) kachelDateiAufgeloest.set(ziel, gefunden);
        else kachelDateiCache.delete(ziel);
      }
      return gefunden;
    })
    .catch((e) => {
      if (stand === cacheStand) kachelDateiCache.delete(ziel);
      throw e;
    });
  kachelDateiCache.set(ziel, p);
  return p;
}

/** Synchronous snapshot of a previously resolved `kachelDatei(ziel)` lookup so remounted tiles skip the loading state. */
export function kachelDateiBekannt(ziel: string): [string, Datei] | undefined {
  return kachelDateiAufgeloest.get(ziel);
}

/** Synchronous snapshot of previously resolved `vaultDateien(vault)` entries. */
export function vaultDateienBekannt(vault: string): Datei[] | undefined {
  return vaultDateienAufgeloest.get(vault);
}

function ladeBrettDateien(vault: string | null, cortex: string | null, art: "notiz" | "medien" | "tex" | null): Promise<{ vault: string; datei: Datei }[]> {
  const key = `${vault ?? ""}|${cortex ?? ""}|${art ?? ""}`;
  const hit = dateienCache.get(key);
  if (hit) return hit;
  const stand = cacheStand;
  const p = invoke<[string, Datei][]>("brett_dateien", { vault, cortex, art })
    .then((liste) => {
      const eintraege = (liste ?? []).map(([v, datei]) => ({ vault: v, datei }));
      if (stand === cacheStand && vault && !cortex && !art) {
        vaultDateienAufgeloest.set(vault, eintraege.map((e) => e.datei));
      }
      return eintraege;
    })
    .catch((e) => {
      if (stand === cacheStand) dateienCache.delete(key);
      throw e;
    });
  dateienCache.set(key, p);
  return p;
}

/** Known files of one Datei-Vault for note tile wikilinks, cached without walking disk (#2403). */
export function vaultDateien(vault: string): Promise<Datei[]> {
  return ladeBrettDateien(vault, null, null).then((liste) => liste.map((e) => e.datei));
}

/** Known `.tex` files of one Datei-Vault for PDF tiles, cached without walking disk (Karte 3302). */
export function vaultTexDateien(vault: string): Promise<Datei[]> {
  return ladeBrettDateien(vault, null, "tex").then((liste) => liste.map((e) => e.datei));
}

/** All known Datei-Vault files on this device for wikilink autocomplete, from the same cache. */
export function alleBrettDateien(): Promise<Datei[]> {
  return ladeBrettDateien(null, null, null).then((liste) => liste.map((e) => e.datei));
}

/** Every PDF and Markdown note on this device, for "Datei einfügen" (WBB3); from the same cache. */
export async function lesbareDateien(): Promise<{ vault: string; datei: Datei }[]> {
  const liste = await ladeBrettDateien(null, null, null);
  return liste.filter((e) => /\.(pdf|md)$/i.test(e.datei.pfad)).sort((a, b) => a.datei.pfad.localeCompare(b.datei.pfad));
}

/**
 * The files of the Cortex `cortex` on this device for "… aus Cortex hinzufügen" (points 30, 31):
 * notes (`.md`), or media (PDFs and pictures). Uses `brett_dateien` + cache without scanning disk (#2415).
 */
export async function cortexDateien(cortex: string | undefined, art: "notiz" | "medien"): Promise<{ vault: string; datei: Datei }[]> {
  const liste = await ladeBrettDateien(null, cortex ?? null, art);
  return [...liste].sort((a, b) => a.datei.pfad.localeCompare(b.datei.pfad));
}
