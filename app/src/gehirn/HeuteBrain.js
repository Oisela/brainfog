import { jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { gehirnAnsicht } from "../api";
import { useNavigation } from "../layout/navigation";
import { useVault } from "../vault";
import { Sternbild } from "./Sternbild";
/**
 * The constellation for the sky of "Heute": it loads its data itself and fits any container with
 * a size, whose height is its own business. `rand` keeps the picture clear of what lies on top.
 */
export function HeuteBrain({ rand }) {
    const { vault } = useVault();
    const { oeffneKnoten } = useNavigation();
    const [daten, setDaten] = useState(null);
    const [fehler, setFehler] = useState(false);
    const [auswahl, setAuswahl] = useState(null);
    useEffect(() => {
        let aktuell = true;
        setDaten(null);
        setFehler(false);
        setAuswahl(null);
        gehirnAnsicht().then((a) => aktuell && setDaten(a), () => aktuell && setFehler(true));
        return () => {
            aktuell = false;
        };
    }, [vault.id]);
    const aussagen = useMemo(() => daten?.knoten.filter((k) => k.wissen) ?? [], [daten]);
    if (fehler) {
        return (_jsx("div", { className: "sternbild sternbild-leer", "data-testid": "sternbild-fehler", children: _jsx("p", { children: "Das Brain l\u00E4sst sich gerade nicht laden." }) }));
    }
    if (!daten)
        return _jsx("div", { className: "sternbild", "aria-busy": "true" });
    return (_jsx(Sternbild, { daten: daten, knoten: aussagen, auswahl: auswahl, onWaehle: setAuswahl, rand: rand, mehr: { text: "Im Gehirn öffnen", onKlick: oeffneKnoten }, schlank: true }));
}
