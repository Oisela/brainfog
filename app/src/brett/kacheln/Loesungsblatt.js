import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { Dialog } from "../../design/Dialog";
import { loesungsblattLesen, loesungsblattNotiz, loesungsblattNotizAendern, tauriBrettApi } from "../api";
import { gesetzt, innen } from "../formel/umformung";
import { Text } from "../karten";
import { pdfLeiste } from "../pdf-leiste";
import "./loesungsblatt.css";
const UEBERSCHRIFT = {
    de: { gegeben: "Gegeben", gesucht: "Gesucht", geaendert: "geändert", skript: "Stelle im Skriptum zeigen" },
    en: { gegeben: "Given", gesucht: "Wanted", geaendert: "changed", skript: "Show the place in the script" },
};
/** One formula `$…$` set by KaTeX with nothing trusted; one that does not set shows as a hint, never as source. */
function Formel({ quelle }) {
    const tex = innen(quelle.trim());
    const html = tex === null ? null : gesetzt("\\displaystyle " + tex, "keins");
    if (html === null)
        return _jsx("span", { className: "brett-formel-kaputt", children: "Diese Formel l\u00E4sst sich nicht setzen." });
    return _jsx("span", { className: "lb-tex", dangerouslySetInnerHTML: { __html: html } });
}
/** The text KaTeX shows for a symbol, to find it again in the set formulas. */
function symbolText(zeichen) {
    const tex = innen(zeichen.trim());
    const html = tex === null ? null : gesetzt(tex, "keins");
    if (html === null)
        return null;
    const d = document.createElement("div");
    d.innerHTML = html;
    return d.querySelector(".katex-html")?.textContent?.trim() || null;
}
/**
 * Shrinks every formula wider than its line to the line's width (test 17): on the board the wheel
 * and a drag move the board, so a scrolling line would hide the rest of a long formula for good.
 * Self-contained (no closure), so the layout test runs the same code in the browser.
 */
export function passeFormelnAn(wurzel) {
    // Below half its size a formula is no longer readable: then the line scrolls instead, and the
    // board leaves wheel and drag over it to the line (`BrettFlaeche`, `.lb-zu-breit`).
    const KLEINSTE = 0.5;
    for (const zeile of wurzel.querySelectorAll(".lb-scroll")) {
        const formel = zeile.firstElementChild;
        if (!formel)
            continue;
        formel.style.fontSize = "";
        zeile.classList.remove("lb-zu-breit");
        const frei = zeile.clientWidth;
        // The formula's own box, not `scrollWidth`: a brace label may stick out a pixel or two anyway.
        const breit = formel.getBoundingClientRect().width / (zeile.getBoundingClientRect().width / frei || 1);
        // A little below the exact ratio: KaTeX's widths do not scale quite linearly.
        if (!(frei > 0 && breit > frei + 0.5))
            continue;
        const faktor = Math.floor((frei / breit) * 98) / 100;
        formel.style.fontSize = `${Math.max(faktor, KLEINSTE)}em`;
        if (faktor < KLEINSTE)
            zeile.classList.add("lb-zu-breit");
    }
}
/**
 * Tile `loesungsblatt` (0.8.21, A1): the solution sheet as one column of short lines. The content
 * comes as data from the core, this only lays it out: headings green, sentences blue, formulas black,
 * results red (final double, intermediate single), his notes orange, the tutor's hints green. It
 * grows at the bottom only; a replaced line keeps its place and shows „geändert“. Reloaded whenever
 * the board's events grow, since every change of a line is logged there (`wb_blatt_geaendert`).
 */
export function LoesungsblattKachel({ el, style }) {
    const [lage, setLage] = useState({ art: "laedt" });
    const [pdf, setPdf] = useState(null);
    const [pdfFehler, setPdfFehler] = useState(null);
    const [gespeichert, setGespeichert] = useState(null);
    const flaeche = useRef(null);
    useEffect(() => {
        let nr = 0;
        let aus;
        let weg = false;
        const laden = () => {
            const meins = ++nr;
            loesungsblattLesen(el.ziel).then((blatt) => meins === nr && setLage({ art: "da", blatt }), 
            // A read that fails once the sheet stood (sync, lock) keeps it: the app shows nothing wrong (0.8.21, A2a).
            (e) => meins === nr && setLage((alt) => (alt.art === "da" ? alt : { art: "fehlt", grund: String(e) })));
        };
        laden();
        tauriBrettApi.beiVerlauf(laden).then((stop) => (weg ? stop() : (aus = stop)), () => { });
        return () => {
            nr++;
            weg = true;
            aus?.();
        };
    }, [el.ziel]);
    const blatt = lage.art === "da" ? lage.blatt : null;
    // Again when the tile changes its width and once the fonts are there.
    useLayoutEffect(() => {
        const wurzel = flaeche.current;
        if (!wurzel || !blatt)
            return;
        const passe = () => passeFormelnAn(wurzel);
        passe();
        void document.fonts?.ready.then(passe);
        if (typeof ResizeObserver === "undefined")
            return;
        let breite = wurzel.clientWidth;
        const beob = new ResizeObserver(() => {
            if (wurzel.clientWidth !== breite) {
                breite = wurzel.clientWidth;
                passe();
            }
        });
        beob.observe(wurzel);
        return () => beob.disconnect();
    }, [blatt]);
    // Symbols explain themselves on hover (their title): found in the set formulas by the text KaTeX shows for them.
    useEffect(() => {
        const wurzel = flaeche.current;
        if (!wurzel || !blatt?.symbole?.length)
            return;
        const nachText = new Map();
        for (const s of blatt.symbole) {
            const t = symbolText(s.zeichen);
            if (t)
                nachText.set(t, s);
        }
        for (const m of wurzel.querySelectorAll(".katex-html .mord")) {
            const s = nachText.get(m.textContent?.trim() ?? "");
            if (!s || m.parentElement?.closest("[data-symbol]"))
                continue;
            m.dataset.symbol = "";
            m.title = s.einheit ? `${s.bedeutung} [${s.einheit}]` : s.bedeutung;
        }
    }, [blatt]);
    // „Als PDF speichern“ (0.8.21, A1b): the pages laid out here, the PDF beside the exercise sheet.
    const speichere = async () => {
        if (!blatt)
            return;
        setPdfFehler(null);
        setGespeichert({ art: "laeuft" });
        try {
            const { seitenAlsJpeg } = await import("./loesungsblatt-pdf");
            const seiten = await seitenAlsJpeg(blatt);
            const pfad = await invoke("loesungsblatt_pdf_speichern", { id: blatt.id, seiten, blatt: pdfLeiste.zustand().pdf?.kennung ?? null });
            setGespeichert({ art: "da", pfad });
        }
        catch (e) {
            setGespeichert(null);
            setPdfFehler(String(e));
        }
    };
    const oeffne = async (skript) => {
        setPdfFehler(null);
        try {
            const datei = await invoke("brett_ausschnitt_pdf", { quelle: skript.quelle });
            if (pdfLeiste.da())
                pdfLeiste.zeige(datei, skript.seite, "ich");
            else
                setPdf({ datei, seite: skript.seite });
        }
        catch (e) {
            setPdfFehler(String(e));
        }
    };
    if (!blatt) {
        return (_jsx("div", { className: "brett-el brett-loesungsblatt", "data-id": el.id, style: style, role: "group", "aria-label": "L\u00F6sungsblatt", children: _jsx("p", { className: "gedaempft", children: lage.art === "fehlt" ? lage.grund : "Lösungsblatt wird geladen …" }) }));
    }
    return (_jsxs("div", { ref: flaeche, className: "brett-el brett-loesungsblatt", "data-id": el.id, style: style, role: "group", "aria-label": `Lösungsblatt: ${blatt.titel}`, children: [_jsx("button", { type: "button", className: "lb-pdf", title: "Als PDF (A4) neben das \u00DCbungsblatt speichern", disabled: gespeichert?.art === "laeuft", onPointerDown: (e) => e.stopPropagation(), onClick: () => void speichere(), children: gespeichert?.art === "laeuft" ? "PDF …" : "↓ PDF" }), _jsx(BlattInhalt, { blatt: blatt, oeffne: oeffne, notiz: {
                    neu: (zeile, text) => loesungsblattNotiz(blatt.id, zeile, text).then((b) => setLage({ art: "da", blatt: b })),
                    aendern: (notiz, text) => loesungsblattNotizAendern(blatt.id, notiz, text).then((b) => setLage({ art: "da", blatt: b })),
                } }), gespeichert?.art === "da" && _jsxs("p", { className: "lb-gespeichert", children: ["Gespeichert: ", gespeichert.pfad] }), pdfFehler && _jsx("p", { className: "fehler", children: pdfFehler }), pdf && (_jsxs(Dialog, { className: "dialog brett-ausschnitt-pdf", label: `PDF ${pdf.datei}`, onSchliessen: () => setPdf(null), portal: true, children: [_jsx("button", { type: "button", onClick: () => setPdf(null), children: "Schlie\u00DFen" }), _jsx(PdfFenster, { datei: pdf.datei, seite: pdf.seite, sprung: { seite: pdf.seite, nr: 1 }, onFehler: setPdfFehler })] }))] }));
}
/** The sheet's content without its frame: what the tile shows, also laid out alone in the layout test. */
export function BlattInhalt({ blatt, oeffne, notiz }) {
    const w = UEBERSCHRIFT[blatt.sprache] ?? UEBERSCHRIFT.de;
    const anZeile = (liste, zeile) => (liste ?? []).filter((n) => n.anker.zeile === zeile);
    // The note being written: at a line, new or one of his.
    const [schreibt, setSchreibt] = useState(null);
    return (_jsxs(_Fragment, { children: [_jsx("h2", { className: "lb-titel", children: _jsx(Text, { text: blatt.titel }) }), blatt.abschnitte.map((a) => (_jsxs("section", { className: "lb-abschnitt", "data-art": a.art, children: [_jsx("h3", { className: "lb-ueberschrift", children: a.art === "schritt" ? _jsx(Text, { text: a.titel ?? "" }) : w[a.art] }), a.zeilen.map((z) => (_jsxs("div", { className: "lb-zeile", "data-art": z.art, "data-zeile": z.id, children: [_jsx("div", { className: "lb-haupt", children: _jsx(ZeilenInhalt, { z: z, skriptLabel: w.skript, oeffne: oeffne }) }), _jsxs("div", { className: "lb-rand", children: [!!z.vorher?.length && _jsx("span", { className: "lb-geaendert", children: w.geaendert }), anZeile(blatt.notizen, z.id).map((n) => notiz && schreibt?.alt?.id === n.id ? (_jsx(NotizFeld, { start: n.text, speichern: (t) => notiz.aendern(n.id, t || null), ende: () => setSchreibt(null) }, n.id)) : notiz ? (_jsx("button", { type: "button", className: "lb-notiz lb-notiz-knopf", title: "Notiz \u00E4ndern", onPointerDown: (e) => e.stopPropagation(), onClick: () => setSchreibt({ zeile: z.id, alt: n }), children: _jsx(Text, { text: n.text }) }, n.id)) : (_jsx("p", { className: "lb-notiz", children: _jsx(Text, { text: n.text }) }, n.id))), anZeile(blatt.hinweise, z.id).map((n) => (_jsx("p", { className: "lb-hinweis", children: _jsx(Text, { text: n.text }) }, n.id))), notiz && schreibt?.zeile === z.id && !schreibt.alt && (_jsx(NotizFeld, { start: "", speichern: (t) => (t ? notiz.neu(z.id, t) : Promise.resolve()), ende: () => setSchreibt(null) }))] }), notiz && !schreibt && (_jsx("button", { type: "button", className: "lb-notiz-neu", "aria-label": "Notiz an diese Zeile", title: "Notiz an diese Zeile (LaTeX in $\u2026$)", onPointerDown: (e) => e.stopPropagation(), onClick: () => setSchreibt({ zeile: z.id }), children: "+" }))] }, z.id)))] }, a.id)))] }));
}
/**
 * His note being written (0.8.21, A2b, test point 10): Enter keeps it, Shift+Enter a new line,
 * Escape leaves it as it was. A formula in `$…$` shows set below while he types.
 */
function NotizFeld({ start, speichern, ende }) {
    const [text, setText] = useState(start);
    const [fehler, setFehler] = useState(null);
    const fertig = () => speichern(text.trim()).then(ende, (e) => setFehler(String(e)));
    return (_jsxs("span", { className: "lb-notiz-feld", onPointerDown: (e) => e.stopPropagation(), children: [_jsx("textarea", { autoFocus: true, rows: 2, value: text, "aria-label": "Notiz, LaTeX in $\u2026$", onChange: (e) => setText(e.target.value), onKeyDown: (e) => {
                    if (e.key === "Escape") {
                        e.stopPropagation();
                        ende();
                    }
                    else if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void fertig();
                    }
                } }), text.includes("$") && (_jsx("span", { className: "lb-notiz", children: _jsx(Text, { text: text }) })), fehler && _jsx("span", { className: "fehler", children: fehler })] }));
}
function ZeilenInhalt({ z, skriptLabel, oeffne }) {
    if (z.art === "satz") {
        return (_jsx("p", { className: "lb-satz", children: _jsx(Text, { text: z.text }) }));
    }
    const punkt = z.skript && (_jsx("button", { type: "button", className: "lb-punkt", "aria-label": skriptLabel, title: `${z.skript.quelle.split("/").pop()}, S. ${z.skript.seite}`, onPointerDown: (e) => e.stopPropagation(), onClick: () => oeffne(z.skript) }));
    if (z.art === "kette") {
        return (_jsxs("div", { className: "lb-formel lb-kette", children: [z.formeln.map((f, i) => (_jsxs("div", { className: "lb-glied", children: [i > 0 && _jsx("span", { className: "lb-pfeil", children: "\u21D2" }), _jsx("span", { className: "lb-scroll", children: _jsx(Formel, { quelle: f }) })] }, i))), punkt] }));
    }
    return (_jsxs("div", { className: "lb-formel", children: [_jsx("span", { className: "lb-scroll", children: _jsx("span", { className: z.art === "ergebnis" ? `lb-ergebnis lb-${z.stufe}` : undefined, children: _jsx(Formel, { quelle: z.formel }) }) }), punkt, z.art === "formel" && z.nr && _jsxs("span", { className: "lb-nr", children: ["(", z.nr, ")"] })] }));
}
