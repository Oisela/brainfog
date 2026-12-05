import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { whiteboardEinsortieren } from "./api";
import "./einsortieren.css";
/** Lets the learner file a whiteboard without a Cortex into one of this device's Cortices (0.7, I6). */
export function Einsortieren({ id, titel, cortexe, disabled, onEinsortiert, }) {
    const [wartet, setWartet] = useState(false);
    const [fehler, setFehler] = useState(null);
    if (cortexe.length === 0)
        return null;
    async function waehle(cortex) {
        if (!cortex || wartet)
            return;
        setWartet(true);
        setFehler(null);
        try {
            const kopf = await whiteboardEinsortieren(id, cortex);
            onEinsortiert(kopf);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setWartet(false);
        }
    }
    return (_jsxs("div", { className: "wb-einsortieren", children: [_jsxs("select", { className: "wb-einsortieren-wahl", "aria-label": `${titel} einsortieren`, value: "", disabled: disabled || wartet, onChange: (e) => void waehle(e.target.value), children: [_jsx("option", { value: "", children: "Einsortieren \u2026" }), cortexe.map((c) => (_jsx("option", { value: c, children: c }, c)))] }), fehler && (_jsx("p", { className: "wb-einsortieren-fehler", role: "alert", children: fehler }))] }));
}
