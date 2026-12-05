import { lies, schreib } from "../einstellungen/speicher";
// What this device remembers about the constellation, per vault: where points were put down and
// the last visit. Like all of `lern.*` it is a convenience, so anything unreadable counts as empty.
const LAGE_KEY = "lern.brain.lage";
const BESUCH_KEY = "lern.brain.besuch";
export function liesLage(vault) {
    const lage = new Map();
    try {
        const roh = JSON.parse(lies(`${LAGE_KEY}.${vault}`) ?? "{}");
        for (const [id, p] of Object.entries(roh)) {
            if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
                lage.set(id, { x: p[0], y: p[1] });
        }
    }
    catch {
        return new Map();
    }
    return lage;
}
/** Puts one point down; the others stay where they lie. */
export function merkeLage(vault, id, p) {
    const lage = liesLage(vault).set(id, p);
    const roh = Object.fromEntries([...lage].map(([i, q]) => [i, [Math.round(q.x), Math.round(q.y)]]));
    schreib(`${LAGE_KEY}.${vault}`, JSON.stringify(roh));
}
/** Puts down what was put down before: no force moves these points any more. */
export function legeHin(w, lage) {
    for (const p of w.punkte) {
        const l = lage.get(p.id);
        if (!l)
            continue;
        p.x = l.x;
        p.y = l.y;
        p.fest = true;
    }
}
export function liesBesuch(vault) {
    try {
        const b = JSON.parse(lies(`${BESUCH_KEY}.${vault}`) ?? "null");
        return typeof b?.tag === "string" && Array.isArray(b.gezeigt) ? { tag: b.tag, gezeigt: b.gezeigt } : null;
    }
    catch {
        return null;
    }
}
export function merkeBesuch(vault, b) {
    schreib(`${BESUCH_KEY}.${vault}`, JSON.stringify(b));
}
const orte = new Map();
/** The places of this run, across views: coming back costs no simulation and moves nothing. */
export function orteVon(vault) {
    let bekannt = orte.get(vault);
    if (!bekannt)
        orte.set(vault, (bekannt = new Map()));
    return bekannt;
}
