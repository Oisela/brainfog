import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { Markdown } from "../../markdown/Markdown";
import { brettLektion } from "../api";
import "../rahmenkarte.css";
/**
 * Tile `lektion` (0.6, I3): read-only view of a lesson (title above, scrollable Markdown body
 * below), without a sandboxed frame and without steps. Missing or kept-back lessons show a calm
 * placeholder with the reason, like `RahmenKarte`.
 */
export function LektionKachel({ el, style }) {
    const [lage, setLage] = useState({ art: "laedt" });
    useEffect(() => {
        let aktuell = true;
        setLage({ art: "laedt" });
        brettLektion(el.ziel).then((lektion) => aktuell && setLage({ art: "da", lektion }), (e) => {
            if (!aktuell)
                return;
            const grund = String(e);
            setLage({
                art: "fehlt",
                titel: grund.includes("zurückgehalten") ? "Lektion zurückgehalten" : "Lektion fehlt",
                grund: grund || el.ziel,
            });
        });
        return () => {
            aktuell = false;
        };
    }, [el.ziel]);
    if (lage.art !== "da") {
        return (_jsxs("div", { className: "brett-el brett-karte brett-platzhalter brett-kachel-lektion", "data-id": el.id, style: style, role: "group", "aria-label": `Lektion: ${lage.art === "fehlt" ? lage.titel : el.ziel}`, children: [_jsx("span", { className: "etikett", children: "Lektion" }), _jsx("span", { className: "brett-platzhalter-titel", children: lage.art === "fehlt" ? lage.titel : "Lektion" }), _jsx("span", { className: "mono gedaempft brett-karte-grund", children: lage.art === "fehlt" ? lage.grund : el.ziel })] }));
    }
    return (_jsxs("div", { className: "brett-el brett-karte brett-kachel-lektion", "data-id": el.id, style: {
            ...style,
            display: "flex",
            flexDirection: "column",
            border: "1px solid var(--rule)",
            background: "var(--sheet)",
            whiteSpace: "normal",
            fontSize: "var(--brett-schrift-klein)",
        }, role: "region", "aria-label": `Lektion: ${lage.lektion.titel}`, children: [_jsx("div", { className: "brett-lektion-kopf", style: {
                    padding: "var(--brett-luft) var(--brett-abstand)",
                    borderBottom: "1px solid var(--rule)",
                    fontWeight: 600,
                    flexShrink: 0,
                }, children: lage.lektion.titel }), _jsx("div", { className: "brett-lektion-text", style: {
                    flex: 1,
                    minHeight: 0,
                    overflowY: "auto",
                    padding: "var(--brett-abstand)",
                    userSelect: "text",
                    WebkitUserSelect: "text",
                }, onWheel: (e) => e.stopPropagation(), children: _jsx(Markdown, { text: lage.lektion.text }) })] }));
}
