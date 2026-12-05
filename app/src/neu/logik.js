import { istBauSeite, merkeBauSeite } from "../bau/seiten";
import { lies, schreib } from "../einstellungen/speicher";
import { istSeite, merkeSeite } from "../einstellungen/seiten";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { zielAusElement } from "../feedback/markierung";
import { istAnsicht } from "../layout/ansichten";
import { compareVersions, parseVersion } from "../update/version";
import { NEUIGKEITEN } from "./neuigkeiten";
/**
 * Per device: whether the list is open. A display choice like the others under `lern.*`; the
 * ticks themselves are the learner's and sit in the vault (`neuAbgehakt`).
 */
export const OFFEN_KEY = "lern.neuOffen";
export function gemerktOffen() {
    return lies(OFFEN_KEY) === "1";
}
export function merkeOffen(offen) {
    schreib(OFFEN_KEY, offen ? "1" : "0");
}
/** Every entry with a valid version and at least one line, newest first. */
export function alleAusgaben(daten = NEUIGKEITEN) {
    return Object.entries(daten)
        .filter(([v, e]) => e.length > 0 && parseVersion(v) !== null)
        .map(([version, eintraege]) => ({ version, eintraege }))
        .sort((a, b) => compareVersions(b.version, a.version) ?? 0);
}
/**
 * What the list shows: everything the running version contains and nobody has ticked off, old
 * releases included. With an unknown version nothing is held back.
 */
export function offeneAusgaben(aktuell, abgehakt, daten = NEUIGKEITEN) {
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
export function feedbackZu(n, version, zeile) {
    return fordereFeedbackAn({
        markierung: { ...zielAusElement(zeile), zitat: `Neu in v${version}: ${n.titel}` },
        neuerung: n.id,
    });
}
/** Title of the entry with this id, `undefined` if this app does not know it. */
export function neuigkeitTitel(id, daten = NEUIGKEITEN) {
    for (const liste of Object.values(daten)) {
        const n = liste.find((e) => e.id === id);
        if (n)
            return n.titel;
    }
    return undefined;
}
/** `faecher`, `einstellungen/daten` or `bau/feedback`; `null` for anything the app does not know. */
export function zielAuf(ziel) {
    if (!ziel)
        return null;
    const [ansicht, seite, ...rest] = ziel.replace(/^#/, "").split("/");
    if (!istAnsicht(ansicht) || rest.length > 0)
        return null;
    if (seite === undefined)
        return { ansicht };
    if (ansicht === "bau")
        return istBauSeite(seite) ? { ansicht, bauSeite: seite } : null;
    return ansicht === "einstellungen" && istSeite(seite) ? { ansicht, seite } : null;
}
/**
 * Leads to the place of an entry. Inside the settings `onSeite` switches the page in place;
 * from elsewhere the page is remembered first, so the settings open on it.
 */
export function zeige(ziel, nav, onSeite) {
    if (ziel.seite) {
        if (onSeite) {
            onSeite(ziel.seite);
            return;
        }
        merkeSeite(ziel.seite);
    }
    if (ziel.bauSeite)
        merkeBauSeite(ziel.bauSeite);
    nav.geheZu(ziel.ansicht);
}
