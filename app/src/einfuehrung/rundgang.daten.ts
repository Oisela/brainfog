import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import type { AnsichtId } from "../layout/ansichten";

export type EinfuehrungModus = "rundgang" | "lektion";

export interface EinfuehrungSchritt {
  readonly id: string;
  readonly titel: string;
  readonly nutzen: string;
  readonly tipps: readonly [string, string];
  readonly beispiel?: string;
  readonly ziel?: AnsichtId;
}

interface TextPaar {
  readonly de: string;
  readonly en: string;
}

interface RohSchritt {
  readonly id: string;
  readonly titel: TextPaar;
  readonly nutzen: TextPaar;
  readonly tipps: readonly [TextPaar, TextPaar];
  readonly beispiel?: TextPaar;
  readonly ziel?: AnsichtId;
}

const APP_RUNDGANG_ROH: readonly RohSchritt[] = [
  {
    id: "home",
    titel: { de: "Home & Tagesplan", en: "Home & Daily Plan" },
    nutzen: {
      de: "Hier siehst du auf einen Blick, was heute ansteht und wo du direkt weiterlernst.",
      en: "See at a glance what is due today and where to pick up right away.",
    },
    tipps: [
      {
        de: "Mit einem Klick auf den Hauptknopf startest du die nächste Lektion oder Wiederholung.",
        en: "One click on the main button starts your next lesson or review.",
      },
      {
        de: "Mit Strg+1 kehrst du jederzeit von jeder Ansicht zurück nach Home.",
        en: "Press Ctrl+1 from any view to return to Home.",
      },
    ],
    ziel: "heute",
  },
  {
    id: "dateien",
    titel: { de: "Dateien & Cortex", en: "Files & Cortex" },
    nutzen: {
      de: "Unter Dateien liegen Skripte und Notizen, im Cortex behältst du Fächer, Themen und Fristen im Blick.",
      en: "Files holds your scripts and notes, while Cortex tracks subjects, topics, and deadlines.",
    },
    tipps: [
      {
        de: "Öffne PDFs oder Notizen direkt in Dateien (Strg+5) und verlinke wichtige Stellen.",
        en: "Open PDFs or notes directly in Files (Ctrl+5) and link key passages.",
      },
      {
        de: "Im Cortex (Strg+4) siehst du pro Fach, welche Themen sitzen und was bald geprüft wird.",
        en: "In Cortex (Ctrl+4), check which topics are solid and which exams are coming up.",
      },
    ],
    ziel: "dateien",
  },
  {
    id: "tutor",
    titel: { de: "Tutor & Whiteboard", en: "Tutor & Whiteboard" },
    nutzen: {
      de: "Der Tutor erklärt Schritt für Schritt auf dem Whiteboard und reagiert auf deine Fragen und Skizzen.",
      en: "The Tutor explains step by step on the whiteboard and responds to your questions and sketches.",
    },
    tipps: [
      {
        de: "Mit Alt+T öffnest oder schließt du die Tutor-Leiste in jeder Lernansicht.",
        en: "Press Alt+T to open or close the Tutor bar from any learning view.",
      },
      {
        de: "Mit Strg+V fügst du Screenshots direkt in die Eingabe ein oder zeichnest auf der Tafel.",
        en: "Paste screenshots with Ctrl+V into the prompt or sketch directly on the board.",
      },
    ],
    ziel: "tutor",
  },
  {
    id: "wiederholen",
    titel: { de: "Wiederholen & Gehirn", en: "Review & Brain" },
    nutzen: {
      de: "Fällige Karten festigen dein Wissen im richtigen Abstand, und das Gehirn zeigt Zusammenhänge zwischen Themen.",
      en: "Due cards reinforce knowledge at the right interval, and Brain maps how topics connect.",
    },
    tipps: [
      {
        de: "Bewerte Karten beim Wiederholen schnell per Tastatur mit 1, 2 oder 3.",
        en: "Rate review cards quickly from the keyboard using 1, 2, or 3.",
      },
      {
        de: "Öffne das Gehirn (Strg+3), um verwandte Konzepte und Lücken als Netz zu sehen.",
        en: "Open Brain (Ctrl+3) to explore connected concepts and gaps as a graph.",
      },
    ],
    ziel: "wiederholen",
  },
];

const LEKTION_TUTORIAL_ROH: readonly RohSchritt[] = [
  {
    id: "thema-vorwissen",
    titel: { de: "Thema & Vorwissen kurz wählen", en: "Pick topic & prior knowledge" },
    nutzen: {
      de: "Vor dem Start wählst du Thema und Stufe, damit Erklärungstiefe und Hilfen zu deinem Stand passen.",
      en: "Before starting, pick the topic and level so explanations and hints match what you already know.",
    },
    beispiel: {
      de: "Mini-Beispiel: Impulserhaltung — Stufe C mit Erklärung, H mit Hilfe oder A aus dem Kopf.",
      en: "Mini example: Momentum conservation — level C with explanation, H with hints, or A from memory.",
    },
    tipps: [
      {
        de: "Wähle C für neue Themen und wechsle später auf H oder A, sobald das Grundprinzip sitzt.",
        en: "Pick C for new topics and move to H or A once the core idea clicks.",
      },
      {
        de: "Die nächste passende Lektion startest du direkt über Home oder den Cortex.",
        en: "Launch the next fitting lesson right from Home or Cortex.",
      },
    ],
  },
  {
    id: "kacheln-whiteboard",
    titel: { de: "Kacheln & Denkfrage auf dem Whiteboard", en: "Tiles & check question on the whiteboard" },
    nutzen: {
      de: "Jede Lektion baut sich Kachel für Kachel auf dem Whiteboard auf und prüft dein Verständnis mit kurzen Denk- oder Kontrollfragen.",
      en: "Each lesson unfolds tile by tile on the whiteboard and checks understanding with short thinking or check questions.",
    },
    beispiel: {
      de: "Mini-Beispiel: Erst die Herleitung als Kachel, dann eine kurze Kontrollfrage, bevor die nächste Kachel erscheint.",
      en: "Mini example: First the derivation tile, then a quick check question before the next tile appears.",
    },
    tipps: [
      {
        de: "Nutze Leertaste oder → für den nächsten Schritt und Strg+Enter zum Prüfen deiner Antwort.",
        en: "Use Space or → for the next step and Ctrl+Enter to submit your answer.",
      },
      {
        de: "Wenn du hängst, zeigt H einen Hinweis und W wechselt sauber zur Erklärung.",
        en: "If you get stuck, press H for a hint or W to move cleanly to the explanation.",
      },
    ],
  },
  {
    id: "nachfragen-markieren",
    titel: { de: "Nachfragen, Markieren & Weiter", en: "Ask, highlight & continue" },
    nutzen: {
      de: "Bei offenen Fragen hakst du direkt beim Tutor nach, markierst wichtige Stellen und gehst im eigenen Tempo weiter.",
      en: "Whenever something is unclear, ask the Tutor directly, highlight key spots, and continue at your own pace.",
    },
    beispiel: {
      de: "Mini-Beispiel: Eine Formel auf der Tafel markieren, kurz nach dem Vorzeichen fragen und danach zur Bilanz weitergehen.",
      en: "Mini example: Highlight a formula on the board, ask about a sign convention, then continue to the summary.",
    },
    tipps: [
      {
        de: "Markiere auf der Tafel mit M oder stelle kurze Rückfragen direkt in der Tutor-Leiste.",
        en: "Use M to highlight on the board or ask quick follow-up questions in the Tutor bar.",
      },
      {
        de: "Am Ende zeigt die Bilanz, was sitzt und welches Thema als Nächstes sinnvoll ist.",
        en: "At the end, the summary shows what stuck and which topic makes sense next.",
      },
    ],
  },
];

function lokalisiere(schritt: RohSchritt, sprache: AppSprache): EinfuehrungSchritt {
  const t = (p: TextPaar) => uebersetze(sprache, p.de, p.en);
  return {
    id: schritt.id,
    titel: t(schritt.titel),
    nutzen: t(schritt.nutzen),
    tipps: [t(schritt.tipps[0]), t(schritt.tipps[1])],
    beispiel: schritt.beispiel ? t(schritt.beispiel) : undefined,
    ziel: schritt.ziel,
  };
}

/** Returns the localized steps for the App tour (4 steps) or Lesson tutorial (3 steps). */
export function einfuehrungSchritte(
  modus: EinfuehrungModus,
  sprache: AppSprache = leseAppSprache(),
): readonly EinfuehrungSchritt[] {
  const quelle = modus === "lektion" ? LEKTION_TUTORIAL_ROH : APP_RUNDGANG_ROH;
  return quelle.map((s) => lokalisiere(s, sprache));
}
