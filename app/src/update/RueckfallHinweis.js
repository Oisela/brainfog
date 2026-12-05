import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { feedbackSenden } from "../api";
import { rueckfallQuittieren, startOk } from "./sicherheit";
import "./UpdateBereich.css";
// Module level: the hint mounts again with every view change, the feedback must be saved once.
let meldung = null;
/** Saves the automatic way back as feedback, then forgets it. Without a vault it stays for the next start. */
export function rueckfallMelden() {
    meldung ??= startOk().then(async (r) => {
        if (!r)
            return null;
        try {
            await feedbackSenden(`Automatischer Rückfall: v${r.von} kam zweimal nicht bis zur Oberfläche, die App hat v${r.nach} wieder installiert.`, false, { ansicht: "start", lektion: null, schritt: null, stufe: null, letzte_eingabe: null }, { art: "fehler", markierungen: [] });
            await rueckfallQuittieren();
            return { rueckfall: r, gemeldet: true };
        }
        catch {
            return { rueckfall: r, gemeldet: false };
        }
    });
    return meldung;
}
/** Test helper. */
export function resetRueckfallMeldung() {
    meldung = null;
}
/** Shown once after the app went back by itself because a new version did not start (#1316). */
export default function RueckfallHinweis() {
    const [m, setM] = useState(null);
    const [zu, setZu] = useState(false);
    useEffect(() => {
        let lebt = true;
        void rueckfallMelden().then((x) => {
            if (lebt)
                setM(x);
        });
        return () => {
            lebt = false;
        };
    }, []);
    if (!m || zu)
        return null;
    const { von, nach } = m.rueckfall;
    return (_jsxs("section", { className: "start-hinweis", role: "alert", "aria-labelledby": "rueckfall-titel", "data-testid": "rueckfall-hinweis", children: [_jsxs("h2", { id: "rueckfall-titel", children: ["v", von, " startete nicht, zur\u00FCck auf v", nach] }), _jsxs("p", { children: ["Die App kam zweimal nicht bis zu diesem Fenster. Darum hat sie selbst ", _jsxs("span", { className: "mono", children: ["v", nach] }), " ", "wieder installiert. Vorher hat sie deinen Vault gesichert, soweit das ging (Stand \u201Evor Update\u201C unter Daten)."] }), _jsx("p", { className: "ub-leise", children: m.gemeldet ? "Ins Feedback eingetragen." : "Ins Feedback kommt es, sobald ein Vault offen ist." }), _jsx("div", { className: "ub-knoepfe", children: _jsx("button", { type: "button", onClick: () => setZu(true), children: "Ok" }) })] }));
}
