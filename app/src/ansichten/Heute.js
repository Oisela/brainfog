import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { faecherBereit, faecherUebersicht, heuteLaden, } from "../api";
import { tauriEingangApi } from "../eingang/api";
import { useUhr } from "../heute-himmel/bewegung";
import { grussText, stundeVon } from "../heute-himmel/szene";
import { TESTVAULT_TAG_EVENT, TESTVAULT_TAG_KEY } from "../layout/TestvaultRahmen";
import { useVault } from "../vault";
import { tauriWiederholenApi } from "../wiederholen/api";
import { BisMorgen, Checkout } from "../tag/Checkout";
import { Checkin } from "../tag/Checkin";
import { HomeHeute } from "../tag/Home";
import { PlanSeite } from "../tag/Plan";
import "./heute.css";
const TAGE = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MONATE = [
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
];
function heuteText(d) {
    return `${TAGE[d.getDay()]}, ${d.getDate()}. ${MONATE[d.getMonth()]}`;
}
/**
 * Home, tab "Heute" (0.8.20, S2): check-in while due, then Dein Tag, deadlines, this week and all
 * exams on one page; "Schluss für heute" leads to the check-out and the rest until tomorrow.
 */
export function Heute() {
    const { vault } = useVault();
    const [daten, setDaten] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [heute, setHeute] = useState(null);
    const [bereit, setBereit] = useState({});
    const [karten, setKarten] = useState(0);
    const [vorschlaege, setVorschlaege] = useState(0);
    const [abendOffen, setAbendOffen] = useState(false);
    // Calm "Bis morgen" screen only right after finishing Check-out; restarting the app lets you back in (4. 12.).
    const [inRuhe, setInRuhe] = useState(false);
    const [reiter, setReiter] = useState("heute");
    // Test-vault preview trigger from TestvaultRahmen: lets the user open Check-in / Check-out anytime.
    const liesTestTag = () => {
        if (!vault.test)
            return null;
        try {
            const v = sessionStorage.getItem(TESTVAULT_TAG_KEY);
            return v === "checkin" || v === "checkout" ? v : null;
        }
        catch {
            return null;
        }
    };
    const [testTag, setTestTag] = useState(() => ({
        art: liesTestTag(),
        seq: 0,
    }));
    const schliesseTestTag = () => {
        try {
            sessionStorage.removeItem(TESTVAULT_TAG_KEY);
        }
        catch {
            // Ignore without sessionStorage.
        }
        setTestTag((alt) => ({ art: null, seq: alt.seq + 1 }));
    };
    useEffect(() => {
        if (!vault.test)
            return;
        const onTag = () => setTestTag((alt) => ({ art: liesTestTag(), seq: alt.seq + 1 }));
        window.addEventListener(TESTVAULT_TAG_EVENT, onTag);
        return () => window.removeEventListener(TESTVAULT_TAG_EVENT, onTag);
    }, [vault.test]);
    const uhr = useUhr();
    const uhrStunde = stundeVon(uhr);
    useEffect(() => {
        let aktuell = true;
        setAbendOffen(false);
        setInRuhe(false);
        faecherUebersicht().then((u) => aktuell && setDaten(u), (e) => aktuell && setFehler(String(e)));
        heuteLaden().then((h) => aktuell && setHeute(h), () => { });
        faecherBereit().then((b) => aktuell && setBereit(b), () => { });
        tauriWiederholenApi.heute().then((r) => aktuell && setKarten(r.karten.length), () => { });
        tauriEingangApi.stand().then((s) => aktuell && setVorschlaege(s.vorschlaege.length), () => { });
        return () => {
            aktuell = false;
        };
    }, [vault.root]);
    const zeigeSchlussKnopf = Boolean(daten) && !fehler && !inRuhe && !abendOffen;
    const seite = (inhalt) => (_jsxs("section", { className: "ansicht heute", children: [_jsxs("header", { className: "heute-kopf", children: [_jsxs("div", { className: "heute-kopf-zeile", children: [_jsxs("div", { children: [_jsx("p", { className: "heute-tag gedaempft", children: heuteText(uhr) }), _jsx("h1", { children: grussText(uhrStunde) })] }), zeigeSchlussKnopf && (_jsxs("button", { type: "button", className: "heute-schluss-knopf mit-symbol", "data-testid": "schluss-fuer-heute", onClick: () => setAbendOffen(true), children: [_jsxs("svg", { className: "symbol", viewBox: "0 0 24 24", width: 16, height: 16, fill: "none", stroke: "currentColor", strokeWidth: "1.7", strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", children: [_jsx("path", { d: "M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5Z" }), _jsx("path", { d: "M16 4v2.5M14.75 5.25h2.5", strokeWidth: "1.5" }), _jsx("circle", { cx: "19.5", cy: "8.5", r: "0.8", fill: "currentColor", stroke: "none" })] }), "Schluss f\u00FCr heute"] }))] }), _jsx("div", { className: "fach-reiter home-reiter", role: "tablist", "aria-label": "Home", children: ["heute", "plan"].map((r) => (_jsx("button", { type: "button", role: "tab", "data-testid": `reiter-${r}`, "aria-selected": reiter === r, onClick: () => setReiter(r), children: r === "heute" ? "Geplant" : "Warum so" }, r))) })] }), inhalt] }));
    if (fehler)
        return seite(_jsxs("p", { className: "fehler", children: ["Die Cortexe konnten nicht gelesen werden: ", fehler] }));
    if (!daten)
        return seite(_jsx("p", { className: "gedaempft", children: "Dein Stand wird gelesen \u2026" }));
    // Test-vault shortcuts open Check-in or Check-out regardless of whether today's already ran.
    if (testTag.art === "checkin") {
        return (_jsx(Checkin, { datum: heuteText(uhr), faecher: daten.faecher, onFertig: () => {
                schliesseTestTag();
                setInRuhe(false);
                void heuteLaden().then(setHeute, () => { });
            } }, testTag.seq));
    }
    if (testTag.art === "checkout") {
        return (_jsx(Checkout, { datum: heuteText(uhr), faecher: daten.faecher, onAbbrechen: schliesseTestTag, onFertig: () => {
                schliesseTestTag();
                setInRuhe(true);
            } }, testTag.seq));
    }
    // Check-in, check-out and the rest after it stand on their own sheet, without Home's header.
    if (inRuhe)
        return _jsx(BisMorgen, { onWeiter: () => setInRuhe(false) });
    if (abendOffen) {
        return (_jsx(Checkout, { datum: heuteText(uhr), faecher: daten.faecher, onAbbrechen: () => setAbendOffen(false), onFertig: () => {
                setAbendOffen(false);
                setInRuhe(true);
            } }));
    }
    if (heute?.checkin_faellig) {
        return (_jsx(Checkin, { datum: heuteText(uhr), faecher: daten.faecher, 
            // Read anew: the core now holds the chosen day.
            onFertig: () => void heuteLaden().then(setHeute, () => { }) }));
    }
    if (reiter === "plan")
        return seite(_jsx(PlanSeite, { faecher: daten.faecher, fristen: heute?.fristen ?? [], bereit: bereit }));
    if (!heute)
        return seite(_jsx("p", { className: "gedaempft", children: "Dein Stand wird gelesen \u2026" }));
    return seite(_jsx(HomeHeute, { heute: heute, faecher: daten.faecher, bereit: bereit, karten: karten, vorschlaege: vorschlaege, onPlan: () => setReiter("plan"), onGeaendert: async () => setHeute(await heuteLaden()) }));
}
