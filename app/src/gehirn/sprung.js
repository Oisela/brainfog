import { useState } from "react";
import { gehirnQuelleOeffnen, gehirnSchrittOeffnen } from "../api";
import { useNavigation } from "../layout/navigation";
/** Follows a place of a node: a step, a lesson or a page of a source. */
export function useSprung() {
    const { lernpfad, geheZu } = useNavigation();
    const [fehler, setFehler] = useState(null);
    async function springe(v) {
        setFehler(null);
        try {
            if (v.art === "schritt") {
                // While a lesson runs nothing starts: "Lernen" shows it, or asks before ending it.
                if (await gehirnSchrittOeffnen(v.lektion, v.schritt, performance.now())) {
                    geheZu("lernen");
                    return;
                }
            }
            if (v.art === "schritt" || v.art === "lektion") {
                lernpfad({ thema: v.thema ?? "", titel: v.lektion_titel, lektion: v.lektion });
            }
            else if (v.art === "seite") {
                await gehirnQuelleOeffnen(v.quelle);
            }
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return { springe, fehler, setFehler };
}
