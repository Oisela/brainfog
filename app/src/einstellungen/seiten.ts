import type { SymbolName } from "../design/SymbolBild";
import { lies, schreib } from "./speicher";

// The settings are pages, one at a time, picked in a sub-navigation on the left. The page is
// remembered per device and shows in the address (`#einstellungen/<seite>`), so a link or a
// reload lands on it again.

export type SeiteId = "darstellung" | "lernen" | "daten" | "dateien" | "sprache" | "schreiben" | "verbindungen" | "tutor" | "mcp" | "ueber";

/** A page of the settings, or (with its own ids) of the workshop place "Bau". */
export interface Seite<T extends string = SeiteId> {
  id: T;
  titel: string;
  symbol: SymbolName;
  /** One line under the title of the page. */
  kurz: string;
}

export const SEITEN: readonly Seite[] = [
  { id: "darstellung", titel: "Darstellung", symbol: "darstellung", kurz: "Aussehen, Schrift und Anordnung. Gilt für dieses Gerät, wirkt sofort." },
  { id: "lernen", titel: "Lernen", symbol: "lernen", kurz: "Pausen, Tagesobergrenze, Wetter und Kalender, Nachrichten und Prüfungstermine." },
  { id: "daten", titel: "Daten", symbol: "daten", kurz: "Lern-Vault (alt), Backup und Sync." },
  { id: "dateien", titel: "Dateien", symbol: "notizen", kurz: "Deine Vaults, was in jedem Ordner gilt, und Ordner von Claude einordnen lassen." },
  { id: "sprache", titel: "Sprache", symbol: "mikrofon", kurz: "Spracherkennung, Stimme, Live-Modus und was die Stimme kostet." },
  { id: "schreiben", titel: "Schreiben", symbol: "stift", kurz: "Der Schreib-Coach: Sprungtaste, Hinweis, Stufe beim Öffnen, ß oder ss. Gilt für dieses Gerät." },
  { id: "verbindungen", titel: "Verbindungen", symbol: "verbindung", kurz: "Schlüssel und Abos, je mit Modellen, das Budget und welcher Tutor welche nimmt." },
  { id: "tutor", titel: "Tutor", symbol: "tutor", kurz: "Standard-Modell, Aufwand, wie viel er redet, Sitzungen und welche Verbindung der Tutor nutzt." },
  { id: "mcp", titel: "MCP", symbol: "bruecke", kurz: "Die Brücke für Claude und andere KIs: eintragen und Schreiben freigeben." },
  { id: "ueber", titel: "Über", symbol: "info", kurz: "Version, Neuigkeiten und Vault dieser App." },
];

export const SEITE_KEY = "lern.einstellungenSeite";
const HASH_PREFIX = "#einstellungen/";

export function istSeite(wert: string | null | undefined): wert is SeiteId {
  return SEITEN.some((s) => s.id === wert);
}

/** The page named in the address, if any. */
export function seiteAusHash(hash: string): SeiteId | null {
  if (!hash.startsWith(HASH_PREFIX)) return null;
  const id = decodeURIComponent(hash.slice(HASH_PREFIX.length));
  return istSeite(id) ? id : null;
}

export function hashFuer(seite: SeiteId): string {
  return HASH_PREFIX + seite;
}

/** Address first (a link), then the last page on this device, else the first page. */
export function startSeite(hash: string, gemerkt: string | null): SeiteId {
  return seiteAusHash(hash) ?? (istSeite(gemerkt) ? gemerkt : SEITEN[0].id);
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
