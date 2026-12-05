import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { notizRueckverweise } from "../api";
import { erstelleMarked } from "../markdown/render";
import { useNotizBestand } from "./bestand";
import { Zeichen } from "./Zeichen";
const mdGliederung = erstelleMarked();
/** Parses markdown headings into outline entries with anchors and line numbers using marked's lexer. */
export function parseGliederung(text) {
    const ergebnis = [];
    function walk(tokens, startLine) {
        let curLine = startLine;
        for (const token of tokens) {
            if (token.type === "heading") {
                const ebene = token.depth;
                const titel = token.text.trim().replace(/[*_`]/g, "");
                const anker = titel.toLowerCase().replace(/[^a-z0-9äöüß]+/gi, "-").replace(/^-|-$/g, "");
                ergebnis.push({ ebene, titel, anker, zeile: curLine });
            }
            else if (token.type === "list" && "items" in token && Array.isArray(token.items)) {
                let itemLine = curLine;
                for (const item of token.items) {
                    if ("tokens" in item && Array.isArray(item.tokens)) {
                        walk(item.tokens, itemLine);
                    }
                    itemLine += (item.raw.match(/\n/g) || []).length;
                }
            }
            else if ("tokens" in token && Array.isArray(token.tokens)) {
                walk(token.tokens, curLine);
            }
            const newlines = (token.raw.match(/\n/g) || []).length;
            curLine += newlines;
        }
    }
    walk(mdGliederung.lexer(text), 1);
    return ergebnis;
}
/**
 * Beside an open note, on request (L): outline (Gliederung) and incoming links (Verlinkt von),
 * as in entwuerfe/gesamt.
 */
export function NotizInfo({ text, notizId, onOeffne, onSpringeZu, children, onSchliessen }) {
    const gliederung = useMemo(() => parseGliederung(text), [text]);
    const [links, setLinks] = useState([]);
    const { liste } = useNotizBestand();
    useEffect(() => {
        let abgebrochen = false;
        notizRueckverweise(notizId)
            .then((res) => {
            if (!abgebrochen)
                setLinks(res);
        })
            .catch(() => {
            if (!abgebrochen)
                setLinks([]);
        });
        return () => {
            abgebrochen = true;
        };
    }, [notizId, liste]);
    function springe(zeile, titel, index) {
        if (onSpringeZu) {
            onSpringeZu(zeile, titel, index);
        }
    }
    return (_jsxs("aside", { className: "notiz-info", "aria-label": "Zu dieser Notiz", "data-testid": "notiz-info", children: [onSchliessen && (_jsxs("button", { type: "button", className: "notizen-zu klein", onClick: onSchliessen, children: ["Zur\u00FCck zur Seite ", _jsx("kbd", { children: "L" })] })), _jsxs("div", { className: "notiz-info-abschnitt", children: [_jsx("h2", { children: "Gliederung" }), gliederung.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Keine \u00DCberschriften" })) : (_jsx("nav", { "aria-label": "Gliederung", className: "notiz-gliederung", children: gliederung.map((g, i) => (_jsx("a", { href: `#${g.anker}`, className: "notiz-info-link", "data-ebene": g.ebene, onClick: (e) => {
                                e.preventDefault();
                                springe(g.zeile, g.titel, i);
                            }, children: g.titel }, `${g.anker}-${i}`))) }))] }), _jsxs("div", { className: "notiz-info-abschnitt", children: [_jsx("h2", { children: "Verlinkt von" }), links.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Keine R\u00FCckverweise" })) : (_jsx("ul", { className: "notiz-info-links", children: links.map((l) => (_jsx("li", { children: _jsxs("button", { type: "button", className: "notiz-info-link-knopf", "data-testid": "notiz-rueckverweis", onClick: () => onOeffne(l.id), children: [_jsx(Zeichen, { name: "notiz", groesse: 18 }), _jsx("span", { children: l.titel || "Ohne Titel" })] }) }, l.id))) }))] }), children && _jsx("div", { className: "notiz-info-abschnitt", children: children })] }));
}
