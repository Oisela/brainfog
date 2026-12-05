import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useSyncExternalStore } from "react";
import { Text } from "./karten";
import { abonniereDran, plan, planDran, vorschlagSchritte } from "./lektion";
import { PunkteFrei } from "./PunkteLeiste";
import { tutorBrett } from "./seite";
import { fuelle } from "../design/steckplatz";
import { freiSteuerung } from "../tutor/frei/steuerung";
const brettId = () => tutorBrett.zustand()?.brett ?? null;
/** The dots of a big topic in free mode, at the end of the line with the sign (0.7, A5, test point 12). */
export function FreiPunkte({ ansicht }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
    const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
    if (ansicht !== "tutor" || !s || s.ablauf !== "frei" || s.fertig)
        return null;
    return _jsx(PunkteFrei, { stand: s });
}
const vorschlag = () => {
    const brett = brettId();
    return brett && !freiSteuerung.laeuft() && planDran(brett) === "vorschlag" ? (freiSteuerung.zustand().stand?.verlauf?.at(-1)?.antwort ?? null) : null;
};
/**
 * A big topic in free mode (0.7, A5, test point 12): the tutor window opens with his steps; Enter
 * makes them the plan, and the window is small again, only the dots stay.
 */
export function PlanVorschlag({ ansicht }) {
    const text = useSyncExternalStore(abonniereDran, vorschlag);
    if (ansicht !== "tutor" || !text)
        return null;
    return (_jsxs("div", { className: "frage-offen plan-vorschlag", "data-testid": "plan-vorschlag", children: [_jsxs("p", { className: "frage-kopf", children: ["Daraus mache ich ", vorschlagSchritte(text).length, " Schritte"] }), _jsx("ol", { children: vorschlagSchritte(text).map((t, i) => (_jsx("li", { children: _jsx(Text, { text: t }) }, i))) }), _jsx("p", { className: "gedaempft klein", children: "Passt das? Enter. Oder sag, was anders sein soll." })] }));
}
fuelle("inhalt", PlanVorschlag);
fuelle("ueber", FreiPunkte);
