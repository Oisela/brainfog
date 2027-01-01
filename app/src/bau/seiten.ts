import { setzeHash, type Seite } from "../einstellungen/seiten";
import { lies, schreib } from "../einstellungen/speicher";

// The workshop place "Bau" has six pages, picked like the settings pages. The page is remembered
// per device and shows in the address (`#bau/<seite>`).

export type BauSeiteId = "stand" | "neuerungen" | "ideen" | "feedback" | "einblick";

export const BAU_SEITEN: readonly Seite<BauSeiteId>[] = [
  { id: "stand", titel: "Stand", symbol: "aufgaben", kurz: "Agenten, offene PRs, Guthaben und nächste Version auf dem Bau-PC. Nur zum Ansehen." },
  { id: "neuerungen", titel: "Neuerungen", symbol: "info", kurz: "Was jede Version gebracht hat, was du ausprobieren kannst, und ob es ein Update gibt." },
  { id: "ideen", titel: "Ideen", symbol: "idee", kurz: "Ideen für Brainfog aus ideen.md." },
  { id: "feedback", titel: "Feedback", symbol: "feedback", kurz: "Was du eingereicht hast und was die Leitung dazu sagt." },
  { id: "einblick", titel: "Einblick", symbol: "uhr", kurz: "Was gelaufen ist: Sync, Backups, Brücke, KI-Aufrufe und Fehler. Nur zum Ansehen." },
];

export const BAU_SEITEN_EN: Record<BauSeiteId, { titel: string; kurz: string }> = {
  stand: { titel: "Status", kurz: "Agents, open PRs, quota, and next version on the build PC. Read-only." },
  neuerungen: { titel: "What's new", kurz: "What each version brought, what you can try, and whether an update is available." },
  ideen: { titel: "Ideas", kurz: "Ideas for Brainfog from ideen.md." },
  feedback: { titel: "Feedback", kurz: "What you submitted and what the team replied." },
  einblick: { titel: "Diagnostics", kurz: "What ran: sync, backups, bridge, AI calls, and errors. Read-only." },
};

export const BAU_SEITE_KEY = "lern.bauSeite";
const HASH_PREFIX = "#bau/";
// Until UI-G-10 these pages were settings pages; old links still lead here.
const ALT_PREFIX = "#einstellungen/";

export function istBauSeite(wert: string | null | undefined): wert is BauSeiteId {
  return BAU_SEITEN.some((s) => s.id === wert);
}

/** The page named in the address (also an old `#einstellungen/<seite>`), if any. */
export function bauSeiteAusHash(hash: string): BauSeiteId | null {
  const prefix = hash.startsWith(HASH_PREFIX) ? HASH_PREFIX : hash.startsWith(ALT_PREFIX) ? ALT_PREFIX : null;
  if (!prefix) return null;
  const id = decodeURIComponent(hash.slice(prefix.length));
  if (prefix === ALT_PREFIX && id === "bau") return "stand";
  return istBauSeite(id) ? id : null;
}

export function bauHash(seite: BauSeiteId): string {
  return HASH_PREFIX + seite;
}

/** Address first (a link), then the last page on this device, else the first page. */
export function gemerkteBauSeite(): BauSeiteId {
  const gemerkt = lies(BAU_SEITE_KEY);
  return bauSeiteAusHash(typeof location === "undefined" ? "" : location.hash) ?? (istBauSeite(gemerkt) ? gemerkt : BAU_SEITEN[0].id);
}

/** Remembers the page on this device and in the address, without a new history entry. */
export function merkeBauSeite(seite: BauSeiteId): void {
  schreib(BAU_SEITE_KEY, seite);
  setzeHash(bauHash(seite));
}

/** Leaving Bau: the address no longer names a page. */
export function vergissBauHash(): void {
  if (typeof location !== "undefined" && bauSeiteAusHash(location.hash)) setzeHash("");
}
