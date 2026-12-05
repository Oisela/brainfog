const STRICHE = new Set(["-", "\u00AD", "\u2010", "\u2011"]);
/** What the search compares: no whitespace, hyphens or case, as `buehne::ohne_umbruch` in the core. */
function zeichen(c) {
    return /\s/.test(c) || STRICHE.has(c) ? "" : c.toLowerCase();
}
const UMLAUT = { a: "ä", o: "ö", u: "ü" };
/**
 * Joins an umlaut the PDF's text splits (`¨ a`, or `a` with U+0308) back into one character, as
 * `buehne::ohne_umbruch` does; the joined one keeps the vowel's `her`, so boxes stay on the glyph.
 */
function umlauteZusammen(z, her) {
    const zAus = [];
    const herAus = [];
    for (let i = 0; i < z.length; i++) {
        if (z[i] === "\u00A8" && UMLAUT[z[i + 1]]) {
            zAus.push(UMLAUT[z[++i]]);
            herAus.push(her[i]);
        }
        else if (UMLAUT[z[i]] && z[i + 1] === "\u0308") {
            zAus.push(UMLAUT[z[i]]);
            herAus.push(her[i++]);
        }
        else {
            zAus.push(z[i]);
            herAus.push(her[i]);
        }
    }
    return [zAus, herAus];
}
export function ohneUmbruch(text) {
    const z = [...[...text].map(zeichen).join("")];
    return umlauteZusammen(z, z)[0].join("");
}
export function stueckeAus(items, mass) {
    return items.map((t) => {
        const [, , , , e, f] = t.transform;
        // shortcut: horizontal text only, a glyph from 0.2 below to 0.8 above the baseline; enough
        // for scripts and sheets, turned text would need the item's direction.
        const [x1, y1] = mass.convertToViewportPoint(e, f - 0.2 * t.height);
        const [x2, y2] = mass.convertToViewportPoint(e + t.width, f + 0.8 * t.height);
        const x = Math.min(x1, x2) / mass.width;
        const y = Math.min(y1, y2) / mass.height;
        return { str: t.str, x, y, b: Math.abs(x2 - x1) / mass.width, h: Math.abs(y2 - y1) / mass.height };
    });
}
/** Where each character of `str` ends as a share of its width, measured in the font family pdf.js names. */
export function enden(g, str, familie) {
    g.font = `100px ${familie}`;
    const ganz = g.measureText(str).width;
    if (!(ganz > 0))
        return undefined;
    let bis = "";
    return [...str].map((c) => g.measureText((bis += c)).width / ganz);
}
/** The boxes of the first place where `text` stands, one per text run it touches; `null` if not on the page. */
export function finde(stuecke, text) {
    const gesucht = ohneUmbruch(text);
    if (!gesucht)
        return null;
    // Every compared character with the run and the position it came from.
    const alle = [];
    const roh = [];
    stuecke.forEach((s, stueck) => {
        const z = [...s.str];
        z.forEach((c, pos) => {
            for (const k of zeichen(c)) {
                alle.push(k);
                roh.push({ stueck, pos, laenge: z.length });
            }
        });
    });
    const [z, her] = umlauteZusammen(alle, roh);
    const flach = z.join("");
    // `her` counts code points, `indexOf` UTF-16 units: compare on code points as well.
    const at = flach.indexOf(gesucht);
    if (at < 0)
        return null;
    const start = [...flach.slice(0, at)].length;
    const treffer = her.slice(start, start + [...gesucht].length);
    const boxen = new Map();
    for (const h of treffer) {
        const b = boxen.get(h.stueck);
        if (b)
            b.bis = h.pos;
        else
            boxen.set(h.stueck, { von: h.pos, bis: h.pos, laenge: h.laenge });
    }
    return [...boxen].map(([i, { von, bis, laenge }]) => {
        const s = stuecke[i];
        const ende = (n) => (n < 0 ? 0 : (s.enden?.[n] ?? (n + 1) / laenge));
        const links = ende(von - 1);
        return { x: s.x + s.b * links, y: s.y, b: s.b * (ende(bis) - links), h: s.h };
    });
}
