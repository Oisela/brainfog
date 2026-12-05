import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { tauriBrettApi, whiteboardAnlegen, whiteboardLoeschen, whiteboardOeffnen, whiteboardUmbenennen, whiteboardsListe } from "./api";
import { Einsortieren } from "./Einsortieren";
import { huelle } from "./geometrie";
import { lektionFenster } from "./lektion";
import { pdfLeiste } from "./pdf-leiste";
import { tutorBrett } from "./seite";
import { Dialog } from "../design/Dialog";
import { Steckplatz } from "../design/steckplatz";
import { SymbolBild } from "../design/SymbolBild";
import { explorerApi } from "../explorer/api";
import { freiSteuerung } from "../tutor/frei/steuerung";
/** Boxes in board units for each lying element, for the overview's SVG miniature. */
export function vorschau(stand) {
    const kisten = [];
    for (const el of stand.elemente) {
        if (el.art === "strich") {
            if (el.punkte.length === 0)
                continue;
            const xs = el.punkte.map((p) => p[0]);
            const ys = el.punkte.map((p) => p[1]);
            const x0 = Math.min(...xs);
            const y0 = Math.min(...ys);
            kisten.push({ x: x0, y: y0, b: Math.max(Math.max(...xs) - x0, 1), h: Math.max(Math.max(...ys) - y0, 1) });
        }
        else if (el.art === "pfeil") {
            const x0 = Math.min(el.von[0], el.nach[0]);
            const y0 = Math.min(el.von[1], el.nach[1]);
            kisten.push({ x: x0, y: y0, b: Math.max(Math.abs(el.nach[0] - el.von[0]), 1), h: Math.max(Math.abs(el.nach[1] - el.von[1]), 1) });
        }
        else if ("b" in el && "h" in el) {
            kisten.push({ x: el.x, y: el.y, b: el.b, h: el.h });
        }
        else if (el.art === "rechnung") {
            kisten.push({ x: el.x, y: el.y, b: el.b ?? 40, h: Math.max(el.zeilen.length * 4 + 3, 4) });
        }
        else {
            kisten.push({ x: el.x, y: el.y, b: ("b" in el && el.b) || 20, h: 4 });
        }
    }
    return kisten;
}
function datum(zuletzt) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(zuletzt);
    return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}` : "";
}
function VorschauBild({ stand }) {
    const kisten = useMemo(() => (stand ? vorschau(stand) : []), [stand]);
    const box = useMemo(() => huelle(kisten), [kisten]);
    if (!box)
        return _jsx("svg", { className: "wb-vorschau", viewBox: "0 0 120 80", width: 120, height: 80, "aria-hidden": "true" });
    const rand = Math.max(box.b, box.h) * 0.08 + 2;
    const r = Math.max(Math.min(box.b, box.h) * 0.03, 0.5);
    return (_jsx("svg", { className: "wb-vorschau", viewBox: `${box.x - rand} ${box.y - rand} ${box.b + 2 * rand} ${box.h + 2 * rand}`, width: 120, height: 80, "aria-hidden": "true", children: kisten.map((k, i) => (_jsx("rect", { x: k.x, y: k.y, width: k.b, height: k.h, rx: r, vectorEffect: "non-scaling-stroke" }, i))) }));
}
/** „Löschen …“ under a tile, asked once in place before anything goes (feedback 1. 12., B5). */
function Loeschen({ titel, disabled, onLoeschen }) {
    const [frage, setFrage] = useState(false);
    if (!frage)
        return (_jsx("button", { type: "button", className: "verweis klein", "aria-label": `Whiteboard „${titel}“ löschen`, disabled: disabled, onClick: () => setFrage(true), children: "L\u00F6schen \u2026" }));
    return (_jsxs("span", { className: "wb-loeschen", role: "group", "aria-label": `Whiteboard „${titel}“ löschen?`, children: [_jsxs("span", { className: "klein", children: ["Whiteboard \u201E", titel, "\u201C l\u00F6schen?"] }), _jsx("button", { type: "button", disabled: disabled, onClick: onLoeschen, children: "L\u00F6schen" }), _jsx("button", { type: "button", autoFocus: true, onClick: () => setFrage(false), children: "Behalten" })] }));
}
/**
 * Rows with whiteboards only, the last used Cortex first (the list comes last used first); those
 * without a Cortex (F16) in a row of their own at the end. Empty Cortices are left out: a new
 * whiteboard there goes through the one „Neues Whiteboard“ choice (feedback 2. 12., #1172).
 */
export function ordne(liste) {
    const reihen = new Map();
    for (const w of liste.filter((w) => w.cortex))
        reihen.set(w.cortex, [...(reihen.get(w.cortex) ?? []), w]);
    const ohne = liste.filter((w) => !w.cortex);
    if (ohne.length > 0)
        reihen.set("", ohne);
    return [...reihen.entries()].map(([cortex, whiteboards]) => ({ cortex, whiteboards }));
}
/** „Zuletzt geöffnet“ at the top of the overview: the last used whiteboards over all Cortices (#1172). */
export const zuletzt = (liste, n = 3) => liste.filter((w) => w.zuletzt).slice(0, n);
/**
 * The Cortex of the last used whiteboard that has one (#1370): the core lists the last used first,
 * `zuletzt` is the time of its last event in the log. `null` when no sorted board was ever used.
 */
export const letztesFach = (liste) => liste.find((w) => w.cortex && w.zuletzt)?.cortex ?? null;
/** Every Cortex of the device's vaults, sorted; a vault that cannot be read gives none. */
async function geraetCortexe() {
    const vaults = await explorerApi.vaults().catch(() => []);
    const baeume = await Promise.all(vaults.map((v) => explorerApi.baum(v.id).then((b) => b.cortex, () => [])));
    return [...new Set(baeume.flat())].sort((a, b) => a.localeCompare(b, "de"));
}
/** The value of „Ohne Cortex“ in the new-whiteboard choice; "" is the placeholder there. */
const OHNE = "\u0000ohne";
function UebersichtDialog({ api, offenesId, onSchliessen, onAktiv, }) {
    const [liste, setListe] = useState(null);
    const [cortexe, setCortexe] = useState([]);
    const [staende, setStaende] = useState({});
    const [suche, setSuche] = useState("");
    const [fehler, setFehler] = useState(null);
    const [wartet, setWartet] = useState(false);
    const [version, setVersion] = useState(0);
    // The one Cortex folded open; before he chose, the one of the open board.
    const [auf, setAuf] = useState(undefined);
    useEffect(() => {
        let aus = false;
        (async () => {
            const [liste, alle] = await Promise.all([whiteboardsListe(), geraetCortexe()]);
            if (aus)
                return;
            setCortexe(alle);
            setListe(liste);
            // shortcut: reads every whiteboard state on open; when many whiteboards accumulate, read only visible ones.
            for (const w of liste) {
                api.lesen(w.id).then((s) => !aus && setStaende((alt) => ({ ...alt, [w.id]: s })), () => { });
            }
        })().catch((e) => !aus && setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, [api, version]);
    const reihen = useMemo(() => (liste ? ordne(liste) : null), [liste]);
    const anfrage = suche.trim().toLowerCase();
    const sichtbar = useMemo(() => {
        if (!reihen)
            return [];
        if (!anfrage)
            return reihen;
        return reihen
            .map((r) => ({ ...r, whiteboards: r.whiteboards.filter((w) => w.titel.toLowerCase().includes(anfrage)) }))
            .filter((r) => r.whiteboards.length > 0);
    }, [reihen, anfrage]);
    async function oeffne(w) {
        if (wartet)
            return;
        setWartet(true);
        setFehler(null);
        try {
            const stand = await whiteboardOeffnen(w.id);
            onAktiv(stand.id, stand.titel, w.cortex || null);
            await freiSteuerung.frisch();
            onSchliessen();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setWartet(false);
        }
    }
    async function neu(cortex) {
        if (wartet)
            return;
        setWartet(true);
        setFehler(null);
        try {
            const kopf = await whiteboardAnlegen(cortex);
            onAktiv(kopf.id, kopf.titel, kopf.cortex || null);
            await freiSteuerung.frisch();
            onSchliessen();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setWartet(false);
        }
    }
    async function loesche(w) {
        if (wartet)
            return;
        setWartet(true);
        setFehler(null);
        try {
            await whiteboardLoeschen(w.id);
            if (w.id === offenesId) {
                tutorBrett.setze(null);
                await freiSteuerung.frisch();
            }
            setVersion((v) => v + 1);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setWartet(false);
        }
    }
    return (_jsxs(Dialog, { className: "wb-uebersicht", label: "Whiteboards", onSchliessen: onSchliessen, children: [_jsxs("div", { className: "wb-uebersicht-kopf", children: [_jsx("h2", { children: "Whiteboards" }), _jsx("input", { type: "search", className: "wb-suche", placeholder: "Suchen", "aria-label": "Whiteboards suchen", autoFocus: true, value: suche, onChange: (e) => setSuche(e.target.value) })] }), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })), reihen === null && !fehler && _jsx("p", { className: "gedaempft", children: "Whiteboards werden geladen \u2026" }), reihen !== null && cortexe.length === 0 && !reihen.some((r) => r.cortex) && (_jsx("p", { className: "gedaempft", children: "Noch kein Cortex. Schalte einen unter Einstellungen \u203A Dateien ein." })), liste && !anfrage && zuletzt(liste).length > 0 && (_jsxs("section", { className: "wb-zuletzt", "aria-label": "Zuletzt ge\u00F6ffnet", children: [_jsx("h3", { children: "Zuletzt ge\u00F6ffnet" }), _jsx("div", { className: "wb-zuletzt-liste", children: zuletzt(liste).map((w) => (_jsxs("button", { type: "button", className: "wb-zuletzt-eintrag", disabled: wartet, "aria-current": w.id === offenesId ? "true" : undefined, title: w.cortex ? `${w.cortex} / ${w.titel}` : w.titel, onClick: () => void oeffne(w), children: [_jsx("span", { className: "wb-kachel-titel", children: w.titel }), _jsx("span", { className: "wb-kachel-datum", children: [w.cortex, datum(w.zuletzt)].filter(Boolean).join(" · ") })] }, w.id))) })] })), reihen !== null && reihen.length > 0 && sichtbar.length === 0 && (_jsx("p", { className: "gedaempft", children: "Keine passenden Whiteboards." })), sichtbar.map((r) => {
                // A search shows what it found in every Cortex.
                const offen = !!anfrage || r.cortex === (auf === undefined ? (liste?.find((w) => w.id === offenesId)?.cortex ?? null) : auf);
                return (_jsxs("section", { className: "wb-reihe", children: [_jsxs("div", { className: "wb-reihe-kopf", children: [_jsx("h3", { children: _jsxs("button", { type: "button", className: "wb-reihe-name", "aria-expanded": offen, onClick: () => setAuf(offen ? null : r.cortex), children: [_jsx("span", { className: "wb-reihe-pfeil", "aria-hidden": "true", children: "\u203A" }), r.cortex || "Ohne Cortex", _jsx("span", { className: "wb-reihe-zahl", children: r.whiteboards.length })] }) }), _jsx("button", { type: "button", disabled: wartet, onClick: () => void neu(r.cortex), children: "Neu" })] }), offen && r.whiteboards.length > 0 && (_jsx("div", { className: "wb-reihe-liste", children: r.whiteboards.map((w) => {
                                const d = datum(w.zuletzt);
                                const kachel = (_jsxs("button", { type: "button", className: "wb-kachel", disabled: wartet, "aria-current": w.id === offenesId ? "true" : undefined, onClick: () => void oeffne(w), children: [_jsx(VorschauBild, { stand: staende[w.id] }), _jsx("span", { className: "wb-kachel-titel", children: w.titel }), d && _jsx("span", { className: "wb-kachel-datum", children: d })] }, w.id));
                                return (_jsxs("div", { className: "wb-kachel-gruppe", children: [kachel, !r.cortex && (_jsx(Einsortieren, { id: w.id, titel: w.titel, cortexe: cortexe, disabled: wartet, onEinsortiert: (kopf) => {
                                                if (w.id === offenesId)
                                                    onAktiv(kopf.id, kopf.titel, kopf.cortex ?? null);
                                                setVersion((v) => v + 1);
                                            } })), _jsx(Loeschen, { titel: w.titel, disabled: wartet, onLoeschen: () => void loesche(w) })] }, w.id));
                            }) }))] }, r.cortex || " ohne"));
            }), reihen !== null && (_jsxs("select", { className: "wb-neu-wahl", "aria-label": "Neues Whiteboard: Fach w\u00E4hlen", value: "", disabled: wartet, onChange: (e) => e.target.value && void neu(e.target.value === OHNE ? "" : e.target.value), children: [_jsx("option", { value: "", children: "Neues Whiteboard \u2026" }), cortexe.map((c) => (_jsx("option", { value: c, children: c }, c))), _jsx("option", { value: OHNE, children: "Ohne Cortex" })] }))] }));
}
/** The open board's name as it is now, kept where the page finds it again after another view. */
function nenne(id, titel) {
    const b = tutorBrett.zustand();
    if (b?.brett === id && b.titel !== titel)
        tutorBrett.setze({ ...b, titel });
}
/**
 * Floating head top left of the "Tutor" page (0.6, A6): overview pop-up, new whiteboard, and the
 * active Cortex / title (click to rename). Reads the board's title live from `api.bei` without
 * opening a second `api.wache` (which belongs to `BrettFenster`).
 *
 * Since 0.7 (G3) it is a row of button groups, wrapping when the window is narrow: the name, then
 * what fills the slot `kopf` (`design/steckplatz.tsx`: lesson, exercise, tidy up), then the view
 * controls of the board, which `BrettFlaeche` puts into `.wb-kopf-ansicht`.
 */
/** `mitte`: what stands in the row between the name and the slot, e.g. the tools of the page "Tutor". */
export function WhiteboardKopf({ api = tauriBrettApi, mitte }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
    const [titel, setTitel] = useState(brett?.titel ?? "");
    const [cortex, setCortex] = useState(null);
    const pdfOffen = useSyncExternalStore(pdfLeiste.abonniere, () => pdfLeiste.zustand().offen);
    const [offen, setOffen] = useState(false);
    // The one way in: new board, exercise, lesson, or an existing board.
    const [menue, setMenue] = useState(false);
    // No Cortex open and none used yet: the Cortices to pick from, right in the menu (#1370).
    const [fachWahl, setFachWahl] = useState(null);
    const menueRef = useRef(null);
    useEffect(() => {
        if (!menue)
            return;
        const zu = (e) => {
            if (!(e.target instanceof Node && menueRef.current?.contains(e.target)))
                setMenue(false);
        };
        const esc = (e) => e.key === "Escape" && setMenue(false);
        document.addEventListener("pointerdown", zu);
        document.addEventListener("keydown", esc);
        return () => {
            document.removeEventListener("pointerdown", zu);
            document.removeEventListener("keydown", esc);
        };
    }, [menue]);
    const [umbenennen, setUmbenennen] = useState(false);
    const [entwurf, setEntwurf] = useState("");
    const [fehler, setFehler] = useState(null);
    const feldRef = useRef(null);
    const erledigt = useRef(false);
    const anlegt = useRef(false);
    const kopf = useRef(null);
    // The tool bar stands below the head, however many rows it takes (tutor-seite.css).
    useLayoutEffect(() => {
        const el = kopf.current;
        const seite = el?.parentElement;
        if (!el || !seite)
            return;
        const ds = document.documentElement;
        // The tutor window lives outside the page and ends below the head (tutor-seite.css, test Z2).
        const setze = () => {
            seite.style.setProperty("--wb-kopf-h", `${el.offsetHeight}px`);
            ds.style.setProperty("--wb-kopf-unten", `${Math.round(el.getBoundingClientRect().bottom)}px`);
        };
        setze();
        const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
        beobachter?.observe(el);
        return () => {
            beobachter?.disconnect();
            seite.style.removeProperty("--wb-kopf-h");
            ds.style.removeProperty("--wb-kopf-unten");
        };
    }, []);
    useEffect(() => {
        setTitel(brett?.titel ?? "");
        setUmbenennen(false);
    }, [brett?.brett, brett?.titel]);
    useEffect(() => {
        if (!brett) {
            setCortex(null);
            return;
        }
        let aus = false;
        setCortex((alt) => (alt?.id === brett.brett ? alt : null));
        whiteboardsListe()
            .then((liste) => {
            if (aus)
                return;
            const eintrag = liste.find((w) => w.id === brett.brett);
            if (eintrag?.cortex)
                setCortex({ id: brett.brett, wert: eintrag.cortex });
            // Whoever handed the board over may have known an older name (the stage's command from
            // before the topic named it, test finding 14): `brett.md` has the name that counts.
            if (eintrag)
                nenne(brett.brett, eintrag.titel);
        })
            .catch(() => { });
        return () => {
            aus = true;
        };
    }, [brett?.brett, brett?.titel]);
    useEffect(() => {
        if (!brett)
            return;
        let aus = false;
        let weg;
        api
            .bei((s) => {
            if (!aus && s.id === brett.brett && s.titel)
                nenne(s.id, s.titel);
        })
            .then((w) => (aus ? w() : (weg = w)), () => { });
        return () => {
            aus = true;
            weg?.();
        };
    }, [api, brett?.brett]);
    useEffect(() => {
        if (!umbenennen)
            return;
        feldRef.current?.focus();
        feldRef.current?.select();
    }, [umbenennen]);
    const aktuellerCortex = brett && cortex?.id === brett.brett ? cortex.wert : null;
    function aktiviere(id, neuerTitel, neuerCortex) {
        setCortex({ id, wert: neuerCortex });
        tutorBrett.setze({ art: "brett", brett: id, titel: neuerTitel });
    }
    /**
     * „Leeres Whiteboard“ always makes one at once (#1370): in the Cortex of the open board, else in the
     * last used one; only when there is neither, the menu stays open with a small choice of Cortex.
     */
    async function neuKlick() {
        if (anlegt.current)
            return;
        let fach = aktuellerCortex;
        if (!fach) {
            anlegt.current = true;
            try {
                fach = letztesFach(await whiteboardsListe());
                if (!fach) {
                    setFachWahl(await geraetCortexe());
                    return;
                }
            }
            catch (e) {
                setFehler(String(e));
                return;
            }
            finally {
                anlegt.current = false;
            }
        }
        await legeAn(fach);
    }
    async function legeAn(fach) {
        if (anlegt.current)
            return;
        anlegt.current = true;
        setMenue(false);
        setFehler(null);
        try {
            const kopf = await whiteboardAnlegen(fach);
            aktiviere(kopf.id, kopf.titel, kopf.cortex ?? (fach || null));
            await freiSteuerung.frisch();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            anlegt.current = false;
        }
    }
    function startUmbenennen() {
        if (!brett)
            return;
        erledigt.current = false;
        setEntwurf(titel);
        setFehler(null);
        setUmbenennen(true);
    }
    function abbruch() {
        if (erledigt.current)
            return;
        erledigt.current = true;
        setUmbenennen(false);
    }
    async function speichere(wert) {
        if (erledigt.current)
            return;
        erledigt.current = true;
        setUmbenennen(false);
        const neu = wert.trim();
        if (!brett || !neu || neu === titel)
            return;
        setFehler(null);
        try {
            const kopf = await whiteboardUmbenennen(brett.brett, neu);
            setTitel(kopf.titel);
            tutorBrett.setze({ art: "brett", brett: kopf.id, titel: kopf.titel });
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return (_jsxs(_Fragment, { children: [_jsxs("div", { className: "wb-kopf", ref: kopf, children: [_jsxs("div", { className: "wb-kopf-teil", children: [_jsx("button", { type: "button", className: "wb-kopf-symbol mit-symbol", "aria-label": "Dateien", title: "Dateien: PDF oder Notiz neben dem Whiteboard", "aria-pressed": pdfOffen, onClick: pdfOffen ? pdfLeiste.schliesse : pdfLeiste.oeffne, children: _jsx(SymbolBild, { name: "ordner" }) }), _jsxs("div", { className: "wb-kopf-start", ref: menueRef, children: [_jsx("button", { type: "button", className: "wb-kopf-symbol mit-symbol", "aria-label": "Neu oder \u00F6ffnen", title: "Neues Whiteboard, \u00DCbung, Lektion oder ein Whiteboard \u00F6ffnen", "aria-haspopup": "menu", "aria-expanded": menue, onClick: () => {
                                            setFachWahl(null);
                                            setMenue(!menue);
                                        }, children: _jsx(SymbolBild, { name: "plus" }) }), menue && (_jsxs("div", { className: "wb-kopf-menue", role: "menu", children: [_jsxs("button", { type: "button", role: "menuitem", className: "wb-kopf-menue-breit", onClick: () => {
                                                    setMenue(false);
                                                    setOffen(true);
                                                }, children: [_jsx(SymbolBild, { name: "uebersicht" }), "Meine Whiteboards"] }), [
                                                ["plus", "Leeres Whiteboard", () => void neuKlick()],
                                                ["stift", "Übung", () => lektionFenster.oeffne({ cortex: aktuellerCortex, uebung: true })],
                                                ["buch", "Lektion", () => lektionFenster.oeffne({ cortex: aktuellerCortex })],
                                            ].map(([symbol, name, los]) => (_jsxs("button", { type: "button", role: "menuitem", onClick: () => {
                                                    // The empty board closes the menu itself, unless it asks for a Cortex first.
                                                    if (symbol !== "plus")
                                                        setMenue(false);
                                                    los();
                                                }, children: [_jsx(SymbolBild, { name: symbol }), name] }, name))), fachWahl && (_jsxs("select", { className: "wb-kopf-fachwahl", "aria-label": "Leeres Whiteboard: Fach w\u00E4hlen", value: "", onChange: (e) => e.target.value && void legeAn(e.target.value === OHNE ? "" : e.target.value), children: [_jsx("option", { value: "", children: "Fach w\u00E4hlen \u2026" }), fachWahl.map((c) => (_jsx("option", { value: c, children: c }, c))), _jsx("option", { value: OHNE, children: "Ohne Cortex" })] }))] }))] }), _jsx("span", { className: "wb-kopf-trenner", "aria-hidden": "true" }), !brett ? (_jsx("span", { className: "wb-kopf-leer gedaempft", children: "Kein Whiteboard offen" })) : (_jsxs(_Fragment, { children: [aktuellerCortex && (_jsxs(_Fragment, { children: [_jsx("span", { className: "wb-kopf-cortex", children: aktuellerCortex }), _jsx("span", { className: "wb-kopf-schraeg", "aria-hidden": "true", children: "/" })] })), umbenennen ? (_jsx("span", { className: "wb-kopf-feld-huelle", "data-wert": entwurf || " ", children: _jsx("input", { ref: feldRef, className: "wb-kopf-feld", size: 1, "aria-label": "Name des Whiteboards", value: entwurf, onChange: (e) => setEntwurf(e.target.value), onBlur: (e) => void speichere(e.currentTarget.value), onKeyDown: (e) => {
                                                if (e.key === "Enter") {
                                                    e.preventDefault();
                                                    void speichere(e.currentTarget.value);
                                                }
                                                else if (e.key === "Escape") {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    abbruch();
                                                }
                                            } }) })) : (_jsx("button", { type: "button", className: "wb-kopf-name", title: `${titel}: umbenennen`, onClick: startUmbenennen, children: titel }))] }))] }), mitte, _jsxs("div", { className: "wb-kopf-rechts", children: [_jsx(Steckplatz, { platz: "kopf", brett: brett?.brett ?? null }), _jsx("div", { className: "wb-kopf-teil wb-kopf-ansicht" })] })] }), fehler && (_jsx("p", { className: "brett-hinweis fehler", role: "alert", children: fehler })), offen && (_jsx(UebersichtDialog, { api: api, offenesId: brett?.brett ?? null, onSchliessen: () => setOffen(false), onAktiv: aktiviere }))] }));
}
