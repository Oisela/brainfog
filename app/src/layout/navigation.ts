import { createContext, useContext } from "react";
import type { SymbolName } from "../design/SymbolBild";
import type { Stufe } from "../lernen/typen";
import type { AnsichtId } from "./ansichten";

/** A topic whose learning path "Lernen" should open (from a click in "Cortex"). */
export interface LernZiel {
  thema: string;
  titel: string;
  /** One lesson of the topic (a task); without it the topic's learning path. */
  lektion?: string;
  /** The level from the progress log: a single lesson then starts at once, without the choice. */
  stufe?: Stufe;
  /** True when the target is an exercise lesson (routes to `oeffneUebungEinstieg`). */
  uebung?: boolean;
}

/** Tabs of a subject: the four on top and the parts behind "Mehr" (0.8.20, S4). */
export type FachReiter = "themen" | "probe" | "karten" | "stufen" | "aufgaben" | "applets" | "lesen" | "vorlesungen" | "podcasts";

/**
 * The four tabs in their fixed order (Themen, Prüfung, Karten, Mehr). An empty one stays hidden and
 * its key stays with it, so the same digit always leads to the same place. "Mehr" opens its first
 * part.
 */
export const FACH_REITER: readonly { id: FachReiter; titel: string; titelEn: string; symbol: SymbolName; taste: string }[] = [
  { id: "themen", titel: "Themen", titelEn: "Topics", symbol: "themen", taste: "1" },
  { id: "probe", titel: "Prüfung", titelEn: "Exam", symbol: "uhr", taste: "2" },
  { id: "karten", titel: "Karten", titelEn: "Cards", symbol: "wiederholen", taste: "3" },
  { id: "stufen", titel: "Mehr", titelEn: "More", symbol: "inhalt", taste: "4" },
];

/** Behind "Mehr": what left the front of a subject (0.8.20: reading, applets, exam details, stages). */
export const MEHR_REITER: readonly { id: FachReiter; titel: string; titelEn: string }[] = [
  { id: "stufen", titel: "Stufen und Angaben", titelEn: "Levels & details" },
  { id: "aufgaben", titel: "Aufgaben", titelEn: "Exercises" },
  { id: "applets", titel: "Applets", titelEn: "Applets" },
  { id: "lesen", titel: "Lesen", titelEn: "Reading" },
  { id: "vorlesungen", titel: "Vorlesungen", titelEn: "Lectures" },
  { id: "podcasts", titel: "Podcasts", titelEn: "Podcasts" },
];

/** A subject to show in "Cortex", optionally at a chapter and a topic (a grid cell). */
export interface FachZiel {
  fach: string;
  /** Tab of the subject; without one the subject opens on its topics. */
  reiter?: FachReiter;
  /** The sheet to open in "Aufgaben". */
  blatt?: string;
  /** The part of `blatt` to open at (`nr`, as `aufgabe_ziel` in the core names it). */
  nr?: string;
  kapitel?: string;
  thema?: string;
  /** Optional section inside the tab to jump to (e.g. "auswertung" on "probe"). */
  bereich?: "auswertung";
  /** Optional podcast episode slug to open when switching to "podcasts". */
  podcastSlug?: string;
  /** Optional WF6 Steckbrief wizard step (1..5) to open directly, e.g. from "Was fehlt noch". */
  steckbriefSchritt?: 1 | 2 | 3 | 4 | 5;
}

/** The subject that is open, as the sidebar needs it. */
export interface FachOffen {
  fach: string;
  /** Tabs with something in them. */
  reiter: readonly FachReiter[];
  aktuell: FachReiter;
  /** Currently open exercise sheet in this subject, if any. */
  blatt?: string | null;
}

export interface Navigation {
  /** Switches to "Lernen" with the lessons of this topic. */
  lernpfad: (ziel: LernZiel) => void;
  /** The topic "Lernen" was opened for; `null` shows all lessons. */
  lernZiel: LernZiel | null;
  /** Drops the topic filter in "Lernen". */
  alleLektionen: () => void;
  /** Switches to "Cortex" and opens this subject. */
  oeffneFach: (ziel: FachZiel) => void;
  /** The subject "Cortex" was opened for from elsewhere; consumed once. */
  fachZiel: FachZiel | null;
  /** The open subject tells the sidebar about itself; `null` when it closes. */
  meldeFachOffen?: (offen: FachOffen | null) => void;
  /** Switches to "Gehirn" and selects this node. */
  oeffneKnoten: (id: string) => void;
  /** The node "Gehirn" was opened for; cleared when the view is left. */
  knotenZiel: string | null;
  /** Switches to a view. */
  geheZu: (ansicht: AnsichtId) => void;
  /**
   * No sidebar holds the tree of notes, so the view shows it itself. Always true since the header
   * replaced the sidebar (UI-G-1); UI-G-8 drops the field.
   */
  leisteNurSymbole?: boolean;
  /** Counts clicks on places in the header; a click on the current view returns it to its start. */
  leistenKlick: number;
}

/** Outside the shell (tests, playground) navigation does nothing. */
export const NavigationKontext = createContext<Navigation>({
  lernpfad: () => {},
  lernZiel: null,
  alleLektionen: () => {},
  oeffneFach: () => {},
  fachZiel: null,
  oeffneKnoten: () => {},
  knotenZiel: null,
  geheZu: () => {},
  leistenKlick: 0,
});

export function useNavigation(): Navigation {
  return useContext(NavigationKontext);
}

/** The way into "Notizen": a note to open as a whole page, from a topic or a link. */
export interface NotizNavigation {
  /** Switches to "Notizen" and opens this note. */
  oeffneNotiz: (id: string) => void;
  /** The note "Notizen" was opened for; cleared when the view is left. */
  notizZiel: string | null;
}

export const NotizNavigationKontext = createContext<NotizNavigation>({
  oeffneNotiz: () => {},
  notizZiel: null,
});

export function useNotizNavigation(): NotizNavigation {
  return useContext(NotizNavigationKontext);
}
