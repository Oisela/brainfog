import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { aussenEinstellung, wetterOrtSetzen } from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import { lies, schreib } from "../einstellungen/speicher";
import { useVault } from "../vault";
/** Set once a place was seen or the question answered: it is asked one time on this device. */
export const ORT_FRAGE_KEY = "lern.ortFrage";
/**
 * Without a place there is no weather. This asks once for a place the person types: the code knows
 * no default place, so nothing goes out until they save one. "Nicht jetzt" stays on this device.
 * Changing the place later goes through the field in the settings.
 */
export function OrtFrage({ onOrt }) {
    const { vault } = useVault();
    const [offen, setOffen] = useState(false);
    const [laeuft, setLaeuft] = useState(false);
    const [meldung, setMeldung] = useState(null);
    const [eingabe, setEingabe] = useState("");
    useEffect(() => {
        if (lies(ORT_FRAGE_KEY))
            return;
        let aktuell = true;
        aussenEinstellung().then((e) => {
            if (!aktuell)
                return;
            if (e.wetter_ort)
                schreib(ORT_FRAGE_KEY, "erledigt");
            else
                setOffen(true);
        }, () => { });
        return () => {
            aktuell = false;
        };
    }, [vault.root]);
    async function annehmen(e) {
        e.preventDefault();
        const ort = eingabe.trim();
        if (!ort)
            return;
        setLaeuft(true);
        setMeldung(null);
        try {
            await wetterOrtSetzen(ort);
            schreib(ORT_FRAGE_KEY, "erledigt");
            setOffen(false);
            onOrt();
        }
        catch (e) {
            // No alarm: the question simply stays until there is a connection.
            setMeldung(fehlerText(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    function ablehnen() {
        schreib(ORT_FRAGE_KEY, "nein");
        setOffen(false);
    }
    if (!offen)
        return null;
    return (_jsxs("form", { className: "karte ort-frage", "aria-label": "Ort f\u00FCr das Wetter", "data-testid": "ort-frage", onSubmit: (e) => void annehmen(e), children: [_jsxs("p", { children: [_jsx("label", { htmlFor: "ort-frage-eingabe", children: "F\u00FCr welchen Ort soll Heute das Wetter zeigen?" }), " Die Daten kommen von Open-Meteo."] }), _jsxs("div", { className: "heute-knoepfe", children: [_jsx("input", { id: "ort-frage-eingabe", autoComplete: "off", placeholder: "Ort", value: eingabe, onChange: (e) => {
                            setEingabe(e.target.value);
                            setMeldung(null);
                        } }), _jsx("button", { type: "submit", className: "primaer", disabled: laeuft || !eingabe.trim(), children: "Speichern" }), _jsx("button", { type: "button", className: "verweis", onClick: ablehnen, children: "Nicht jetzt" })] }), meldung && _jsx("p", { className: "klein gedaempft", children: meldung })] }));
}
