// localStorage can be missing or throw (private mode, cleared data). Settings are a
// convenience, so every access falls back silently.
export function lies(key) {
    try {
        return localStorage.getItem(key);
    }
    catch {
        return null;
    }
}
export function schreib(key, wert) {
    try {
        localStorage.setItem(key, wert);
    }
    catch {
        // Not persisted; the setting still applies for this run.
    }
}
export function loesche(key) {
    try {
        localStorage.removeItem(key);
    }
    catch {
        // Nothing stored, nothing to remove.
    }
}
