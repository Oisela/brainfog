/**
 * Applet protocol v1 (docs/FORMAT.md, "Applet-Protokoll v1"): message types and the schema
 * check for everything that arrives from the applet. The applet runs in an opaque-origin
 * sandbox, so nothing it sends is trusted until it has passed `parseAppletNachricht`.
 */
export const PROTOKOLL = 1;
export const TEILE = ["regler", "werte"];
export const PNG_DATEN = "data:image/png;base64,";
/** Base64 of the 8 MiB the core takes at most (`buehne::bild::MAX_BYTES`). */
export const MAX_BILD_ZEICHEN = PNG_DATEN.length + Math.ceil((8 * 1024 * 1024) / 3) * 4;
/** A name of meta.json (docs/FORMAT.md); also keeps `__proto__` and the like out of a record. */
const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
/** More sliders than any applet has: a bigger `stand` is no applet's word. */
export const MAX_WERTE = 64;
/** A part or slider of an explanation tile (0.8.9). */
export const TEIL_NAME = /^[a-z0-9-]{1,40}$/;
/** Bounds for what a tile may report: more is no probe's word. */
const MAX_TEXT = 2000;
const MAX_LISTE = 200;
function istObjekt(x) {
    return typeof x === "object" && x !== null && !Array.isArray(x);
}
function istTextListe(x) {
    return Array.isArray(x) && x.every((e) => typeof e === "string");
}
function istGanzzahl(x) {
    return typeof x === "number" && Number.isInteger(x);
}
/**
 * Validates a message from the applet. Returns `null` for anything that is not a well-formed
 * v1 message: wrong or missing `protokoll`, unknown `typ`, wrong field types. Unknown extra
 * fields are dropped on purpose, so later protocol additions cannot leak through.
 */
export function parseAppletNachricht(daten) {
    if (!istObjekt(daten) || daten.protokoll !== PROTOKOLL)
        return null;
    switch (daten.typ) {
        case "bereit": {
            const { key, version, parameter, presets, messgroessen } = daten;
            if (typeof key !== "string" ||
                !istGanzzahl(version) ||
                !istTextListe(parameter) ||
                !istTextListe(presets) ||
                !istTextListe(messgroessen)) {
                return null;
            }
            return { typ: "bereit", key, version, parameter, presets, messgroessen };
        }
        case "wert": {
            const { name, wert, nr } = daten;
            // NaN and Infinity are no measurements: a wette must time out instead of scoring them.
            if (typeof name !== "string" || typeof wert !== "number" || !Number.isFinite(wert)) {
                return null;
            }
            if (nr === undefined)
                return { typ: "wert", name, wert };
            if (!istGanzzahl(nr))
                return null;
            return { typ: "wert", name, wert, nr };
        }
        case "stand": {
            const { werte } = daten;
            if (!istObjekt(werte))
                return null;
            const paare = Object.entries(werte);
            const gueltig = ([n, w]) => NAME.test(n) && typeof w === "number" && Number.isFinite(w);
            if (paare.length > MAX_WERTE || !paare.every(gueltig))
                return null;
            return { typ: "stand", werte: Object.fromEntries(paare) };
        }
        case "bild": {
            const { nr, png } = daten;
            if (!istGanzzahl(nr) || typeof png !== "string" || !png.startsWith(PNG_DATEN) || png.length > MAX_BILD_ZEICHEN) {
                return null;
            }
            return { typ: "bild", nr, png };
        }
        case "ereignis": {
            const { name, daten: nutzdaten } = daten;
            if (typeof name !== "string")
                return null;
            return nutzdaten === undefined
                ? { typ: "ereignis", name }
                : { typ: "ereignis", name, daten: nutzdaten };
        }
        case "taste": {
            const { taste } = daten;
            return taste === "Escape" || taste === "Alt+T" ? { typ: "taste", taste } : null;
        }
        case "puls":
            return { typ: "puls" };
        case "getan":
            return istGanzzahl(daten.nr) ? { typ: "getan", nr: daten.nr } : null;
        case "befehl_fehler": {
            const { nr, grund } = daten;
            if (!istGanzzahl(nr) || typeof grund !== "string" || grund.length > MAX_TEXT)
                return null;
            return { typ: "befehl_fehler", nr, grund };
        }
        case "probe": {
            const { nr, schritt, befunde, teile } = daten;
            const kurz = (t) => t.length <= MAX_TEXT;
            if (!istGanzzahl(nr) || !istGanzzahl(schritt) || schritt < 0 || !istTextListe(befunde) || befunde.length > MAX_LISTE || !befunde.every(kurz)) {
                return null;
            }
            if (teile !== undefined && !(istTextListe(teile) && teile.length <= MAX_LISTE && teile.every((n) => TEIL_NAME.test(n))))
                return null;
            return { typ: "probe", nr, schritt, befunde, ...(teile ? { teile } : {}) };
        }
        case "probe_ende": {
            const { nr, schritte, teile, regler, bereiche } = daten;
            const namen = (x) => istTextListe(x) && x.length <= MAX_LISTE && x.every((n) => TEIL_NAME.test(n));
            if (!istGanzzahl(nr) || !istGanzzahl(schritte) || schritte < 0 || !namen(teile) || !namen(regler))
                return null;
            const bereich = (b) => {
                const r = b;
                return typeof r === "object" && r !== null && typeof r.name === "string" && TEIL_NAME.test(r.name) && Number.isFinite(r.von) && Number.isFinite(r.bis) && r.von < r.bis;
            };
            if (bereiche !== undefined && !(Array.isArray(bereiche) && bereiche.length <= MAX_LISTE && bereiche.every(bereich)))
                return null;
            const b = bereiche;
            return { typ: "probe_ende", nr, schritte, teile, regler, ...(b ? { bereiche: b.map(({ name, von, bis }) => ({ name, von, bis })) } : {}) };
        }
        default:
            return null;
    }
}
export function parseMeta(daten) {
    if (!istObjekt(daten) ||
        typeof daten.key !== "string" ||
        !istGanzzahl(daten.version) ||
        daten.protokoll !== PROTOKOLL ||
        !istObjekt(daten.parameter) ||
        !istObjekt(daten.presets) ||
        !istObjekt(daten.messgroessen)) {
        throw new Error("meta.json: key, version, protokoll=1, parameter, presets, messgroessen erwartet");
    }
    return daten;
}
