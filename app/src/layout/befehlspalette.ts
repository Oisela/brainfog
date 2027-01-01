import type { AppSprache } from "../einstellungen/appSprache";

export type BefehlGruppe = "ansicht" | "aktion" | "hilfe";

export interface BefehlEintrag {
  id: string;
  titelDe: string;
  titelEn: string;
  gruppe: BefehlGruppe;
  stichworte: readonly string[];
  kuerzel?: string;
}

export interface StandardBefehleOptionen {
  fokus?: boolean;
  tastaturHilfe?: boolean;
  rundgang?: boolean;
  feedback?: boolean;
}

const ANSICHT_BEFEHLE: readonly BefehlEintrag[] = [
  {
    id: "ansicht:heute",
    titelDe: "Home",
    titelEn: "Home",
    gruppe: "ansicht",
    stichworte: ["heute", "start", "tag", "übersicht", "today", "overview"],
    kuerzel: "Strg+1",
  },
  {
    id: "ansicht:tutor",
    titelDe: "Tutor",
    titelEn: "Tutor",
    gruppe: "ansicht",
    stichworte: ["chat", "ki", "ai", "hans", "lektion", "lernen", "lesson"],
    kuerzel: "Strg+2",
  },
  {
    id: "ansicht:gehirn",
    titelDe: "Gehirn",
    titelEn: "Brain",
    gruppe: "ansicht",
    stichworte: ["graph", "sternbild", "wissen", "netz", "knowledge", "map"],
    kuerzel: "Strg+3",
  },
  {
    id: "ansicht:faecher",
    titelDe: "Cortex",
    titelEn: "Cortex",
    gruppe: "ansicht",
    stichworte: ["fächer", "themen", "prüfung", "subjects", "topics", "exam"],
    kuerzel: "Strg+4",
  },
  {
    id: "ansicht:dateien",
    titelDe: "Dateien",
    titelEn: "Files",
    gruppe: "ansicht",
    stichworte: ["notizen", "pdf", "ordner", "explorer", "vault", "notes"],
    kuerzel: "Strg+5",
  },
  {
    id: "ansicht:bau",
    titelDe: "Bau",
    titelEn: "Build",
    gruppe: "ansicht",
    stichworte: ["werkstatt", "workshop", "entwurf"],
    kuerzel: "Strg+9",
  },
  {
    id: "ansicht:einstellungen",
    titelDe: "Einstellungen",
    titelEn: "Settings",
    gruppe: "ansicht",
    stichworte: ["optionen", "sprache", "design", "dark", "preferences", "theme"],
    kuerzel: "Strg+,",
  },
];

/** Builds the list of views and only the actions that are wired up in the caller. */
export function standardBefehle(optionen: StandardBefehleOptionen = {}): BefehlEintrag[] {
  const liste: BefehlEintrag[] = [...ANSICHT_BEFEHLE];
  if (optionen.fokus) {
    liste.push({
      id: "aktion:fokus",
      titelDe: "Fokus-Modus umschalten",
      titelEn: "Toggle focus mode",
      gruppe: "aktion",
      stichworte: ["konzentration", "vollbild", "zen", "focus", "fullscreen"],
      kuerzel: "Strg+Umschalt+F",
    });
  }
  if (optionen.feedback) {
    liste.push({
      id: "aktion:feedback",
      titelDe: "Feedback senden",
      titelEn: "Send feedback",
      gruppe: "aktion",
      stichworte: ["mitteilung", "fehler", "bug", "meldung", "problem", "report"],
      kuerzel: "Strg+Umschalt+M",
    });
  }
  if (optionen.tastaturHilfe) {
    liste.push({
      id: "hilfe:tastatur",
      titelDe: "Tastaturhilfe öffnen",
      titelEn: "Open keyboard shortcuts",
      gruppe: "hilfe",
      stichworte: ["kürzel", "tasten", "shortcuts", "keys", "help"],
      kuerzel: "?",
    });
  }
  if (optionen.rundgang) {
    liste.push({
      id: "hilfe:rundgang",
      titelDe: "Rundgang / Tutorial starten",
      titelEn: "Start app tour / tutorial",
      gruppe: "hilfe",
      stichworte: ["einführung", "hilfe", "onboarding", "tour", "guide"],
    });
  }
  return liste;
}

export function befehlTitel(eintrag: BefehlEintrag, sprache: AppSprache = "de"): string {
  return sprache === "en" ? eintrag.titelEn : eintrag.titelDe;
}

export function gruppenTitel(gruppe: BefehlGruppe, sprache: AppSprache = "de"): string {
  if (sprache === "en") {
    if (gruppe === "ansicht") return "Views";
    if (gruppe === "aktion") return "Actions";
    return "Help";
  }
  if (gruppe === "ansicht") return "Ansichten";
  if (gruppe === "aktion") return "Aktionen";
  return "Hilfe";
}

function normalisiere(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .trim();
}

function bewerteTerm(eintrag: BefehlEintrag, term: string, sprache: AppSprache): number | null {
  const primaer = normalisiere(sprache === "en" ? eintrag.titelEn : eintrag.titelDe);
  const sekundaer = normalisiere(sprache === "en" ? eintrag.titelDe : eintrag.titelEn);
  const stichworte = eintrag.stichworte.map(normalisiere);

  if (primaer.startsWith(term)) return 0;
  if (sekundaer.startsWith(term)) return 1;
  if (primaer.split(/[\s/-]+/).some((w) => w.startsWith(term))) return 2;
  if (sekundaer.split(/[\s/-]+/).some((w) => w.startsWith(term))) return 3;
  if (stichworte.some((w) => w.startsWith(term))) return 4;
  if (primaer.includes(term)) return 5;
  if (sekundaer.includes(term)) return 6;
  if (stichworte.some((w) => w.includes(term))) return 7;
  return null;
}

/**
 * Accent- and case-insensitive search over DE/EN titles and keywords,
 * ranking prefix matches ahead of substring matches while keeping order on ties.
 */
export function sucheBefehle(
  befehle: readonly BefehlEintrag[],
  query: string,
  sprache: AppSprache = "de",
): BefehlEintrag[] {
  const norm = normalisiere(query);
  if (!norm) return [...befehle];
  const terme = norm.split(/\s+/);

  const treffer: { eintrag: BefehlEintrag; rang: number; index: number }[] = [];
  for (let index = 0; index < befehle.length; index++) {
    const eintrag = befehle[index];
    let gesamt = 0;
    let passt = true;
    for (const term of terme) {
      const rang = bewerteTerm(eintrag, term, sprache);
      if (rang === null) {
        passt = false;
        break;
      }
      gesamt = Math.max(gesamt, rang);
    }
    if (passt) treffer.push({ eintrag, rang: gesamt, index });
  }

  treffer.sort((a, b) => a.rang - b.rang || a.index - b.index);
  return treffer.map((t) => t.eintrag);
}
