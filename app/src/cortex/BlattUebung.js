import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Dialog } from "../design/Dialog";
import { useVorbereiten } from "../brett/LektionFenster";
import { tutorBrett } from "../brett/seite";
import { uebungApi } from "../brett/uebung";
import { useNavigation } from "../layout/navigation";
import { planAbAufgabe } from "./aufgaben";
export function BlattUebung({ datei, titel, nr, aufgabe, buchstabe, pruefung, onZu }) {
    const { geheZu } = useNavigation();
    const { lauf, fehler, los, go } = useVorbereiten({
        ...uebungApi,
        async vorbereiten(wunsch, kontext, stueck) {
            const v = await uebungApi.vorbereiten(wunsch, kontext, stueck);
            return { ...v, plan: planAbAufgabe(v.plan, aufgabe, buchstabe) };
        },
    });
    const wunsch = { cortex: null, blatt: datei, aufgaben: [aufgabe], theorie_zuerst: false, selbst: true, pruefung };
    const liest = lauf?.art === "liest";
    const startet = lauf?.art === "go";
    const bereit = lauf?.art === "bereit" ? lauf.v : null;
    async function starten() {
        if (!bereit) {
            await los(wunsch);
            return;
        }
        const vorher = tutorBrett.zustand();
        await go(wunsch, bereit);
        if (tutorBrett.zustand() !== vorher)
            geheZu("tutor");
    }
    return (_jsxs(Dialog, { className: "lektion-fenster", label: "\u00DCbung starten", onSchliessen: startet ? undefined : onZu, portal: true, fangTasten: true, children: [_jsx("header", { className: "lektion-kopf", children: _jsx("h2", { children: "\u00DCbung starten" }) }), _jsxs("div", { className: "lektion-seite", children: [_jsxs("p", { children: [titel, " \u00B7 Aufgabe ", nr] }), (liest || startet || bereit) && (_jsx("p", { role: "status", children: liest ? "Hans bereitet die Aufgabe vor …" : startet ? "Übung wird geöffnet …" : "Bereit." })), fehler && _jsx("p", { className: "fehler", role: "alert", children: fehler })] }), _jsxs("footer", { className: "lektion-fuss", children: [_jsx("button", { type: "button", disabled: startet, onClick: onZu, children: "Schlie\u00DFen" }), _jsx("button", { type: "button", className: "primaer", disabled: liest || startet, onClick: () => void starten(), children: bereit ? "Go" : "Los" })] })] }));
}
