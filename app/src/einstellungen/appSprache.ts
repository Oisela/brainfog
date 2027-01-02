import { invoke, isTauri } from "@tauri-apps/api/core";
import { useEffect, useSyncExternalStore } from "react";
import type { SeiteId } from "./seiten";
import { lies, schreib } from "./speicher";

export type AppSprache = "de" | "en";
export type OberflaechenSprache = AppSprache;

export const APP_SPRACHE_KEY = "lern.appSprache";

const zuhoerer = new Set<() => void>();

/** Reads the persisted UI language ("de" by default). */
export function leseAppSprache(): AppSprache {
  return lies(APP_SPRACHE_KEY) === "en" ? "en" : "de";
}

/** Applies the UI language to `<html lang>` without writing storage. */
export function wendeAppSpracheAn(sprache: AppSprache = leseAppSprache()): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = sprache;
  }
}

/** Persists the UI language, updates `<html lang>`, syncs Tauri backend, and notifies active subscribers. */
export function setzeAppSprache(sprache: AppSprache): void {
  const ziel: AppSprache = sprache === "en" ? "en" : "de";
  schreib(APP_SPRACHE_KEY, ziel);
  wendeAppSpracheAn(ziel);
  try {
    if (isTauri()) {
      void invoke("app_sprache_setzen", { sprache: ziel }).catch(() => {});
    }
  } catch {
    // Non-Tauri or test environment.
  }
  for (const fn of zuhoerer) fn();
}

function abonniere(fn: () => void): () => void {
  zuhoerer.add(fn);
  return () => {
    zuhoerer.delete(fn);
  };
}

/** Subscribes to the live UI language and returns `[sprache, setzeAppSprache]`. */
export function useAppSprache(): [AppSprache, (s: AppSprache) => void] {
  const sprache = useSyncExternalStore<AppSprache>(abonniere, leseAppSprache, () => "de");
  useEffect(() => {
    wendeAppSpracheAn(sprache);
  }, [sprache]);
  return [sprache, setzeAppSprache];
}

/** Picks `de` or `en` text for the active language. */
export function uebersetze(sprache: AppSprache, de: string, en: string): string {
  return sprache === "en" ? en : de;
}

/** BCP-47 locale tag matching the active UI language (`de-AT` / `en-US`). */
export function appLocale(sprache: AppSprache = leseAppSprache()): "en-US" | "de-AT" {
  return sprache === "en" ? "en-US" : "de-AT";
}

/** Picks singular (`|n| === 1`) or plural wording for `de` / `en`. */
export function pl(
  sprache: AppSprache,
  n: number,
  de1: string,
  deN: string,
  en1: string,
  enN: string,
): string {
  const einzahl = Math.abs(n) === 1;
  return sprache === "en" ? (einzahl ? en1 : enN) : einzahl ? de1 : deN;
}

/** Formats a `Date` or ISO date string using the active UI locale; returns invalid strings unchanged. */
export function formatiereDatum(
  wert: Date | string,
  optionen?: Intl.DateTimeFormatOptions,
  sprache: AppSprache = leseAppSprache(),
): string {
  let datum: Date;
  let opts = optionen;
  if (typeof wert === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(wert);
    if (m) {
      datum = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
      opts = optionen?.timeZone ? optionen : { ...optionen, timeZone: "UTC" };
    } else {
      datum = new Date(wert);
    }
    if (Number.isNaN(datum.getTime())) return wert;
  } else {
    datum = wert;
    if (Number.isNaN(datum.getTime())) return "";
  }
  return new Intl.DateTimeFormat(appLocale(sprache), opts).format(datum);
}

/** Formats a `Date` or ISO timestamp as a time string in the active UI locale. */
export function formatiereZeit(
  wert: Date | string,
  optionen: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" },
  sprache: AppSprache = leseAppSprache(),
): string {
  const datum = wert instanceof Date ? wert : new Date(wert);
  if (Number.isNaN(datum.getTime())) return typeof wert === "string" ? wert : "";
  return new Intl.DateTimeFormat(appLocale(sprache), optionen).format(datum);
}

/** Formats a finite number using the active UI locale (non-finite inputs become 0). */
export function formatiereZahl(
  wert: number,
  optionen?: Intl.NumberFormatOptions,
  sprache: AppSprache = leseAppSprache(),
): string {
  const zahl = Number.isFinite(wert) ? wert : 0;
  return new Intl.NumberFormat(appLocale(sprache), optionen).format(zahl);
}

/** Formats a USD amount (`1,23 $` in DE, `$1.23` in EN; `kurz` drops `.00` for whole dollars). */
export function formatiereUsd(
  usd: number,
  sprache: AppSprache = leseAppSprache(),
  kurz = false,
): string {
  const wert = Number.isFinite(usd) ? usd : 0;
  const stellen = kurz && Number.isInteger(wert) ? 0 : 2;
  const opts: Intl.NumberFormatOptions = {
    minimumFractionDigits: stellen,
    maximumFractionDigits: stellen,
  };
  if (sprache === "en") {
    const betrag = formatiereZahl(Math.abs(wert), opts, "en");
    return wert < 0 ? `-$${betrag}` : `$${betrag}`;
  }
  return `${formatiereZahl(wert, opts, "de")} $`;
}

/** English titles and subtitles for all 8 consolidated settings pages. */
export const EINSTELLUNGEN_EN: Record<SeiteId, { titel: string; kurz: string }> = {
  darstellung: {
    titel: "Appearance",
    kurz: "Look, app language (DE/EN), typography, and layout. Applies to this device immediately.",
  },
  lernen: {
    titel: "Learning & Writing",
    kurz: "Breaks, daily cap, calendar, news, exam dates, and writing coach.",
  },
  tutor: {
    titel: "Tutor & Voice",
    kurz: "Default model, reasoning effort, verbosity, sessions, speech recognition, voice, and live mode.",
  },
  werkstatt: {
    titel: "Tutor Workshop",
    kurz: "Overview, flowchart, Live Assembler, rules & playbook, 25 templates, admin comprehension test, personal comprehension test, curator simulator, and system diagnostics.",
  },
  verbindungen: {
    titel: "Connections & MCP",
    kurz: "API keys, subscriptions, budget, tutor assignments, and the MCP bridge for Claude & other AIs.",
  },
  dateien: {
    titel: "Files & Data",
    kurz: "Your vaults, per-folder rules, learning vault, backup, and sync.",
  },
  feedback: {
    titel: "Feedback",
    kurz: "What you submitted and replies from the team.",
  },
  ueber: {
    titel: "About & Updates",
    kurz: "Version, update pop-up preview, release notes, and vault info for this app.",
  },
};

export const GRUPPEN_TITEL = {
  lernen: { de: "App & Lernen", en: "App & Learning" },
  system: { de: "System & Cortex", en: "System & Cortex" },
  app: { de: "App-Info", en: "App Info" },
} as const;

/** Typed German base dictionary for shared navigation and UI terms (fallback for missing EN entries). */
export const WOERTERBUCH_DE = {
  startseite: "Startseite",
  tutor: "Tutor",
  gehirn: "Gehirn",
  cortex: "Cortex",
  dateien: "Dateien",
  tafel: "Tafel",
  einstellungen: "Einstellungen",
  wiederholen: "Wiederholen",
  schluss: "Schluss für heute",
  feedback: "Feedback",
  speichern: "Speichern",
  abbrechen: "Abbrechen",
  zurueck: "Zurück",
  schliessen: "Schließen",
  suchen: "Suchen",
  keineTreffer: "Keine Treffer",
  verlauf: "Tutor-Verlauf",
  laedt: "Lädt …",
  schrittVon: "Schritt {nr} von {gesamt}",
} as const;

export type I18nSchluessel = keyof typeof WOERTERBUCH_DE;

export type I18nParams = Record<string, string | number>;

/** Optional English entries; missing or empty values fall back to `WOERTERBUCH_DE`. */
export const WOERTERBUCH_EN = {
  startseite: "Home",
  tutor: "Tutor",
  gehirn: "Brain",
  cortex: "Cortex",
  dateien: "Files",
  tafel: "Board",
  einstellungen: "Settings",
  wiederholen: "Review",
  schluss: "Done for today",
  feedback: "Feedback",
  speichern: "Save",
  abbrechen: "Cancel",
  zurueck: "Back",
  schliessen: "Close",
  suchen: "Search",
  keineTreffer: "No matches",
  verlauf: "Tutor history",
  laedt: "Loading …",
  schrittVon: "Step {nr} of {gesamt}",
} as const satisfies Partial<Record<I18nSchluessel, string>>;

const WOERTERBUCH_EN_LOOKUP: Partial<Record<I18nSchluessel, string>> = WOERTERBUCH_EN;

/** Looks up a typed dictionary key with German fallback and `{name}` placeholder interpolation. */
export function t(
  schluessel: I18nSchluessel,
  params?: I18nParams,
  sprache: OberflaechenSprache = leseAppSprache(),
): string {
  const vorlage =
    sprache === "en"
      ? WOERTERBUCH_EN_LOOKUP[schluessel] || WOERTERBUCH_DE[schluessel]
      : WOERTERBUCH_DE[schluessel];
  if (!params) return vorlage;
  return vorlage.replace(/\{([a-zA-Z0-9_]+)\}/g, (treffer, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : treffer,
  );
}

/** English labels for navigation places and key header/rail actions. */
export const ORTE_EN: Record<string, string> = {
  heute: WOERTERBUCH_EN.startseite,
  tutor: WOERTERBUCH_EN.tutor,
  gehirn: WOERTERBUCH_EN.gehirn,
  faecher: WOERTERBUCH_EN.cortex,
  dateien: WOERTERBUCH_EN.dateien,
  tafel: WOERTERBUCH_EN.tafel,
  einstellungen: WOERTERBUCH_EN.einstellungen,
  wiederholen: WOERTERBUCH_EN.wiederholen,
  schluss: WOERTERBUCH_EN.schluss,
  feedback: WOERTERBUCH_EN.feedback,
};

/** Central dictionary for shared UI strings across shell, settings, and workshop. */
export const APP_WOERTERBUCH = {
  einstellungen: {
    de: WOERTERBUCH_DE.einstellungen,
    en: WOERTERBUCH_EN.einstellungen,
  },
  suchen: {
    de: WOERTERBUCH_DE.suchen,
    en: WOERTERBUCH_EN.suchen,
  },
  keineTreffer: {
    de: WOERTERBUCH_DE.keineTreffer,
    en: WOERTERBUCH_EN.keineTreffer,
  },
  verlauf: {
    de: WOERTERBUCH_DE.verlauf,
    en: WOERTERBUCH_EN.verlauf,
  },
} as const;
