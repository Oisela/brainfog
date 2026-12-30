import { istBauSeite, merkeBauSeite, type BauSeiteId } from "../bau/seiten";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { lies, loesche, schreib } from "../einstellungen/speicher";
import { merkeSeite, normalisiereSeite, type SeiteId } from "../einstellungen/seiten";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { zielAusElement } from "../feedback/markierung";
import { istAnsicht, type AnsichtId } from "../layout/ansichten";
import type { Navigation } from "../layout/navigation";
import { compareVersions, parseVersion } from "../update/version";
import { NEUIGKEITEN, type Neuigkeit } from "./neuigkeiten";

export type { Neuigkeit };

/** Resolves localized release-note fields with automatic German fallback when EN fields are absent. */
export function neuigkeitText(
  n: Pick<Neuigkeit, "titel" | "satz" | "kurz" | "probier" | "titel_en" | "satz_en" | "kurz_en" | "probier_en">,
  sprache: AppSprache,
): { titel: string; satz: string; kurz?: string; probier?: string } {
  if (sprache !== "en") {
    return { titel: n.titel, satz: n.satz, kurz: n.kurz, probier: n.probier };
  }
  return {
    titel: n.titel_en || n.titel,
    satz: n.satz_en || n.satz,
    kurz: n.kurz_en || n.kurz,
    probier: n.probier_en || n.probier,
  };
}

export interface Ausgabe {
  version: string;
  eintraege: readonly Neuigkeit[];
}

export interface PopupNeuigkeit extends Neuigkeit {
  version: string;
}

export interface PopupAusgabe {
  version: string;
  versionen: string[];
  eintraege: PopupNeuigkeit[];
}

export interface PopupOptionen {
  vorUpdate?: string | null;
  bestandsspur?: boolean;
}

type Daten = Readonly<Record<string, readonly Neuigkeit[]>>;

/**
 * Per device: whether the list is open. A display choice like the others under `lern.*`; the
 * ticks themselves are the learner's and sit in the vault (`neuAbgehakt`).
 */
export const OFFEN_KEY = "lern.neuOffen";

/** Per device: the newest app version whose automatic "Was ist neu" popup was already dismissed. */
export const GESEHEN_KEY = "lern.neuGesehenVersion";

/** Per device: the running version saved right before an in-app update installs. */
export const VOR_UPDATE_KEY = "lern.neuVorUpdateVersion";

export function gemerktOffen(): boolean {
  return lies(OFFEN_KEY) === "1";
}

export function merkeOffen(offen: boolean): void {
  schreib(OFFEN_KEY, offen ? "1" : "0");
}

export function geseheneVersion(): string | null {
  return lies(GESEHEN_KEY);
}

export function merkeGeseheneVersion(version: string): void {
  schreib(GESEHEN_KEY, version);
}

export function vorUpdateVersion(): string | null {
  return lies(VOR_UPDATE_KEY);
}

export function merkeVorUpdateVersion(version: string): void {
  schreib(VOR_UPDATE_KEY, version);
}

export function loescheVorUpdateVersion(): void {
  loesche(VOR_UPDATE_KEY);
}

/** True when device storage already has other `lern.*` keys, distinguishing upgrades from fresh installs. */
export function hatBestandsspur(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("lern.") && key !== GESEHEN_KEY && key !== VOR_UPDATE_KEY) return true;
    }
    return false;
  } catch {
    return false;
  }
}

const popupHoerer = new Set<() => void>();

/** Opens the "Was ist neu" popup manually with all releases (newest first). */
export function fordereNeuPopupAn(): void {
  popupHoerer.forEach((h) => h());
}

export function hoereNeuPopupAnfragen(h: () => void): () => void {
  popupHoerer.add(h);
  return () => {
    popupHoerer.delete(h);
  };
}

function bauePopupAusgabe(version: string, ausgaben: readonly Ausgabe[]): PopupAusgabe | null {
  const gesehenIds = new Set<string>();
  const versionen: string[] = [];
  const eintraege: PopupNeuigkeit[] = [];
  for (const a of ausgaben) {
    const neu = a.eintraege.filter((n) => {
      if (gesehenIds.has(n.id)) return false;
      gesehenIds.add(n.id);
      return true;
    });
    if (neu.length === 0) continue;
    versionen.push(a.version);
    for (const n of neu) eintraege.push({ ...n, version: a.version });
  }
  return eintraege.length > 0 ? { version, versionen, eintraege } : null;
}

/**
 * Returns the release entries to show in the automatic update popup, newest first, collecting
 * every release with `basis < v <= aktuell`. Falls back to only `aktuell` for existing installs
 * missing `GESEHEN_KEY`; returns `null` for empty fresh installs or when nothing newer has entries.
 */
export function sollPopupZeigen(
  aktuell: string | null,
  gesehen: string | null,
  daten: Daten = NEUIGKEITEN,
  optionen: PopupOptionen = {},
): PopupAusgabe | null {
  if (!aktuell || parseVersion(aktuell) === null) return null;
  const gueltigGesehen = gesehen && parseVersion(gesehen) !== null ? gesehen : null;
  const gueltigVor = optionen.vorUpdate && parseVersion(optionen.vorUpdate) !== null ? optionen.vorUpdate : null;
  // Pick the older valid marker so an in-app update never hides earlier unseen releases.
  const basis =
    gueltigGesehen && gueltigVor
      ? (compareVersions(gueltigGesehen, gueltigVor) ?? 0) <= 0
        ? gueltigGesehen
        : gueltigVor
      : (gueltigGesehen ?? gueltigVor);

  if (basis === null) {
    if (!optionen.bestandsspur) return null;
    const eintraege = daten[aktuell];
    return eintraege && eintraege.length > 0 ? bauePopupAusgabe(aktuell, [{ version: aktuell, eintraege }]) : null;
  }

  const cmpAktuell = compareVersions(aktuell, basis);
  if (cmpAktuell === null || cmpAktuell <= 0) return null;
  const ausgaben = alleAusgaben(daten).filter((a) => {
    const nachBasis = compareVersions(a.version, basis);
    const bisAktuell = compareVersions(a.version, aktuell);
    return nachBasis !== null && nachBasis > 0 && bisAktuell !== null && bisAktuell <= 0;
  });
  return bauePopupAusgabe(aktuell, ausgaben);
}

/** All bundled releases flattened newest first for the manual "Was ist neu" popup. */
export function allePopupAusgabe(daten: Daten = NEUIGKEITEN): PopupAusgabe | null {
  const ausgaben = alleAusgaben(daten);
  return ausgaben.length > 0 ? bauePopupAusgabe(ausgaben[0].version, ausgaben) : null;
}

/** Splits release entries into highlighted features (including legacy entries without `art`) and bug fixes. */
export function teileNachArt<T extends Neuigkeit>(eintraege: readonly T[]): { features: T[]; bugs: T[] } {
  const features: T[] = [];
  const bugs: T[] = [];
  for (const n of eintraege) {
    if (n.art === "bug") bugs.push(n);
    else features.push(n);
  }
  return { features, bugs };
}

/** Normalizes a relative asset path for `medien`, rejecting external URLs or path traversal. */
export function medienUrl(pfad: string | undefined): string | null {
  if (!pfad) return null;
  const sauber = pfad.trim();
  if (!sauber || sauber.includes("..") || /^[a-z][a-z0-9+.-]*:/i.test(sauber) || sauber.startsWith("//")) {
    return null;
  }
  return sauber.startsWith("/") ? sauber : `/${sauber}`;
}

export function istGif(pfad: string): boolean {
  return /\.gif([?#].*)?$/i.test(pfad);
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
export function feedbackZu(
  n: Neuigkeit,
  version: string,
  zeile: Element,
  sprache: AppSprache = leseAppSprache(),
): boolean {
  const { titel } = neuigkeitText(n, sprache);
  return fordereFeedbackAn({
    markierung: {
      ...zielAusElement(zeile),
      zitat: `${uebersetze(sprache, "Neu in", "New in")} v${version}: ${titel}`,
    },
    neuerung: n.id,
  });
}

/** Title of the entry with this id, `undefined` if this app does not know it. */
export function neuigkeitTitel(
  id: string,
  daten: Daten = NEUIGKEITEN,
  sprache: AppSprache = leseAppSprache(),
): string | undefined {
  for (const liste of Object.values(daten)) {
    const n = liste.find((e) => e.id === id);
    if (n) return neuigkeitText(n, sprache).titel;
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
