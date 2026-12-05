import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { lektionFenster } from "../../brett/lektion";
import { lies, loesche, schreib } from "../../einstellungen/speicher";
import { useNavigation } from "../../layout/navigation";
import { useLernt } from "../../pomodoro/lernt";
import { tauriGefuehrtApi } from "./api";
import { artVon, SITZUNGSARTEN } from "./arten";
import { AUFWAND_TEXT } from "./aufwand";
import { BudgetLink, zeitraumText } from "./BudgetLink";
import { InfoKnopf } from "./InfoKnopf";
import { useTutorStartZeigen } from "../frei/belegt";
import { sitzungswahl } from "../sitzungswahl";
import { FreiPanel } from "../frei/FreiPanel";
import { freiSteuerung } from "../frei/steuerung";
import { TutorSeite } from "../TutorSeite";
import { Sitzung } from "./Sitzung";
import { filtereSitzungen, GefuehrtSteuerung, kosten, lernpfade } from "./steuerung";
import { gemerkteWahl, merkeWahl } from "./wahl";
import { NEUESTE, quellenAngebot } from "./quellen-angebot";
import "../../lernen/lernen.css";
import "./gefuehrt.css";
/** The open session on this device, so a look at another view does not close it. */
const OFFEN_KEY = "lern.tutorSitzung";
/** The start stays calm: the rest is one search away. */
const MAX_ZEILEN = 5;
function datum(t) {
    const [j, m, d] = t.slice(0, 10).split("-");
    return d && m && j ? `${d}.${m}.${j}` : "";
}
/** "Tutor": one centred column. A free chat, with the guided sessions a click away before it starts. */
export function MitTutor({ api = tauriGefuehrtApi }) {
    const steuerung = useMemo(() => new GefuehrtSteuerung(api), [api]);
    const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
    const frei = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
    const wahl = useSyncExternalStore(sitzungswahl.abonniere, sitzungswahl.zustand, sitzungswahl.zustand);
    const { lernpfad, leistenKlick } = useNavigation();
    useLernt(!!z.ansicht, z.ansicht);
    useEffect(() => {
        void steuerung.lade();
        // Opening calls no model, even if a turn is due.
        const offen = lies(OFFEN_KEY);
        if (offen)
            void steuerung.oeffneGemerkte(offen).then((ok) => ok || loesche(OFFEN_KEY));
    }, [steuerung]);
    const offen = z.ansicht?.id ?? null;
    useEffect(() => {
        if (offen)
            schreib(OFFEN_KEY, offen);
    }, [offen]);
    function zurStartseite() {
        loesche(OFFEN_KEY);
        sitzungswahl.setze(null);
        void steuerung.schliesse();
    }
    // The lesson window lives on the whiteboard (0.7, A5): "Lektion daraus" from a file leaves an open
    // session or the choice of sessions, else the window would open unseen and only show up later.
    const lektion = useSyncExternalStore(lektionFenster.abonniere, lektionFenster.zustand);
    useEffect(() => {
        if (lektion && (offen || wahl))
            zurStartseite();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lektion, offen, wahl]);
    // A click on the sidebar entry of the current view returns it to its start.
    const klick = useRef(leistenKlick);
    useEffect(() => {
        if (klick.current !== leistenKlick) {
            klick.current = leistenKlick;
            zurStartseite();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [leistenKlick]);
    if (z.ansicht)
        return _jsx(Sitzung, { steuerung: steuerung, z: z, ansicht: z.ansicht, onZurueck: zurStartseite });
    // The page is the whiteboard (0.6); `/sitzung…` still opens the kinds of session and the earlier chats.
    if (!wahl)
        return _jsx(TutorSeite, {});
    return (_jsx(Einstieg, { z: z, onWunsch: (w) => void steuerung.pruefe(w), onStart: (w, inhalte) => void steuerung.starte(w, inhalte), onAngebotZu: () => steuerung.angebotZu(), onLernpfad: (t) => lernpfad(t.thema ? { thema: t.thema, titel: t.thema_titel ?? t.titel } : { thema: "", titel: t.titel, lektion: t.lektion }), onOeffne: (id) => void steuerung.oeffne(id), onChat: (id) => void freiSteuerung.oeffnen(id), onChatLoeschen: (id) => void freiSteuerung.loeschen(id).then(() => steuerung.lade()), imGespraech: (frei.stand?.verlauf.length ?? 0) > 0 || frei.frage !== null, onNeu: () => void freiSteuerung.leeren().then(() => steuerung.lade()), frei: _jsx(FreiPanel, { steuerung: freiSteuerung }), onZu: () => sitzungswahl.setze(null), modusStart: wahl && wahl !== "alle" ? wahl : null }));
}
/** The start, drawn from a state; separate so it renders in tests without a shell. */
export function Einstieg({ z, onWunsch, onStart, onAngebotZu, onLernpfad, onOeffne, onChat, onChatLoeschen, frei, imGespraech = false, onNeu, modusStart = null, onZu, }) {
    const stand = z.stand;
    // Before a chat or a session the start card comes up from Hans' bar (UI-G-3).
    useTutorStartZeigen(!imGespraech);
    return (_jsxs("section", { className: imGespraech ? "ansicht gefuehrt tutor-start im-gespraech" : "ansicht gefuehrt tutor-start", "aria-labelledby": "gefuehrt-titel", children: [_jsxs("div", { className: "tutor-start-kopf", children: [_jsx("h1", { id: "gefuehrt-titel", children: "Tutor" }), imGespraech ? _jsx("button", { onClick: onNeu, children: "+ Neuer Chat" }) : onZu && _jsx("button", { onClick: onZu, children: "Schlie\u00DFen" })] }), frei, !stand && !z.zeile && _jsx("p", { className: "gedaempft", children: "Tutor l\u00E4dt \u2026" }), stand && !imGespraech && _jsx(Wunschfeld, { stand: stand, start: modusStart, onWunsch: onWunsch }, modusStart ?? ""), z.liest && (_jsx("p", { className: "gedaempft klein", role: "status", children: "Die PDF wird gelesen, das passiert nur beim ersten Mal und kostet nichts." })), z.zeile && (_jsx("p", { className: "fehler klein", role: "alert", children: z.zeile })), z.angebot && _jsx(Angebot, { ...z.angebot, onStart: onStart, onZu: onAngebotZu, onLernpfad: onLernpfad }), stand && !imGespraech && _jsx(Fruehere, { stand: stand, onOeffne: onOeffne, onChat: onChat, onChatLoeschen: onChatLoeschen })] }));
}
function Wunschfeld({ stand, start, onWunsch }) {
    const [thema, setThema] = useState("");
    const [modus, setModus] = useState(start);
    const [wahl, setWahl] = useState(() => gemerkteWahl(stand));
    const [quelleDatei, setQuelleDatei] = useState("");
    const [quellSuche, setQuellSuche] = useState("");
    const { modell, aufwand } = wahl;
    const angebot = quellenAngebot(stand.quellen, quellSuche);
    const quelle = angebot.find((q) => q.datei === quelleDatei) ?? angebot[0] ?? null;
    // The last choice stays the default on this device.
    function waehle(neu) {
        setWahl(neu);
        merkeWahl(neu);
    }
    function abschicken(e) {
        e.preventDefault();
        if (!modus)
            return;
        onWunsch({ thema, modus, modell, aufwand, quelle: modus === "quelle" ? quelle : null });
    }
    const startbar = stand.bereit && !!thema.trim() && (modus !== "quelle" || quelle !== null);
    return (_jsxs("form", { className: "stapel gefuehrt-wunsch", onSubmit: abschicken, children: [_jsx("div", { className: "gefuehrt-arten", role: "group", "aria-label": "Sitzungsart", children: SITZUNGSARTEN.map((a) => (_jsxs("span", { className: "gefuehrt-art", children: [_jsx("button", { type: "button", className: modus === a.modus ? "primaer" : undefined, "aria-pressed": modus === a.modus, onClick: () => setModus(modus === a.modus ? null : a.modus), children: a.name }), _jsx(InfoKnopf, { name: a.name, text: a.info })] }, a.modus))) }), modus && (_jsxs("div", { className: "karte stapel", children: [modus === "quelle" && (_jsxs("label", { className: "klein gedaempft stapel", children: [_jsx("span", { children: "Quelle" }), stand.quellen.length > NEUESTE && (_jsx("input", { type: "search", "aria-label": "Quelle suchen", placeholder: "Quelle suchen (Name oder Ordner)", value: quellSuche, onChange: (e) => setQuellSuche(e.target.value) })), quellSuche.trim() && angebot.length === 0 ? (_jsxs("span", { role: "status", children: ["Keine PDF passt zu \u201E", quellSuche.trim(), "\u201C."] })) : stand.quellen.length > 0 ? (_jsx("select", { "aria-label": "Quelle", value: quelle?.datei ?? "", onChange: (e) => setQuelleDatei(e.target.value), children: angebot.map((q) => (_jsx("option", { value: q.datei, children: q.mit_text || !q.seiten ? q.titel : `${q.titel} (${q.seiten} Seiten)` }, q.datei))) })) : (_jsx("span", { children: "Noch keine PDF gefunden. W\u00E4hle unter Einstellungen \u203A Dateien einen Vault oder lege sie nach quellen/dateien/ im Vault." }))] })), _jsx("label", { className: "etikett", htmlFor: "gefuehrt-thema", children: artVon(modus).frage }), _jsx("input", { id: "gefuehrt-thema", type: "text", value: thema, placeholder: artVon(modus).platzhalter, onChange: (e) => setThema(e.target.value) }), _jsxs("div", { className: "gefuehrt-wahl", children: [_jsxs("label", { className: "klein gedaempft", children: ["Modell", " ", _jsx("select", { value: modell, onChange: (e) => waehle({ ...wahl, modell: e.target.value }), children: stand.modelle.map((m) => (_jsx("option", { value: m.id, children: `${m.name} (${m.hinweis})` }, m.id))) })] }), _jsxs("label", { className: "klein gedaempft", children: ["Aufwand", " ", _jsx("select", { value: aufwand, onChange: (e) => waehle({ ...wahl, aufwand: e.target.value }), children: stand.aufwaende.map((a) => (_jsx("option", { value: a, children: AUFWAND_TEXT[a] ?? a }, a))) })] }), _jsx("button", { type: "submit", className: "primaer", disabled: !startbar, children: "Los" })] })] })), stand.budget && (_jsxs("p", { className: "gefuehrt-budget klein gedaempft", children: [_jsx("span", { children: `${kosten(stand.budget.ausgegeben_usd)} von ${kosten(stand.budget.budget_usd)} Budget${zeitraumText(stand.budget.zeitraum)} ausgegeben` }), _jsx(BudgetLink, {})] }))] }));
}
/** Before anything is paid: what the vault already has on the topic. */
function Angebot({ wunsch, treffer, onStart, onZu, onLernpfad, }) {
    const pfade = lernpfade(treffer);
    return (_jsxs("div", { className: "karte stapel", role: "region", "aria-label": "Fertiger Lernpfad", children: [_jsx("h2", { children: "Dazu gibt es einen fertigen Lernpfad" }), _jsx("ul", { className: "gefuehrt-pfade", children: pfade.map((t) => (_jsxs("li", { children: [_jsx("button", { className: "verweis", onClick: () => onLernpfad(t), children: t.titel }), t.thema_titel && t.thema_titel !== t.titel && _jsxs("span", { className: "klein gedaempft", children: [" ", t.thema_titel] })] }, t.lektion))) }), _jsxs("div", { className: "gefuehrt-knoepfe", children: [_jsx("button", { className: "primaer", onClick: () => onLernpfad(pfade[0]), children: "Lernpfad \u00F6ffnen" }), _jsx("button", { onClick: () => onStart(wunsch, treffer), children: "Mit Tutor, auf diesen Inhalten" }), _jsx("button", { onClick: () => onStart(wunsch, []), children: "Mit Tutor, ohne sie" }), _jsx("button", { className: "verweis", onClick: onZu, children: "Abbrechen" })] })] }));
}
/** A chat has no state to continue and its cost is not kept per chat, so it only says what and when. */
function zeilenInfo(s) {
    const teile = s.modus === "frei"
        ? ["Chat", datum(s.zuletzt)]
        : [artVon(s.modus).name, datum(s.zuletzt), s.beendet ? "beendet" : "fortsetzen", kosten(s.kosten_usd)];
    return teile.filter(Boolean).join(" · ");
}
/** Second click to confirm: the app has no way back from here. */
function ChatLoeschen({ thema, onLoeschen }) {
    const [frage, setFrage] = useState(false);
    if (!frage) {
        return (_jsx("button", { className: "verweis klein", "aria-label": `Chat „${thema}“ löschen`, onClick: () => setFrage(true), children: "L\u00F6schen" }));
    }
    return (_jsxs("span", { className: "gefuehrt-chat-frage klein", children: [_jsx("button", { className: "verweis", onClick: onLoeschen, children: "Wirklich l\u00F6schen" }), _jsx("button", { className: "verweis", onClick: () => setFrage(false), children: "Behalten" })] }));
}
function Fruehere({ stand, onOeffne, onChat, onChatLoeschen, }) {
    const [suche, setSuche] = useState("");
    const gefunden = filtereSitzungen(stand.sitzungen, suche);
    const zeilen = suche.trim() ? gefunden : gefunden.slice(0, MAX_ZEILEN);
    return (_jsxs("div", { className: "stapel", children: [_jsx("h2", { children: "Fr\u00FChere Sitzungen" }), stand.sitzungen.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Noch keine Sitzung." })) : (_jsxs(_Fragment, { children: [_jsx("input", { type: "search", "aria-label": "Sitzungen durchsuchen", placeholder: "Suchen", value: suche, onChange: (e) => setSuche(e.target.value) }), _jsx("ul", { className: "gefuehrt-liste", children: zeilen.map((s) => (_jsxs("li", { className: "gefuehrt-eintrag", children: [_jsxs("button", { className: "gefuehrt-zeile", onClick: () => (s.modus === "frei" ? onChat?.(s.id) : onOeffne(s.id)), children: [_jsx("span", { className: "gefuehrt-zeile-text", children: s.thema }), s.kernaussage && _jsx("span", { className: "gefuehrt-zeile-text klein gedaempft", children: s.kernaussage }), _jsx("span", { className: "klein gedaempft", children: zeilenInfo(s) })] }), s.modus === "frei" && onChatLoeschen && _jsx(ChatLoeschen, { thema: s.thema, onLoeschen: () => onChatLoeschen(s.id) })] }, s.id))) }), zeilen.length === 0 && _jsx("p", { className: "klein gedaempft", children: "Keine Sitzung passt zur Suche." })] }))] }));
}
