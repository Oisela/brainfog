import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { abdeckung } from "./api";
import "./anlegen.css";
function Liste({ titel, zeilen }) {
    return (_jsxs("div", { className: "bestand-spalte", children: [_jsx("span", { className: "etikett", children: titel }), zeilen.length > 0 ? (_jsx("ul", { className: "liste-schlicht", children: zeilen.map((z, i) => (_jsx("li", { children: z }, i))) })) : (_jsx("p", { className: "gedaempft klein", children: "Nichts." }))] }));
}
const themen = (t) => t.length > 0 ? ` (${t.map((x) => x.titel).join(", ")})` : " (ohne Thema)";
/** What the script and past exams ask that no learning path covers, and the paths that stand alone. */
export function Abdeckung({ fachId, lies = abdeckung, }) {
    const [a, setA] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aktuell = true;
        lies(fachId).then((d) => aktuell && setA(d), (e) => aktuell && setFehler(String(e)));
        return () => {
            aktuell = false;
        };
    }, [lies, fachId]);
    if (fehler)
        return _jsx("p", { className: "fehler klein", children: fehler });
    if (!a)
        return _jsx("p", { className: "gedaempft klein", children: "Die Abdeckung wird gerechnet \u2026" });
    if (a.abschnitte.length === 0 && a.teilaufgaben.length === 0) {
        return _jsx("p", { className: "gedaempft klein", children: "Ohne Leseplan und Altpr\u00FCfung gibt es nichts zu vergleichen." });
    }
    const abschnitte = a.abschnitte.filter((x) => x.lernpfade.length === 0);
    const pruefTeile = a.teilaufgaben.filter((x) => !x.uebung);
    const uebungTeile = a.teilaufgaben.filter((x) => x.uebung);
    const pruefOffen = pruefTeile.filter((x) => x.lernpfade.length === 0);
    const uebungOffen = uebungTeile.filter((x) => x.lernpfade.length === 0);
    const fehlt = [
        ...abschnitte.map((x) => `Skript ${x.nr}: ${x.titel}${themen(x.themen)}`),
        ...a.teilaufgaben
            .filter((x) => x.lernpfade.length === 0)
            .map((x) => `${x.uebung ? "Übung: " : ""}${x.pruefung_titel}, ${x.nr}${x.titel ? `: ${x.titel}` : ""}${themen(x.themen)}`),
    ];
    return (_jsxs("div", { className: "bestand", "data-testid": "abdeckung", children: [_jsxs("p", { className: "klein", children: [a.abschnitte.length > 0 &&
                        `Skript: ${a.abschnitte.length - abschnitte.length} von ${a.abschnitte.length} Abschnitten abgedeckt. `, pruefTeile.length > 0 &&
                        `Altprüfungen: ${pruefTeile.length - pruefOffen.length} von ${pruefTeile.length} Teilaufgaben abgedeckt. `, uebungTeile.length > 0 &&
                        `Übungen: ${uebungTeile.length - uebungOffen.length} von ${uebungTeile.length} Teilaufgaben abgedeckt.`] }), _jsxs("div", { className: "bestand-spalten", children: [_jsx(Liste, { titel: "Fehlt in den Lernpfaden", zeilen: fehlt }), _jsx(Liste, { titel: "Nur in Lernpfaden", zeilen: a.nur_lernpfad.map((l) => l.titel) })] })] }));
}
