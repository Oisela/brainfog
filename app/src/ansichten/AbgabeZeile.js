import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { abgabenNah } from "../api";
import { useNavigation } from "../layout/navigation";
import { Formeltext } from "../markdown/Formeltext";
import { useVault } from "../vault";
import { fristWort } from "./blatt-darstellung";
/** A deadline in the next three days, as a calm line on "Heute". Nothing without one. */
export function AbgabeZeile() {
    const { vault } = useVault();
    const { oeffneFach } = useNavigation();
    const [abgaben, setAbgaben] = useState([]);
    useEffect(() => {
        let aktuell = true;
        // A convenience: if it cannot be read, "Heute" still works.
        abgabenNah().then((a) => aktuell && setAbgaben(a), () => { });
        return () => {
            aktuell = false;
        };
    }, [vault.root]);
    return (_jsx(_Fragment, { children: abgaben.map((a) => (_jsxs("p", { className: "ueben-zeile klein", "data-testid": "abgabe-zeile", children: [_jsxs("button", { className: "verweis", onClick: () => oeffneFach({ fach: a.fach, reiter: "aufgaben", blatt: a.blatt }), children: ["Abgabe ", fristWort(a.frist.tage), " \u00B7 ", _jsx(Formeltext, { text: a.titel })] }), _jsxs("span", { className: "gedaempft", children: [" ", a.fach_titel, ", ", a.offen, " offen"] })] }, a.blatt))) }));
}
