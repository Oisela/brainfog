import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { useVault } from "../vault";
import { steuerungLage } from "./api";
import { Formeltext } from "../markdown/Formeltext";
import { useZielOeffnen, zielName } from "./ziel";
import "./steuerung.css";
/** The one thing a result moved up, as a calm line on "Heute". Nothing without a result. */
export function UebenZeile() {
    const { vault } = useVault();
    const { oeffne } = useZielOeffnen();
    const [erste, setErste] = useState(null);
    useEffect(() => {
        let aktuell = true;
        // A convenience: if it cannot be read, "Heute" still works.
        steuerungLage(null).then((l) => aktuell && setErste(l.naechstes[0] ?? null), () => { });
        return () => {
            aktuell = false;
        };
    }, [vault.root]);
    const name = erste && zielName(erste.ziel);
    if (!erste || !name)
        return null;
    return (_jsxs("p", { className: "ueben-zeile klein", "data-testid": "ueben-zeile", children: [_jsxs("button", { className: "verweis", onClick: () => void oeffne(erste.ziel), children: ["\u00DCben \u00B7 ", _jsx(Formeltext, { text: name })] }), erste.warum && _jsxs("span", { className: "gedaempft", children: [" ", erste.warum] })] }));
}
