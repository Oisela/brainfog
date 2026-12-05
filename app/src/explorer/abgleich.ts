import type { Abgleich } from "../../../typen/Abgleich";
import { zeitpunktText } from "../einstellungen/meldungen";
import { DATEIEN_GEAENDERT, type AbgleichSchritt, type ExplorerApi } from "./api";

/** The kinds of `lern_core::dateien::WAEHLBAR`, with the words the tree shows. */
export const ARTEN: Record<string, string> = {
  skript: "Skript",
  uebungsblatt: "Übung",
  altpruefung: "Prüfung",
  notiz: "Notiz",
  buch: "Buch",
  sonstiges: "Sonstiges",
};

const SCHRITTE: Record<string, string> = {
  drive: "Google Drive",
  gedaechtnis: "Gedächtnis",
  einlesen: "Einlesen",
  zeit: "Zeit",
};

const AUS: Record<string, string> = {
  testinstanz: "Testinstanz",
  live_kopie: "Kopie des Vaults",
  schalter: "Auto-Sync aus",
  kein_git: "kein Git",
  kein_remote: "kein Remote",
};

/** The last sync of this app session; `fehler` also holds a sync that could not start at all. */
export interface AbgleichStand {
  laeuft: boolean;
  ergebnis: Abgleich | null;
  fehler: string | null;
  /** Where the running sync is; `undefined` before its first report. */
  schritt?: AbgleichSchritt;
}

let stand: AbgleichStand = { laeuft: false, ergebnis: null, fehler: null };
const hoerer = new Set<() => void>();

export const abgleichStand = () => stand;
export function beiAbgleich(f: () => void): () => void {
  hoerer.add(f);
  return () => hoerer.delete(f);
}
function setze(s: AbgleichStand) {
  stand = s;
  hoerer.forEach((f) => f());
}

/**
 * Drive, memory, folders (`lern_core::dateien::abgleichen`), then the tree loads again. Shared by
 * the start of the app and the symbol, so a click during the start sync starts no second one.
 */
export async function abgleichen(api: Pick<ExplorerApi, "abgleichen">, beimStart: boolean): Promise<void> {
  if (stand.laeuft) return;
  setze({ ...stand, laeuft: true, schritt: undefined });
  try {
    const ergebnis = await api.abgleichen(beimStart, (schritt) => setze({ ...stand, schritt }));
    setze({ laeuft: false, ergebnis, fehler: null });
  } catch (e) {
    setze({ ...stand, laeuft: false, schritt: undefined, fehler: String(e) });
  }
  window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
}

/** The line beside the symbol: `fehler` is shown red. `null`: nothing synced yet. */
export function abgleichText(s: AbgleichStand, jetzt: Date): { text: string; titel: string; fehler: boolean } | null {
  if (s.laeuft) return { text: laufText(s.schritt), titel: "Google Drive, Gedächtnis, Ordner", fehler: false };
  if (s.fehler) return { text: "Abgleich fehlgeschlagen", titel: s.fehler, fehler: true };
  const a = s.ergebnis;
  if (!a) return null;
  if (a.fehler.length) {
    return {
      text: `Fehler: ${a.fehler.map((f) => SCHRITTE[f.schritt] ?? f.schritt).join(", ")}`,
      titel: a.fehler.map((f) => `${SCHRITTE[f.schritt] ?? f.schritt}: ${f.text}`).join("\n"),
      fehler: true,
    };
  }
  return {
    text: `Abgeglichen ${zeitpunktText(a.zeit, jetzt)}`,
    titel: a.gedaechtnis_aus ? `Gedächtnis nicht abgeglichen: ${AUS[a.gedaechtnis_aus]}` : "Google Drive, Gedächtnis, Ordner",
    fehler: false,
  };
}

function laufText(s: AbgleichSchritt | undefined): string {
  if (s?.schritt === "einlesen" && s.gesamt) return `Abgleich: ${s.fertig} von ${s.gesamt} Dateien`;
  // Drive and the memory run side by side; the core reports them as one step, "drive".
  const name = s?.schritt === "drive" ? "Google Drive und Gedächtnis" : s && SCHRITTE[s.schritt];
  return name ? `Gleicht ab: ${name} …` : "Gleicht ab …";
}
