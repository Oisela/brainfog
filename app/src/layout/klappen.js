import { lies, schreib } from "../einstellungen/speicher";
const AUF_KEY = "lern.leiste.auf";
/** Both open the first time: the subjects stood under "Fächer" before, they must not vanish. */
const START = { faecher: true, notizen: true };
export function istAbschnitt(id) {
    return id === "faecher" || id === "notizen";
}
/** What was folded last time; anything unreadable is the start. */
export function gemerktAuf() {
    try {
        const s = JSON.parse(lies(AUF_KEY) ?? "{}");
        const z = typeof s === "object" && s !== null ? s : {};
        return {
            faecher: typeof z.faecher === "boolean" ? z.faecher : START.faecher,
            notizen: typeof z.notizen === "boolean" ? z.notizen : START.notizen,
        };
    }
    catch {
        return START;
    }
}
export function merkeAuf(auf) {
    schreib(AUF_KEY, JSON.stringify(auf));
}
/**
 * A click on "Fächer" or "Notizen" (3. 11.): it opens the view and folds the list out;
 * clicked again where the list is already out, it only folds it in and the view stays as it is.
 */
export function nachKlick(auf, id, aktiv) {
    if (aktiv && auf[id])
        return { auf: { ...auf, [id]: false }, oeffnen: false };
    return { auf: { ...auf, [id]: true }, oeffnen: true };
}
