import { useSyncExternalStore } from "react";
import { lies, loesche, schreib } from "../einstellungen/speicher";

export const TABS_KEY = "lern.notizen.tabs";
/** Where earlier versions kept the one open page; read once, so it opens as the first tab. */
const ALT_KEY = "lern.notizen.offen";

/** The open notes as tabs above the page, as in Obsidian. */
export interface TabStand {
  tabs: readonly string[];
  /** The tab on screen; `null` shows the overview of all notes, the tabs stay. */
  aktiv: string | null;
}

export const LEER: TabStand = { tabs: [], aktiv: null };

/**
 * Opens a note. As in Obsidian a click replaces the note of the tab on screen, and `neu` (middle
 * click, Ctrl+click) opens one beside it. A note that already has a tab is not opened twice.
 */
export function oeffne(s: TabStand, id: string, neu = false): TabStand {
  if (s.tabs.includes(id)) return { ...s, aktiv: id };
  const hier = s.aktiv === null ? -1 : s.tabs.indexOf(s.aktiv);
  if (hier < 0) return { tabs: [...s.tabs, id], aktiv: id };
  const tabs = [...s.tabs];
  if (neu) tabs.splice(hier + 1, 0, id);
  else tabs[hier] = id;
  return { tabs, aktiv: id };
}

/** Closes a tab; closing the one on screen shows its right neighbour, else the left one. */
export function schliesse(s: TabStand, id: string): TabStand {
  const i = s.tabs.indexOf(id);
  if (i < 0) return s;
  const tabs = s.tabs.filter((t) => t !== id);
  if (s.aktiv !== id) return { tabs, aktiv: s.aktiv };
  return { tabs, aktiv: tabs[Math.min(i, tabs.length - 1)] ?? null };
}

/** The stored tabs; anything unreadable is no tab. */
export function gemerkt(): TabStand {
  try {
    const roh = lies(TABS_KEY);
    if (roh === null) {
      const alt = lies(ALT_KEY);
      return alt ? { tabs: [alt], aktiv: alt } : LEER;
    }
    const s: unknown = JSON.parse(roh);
    if (typeof s !== "object" || s === null) return LEER;
    const { tabs, aktiv } = s as { tabs?: unknown; aktiv?: unknown };
    const liste = Array.isArray(tabs) ? [...new Set(tabs.filter((t): t is string => typeof t === "string"))] : [];
    return { tabs: liste, aktiv: typeof aktiv === "string" && liste.includes(aktiv) ? aktiv : null };
  } catch {
    return LEER;
  }
}

export interface NotizTabs {
  zustand: () => TabStand;
  abonniere: (f: () => void) => () => void;
  oeffne: (id: string, neu?: boolean) => void;
  schliesse: (id: string) => void;
  /** Shows the overview; the tabs stay. */
  uebersicht: () => void;
  aktiviere: (id: string) => void;
  /**
   * A tab of the last run, not yet seen in this one: if its note is gone (deleted, or by a sync),
   * the tab closes without a word, as the one open page did before.
   */
  ausDemLetztenMal: (id: string) => boolean;
  /** These notes exist, their tabs are ordinary tabs now. */
  bestaetige: (da: (id: string) => boolean) => void;
  /** Reads the stored tabs again, as at the start of the app (tests). */
  vonVorn: () => void;
}

/**
 * The tabs live outside the view: the sidebar's tree, links, thoughts and the quick switcher open
 * notes from anywhere, and the tabs stay when the view changes.
 */
export function neueTabs(start: TabStand = gemerkt()): NotizTabs {
  let z = start;
  let vomLetztenMal = new Set(start.tabs);
  const hoerer = new Set<() => void>();
  function setze(neu: TabStand) {
    if (neu === z) return;
    z = neu;
    schreib(TABS_KEY, JSON.stringify(z));
    loesche(ALT_KEY);
    for (const f of hoerer) f();
  }
  return {
    zustand: () => z,
    abonniere: (f) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    oeffne: (id, neu = false) => {
      vomLetztenMal.delete(id);
      setze(oeffne(z, id, neu));
    },
    schliesse: (id) => setze(schliesse(z, id)),
    uebersicht: () => setze(z.aktiv === null ? z : { ...z, aktiv: null }),
    aktiviere: (id) => setze(z.tabs.includes(id) && z.aktiv !== id ? { ...z, aktiv: id } : z),
    bestaetige: (da) => {
      for (const id of [...vomLetztenMal]) if (da(id)) vomLetztenMal.delete(id);
    },
    ausDemLetztenMal: (id) => vomLetztenMal.has(id),
    vonVorn: () => {
      z = gemerkt();
      vomLetztenMal = new Set(z.tabs);
      for (const f of hoerer) f();
    },
  };
}

export const notizTabs = neueTabs();

export function useNotizTabs(tabs: NotizTabs = notizTabs): TabStand {
  return useSyncExternalStore(tabs.abonniere, tabs.zustand);
}
