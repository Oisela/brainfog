import { useEffect, useSyncExternalStore } from "react";
import type { SeiteId } from "./seiten";
import { lies, schreib } from "./speicher";

export type AppSprache = "de" | "en";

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

/** Persists the UI language, updates `<html lang>`, and notifies active subscribers. */
export function setzeAppSprache(sprache: AppSprache): void {
  schreib(APP_SPRACHE_KEY, sprache);
  wendeAppSpracheAn(sprache);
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
    kurz: "Overview, flowchart, Live Assembler, rules & playbook, 21 templates, admin A/B, personal A/B, curator simulator, and system diagnostics.",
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

/** English labels for navigation places and key header/rail actions. */
export const ORTE_EN: Record<string, string> = {
  heute: "Home",
  tutor: "Tutor",
  gehirn: "Brain",
  faecher: "Cortex",
  dateien: "Files",
  tafel: "Board",
  einstellungen: "Settings",
  wiederholen: "Review",
  schluss: "Done for today",
  feedback: "Feedback",
};

/** Central dictionary for shared UI strings across shell, settings, and workshop. */
export const APP_WOERTERBUCH = {
  einstellungen: {
    de: "Einstellungen",
    en: "Settings",
  },
  suchen: {
    de: "Suchen",
    en: "Search",
  },
  keineTreffer: {
    de: "Keine Treffer",
    en: "No matches",
  },
  verlauf: {
    de: "Tutor-Verlauf",
    en: "Tutor history",
  },
} as const;
