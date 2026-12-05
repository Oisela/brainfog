import { jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { lernzeitHeute } from "../api";
import { useVault } from "../vault";
import { lernzeitText } from "./lernzeit-text";
/** Under the main block of "Heute": in the evening what the day brought, at the limit a hint. */
export function LernzeitHinweis() {
    const { vault } = useVault();
    const [lernzeit, setLernzeit] = useState(null);
    useEffect(() => {
        let aktuell = true;
        // Only a hint: if it cannot be read, "Heute" simply shows nothing here.
        lernzeitHeute().then((l) => aktuell && setLernzeit(l), () => aktuell && setLernzeit(null));
        return () => {
            aktuell = false;
        };
    }, [vault.root]);
    const text = lernzeitText(lernzeit, new Date());
    if (!text)
        return null;
    return (_jsx("p", { className: "klein gedaempft lernzeit-hinweis", "data-testid": "lernzeit-hinweis", children: text }));
}
