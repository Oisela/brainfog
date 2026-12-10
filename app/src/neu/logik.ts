import { istBauSeite, merkeBauSeite, type BauSeiteId } from "../bau/seiten";
import { lies, schreib } from "../einstellungen/speicher";
import { merkeSeite, normalisiereSeite, type SeiteId } from "../einstellungen/seiten";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { zielAusElement } from "../feedback/markierung";
import { istAnsicht, type AnsichtId } from "../layout/ansichten";
import type { Navigation } from "../layout/navigation";
import { compareVersions, parseVersion } from "../update/version";
import { NEUIGKEITEN, type Neuigkeit } from "./neuigkeiten";

export type { Neuigkeit };

export interface Ausgabe {
  version: string;
  eintraege: readonly Neuigkeit[];
}

type Daten = Readonly<Record<string, readonly Neuigkeit[]>>;

/**
 * Per device: whether the list is open. A display choice like the others under `lern.*`; the
 * ticks themselves are the learner's and sit in the vault (`neuAbgehakt`).
 */
export const OFFEN_KEY = "lern.neuOffen";

export function gemerktOffen(): boolean {
  return lies(OFFEN_KEY) === "1";
}

export function merkeOffen(offen: boolean): void {
  schreib(OFFEN_KEY, offen ? "1" : "0");
}

/** Every entry with a valid version and at least one line, newest first. */
export function alleAusgaben(daten: Daten = NEUIGKEITEN): Ausgabe[] {
  return Object.entries(daten)
    .filter(([v, e]) => e.length > 0 && parseVersion(v) !== null)
    .map(([version, eintraege]) => ({ version, eintraege }))
    .sort((a, b) => compareVersions(b.version, a.version) ?? 0);
}

/**
 * What the list shows: everything the running version contains and nobody has ticked off, old
 * releases included. With an unknown version nothing is held back.
 */
export function offeneAusgaben(aktuell: string | null, abgehakt: ReadonlySet<string>, daten: Daten = NEUIGKEITEN): Ausgabe[] {
  return alleAusgaben(daten)
    .filter((a) => aktuell === null || (compareVersions(a.version, aktuell) ?? 1) <= 0)
    .map((a) => ({ ...a, eintraege: a.eintraege.filter((n) => !abgehakt.has(n.id)) }))
    .filter((a) => a.eintraege.length > 0);
}

/**
 * Opens the feedback dialog with the entry already pointed at, the same way "Feedback" does
 * for a text selection: the mark shows in the dialog before the learner writes a word, and
 * `neuerung` (docs/format/feedback.md) lets Bau › Feedback name the entry later.
 */
export function feedbackZu(n: Neuigkeit, version: string, zeile: Element): boolean {
  return fordereFeedbackAn({
    markierung: { ...zielAusElement(zeile), zitat: `Neu in v${version}: ${n.titel}` },
    neuerung: n.id,
  });
}

/** Title of the entry with this id, `undefined` if this app does not know it. */
export function neuigkeitTitel(id: string, daten: Daten = NEUIGKEITEN): string | undefined {
  for (const liste of Object.values(daten)) {
    const n = liste.find((e) => e.id === id);
    if (n) return n.titel;
  }
  return undefined;
}

export type Ziel = { ansicht: AnsichtId; seite?: SeiteId; bauSeite?: BauSeiteId };

/** `faecher`, `einstellungen/daten` or `bau/feedback`; `null` for anything the app does not know. */
export function zielAuf(ziel: string | undefined): Ziel | null {
  if (!ziel) return null;
  const [ansicht, seite, ...rest] = ziel.replace(/^#/, "").split("/");
  if (!istAnsicht(ansicht) || rest.length > 0) return null;
  if (seite === undefined) return { ansicht };
  if (ansicht === "bau") return istBauSeite(seite) ? { ansicht, bauSeite: seite } : null;
  if (ansicht === "einstellungen") {
    const norm = normalisiereSeite(seite);
    return norm ? { ansicht, seite: norm } : null;
  }
  return null;
}

/**
 * Leads to the place of an entry. Inside the settings `onSeite` switches the page in place;
 * from elsewhere the page is remembered first, so the settings open on it.
 */
export function zeige(ziel: Ziel, nav: Pick<Navigation, "geheZu">, onSeite?: (s: SeiteId) => void): void {
  if (ziel.seite) {
    if (onSeite) {
      onSeite(ziel.seite);
      return;
    }
    merkeSeite(ziel.seite);
  }
  if (ziel.bauSeite) merkeBauSeite(ziel.bauSeite);
  nav.geheZu(ziel.ansicht);
}
