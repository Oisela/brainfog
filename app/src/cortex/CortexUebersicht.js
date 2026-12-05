import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { fachFarbe } from "../ansichten/Faecher";
import { datumText } from "../ansichten/faecher-darstellung";
import { hilfsmittelText } from "../ansichten/pruefungen-darstellung";
import { inTagen } from "../tag/Home";
import { tauriTagApi } from "../tag/api";
import { tageText } from "../tag/teile";
import { naechsteFrist, sitzenText } from "./bloecke";
import { fachFarbeSetzen, fachPauseSetzen, fristenLaden, themenBloecke } from "./fachApi";
import { KaestchenReihe } from "./FachThemen";
import "./fach.css";
// Cortex overview (0.8.20, S4; docs/entwurf/v0.8.20/semesterplan/index.html, "Cortex"): one row per
// subject across the page with exam, next deadline, a box per topic and this week. Paused subjects
// stand last, grey, with only "Pause beenden".
/** The colour as `#rrggbb` for the colour field: the chosen one, else the one by position. */
function farbFeldWert(fach, index) {
    if (fach.farbe)
        return fach.farbe;
    // shortcut: the field cannot read a CSS variable, so it starts black until a colour is chosen.
    const wert = getComputedStyle(document.documentElement).getPropertyValue(`--x${(index % 5) + 1}`).trim();
    return /^#[0-9a-f]{6}$/i.test(wert) ? wert : "#000000";
}
function Zeile({ fach, index, woche, frist, bloecke, onOeffne, onGeaendert, }) {
    const [fehler, setFehler] = useState(null);
    const farbe = fachFarbe(index, fach.farbe);
    const name = fach.kurz ?? fach.titel;
    const w = woche?.faecher.find((f) => f.fach === fach.id);
    const erlaubt = hilfsmittelText(fach.angaben?.hilfsmittel);
    async function tue(schritt) {
        try {
            await schritt();
            setFehler(null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return (_jsxs("li", { className: fach.pausiert ? "cortex-zeile tinte-rand pausiert" : "cortex-zeile tinte-rand", "data-testid": "cortex-zeile", style: { "--strich-farbe": farbe, "--fach": farbe }, children: [_jsx("label", { className: "cortex-farbe", title: "Farbe des Fachs \u00E4ndern", children: _jsx("input", { type: "color", "aria-label": `Farbe von ${name}`, value: farbFeldWert(fach, index), onChange: (e) => void tue(() => fachFarbeSetzen(fach.id, e.target.value)) }) }), _jsxs("div", { className: "cortex-fach", children: [_jsx("button", { className: "verweis", "data-testid": "fach-oeffnen", onClick: () => onOeffne({ fach: fach.id }), children: _jsx("b", { children: name }) }), _jsx("span", { className: "klein gedaempft", children: [fach.kurz ? fach.titel : null, fach.angaben?.prof].filter(Boolean).join(" · ") })] }), fach.pausiert ? (_jsxs(_Fragment, { children: [_jsxs("div", { children: ["pausiert", _jsx("br", {}), _jsx("span", { className: "klein gedaempft", children: fach.termin && (fach.tage_bis ?? -1) >= 0 ? datumText(fach.termin) : "Termin offen" })] }), _jsxs("div", { className: "cortex-breit klein gedaempft", children: [fach.themen.length, " ", fach.themen.length === 1 ? "Thema" : "Themen", ", Stand bleibt erhalten. Karten ruhen."] }), _jsx("div", { children: _jsx("button", { onClick: () => void tue(() => fachPauseSetzen(fach.id, false)), children: "Pause beenden" }) })] })) : (_jsxs(_Fragment, { children: [_jsxs("div", { children: [fach.termin && (fach.tage_bis ?? -1) >= 0 ? datumText(fach.termin) : _jsx("span", { className: "gedaempft", children: "\u2013" }), _jsx("br", {}), _jsx("span", { className: "klein gedaempft", children: [fach.tage_bis !== null && fach.tage_bis >= 0 ? `${fach.tage_bis} Tage` : null, erlaubt].filter(Boolean).join(" · ") })] }), _jsx("div", { children: frist ? (_jsxs(_Fragment, { children: [_jsx("b", { children: frist.titel }), _jsx("br", {}), _jsxs("span", { className: "klein gedaempft", children: [datumText(frist.tag), " \u00B7 ", inTagen(frist.tage)] })] })) : (_jsx("span", { className: "gedaempft", children: "\u2013" })) }), _jsx("div", { children: bloecke && bloecke.length > 0 && (_jsxs(_Fragment, { children: [_jsx(KaestchenReihe, { bloecke: bloecke, klein: true }), _jsx("span", { className: "klein gedaempft", children: sitzenText(bloecke) })] })) }), _jsx("div", { children: w ? tageText(w.ist_lerntage, w.soll_lerntage) : _jsx("span", { className: "gedaempft", children: "\u2013" }) })] })), fehler && (_jsx("p", { className: "klein fehler cortex-breit", role: "alert", children: fehler }))] }));
}
/** The rows of all subjects; paused ones last. `index` is the place in the overview (colour). */
export function CortexUebersicht({ faecher, alle, onOeffne, onGeaendert, }) {
    const [woche, setWoche] = useState(null);
    const [fristen, setFristen] = useState([]);
    const [bloecke, setBloecke] = useState({});
    const ids = faecher.map((f) => f.id).join(" ");
    useEffect(() => {
        let lebt = true;
        // Each part may fail alone; the row then shows a dash there and stays usable.
        tauriTagApi.woche().then((w) => lebt && setWoche(w), () => { });
        fristenLaden().then((f) => lebt && setFristen(f), () => { });
        for (const id of ids.split(" ").filter(Boolean)) {
            themenBloecke(id).then((b) => lebt && setBloecke((alt) => ({ ...alt, [id]: b })), () => { });
        }
        return () => {
            lebt = false;
        };
    }, [ids, faecher]);
    const reihe = [...faecher.filter((f) => !f.pausiert), ...faecher.filter((f) => f.pausiert)];
    return (_jsxs("div", { className: "cortex-liste", children: [_jsxs("div", { className: "cortex-spalten klein gedaempft", "aria-hidden": "true", children: [_jsx("span", {}), _jsx("span", { children: "Fach" }), _jsx("span", { children: "Pr\u00FCfung" }), _jsx("span", { children: "N\u00E4chste Frist" }), _jsx("span", { children: "Themen" }), _jsx("span", { children: "Diese Woche" })] }), _jsx("ul", { className: "cortex-zeilen", children: reihe.map((f) => (_jsx(Zeile, { fach: f, index: alle.indexOf(f), woche: woche, frist: naechsteFrist(fristen, f.id), bloecke: bloecke[f.id], onOeffne: onOeffne, onGeaendert: onGeaendert }, f.id))) })] }));
}
