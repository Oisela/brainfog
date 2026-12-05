import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { anschauenZeigen } from "../api";
import { datumText } from "./faecher-darstellung";
/** The tafeln and applets of one topic (ANSCHAUEN-LISTE); a click opens one in the tutor window. */
export function AnschauenListe({ eintraege }) {
    const [fehler, setFehler] = useState(null);
    return (_jsxs("ul", { className: "thema-aufgaben anschauen-liste", children: [eintraege.map((e) => (_jsxs("li", { "data-anschauen": e.ziel, children: [_jsx("span", { className: "anschauen-art", children: e.art === "tafel" ? "Tafel" : "Applet" }), e.kaputt ? (_jsx("span", { children: e.titel })) : (_jsx("button", { className: "verweis", title: "Im Tutor-Fenster zeigen", onClick: () => {
                            setFehler(null);
                            anschauenZeigen(e.art, e.ziel).catch((f) => setFehler(String(f)));
                        }, children: e.titel })), e.datum && _jsx("span", { className: "klein gedaempft", children: datumText(e.datum) }), e.kaputt && _jsxs("span", { className: "klein gedaempft", children: ["L\u00E4sst sich nicht \u00F6ffnen: ", e.kaputt] })] }, `${e.art}:${e.ziel}`))), fehler && (_jsx("li", { className: "klein fehler", role: "alert", children: fehler }))] }));
}
