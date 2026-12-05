import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { lektionFenster, useLektionImChat, vorbereitungZurueck } from "../brett/lektion";
import { StartFenster } from "../brett/StartFenster";
import { Buehne } from "../buehne/Buehne";
import { bauSeiteAusHash } from "../bau/seiten";
import { seiteAusHash } from "../einstellungen/seiten";
import { FeedbackOverlay } from "../feedback/FeedbackOverlay";
import { loescheLektionKontext, setzeKontext } from "../feedback/kontext";
import { textAbgleich } from "../pdfquellen/abgleich";
import { PausenUhr } from "../pomodoro/PausenUhr";
import { VaultContext } from "../vault";
import { ORTE, ortVon, titelVon } from "./ansichten";
import { NavigationKontext, NotizNavigationKontext, } from "./navigation";
import { notizBestand } from "../notizen/bestand";
import { notizWechsler, Schnellwechsler } from "../notizen/Schnellwechsler";
import { notizTabs } from "../notizen/tabs";
import { GedankeLeiste } from "../sprache/GedankeLeiste";
import { HansLeiste } from "../tutor/frei/HansLeiste";
import UpdateHinweis from "../update/UpdateHinweis";
import { AblageReihe, Kopfzeile } from "./Kopfzeile";
import { TESTVAULT_TAG_EVENT } from "./TestvaultRahmen";
import { aktionFuer, wendeAn } from "./tastatur";
/**
 * The workshop place the address names (`#einstellungen/<seite>`, `#bau/<seite>` or an old
 * settings address of a Bau page), a link or a start with it.
 */
function ortAusHash() {
    if (typeof location === "undefined")
        return null;
    if (seiteAusHash(location.hash))
        return "einstellungen";
    return bauSeiteAusHash(location.hash) ? "bau" : null;
}
function startZustand(start) {
    return {
        // The app opens at Home (v0.8.7, A1); only a link to a workshop page wins.
        ansicht: ortAusHash() ?? start,
        fokus: false,
        feedback: false,
    };
}
export function Shell({ inhalt, start = "heute" }) {
    const [z, setZ] = useState(() => startZustand(start));
    const zRef = useRef(z);
    zRef.current = z;
    const hauptRef = useRef(null);
    const fokusKnopfRef = useRef(null);
    const warFokus = useRef(false);
    // A topic clicked in "Fächer"; it only applies to the "Lernen" view it opened.
    const [lernZiel, setLernZiel] = useState(null);
    const [fachZiel, setFachZiel] = useState(null);
    const [notizZiel, setNotizZiel] = useState(null);
    const [knotenZiel, setKnotenZiel] = useState(null);
    const [leistenKlick, setLeistenKlick] = useState(0);
    const [fachOffen, setFachOffen] = useState(null);
    const vaultRoot = useContext(VaultContext)?.vault.root;
    const notizNavigation = useMemo(() => ({
        notizZiel,
        oeffneNotiz: (id) => {
            // From outside the notes, a tab of its own: what was open there stays.
            notizTabs.oeffne(id, true);
            setNotizZiel(id);
            setZ((s) => ({ ...s, ansicht: "notizen" }));
        },
    }), [notizZiel]);
    const navigation = useMemo(() => ({
        lernZiel,
        lernpfad: (ziel) => {
            setLernZiel(ziel);
            setZ((s) => ({ ...s, ansicht: "lernen" }));
        },
        alleLektionen: () => setLernZiel(null),
        fachZiel,
        oeffneFach: (ziel) => {
            setFachZiel(ziel);
            setZ((s) => ({ ...s, ansicht: "faecher" }));
        },
        meldeFachOffen: setFachOffen,
        knotenZiel,
        oeffneKnoten: (id) => {
            setKnotenZiel(id);
            setZ((s) => ({ ...s, ansicht: "gehirn" }));
        },
        geheZu: (ansicht) => setZ((s) => ({ ...s, ansicht })),
        leisteNurSymbole: true,
        leistenKlick,
    }), [lernZiel, fachZiel, knotenZiel, leistenKlick]);
    // Started in the chat from any view (0.7, A9): open the lesson window on the Tutor page.
    useLektionImChat(() => setZ((s) => (s.ansicht === "tutor" ? s : { ...s, ansicht: "tutor" })));
    // VH1: a preparation that ran or got ready before a reload or a restart comes back in the header.
    useEffect(() => void vorbereitungZurueck(), []);
    // LP1: the lesson window brought back (from the header or by an error) shows on the Tutor page.
    useEffect(() => lektionFenster.abonniere(() => {
        const wo = lektionFenster.gezeigt();
        if (wo && !wo.uebung)
            setZ((s) => (s.ansicht === "tutor" ? s : { ...s, ansicht: "tutor" }));
    }), []);
    // The tree of notes shows every subject as a folder. The order comes from the core; read again
    // when the view changes, because a priority may have moved it.
    useEffect(() => {
        void notizBestand.ladeFaecher();
    }, [z.ansicht, fachOffen?.fach]);
    // The text of the PDF folders for the search, in the background; again now and then, since new
    // sheets come into the drive folder while the app is open.
    useEffect(() => {
        if (!vaultRoot)
            return;
        void textAbgleich.starte();
        const uhr = setInterval(() => void textAbgleich.starte(), 30 * 60_000);
        return () => {
            clearInterval(uhr);
            textAbgleich.stoppe();
        };
    }, [vaultRoot]);
    useEffect(() => {
        if (z.ansicht !== "lernen")
            setLernZiel(null);
        if (z.ansicht !== "faecher")
            setFachZiel(null);
        if (z.ansicht !== "notizen")
            setNotizZiel(null);
        if (z.ansicht !== "gehirn")
            setKnotenZiel(null);
    }, [z.ansicht]);
    // Feedback carries the view automatically. Lesson fields of the old view must not leak
    // into the new one. A layout effect runs before the passive effects of the new view,
    // so a lesson player mounting now can still set its own fields afterwards.
    useLayoutEffect(() => {
        loescheLektionKontext();
        setzeKontext({ ansicht: z.ansicht });
    }, [z.ansicht]);
    // Removing the button that had focus would drop it to <body>; move it explicitly.
    useEffect(() => {
        if (z.fokus)
            hauptRef.current?.focus();
        else if (warFokus.current)
            fokusKnopfRef.current?.focus();
        warFokus.current = z.fokus;
    }, [z.fokus]);
    useEffect(() => {
        function onKey(e) {
            // A view that consumed the key (e.g. Esc in a text field) has the last word.
            // Held keys would toggle focus mode back and forth.
            if (e.defaultPrevented || e.repeat)
                return;
            const aktion = aktionFuer(e);
            if (!aktion)
                return;
            const neu = wendeAn(aktion, zRef.current);
            if (!neu)
                return;
            e.preventDefault();
            if (aktion.art === "wechsler")
                notizWechsler.oeffne();
            else
                setZ(neu);
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    // Setting `location.hash` to a settings or Bau page opens that place; which page is shown is up
    // to the view (`ansichten/Einstellungen`, `bau/Bau`). The app itself changes the hash only
    // with `history.replaceState`, which fires no `hashchange`, so this never loops.
    useEffect(() => {
        function onHash() {
            const ort = ortAusHash();
            if (ort)
                setZ((s) => (s.ansicht === ort ? s : { ...s, ansicht: ort }));
        }
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);
    useEffect(() => {
        const zumTag = () => setZ((s) => (s.ansicht === "heute" ? s : { ...s, ansicht: "heute" }));
        window.addEventListener(TESTVAULT_TAG_EVENT, zumTag);
        return () => window.removeEventListener(TESTVAULT_TAG_EVENT, zumTag);
    }, []);
    const lernort = ORTE.find((o) => o.id === ortVon(z.ansicht))?.bereich === "lernen";
    const waehle = (id) => {
        setFachZiel(null);
        setLeistenKlick((n) => n + 1);
        setZ((s) => ({ ...s, ansicht: id }));
    };
    return (_jsxs("div", { className: z.fokus ? "shell fokus" : "shell", "data-ansicht": z.ansicht, "data-ort": ortVon(z.ansicht), children: [!z.fokus && (_jsx(Kopfzeile, { aktiv: z.ansicht, onWaehle: waehle, onFokus: () => setZ((s) => ({ ...s, fokus: true })), fokusKnopf: fokusKnopfRef })), _jsxs("main", { className: "hauptbereich", "aria-label": titelVon(z.ansicht), ref: hauptRef, tabIndex: -1, children: [z.fokus && (_jsx("button", { className: "fokus-ende", onClick: () => setZ((s) => ({ ...s, fokus: false })), title: "Fokus beenden (Esc)", children: "Esc" })), !z.fokus && _jsx(AblageReihe, { aktiv: z.ansicht, onWaehle: waehle }), _jsx(NavigationKontext.Provider, { value: navigation, children: _jsx(NotizNavigationKontext.Provider, { value: notizNavigation, children: _jsx(Buehne, { ansicht: z.ansicht, children: inhalt(z.ansicht) }) }) })] }), lernort && z.ansicht !== "tafel" && z.ansicht !== "schreiben" && !z.fokus && (_jsx(NavigationKontext.Provider, { value: navigation, children: _jsx(HansLeiste, { ansicht: z.ansicht, fach: fachOffen?.fach ?? null, blatt: fachZiel?.blatt ?? null }) })), _jsx(NavigationKontext.Provider, { value: navigation, children: _jsx(StartFenster, {}) }), !z.fokus && _jsx(UpdateHinweis, {}), _jsx(FeedbackOverlay, { offen: z.feedback, onOeffne: () => setZ((s) => ({ ...s, feedback: true })), onSchliesse: () => setZ((s) => ({ ...s, feedback: false })), fallbackFokus: () => hauptRef.current }), _jsx(GedankeLeiste, { onOeffne: notizNavigation.oeffneNotiz }), _jsx(Schnellwechsler, { onOeffne: (id, neu) => {
                    notizTabs.oeffne(id, neu);
                    setZ((s) => ({ ...s, ansicht: "notizen" }));
                } }), _jsx(PausenUhr, { gesperrt: z.feedback })] }));
}
