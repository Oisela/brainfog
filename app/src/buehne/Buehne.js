import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { PdfFenster } from "../ansichten/PdfFenster";
import { obersterDialog } from "../design/Dialog";
import { NavigationKontext, useNavigation } from "../layout/navigation";
import { aktionFuer, istTutorTaste, istZeigenTaste, verlaufSchritt } from "../layout/tastatur";
import { AppletFlaeche } from "../lernen/AppletBuehne";
import { Lernen } from "../lernen/Lernen";
import { lies, schreib } from "../einstellungen/speicher";
import { useZiehBreite } from "../layout/ziehbreite";
import { useZielOeffnen } from "../steuerung/ziel";
import { tauriBuehnenApi } from "./api";
import { useBildAnfragen } from "./bild";
import { useGeteilt } from "./geteilt";
import { TafelFlaeche } from "./TafelBuehne";
import { tafelReiter } from "./tafelReiter";
import { pdfLeiste } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { sitzungswahl } from "../tutor/sitzungswahl";
import { useTutorFensterZeigen } from "../tutor/frei/belegt";
import { verlaufZeilen } from "./verlauf";
import { nimmLokal } from "./lokal";
import { istBeschaeftigt, liestNur, merkeTun, verliertText } from "./vorrang";
import { appZustand, meldeBuehne, meldeGeteilt, meldeWartet } from "./zustand";
import "../lernen/lernen.css";
import "./buehne.css";
/** How often the app looks whether its state changed, and how often it says so anyway. */
const TAKT_MS = 2000;
const SPAETESTENS_MS = 60_000;
/** How long the report after a lesson command waits for its player or start page. */
const LEKTION_WARTEN_MS = 10_000;
/** The right side's share of the split in percent (10. 11.: an applet sometimes needs more room). */
export const RECHTS_KEY = "lern.buehneRechtsBreite";
export const RECHTS_STANDARD = 50;
/** Neither side narrower than a quarter, so none disappears. */
export const RECHTS_MIN = 25;
export const RECHTS_MAX = 75;
/** Whether the one history is open; folded by default, so the content has the full width. */
export const VERLAUF_KEY = "lern.buehneVerlauf";
/** Shortcuts of the whole app (views, sidebar, tutor) keep working above the stage. */
function shellKuerzel(e) {
    const a = aktionFuer(e);
    return (a !== null && a.art !== "fokusEnde") || istTutorTaste(e);
}
function istTextfeld(el) {
    return el instanceof Element && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || (el instanceof HTMLElement && el.isContentEditable));
}
/** Why a switch is refused: it would unmount a field with unsent text. */
const TEXT_ZUERST = "Erst deinen Text abschicken oder löschen, sonst geht er verloren.";
/** The command as the state names it, without the window's own fields. */
function befehlVon({ nr: _nr, spalte: _spalte, ...b }) {
    return b;
}
/** The tafel for the tab "Tafel", without the window's fields. */
const alsTafel = (g) => ({ art: "tafel", tafel: g.tafel, titel: g.titel });
/** The name in the header and in the history. */
function name(g) {
    return g.art === "pdf" ? `${g.datei}, S. ${g.seite}` : g.titel;
}
/**
 * A lesson in the window is the player of "Lernen" itself, so sessions, logs, levels and tries
 * are the same. Its navigation keeps a lesson opened from here (a recommendation, a jump) in the
 * window; anything else leaves it.
 */
function FensterLektion({ g, frisch }) {
    const nav = useNavigation();
    const [ziel, setZiel] = useState(null);
    // "Lernen" reads the running lesson when it mounts; after a jump it must mount again.
    const [runde, setRunde] = useState(0);
    const fenster = useMemo(() => ({
        ...nav,
        lernZiel: ziel,
        lernpfad: setZiel,
        alleLektionen: () => setZiel(null),
        geheZu: (a) => {
            if (a !== "lernen")
                nav.geheZu(a);
        },
    }), [nav, ziel]);
    return (_jsxs(NavigationKontext.Provider, { value: fenster, children: [_jsx(LektionOeffnen, { g: g, frisch: frisch, onGesprungen: () => {
                    setZiel(null);
                    setRunde((r) => r + 1);
                } }), _jsx(Lernen, {}, runde)] }));
}
/** Opens the lesson as a recommendation does, inside the window's navigation. */
function LektionOeffnen({ g, frisch, onGesprungen }) {
    const { oeffne, fehler } = useZielOeffnen();
    useEffect(() => {
        // Recalled from the history it never jumps to the step again: that would open a session unasked.
        const schritt = frisch ? g.schritt : null;
        void oeffne({ art: "lektion", lektion: g.lektion, titel: g.titel, thema: g.thema, schritt, aufgabe: false }).then((gesprungen) => gesprungen && onGesprungen());
    }, []);
    return fehler ? _jsx("p", { className: "fehler", children: fehler }) : null;
}
function LinkFrage({ g, api, onFehler, onSchliessen }) {
    const [offen, setOffen] = useState(false);
    if (offen)
        return _jsx("p", { className: "gedaempft", children: "Im Browser ge\u00F6ffnet." });
    return (_jsxs(_Fragment, { children: [_jsx("p", { children: "Der Tutor schl\u00E4gt einen Link vor. Im Browser \u00F6ffnen?" }), _jsx("p", { className: "klein gedaempft", children: g.url }), _jsxs("p", { className: "applet-buehne-knoepfe", children: [_jsx("button", { onClick: () => api.linkOeffnen(g.url).then(() => setOffen(true), (e) => onFehler(String(e))), children: "Im Browser \u00F6ffnen" }), _jsx("button", { onClick: onSchliessen, children: "Nein" })] })] }));
}
/** What each kind of content looks like in the window. A new `art` adds its own. */
const ANZEIGEN = {
    pdf: ({ g, seite, onFehler }) => (_jsx(PdfFenster, { datei: g.datei, seite: g.seite, sprung: { seite: g.seite, nr: g.nr, markiere: g.markiere }, onFehler: onFehler, imFenster: seite === "links" ? "links" : true })),
    applet: ({ g }) => _jsx(AppletFlaeche, { appletKey: g.key }),
    tafel: ({ g }) => _jsx(TafelFlaeche, { id: g.tafel }),
    // Never in the window: a board goes to the page "Tutor" (0.6, see `oeffne`).
    brett: () => null,
    link: LinkFrage,
    lektion: FensterLektion,
};
/**
 * The stage (BUEHNE-1) with the tutor window (BUEHNE-5): a tutor outside the app shows something
 * through `lern-mcp`. The first command opens the window over the view, every further one only
 * swaps its content; a narrow history brings back what was shown. Only the learner closes it.
 * Beside the view (BUEHNE-10) a command for the left side takes the view's place, so the tutor
 * can show two things at once. In return the app reports where it is, for `wo_bin_ich`.
 */
export function Buehne({ ansicht, children, api = tauriBuehnenApi }) {
    useBildAnfragen();
    const [verlauf, setVerlauf] = useState([]);
    // The entry each side shows; `null` while it is closed. The right one is the window itself.
    const [stelle, setStelle] = useState(null);
    const [linksStelle, setLinksStelle] = useState(null);
    const [fehler, setFehler] = useState({});
    // Counts the commands that came in, for the report right after each.
    const [befehle, setBefehle] = useState(0);
    // The newest command of each side held back while the learner was busy (he comes first), with
    // the note why "Zeigen" did not work yet.
    const [wartet, setWartet] = useState(null);
    const wartetRef = useRef(wartet);
    wartetRef.current = wartet;
    const ansichtRef = useRef(ansicht);
    ansichtRef.current = ansicht;
    const nav = useNavigation();
    const { leistenKlick } = nav;
    const navRef = useRef(nav);
    navRef.current = nav;
    const nr = useRef(0);
    const buehneRef = useRef(null);
    const linksRef = useRef(null);
    const verlaufRef = useRef(verlauf);
    verlaufRef.current = verlauf;
    const stelleRef = useRef(stelle);
    stelleRef.current = stelle;
    const linksStelleRef = useRef(linksStelle);
    linksStelleRef.current = linksStelle;
    // Where the focus was before the window opened; it goes back there when the window closes.
    const vorher = useRef(null);
    const gezeigt = stelle ? (verlauf[stelle.pos] ?? null) : null;
    const [geteilt, setGeteilt] = useGeteilt();
    const [verlaufOffen, setVerlaufOffen] = useState(() => lies(VERLAUF_KEY) === "offen");
    const rahmenRef = useRef(null);
    const griffRef = useRef(null);
    const { breite: rechtsBreite, griff } = useZiehBreite({
        key: RECHTS_KEY,
        standard: RECHTS_STANDARD,
        min: RECHTS_MIN,
        max: RECHTS_MAX,
        schritt: 2,
        proPx: () => (rahmenRef.current?.getBoundingClientRect().width || 1000) / 100,
    });
    const geteiltRef = useRef(geteilt);
    geteiltRef.current = geteilt;
    // A lesson in the window unmounts the view (see below), so it never stands beside one, and
    // the left side waits behind it.
    const lektionRechts = gezeigt?.art === "lektion";
    const linksG = linksStelle ? (verlauf[linksStelle.pos] ?? null) : null;
    // PDF links, tafel right always stand side by side, whatever the switch says (0.8.12, L7): derived
    // from the two sides, so his stored choice stays his.
    const paar = gezeigt?.art === "tafel" && linksG?.art === "pdf";
    const zwei = geteilt || paar;
    const links = zwei && !lektionRechts ? linksG : null;
    const zweiRef = useRef(zwei);
    zweiRef.current = zwei;
    const linksSichtbarRef = useRef(links);
    linksSichtbarRef.current = links;
    // A tafel takes the whole area, beside only a left side (PDF links, tafel right; Decided 24. 11.):
    // beside the whiteboard it was out of sight.
    const daneben = zwei && !!gezeigt && !lektionRechts && (gezeigt.art !== "tafel" || !!links);
    const danebenRef = useRef(daneben);
    danebenRef.current = daneben;
    // The view is on screen beside the window: neither covered by it nor by the left side.
    const ansichtDa = daneben && !links;
    const ansichtDaRef = useRef(ansichtDa);
    ansichtDaRef.current = ansichtDa;
    const offen = gezeigt ?? links;
    useEffect(() => meldeGeteilt(daneben), [daneben]);
    // Down to one window (switch off, window narrowed) with only the left side open: it moves into
    // the window instead of vanishing.
    useEffect(() => {
        if (zwei || stelleRef.current || !linksStelleRef.current)
            return;
        setStelle(linksStelleRef.current);
        setLinksStelle(null);
    }, [zwei]);
    /**
     * Where an entry goes: left only with two sides, and never beside a lesson (it fills the window).
     * Beside a tafel only a PDF keeps two sides without the switch (0.8.12, L7).
     */
    function seiteVon(g) {
        const rechts = stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
        return (geteiltRef.current || (zweiRef.current && g.art === "pdf")) && g.spalte === "links" && g.art !== "lektion" && rechts?.art !== "lektion" ? "links" : "rechts";
    }
    /**
     * The left side is closing: only a window beside the view may stay. A tafel stands beside it only
     * with a left side (`daneben`), which is still open here, so without it the tafel would fill the view.
     */
    function schliesseVerdeckendes() {
        if (!danebenRef.current || (stelleRef.current && verlaufRef.current[stelleRef.current.pos]?.art === "tafel"))
            setStelle(null);
    }
    /** A PDF he sees on either side of the window, the one beside which a tafel stands (0.8.12, L7). */
    function pdfOffen() {
        return verlaufRef.current[stelleRef.current?.pos ?? -1]?.art === "pdf" || linksSichtbarRef.current?.art === "pdf";
    }
    /** The entry of the tafel he sees, in the window or on the tab "Tafel" with nothing over it; else `null`. */
    function sichtbareTafel() {
        const s = stelleRef.current;
        if (s)
            return verlaufRef.current[s.pos]?.art === "tafel" ? s.pos : null;
        if (ansichtRef.current !== "tafel" || linksSichtbarRef.current)
            return null;
        const { tafeln, pos } = tafelReiter.stand();
        const t = tafeln[pos ?? tafeln.length - 1];
        const i = t ? verlaufRef.current.map((v) => v.art === "tafel" && v.tafel === t.tafel).lastIndexOf(true) : -1;
        return i >= 0 ? i : null;
    }
    /** Puts entry `pos` (a PDF) on the left side, in the history too, so Alt+↑/↓ keep it there. */
    function nachLinks(pos, frisch) {
        const v = verlaufRef.current.map((x, i) => (i === pos ? { ...x, spalte: "links" } : x));
        verlaufRef.current = v;
        setVerlauf(v);
        setFehler((f) => ({ ...f, links: null }));
        setLinksStelle({ pos, frisch });
    }
    /**
     * A new command, from the tutor or (`selbst`) from the learner's own "Im Tutor öffnen": his own
     * never waits behind his clicks. Uses only refs and setters, so the first render's copy works too.
     */
    function nimmAuf(b, selbst = false) {
        // A newer bridge may know kinds this app cannot show yet.
        if (!(b.art in ANZEIGEN))
            return;
        // Kept in step with the state here, so two commands in one tick each get their place.
        const g = { ...b, nr: ++nr.current };
        const v = [...verlaufRef.current, g];
        verlaufRef.current = v;
        setVerlauf(v);
        const pos = v.length - 1;
        const seite = seiteVon(g);
        erzwingen.current = nr.current;
        // On the tab "Tafel" he waits for exactly this: no Vorrang (0.8.11, B3).
        const tafelHier = g.art === "tafel" && ansichtRef.current === "tafel";
        if (g.art === "tafel") {
            tafelReiter.nimm(alsTafel(g));
            // Shown on the tab itself, no window; beside an open PDF it comes into the window next to it (0.8.12, L7).
            if (tafelHier && !pdfOffen()) {
                setLinksStelle(null);
                schliesseVerdeckendes();
                setBefehle((n) => n + 1);
                return;
            }
        }
        // On "Tutor" a PDF opens in the sidebar beside the board, not a window over the view.
        // A tafel that replaces the tafel he is looking at is the tutor going on with the same exercise:
        // it needs no question, however much he clicked in the PDF beside it (0.8.12, Splitscreen).
        const gezeigtHier = seite === "links" ? linksSichtbarRef.current : stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
        const tafelErsetzt = g.art === "tafel" && gezeigtHier?.art === "tafel";
        const sofort = selbst || tafelHier || tafelErsetzt || (g.art === "pdf" && pdfLeiste.da() && seite !== "links");
        // Only the newest of a side waits; the others are in the history.
        if ((!sofort && istBeschaeftigt()) || verliert(g)) {
            const w = { ...wartetRef.current, [seite]: { pos, seit: new Date().toISOString() }, hinweis: undefined };
            wartetRef.current = w;
            setWartet(w);
        }
        else {
            const rest = { ...wartetRef.current, [seite]: undefined, hinweis: undefined };
            const w = rest.links || rest.rechts ? rest : null;
            wartetRef.current = w;
            setWartet(w);
            oeffne(pos, true);
        }
        setBefehle((n) => n + 1);
    }
    useEffect(() => {
        let aus = null;
        let aktiv = true;
        // The tab mirrors the tafeln of this history.
        tafelReiter.leere();
        api
            .bei((b) => nimmAuf(b))
            .then((f) => (aktiv ? (aus = f) : f()), 
        // Without the shell (tests, browser preview) there is no stage, the app works as before.
        () => { });
        // The history of today, from the file, before whatever came since the app opened.
        // shortcut: a command in the very moment of the start may show twice; harmless, the history is only a list.
        api.heute().then((alt) => {
            if (!aktiv || alt.length === 0)
                return;
            const frueher = alt.filter((b) => b.art in ANZEIGEN).map((b) => ({ ...b, nr: ++nr.current }));
            tafelReiter.frueher(frueher.flatMap((b) => (b.art === "tafel" ? [alsTafel(b)] : [])));
            const v = [...frueher, ...verlaufRef.current];
            verlaufRef.current = v;
            setVerlauf(v);
            const n = frueher.length;
            const weiter = (s) => s && { ...s, pos: s.pos + n };
            setStelle(weiter);
            setLinksStelle(weiter);
            setWartet((w) => w && { ...w, links: w.links && { ...w.links, pos: w.links.pos + n }, rechts: w.rechts && { ...w.rechts, pos: w.rechts.pos + n } });
        }, () => { });
        return () => {
            aktiv = false;
            aus?.();
        };
    }, [api]);
    // A click or a key anywhere in the app: he is at work, the next command waits.
    useEffect(() => {
        const tun = (e) => {
            if (!liestNur(e.target))
                merkeTun();
        };
        window.addEventListener("pointerdown", tun, true);
        window.addEventListener("keydown", tun, true);
        return () => {
            window.removeEventListener("pointerdown", tun, true);
            window.removeEventListener("keydown", tun, true);
        };
    }, []);
    const wartendRechts = wartet?.rechts ? (verlauf[wartet.rechts.pos] ?? null) : null;
    const wartendLinks = wartet?.links ? (verlauf[wartet.links.pos] ?? null) : null;
    useEffect(() => {
        meldeWartet(wartendRechts && wartet?.rechts ? { befehl: befehlVon(wartendRechts), seit: wartet.rechts.seit } : null);
        meldeWartet(wartendLinks && wartet?.links ? { befehl: befehlVon(wartendLinks), seit: wartet.links.seit } : null, true);
    }, [wartendRechts, wartendLinks, wartet?.rechts?.seit, wartet?.links?.seit]);
    useEffect(() => {
        meldeBuehne(gezeigt && befehlVon(gezeigt));
        return () => meldeBuehne(null);
    }, [gezeigt]);
    useEffect(() => {
        meldeBuehne(links && befehlVon(links), true);
        return () => meldeBuehne(null, true);
    }, [links]);
    useTutorFensterZeigen(!!gezeigt || !!links);
    // Another view or a click in the sidebar closes the window, as leaving any view does; beside the
    // view it stays, so he can turn to his sheet while the window keeps what it shows. The left
    // side covers the view, so it goes: he asked for the view.
    useEffect(() => {
        setLinksStelle(null);
        schliesseVerdeckendes();
        // On the tab the newest tafel is on screen already: a waiting one would only show it twice.
        const w = wartetRef.current;
        if (ansicht === "tafel" && w) {
            const istTafel = (x) => !!x && verlaufRef.current[x.pos]?.art === "tafel";
            const rest = { ...w, links: istTafel(w.links) ? undefined : w.links, rechts: istTafel(w.rechts) ? undefined : w.rechts };
            wartetRef.current = rest.links || rest.rechts ? rest : null;
            setWartet(wartetRef.current);
        }
        // "Im Tutor öffnen" switched the view to bring this along (`lokal.ts`).
        const selbst = nimmLokal();
        if (selbst)
            nimmAuf(selbst, true);
    }, [ansicht, leistenKlick]);
    // After every command the state goes out at once with a new `t`, even when it did not change
    // (the same lesson twice): `zeige_*` waits for a `t` at or after its own.
    // A lesson takes a moment to load its player or start page; until then the window would look
    // empty with a fresh `t`, and the tutor would take the lesson for gone. So the report waits
    // for the lesson, at most LEKTION_WARTEN_MS.
    const meldeRef = useRef(() => { });
    // The command (`nr`) whose report must go out even when nothing changed; 0 for none.
    const erzwingen = useRef(0);
    const lektionBis = useRef(0);
    useEffect(() => {
        let zuletzt = "";
        let wann = 0;
        let gleich;
        const melde = () => {
            const zustand = appZustand();
            if (!zustand.lektion && Date.now() < lektionBis.current) {
                clearTimeout(gleich);
                gleich = setTimeout(melde, 200);
                return;
            }
            lektionBis.current = 0;
            const z = JSON.stringify(zustand);
            if (!erzwingen.current && z === zuletzt && Date.now() - wann < SPAETESTENS_MS)
                return;
            const fuer = erzwingen.current;
            // Remembered only once written, so a failed report is tried again on the next tick. A
            // failure only means `wo_bin_ich` guesses from the sessions, as before.
            api.melde(JSON.parse(z)).then(() => {
                zuletzt = z;
                wann = Date.now();
                // An answer to an older report does not settle a command that came since.
                if (erzwingen.current === fuer)
                    erzwingen.current = 0;
            }, () => { });
        };
        meldeRef.current = melde;
        melde();
        const uhr = setInterval(melde, TAKT_MS);
        return () => {
            clearInterval(uhr);
            clearTimeout(gleich);
        };
    }, [api]);
    useEffect(() => {
        if (befehle > 0)
            meldeRef.current();
    }, [befehle]);
    function schliessen(seite) {
        if (seite === "links")
            setLinksStelle(null);
        else
            setStelle(null);
    }
    /** The side the focus is in; outside both the window, or the left side when it is alone. */
    function seiteDesFokus(ziel) {
        if (ziel instanceof Node && linksRef.current?.contains(ziel))
            return "links";
        return buehneRef.current || !linksRef.current ? "rechts" : "links";
    }
    function oeffne(pos, frisch) {
        const g = verlaufRef.current[pos];
        if (!g)
            return;
        if (g.art === "brett") {
            // The whiteboard is the page "Tutor" itself (0.6), not a window over a view.
            tutorBrett.setze({ art: "brett", brett: g.brett, titel: g.titel });
            sitzungswahl.setze(null);
            navRef.current.geheZu("tutor");
            // Already on "Tutor" the view does not change, so the window would stay over the board.
            if (!geteiltRef.current)
                setStelle(null);
            // shortcut: during a guided session the page "Tutor" is not mounted, so the board is not
            // reported and the core resends it on every brett_lege; decide when the session shows boards.
            return;
        }
        // A new PDF while he sees a tafel: PDF links, tafel right, never the other way (0.8.12, L7).
        const tafel = frisch && g.art === "pdf" ? sichtbareTafel() : null;
        if (tafel !== null) {
            if (!stelleRef.current && !linksRef.current && document.activeElement instanceof HTMLElement)
                vorher.current = document.activeElement;
            nachLinks(pos, true);
            if (stelleRef.current?.pos !== tafel)
                setStelle({ pos: tafel, frisch: false });
            lektionBis.current = 0;
            return;
        }
        const seite = seiteVon(g);
        // A PDF for the left side stands beside the window (PDF links, tafel right), not in the sidebar.
        if (g.art === "pdf" && pdfLeiste.da() && seite !== "links") {
            // On the page "Tutor" the PDF is its sidebar beside the whiteboard (0.6, A8), not a window over it.
            pdfLeiste.zeige(g.datei, g.seite, "tutor", g.markiere);
            if (!geteiltRef.current)
                setStelle(null);
            return;
        }
        if (!stelleRef.current && !linksRef.current && document.activeElement instanceof HTMLElement)
            vorher.current = document.activeElement;
        setFehler((f) => ({ ...f, [seite]: null }));
        if (seite === "links")
            return setLinksStelle({ pos, frisch });
        // A new tafel beside a PDF in the window: the PDF goes left, both side by side (0.8.12, L7).
        const s = stelleRef.current;
        if (frisch && g.art === "tafel" && s && verlaufRef.current[s.pos]?.art === "pdf")
            nachLinks(s.pos, s.frisch);
        setStelle({ pos, frisch });
        // A lesson's report waits for its player; anything else is there at once, and an older
        // lesson's wait must not hold it back.
        lektionBis.current = g.art === "lektion" ? Date.now() + LEKTION_WARTEN_MS : 0;
    }
    // What a switch to `g` unmounts: a lesson the view below, and a lesson shown now its player.
    // The left side never holds a lesson and keeps the view mounted, so it unmounts nothing.
    function verliert(g) {
        if (seiteVon(g) === "links")
            return false;
        const jetzt = stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
        // A board switches to the page "Tutor", which unmounts the view.
        const teile = [...(g.art === "lektion" || g.art === "brett" ? [".buehne-inhalt"] : []), ...(jetzt?.art === "lektion" ? [".tutor-fenster"] : [])];
        return verliertText(teile);
    }
    const zeige = (pos) => {
        const g = verlaufRef.current[pos];
        if (g && verliert(g))
            return setFehler((f) => ({ ...f, [seiteVon(g)]: TEXT_ZUERST }));
        oeffne(pos, false);
    };
    function zeigeWartend() {
        const w = wartetRef.current;
        if (!w)
            return;
        // Oldest first, so with one window the newest is what stays.
        const stellen = [w.links?.pos, w.rechts?.pos].filter((p) => p !== undefined).sort((a, b) => a - b);
        if (stellen.some((p) => verlaufRef.current[p] && verliert(verlaufRef.current[p])))
            return setWartet({ ...w, hinweis: TEXT_ZUERST });
        setWartet(null);
        for (const p of stellen)
            oeffne(p, true);
    }
    // The note of a waiting command: Alt+Z shows it, Esc lets it go (it stays in the history).
    useEffect(() => {
        if (!wartet)
            return;
        function onKey(e) {
            const oben = obersterDialog();
            if (oben && !oben.closest("[hidden]") && !buehneRef.current?.contains(oben) && !linksRef.current?.contains(oben))
                return;
            const esc = e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !document.fullscreenElement;
            if (!esc && !istZeigenTaste(e))
                return;
            // An earlier capture listener that prevented default keeps it (voice memo, drag, feedback).
            // Capture also runs before a text field handles Esc; let the field keep it too.
            if (e.defaultPrevented || (esc && istTextfeld(e.target)))
                return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (esc)
                setWartet(null);
            else
                zeigeWartend();
        }
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    }, [!!wartet]);
    // The view stays mounted under the window, so nothing typed there is lost. But its keys must
    // not fire unseen: the hidden lesson takes Esc as "skip", the round of cards 1–4 as a grade,
    // and both log it. So while the window is up, Esc closes it wherever the focus is, and other
    // keys reach only the window, a text field outside it (tutor column) or the app's shortcuts.
    // A lesson in the window unmounts the view (it may be "Lernen" itself, a second player would
    // run the core's timers twice), so its player gets the keys as in "Lernen".
    useEffect(() => {
        if (!offen)
            return;
        const lektion = gezeigt?.art === "lektion";
        const inFenster = (n) => n instanceof Node && (!!buehneRef.current?.contains(n) || !!linksRef.current?.contains(n));
        function onKey(e) {
            const oben = obersterDialog();
            if (oben && !oben.closest("[hidden]") && !inFenster(oben))
                return;
            // The note of a waiting command has these keys first (the same Esc as its own handler).
            const blankesEsc = e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
            if (wartetRef.current && (blankesEsc || istZeigenTaste(e)))
                return;
            // Beside the window the view is on screen: its keys are its own. The handle between the
            // sides takes its arrow keys itself.
            if ((ansichtDaRef.current && !inFenster(e.target)) || e.target === griffRef.current)
                return;
            const seite = seiteDesFokus(e.target);
            const schritt = verlaufSchritt(e);
            if (schritt) {
                e.preventDefault();
                e.stopImmediatePropagation();
                // Through the entries of this side only; the other side stays where it is.
                const s = seite === "links" ? linksStelleRef.current : stelleRef.current;
                if (!s)
                    return;
                // Along the lines of the history, so a run of the same entry is one step.
                const eigene = verlaufZeilen(verlaufRef.current, seiteVon, []).flatMap((z) => (seiteVon(verlaufRef.current[z.pos]) === seite ? [z.pos] : []));
                const hier = eigene.findIndex((p) => p >= s.pos);
                const pos = eigene[Math.min(Math.max(hier + schritt, 0), eigene.length - 1)];
                if (pos !== undefined && pos !== s.pos)
                    zeige(pos);
                return;
            }
            if (e.key === "Escape") {
                if (document.fullscreenElement)
                    return;
                if (lektion) {
                    // The player (skip, its lines) and its dialogs take Esc first; only an unused one closes.
                    setTimeout(() => e.defaultPrevented || schliessen("rechts"));
                    return;
                }
                e.preventDefault();
                e.stopImmediatePropagation();
                schliessen(seite);
                return;
            }
            if (lektion || shellKuerzel(e))
                return;
            const ziel = e.target instanceof Element ? e.target : null;
            if (ziel && (inFenster(ziel) || (istTextfeld(ziel) && !e.altKey)))
                return;
            e.stopImmediatePropagation();
        }
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    }, [gezeigt, links]);
    // Keys in the window reach its own controls (pages of the PDF), then stop before the window
    // object. Not in a lesson: its player listens there.
    function onTaste(e) {
        const lektion = gezeigt?.art === "lektion" && !linksRef.current?.contains(e.target);
        if (!lektion && !shellKuerzel(e))
            e.stopPropagation();
    }
    // The container, not "Schließen": the next space bar must not close the window.
    useEffect(() => {
        if (gezeigt)
            buehneRef.current?.focus();
    }, [gezeigt?.nr]);
    useEffect(() => {
        if (links)
            linksRef.current?.focus();
    }, [links?.nr]);
    useEffect(() => {
        if (offen || !vorher.current)
            return;
        // A lesson unmounted the view, and with it the element: the main area takes the focus then.
        if (vorher.current.isConnected && vorher.current !== document.body)
            vorher.current.focus();
        else
            document.querySelector(".hauptbereich")?.focus();
        vorher.current = null;
    }, [offen]);
    // Floating in the bottom right corner (`--ecke-rechts`, D11) while the window is closed, so every
    // view shows it; in the window's header it stands in the flow.
    const wartende = [wartendLinks, wartendRechts].filter((g) => !!g);
    const hinweisZeile = wartet && wartende.length > 0 && (_jsxs("div", { className: "buehne-hinweis klein", role: "status", children: [_jsxs("span", { children: ["Der Tutor will dir ", wartende.map((g) => `„${name(g)}“`).join(" und "), " zeigen."] }), wartet.hinweis && _jsx("span", { className: "gedaempft", children: wartet.hinweis }), _jsxs("button", { onClick: zeigeWartend, children: ["Zeigen ", _jsx("kbd", { children: "Alt+Z" })] }), _jsxs("button", { className: "verweis", onClick: () => setWartet(null), children: ["Sp\u00E4ter ", _jsx("kbd", { children: "Esc" })] })] }));
    /** One side of the window: its header, its content and the history of its side. */
    function fenster(seite, g, s, ref, oben) {
        const Anzeige = ANZEIGEN[g.art];
        const zu = () => schliessen(seite);
        return (
        // tabIndex: a click anywhere in the window keeps the focus, and with it the keys, there.
        _jsx("div", { className: seite === "links" ? "buehne buehne-links" : "buehne", ref: ref, tabIndex: -1, onKeyDown: onTaste, children: _jsxs("section", { className: "applet-buehne tutor-fenster", "aria-label": seite === "links" ? "Tutor-Fenster links" : "Tutor-Fenster", children: [_jsxs("header", { className: "applet-buehne-kopf", children: [_jsx("h2", { children: name(g) }), oben && hinweisZeile, _jsxs("div", { className: "applet-buehne-knoepfe", children: [oben && (_jsx("button", { "aria-expanded": verlaufOffen, title: "Was der Tutor heute gezeigt hat", onClick: () => {
                                            schreib(VERLAUF_KEY, verlaufOffen ? "zu" : "offen");
                                            setVerlaufOffen(!verlaufOffen);
                                        }, children: "Verlauf" })), oben && g.art !== "lektion" && !paar && (g.art !== "tafel" || !!links) && (_jsx("button", { "aria-pressed": geteilt, title: "Tutor-Fenster neben der Ansicht statt dar\u00FCber", onClick: () => setGeteilt(!geteilt), children: "Nebeneinander" })), _jsxs("button", { onClick: zu, children: ["Schlie\u00DFen", g.art !== "lektion" && _jsx("kbd", { children: "Esc" })] })] })] }), _jsxs("div", { className: "tutor-fenster-rumpf", children: [_jsxs("div", { className: "applet-buehne-flaeche", "data-ruhig": g.art === "pdf" || g.art === "tafel" ? "" : undefined, children: [fehler[seite] && _jsx("p", { className: "fehler", children: fehler[seite] }), _jsx(Anzeige, { g: g, frisch: s.frisch, api: api, seite: seite, onFehler: (f) => setFehler((alt) => ({ ...alt, [seite]: f })), onSchliessen: zu }, g.nr)] }), oben && verlaufOffen && (_jsxs("nav", { className: "tutor-verlauf klein", "aria-label": "Verlauf dieser Stunde", children: [_jsx("ol", { children: verlaufZeilen(verlauf, seiteVon, [stelle?.pos, linksStelle?.pos]).map(({ pos, aktuell }) => {
                                            const v = verlauf[pos];
                                            const l = seiteVon(v) === "links";
                                            return (_jsxs("li", { children: [daneben && (_jsx("abbr", { className: "verlauf-seite", title: l ? "linke Seite" : "rechte Seite", children: l ? "L" : "R" })), _jsx("button", { className: "verweis", "aria-current": aktuell ? "true" : undefined, onClick: () => zeige(pos), children: name(v) })] }, v.nr));
                                        }) }), _jsxs("p", { className: "gedaempft", children: [_jsx("kbd", { children: "Alt+\u2191" }), " ", _jsx("kbd", { children: "Alt+\u2193" })] })] }))] })] }) }));
    }
    return (_jsxs("div", { className: daneben ? "buehne-rahmen geteilt" : "buehne-rahmen", ref: rahmenRef, style: { "--buehne-rechts": `${rechtsBreite}%` }, children: [!offen && hinweisZeile, !lektionRechts && (_jsx("div", { className: "buehne-inhalt", hidden: (!!gezeigt && !daneben) || !!links, children: children })), links && linksStelle && fenster("links", links, linksStelle, linksRef, !gezeigt), daneben && _jsx("div", { className: "buehne-ziehgriff", ref: griffRef, "aria-label": "Breite der beiden Seiten anpassen", title: "Ziehen, Doppelklick: halbe-halbe", ...griff }), gezeigt && stelle && fenster("rechts", gezeigt, stelle, buehneRef, true)] }));
}
