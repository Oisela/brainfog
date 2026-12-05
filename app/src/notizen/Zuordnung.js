import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useMemo, useState } from "react";
import { themaTitel, uniZuerst } from "./liste";
import { zielVon } from "./verweise";
function Marke({ wort, titel, onWeg }) {
    return (_jsxs("span", { className: "notiz-marke", title: titel, children: [wort, onWeg && (_jsx("button", { "aria-label": `${wort} entfernen`, onClick: onWeg, children: "\u00D7" }))] }));
}
/**
 * What a note is about, in its frontmatter (`fach`, `themen`, `knoten`): how the list groups it
 * and what the brain will read. All of it is optional, a note may stand entirely on its own.
 */
export function Zuordnung({ seite, faecher, ziele, text, onAendern }) {
    const [knotenFeld, setKnotenFeld] = useState("");
    const geordnet = useMemo(() => uniZuerst(faecher), [faecher]);
    const themaVon = useMemo(() => {
        const m = new Map();
        for (const f of faecher)
            for (const t of f.themen)
                m.set(t.id, { titel: themaTitel(t), fach: f.id });
        return m;
    }, [faecher]);
    const knotenZiele = useMemo(() => ziele.filter((z) => z.art === "knoten"), [ziele]);
    const fachZeile = faecher.find((f) => f.id === seite.fach);
    const themenWahl = (fachZeile ? [fachZeile] : geordnet).flatMap((f) => f.themen).filter((t) => !seite.themen.includes(t.id));
    const fachWort = fachZeile ? (fachZeile.kurz ?? fachZeile.titel) : null;
    // The properties under the title, as marks: subject, each topic, each node.
    const teile = [
        ...(fachWort ? [{ art: "fach", wort: fachWort }] : []),
        ...seite.themen.map((t) => ({ art: "thema", wort: themaVon.get(t)?.titel ?? "Thema" })),
        ...seite.knoten.map((k) => ({ art: "knoten", wort: zielVon(ziele, k)?.titel ?? "Knoten" })),
    ];
    function knotenWahl(wert) {
        setKnotenFeld(wert);
        // The datalist puts the chosen title into the field; anything else is still being typed.
        const z = knotenZiele.find((k) => k.titel === wert);
        if (!z)
            return;
        setKnotenFeld("");
        onAendern((b) => (b.knoten.includes(z.id) ? b : { ...b, knoten: [...b.knoten, z.id] }));
    }
    return (_jsxs("details", { className: "notiz-bezug", "data-testid": "notiz-bezug", children: [_jsx("summary", { className: "notiz-eigenschaften klein", children: teile.length > 0 ? (teile.map((t, i) => (_jsx("span", { className: "notiz-marke", "data-art": t.art, children: t.wort }, i)))) : (_jsx("span", { className: "gedaempft", children: "Freie Notiz" })) }), _jsxs("div", { className: "notiz-bezug-felder", children: [_jsxs("label", { className: "klein", children: [_jsx("span", { className: "etikett", children: "Fach oder Bereich" }), _jsxs("select", { "aria-label": "Fach oder Bereich", value: seite.fach ?? "", onChange: (e) => {
                                    const fach = e.target.value || null;
                                    // Topics of another subject would keep the note in the old group.
                                    onAendern((b) => ({
                                        ...b,
                                        fach,
                                        themen: b.themen.filter((t) => fach !== null && themaVon.get(t)?.fach === fach),
                                    }));
                                }, children: [_jsx("option", { value: "", children: "Keins" }), geordnet.map((f) => (_jsx("option", { value: f.id, children: f.kurz ?? f.titel }, f.id)))] })] }), _jsxs("div", { className: "notiz-marken klein", children: [_jsx("span", { className: "etikett", children: "Themen" }), seite.themen.map((t) => (_jsx(Marke, { wort: themaVon.get(t)?.titel ?? t, onWeg: () => onAendern((b) => ({ ...b, themen: b.themen.filter((x) => x !== t) })) }, t))), themenWahl.length > 0 && (_jsxs("select", { "aria-label": "Thema zuordnen", value: "", onChange: (e) => {
                                    const t = e.target.value;
                                    if (t)
                                        onAendern((b) => ({ ...b, fach: b.fach ?? themaVon.get(t)?.fach ?? null, themen: [...b.themen, t] }));
                                }, children: [_jsx("option", { value: "", children: "Thema w\u00E4hlen" }), themenWahl.map((t) => (_jsx("option", { value: t.id, children: themaTitel(t) }, t.id)))] }))] }), _jsxs("div", { className: "notiz-marken klein", children: [_jsx("span", { className: "etikett", children: "Knoten" }), seite.knoten.map((k) => {
                                const verlinkt = text.toUpperCase().includes(k.toUpperCase());
                                return (_jsx(Marke, { wort: zielVon(ziele, k)?.titel ?? k, titel: verlinkt ? "Im Text verlinkt" : undefined, onWeg: verlinkt ? undefined : () => onAendern((b) => ({ ...b, knoten: b.knoten.filter((x) => x !== k) })) }, k));
                            }), knotenZiele.length > 0 && (_jsxs(_Fragment, { children: [_jsx("input", { list: "notiz-knoten-liste", "aria-label": "Knoten zuordnen", placeholder: "Knoten suchen", value: knotenFeld, onChange: (e) => knotenWahl(e.target.value) }), _jsx("datalist", { id: "notiz-knoten-liste", children: knotenZiele.map((k) => (_jsx("option", { value: k.titel }, k.id))) })] }))] })] })] }));
}
