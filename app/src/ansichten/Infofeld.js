import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { guthabenText, standText, terminLage } from "./infofeld-text";
function Zeile({ name, stand, children }) {
    const alt = stand === undefined ? null : standText(stand);
    return (_jsxs("div", { children: [_jsx("dt", { children: name }), _jsxs("dd", { children: [children, alt && _jsx("span", { className: "info-stand", children: alt })] })] }));
}
/**
 * What else is known about the day, knapp: the API credit and the appointments. It shows what it
 * knows: a line without data is simply not there, and nothing from the network is ever red.
 */
export function Infofeld({ guthaben, kalender }) {
    if (!guthaben && !kalender)
        return null;
    const termine = kalender ? terminLage(kalender.termine) : null;
    return (_jsx("section", { className: "heute-block infofeld", "aria-label": "\u00DCberblick", "data-testid": "infofeld", children: _jsxs("dl", { className: "info-zeilen", children: [guthaben && _jsx(Zeile, { name: "API-Guthaben", children: guthabenText(guthaben) }), kalender && termine && (_jsx(Zeile, { name: "Kalender", stand: kalender.stand_tage, children: termine.leer ?? (_jsxs("ul", { className: "info-termine", children: [termine.zeilen.map((t, i) => (_jsx("li", { title: t, children: t }, i))), termine.weitere > 0 && _jsxs("li", { className: "gedaempft", children: ["und ", termine.weitere, " weitere"] })] })) }))] }) }));
}
