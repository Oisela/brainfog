import type { SeiteId } from "../einstellungen/seiten";
import type { AnsichtId } from "../layout/ansichten";
import type { TutorModus } from "./gefuehrt/api";

/**
 * What a slash command does. Every kind is something the app already does elsewhere; the bar only
 * reaches it (UI-G-2, entwuerfe/gesamt). `frage` puts a prepared question into the field, it sends
 * nothing by itself.
 */
export type Handlung =
  | { art: "ort"; ansicht: AnsichtId }
  | { art: "frage"; text: string }
  | { art: "feedback"; markieren: boolean }
  | { art: "einstellung"; seite: SeiteId }
  | { art: "thema"; thema: "hell" | "dunkel" }
  | { art: "notiz" }
  | { art: "blatt" }
  | { art: "neu" }
  /** The guided sessions on the page "Tutor", with this kind chosen (`null`: none yet). */
  | { art: "sitzung"; modus: TutorModus | null };

export interface Befehl {
  name: string;
  text: string;
  /** `null`: shown in the design, but the handling comes with the board (UI-G-3 and later). */
  handlung: Handlung | null;
}

export const KOMMT_SPAETER = "kommt mit dem Brett";

/** The one table: command → handling that exists today. Order as in the design. */
export const BEFEHLE: readonly Befehl[] = [
  { name: "/tutor", text: "zum Tutor", handlung: { art: "ort", ansicht: "tutor" } },
  { name: "/ablage", text: "Fächer, Lernpfade, Blätter", handlung: { art: "ort", ansicht: "faecher" } },
  { name: "/notizen", text: "deine Notizen", handlung: { art: "ort", ansicht: "notizen" } },
  { name: "/lernen", text: "Lektionen, eine öffnen", handlung: { art: "ort", ansicht: "lernen" } },
  { name: "/wiederholen", text: "fällige Karten wiederholen", handlung: { art: "ort", ansicht: "wiederholen" } },
  { name: "/öffnen", text: "eine Notiz öffnen (Strg+O)", handlung: { art: "notiz" } },
  { name: "/erklären", text: "Hans erklärt dir etwas", handlung: { art: "frage", text: "Erkläre mir " } },
  { name: "/üben", text: "Hans fragt dich ab", handlung: { art: "frage", text: "Frag mich ab zu " } },
  { name: "/vergessen", text: "5 Minuten: Vergessenes zurückholen", handlung: { art: "frage", text: "5 Minuten: Hol mir Vergessenes zurück in " } },
  { name: "/sitzung", text: "geführte Sitzung wählen, frühere Sitzungen", handlung: { art: "sitzung", modus: null } },
  { name: "/sitzung-lernen", text: "geführt lernen, Schritt für Schritt", handlung: { art: "sitzung", modus: "lehren" } },
  { name: "/sitzung-üben", text: "geführt üben, Hinweise nach deinem Versuch", handlung: { art: "sitzung", modus: "ueben" } },
  { name: "/sitzung-aufgabe", text: "eine Aufgabe begleiten lassen", handlung: { art: "sitzung", modus: "begleiten" } },
  { name: "/sitzung-quelle", text: "Frage zu einer PDF, mit Seite", handlung: { art: "sitzung", modus: "quelle" } },
  { name: "/blatt", text: "Blatt als PDF oder Foto geben", handlung: { art: "blatt" } },
  { name: "/neu", text: "neuer Chat, der alte bleibt beim Tutor", handlung: { art: "neu" } },
  { name: "/feedback", text: "Feedback geben (Strg+Umschalt+M)", handlung: { art: "feedback", markieren: false } },
  { name: "/markieren", text: "eine Stelle für Feedback markieren", handlung: { art: "feedback", markieren: true } },
  { name: "/hilfe-tasten", text: "Welche Tastenkürzel gibt es?", handlung: { art: "frage", text: "Welche Tastenkürzel gibt es?" } },
  { name: "/hilfe-wiederholen", text: "Wie funktioniert das Wiederholen?", handlung: { art: "frage", text: "Wie funktioniert das Wiederholen?" } },
  { name: "/hilfe-abgabe", text: "Wie reiche ich ein Übungsblatt ein?", handlung: { art: "frage", text: "Wie reiche ich ein Übungsblatt ein?" } },
  { name: "/pause", text: "Pomodoro einstellen", handlung: { art: "einstellung", seite: "lernen" } },
  { name: "/dunkel", text: "dunkles Thema", handlung: { art: "thema", thema: "dunkel" } },
  { name: "/hell", text: "helles Thema", handlung: { art: "thema", thema: "hell" } },
  { name: "/einstellungen", text: "Verbindungen, Tutor, Darstellung", handlung: { art: "ort", ansicht: "einstellungen" } },
  { name: "/bau", text: "Bau-Stand, Ideen, Feedback", handlung: { art: "ort", ansicht: "bau" } },
  { name: "/vorrechnen", text: "einen Schritt vorrechnen lassen", handlung: null },
  { name: "/tafel", text: "Tafel wiederholen, Felder verdeckt", handlung: null },
  { name: "/unterlage", text: "Abschnitte und Seiten der Unterlage", handlung: null },
];

/** Umlauts typed plain still match: `/ue` finds `/üben`. */
function glatt(s: string): string {
  return s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
}

/** The commands for what is in the field; empty unless it is a single word starting with `/`. */
export function treffer(eingabe: string): Befehl[] {
  if (!eingabe.startsWith("/") || /\s/.test(eingabe)) return [];
  const q = glatt(eingabe);
  return BEFEHLE.filter((b) => glatt(b.name).startsWith(q));
}
