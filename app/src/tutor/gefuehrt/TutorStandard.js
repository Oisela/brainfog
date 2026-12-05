import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { GespeichertMarke, useGespeichert } from "../../einstellungen/gespeichert";
import { Zeile } from "../../einstellungen/Zeile";
import { tauriGefuehrtApi } from "./api";
import { AUFWAND_TEXT } from "./aufwand";
import { gemerkteWahl, merkeWahl } from "./wahl";
/**
 * Default effort of guided sessions on this device; each session can still pick its own. The
 * model is not here: it is `normal` of the connection (Settings › Verbindungen).
 */
export function TutorStandard() {
    const [stand, setStand] = useState(null);
    const [aufwand, setAufwand] = useState(null);
    const { melde } = useGespeichert();
    useEffect(() => {
        let aktiv = true;
        tauriGefuehrtApi.stand().then((s) => {
            if (!aktiv)
                return;
            setStand(s);
            setAufwand(gemerkteWahl(s).aufwand);
        }, () => { });
        return () => {
            aktiv = false;
        };
    }, []);
    if (!stand || !aufwand)
        return null;
    return (_jsx(Zeile, { name: "Aufwand", hilfe: "Wie gr\u00FCndlich der Tutor nachdenkt, bevor er antwortet. Gilt f\u00FCr neue Sitzungen auf diesem Ger\u00E4t, beim Start kannst du es \u00E4ndern.", children: _jsxs("span", { className: "zeile-knoepfe", "data-testid": "tutor-standard", children: [_jsx(GespeichertMarke, { zeile: "aufwand" }), _jsx("select", { "aria-label": "Standard-Aufwand", value: aufwand, onChange: (e) => {
                        setAufwand(e.target.value);
                        merkeWahl({ aufwand: e.target.value });
                        melde("aufwand");
                    }, children: stand.aufwaende.map((a) => (_jsx("option", { value: a, children: AUFWAND_TEXT[a] ?? a }, a))) })] }) }));
}
