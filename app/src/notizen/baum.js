import { uniZuerst } from "./liste";
const WURZEL = "notizen/";
/** Levels below `notizen/`, as in `ordner.rs`: deeper folders from Obsidian show, new ones do not. */
export const MAX_EBENEN = 2;
/**
 * The place of a subject's folder that does not exist yet. A real path never starts like this:
 * `ordner.rs` refuses `:` in every folder it reads or makes.
 */
const FACH_ZIEL = "fach:";
/** The folder a note lies in, relative to `notizen/`. */
export function ablageVon(pfad) {
    const unter = pfad.startsWith(WURZEL) ? pfad.slice(WURZEL.length) : pfad;
    const ende = unter.lastIndexOf("/");
    return ende < 0 ? "" : unter.slice(0, ende);
}
function eltern(pfad) {
    const ende = pfad.lastIndexOf("/");
    return ende < 0 ? "" : pfad.slice(0, ende);
}
export function ebene(pfad) {
    return pfad === "" ? 0 : pfad.split("/").length;
}
function nachTitel(a, b) {
    return a.titel.localeCompare(b.titel, "de");
}
/** The place of a subject's folder that is only shown (see `BaumOrdner.virtuell`). */
export function fachZiel(fach) {
    return FACH_ZIEL + fach;
}
/** The subject whose folder still has to be made, if `ablage` names one. */
export function fachVonZiel(ablage) {
    return ablage.startsWith(FACH_ZIEL) ? ablage.slice(FACH_ZIEL.length) : null;
}
/**
 * The real folders with their notes, like Obsidian shows them, and the subjects and fields among
 * them: folders, fields and subjects are one tree (3. 11.). The folder of thoughts is left
 * out, it has its place above the tree.
 *
 * - Every subject and field has a folder: its own (`ordner.md` with `fach`), or one only shown.
 * - A note lying loose in `notizen/` with a `fach` stands under that folder. A note in a folder
 *   stays where it lies: the tree must not tell a different story than the disk.
 * - On top the folders of subjects in the order of `uniZuerst`, then the other folders, then the
 *   loose notes, each by name. Without `faecher` this is the tree of the folders as it was.
 */
export function baue(liste, faecher = []) {
    const wurzel = { pfad: "", titel: "Notizen", fach: null, unter: [], notizen: [] };
    const je = new Map([["", wurzel]]);
    const gesperrt = new Set(liste.ordner.filter((o) => o.gesperrt).map((o) => o.pfad));
    const ordner = (pfad) => {
        const da = je.get(pfad);
        if (da)
            return da;
        // A note in a folder the list does not know (a hidden one): it still has to show somewhere.
        const neu = { pfad, titel: pfad.slice(pfad.lastIndexOf("/") + 1), fach: null, unter: [], notizen: [] };
        je.set(pfad, neu);
        ordner(eltern(pfad)).unter.push(neu);
        return neu;
    };
    for (const o of liste.ordner) {
        if (o.gesperrt)
            continue;
        const neu = { pfad: o.pfad, titel: o.titel, fach: o.fach, unter: [], notizen: [] };
        je.set(o.pfad, neu);
        ordner(eltern(o.pfad)).unter.push(neu);
    }
    const geordnet = uniZuerst(faecher);
    const rang = new Map(geordnet.map((f, i) => [f.id, i]));
    const vonFach = new Map();
    for (const f of geordnet) {
        const daPfad = liste.fach_ordner?.[f.id];
        if (daPfad && je.has(daPfad)) {
            vonFach.set(f.id, je.get(daPfad));
            continue;
        }
        const neu = {
            pfad: fachZiel(f.id),
            titel: f.kurz ?? f.titel,
            fach: f.id,
            unter: [],
            notizen: [],
            virtuell: true,
        };
        vonFach.set(f.id, neu);
        wurzel.unter.push(neu);
    }
    for (const n of liste.notizen) {
        const ablage = ablageVon(n.pfad);
        if (gesperrt.has(ablage))
            continue;
        const zuFach = ablage === "" && n.fach ? vonFach.get(n.fach) : undefined;
        (zuFach ?? ordner(ablage)).notizen.push(n);
    }
    for (const o of [...je.values(), ...vonFach.values()]) {
        o.unter.sort(nachTitel);
        o.notizen.sort(nachTitel);
    }
    // Subjects first, in the order of the overview; a stale or unknown one is a plain folder.
    const fachRang = (o) => (o.fach !== null && rang.has(o.fach) ? rang.get(o.fach) : Infinity);
    wurzel.unter.sort((a, b) => {
        const ra = fachRang(a);
        const rb = fachRang(b);
        return ra === rb ? nachTitel(a, b) : ra < rb ? -1 : 1;
    });
    return wurzel;
}
/** Every folder a note can be moved to, in the order of the tree; also those still to make. */
export function ziele(wurzel) {
    const out = [{ pfad: "", titel: wurzel.titel }];
    const gehe = (o, vorne) => {
        for (const u of o.unter) {
            if (!u.virtuell && ebene(u.pfad) > MAX_EBENEN)
                continue;
            out.push({ pfad: u.pfad, titel: `${vorne}${u.titel}` });
            gehe(u, `${vorne}${u.titel} / `);
        }
    };
    gehe(wurzel, "");
    return out;
}
/** The folder of the tree a note stands in, also one still to make; `null` if it is not in the tree. */
export function ordnerVon(wurzel, id) {
    if (wurzel.notizen.some((n) => n.id === id))
        return wurzel.pfad;
    for (const u of wurzel.unter) {
        const pfad = ordnerVon(u, id);
        if (pfad !== null)
            return pfad;
    }
    return null;
}
/** Every note of the tree by ID, wherever it stands. */
export function notizenIm(wurzel) {
    const m = new Map();
    const gehe = (o) => {
        for (const n of o.notizen)
            m.set(n.id, n);
        o.unter.forEach(gehe);
    };
    gehe(wurzel);
    return m;
}
