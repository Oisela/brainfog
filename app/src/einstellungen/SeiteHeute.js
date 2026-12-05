import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { aussenEinstellung, kalenderSetzen, wetterOrtSetzen } from "./befehle";
import { fehlerText } from "./meldungen";
/** Weather on "Heute": off until a place is set. The place is looked up once, on saving. */
export function WetterEinstellung() {
    const [ort, setOrt] = useState(undefined);
    const [eingabe, setEingabe] = useState("");
    const [meldung, setMeldung] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    useEffect(() => {
        let aktiv = true;
        aussenEinstellung().then((e) => {
            if (!aktiv)
                return;
            setOrt(e.wetter_ort);
            setEingabe(e.wetter_ort ?? "");
        }, () => aktiv && setOrt(null));
        return () => {
            aktiv = false;
        };
    }, []);
    const geaendert = ort !== undefined && eingabe.trim() !== (ort ?? "");
    async function speichere(e) {
        e.preventDefault();
        if (!geaendert)
            return;
        setLaeuft(true);
        setMeldung(null);
        try {
            const neu = await wetterOrtSetzen(eingabe.trim());
            setOrt(neu.wetter_ort);
            setEingabe(neu.wetter_ort ?? "");
            setMeldung(neu.wetter_ort ? "Gespeichert." : "Wetter ist aus.");
        }
        catch (err) {
            // No alarm: without a connection the setting just waits for the next try.
            setMeldung(fehlerText(err));
        }
        finally {
            setLaeuft(false);
        }
    }
    return (_jsxs(_Fragment, { children: [_jsxs("form", { className: "einstellung", onSubmit: (e) => void speichere(e), "data-testid": "wetter", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Wetter", text: "Dein Ort, zum Beispiel eine Stadt. Leer lassen f\u00FCr kein Wetter. Die Daten kommen von Open-Meteo, ohne Konto.", children: _jsx("label", { className: "einstellung-name", htmlFor: "wetter-ort", children: "Wetter" }) }) }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx("input", { id: "wetter-ort", autoComplete: "off", placeholder: "aus", value: eingabe, disabled: ort === undefined, "aria-describedby": "wetter-meldung", onChange: (e) => {
                                    setEingabe(e.target.value);
                                    setMeldung(null);
                                } }), _jsx("button", { type: "submit", disabled: !geaendert || laeuft, children: "Speichern" })] })] }), _jsx("p", { id: "wetter-meldung", className: "klein gedaempft", "aria-live": "polite", children: meldung ?? "" })] }));
}
function kalenderSatz(e) {
    return e.kalender === "datei" ? "Aus einer Datei auf diesem Gerät." : "Aus einer Adresse, die nur dieses Gerät kennt.";
}
/**
 * Calendar on "Heute": off until a source is set. The address is a secret: the field shows it as
 * dots, it is emptied right after saving, and the shell never hands it back.
 */
export function KalenderEinstellung() {
    const [stand, setStand] = useState(null);
    const [eingabe, setEingabe] = useState("");
    const [meldung, setMeldung] = useState(null);
    useEffect(() => {
        let aktiv = true;
        aussenEinstellung().then((e) => aktiv && setStand(e), () => { });
        return () => {
            aktiv = false;
        };
    }, []);
    async function speichere(e) {
        e.preventDefault();
        const quelle = eingabe;
        if (!quelle.trim())
            return;
        try {
            setStand(await kalenderSetzen(quelle));
            setEingabe("");
            setMeldung("Gespeichert. „Heute“ zeigt die Termine, sobald der Kalender geladen ist.");
        }
        catch (err) {
            setMeldung(fehlerText(err));
        }
    }
    async function entferne() {
        try {
            setStand(await kalenderSetzen(""));
            setMeldung("Kalender ist aus.");
        }
        catch (err) {
            setMeldung(fehlerText(err));
        }
    }
    return (_jsxs(_Fragment, { children: [stand?.kalender ? (_jsxs("div", { className: "einstellung", "data-testid": "kalender", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Kalender" }), _jsx("span", { className: "klein gedaempft", children: kalenderSatz(stand) })] }), _jsx("div", { className: "einstellung-wert", children: _jsx("button", { onClick: () => void entferne(), children: "Entfernen" }) })] })) : (_jsxs("form", { className: "einstellung", onSubmit: (e) => void speichere(e), "data-testid": "kalender", children: [_jsx("div", { className: "einstellung-text", children: _jsx(Hilfe, { name: "Kalender", text: "Die ICS-Adresse deines Kalenders (https oder webcal) oder der Pfad einer ICS-Datei. Sie bleibt auf diesem Ger\u00E4t und kommt nie in Git.", children: _jsx("label", { className: "einstellung-name", htmlFor: "kalender-quelle", children: "Kalender" }) }) }), _jsxs("div", { className: "einstellung-wert zeile-knoepfe", children: [_jsx("input", { id: "kalender-quelle", type: "password", autoComplete: "off", spellCheck: false, placeholder: "aus", value: eingabe, disabled: !stand, "aria-describedby": "kalender-meldung", onChange: (e) => {
                                    setEingabe(e.target.value);
                                    setMeldung(null);
                                } }), _jsx("button", { type: "submit", disabled: !eingabe.trim(), children: "Speichern" })] })] })), _jsx("p", { id: "kalender-meldung", className: "klein gedaempft", "aria-live": "polite", children: meldung ?? "" })] }));
}
