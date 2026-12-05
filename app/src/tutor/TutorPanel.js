import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { schreibtZeile } from "./woerter";
import { AppletRahmen } from "../applet/AppletRahmen";
import { chat } from "../brett/chat";
import { parseMeta } from "../applet/protokoll";
import { istTutorTaste } from "../layout/tastatur";
import { tauriLernApi } from "../lernen/api";
import { useFarbschema } from "../lernen/farbschema";
import { ModellZeile } from "./ModellZeile";
import { TutorAntwort } from "./TutorAntwort";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { LiveKnopf, VorlesenKnopf } from "../sprache/LeisteKnoepfe";
import { KartenStimmeSymbol } from "../wiederholen/KartenStimmeKnopf";
import { MeldungsPlatz } from "../sprache/meldung";
import { SCHILD } from "./frei/HansLeiste";
import { BudgetLink, zeitraumText } from "./gefuehrt/BudgetLink";
import "./tutor.css";
/**
 * What an applet the tutor offered may show: the same mask as the lesson's applet, and locked
 * while a bet of the step is open or measuring, so no value can be read off before the bet.
 */
export function appletSchutz(sperre, ausblenden, schritt) {
    const wette = schritt?.wette ?? null;
    return { sperre: sperre || (wette !== null && wette.stand.stand !== "fertig"), ausblenden };
}
/** Keeps a component in sync with the panel's controller. */
export function useTutor(steuerung) {
    return useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
}
/**
 * The tutor next to the lesson (docs/PLAN.md §4: a panel, not a place of its own), as a chat in
 * the bar on the right. Grey with one calm sentence when there is no key or budget; the lesson
 * goes on either way.
 */
export function TutorPanel({ steuerung, sitzung, stufe, hinweisMoeglich, onHinweis, schritt, sperre, ausblenden, lernApi = tauriLernApi, onOeffne, }) {
    const z = useTutor(steuerung);
    const feld = useRef(null);
    const schutz = appletSchutz(sperre, ausblenden, schritt);
    useEffect(() => {
        void steuerung.neueLektion();
    }, [steuerung, sitzung]);
    // An offer belongs to the step it was made in.
    useEffect(() => steuerung.schrittGewechselt(), [steuerung, schritt?.id]);
    useEffect(() => steuerung.hinweiseGeaendert(), [steuerung, schritt?.hinweise.length]);
    const oeffne = useRef(onOeffne);
    oeffne.current = onOeffne;
    useEffect(() => {
        function onKey(e) {
            if (e.defaultPrevented || !istTutorTaste(e))
                return;
            e.preventDefault();
            if (oeffne.current?.() !== false)
                feld.current?.focus();
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    return (_jsx(TutorAnsicht, { z: z, hinweisMoeglich: hinweisMoeglich, feld: feld, onFrage: (t) => steuerung.frage(t), 
        // The offer goes once the lesson really opened a hint (see `hinweiseGeaendert`), so it
        // stays when the action fails.
        onHinweis: onHinweis, onApplet: () => steuerung.oeffneApplet(), onAppletZu: () => steuerung.schliesseApplet(), applet: z.applet && (_jsx(TutorApplet, { eintrag: z.applet, stufe: stufe, api: lernApi, sperre: schutz.sperre, ausblenden: schutz.ausblenden }, z.applet.key)) }));
}
/** The panel as drawn from a state; separate so it renders in tests without a shell. */
export function TutorAnsicht({ z, hinweisMoeglich, feld, onFrage, onHinweis, onApplet, onAppletZu, applet, }) {
    const [eingabe, setEingabe] = useState("");
    const eigenesFeld = useRef(null);
    const eingabeFeld = feld ?? eigenesFeld;
    const stand = z.stand;
    const bereit = !!stand?.bereit;
    const laeuft = z.frage !== null;
    const hinweis = z.angebot?.hinweis ?? null;
    const gespraech = useRef(null);
    const [meldungsPlatz, setMeldungsPlatz] = useState(null);
    // The sign of the tutor bar (`schildVon`), the voice first: in the live mode he sees when he can talk.
    const stimme = useSyncExternalStore(chat.abonniere, chat.zustand, chat.zustand).stimme;
    const schild = !bereit ? null : (stimme ?? (laeuft ? (z.live ? "schreibt" : "denkt") : null));
    // The newest answer stays in view.
    useEffect(() => {
        const ol = gespraech.current;
        if (ol)
            ol.scrollTop = ol.scrollHeight;
    }, [stand?.verlauf.length, z.frage, z.live]);
    async function schicke() {
        const t = eingabe;
        if (!t.trim())
            return;
        setEingabe("");
        // A refused question keeps its text, so nothing typed is lost.
        if (!(await onFrage(t)))
            setEingabe((jetzt) => jetzt || t);
    }
    return (_jsxs("section", { className: bereit ? "tutor" : "tutor grau", "aria-label": "Tutor", children: [_jsx("h2", { className: "tutor-kopf", children: "Tutor" }), !stand && _jsx("p", { className: "gedaempft", children: "Tutor l\u00E4dt \u2026" }), stand && !bereit && (_jsxs("p", { className: "tutor-grund gedaempft", role: "status", children: [stand.grund, stand.budget && stand.budget.rest_usd <= 0 && (_jsx("span", { className: "mono", children: ` (${stand.budget.ausgegeben_usd.toFixed(2)} $ von ${stand.budget.budget_usd.toFixed(2)} $${zeitraumText(stand.budget.zeitraum)})` })), " ", stand.budget && stand.budget.rest_usd <= 0 && _jsx(BudgetLink, {})] })), stand && stand.verlauf.length + (laeuft ? 1 : 0) > 0 && (_jsxs("ol", { className: "tutor-verlauf", ref: gespraech, children: [stand.verlauf.map((a, i) => (_jsxs("li", { children: [_jsx("p", { className: "tutor-frage", children: a.frage }), _jsx(TutorAntwort, { text: a.antwort })] }, i))), laeuft && (_jsxs("li", { "aria-live": "polite", "aria-busy": "true", children: [_jsx("p", { className: "tutor-frage", children: z.frage }), z.live ? _jsx(TutorAntwort, { text: z.live }) : _jsx("p", { className: "gedaempft", children: "\u2026" }), z.live && _jsx("p", { className: "gedaempft klein", children: schreibtZeile(z.live) })] })), !laeuft && _jsx(ModellZeile, { meldung: z.meldung })] })), !laeuft && (hinweis !== null || z.angebot?.applet) && (_jsxs("div", { className: "tutor-angebot", children: [hinweis !== null && hinweisMoeglich && _jsx("button", { onClick: onHinweis, children: "N\u00E4chsten Hinweis \u00F6ffnen" }), z.angebot?.applet && !z.applet && (_jsx("button", { onClick: onApplet, children: `Applet zeigen: ${z.angebot.applet.titel}` }))] })), z.applet && (_jsxs("div", { className: "tutor-applet", children: [applet, _jsx("button", { className: "tutor-zu", onClick: onAppletZu, children: "Applet schlie\u00DFen" })] })), schild && _jsx("span", { className: `hans-schild z-${schild}`, children: SCHILD[schild] }), z.zeile && (_jsx("p", { className: "gedaempft tutor-zeile", role: "status", children: z.zeile })), _jsx("div", { className: "tutor-meldung", ref: setMeldungsPlatz }), _jsx(MeldungsPlatz, { value: meldungsPlatz, children: _jsxs("form", { className: "tutor-eingabe", onSubmit: (e) => {
                        e.preventDefault();
                        void schicke();
                    }, children: [_jsx("input", { ref: eingabeFeld, type: "text", value: eingabe, disabled: !bereit || laeuft, "aria-label": "Frage an den Tutor", placeholder: bereit ? "Kurz nachfragen (Alt+T)" : "", "data-entwurf": "", onChange: (e) => setEingabe(e.target.value), onKeyDown: (e) => {
                                if (e.key === "Escape")
                                    e.currentTarget.blur();
                            } }), _jsx(FeldDiktat, { feld: eingabeFeld, wert: eingabe, onWert: setEingabe, deaktiviert: !bereit || laeuft }), _jsx(LiveKnopf, { bereit: bereit }), _jsx(KartenStimmeSymbol, {}), _jsx(VorlesenKnopf, {})] }) })] }));
}
/** An applet the tutor offered, from the vault's catalog, under the lesson's mask and bet lock. */
export function TutorApplet({ eintrag, stufe, api = tauriLernApi, sperre = false, ausblenden = [], }) {
    const farbschema = useFarbschema();
    const [lage, setLage] = useState({ art: "laedt" });
    useEffect(() => {
        let aktuell = true;
        api.applet(eintrag.key).then((d) => aktuell && setLage(d ? { art: "da", quelle: { meta: parseMeta(d.meta), codeUrl: api.codeUrl(d.code) } } : { art: "fehlt" }), () => aktuell && setLage({ art: "fehlt" }));
        return () => {
            aktuell = false;
        };
    }, [api, eintrag.key]);
    if (lage.art === "laedt")
        return _jsx("p", { className: "gedaempft", children: "Applet l\u00E4dt \u2026" });
    if (lage.art === "fehlt")
        return _jsx("p", { className: "gedaempft", children: "Das Applet lie\u00DF sich nicht laden." });
    return (_jsx(AppletRahmen, { applet: lage.quelle, stufe: stufe, farbschema: farbschema, sperre: sperre, ausblenden: ausblenden }));
}
