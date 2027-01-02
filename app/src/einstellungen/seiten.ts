import type { SymbolName } from "../design/SymbolBild";
import { lies, schreib } from "./speicher";

// The settings are pages, one at a time, picked in a sub-navigation on the left. The page is
// remembered per device and shows in the address (`#einstellungen/<seite>`), so a link or a
// reload lands on it again.

export type SeiteId =
  | "darstellung"
  | "lernen"
  | "tutor"
  | "werkstatt"
  | "verbindungen"
  | "dateien"
  | "feedback"
  | "ueber";

export type SeitenGruppe = "lernen" | "system" | "app";

/** A page of the settings, or (with its own ids) of the workshop place "Bau". */
export interface Seite<T extends string = SeiteId> {
  id: T;
  titel: string;
  symbol: SymbolName;
  /** One line under the title of the page. */
  kurz: string;
  /** Optional grouping for the left settings navigation. */
  gruppe?: SeitenGruppe;
  /** Optional keywords matched by the settings search alongside `titel` and `kurz`. */
  stichworte?: readonly string[];
}

export const SEITEN: readonly Seite[] = [
  {
    id: "darstellung",
    titel: "Darstellung",
    symbol: "darstellung",
    gruppe: "lernen",
    kurz: "Aussehen, App-Sprache (DE/EN), Schrift und Anordnung. Gilt für dieses Gerät, wirkt sofort.",
    stichworte: [
      "Theme",
      "Dark Mode",
      "Light",
      "Dark",
      "Hell",
      "Dunkel",
      "Farbe",
      "Color",
      "Colour",
      "Akzent",
      "Accent",
      "Optik",
      "Appearance",
      "Lesemodus",
      "Reading mode",
      "Schriftgröße",
      "Font",
      "Font size",
      "Typography",
      "Zeichenabstand",
      "Letter spacing",
      "Wortabstand",
      "Word spacing",
      "Zeilenbreite",
      "Line width",
      "Layout",
      "Sprache",
      "Language",
      "English",
      "Deutsch",
      "German",
      "Suchmaschine",
      "Search engine",
      "Web-Kachel",
      "Web tile",
      "Websuche",
      "Web search",
      "DuckDuckGo",
      "Google",
      "Bing",
    ],
  },
  {
    id: "lernen",
    titel: "Lernen & Schreiben",
    symbol: "lernen",
    gruppe: "lernen",
    kurz: "Pausen, Tagesobergrenze, Kalender, Nachrichten, Prüfungstermine und Schreib-Coach.",
    stichworte: [
      "Timer",
      "Lernzeit",
      "Learning",
      "Study time",
      "Breaks",
      "Tagesziel",
      "Daily limit",
      "Daily cap",
      "Karten",
      "Cards",
      "Wiederholen",
      "Review",
      "FSRS",
      "Stufen",
      "Levels",
      "Prüfung",
      "Exam",
      "Deadline",
      "Calendar",
      "Wetter",
      "Weather",
      "News",
      "Today",
      "Lernstand",
      "Progress",
      "Zurücksetzen",
      "Reset",
      "Writing",
      "Writing coach",
      "Handschrift",
      "Handwriting",
      "LaTeX",
      "Compiler",
    ],
  },
  {
    id: "tutor",
    titel: "Tutor & Stimme",
    symbol: "tutor",
    gruppe: "lernen",
    kurz: "Standard-Modell, Aufwand, Redemenge, Sitzungen, Spracherkennung, Stimme und Live-Modus.",
    stichworte: [
      "Tutor",
      "Voice",
      "Speech",
      "Speech recognition",
      "Gemini",
      "Gemini Live",
      "Gemini Transcribe",
      "Transcribe",
      "Transkription",
      "Whisper",
      "ElevenLabs",
      "Scribe",
      "Diktat",
      "Diktieren",
      "Dictation",
      "Mikrofon",
      "Microphone",
      "Audio",
      "Speaker",
      "Output",
      "Devices",
      "Fachbegriffe",
      "Fachwörter",
      "Custom Vocabulary",
      "Vorlesung",
      "Lecture",
      "Sprache",
      "Live",
      "Kamera",
      "Camera",
      "Whiteboard",
      "Live-Blick",
      "Live View",
      "Live-Schreiben",
      "Live Writing",
      "Schreibblatt",
      "Boox",
      "Modell",
      "Model",
      "Denkstufe",
      "Reasoning",
      "Effort",
      "Verbosity",
      "Sessions",
    ],
  },
  {
    id: "werkstatt",
    titel: "Tutor-Werkstatt",
    symbol: "werkstatt",
    gruppe: "system",
    kurz: "Übersicht, Flowchart, Live-Assembler, Regeln & Playbook, 25 Vorlagen, Admin-Verständnistest, Persönlicher Verständnistest, Curator-Test und System-Prüfstand.",
    stichworte: [
      "Cortex",
      "Workshop",
      "Flowchart",
      "Live Assembler",
      "Rules",
      "Prompt",
      "Playbook",
      "Vorlagen",
      "Templates",
      "Simulator",
      "Curator",
      "Prüfstand",
      "Diagnose",
      "Diagnostics",
      "Verständnis-Test",
      "Comprehension test",
      "A/B",
    ],
  },
  {
    id: "verbindungen",
    titel: "Verbindungen & MCP",
    symbol: "verbindung",
    gruppe: "system",
    kurz: "Schlüssel und Abos, Budget, Modellzuordnung und die MCP-Brücke für Claude & andere KIs.",
    stichworte: [
      "Connections",
      "API",
      "API-Schlüssel",
      "API key",
      "Key",
      "Abo",
      "Subscription",
      "Claude",
      "Anthropic",
      "OpenAI",
      "OpenRouter",
      "ChatGPT",
      "Codex",
      "Gemini",
      "Google",
      "ElevenLabs",
      "Fallback",
      "Failover",
      "Decision-Router",
      "Routing",
      "Budget",
      "Cost",
      "Limit",
      "Obergrenze",
      "Model assignment",
      "Bridge",
      "MCP",
    ],
  },
  {
    id: "dateien",
    titel: "Dateien & Daten",
    symbol: "ordner",
    gruppe: "system",
    kurz: "Deine Vaults, Ordner-Regeln, Lern-Vault, Backup und Sync.",
    stichworte: [
      "Files",
      "Data",
      "Vault",
      "Git",
      "Ordner",
      "Folder",
      "Pfad",
      "Path",
      "Speicher",
      "Storage",
      "Synchronisation",
      "Sync",
      "Sicherung",
      "Backup",
      "Entwickler",
      "Developer",
      "Inspektor",
      "Inspector",
      "Trace",
      "Live-Trace",
      "Diagnose",
      "Diagnostics",
      "Einrichtung",
      "Setup",
      "Onboarding",
      "Zurücksetzen",
      "Reset",
      "Gefahrenzone",
      "Danger zone",
    ],
  },
  {
    id: "feedback",
    titel: "Feedback",
    symbol: "feedback",
    gruppe: "app",
    kurz: "Was du eingereicht hast und was die Leitung dazu sagt.",
    stichworte: ["Bug", "Fehler", "Issue", "Meldung", "Report", "Idee", "Idea", "Vorschlag", "Suggestion", "Feature"],
  },
  {
    id: "ueber",
    titel: "Über & Updates",
    symbol: "info",
    gruppe: "app",
    kurz: "Version, Update-Pop-up, Neuigkeiten und Vault-Infos dieser App.",
    stichworte: ["About", "Version", "Update", "Aktualisierung", "Changelog", "Release notes", "Neuerungen", "What's new", "Schema", "Gerät", "Device", "Tutorial", "Beispiel", "Example", "Quantenoptik"],
  },
];

export const SEITE_KEY = "lern.einstellungenSeite";
const HASH_PREFIX = "#einstellungen/";

/** Maps removed/merged legacy settings ids to their consolidated target page. */
const ALT_SEITE_ZU: Readonly<Record<string, SeiteId>> = {
  schreiben: "lernen",
  sprache: "tutor",
  mcp: "verbindungen",
  daten: "dateien",
  neuerungen: "ueber",
};

export function istSeite(wert: string | null | undefined): wert is SeiteId {
  return SEITEN.some((s) => s.id === wert);
}

/** Resolves current and legacy settings page ids (`daten` → `dateien`, `sprache` → `tutor`, etc.). */
export function normalisiereSeite(wert: string | null | undefined): SeiteId | null {
  if (!wert) return null;
  if (istSeite(wert)) return wert;
  return ALT_SEITE_ZU[wert] ?? null;
}

/** The page named in the address (also legacy `#einstellungen/*` and `#bau/<seite>` links), if any. */
export function seiteAusHash(hash: string): SeiteId | null {
  if (hash.startsWith(HASH_PREFIX)) {
    const id = decodeURIComponent(hash.slice(HASH_PREFIX.length));
    return normalisiereSeite(id);
  }
  if (hash.startsWith("#bau/")) {
    const id = decodeURIComponent(hash.slice("#bau/".length));
    if (id === "feedback") return "feedback";
    if (id === "neuerungen") return "ueber";
    return "werkstatt";
  }
  return null;
}

export function hashFuer(seite: SeiteId): string {
  return HASH_PREFIX + seite;
}

/** Address first (a link), then the last page on this device, else the first page. */
export function startSeite(hash: string, gemerkt: string | null): SeiteId {
  return seiteAusHash(hash) ?? normalisiereSeite(gemerkt) ?? SEITEN[0].id;
}

export function gemerkteSeite(): SeiteId {
  return startSeite(typeof location === "undefined" ? "" : location.hash, lies(SEITE_KEY));
}

/** Remembers the page on this device and in the address, without a new history entry. */
export function merkeSeite(seite: SeiteId): void {
  schreib(SEITE_KEY, seite);
  setzeHash(hashFuer(seite));
}

/** Leaving the settings: the address no longer names a page. */
export function vergissHash(): void {
  if (typeof location !== "undefined" && seiteAusHash(location.hash)) setzeHash("");
}

export function setzeHash(hash: string): void {
  if (typeof history === "undefined" || typeof location === "undefined") return;
  try {
    history.replaceState(history.state, "", location.pathname + location.search + hash);
  } catch {
    // Not allowed in this webview; the page is still remembered in storage.
  }
}

/**
 * Keyboard in the vertical sub-navigation (WAI-ARIA tabs): arrows move and open the page,
 * Home/End jump to the first/last. `null` for any other key.
 */
export function seiteFuerTaste<T extends string>(aktuell: T, key: string, seiten: readonly { id: T }[]): T | null {
  if (seiten.length === 0) return null;
  const i = seiten.findIndex((s) => s.id === aktuell);
  const n = seiten.length;
  const basis = i >= 0 ? i : 0;
  switch (key) {
    case "ArrowDown":
    case "ArrowRight":
      return seiten[(basis + 1) % n].id;
    case "ArrowUp":
    case "ArrowLeft":
      return seiten[(basis - 1 + n) % n].id;
    case "Home":
      return seiten[0].id;
    case "End":
      return seiten[n - 1].id;
    default:
      return null;
  }
}
