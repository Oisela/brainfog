/** Pause after the last keystroke before the note is saved. */
export const NOTIZ_VERZOEGERUNG_MS = 800;
/**
 * Saves a note while typing. Writes run strictly one after another: the next one starts only
 * once the previous one has answered, and then writes the latest text, so the last state wins
 * even if two writes would otherwise overtake each other on the way to the vault.
 */
export function notizSpeicher(schreibe, optionen) {
    const { verzoegerung = NOTIZ_VERZOEGERUNG_MS, onZustand = () => { } } = optionen;
    let gespeichert = optionen.anfang;
    let neu = optionen.anfang;
    let uhr = null;
    let aktiv = false;
    let lauf = Promise.resolve();
    function anhalten() {
        if (uhr !== null)
            clearTimeout(uhr);
        uhr = null;
    }
    function pumpe() {
        if (aktiv || neu === gespeichert)
            return lauf;
        aktiv = true;
        lauf = (async () => {
            try {
                // A running pause (typed during the write) waits its turn: the timer starts the next write.
                while (neu !== gespeichert && uhr === null) {
                    const text = neu;
                    onZustand("speichert");
                    try {
                        await schreibe(text);
                    }
                    catch (e) {
                        // Stop here instead of retrying in a loop; the next change or `sofort` tries again.
                        onZustand("fehler", String(e));
                        return;
                    }
                    gespeichert = text;
                }
                onZustand(neu === gespeichert ? "gespeichert" : "ungespeichert");
            }
            finally {
                aktiv = false;
            }
        })();
        return lauf;
    }
    return {
        aendern(text) {
            neu = text;
            anhalten();
            if (neu === gespeichert && !aktiv) {
                onZustand("gespeichert");
                return;
            }
            onZustand("ungespeichert");
            uhr = setTimeout(() => {
                uhr = null;
                void pumpe();
            }, verzoegerung);
        },
        sofort() {
            anhalten();
            return pumpe();
        },
        offen: () => neu !== gespeichert,
        uebernehmen(text) {
            if (aktiv || uhr !== null || neu !== gespeichert)
                return false;
            neu = gespeichert = text;
            return true;
        },
    };
}
/** A quiet word next to the note; nothing while nothing changed. */
export function zustandText(z) {
    switch (z) {
        case "ungespeichert":
        case "speichert":
            return "Speichert …";
        case "gespeichert":
            return "Gespeichert";
        case "fehler":
            return "Nicht gespeichert";
        default:
            return "";
    }
}
/** Hint when further notes about only this topic exist (e.g. one from each of two devices). */
export function weitereHinweis(weitere) {
    if (weitere <= 0)
        return null;
    const welche = weitere === 1 ? "eine weitere Notiz" : `${weitere} weitere Notizen`;
    return `Zu diesem Thema liegt noch ${welche} im Vault, etwa von einem zweiten Gerät. Hier steht die älteste.`;
}
