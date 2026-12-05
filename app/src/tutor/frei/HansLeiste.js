import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { HansBild } from "../../design/HansPose";
import { useZiehBreite } from "../../layout/ziehbreite";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { chat } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { planDran } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { abonniereStift, hatNeueStriche, merkeStricheGesendet, stiftVorbereiten } from "../../brett/stift-bild";
import { WEITER_BLOCK } from "../../brett/stand";
import { TempoRegler } from "../../brett/TempoRegler";
import { chatFrage, istAnsatzRunde, istVorbereitung, uebungFrage, useAnsatz } from "../../brett/uebung";
import { gezeigtesBrett } from "../../buehne/zustand";
import { obersterDialog } from "../../design/Dialog";
import { gefuellt, Steckplatz } from "../../design/steckplatz";
import { SymbolBild } from "../../design/SymbolBild";
import { guthabenText } from "../../ansichten/infofeld-text";
import { ladeDarstellung, speichereDarstellung, wendeDarstellungAn } from "../../einstellungen/darstellung";
import { hashFuer } from "../../einstellungen/seiten";
import { lies, schreib } from "../../einstellungen/speicher";
import { fordereFeedbackAn } from "../../feedback/anfrage";
import { useNavigation } from "../../layout/navigation";
import { istTextfeld, istTutorTaste } from "../../layout/tastatur";
import { ModellZeile } from "../ModellZeile";
import { trenneWerkzeuge, TutorAntwort } from "../TutorAntwort";
import { notizWechsler } from "../../notizen/Schnellwechsler";
import { sprachAufnahme } from "../../sprache/aufnahme";
import { FeldDiktat } from "../../sprache/DiktatKnopf";
import { leiste } from "../../sprache/LeisteKnoepfe";
import { MeldungsPlatz } from "../../sprache/meldung";
import { stundeStart } from "../../steuerung/api";
import { BudgetLink } from "../gefuehrt/BudgetLink";
import { frageAusAuswahl, hoereTutorAnfragen, hoereVorlagen } from "../anfrage";
import { KOMMT_SPAETER, treffer } from "../befehle";
import { sitzungswahl } from "../sitzungswahl";
import { BlattBereich, BlattKnopf, useFreiStand } from "./BlattBereich";
import { ChatFrage } from "./ChatFrage";
import { useTutorBelegt, useTutorFensterOffen, useTutorStartOffen } from "./belegt";
import { Angebote } from "./FreiPanel";
import { Startkarte } from "./Startkarte";
import { offeneDatei } from "./api";
import { freiSteuerung } from "./steuerung";
import "./hans-leiste.css";
/**
 * First sentence, up to `.`, `!` or `?` before whitespace or the end; the whole trimmed text otherwise.
 * A formula `$…$` counts as one word: a point in it ends nothing.
 */
export function ersterSatz(text) {
    return text.trim().match(/^(?:\$[^$]*\$|\$|[.!?]+(?=\S)|[^$.!?])*[.!?]*/)[0];
}
/** The last sentence when it asks something, else null: a question at the end waits for him (N4). */
export function frageAmEnde(text) {
    let rest = text.trim(), satz = "";
    while (rest) {
        satz = ersterSatz(rest);
        if (!satz)
            break;
        rest = rest.slice(satz.length).trim();
    }
    return satz.endsWith("?") ? satz : null;
}
/** A preparation holds its results and its asides (F1, finding 2; R6: „Ich lese noch die letzten Seiten …“ stood as his line after the lesson's): never in the bar. */
const ausVorbereitung = (frage) => istVorbereitung(frage) || frage.startsWith("Bereite eine Lektion vor");
/** The one line of what the tutor is doing; calm when nothing happens. */
export function statusZeile(z, satz = null) {
    if (!z.stand)
        return "Tutor lädt …";
    if (z.blatt?.art === "liest")
        return z.blatt.name ? `${z.blatt.name} wird gelesen …` : "Blatt wird gelesen …";
    // A failed or refused round must still be seen while a block plays; a mere hint must not hide the sentence.
    if (satz) {
        if (!z.hinweis && z.zeile)
            return z.zeile;
        // The verdict on his start and the ladder's „Weißt du jetzt …?“ stood only in the folded chat,
        // behind the sentence of the block (F1, finding 7); so did „Wie fängst du an?“ of the round that begins a part.
        const runde = z.frage === null ? z.stand.verlauf.at(-1) : undefined;
        if (!runde || !/`ansatz_bewerten`|wo du anfangen könntest|Wie fängst du an\?/.test(runde.frage))
            return satz;
        const text = trenneWerkzeuge(runde.antwort).text;
        const urteil = istAnsatzRunde(runde.frage) ? ersterSatz(text) : "";
        return [urteil, satz, frageAmEnde(text)].filter((t, i, alle) => t && (t === satz || !satz.includes(t)) && alle.indexOf(t) === i).join(" ");
    }
    if (z.frage !== null)
        return z.live ? "Hans schreibt die Antwort …" : "Hans denkt nach …";
    if (z.zeile)
        return z.zeile;
    if (!z.stand.bereit)
        return z.stand.grund ?? "Der Tutor ist gerade nicht bereit.";
    const letzte = trenneWerkzeuge(z.stand.verlauf.filter((e) => !ausVorbereitung(e.frage)).at(-1)?.antwort ?? "").text;
    // The first sentence answers; the last is often a remark on what he did with his tools (finding 6),
    // unless it asks him something ("Soll ich mir das merken?", N4).
    const antwortSatz = ersterSatz(letzte);
    const frage = frageAmEnde(letzte);
    if (antwortSatz)
        return frage && frage !== antwortSatz ? `${antwortSatz} ${frage}` : antwortSatz;
    return z.stand.verbindung ? `Bereit, über ${z.stand.verbindung}.` : "Bereit.";
}
/** What the sign above the field says (entwuerfe/v0.7, "Tutor-Fenster und Leiste"), by the name of its state. */
/** Which drawing of Hans goes with what the tutor does. */
const POSE = {
    denkt: "denkt",
    schreibt: "zeigt",
    spricht: "spricht",
    hoert: "neutral",
    nimmt_auf: "neutral",
    angehalten: "schlaeft",
    wartet: "neutral",
};
export const SCHILD = {
    denkt: "denkt",
    schreibt: "schreibt",
    spricht: "spricht",
    hoert: "hört zu",
    nimmt_auf: "nimmt auf",
    angehalten: "angehalten",
    wartet: "wartet auf dich",
};
/**
 * What the tutor does right now, for the sign (test point 39): he always sees whether the tutor
 * thinks, writes or waits. The voice (`chat.stimme`, 0.6.5) comes first; `null` while no tutor is ready.
 */
export function schildVon(z, c) {
    if (!z.stand?.bereit)
        return null;
    if (c.stimme === "nimmt_auf" || c.stimme === "spricht")
        return c.stimme;
    // A block that plays writes, also while its round still runs; a question in between holds it and he thinks.
    if (c.spielt && !c.angehalten)
        return "schreibt";
    if (z.frage !== null)
        return z.live ? "schreibt" : "denkt";
    if (z.blatt?.art === "liest")
        return "denkt";
    if (c.angehalten)
        return "angehalten";
    return c.stimme === "hoert" ? "hoert" : "wartet";
}
/** The line without a raw system text in brackets at its end; the tooltip keeps all of it. */
export function kurzeZeile(t) {
    const i = t.indexOf(" (");
    return i > 0 && /\)\.?$/.test(t) ? t.slice(0, i) + (t.endsWith(".") ? "." : "") : t;
}
/** Marks a line cut off at two lines (test Z1b: it ended mid-sentence without a sign); scrolled to its end, the mark goes. */
export function mehrDa(n) {
    n?.toggleAttribute("data-mehr", n.scrollTop + n.clientHeight < n.scrollHeight - 1);
}
/** A line of the bar: `**bold**` set bold (N4: the stars stood raw beside a set formula), `$…$` as everywhere. */
export function Zeile({ text }) {
    return (_jsx(_Fragment, { children: text.split(/\*\*(.+?)\*\*/).map((t, i) => i % 2 ? (_jsx("strong", { children: _jsx(Text, { text: t }) }, i)) : (_jsx(Text, { text: t }, i))) }));
}
function platzhalter(ansicht, bereit, ansatz) {
    if (!bereit)
        return "/ für Befehle";
    // As in the design, also for his start: Hans' question says what; a longer text was cut at 1000 px (F5, point 5).
    if (ansatz || ansicht === "tutor")
        return "oder schreib hier …";
    if (ansicht === "notizen")
        return "Frag etwas zu deinen Notizen, oder / für Befehle";
    return "Frag etwas zu deinen Dateien, oder / für Befehle";
}
const STIFT_FRAGE = "Schau, was ich geschrieben habe.";
/** Persisted folded state of the tutor side column in "Dateien" (0.8.13, FB2). */
const TUTOR_SEITE_KEY = "lern.tutorSeite";
const WOHIN = { unten: "in die Mitte", rechts: "an die Seite", links: "an die Seite" };
export const DATEIEN_TUTOR_ZU_KEY = "lern.dateienTutorZu";
/**
 * Hans' bar (UI-G-2, entwuerfe/gesamt), since 0.7 the tutor window (entwuerfe/v0.7, "Tutor-Fenster
 * und Leiste"): at the bottom of Tutor, Ablage and Notizen, always at the same spot. Above the field
 * a sign says what the tutor does; "Weiter" of the whiteboard stands where "Senden" is until he
 * types. Other pieces come in through its slots (`design/steckplatz.tsx`): `links` and `rechts` of
 * the field, `ueber` it, `inhalt` at the top and `zahnrad` in what the gear opens. It asks the one free tutor (`freiSteuerung`) with what is open, and its answer comes up as a
 * card above it; the whole talk stays on the page "Tutor". In a lesson the lesson's own bar is the
 * tutor and in a mock exam there is none, so the bar steps back for both.
 */
export function HansLeiste({ ansicht, fach, blatt }) {
    const z = useSyncExternalStore(freiSteuerung.abonniere, freiSteuerung.zustand, freiSteuerung.zustand);
    const c = useSyncExternalStore(chat.abonniere, chat.zustand, chat.zustand);
    const pausiert = () => leiste.zustand().pausiert;
    const stimmePausiert = useSyncExternalStore(leiste.abonniere, pausiert, pausiert);
    const neueStriche = useSyncExternalStore(abonniereStift, hatNeueStriche, hatNeueStriche);
    useFreiStand(freiSteuerung);
    const belegt = useTutorBelegt();
    const startOffen = useTutorStartOffen() && ansicht === "tutor";
    const fensterOffen = useTutorFensterOffen();
    const [stunde, setStunde] = useState(null);
    const { geheZu } = useNavigation();
    const [eingabe, setEingabe] = useState("");
    const [wahl, setWahl] = useState(0);
    const [hinweis, setHinweis] = useState(null);
    const [karteAuf, setKarteAuf] = useState(false);
    const [gross, setGross] = useState(false);
    const [zahnradAuf, setZahnradAuf] = useState(false);
    // A click outside the gear's panel closes it again.
    useEffect(() => {
        if (!zahnradAuf)
            return;
        const zu = (e) => {
            const t = e.target;
            if (!t.closest?.(".hans-zahnrad, .hans-zahnrad-knopf"))
                setZahnradAuf(false);
        };
        document.addEventListener("pointerdown", zu, true);
        return () => document.removeEventListener("pointerdown", zu, true);
    }, [zahnradAuf]);
    const [spalteZu, setSpalteZu] = useState(() => lies(DATEIEN_TUTOR_ZU_KEY) === "1");
    const klappeSpalte = (zu) => {
        setSpalteZu(zu);
        schreib(DATEIEN_TUTOR_ZU_KEY, zu ? "1" : "0");
    };
    // Where the tutor stands, kept per page (3. 12.): the bar below, or a column right or left.
    const [, neuLesen] = useState(0);
    // One place for every page, or one per page (setting in the gear).
    const ueberall = lies(`${TUTOR_SEITE_KEY}.ueberall`) === "ja";
    // Hans can be switched off in the gear.
    const mitHans = lies("lern.hansZeigen") !== "nein";
    const platzKey = `${TUTOR_SEITE_KEY}.${ueberall ? "alle" : ansicht}`;
    const gemerkt = lies(platzKey);
    // The key only goes between the middle and the side; which side is set once in the gear (3. 12.).
    const welcheSeite = lies(`${TUTOR_SEITE_KEY}.seite`) === "links" ? "links" : "rechts";
    const amRand = gemerkt === "seite" || gemerkt === "rechts" || gemerkt === "links" || (!gemerkt && ansicht === "dateien");
    const stellung = amRand ? welcheSeite : "unten";
    const naechste = amRand ? "unten" : welcheSeite;
    const seite = stellung !== "unten";
    const linksRef = useRef(false);
    linksRef.current = stellung === "links";
    const dateienSpalteZu = ansicht === "dateien" && spalteZu && seite;
    // As a column he drags its inner edge: screens differ.
    const spalte = seite && !dateienSpalteZu;
    const { breite: spaltenBreite, griff: spaltenGriff } = useZiehBreite({
        key: "lern.hansSpalteBreite",
        standard: Math.round(Math.min(440, Math.max(400, window.innerWidth * 0.32))),
        min: 300,
        max: 1200,
        schritt: 20,
        grenze: () => window.innerWidth * 0.6,
        // On the left the handle is on the right edge: the drag turns around.
        // shortcut: the arrow keys on the handle stay mirrored then; give useZiehBreite a side if that bothers.
        proPx: () => (linksRef.current ? -1 : 1),
    });
    useEffect(() => {
        if (!spalte)
            return;
        const ds = document.documentElement;
        ds.style.setProperty("--hans-spalte", `${spaltenBreite}px`);
        return () => void ds.style.removeProperty("--hans-spalte");
    }, [spalte, spaltenBreite]);
    const [meldungsPlatz, setMeldungsPlatz] = useState(null);
    const zahnradId = useId();
    const feld = useRef(null);
    const wurzel = useRef(null);
    const verlaufListe = useRef(null);
    const antwortTimer = useRef(undefined);
    const weiterTimer = useRef(undefined);
    // What "Frage dazu" put into the field, and the ID that goes with it unseen (finding 6).
    const vorlage = useRef(null);
    const listeId = useId();
    // Read when sent: the step on the board moves without this bar rendering.
    const kontext = (stift) => ({ ansicht, fach, blatt, brett: gezeigtesBrett(), datei: offeneDatei(), stift });
    const stand = z.stand;
    const bereit = !!stand?.bereit;
    const laeuft = z.frage !== null;
    const liste = treffer(eingabe);
    const gewaehlt = liste.length ? Math.min(wahl, liste.length - 1) : -1;
    const verlauf = (stand?.verlauf ?? []).filter((e) => !ausVorbereitung(e.frage));
    const letzte = verlauf.at(-1) ?? null;
    // „Wie fängst du an?“ is open on the board in sight: the field takes his start (F1, finding 3).
    const brettDa = useSyncExternalStore(tutorBrett.abonniere, () => tutorBrett.zustand()?.brett ?? null);
    const ansatzBrett = useAnsatz(ansicht === "tutor" ? brettDa : null)?.offen ? brettDa : null;
    const hatKarte = laeuft || !!letzte || z.karten.length + z.vorhaben.length > 0 || !!z.blatt;
    const zeigeKarte = gross || (karteAuf && hatKarte);
    // On the whiteboard, unfolded is one talk (finding F5): the whole history with the sentence now at its end.
    const voll = gross || ansicht === "tutor";
    const imVerlauf = zeigeKarte && ansicht === "tutor";
    // A key or a budget set in another view shows when the bar comes back; a stale dictation error does not follow across views (0.8, F5, point 6).
    useEffect(() => {
        sprachAufnahme.vergissFehler();
        void freiSteuerung.lade();
    }, [ansicht]);
    // Read anew each time the tutor stands at its start, since learning elsewhere moves it on.
    useEffect(() => {
        if (!startOffen)
            return;
        let aktuell = true;
        // A convenience like "Heute": if it cannot be read, the tutor still works without the card.
        stundeStart(null).then((s) => aktuell && setStunde(s), () => { });
        return () => {
            aktuell = false;
        };
    }, [startOffen]);
    // Whatever started a sheet—or a question outside the Tutor page—its answer comes up;
    // on Tutor a running question shows its current sentence in the bar instead.
    useEffect(() => {
        if (z.blatt || (laeuft && ansicht !== "tutor"))
            setKarteAuf(true);
    }, [laeuft, z.blatt, ansicht]);
    // A check question on the whiteboard asks about the block above: the card folds so the window
    // leaves it in view (test Z1d, E1, E6: card and question reached over the block, at 800 × 600 over the top).
    const fragt = !!c.frage && ansicht === "tutor";
    useEffect(() => {
        if (fragt)
            setKarteAuf(false);
    }, [fragt]);
    useEffect(() => () => {
        window.clearTimeout(antwortTimer.current);
        window.clearTimeout(weiterTimer.current);
    }, []);
    // New text follows only if the reader stood at the end; reading back during a block must not jump.
    const amEnde = useRef(true);
    useLayoutEffect(() => {
        amEnde.current = true;
    }, [voll, zeigeKarte]);
    useLayoutEffect(() => {
        if (!voll || !verlaufListe.current || !amEnde.current)
            return;
        verlaufListe.current.scrollTop = verlaufListe.current.scrollHeight;
    }, [voll, zeigeKarte, stand?.verlauf.length, z.live, c.satz]);
    const ref = useRef({ kontext, belegt, bereit, zeigeKarte, dateienSpalteZu });
    ref.current = { kontext, belegt, bereit, zeigeKarte, dateienSpalteZu };
    function sendeFrei(text, kennung) {
        if (ref.current.dateienSpalteZu)
            klappeSpalte(false);
        if (!freiSteuerung.laeuft() && ref.current.bereit)
            chat.setze({ angehalten: false });
        const stift = stiftVorbereiten();
        const k = ref.current.kontext(stift?.daten ?? null);
        return freiSteuerung.frage(text, kennung ? { ...k, bezug: kennung } : k).then((ok) => {
            if (ok && stift)
                merkeStricheGesendet(stift.brettId, stift.ids);
            if (ok && kennung)
                vorlage.current = null;
            if (!ok)
                setEingabe((jetzt) => jetzt || text);
            return ok;
        });
    }
    useEffect(() => {
        if (belegt)
            return;
        const ohneAnfragen = hoereTutorAnfragen((a) => {
            void sendeFrei(frageAusAuswahl(a.aktion, a.text));
        });
        const ohneVorlagen = hoereVorlagen((text, kennung) => {
            if (ref.current.dateienSpalteZu)
                klappeSpalte(false);
            vorlage.current = kennung ? { text, kennung } : null;
            flushSync(() => setEingabe(text));
            feld.current?.focus();
            // The question follows what was put in ("Frage dazu" on the board).
            feld.current?.setSelectionRange(text.length, text.length);
        });
        return () => {
            ohneAnfragen();
            ohneVorlagen();
        };
    }, [belegt]);
    useEffect(() => {
        function onKey(e) {
            if (e.defaultPrevented || ref.current.belegt)
                return;
            if (e.key === "Escape" && ref.current.zeigeKarte && !obersterDialog()) {
                e.preventDefault();
                setKarteAuf(false);
                setGross(false);
                feld.current?.focus();
                return;
            }
            if (istTutorTaste(e)) {
                e.preventDefault();
                if (ref.current.dateienSpalteZu)
                    klappeSpalte(false);
                feld.current?.focus();
                return;
            }
            // "/" from anywhere but a text field opens the commands, as in the design.
            if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey && !istTextfeld(e.target) && !obersterDialog()) {
                e.preventDefault();
                flushSync(() => {
                    setEingabe("/");
                    setWahl(0);
                });
                feld.current?.focus();
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    // What floats in the bottom corner (notices, the feedback dialog) sits above the bar (layout.css).
    useLayoutEffect(() => {
        const el = wurzel.current?.querySelector(".hans-leiste");
        if (!el || dateienSpalteZu)
            return;
        const ds = document.documentElement;
        const setze = () => {
            const r = el.getBoundingClientRect();
            ds.style.setProperty("--leiste-unten", r.height > 0 ? `${Math.round(window.innerHeight - r.top)}px` : "0px");
        };
        setze();
        const beobachter = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(setze);
        beobachter?.observe(el);
        window.addEventListener("resize", setze);
        return () => {
            beobachter?.disconnect();
            window.removeEventListener("resize", setze);
            ds.style.removeProperty("--leiste-unten");
        };
    }, [belegt, dateienSpalteZu]);
    if (belegt)
        return null;
    function fuehreAus(b) {
        setEingabe("");
        setWahl(0);
        const h = b.handlung;
        if (!h) {
            setHinweis(`${b.name} ${KOMMT_SPAETER}.`);
            return;
        }
        setHinweis(null);
        switch (h.art) {
            case "frage":
                setEingabe(h.text);
                return;
            case "ort":
                feld.current?.blur();
                geheZu(h.ansicht);
                return;
            case "feedback":
                fordereFeedbackAn(h.markieren ? { markieren: true } : {});
                return;
            case "einstellung":
                location.hash = hashFuer(h.seite);
                return;
            case "thema": {
                const d = { ...ladeDarstellung(), thema: h.thema };
                speichereDarstellung(d);
                wendeDarstellungAn(d);
                return;
            }
            case "notiz":
                notizWechsler.oeffne();
                return;
            case "blatt":
                wurzel.current?.querySelector('[data-testid="blatt-datei"]')?.click();
                return;
            case "neu":
                void freiSteuerung.leeren();
                return;
            case "sitzung":
                sitzungswahl.setze(h.modus ?? "alle");
                feld.current?.blur();
                geheZu("tutor");
                return;
        }
    }
    async function schicke() {
        if (gewaehlt >= 0)
            return fuehreAus(liste[gewaehlt]);
        const t = eingabe;
        // Nothing to send: Enter and the button are the whiteboard's "Weiter" (0.7, G3).
        if (!t.trim() && !neueStriche)
            return chat.zustand().weiter?.los();
        setEingabe("");
        window.clearTimeout(antwortTimer.current);
        setHinweis(null);
        // shortcut: a line ending in "?" is a question to the tutor, anything else his start; upgrade if he needs both at once.
        if (ansatzBrett && t.trim() && !t.trim().endsWith("?") && !freiSteuerung.laeuft()) {
            if (!(await uebungFrage(ansatzBrett, { satz: t.trim() })))
                setEingabe((jetzt) => jetzt || t);
            return;
        }
        // Only while his question still begins with what was put in.
        const v = vorlage.current;
        await sendeFrei(t.trim() ? t : STIFT_FRAGE, v && t.startsWith(v.text.trimEnd()) ? v.kennung : undefined);
    }
    const zeile = hinweis ?? statusZeile(z, c.satz);
    const weiter = startOffen ? stunde?.weiter : null;
    const schild = schildVon(z, c);
    const weiterDran = gewaehlt < 0 && !eingabe.trim() && !neueStriche ? c.weiter : null;
    // A plain answer read aloud has no sentence of a board (Dateien, 0.8.13, L11): the voice counts too.
    const kannAnhalten = (laeuft && !!stand?.abbrechbar) || !!c.satz || c.angehalten || c.stimme === "spricht";
    // The tempo belongs to the whiteboard; elsewhere the gear shows only once a piece fills it.
    const hatZahnrad = ansicht === "tutor" || gefuellt("zahnrad");
    // The button shows what plays (VP1): an answer read aloud while the board is held (a question in
    // between) or without a board is the voice's, so it pauses the voice instead of showing "Weiter".
    const nurStimme = (c.stimme === "spricht" || stimmePausiert) && !laeuft && (c.angehalten || !c.satz);
    const zeigtWeiter = nurStimme ? stimmePausiert : c.angehalten;
    return (_jsxs("div", { className: `hans-unten${seite ? " hans-seite" : ""}${stellung === "links" ? " hans-links" : ""}${dateienSpalteZu ? " hans-spalte-zu" : ""}${mitHans ? "" : " hans-ohne"}`, ref: wurzel, children: [spalte && _jsx("div", { className: "hans-spalte-griff", "aria-label": "Breite des Tutors anpassen", title: "Ziehen, Doppelklick: wie vorher", ...spaltenGriff }), ansicht === "dateien" && seite && (_jsx("button", { type: "button", className: "hans-spalte-knopf", "data-testid": "dateien-tutor-klappen", "aria-label": spalteZu ? "Tutor ausklappen" : "Tutor einklappen", title: spalteZu ? "Tutor ausklappen" : "Tutor einklappen", "aria-expanded": !spalteZu, onClick: () => klappeSpalte(!spalteZu), children: _jsx(SymbolBild, { name: spalteZu ? "ausklappen" : "einklappen" }) })), startOffen && stunde && !fensterOffen && !zeigeKarte && (_jsx(Startkarte, { stunde: stunde, onUeben: (t) => void sendeFrei(t) })), zeigeKarte && (_jsxs("section", { className: gross ? "hans-karte gross" : "hans-karte", "aria-label": "Antwort des Tutors", "data-testid": "hans-karte", onKeyDown: (e) => {
                    if (e.key === "Escape") {
                        e.preventDefault();
                        setKarteAuf(false);
                        setGross(false);
                        feld.current?.focus();
                    }
                }, children: [_jsxs("header", { className: "hans-karte-kopf", children: [_jsx("h2", { children: "Tutor" }), schild && schild !== "wartet" && (_jsx("span", { className: `hans-schild z-${schild}`, "data-testid": "hans-schild", children: SCHILD[schild] })), _jsx("button", { type: "button", title: "Einklappen", "aria-expanded": true, onClick: () => {
                                    setKarteAuf(false);
                                    setGross(false);
                                }, children: "Einklappen" })] }), _jsxs("ol", { ref: verlaufListe, onScroll: (e) => {
                            const l = e.currentTarget;
                            amEnde.current = l.scrollHeight - l.scrollTop - l.clientHeight < 40;
                        }, className: "tutor-verlauf hans-karte-inhalt", "aria-live": "polite", "aria-busy": laeuft, children: [voll ? (_jsxs(_Fragment, { children: [verlauf.map((e, i) => (_jsxs("li", { children: [e.frage !== WEITER_BLOCK && chatFrage(e.frage) && _jsx("p", { className: "tutor-frage", children: chatFrage(e.frage) }), _jsx(TutorAntwort, { text: e.antwort })] }, i))), laeuft && (_jsxs("li", { children: [z.frage !== WEITER_BLOCK && z.frage && chatFrage(z.frage) && _jsx("p", { className: "tutor-frage", children: chatFrage(z.frage) }), z.live ? _jsx(TutorAntwort, { text: z.live }) : _jsx("p", { className: "gedaempft", children: "\u2026" })] })), imVerlauf && c.satz && (_jsx("li", { className: "hans-verlauf-satz", children: _jsx("p", { children: _jsx(Zeile, { text: c.satz }) }) }))] })) : laeuft ? (_jsxs("li", { children: [z.frage && chatFrage(z.frage) && _jsx("p", { className: "tutor-frage", children: chatFrage(z.frage) }), z.live ? _jsx(TutorAntwort, { text: z.live }) : _jsx("p", { className: "gedaempft", children: "\u2026" })] })) : (letzte && (_jsxs("li", { children: [chatFrage(letzte.frage) && _jsx("p", { className: "tutor-frage", children: chatFrage(letzte.frage) }), _jsx(TutorAntwort, { text: letzte.antwort })] }))), !laeuft && _jsx(ModellZeile, { meldung: z.meldung ?? z.stand?.meldungen?.at(-1) }), _jsx(Angebote, { steuerung: freiSteuerung })] }), _jsx(BlattBereich, { steuerung: freiSteuerung })] })), _jsx("section", { className: bereit ? "hans-leiste" : "hans-leiste grau", "aria-label": "Tutor", "data-testid": "hans-leiste", children: _jsxs("div", { className: "hans-rechts", children: [_jsx("div", { className: "hans-meldung", ref: setMeldungsPlatz }), c.frage && (_jsx(ChatFrage, { frage: c.frage, onBeantwortet: (antwortText, richtig, erklaerung) => {
                                const meldung = `${richtig ? "Richtig." : "Falsch."}${erklaerung ? ` ${erklaerung}` : ""}`;
                                window.clearTimeout(antwortTimer.current);
                                window.clearTimeout(weiterTimer.current);
                                setHinweis(meldung);
                                antwortTimer.current = window.setTimeout(() => setHinweis((jetzt) => (jetzt === meldung ? null : jetzt)), 4000);
                                // In a plan, a right check question advances automatically after the short feedback
                                // via Weiter so the plan dots stay in sync (0.7, Z5-A). Other questions (K7 entry
                                // questions) need his reply directly.
                                const imPlan = c.frage.form === "kontrollfrage" && planDran(c.frage.brett) === "plan";
                                if (!imPlan) {
                                    void sendeFrei(`Meine Antwort auf die Frage: „${antwortText}“ (${richtig ? "richtig" : "falsch"}).`);
                                }
                                else if (richtig) {
                                    weiterTimer.current = window.setTimeout(() => {
                                        chat.zustand().weiter?.los();
                                    }, 1200);
                                }
                            }, onFehler: (meldung) => {
                                window.clearTimeout(antwortTimer.current);
                                setHinweis(meldung);
                            } })), _jsx(Steckplatz, { platz: "inhalt", ansicht: ansicht }), mitHans && ansicht === "tutor" && (_jsx("div", { className: "hans-ecke", children: _jsx(HansBild, { pose: hinweis ? "verwirrt" : schild ? POSE[schild] : "schlaeft" }) })), _jsxs("div", { className: "hans-status", children: [(!imVerlauf || !!hinweis || !!z.zeile || !bereit) && (
                                // A new arrow each render on purpose: the check runs again with every new line.
                                _jsx("span", { className: "hans-status-text", role: "status", title: zeile, ref: (n) => mehrDa(n), onScroll: (e) => mehrDa(e.currentTarget), children: _jsx(Zeile, { text: kurzeZeile(zeile) }) })), !zeigeKarte && schild && schild !== "wartet" && (_jsx("span", { className: `hans-schild z-${schild}`, "data-testid": "hans-schild", children: SCHILD[schild] })), weiter && weiter.schritte > 0 && (_jsx("span", { className: "hans-balken", role: "img", "aria-label": `${weiter.titel}: Schritt ${weiter.nummer} von ${weiter.schritte}`, title: `${weiter.titel}: Schritt ${weiter.nummer} von ${weiter.schritte}`, children: _jsx("i", { style: { width: `${(weiter.nummer / weiter.schritte) * 100}%` } }) })), stand && !bereit && (stand.budget && stand.budget.rest_usd <= 0 ? (_jsx(BudgetLink, {})) : (_jsx("a", { className: "gefuehrt-budget-knopf", href: hashFuer("verbindungen"), children: "Verbindungen" }))), !karteAuf && hatKarte && (_jsx("button", { type: "button", className: "hans-antwort-zeigen", title: "Antwort zeigen", "aria-expanded": false, onClick: () => setKarteAuf(true), children: "Antwort zeigen" })), _jsx(Steckplatz, { platz: "ueber", ansicht: ansicht })] }), schild === "denkt" && _jsx("span", { className: "hans-denkt", role: "progressbar", "aria-label": "Der Tutor denkt nach" }), _jsx("div", { className: "hans-knoepfe", children: _jsx(Steckplatz, { platz: "knoepfe", ansicht: ansicht }) }), zahnradAuf && hatZahnrad && (_jsxs("div", { className: "hans-zahnrad", id: zahnradId, role: "group", "aria-label": "Einstellungen des Tutors", onKeyDown: (e) => {
                                if (e.key !== "Escape")
                                    return;
                                e.preventDefault();
                                e.stopPropagation();
                                setZahnradAuf(false);
                            }, children: [_jsx(Steckplatz, { platz: "zahnrad", ansicht: ansicht }), ansicht === "tutor" && _jsx(TempoRegler, {}), _jsxs("label", { className: "hans-zahnrad-zeile", children: [_jsx("input", { type: "checkbox", checked: ueberall, onChange: (e) => {
                                                schreib(`${TUTOR_SEITE_KEY}.ueberall`, e.target.checked ? "ja" : "nein");
                                                if (e.target.checked)
                                                    schreib(`${TUTOR_SEITE_KEY}.alle`, stellung === "unten" ? "unten" : "seite");
                                                neuLesen((n) => n + 1);
                                            } }), "Tutor auf allen Seiten am selben Platz"] }), _jsxs("label", { className: "hans-zahnrad-zeile", children: [_jsx("input", { type: "checkbox", checked: mitHans, onChange: (e) => {
                                                schreib("lern.hansZeigen", e.target.checked ? "ja" : "nein");
                                                neuLesen((n) => n + 1);
                                            } }), "Hans zeigen"] }), _jsxs("label", { className: "hans-zahnrad-zeile", children: ["Seite des Tutors", _jsxs("select", { value: welcheSeite, onChange: (e) => {
                                                schreib(`${TUTOR_SEITE_KEY}.seite`, e.target.value);
                                                neuLesen((n) => n + 1);
                                            }, children: [_jsx("option", { value: "links", children: "links" }), _jsx("option", { value: "rechts", children: "rechts" })] })] }), _jsxs("div", { className: "hans-zahnrad-fuss", children: [_jsxs("a", { href: hashFuer("sprache"), className: "hans-zahnrad-link", onClick: () => setZahnradAuf(false), children: [_jsx(SymbolBild, { name: "live" }), " Sprache und Live-Modus"] }), _jsxs("details", { className: "hans-guthaben", children: [_jsx("summary", { "aria-label": "Guthaben", title: "Guthaben", children: _jsx(SymbolBild, { name: "guthaben" }) }), _jsxs("div", { className: "hans-guthaben-liste", children: [_jsx("span", { children: "API" }), _jsx("span", { children: stand?.budget ? guthabenText(stand.budget) : "unbekannt" }), _jsx("a", { href: hashFuer("verbindungen"), onClick: () => setZahnradAuf(false), children: "Verbindungen" })] })] })] })] })), liste.length > 0 && (_jsx("ul", { className: "hans-befehle", id: listeId, role: "listbox", "aria-label": "Befehle", children: liste.map((b, i) => (_jsxs("li", { id: `${listeId}-${i}`, role: "option", "aria-selected": i === gewaehlt, "aria-disabled": !b.handlung || undefined, 
                                // Keep the focus in the field: a mousedown would take it before the click.
                                onMouseDown: (e) => e.preventDefault(), onClick: () => fuehreAus(b), children: [_jsx("b", { children: b.name }), _jsx("span", { children: b.handlung ? b.text : `${b.text}, ${KOMMT_SPAETER}` })] }, b.name))) })), _jsx("div", { className: "hans-schritte-platz" }), _jsx(MeldungsPlatz, { value: meldungsPlatz, children: _jsx("form", { className: "hans-eingabe", onSubmit: (e) => {
                                    e.preventDefault();
                                    void schicke();
                                }, children: _jsxs("div", { className: `hans-feld${schild === "denkt" ? " hans-feld-denkt" : ""}`, children: [_jsx(BlattKnopf, { steuerung: freiSteuerung, aus: !bereit || freiSteuerung.laeuft() }), _jsx(FeldDiktat, { feld: feld, wert: eingabe, onWert: setEingabe, deaktiviert: !bereit, onFertig: () => feld.current?.form?.requestSubmit() }), _jsx(Steckplatz, { platz: "links", ansicht: ansicht }), _jsx("input", { ref: feld, type: "text", value: eingabe, role: "combobox", "aria-expanded": liste.length > 0, "aria-controls": listeId, "aria-activedescendant": gewaehlt >= 0 ? `${listeId}-${gewaehlt}` : undefined, "aria-autocomplete": "list", "aria-label": "Frage an den Tutor oder Befehl", "aria-keyshortcuts": "Alt+T", "data-testid": "frei-feld", "data-entwurf": "", autoComplete: "off", placeholder: platzhalter(ansicht, bereit, !!ansatzBrett), onChange: (e) => {
                                                setEingabe(e.target.value);
                                                setWahl(0);
                                                setHinweis(null);
                                                sprachAufnahme.vergissFehler();
                                            }, onKeyDown: (e) => {
                                                if (liste.length > 0 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                                                    e.preventDefault();
                                                    setWahl((gewaehlt + (e.key === "ArrowDown" ? 1 : -1) + liste.length) % liste.length);
                                                }
                                                else if (e.key === "Escape") {
                                                    e.preventDefault();
                                                    if (liste.length > 0)
                                                        setEingabe("");
                                                    else if (zeigeKarte) {
                                                        setKarteAuf(false);
                                                        setGross(false);
                                                    }
                                                    else
                                                        e.currentTarget.blur();
                                                }
                                            } }), _jsx(Steckplatz, { platz: "feld", ansicht: ansicht }), _jsx(Steckplatz, { platz: "rechts", ansicht: ansicht }), _jsx("button", { type: "button", className: "tutor-symbol", "aria-label": `Tutor ${WOHIN[naechste]}`, title: `Tutor ${WOHIN[naechste]} stellen (gemerkt ${ueberall ? "für alle Seiten" : "für diese Seite"})`, onClick: () => {
                                                schreib(platzKey, naechste === "unten" ? "unten" : "seite");
                                                neuLesen((n) => n + 1);
                                            }, children: _jsx(SymbolBild, { name: "seitenwechsel" }) }), hatZahnrad && (_jsx("button", { type: "button", className: "tutor-symbol hans-zahnrad-knopf", "aria-label": "Einstellungen des Tutors", title: "Einstellungen des Tutors", "aria-expanded": zahnradAuf, "aria-controls": zahnradId, onClick: () => setZahnradAuf(!zahnradAuf), children: _jsx(SymbolBild, { name: "einstellungen" }) })), !seite && (_jsx("button", { type: "button", className: "tutor-symbol hans-gross-knopf", "aria-label": "Vergr\u00F6\u00DFern: ganzer Verlauf", title: "Vergr\u00F6\u00DFern: ganzer Verlauf", "aria-expanded": gross, onClick: () => {
                                                if (gross)
                                                    setGross(false);
                                                else {
                                                    setGross(true);
                                                    if (hatKarte)
                                                        setKarteAuf(true);
                                                }
                                            }, children: _jsx(SymbolBild, { name: "vergroessern" }) })), _jsx("span", { className: "hans-feld-luecke" }), _jsx("button", { type: "button", className: "tutor-symbol", "aria-label": zeigtWeiter ? "Weiter abspielen" : "Tutor anhalten", title: zeigtWeiter ? "Weiter abspielen" : "Tutor anhalten", "aria-pressed": zeigtWeiter, 
                                            // Always there, so nothing beside it moves when the tutor starts.
                                            disabled: !kannAnhalten, onClick: () => {
                                                // Only the voice to hold (VP1): it pauses on its word and goes on from there; the
                                                // next answer meets nothing paused, because the pause ends with the voice.
                                                if (nurStimme)
                                                    return leiste.pausiere();
                                                freiSteuerung.gestoppt = c.angehalten ? null : freiSteuerung.runde();
                                                if (c.angehalten)
                                                    chat.setze({ angehalten: false });
                                                else {
                                                    chat.setze({ angehalten: true });
                                                    if (laeuft)
                                                        freiSteuerung.abbrechen();
                                                }
                                            }, children: _jsx(SymbolBild, { name: zeigtWeiter ? "weiter" : "pause" }) }), _jsxs("button", { type: "submit", className: "hans-senden primaer", "data-tat": weiterDran ? "weiter" : "senden", title: weiterDran?.titel, disabled: weiterDran ? !weiterDran.frei : gewaehlt < 0 && (!bereit || (!eingabe.trim() && !neueStriche)), children: [weiterDran ? "Weiter" : "Senden", " ", _jsx("kbd", { children: "\u21B5" })] }), _jsx(Steckplatz, { platz: "hinten", ansicht: ansicht })] }) }) })] }) })] }));
}
