import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
/**
 * The preview of a `.whiteboard` file (EX2): the small file in `Whiteboards/` only points at its
 * board, so the title and Cortex come from the overview. A button (and a double click on the tree
 * row) opens the board on the page Tutor.
 */
export function WhiteboardDatei({ api, vault, kennung, onOeffne, }) {
    const [brett, setBrett] = useState(undefined);
    useEffect(() => {
        let weg = false;
        setBrett(undefined);
        (async () => {
            const id = brettId(await api.textLesen(vault, kennung));
            const liste = id ? await api.whiteboards() : [];
            if (!weg)
                setBrett(liste.find((w) => w.id === id) ?? null);
        })().catch(() => !weg && setBrett(null));
        return () => {
            weg = true;
        };
    }, [api, vault, kennung]);
    if (brett === undefined)
        return _jsx("p", { className: "gedaempft explorer-leer", children: "Wird gelesen \u2026" });
    if (!brett)
        return _jsx("p", { className: "gedaempft explorer-leer", children: "Zu dieser Datei gibt es auf diesem Ger\u00E4t kein Whiteboard." });
    return (_jsxs("div", { className: "explorer-whiteboard", "aria-label": "Vorschau Whiteboard", children: [_jsx("h2", { children: brett.titel }), _jsxs("p", { className: "gedaempft", children: [brett.cortex ? `Cortex ${brett.cortex}` : "Ohne Cortex", brett.zuletzt && ` · zuletzt ${brett.zuletzt.slice(0, 10)}`] }), _jsx("button", { type: "button", onClick: () => onOeffne(brett.id), children: "Im Brett \u00F6ffnen" })] }));
}
/** The board a `.whiteboard` file points at (`{"brett": "<ID>"}`), or `null`. */
export function brettId(text) {
    try {
        const v = JSON.parse(text);
        return typeof v.brett === "string" ? v.brett : null;
    }
    catch {
        return null;
    }
}
