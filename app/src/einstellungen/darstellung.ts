import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { lies, schreib } from "./speicher";

// Everything about how the app looks and is arranged, per device (localStorage). The values
// land on <html> as data attributes and CSS variables (design/tokens.css), so every view
// follows a change at once without its own plumbing.

/** The color scheme: Hell, Dunkel, or "system" for light or dark like the OS. One look since 0.8.20. */
export type ThemaWahl = "system" | "hell" | "dunkel";
export type GrundHell = "papier" | "weiss" | "warm";
export type GrundDunkel = "graphit" | "schwarz" | "nacht" | "warm" | "optik";
export type Dichte = "normal" | "kompakt";
/** Reading text: Inter ("sans"), Atkinson Hyperlegible or the serif. */
export type Schrift = "sans" | "atkinson" | "serif";
/** What an applet hears about movement in its `init`. */
export type Animationen = "an" | "aus";
export type Seite = "links" | "rechts";
export type AppletLage = "mitte" | "links" | "rechts";
export type DenkfeldLage = "rechts" | "unten";
/** How far pages grow with the window; reading text keeps its own line length in all three. */
export type Inhaltsbreite = "voll" | "breit" | "mittel";

/** Curated accent presets with tuned contrast for both schemes; custom hex `#rrggbb` is also accepted. */
export const AKZENTE = [
  { id: "salbei", titel: "Salbei", titelEn: "Sage", hell: "#4a5d4e", dunkel: "#a7c0ab" },
  { id: "blau", titel: "Blau", titelEn: "Blue", hell: "#2f5d8a", dunkel: "#8eb8e5" },
  { id: "petrol", titel: "Petrol", titelEn: "Teal", hell: "#246661", dunkel: "#7ec4be" },
  { id: "violett", titel: "Violett", titelEn: "Violet", hell: "#5b538a", dunkel: "#b5aee0" },
  { id: "bernstein", titel: "Bernstein", titelEn: "Amber", hell: "#815113", dunkel: "#e0b56c" },
  { id: "rost", titel: "Rost", titelEn: "Rust", hell: "#944734", dunkel: "#e29a88" },
  { id: "schiefer", titel: "Schiefer", titelEn: "Slate", hell: "#3f4652", dunkel: "#b8c0cc" },
  // The green of the public optics page (assets/site.css), so the app can wear the same look.
  { id: "optik", titel: "Optik", titelEn: "Optics", hell: "#3f6a4c", dunkel: "#9fd0ad" },
] as const;

export const GRUND_HELL: readonly { id: GrundHell; titel: string; titelEn: string; farbe: string; flaeche: string; ink: string; rule: string }[] = [
  { id: "papier", titel: "Papier", titelEn: "Paper", farbe: "#f2f3f3", flaeche: "#fbfcfc", ink: "#1a1d23", rule: "#cdd1d5" },
  { id: "weiss", titel: "Reinweiß", titelEn: "Pure white", farbe: "#ffffff", flaeche: "#f5f6f7", ink: "#1a1d23", rule: "#cdd1d5" },
  { id: "warm", titel: "Warm", titelEn: "Warm", farbe: "#f6f2ea", flaeche: "#fcfaf5", ink: "#1a1d23", rule: "#d5cdbe" },
];

export const GRUND_DUNKEL: readonly { id: GrundDunkel; titel: string; titelEn: string; farbe: string; flaeche: string; ink: string; rule: string }[] = [
  { id: "graphit", titel: "Graphit", titelEn: "Graphite", farbe: "#16181a", flaeche: "#1e2123", ink: "#e6e8ea", rule: "#3b4147" },
  { id: "schwarz", titel: "Tiefschwarz", titelEn: "Pure black", farbe: "#000000", flaeche: "#0c0d0f", ink: "#e6e8ea", rule: "#262a30" },
  { id: "nacht", titel: "Nachtblau", titelEn: "Night blue", farbe: "#0c111a", flaeche: "#141b28", ink: "#e6e8ea", rule: "#2b374d" },
  { id: "warm", titel: "Warmes Schwarz", titelEn: "Warm black", farbe: "#121110", flaeche: "#1b1917", ink: "#e6e8ea", rule: "#3a3530" },
  { id: "optik", titel: "Optik", titelEn: "Optics", farbe: "#141618", flaeche: "#1c1f21", ink: "#e8eaec", rule: "#3a4046" },
];

const HEX_RE = /^#[0-9a-f]{6}$/i;
const HEX_KURZ_RE = /^#([0-9a-f]{3})$/i;

/** Parses `#rgb`, `#rrggbb`, or `rgb(r, g, b)` into `[r, g, b]`. */
export function hexZuRgb(farbe: string): [number, number, number] | null {
  const s = farbe.trim();
  const kurz = HEX_KURZ_RE.exec(s);
  if (kurz) {
    const [r, g, b] = kurz[1].split("").map((c) => parseInt(c + c, 16));
    return [r, g, b];
  }
  if (HEX_RE.test(s)) {
    return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
  }
  const rgb = /^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)/i.exec(s);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function rgbZuHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("")}`;
}

export function relativeLuminanz([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function kontrastVerhaeltnis(c1: [number, number, number], c2: [number, number, number]): number {
  const l1 = relativeLuminanz(c1);
  const l2 = relativeLuminanz(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Active `--paper` color for light or dark mode (reads CSS `--paper` when present, else preset table). */
export function aktiverPapierHex(modus?: "hell" | "dunkel"): string {
  const ds = typeof document !== "undefined" ? document.documentElement.dataset : undefined;
  const m = modus ?? (ds?.theme === "dunkel" || ds?.theme === "hell" ? ds.theme : aufgeloestesThema(aktuell.thema));
  if (typeof document !== "undefined") {
    const css = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
    const rgb = css ? hexZuRgb(css) : null;
    if (rgb && (m === "dunkel") === (relativeLuminanz(rgb) < 0.5)) return rgbZuHex(rgb);
  }
  if (m === "dunkel") {
    const id = ds?.grundDunkel ?? aktuell.grundDunkel;
    return (GRUND_DUNKEL.find((g) => g.id === id) ?? GRUND_DUNKEL[0]).farbe;
  }
  const id = ds?.grundHell ?? aktuell.grundHell;
  return (GRUND_HELL.find((g) => g.id === id) ?? GRUND_HELL[0]).farbe;
}

/** Adjusts a custom hex color by lightening (on dark paper) or darkening (on light paper) to reach WCAG AA (`4.5:1`). */
export function kontrastFarbe(farbe: string, grundHex = aktiverPapierHex(), minKontrast = 4.5): string {
  const rgb = hexZuRgb(farbe);
  const grund = hexZuRgb(grundHex);
  if (!rgb || !grund) return farbe;
  if (kontrastVerhaeltnis(rgb, grund) >= minKontrast) return rgbZuHex(rgb);
  const ziel: [number, number, number] = relativeLuminanz(grund) < 0.5 ? [255, 255, 255] : [0, 0, 0];
  let lo = 0;
  let hi = 1;
  let best = ziel;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const kandidat: [number, number, number] = [
      Math.round(rgb[0] + (ziel[0] - rgb[0]) * mid),
      Math.round(rgb[1] + (ziel[1] - rgb[1]) * mid),
      Math.round(rgb[2] + (ziel[2] - rgb[2]) * mid),
    ];
    if (kontrastVerhaeltnis(kandidat, grund) >= minKontrast) {
      best = kandidat;
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return rgbZuHex(best);
}

/** Resolves a preset ID or custom `#rrggbb` to its concrete hex color for `modus`. */
export function akzentHex(wert: string, modus: "hell" | "dunkel"): string {
  const preset = AKZENTE.find((a) => a.id === wert);
  if (preset) return preset[modus];
  if (HEX_RE.test(wert)) return wert.toLowerCase();
  return AKZENTE[0][modus];
}

/** High-contrast foreground (white or dark ink) for any `#rrggbb` accent background. */
export function aufAkzent(hex: string): string {
  const rgb = hexZuRgb(hex);
  if (!rgb) return "#ffffff";
  return kontrastVerhaeltnis(rgb, [22, 24, 26]) >= kontrastVerhaeltnis(rgb, [255, 255, 255]) ? "#16181a" : "#ffffff";
}

function parseAkzent(wert: unknown, standard: string): string {
  if (typeof wert !== "string") return standard;
  if (AKZENTE.some((a) => a.id === wert)) return wert;
  if (HEX_RE.test(wert)) return wert.toLowerCase();
  return standard;
}

export interface Darstellung {
  thema: ThemaWahl;
  /** Separate accent & surface choices for light and dark mode (4. 12.). */
  akzentHell: string;
  akzentDunkel: string;
  grundHell: GrundHell;
  grundDunkel: GrundDunkel;
  dichte: Dichte;
  schrift: Schrift;
  lesemodus: boolean;
  /** Reading text size in px. */
  lesetext: number;
  /** Coupled letter and word spacing increase in percent (0 = unchanged). */
  leseabstand: number;
  /** Maximum reading line width in ch. */
  zeilenbreite: number;
  /** The app's own switch; the system's wish for less motion is not asked (30. 11.). */
  wenigerBewegung: boolean;
  leiste: Seite;
  breite: Inhaltsbreite;
  /** Where the applet stands in the lesson player. */
  appletLage: AppletLage;
  denkfeld: DenkfeldLage;
  /** Width of the applet column relative to the text column (1 = equal). */
  appletBreite: number;
}

/** The look of the optics page in one go: its dark sheet and its green in both modes; the light background stays the learner's. */
export const OPTIK_THEMA: Partial<Darstellung> = {
  grundDunkel: "optik",
  akzentHell: "optik",
  akzentDunkel: "optik",
};

export const LESETEXT_MIN = 12;
/** Upper bound in px (≈ 26 pt at 96 dpi, Rello & Baeza-Yates). */
export const LESETEXT_MAX = 35;
export const LESEABSTAND_MIN = 0;
export const LESEABSTAND_MAX = 14;
export const ZEILENBREITE_MIN = 40;
export const ZEILENBREITE_MAX = 90;
export const APPLET_BREITE_MIN = 1;
export const APPLET_BREITE_MAX = 2.5;

/** Coupled letter and word spacing for reading text (Zorzi et al. 2012); 0 keeps both "normal". */
export function leseAbstandCss(prozent: number): { zeichen: string; wort: string } {
  const p = zahl(prozent, LESEABSTAND_MIN, LESEABSTAND_MAX, STANDARD.leseabstand, 1);
  if (p === 0) return { zeichen: "normal", wort: "normal" };
  return {
    zeichen: `${(p / 100).toFixed(2)}em`,
    wort: `${((p * 2) / 100).toFixed(2)}em`,
  };
}

/** The defaults. Light, not "system", so the app starts light even on a dark OS (18. 11.). */
export const STANDARD: Darstellung = {
  thema: "hell",
  akzentHell: "salbei",
  akzentDunkel: "salbei",
  grundHell: "papier",
  grundDunkel: "graphit",
  dichte: "normal",
  schrift: "sans",
  lesemodus: false,
  lesetext: 16,
  leseabstand: 0,
  zeilenbreite: 68,
  wenigerBewegung: false,
  leiste: "links",
  breite: "voll",
  appletLage: "mitte",
  denkfeld: "rechts",
  appletBreite: 2,
};

const KEY = "lern.darstellung";
// Older single settings, read once so nobody loses their choice.
const ALT_THEMA = "lern.thema";
const ALT_LESETEXT = "lern.lesetext";

function eines<T extends string>(wert: unknown, erlaubt: readonly T[], standard: T): T {
  return erlaubt.includes(wert as T) ? (wert as T) : standard;
}

function zahl(wert: unknown, min: number, max: number, standard: number, schritt: number): number {
  const n = typeof wert === "number" ? wert : Number(wert);
  if (wert === null || wert === undefined || wert === "" || !Number.isFinite(n)) return standard;
  const gerundet = Math.round(n / schritt) * schritt;
  return Math.min(max, Math.max(min, Number(gerundet.toFixed(2))));
}

/** Reads stored settings; anything missing or broken falls back to its default. */
export function parseDarstellung(json: string | null, alt: { thema?: string | null; lesetext?: string | null } = {}) {
  let roh: Record<string, unknown> = {};
  if (json) {
    try {
      const v: unknown = JSON.parse(json);
      if (v && typeof v === "object" && !Array.isArray(v)) roh = v as Record<string, unknown>;
    } catch {
      // Broken JSON: defaults.
    }
  }
  if (roh.thema === undefined && alt.thema) roh.thema = alt.thema;
  if (roh.lesetext === undefined && alt.lesetext) roh.lesetext = alt.lesetext;
  const d: Darstellung = {
    // The old scheme "Papier" and the color worlds went into the one look (0.8.20): Papier was light.
    thema: eines(roh.thema === "papier" ? "hell" : roh.thema, ["system", "hell", "dunkel"], STANDARD.thema),
    akzentHell: parseAkzent(roh.akzentHell, STANDARD.akzentHell),
    akzentDunkel: parseAkzent(roh.akzentDunkel, STANDARD.akzentDunkel),
    grundHell: eines(roh.grundHell, ["papier", "weiss", "warm"], STANDARD.grundHell),
    grundDunkel: eines(roh.grundDunkel, ["graphit", "schwarz", "nacht", "warm", "optik"], STANDARD.grundDunkel),
    dichte: eines(roh.dichte, ["normal", "kompakt"], STANDARD.dichte),
    schrift: eines(roh.schrift, ["sans", "atkinson", "serif"], STANDARD.schrift),
    lesemodus: roh.lesemodus === true,
    lesetext: zahl(roh.lesetext, LESETEXT_MIN, LESETEXT_MAX, STANDARD.lesetext, 1),
    leseabstand: zahl(roh.leseabstand, LESEABSTAND_MIN, LESEABSTAND_MAX, STANDARD.leseabstand, 1),
    zeilenbreite: zahl(roh.zeilenbreite, ZEILENBREITE_MIN, ZEILENBREITE_MAX, STANDARD.zeilenbreite, 1),
    // Before 0.8.20 this was "Animationen" (an, dezent, aus): whoever had turned them down keeps that.
    wenigerBewegung:
      typeof roh.wenigerBewegung === "boolean" ? roh.wenigerBewegung : roh.animationen === "aus" || roh.animationen === "dezent",
    leiste: eines(roh.leiste, ["links", "rechts"], STANDARD.leiste),
    breite: eines(roh.breite, ["voll", "breit", "mittel"], STANDARD.breite),
    appletLage: eines(roh.appletLage, ["mitte", "links", "rechts"], STANDARD.appletLage),
    denkfeld: eines(roh.denkfeld, ["rechts", "unten"], STANDARD.denkfeld),
    appletBreite: zahl(roh.appletBreite, APPLET_BREITE_MIN, APPLET_BREITE_MAX, STANDARD.appletBreite, 0.1),
  };
  return d;
}

export function ladeDarstellung(): Darstellung {
  return parseDarstellung(lies(KEY), { thema: lies(ALT_THEMA), lesetext: lies(ALT_LESETEXT) });
}

export function speichereDarstellung(d: Darstellung): void {
  schreib(KEY, JSON.stringify(d));
}

function systemDunkel(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

/** "hell" or "dunkel" for a choice; "system" asks the operating system. */
export function aufgeloestesThema(wahl: ThemaWahl, dunkel = systemDunkel()): "hell" | "dunkel" {
  if (wahl === "system") return dunkel ? "dunkel" : "hell";
  return wahl;
}

let aktuell: Darstellung = STANDARD;
let gemeldeteFarbe: string | null = null;

export function wendeDarstellungAn(d: Darstellung, wurzel: HTMLElement = document.documentElement): void {
  aktuell = d;
  const ds = wurzel.dataset;
  const modus = aufgeloestesThema(d.thema);
  ds.theme = modus;
  if (d.grundHell !== STANDARD.grundHell) ds.grundHell = d.grundHell;
  else delete ds.grundHell;
  if (d.grundDunkel !== STANDARD.grundDunkel) ds.grundDunkel = d.grundDunkel;
  else delete ds.grundDunkel;
  const akzentWahl = modus === "dunkel" ? d.akzentDunkel : d.akzentHell;
  if (akzentWahl === "salbei") {
    wurzel.style.removeProperty("--accent");
    wurzel.style.removeProperty("--accent-soft");
    wurzel.style.removeProperty("--on-accent");
  } else {
    const roh = akzentHex(akzentWahl, modus);
    const hex = AKZENTE.some((a) => a.id === akzentWahl) ? roh : kontrastFarbe(roh, aktiverPapierHex(modus), 4.5);
    wurzel.style.setProperty("--accent", hex);
    wurzel.style.setProperty("--accent-soft", `color-mix(in srgb, ${hex} ${modus === "dunkel" ? "20%" : "14%"}, var(--paper))`);
    wurzel.style.setProperty("--on-accent", aufAkzent(hex));
  }
  ds.dichte = d.dichte;
  ds.schrift = d.schrift;
  if (d.lesemodus) ds.lesemodus = "an";
  else delete ds.lesemodus;
  ds.anim = d.wenigerBewegung ? "aus" : "an";
  ds.leiste = d.leiste;
  ds.breite = d.breite;
  ds.applet = d.appletLage;
  ds.denkfeld = d.denkfeld;
  wurzel.style.setProperty("--lesetext", `${d.lesetext}px`);
  const abstand = leseAbstandCss(d.leseabstand);
  wurzel.style.setProperty("--lese-zeichenabstand", abstand.zeichen);
  wurzel.style.setProperty("--lese-wortabstand", abstand.wort);
  wurzel.style.setProperty("--zeile-max", `${d.zeilenbreite}ch`);
  wurzel.style.setProperty("--applet-anteil", `${d.appletBreite}fr`);
  // Tell the Tauri shell the active paper color so the next window opens in it without flashing.
  // The read-only Glasbox window may not call this; a rejected call would show up in the trace.
  if (wurzel === document.documentElement && "__TAURI_INTERNALS__" in window && location.hash !== "#glassbox") {
    const farbe = getComputedStyle(wurzel).getPropertyValue("--paper").trim();
    if (farbe !== gemeldeteFarbe) {
      gemeldeteFarbe = farbe;
      void invoke("fenster_farbe", { farbe }).catch(() => {});
    }
  }
}

/** Whether the learner asked the app for less movement (the switch, as last applied). */
export function wenigerBewegung(): boolean {
  return aktuell.wenigerBewegung;
}

/** The same for the applet's `init`. */
export function aktuelleAnimationen(): Animationen {
  return aktuell.wenigerBewegung ? "aus" : "an";
}

/** Follows the OS theme while "System" is chosen. Call once at start. */
export function folgeSystemThema(): void {
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    if (aktuell.thema === "system") wendeDarstellungAn(aktuell);
  });
}

/** Current settings plus a setter that applies at once (live preview) and stores per device. */
export function useDarstellung(): [Darstellung, (aenderung: Partial<Darstellung>) => void] {
  const [d, setD] = useState<Darstellung>(() => aktuell);
  useEffect(() => setD(aktuell), []);
  const aendere = useCallback((aenderung: Partial<Darstellung>) => {
    const neu = { ...aktuell, ...aenderung };
    wendeDarstellungAn(neu);
    speichereDarstellung(neu);
    setD(neu);
  }, []);
  return [d, aendere];
}
