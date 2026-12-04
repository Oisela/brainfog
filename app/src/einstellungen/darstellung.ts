import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { lies, schreib } from "./speicher";

// Everything about how the app looks and is arranged, per device (localStorage). The values
// land on <html> as data attributes and CSS variables (design/tokens.css), so every view
// follows a change at once without its own plumbing.

/** The color scheme: Hell, Dunkel, or "system" for light or dark like the OS. One look since 0.8.20. */
export type ThemaWahl = "system" | "hell" | "dunkel";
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

export interface Darstellung {
  thema: ThemaWahl;
  dichte: Dichte;
  schrift: Schrift;
  lesemodus: boolean;
  /** Reading text size in px. */
  lesetext: number;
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

export const LESETEXT_MIN = 12;
export const LESETEXT_MAX = 24;
export const APPLET_BREITE_MIN = 1;
export const APPLET_BREITE_MAX = 2.5;

/** The defaults. Light, not "system", so the app starts light even on a dark OS (18. 11.). */
export const STANDARD: Darstellung = {
  thema: "hell",
  dichte: "normal",
  schrift: "sans",
  lesemodus: false,
  lesetext: 16,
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
    dichte: eines(roh.dichte, ["normal", "kompakt"], STANDARD.dichte),
    schrift: eines(roh.schrift, ["sans", "atkinson", "serif"], STANDARD.schrift),
    lesemodus: roh.lesemodus === true,
    lesetext: zahl(roh.lesetext, LESETEXT_MIN, LESETEXT_MAX, STANDARD.lesetext, 1),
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
  ds.theme = aufgeloestesThema(d.thema);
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
  wurzel.style.setProperty("--applet-anteil", `${d.appletBreite}fr`);
  // Tell the Tauri shell the active paper color so the next window opens in it without flashing.
  if (wurzel === document.documentElement && "__TAURI_INTERNALS__" in window) {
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
