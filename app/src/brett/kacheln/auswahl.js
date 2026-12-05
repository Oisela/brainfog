// Ephemeral row selection per table tile (0.6, I1): shared with linked Graph tiles, never logged.
let stand = new Map();
const hoerer = new Set();
export function abonniereAuswahl(cb) {
    hoerer.add(cb);
    return () => hoerer.delete(cb);
}
export function leseAuswahl() {
    return stand;
}
export function waehleZeile(tabelleId, zeile) {
    if (stand.get(tabelleId) === zeile)
        return;
    const neu = new Map(stand);
    neu.set(tabelleId, zeile);
    stand = neu;
    hoerer.forEach((cb) => cb());
}
export function leereAuswahl() {
    if (stand.size === 0)
        return;
    stand = new Map();
    hoerer.forEach((cb) => cb());
}
