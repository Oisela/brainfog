import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Hilfe } from "../design/Hilfe";
import { Formeltext } from "../markdown/Formeltext";
import { useZielOeffnen } from "../steuerung/ziel";
import { Blaetter } from "./Blaetter";
import { nieGefragt, themaNummer } from "./faecher-darstellung";
import { artText, datumText, einschaetzungText, punkteText } from "./pruefungen-darstellung";
/** One place for everything to calculate: the sheets on top, then all tasks, then past exams. */
export function Aufgaben({ fach, daten, blaetter, blattOffen, onBlattOffen, onBlattGeaendert, uebungen, gemischt, onLektion, }) {
    const { oeffne, fehler } = useZielOeffnen();
    // Generated exams and sheets are no past tasks: they have their own place.
    const pruefungen = (daten?.pruefungen ?? []).filter((p) => p.art !== "ki_probe" && p.art !== "uebung" && p.teilaufgaben && p.teilaufgaben.length > 0);
    const titelVon = new Map();
    for (const t of fach.themen) {
        titelVon.set(t.id.toLowerCase(), `${themaNummer(t)} ${t.titel}`.trim());
        titelVon.set(t.titel.toLowerCase(), `${themaNummer(t)} ${t.titel}`.trim());
    }
    const gefragt = pruefungen.flatMap((p) => p.teilaufgaben.flatMap((a) => a.themen));
    const nie = pruefungen.length > 0 ? nieGefragt(fach.themen, gefragt) : [];
    return (_jsxs("div", { className: "aufgaben stapel", children: [blaetter.length > 0 && (_jsx(Blaetter, { blaetter: blaetter, offen: blattOffen, onOffen: onBlattOffen, onLektion: (l, t) => onLektion(l, t, null), onGeaendert: onBlattGeaendert })), uebungen.length > 0 && (_jsxs("section", { className: "stapel", "aria-labelledby": "alle-aufgaben", "data-testid": "alle-aufgaben", children: [_jsxs("div", { className: "aufgaben-kopf", children: [_jsx("h3", { id: "alle-aufgaben", children: _jsx(Hilfe, { name: "Alle Aufgaben", text: "Die Reihenfolge kommt aus deinen Ergebnissen. Gemischt wechseln sich die Themen ab.", children: "Alle Aufgaben" }) }), gemischt[0] && (_jsx("button", { "data-testid": "gemischt-starten", onClick: () => void oeffne(gemischt[0]), children: "Gemischt starten" }))] }), _jsx("table", { className: "aufgaben-liste", children: _jsx("tbody", { children: uebungen.map((u) => (_jsxs("tr", { children: [_jsx("td", { children: _jsx("button", { className: "verweis", onClick: () => onLektion(u.lektion, u.titel, u.thema), children: _jsx(Formeltext, { text: u.titel }) }) }), _jsx("td", { className: "klein gedaempft", children: u.rolle === "altaufgabe" ? "Altaufgabe" : "Übung" }), _jsx("td", { className: "klein gedaempft", children: u.warum ?? (u.dran ? "" : "wartet") })] }, u.lektion))) }) })] })), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler })), nie.length > 0 && (_jsxs("p", { className: "nie-gefragt klein", children: [_jsx("span", { className: "etikett", children: "Nie gefragt" }), " ", nie.map((t) => `${themaNummer(t)} ${t.titel}`.trim()).join(", ")] })), pruefungen.map((p) => (_jsxs("section", { className: "aufgaben-block", "aria-label": p.titel, children: [_jsxs("h3", { children: [p.titel, _jsxs("span", { className: "klein gedaempft", children: [datumText(p.datum), ", ", artText(p.art), ", ", punkteText(p.max)] })] }), _jsx("p", { className: "klein gedaempft aufgaben-einschaetzung", children: einschaetzungText(p) }), _jsx("ol", { children: p.teilaufgaben.map((a) => (_jsxs("li", { children: [_jsx("span", { className: "nr", children: a.nr }), _jsxs("span", { className: "aufgabe-themen", children: [a.themen.length === 0 && _jsx("span", { className: "gedaempft klein", children: "ohne Thema" }), a.themen.map((th) => (_jsx("span", { className: "chip", children: titelVon.get(th.trim().toLowerCase()) ?? th }, th)))] }), _jsx("span", { className: "punkte klein", children: punkteText(a.punkte) })] }, a.nr))) })] }, p.id)))] }));
}
