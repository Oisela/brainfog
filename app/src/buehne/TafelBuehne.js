import { jsx as _jsx } from "react/jsx-runtime";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { AppletRahmen } from "../applet/AppletRahmen";
import { useFarbschema } from "../lernen/farbschema";
export const tauriTafelApi = {
    tafel: (id) => invoke("tafel_quelle", { id }),
    codeUrl: (pfad) => convertFileSrc(pfad),
};
/** The applet frame wants metadata; a tafel has no parameters, presets or measurements. */
export function tafelQuelle(d, api) {
    return {
        meta: { key: d.tafel.id, titel: d.tafel.titel, version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
        codeUrl: d.skript ? api.codeUrl(d.skript) : "",
        html: d.html,
        daten: d.daten,
    };
}
/**
 * A tafel the tutor wrote (BUEHNE-6) in the tutor window, in the sandboxed frame of the applets:
 * no network, no access to the app or the vault (docs/format/tafeln.md). The window gives the
 * header and closing.
 */
export function TafelFlaeche({ id, api = tauriTafelApi }) {
    const farbschema = useFarbschema();
    const [quelle, setQuelle] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aktuell = true;
        api.tafel(id).then((d) => aktuell && setQuelle(tafelQuelle(d, api)), (e) => aktuell && setFehler(String(e)));
        return () => {
            aktuell = false;
        };
    }, [api, id]);
    return quelle ? (_jsx(AppletRahmen, { applet: quelle, farbschema: farbschema })) : fehler ? (_jsx("p", { className: "fehler", children: fehler })) : (_jsx("p", { className: "gedaempft", children: "Tafel l\u00E4dt \u2026" }));
}
