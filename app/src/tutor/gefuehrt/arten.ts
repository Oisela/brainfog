import { leseAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import type { TutorModus } from "./api";

export interface Sitzungsart {
  modus: TutorModus;
  name: string;
  /** What the info button says. */
  info: string;
  /** Label of the main field at the start. */
  frage: string;
  platzhalter: string;
}

/** The kinds of session, in the order of the start. The texts are all the explanation there is. */
export const SITZUNGSARTEN: readonly Sitzungsart[] = [
  {
    modus: "lehren",
    name: "Lernen",
    info: "Für Neues oder Wackeliges. Der Tutor fragt kurz, was du schon kannst, schlägt einen Plan vor und geht ihn Schritt für Schritt mit dir durch: Du sagst vorher, was passiert, er erklärt, du beantwortest eine Kontrollfrage.",
    frage: "Was willst du lernen?",
    platzhalter: "z. B. Warum die Periode des Federpendels nicht von der Amplitude abhängt",
  },
  {
    modus: "ueben",
    name: "Üben",
    info: "Für Stoff, den du schon gelernt hast. Du bekommst Aufgaben aus dem Vault oder vom Tutor und rechnest selbst. Hinweise und Lösung gibt es erst nach deinem Versuch, eine Stufe pro Klick.",
    frage: "Was willst du üben?",
    platzhalter: "z. B. Bragg-Reflexion",
  },
  {
    modus: "begleiten",
    name: "Aufgabe begleiten",
    info: "Du bringst eine Aufgabe mit, etwa vom Übungsblatt. Der Tutor rechnet nicht vor: Er schaut auf deinen Versuch und gibt den kleinsten Anstoß. Hinweise und Lösung gibt es erst nach deinem Versuch.",
    frage: "Worum geht es?",
    platzhalter: "z. B. Blatt 3, Aufgabe 2",
  },
  {
    modus: "quelle",
    name: "Frage zur Quelle",
    info: "Du fragst zu einer PDF. Das Programm sucht die passenden Seiten, der Tutor antwortet nur aus ihnen und nennt die Seite. Steht es nicht drin, sagt er das.",
    frage: "Was willst du wissen?",
    platzhalter: "z. B. Wie begründet das Skript das Bloch-Theorem?",
  },
];

const SITZUNGSARTEN_EN: readonly Sitzungsart[] = [
  {
    modus: "lehren",
    name: "Learn",
    info: "For new or shaky material. The tutor briefly checks what you already know, proposes a plan, and walks through it step by step: you predict what happens, it explains, you answer a check question.",
    frage: "What do you want to learn?",
    platzhalter: "e.g. Why the period of a spring pendulum does not depend on amplitude",
  },
  {
    modus: "ueben",
    name: "Practice",
    info: "For material you have already learned. You get tasks from the vault or the tutor and solve them yourself. Hints and solutions appear only after your attempt, one step per click.",
    frage: "What do you want to practice?",
    platzhalter: "e.g. Bragg reflection",
  },
  {
    modus: "begleiten",
    name: "Work on a task",
    info: "You bring a task, e.g. from a problem sheet. The tutor does not solve it for you: it looks at your attempt and gives the smallest nudge. Hints and solutions appear only after your attempt.",
    frage: "What is it about?",
    platzhalter: "e.g. Sheet 3, Problem 2",
  },
  {
    modus: "quelle",
    name: "Ask a source",
    info: "You ask about a PDF. The app finds the relevant pages, and the tutor answers only from them and cites the page. If it's not in there, it says so.",
    frage: "What do you want to know?",
    platzhalter: "e.g. How do the lecture notes justify Bloch's theorem?",
  },
];

/** A session held outside the app (Claude.ai over MCP) and entered afterwards; never started here. */
const EXTERN: Sitzungsart = {
  modus: "extern",
  name: "Außerhalb der App",
  info: "Eine Sitzung mit Claude außerhalb der App, nachträglich über die MCP-Brücke eingetragen.",
  frage: "",
  platzhalter: "",
};

const EXTERN_EN: Sitzungsart = {
  modus: "extern",
  name: "Outside the app",
  info: "A session with Claude outside the app, recorded later via the MCP bridge.",
  frage: "",
  platzhalter: "",
};

export function sitzungsarten(sprache: AppSprache = leseAppSprache()): readonly Sitzungsart[] {
  return sprache === "en" ? SITZUNGSARTEN_EN : SITZUNGSARTEN;
}

export function artVon(modus: TutorModus, sprache: AppSprache = leseAppSprache()): Sitzungsart {
  if (modus === "extern") return sprache === "en" ? EXTERN_EN : EXTERN;
  const liste = sitzungsarten(sprache);
  return liste.find((a) => a.modus === modus) ?? liste[0];
}
