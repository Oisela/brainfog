import { jsxs as _jsxs, jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { useNavigation } from "../layout/navigation";
import { useVault } from "../vault";
import { tauriWiederholenApi } from "./api";
import "./wiederholen.css";
/** A calm alternative on "Heute": the time it takes, never how much is overdue. */
export function WiederholenZeile({ api = tauriWiederholenApi }) {
    const { vault } = useVault();
    const { geheZu } = useNavigation();
    const [runde, setRunde] = useState(null);
    useEffect(() => {
        let aktuell = true;
        // A convenience: if the cards cannot be read, "Heute" still works.
        api
            .heute()
            .then((r) => aktuell && setRunde(r))
            .catch(() => { });
        return () => {
            aktuell = false;
        };
    }, [vault.root, api]);
    if (!runde || runde.karten.length === 0)
        return null;
    return (_jsxs("p", { className: "wiederholen-zeile klein", "data-testid": "wiederholen-zeile", children: [_jsxs("button", { className: "verweis", onClick: () => geheZu("wiederholen"), children: ["Wiederholen \u00B7 ca. ", runde.minuten, " Min."] }), runde.rueckstand && _jsx("span", { className: "gedaempft", children: " Der Rest verteilt sich auf die n\u00E4chsten Tage." })] }));
}
