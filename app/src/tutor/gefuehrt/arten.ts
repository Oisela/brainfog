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

/** A session held outside the app (Claude.ai over MCP) and entered afterwards; never started here. */
const EXTERN: Sitzungsart = {
  modus: "extern",
  name: "Außerhalb der App",
  info: "Eine Sitzung mit Claude außerhalb der App, nachträglich über die MCP-Brücke eingetragen.",
  frage: "",
  platzhalter: "",
};

export function artVon(modus: TutorModus): Sitzungsart {
  if (modus === "extern") return EXTERN;
  return SITZUNGSARTEN.find((a) => a.modus === modus) ?? SITZUNGSARTEN[0];
}
