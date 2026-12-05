import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { fachFarbe } from "../ansichten/Faecher";
import { Balken } from "../design/Tinte";
import "./tag.css";
// Shared by check-in and check-out (0.8.20, S1): full-page calm flow, one step at a time,
// actions pinned at the top and choices sorted by selected-first and Cortex.
/** Color and short name of a subject by its place in the overview, as everywhere on Home. */
export function fachVon(faecher, id) {
    const i = faecher.findIndex((f) => f.id === id);
    if (i < 0)
        return null;
    return { name: faecher[i].kurz ?? faecher[i].titel, farbe: fachFarbe(i, faecher[i].farbe), rang: i };
}
/** "1,5 von 2,5 Tagen": learning days with at most one decimal, German style. */
export function tageText(ist, soll) {
    const zahl = (n) => n.toLocaleString("de-AT", { maximumFractionDigits: 1 });
    return `${zahl(ist)} von ${zahl(soll)} ${soll === 1 ? "Tag" : "Tagen"}`;
}
/** Calm backlog on half days: "im Plan", "½ Tag offen", "1½ Tage offen". */
export function restText(offen) {
    const halbe = Math.round(offen * 2);
    if (halbe <= 0)
        return "im Plan";
    const zahl = `${Math.floor(halbe / 2) || ""}${halbe % 2 ? "½" : ""}`;
    return `${zahl} ${halbe <= 2 ? "Tag" : "Tage"} offen`;
}
/** "7. – 13. 12." for the week starting on `ab` (ISO date). */
export function wochenText(ab) {
    const [j, m, t] = ab.split("-").map(Number);
    const von = new Date(j, m - 1, t);
    const bis = new Date(j, m - 1, t + 6);
    const monat = von.getMonth() === bis.getMonth() ? "" : ` ${von.getMonth() + 1}.`;
    return `${von.getDate()}.${monat} – ${bis.getDate()}. ${bis.getMonth() + 1}.`;
}
/** Calm hint about today's chosen load so the morning plan stays realistic without guilt. */
export function umfangText(anzahl) {
    if (anzahl === 0)
        return "Noch nichts gewählt";
    if (anzahl <= 4)
        return `${anzahl} ${anzahl === 1 ? "Punkt" : "Punkte"} · guter Umfang`;
    if (anzahl <= 6)
        return `${anzahl} Punkte · sportlich`;
    return `${anzahl} Punkte · vielleicht 1–2 parken?`;
}
export function Blatt({ schritt, von, schritte, aktionen, onSchritt, breit, nacht, children, }) {
    return (_jsxs("div", { className: `tag-blatt${breit ? " tag-breit" : ""}${nacht ? " tag-nacht" : ""}`, children: [!nacht && (_jsxs("header", { className: "tag-oben", children: [_jsx("nav", { className: "tag-punkte", "aria-label": "Schritte", children: Array.from({ length: von }, (_, i) => {
                            const name = schritte?.[i];
                            const klickbar = Boolean(onSchritt && i < schritt);
                            return klickbar ? (_jsxs("button", { type: "button", className: "tag-punkt an klickbar", onClick: () => onSchritt?.(i), children: [_jsx("i", { "aria-hidden": "true" }), name && _jsx("span", { children: name })] }, i)) : (_jsxs("span", { className: `tag-punkt${i <= schritt ? " an" : ""}${i === schritt ? " aktuell" : ""}`, children: [_jsx("i", { "aria-hidden": "true" }), name && _jsx("span", { children: name })] }, i));
                        }) }), aktionen && _jsx("div", { className: "tag-aktionen", children: aktionen })] })), _jsx("div", { className: "tag-schritt wird-scharf", children: children }, schritt)] }));
}
export function PunktText({ punkt, faecher, ohneFach }) {
    const fach = fachVon(faecher, punkt.fach);
    const name = fach?.name ?? punkt.fach_titel;
    return (_jsxs("span", { className: "tag-punkt-text", children: [!ohneFach && name && (_jsx("b", { className: "tag-fach", style: fach ? { color: fach.farbe } : undefined, children: name })), punkt.titel] }));
}
/** Groups points by Cortex in the order of `faecher` (subjects without Cortex last). */
function nachCortex(punkte, faecher) {
    const map = new Map();
    for (const p of punkte) {
        const f = fachVon(faecher, p.fach);
        const key = p.fach ?? p.fach_titel ?? "__ohne__";
        const name = f?.name ?? p.fach_titel ?? "Ohne Cortex";
        const rang = f ? f.rang : p.fach_titel ? 900 : 1000;
        let g = map.get(key);
        if (!g) {
            g = { key, name, farbe: f?.farbe, rang, punkte: [] };
            map.set(key, g);
        }
        g.punkte.push(p);
    }
    return [...map.values()].sort((a, b) => a.rang - b.rang || a.name.localeCompare(b.name, "de"));
}
/** Pick for a day: chosen items always first, everything grouped & sorted by Cortex. */
export function Wahl({ auswahl, gewaehlt, faecher, onWechsel, gewaehltTitel = "Heute dabei", poolTitel = "Noch aus dieser Woche", }) {
    const dabei = auswahl.filter((p) => gewaehlt.includes(p.id));
    const offen = auswahl.filter((p) => !gewaehlt.includes(p.id));
    const dabeiGruppen = nachCortex(dabei, faecher);
    const offenGruppen = nachCortex(offen, faecher);
    let idx = 0;
    const gruppeListe = (gruppen, an) => (_jsx("div", { className: "tag-gruppen", children: gruppen.map((g) => (_jsxs("div", { className: "tag-gruppe", children: [_jsxs("div", { className: "tag-gruppe-kopf", children: [_jsx("span", { className: "tag-cortex-punkt", style: g.farbe ? { background: g.farbe } : undefined, "aria-hidden": "true" }), _jsx("span", { className: "tag-cortex-name", style: g.farbe ? { color: g.farbe } : undefined, children: g.name }), _jsx("span", { className: "klein gedaempft", children: g.punkte.length })] }), _jsx("ul", { className: "tag-wahl tag-reihum", children: g.punkte.map((p) => {
                        const i = Math.min(idx++, 8);
                        return (_jsx("li", { style: { "--i": i }, children: _jsxs("label", { className: an ? "an" : undefined, style: g.farbe ? { "--cortex": g.farbe } : undefined, children: [_jsx("input", { type: "checkbox", checked: an, onChange: () => onWechsel(p.id) }), _jsx(PunktText, { punkt: p, faecher: faecher, ohneFach: true })] }) }, p.id));
                    }) })] }, g.key))) }));
    return (_jsxs("div", { className: "tag-wahl-bereiche", children: [_jsxs("section", { className: "tag-wahl-zone tag-wahl-dabei", "aria-label": gewaehltTitel, children: [_jsxs("div", { className: "tag-zone-kopf", children: [_jsx("h2", { children: gewaehltTitel }), _jsx("span", { className: "tag-zaehler", children: umfangText(dabei.length) })] }), dabeiGruppen.length > 0 ? (gruppeListe(dabeiGruppen, true)) : (_jsx("p", { className: "klein gedaempft tag-zone-leer", children: "Klick rechts oder unten auf Punkte, die du heute angehen willst." }))] }), offenGruppen.length > 0 && (_jsxs("section", { className: "tag-wahl-zone tag-wahl-pool", "aria-label": poolTitel, children: [_jsxs("div", { className: "tag-zone-kopf", children: [_jsx("h2", { children: poolTitel }), _jsxs("span", { className: "klein gedaempft", children: [offen.length, " offen"] })] }), gruppeListe(offenGruppen, false)] }))] }));
}
/** Toggles `id` in a list, keeping the order of the rest. */
export function umschalten(liste, id) {
    return liste.includes(id) ? liste.filter((x) => x !== id) : [...liste, id];
}
/** This week per subject: done of planned learning days, the bar grows in when it appears.
 * `rest` adds the calm backlog per subject (Home). */
export function WocheBalken({ woche, faecher, rest }) {
    return (_jsx("ul", { className: "tag-woche", children: woche.faecher.map((f) => {
            const fach = fachVon(faecher, f.fach);
            const name = fach?.name ?? "Fach";
            return (_jsxs("li", { children: [_jsxs("span", { children: [_jsx("b", { className: "tag-fach", style: fach ? { color: fach.farbe } : undefined, children: name }), _jsx("span", { className: "klein gedaempft", children: tageText(f.ist_lerntage, f.soll_lerntage) }), rest && _jsx("span", { className: "tag-rest klein gedaempft", children: restText(f.offen_lerntage) })] }), _jsx(Balken, { anteil: f.anteil, farbe: fach?.farbe, name: `${name} diese Woche` })] }, f.fach));
        }) }));
}
