import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { notizLoeschen, notizSeiteAnlegen, notizSeiteLesen, notizSeiteSpeichern, notizTitelSetzen, notizVerschieben, notizVerschiebenZurueck, notizZuordnen, verweisZiele, } from "../api";
import { alleOffenen, fensterSchliesst, notizOeffnen } from "../ansichten/notiz-offen";
import { notizSpeicher, zustandText, } from "../ansichten/notiz-speicher";
import { lies, schreib } from "../einstellungen/speicher";
import { useNavigation } from "../layout/navigation";
import { Markdown } from "../markdown/Markdown";
import { DiktatKnopf } from "../sprache/DiktatKnopf";
import { notizBestand } from "./bestand";
import { NotizInfo } from "./NotizInfo";
import { echteAblage } from "./NotizLeiste";
import { NotizMenue, NotizVerschieben } from "./NotizMenue";
import { Zeichen } from "./Zeichen";
import { artWort, zielVon } from "./verweise";
import { Zuordnung } from "./Zuordnung";
// Suggestions over the bridge (notiz-vorschlaege): marks in the editor, counter and list beside it.
import { vorschlagSteuerung } from "./editor/vorschlaege";
import { Vorschlaege } from "./Vorschlaege";
// CodeMirror is large and only needed once a page opens: it must not slow the start of the app.
const SeitenEditor = lazy(() => import("./SeitenEditor"));
/** How the shell says that a note does not exist (`fehler` in src-tauri/src/notizen.rs). */
export const NOTIZ_FEHLT = "Diese Notiz gibt es nicht mehr.";
/**
 * One field: the page reads as finished, only the cursor's line shows its source. "quelltext"
 * (three dots) shows the plain Markdown, if the live preview is ever in the way. "Lesen" (three
 * dots, Esc back) shows the reading view of a lesson: images and tables, which the field cannot draw.
 */
const ANSICHT_KEY = "lern.notizen.ansicht";
/** Below this width the folders and the outline take the place of the sheet instead of standing beside it. */
export const SCHMAL = "(max-width: 860px)";
/** How often an open note looks whether its file changed outside the app (Obsidian, Git, MCP). */
export const AUSSEN_MS = 2000;
/** The word in the tab row: always there, with the time of the last write once there was one. */
export function standWort(zustand, um, fehler, neuGeladen) {
    if (neuGeladen && zustand === "ruhe")
        return "Von außen neu geladen";
    if (zustand === "gespeichert" || zustand === "ruhe") {
        return um ? `Gespeichert ${um.toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" })}` : "Gespeichert";
    }
    return `${zustandText(zustand)}${fehler ? `: ${fehler}` : ""}`;
}
/** One note as a whole page: title, properties, and the text in one sheet, saved while writing. */
export function Seite({ id, faecher, stillBeiFehlen = false, onZurueck, onOeffne, onGeloescht, onTitelGeaendert, erweiterungen, kopf, gliederung = false, onGliederung, onSuche, }) {
    const { lernpfad, oeffneFach, oeffneKnoten } = useNavigation();
    const [seite, setSeite] = useState(null);
    const [ladeFehler, setLadeFehler] = useState(null);
    const [text, setText] = useState("");
    const [titel, setTitel] = useState("");
    const [zustand, setZustand] = useState("ruhe");
    const [fehler, setFehler] = useState(null);
    // Another text stands in the file: the writer decides, nothing is overwritten by itself.
    const [konflikt, setKonflikt] = useState(null);
    const [neuGeladen, setNeuGeladen] = useState(false);
    const [ziele, setZiele] = useState([]);
    const [quelltext, setQuelltext] = useState(() => lies(ANSICHT_KEY) === "quelltext");
    const [meldung, setMeldung] = useState(null);
    const [gespeichertUm, setGespeichertUm] = useState(null);
    const [gezogen, setGezogen] = useState(null);
    const [wohin, setWohin] = useState(false);
    const [lesen, setLesen] = useState(false);
    // Suggestions: one link between editor and list per note, its extension before the given ones.
    const vorschlaege = useMemo(() => vorschlagSteuerung(), [id]);
    const alleErweiterungen = useMemo(() => [vorschlaege.erweiterung, ...(erweiterungen ?? [])], [vorschlaege, erweiterungen]);
    const stand = useRef("");
    const textSpeicher = useRef(null);
    const titelSpeicher = useRef(null);
    const griff = useRef(null);
    const titelFeld = useRef(null);
    const zieleRef = useRef(ziele);
    zieleRef.current = ziele;
    const titelRef = useRef(titel);
    titelRef.current = titel;
    const konfliktRef = useRef(konflikt);
    konfliktRef.current = konflikt;
    useEffect(() => {
        let lebt = true;
        const schliessen = [];
        let schaut = false;
        async function schreibeText(t) {
            const r = await notizSeiteSpeichern(id, t, stand.current);
            if (r.art === "ok") {
                stand.current = r.stand;
                if (lebt) {
                    setSeite((s) => s && { ...s, knoten: r.knoten });
                    setKonflikt(null);
                }
                return;
            }
            if (lebt && !fensterSchliesst()) {
                setKonflikt({ text: r.text, stand: r.stand });
                throw "Die Datei wurde außerhalb der App geändert.";
            }
            // Nobody is left to decide: the text goes into a note of its own instead of getting lost.
            const kopie = await notizSeiteAnlegen(`${titelRef.current} (Konfliktkopie)`, null, [], []);
            await notizSeiteSpeichern(kopie.id, t, kopie.stand);
        }
        /**
         * The file changed outside the app (Obsidian, a sync, the bridge): without own unsaved
         * changes the page simply shows the new text. With them, saving stops at the other text
         * and asks, as before.
         */
        async function schaueNachAussen() {
            const speicher = textSpeicher.current;
            if (!lebt || schaut || !speicher || speicher.offen() || konfliktRef.current)
                return;
            schaut = true;
            const vorher = stand.current;
            try {
                const n = await notizSeiteLesen(id);
                // Typed, saved or asked in the meantime: what was read may be old already.
                if (!lebt || stand.current !== vorher || speicher.offen() || konfliktRef.current)
                    return;
                if (n.stand !== vorher && speicher.uebernehmen(n.text)) {
                    stand.current = n.stand;
                    griff.current?.neuLaden(n.text);
                    // The lazy editor may not stand yet (no `griff`): it starts from `seite.text`, so that
                    // must be the new text too, or the next keystroke would write the old one back.
                    setSeite((s) => s && { ...s, text: n.text });
                    setText(n.text);
                    setNeuGeladen(true);
                }
                const titelSp = titelSpeicher.current;
                if (titelSp && !titelSp.offen() && n.titel !== titelRef.current && titelSp.uebernehmen(n.titel))
                    setTitel(n.titel);
                setSeite((s) => s &&
                    (s.fach !== n.fach || s.themen.join() !== n.themen.join() || s.knoten.join() !== n.knoten.join() || s.titel !== n.titel)
                    ? { ...s, fach: n.fach, themen: n.themen, knoten: n.knoten, titel: n.titel }
                    : s);
            }
            catch {
                // Gone or unreadable for a moment (a sync writes it): the next look or saving tells.
            }
            finally {
                schaut = false;
            }
        }
        alleOffenen()
            .then(() => notizSeiteLesen(id))
            .then((n) => {
            if (!lebt)
                return;
            stand.current = n.stand;
            setSeite(n);
            setText(n.text);
            setTitel(n.titel);
            const melde = (z, f) => {
                if (!lebt)
                    return;
                setZustand(z);
                setFehler(f ?? null);
                setNeuGeladen(false);
                if (z === "gespeichert")
                    setGespeichertUm(new Date());
            };
            textSpeicher.current = notizSpeicher(schreibeText, { anfang: n.text, onZustand: melde });
            // An emptied field writes nothing: a note always has a title, the last one stays.
            titelSpeicher.current = notizSpeicher(async (t) => (t.trim() ? notizTitelSetzen(id, t) : undefined), {
                anfang: n.titel,
                onZustand: melde,
            });
            // Under its topic if it has one: the note at the topic waits for this file then.
            schliessen.push(notizOeffnen(n.themen[0] ?? `notiz:${id}`, textSpeicher.current));
            schliessen.push(notizOeffnen(`notiz:${id}:titel`, titelSpeicher.current));
            // Coming back from Obsidian is the usual moment; the clock catches Git and the bridge.
            const uhr = setInterval(() => {
                if (document.visibilityState === "visible")
                    void schaueNachAussen();
            }, AUSSEN_MS);
            const zurueck = () => void schaueNachAussen();
            window.addEventListener("focus", zurueck);
            schliessen.push(() => {
                clearInterval(uhr);
                window.removeEventListener("focus", zurueck);
            });
        }, (e) => {
            if (!lebt)
                return;
            if (stillBeiFehlen && String(e) === NOTIZ_FEHLT)
                onZurueck();
            else
                setLadeFehler(String(e));
        });
        // Links work without suggestions too, so a failure here costs nothing but the list.
        verweisZiele().then((z) => lebt && setZiele(z), () => { });
        return () => {
            lebt = false;
            // Leaving the note or the view: write what is still open.
            for (const s of schliessen)
                s();
            textSpeicher.current = null;
            titelSpeicher.current = null;
        };
    }, [id]);
    // A page just made (no title, no text) asks for its title first, as in Obsidian: typing replaces it.
    const frisch = seite !== null && seite.titel === "Ohne Titel" && !seite.text.trim();
    useEffect(() => {
        if (!frisch)
            return;
        titelFeld.current?.focus();
        titelFeld.current?.select();
    }, [frisch]);
    const titelVon = useMemo(() => {
        const m = new Map(ziele.map((z) => [z.id.toUpperCase(), z.titel]));
        return (ziel) => m.get(ziel.toUpperCase());
    }, [ziele]);
    // Esc leaves reading, unless something else (a menu, a field) took the key first.
    useEffect(() => {
        if (!lesen)
            return;
        function onTaste(e) {
            if (e.key !== "Escape" || e.defaultPrevented)
                return;
            e.preventDefault();
            setLesen(false);
        }
        window.addEventListener("keydown", onTaste);
        return () => window.removeEventListener("keydown", onTaste);
    }, [lesen]);
    function zeigeQuelltext(an) {
        setQuelltext(an);
        schreib(ANSICHT_KEY, an ? "quelltext" : "schreiben");
    }
    function umbenennen() {
        titelFeld.current?.focus();
        titelFeld.current?.select();
    }
    async function verschieben(ablage, wohin) {
        setWohin(false);
        setMeldung(null);
        setGezogen(null);
        try {
            setGezogen({ ...(await notizVerschieben(id, await echteAblage(ablage))), wohin });
        }
        catch (e) {
            setMeldung(String(e));
        }
        void notizBestand.laden();
    }
    async function verschiebenZurueck(g) {
        setGezogen(null);
        try {
            await notizVerschiebenZurueck(g.id, g.von, g.fach);
        }
        catch (e) {
            setMeldung(String(e));
        }
        void notizBestand.laden();
    }
    /** Narrow, the outline stands in place of the page: it gives the place back for the jump. */
    function springeZu(zeile, _titel, index) {
        if (window.matchMedia?.(SCHMAL).matches)
            onGliederung?.();
        if (lesen) {
            // The reading view has its own headings; the index counts them in the same order.
            requestAnimationFrame(() => document.querySelectorAll(".notiz-lesen :is(h1, h2, h3, h4, h5, h6)")[index]?.scrollIntoView({ block: "start" }));
            return;
        }
        // After the page is back on screen, or CodeMirror measures a hidden editor.
        requestAnimationFrame(() => griff.current?.zuZeile(zeile));
    }
    /** Esc ends writing: the cursor's line shows as finished text again, as in the design. */
    function onTextTaste(e) {
        if (e.key !== "Escape" || e.defaultPrevented)
            return;
        const feld = griff.current?.ansicht()?.contentDOM;
        if (!feld || !feld.contains(e.target))
            return;
        e.preventDefault();
        feld.blur();
    }
    function aendern(neu) {
        setText(neu);
        textSpeicher.current?.aendern(neu);
    }
    function onTitelTaste(e) {
        if (e.key === "Enter" || e.key === "ArrowDown") {
            e.preventDefault();
            griff.current?.fokus();
        }
    }
    function onTitelEnde() {
        void titelSpeicher.current?.sofort()?.then(onTitelGeaendert);
        if (!titel.trim() && seite)
            setTitel(seite.titel);
    }
    /** Follows a link of the text. A dead link says so, it must not look like a broken click. */
    function folge(ziel) {
        setMeldung(null);
        const z = zielVon(ziele, ziel);
        if (!z)
            setMeldung("Dieser Link führt ins Leere: Das Ziel gibt es nicht mehr.");
        else if (z.art === "notiz")
            onOeffne(z.id);
        else if (z.art === "lektion")
            lernpfad({ thema: z.thema ?? "", titel: z.titel, lektion: z.id });
        else if (z.art === "thema" && z.fach)
            oeffneFach({ fach: z.fach, thema: z.id });
        else if (z.art === "knoten")
            oeffneKnoten(z.id);
        else
            setMeldung(`${artWort(z.art)} „${z.titel}“ lässt sich von hier nicht öffnen.`);
    }
    async function zuordnen(aendere) {
        setMeldung(null);
        try {
            // From the file, not from this page: saving may have added nodes in the meantime.
            await textSpeicher.current?.sofort();
            const a = await notizSeiteLesen(id);
            const b = aendere({ fach: a.fach, themen: a.themen, knoten: a.knoten });
            setSeite(await notizZuordnen(id, b.fach, b.themen, b.knoten));
        }
        catch (e) {
            setMeldung(String(e));
        }
    }
    function eigeneFassung() {
        if (!konflikt)
            return;
        stand.current = konflikt.stand;
        setKonflikt(null);
        void textSpeicher.current?.sofort();
    }
    /** Through the editor, so that Ctrl+Z brings the own text back. */
    function andereFassung() {
        if (!konflikt)
            return;
        stand.current = konflikt.stand;
        griff.current?.setzeText(konflikt.text);
        setKonflikt(null);
    }
    async function loeschen() {
        setMeldung(null);
        try {
            await textSpeicher.current?.sofort();
            await titelSpeicher.current?.sofort();
            await notizLoeschen(id);
            onGeloescht(titel.trim() || seite?.titel || "Ohne Titel");
        }
        catch (e) {
            setMeldung(String(e));
        }
    }
    // The tabs stay while a note is read or cannot be shown: its tab is the way to another one.
    if (ladeFehler || !seite) {
        return (_jsx("section", { className: "ansicht notiz-seite", children: _jsxs("div", { className: "notiz-bogen", children: [kopf?.(null), _jsx("div", { className: "notiz-blatt", children: ladeFehler ? (_jsxs(_Fragment, { children: [_jsx("p", { className: "fehler", children: ladeFehler }), _jsx("button", { onClick: onZurueck, children: "Zur Liste" })] })) : (_jsx("p", { className: "gedaempft", children: "Notiz wird gelesen \u2026" })) })] }) }));
    }
    const status = standWort(zustand, gespeichertUm, fehler, neuGeladen);
    const rechts = (_jsxs(_Fragment, { children: [_jsxs("span", { className: zustand === "fehler" ? "tab-status fehler" : zustand === "ruhe" || zustand === "gespeichert" ? "tab-status" : "tab-status gedaempft", role: "status", "data-testid": "notiz-status", children: [(zustand === "ruhe" || zustand === "gespeichert") && _jsx(Zeichen, { name: "haken", groesse: 16 }), _jsx("span", { children: status })] }), _jsx(DiktatKnopf, { ziel: () => griff.current?.wurzel() ?? null, deaktiviert: lesen, onText: (t) => griff.current?.einfuegen(t) }), _jsx(Vorschlaege, { notiz: id, steuerung: vorschlaege }), onGliederung && (_jsxs("button", { type: "button", className: "klein", "aria-pressed": gliederung, "data-testid": "notiz-gliederung", onClick: onGliederung, children: ["Gliederung ", _jsx("kbd", { children: "L" })] })), _jsx(NotizMenue, { konflikt: konflikt !== null, quelltext: quelltext, onQuelltext: zeigeQuelltext, lesen: lesen, onLesen: setLesen, onUmbenennen: umbenennen, onVerschieben: () => setWohin(true), onSuche: () => onSuche?.(), onAlle: onZurueck, onLoeschen: () => void loeschen() })] }));
    return (_jsxs("section", { className: "ansicht notiz-seite", "data-testid": "notiz-seite", "data-gliederung": gliederung ? "" : undefined, children: [_jsxs("div", { className: "notiz-bogen", children: [kopf ? kopf(rechts) : _jsx("div", { className: "notiz-werkzeug", children: rechts }), _jsxs("article", { className: "notiz-blatt", children: [_jsx("h1", { className: "notiz-ueberschrift", children: _jsx("input", { ref: titelFeld, className: "notiz-titel", "data-testid": "notiz-titel", "aria-label": "Titel der Notiz", placeholder: "Titel", value: titel, onChange: (e) => {
                                        setTitel(e.target.value);
                                        titelSpeicher.current?.aendern(e.target.value);
                                    }, onBlur: onTitelEnde, onKeyDown: onTitelTaste }) }), _jsx(Zuordnung, { seite: seite, faecher: faecher, ziele: ziele, text: text, onAendern: (f) => void zuordnen(f) }), konflikt && (_jsxs("div", { className: "notiz-konflikt", role: "alert", "data-testid": "notiz-konflikt", children: [_jsx("p", { className: "klein", children: "Die Datei hat sich au\u00DFerhalb der App ge\u00E4ndert, etwa in Obsidian oder durch einen Sync. Es wurde nichts \u00FCberschrieben." }), _jsx("button", { onClick: eigeneFassung, children: "Meine Fassung behalten" }), _jsx("button", { onClick: andereFassung, children: "Andere Fassung laden" })] })), wohin && (_jsx(NotizVerschieben, { id: id, onVerschieben: (a, w) => void verschieben(a, w), onAbbrechen: () => setWohin(false) })), meldung && (_jsx("p", { className: "klein gedaempft", role: "status", children: meldung })), gezogen && (_jsxs("p", { className: "notiz-rueckgaengig klein", role: "status", "data-testid": "notiz-gezogen", children: [_jsxs("span", { children: ["\u201E", titel.trim() || seite.titel, "\u201C liegt jetzt in ", gezogen.wohin, "."] }), _jsx("button", { className: "verweis", onClick: () => void verschiebenZurueck(gezogen), children: "R\u00FCckg\u00E4ngig" })] })), _jsx("div", { className: "notiz-text", onKeyDown: onTextTaste, hidden: lesen, children: _jsx(Suspense, { fallback: _jsx("p", { className: "klein gedaempft notiz-laedt", children: "Editor wird geladen \u2026" }), children: _jsx(SeitenEditor, { anfang: seite.text, eigeneId: id, bereich: `Text von ${seite.titel}`, ziele: () => zieleRef.current, zieleStand: ziele, onAendern: aendern, onSpeichern: () => void textSpeicher.current?.sofort(), onLink: folge, quelltext: quelltext, erweiterungen: alleErweiterungen, griff: griff }) }) }), lesen && (_jsx("div", { className: "notiz-lesen", "data-testid": "notiz-vorschau", role: "region", "aria-label": "Lesen", children: text.trim() === "" ? (_jsx("p", { className: "klein gedaempft", children: "Diese Seite ist noch leer." })) : (_jsx(Markdown, { text: text, onLink: folge, titelVon: titelVon, titelStand: ziele })) }))] })] }), gliederung && (_jsxs(NotizInfo, { text: text, notizId: id, onOeffne: onOeffne, onSpringeZu: springeZu, onSchliessen: onGliederung, children: [_jsx("h2", { children: "Schreiben" }), _jsxs("p", { className: "klein gedaempft", children: ["Die Zeile mit dem Cursor zeigt den Quelltext, alles andere steht da wie fertig; Esc beendet das Schreiben. Formeln mit ", _jsx("span", { className: "mono", children: "$\u2026$" }), " oder ", _jsx("span", { className: "mono", children: "mk" }), " und Tab, auf eigenen Zeilen mit ", _jsx("span", { className: "mono", children: "dm" }), " und Tab. In Formeln wird ", _jsx("span", { className: "mono", children: "@a" }), " zu \u03B1 und ", _jsx("span", { className: "mono", children: "x/" }), " zum Bruch; ", _jsx("span", { className: "mono", children: "dv" }), ",", " ", _jsx("span", { className: "mono", children: "vb" }), ", ", _jsx("span", { className: "mono", children: "ket" }), " oder ", _jsx("span", { className: "mono", children: "pmat" }), " ", "mit Tab setzen die Makros. Tab springt weiter, Strg+Z nimmt eine Ersetzung zur\u00FCck, Strg+Enter folgt einem Link. ", _jsx("kbd", { children: "U" }), " zeigt die Ordner, ", _jsx("kbd", { children: "L" }), " diese Spalte."] })] }))] }));
}
