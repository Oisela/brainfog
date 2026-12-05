import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { AppletRahmen } from "../applet/AppletRahmen";
import { Dialog } from "../design/Dialog";
import { tauriLernApi } from "./api";
import { useFarbschema } from "./farbschema";
import { ladeApplet } from "./Lernen";
import "./lernen.css";
/**
 * An applet on its own, without a lesson: to play with the model before or after the
 * learning path. It fills the main area; Esc or "Schließen" leads back.
 */
export function AppletBuehne({ appletKey, titel, onSchliessen, api = tauriLernApi }) {
    const titelId = useId();
    const schliessenRef = useRef(null);
    return (_jsxs(Dialog, { schleier: false, className: "applet-buehne", "aria-labelledby": titelId, onSchliessen: onSchliessen, schliessenBeiEsc: () => !document.fullscreenElement, fokusAuf: schliessenRef, children: [_jsxs("header", { className: "applet-buehne-kopf", children: [_jsxs("div", { children: [_jsx("span", { className: "etikett", children: "Applet ohne Lektion" }), _jsx("h2", { id: titelId, children: titel })] }), _jsx("div", { className: "applet-buehne-knoepfe", children: _jsxs("button", { ref: schliessenRef, onClick: onSchliessen, children: ["Schlie\u00DFen ", _jsx("kbd", { children: "Esc" })] }) })] }), _jsx("div", { className: "applet-buehne-flaeche", children: _jsx(AppletFlaeche, { appletKey: appletKey, api: api }) })] }));
}
/** The applet itself, without a frame around it; the tutor window shows it too. */
export function AppletFlaeche({ appletKey, api = tauriLernApi }) {
    const farbschema = useFarbschema();
    const [lage, setLage] = useState({ art: "laedt" });
    useEffect(() => {
        let aktuell = true;
        void ladeApplet(api, appletKey).then((l) => aktuell && setLage(l));
        return () => {
            aktuell = false;
        };
    }, [api, appletKey]);
    return lage.art === "da" ? (_jsx(AppletRahmen, { applet: lage.quelle, stufe: "C", farbschema: farbschema })) : lage.art === "laedt" ? (_jsx("p", { className: "gedaempft", children: "Applet l\u00E4dt \u2026" })) : (_jsxs("p", { className: "gedaempft", children: ["Zu diesem Schl\u00FCssel gibt es im Vault kein Applet (", appletKey, ")."] }));
}
