import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { whiteboardsListe } from "../brett/api";
import { explorerApi } from "../explorer/api";
import { Markdown } from "../markdown/Markdown";
import "./pdf-suche.css";
const MAX_TREFFER = 20;
/**
 * Selects files for the sidebar: without search text, only present PDFs of the board's cortex (or
 * all PDFs if none match); with search text, present `.pdf` and `.md` files whose path contains
 * every typed word, own cortex first, capped at 20.
 */
export function waehleDateien(eintraege, suche, cortex) {
    const trim = suche.trim();
    if (!trim) {
        const pdfs = eintraege.filter((e) => e.datei.da && /\.pdf$/i.test(e.datei.pfad));
        if (!cortex)
            return pdfs;
        const eigene = pdfs.filter((e) => e.datei.cortex === cortex);
        return eigene.length ? eigene : pdfs;
    }
    const woerter = trim.toLocaleLowerCase("de").split(/\s+/);
    const treffer = eintraege.filter((e) => {
        if (!e.datei.da || !/\.(pdf|md)$/i.test(e.datei.pfad))
            return false;
        const pfad = e.datei.pfad.toLocaleLowerCase("de");
        return woerter.every((w) => pfad.includes(w));
    });
    if (!cortex)
        return treffer.slice(0, MAX_TREFFER);
    const eigene = treffer.filter((e) => e.datei.cortex === cortex);
    const andere = treffer.filter((e) => e.datei.cortex !== cortex);
    return [...eigene, ...andere].slice(0, MAX_TREFFER);
}
/**
 * Searchable picker for PDFs and Markdown notes across all local Datei-Vaults. Reads the file
 * lists once per open; without search text keeps the previous behavior (single cortex PDF opens at
 * once from the tab).
 */
export function PdfSuche({ brett, gleich, onWaehle, vaults = explorerApi.vaults, baum = explorerApi.baum, whiteboards = whiteboardsListe, }) {
    const [alle, setAlle] = useState(null);
    const [cortex, setCortex] = useState();
    const [fehler, setFehler] = useState(null);
    const [suche, setSuche] = useState("");
    const feld = useRef(null);
    const sucheRef = useRef("");
    sucheRef.current = suche;
    const apiRef = useRef({ vaults, baum, whiteboards, onWaehle });
    apiRef.current = { vaults, baum, whiteboards, onWaehle };
    useEffect(() => {
        feld.current?.focus();
    }, []);
    useEffect(() => {
        let aus = false;
        (async () => {
            const c = brett ? (await apiRef.current.whiteboards()).find((w) => w.id === brett)?.cortex || undefined : undefined;
            const vs = (await apiRef.current.vaults()).filter((v) => v.pfad);
            const baume = await Promise.all(vs.map(async (v) => ({ vault: v.id, dateien: (await apiRef.current.baum(v.id)).dateien })));
            const geladen = baume.flatMap((b) => b.dateien.map((datei) => ({ vault: b.vault, datei })));
            if (aus)
                return;
            const ohneSuche = waehleDateien(geladen, "", c);
            // Point 10: from the tab with a single PDF there is nothing to choose, it opens at once.
            if (gleich && !sucheRef.current.trim() && ohneSuche.length === 1) {
                apiRef.current.onWaehle(ohneSuche[0]);
                return;
            }
            setCortex(c);
            setAlle(geladen);
        })().catch((e) => aus || setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, [brett]);
    const treffer = useMemo(() => (alle ? waehleDateien(alle, suche, cortex) : null), [alle, suche, cortex]);
    return (_jsxs(_Fragment, { children: [_jsx("input", { ref: feld, type: "search", className: "wb-pdf-suche", "aria-label": "PDF oder Notiz suchen", placeholder: "Name eines PDFs oder einer Notiz", value: suche, onChange: (e) => setSuche(e.target.value), onKeyDown: (e) => {
                    if (e.key === "Enter" && treffer?.length) {
                        e.preventDefault();
                        onWaehle(treffer[0]);
                    }
                } }), fehler ? (_jsx("p", { className: "fehler", children: fehler })) : !treffer ? (_jsx("p", { className: "gedaempft", children: "PDFs werden gesucht \u2026" })) : !treffer.length ? (_jsx("p", { className: "gedaempft", children: suche.trim()
                    ? "Nichts gefunden."
                    : "Kein PDF in deinen Dateien. Der Tutor kann dir eines zeigen: „zeig mir Seite 42 im Skriptum“." })) : (_jsx("ul", { className: "wb-pdf-wahl", "aria-label": "PDF oder Notiz w\u00E4hlen", children: treffer.map((e) => (_jsx("li", { children: _jsx("button", { type: "button", className: "verweis", onClick: () => onWaehle(e), children: e.datei.pfad }) }, `${e.vault}:${e.datei.kennung}`))) }))] }));
}
/** Strips a leading YAML frontmatter block (`--- ... ---`) so notes in the sidebar show only their content (0.7, Z4-A). */
export function ohneFrontmatter(text) {
    return text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "").trimStart();
}
/** Read-only Markdown note shown in the Tutor sidebar instead of the PDF, framing `abschnitt` if given. */
export function PdfNotiz({ vault, datei, abschnitt, textLesen = explorerApi.textLesen, }) {
    const [text, setText] = useState(null);
    const [fehler, setFehler] = useState(null);
    const kasten = useRef(null);
    const lesenRef = useRef(textLesen);
    lesenRef.current = textLesen;
    useEffect(() => {
        let lebt = true;
        setText(null);
        setFehler(null);
        lesenRef.current(vault, datei.kennung).then((t) => lebt && setText(t), () => lebt && setFehler("Die Notiz konnte nicht gelesen werden."));
        return () => {
            lebt = false;
        };
    }, [vault, datei.kennung]);
    useEffect(() => {
        const el = kasten.current;
        if (!el || text === null)
            return;
        el.querySelectorAll(".wb-notiz-marke").forEach((n) => n.classList.remove("wb-notiz-marke"));
        const ziel = abschnitt?.trim();
        if (!ziel)
            return;
        const woerter = ziel.toLocaleLowerCase("de").split(/\W+/).filter((w) => w.length >= 3);
        if (!woerter.length)
            return;
        let beste = null;
        let punkte = 0;
        for (const n of el.querySelectorAll("h1, h2, h3, h4, h5, h6, p, li")) {
            const t = (n.textContent ?? "").toLocaleLowerCase("de");
            const treffer = woerter.filter((w) => t.includes(w)).length;
            if (treffer > punkte) {
                punkte = treffer;
                beste = n;
            }
        }
        if (beste) {
            beste.classList.add("wb-notiz-marke");
            beste.scrollIntoView?.({ block: "center" });
        }
    }, [text, abschnitt]);
    if (fehler) {
        return (_jsx("p", { className: "fehler", role: "alert", children: fehler }));
    }
    if (text === null)
        return _jsx("p", { className: "gedaempft", children: "Notiz wird geladen \u2026" });
    return (_jsx("div", { ref: kasten, className: "wb-pdf-notiz", children: _jsx(Markdown, { text: ohneFrontmatter(text) }) }));
}
