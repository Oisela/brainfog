import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { kiProbeErzeugen, kiProbeStand } from "../api";
import { kostenText, parseLimit, punkteText } from "./pruefungen-darstellung";
/**
 * The button that spends money, so it asks first: the mix and the cost are on the table before
 * anything goes out. Without a key the button is not there at all; the shell never hands the key
 * to this view, it only answers whether the call can happen.
 */
export function KiProbeErzeugen({ fachId, version, onFertig, }) {
    const [stand, setStand] = useState(null);
    const [offen, setOffen] = useState(false);
    const [dauer, setDauer] = useState("");
    const [laeuft, setLaeuft] = useState(false);
    const [meldung, setMeldung] = useState(null);
    const [fertig, setFertig] = useState(null);
    useEffect(() => {
        let lebt = true;
        kiProbeStand(fachId, parseLimit(dauer) ?? undefined).then((s) => lebt && setStand(s), () => lebt && setStand(null));
        return () => {
            lebt = false;
        };
    }, [fachId, version, dauer, fertig]);
    if (!stand?.key_da || !stand.plan)
        return null;
    async function erzeugen() {
        setLaeuft(true);
        setMeldung(null);
        setFertig(null);
        try {
            const e = await kiProbeErzeugen(fachId, parseLimit(dauer) ?? undefined);
            setOffen(false);
            setFertig(`${e.titel} ist da. Sie bleibt ungeprüft, bis du sie bestätigst.`);
            onFertig();
        }
        catch (e) {
            setMeldung(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    if (!stand.bereit)
        return _jsx("p", { className: "gedaempft klein", children: stand.grund });
    return (_jsxs("div", { className: "stapel", children: [fertig && _jsx("p", { className: "gedaempft klein", children: fertig }), !offen ? (_jsx("button", { className: "mit-symbol", onClick: () => setOffen(true), children: "Probepr\u00FCfung erzeugen" })) : (_jsxs("div", { className: "ki-kasten stapel", children: [_jsxs("p", { className: "klein", children: [stand.plan.dauer_min, " Minuten, ", punkteText(stand.plan.max), ", gemischt aus deinen Altpr\u00FCfungen und \u00DCbungen:"] }), _jsx("ul", { className: "ki-plan", children: stand.plan.themen.map((t) => (_jsxs("li", { children: [_jsx("span", { children: t.titel }), _jsxs("span", { className: "gedaempft klein", children: [punkteText(t.punkte), " \u00B7 ", t.grund] })] }, t.thema))) }), _jsxs("label", { className: "limit", children: [_jsx("span", { children: "Dauer in Minuten" }), _jsx("input", { inputMode: "numeric", size: 5, value: dauer, placeholder: String(stand.plan.dauer_min), onChange: (e) => setDauer(e.target.value) })] }), _jsxs("p", { className: "klein", children: ["Kostet ", stand.kosten_usd !== null && kostenText(stand.kosten_usd), " von deinem KI-Budget."] }), _jsxs("div", { className: "ki-aktionen", children: [_jsx("button", { className: "primaer", disabled: laeuft, onClick: () => void erzeugen(), children: laeuft ? "Wird geschrieben, das dauert ein bis zwei Minuten" : "Jetzt erzeugen" }), _jsx("button", { disabled: laeuft, onClick: () => setOffen(false), children: "Abbrechen" })] })] })), meldung && _jsx("p", { className: "fehler", children: meldung })] }));
}
