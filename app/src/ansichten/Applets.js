import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Hilfe } from "../design/Hilfe";
import { appletGruppen, appletThemen } from "./applets-darstellung";
import { kapitelVon, themaNummer } from "./faecher-darstellung";
import "./applets.css";
/** Tab "Applets" of a subject: every applet of the subject, grouped by chapter. */
export function Applets({ fach, applets, onOeffne }) {
    const titel = new Map();
    for (const k of kapitelVon(fach.themen))
        if (k.nr !== null)
            titel.set(k.nr, k.titel);
    const gruppen = appletGruppen(applets, titel);
    // A single group without a chapter needs no heading of its own.
    const mitKoepfen = gruppen.length > 1 || gruppen[0]?.nr != null;
    return (_jsxs("div", { className: "applets", children: [gruppen.map((g) => (_jsxs("section", { className: "applet-gruppe", "aria-label": g.titel, children: [mitKoepfen && (_jsxs("h2", { className: "kapitel-titel", children: [g.nr !== null && _jsx("span", { className: "nr", children: g.nr }), g.titel, _jsxs("span", { className: "kapitel-stand klein gedaempft", children: [g.applets.length, " ", g.applets.length === 1 ? "Applet" : "Applets"] })] })), _jsx("ol", { className: "applet-liste", children: g.applets.map((a) => (_jsxs("li", { className: a.kaputt ? "applet-zeile kaputt" : "applet-zeile", "data-applet": a.key, children: [_jsx("span", { className: "nr", children: a.themen[0] ? themaNummer(a.themen[0]) : "" }), _jsxs("span", { className: "applet-text", children: [a.kaputt ? (_jsx("span", { className: "applet-titel", children: a.titel })) : (_jsx("button", { className: "applet-titel", title: "Das Applet ohne Lektion \u00F6ffnen", onClick: () => onOeffne(a), children: a.titel })), _jsx("span", { className: "klein gedaempft", children: a.themen.length > 0 ? appletThemen(a) : "Keinem Thema zugeordnet" }), a.kaputt && _jsxs("span", { className: "klein applet-grund", children: ["L\u00E4sst sich nicht \u00F6ffnen: ", a.kaputt] })] }), _jsx("span", { className: "klein gedaempft applet-version", children: a.version !== null ? `Version ${a.version}` : "" })] }, a.key))) })] }, g.schluessel))), _jsx("p", { className: "thema-hinweis", children: _jsx(Hilfe, { name: "Applets", text: "Ein Klick \u00F6ffnet das Applet ohne Lektion: zum Ausprobieren, ohne Wette und ohne Wertung." }) })] }));
}
