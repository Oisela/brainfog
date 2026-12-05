const eintraege = new WeakMap();
export function registriereAuswahlAktionen(wurzel, aktionen) {
    eintraege.set(wurzel, aktionen);
    return () => {
        if (eintraege.get(wurzel) === aktionen)
            eintraege.delete(wurzel);
    };
}
/** Walks up from `el` to find the nearest registered selection actions. */
export function auswahlAktionenFuer(el) {
    for (let cur = el; cur; cur = cur.parentElement) {
        const a = eintraege.get(cur);
        if (a)
            return a;
    }
    return null;
}
