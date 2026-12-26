import type { AppSprache } from "../einstellungen/appSprache";
import type { SeiteId } from "../einstellungen/seiten";
import type { AnsichtId } from "../layout/ansichten";
import type { TutorModus } from "./gefuehrt/api";
import { tutorName } from "./tutorName";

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
  /** `{tutor}` stands for the tutor's name (`tutorName`). */
  text: string;
  textEn?: string;
  /** `null`: disabled command that stays inert in the menu. */
  handlung: Handlung | null;
}

export const KOMMT_SPAETER = "derzeit nicht verfügbar";

/** Returns the localized description of a slash command. */
export function befehlText(b: Befehl, sprache: AppSprache = "de"): string {
  return (sprache === "en" ? (b.textEn ?? b.text) : b.text).replace("{tutor}", tutorName(sprache));
}

/** The one table: command → handling that exists today. Order as in the design. */
export const BEFEHLE: readonly Befehl[] = [
  { name: "/tutor", text: "zum Tutor", textEn: "go to Tutor", handlung: { art: "ort", ansicht: "tutor" } },
  { name: "/ablage", text: "Fächer, Lernpfade, Blätter", textEn: "subjects, learning paths, sheets", handlung: { art: "ort", ansicht: "faecher" } },
  { name: "/notizen", text: "deine Notizen", textEn: "your notes", handlung: { art: "ort", ansicht: "notizen" } },
  { name: "/lernen", text: "Lektionen, eine öffnen", textEn: "lessons, open one", handlung: { art: "ort", ansicht: "lernen" } },
  { name: "/wiederholen", text: "fällige Karten wiederholen", textEn: "review due cards", handlung: { art: "ort", ansicht: "wiederholen" } },
  { name: "/öffnen", text: "eine Notiz öffnen (Strg+O)", textEn: "open a note (Ctrl+O)", handlung: { art: "notiz" } },
  { name: "/erklären", text: "{tutor} erklärt dir etwas", textEn: "{tutor} explains something", handlung: { art: "frage", text: "Erkläre mir " } },
  { name: "/üben", text: "{tutor} fragt dich ab", textEn: "{tutor} quizzes you", handlung: { art: "frage", text: "Frag mich ab zu " } },
  { name: "/vergessen", text: "5 Minuten: Vergessenes zurückholen", textEn: "5 minutes: refresh forgotten topics", handlung: { art: "frage", text: "5 Minuten: Hol mir Vergessenes zurück in " } },
  { name: "/sitzung", text: "geführte Sitzung wählen, frühere Sitzungen", textEn: "choose guided session, past sessions", handlung: { art: "sitzung", modus: null } },
  { name: "/sitzung-lernen", text: "geführt lernen, Schritt für Schritt", textEn: "guided learning, step by step", handlung: { art: "sitzung", modus: "lehren" } },
  { name: "/sitzung-üben", text: "geführt üben, Hinweise nach deinem Versuch", textEn: "guided practice, hints after your attempt", handlung: { art: "sitzung", modus: "ueben" } },
  { name: "/sitzung-aufgabe", text: "eine Aufgabe begleiten lassen", textEn: "work through a task together", handlung: { art: "sitzung", modus: "begleiten" } },
  { name: "/sitzung-quelle", text: "Frage zu einer PDF, mit Seite", textEn: "question about a PDF, with page", handlung: { art: "sitzung", modus: "quelle" } },
  { name: "/blatt", text: "Blatt als PDF oder Foto geben", textEn: "upload sheet as PDF or photo", handlung: { art: "blatt" } },
  { name: "/neu", text: "neuer Chat, der alte bleibt beim Tutor", textEn: "new chat, previous stays in Tutor", handlung: { art: "neu" } },
  { name: "/feedback", text: "Feedback geben (Strg+Umschalt+M)", textEn: "send feedback (Ctrl+Shift+M)", handlung: { art: "feedback", markieren: false } },
  { name: "/markieren", text: "eine Stelle für Feedback markieren", textEn: "mark a spot for feedback", handlung: { art: "feedback", markieren: true } },
  { name: "/hilfe-tasten", text: "Welche Tastenkürzel gibt es?", textEn: "What keyboard shortcuts exist?", handlung: { art: "frage", text: "Welche Tastenkürzel gibt es?" } },
  { name: "/hilfe-wiederholen", text: "Wie funktioniert das Wiederholen?", textEn: "How does review work?", handlung: { art: "frage", text: "Wie funktioniert das Wiederholen?" } },
  { name: "/hilfe-abgabe", text: "Wie reiche ich ein Übungsblatt ein?", textEn: "How do I submit an exercise sheet?", handlung: { art: "frage", text: "Wie reiche ich ein Übungsblatt ein?" } },
  { name: "/pause", text: "Pomodoro einstellen", textEn: "configure Pomodoro", handlung: { art: "einstellung", seite: "lernen" } },
  { name: "/dunkel", text: "dunkles Thema", textEn: "dark theme", handlung: { art: "thema", thema: "dunkel" } },
  { name: "/hell", text: "helles Thema", textEn: "light theme", handlung: { art: "thema", thema: "hell" } },
  { name: "/einstellungen", text: "Verbindungen, Tutor, Darstellung", textEn: "connections, tutor, appearance", handlung: { art: "ort", ansicht: "einstellungen" } },
  { name: "/bau", text: "Bau-Stand, Ideen, Feedback", textEn: "build status, ideas, feedback", handlung: { art: "ort", ansicht: "bau" } },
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
