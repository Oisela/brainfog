import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Markdown } from "../markdown/Markdown";
import "./tutor.css";
// The subscription path writes each tool call as its own paragraph (`abo_motor.rs`); the API path writes none.
const AUFRUF = /^\*Werkzeug( schreibt)?: `([A-Za-z0-9_]*)`\*$/;
/** Splits the tool-call lines off an answer, so they can stand as one small line. */
export function trenneWerkzeuge(text) {
    const werkzeuge = [];
    const rest = text.split("\n").filter((zeile) => {
        const m = AUFRUF.exec(zeile.trim());
        if (m)
            werkzeuge.push(m[1] ? `${m[2]} (schreibt)` : m[2]);
        return !m;
    });
    return { text: rest.join("\n").replace(/\n{3,}/g, "\n\n").trim(), werkzeuge };
}
/** A tutor answer: the text, and the tools it used as one muted line that opens to their names. */
export function TutorAntwort({ text }) {
    const t = trenneWerkzeuge(text);
    return (_jsxs(_Fragment, { children: [t.werkzeuge.length > 0 && (_jsxs("details", { className: "tutor-werkzeuge klein gedaempft", children: [_jsx("summary", { children: t.werkzeuge.length === 1 ? "1 Werkzeug genutzt" : `${t.werkzeuge.length} Werkzeuge genutzt` }), _jsx("span", { className: "mono", children: t.werkzeuge.join(", ") })] })), t.text && _jsx(Markdown, { text: t.text, latexKlammern: true })] }));
}
