import { zeitpunktText } from "../einstellungen/meldungen";
import { DATEIEN_GEAENDERT } from "./api";
/** The kinds of `lern_core::dateien::WAEHLBAR`, with the words the tree shows. */
export const ARTEN = {
    skript: "Skript",
    uebungsblatt: "Übung",
    altpruefung: "Prüfung",
    notiz: "Notiz",
    buch: "Buch",
    sonstiges: "Sonstiges",
};
const SCHRITTE = {
    drive: "Google Drive",
    gedaechtnis: "Gedächtnis",
    einlesen: "Einlesen",
    zeit: "Zeit",
};
const AUS = {
    testinstanz: "Testinstanz",
    live_kopie: "Kopie des Vaults",
    schalter: "Auto-Sync aus",
    kein_git: "kein Git",
    kein_remote: "kein Remote",
};
let stand = { laeuft: false, ergebnis: null, fehler: null };
const hoerer = new Set();
export const abgleichStand = () => stand;
export function beiAbgleich(f) {
    hoerer.add(f);
    return () => hoerer.delete(f);
}
function setze(s) {
    stand = s;
    hoerer.forEach((f) => f());
}
/**
 * Drive, memory, folders (`lern_core::dateien::abgleichen`), then the tree loads again. Shared by
 * the start of the app and the symbol, so a click during the start sync starts no second one.
 */
export async function abgleichen(api, beimStart) {
    if (stand.laeuft)
        return;
    setze({ ...stand, laeuft: true, schritt: undefined });
    try {
        const ergebnis = await api.abgleichen(beimStart, (schritt) => setze({ ...stand, schritt }));
        setze({ laeuft: false, ergebnis, fehler: null });
    }
    catch (e) {
        setze({ ...stand, laeuft: false, schritt: undefined, fehler: String(e) });
    }
    window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
}
/** The line beside the symbol: `fehler` is shown red. `null`: nothing synced yet. */
export function abgleichText(s, jetzt) {
    if (s.laeuft)
        return { text: laufText(s.schritt), titel: "Google Drive, Gedächtnis, Ordner", fehler: false };
    if (s.fehler)
        return { text: "Abgleich fehlgeschlagen", titel: s.fehler, fehler: true };
    const a = s.ergebnis;
    if (!a)
        return null;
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
function laufText(s) {
    if (s?.schritt === "einlesen" && s.gesamt)
        return `Abgleich: ${s.fertig} von ${s.gesamt} Dateien`;
    const name = s && SCHRITTE[s.schritt];
    return name ? `Gleicht ab: ${name} …` : "Gleicht ab …";
}
