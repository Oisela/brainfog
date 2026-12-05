import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useVerlauf } from "./api";
import { plan } from "./lektion";
import { tutorBrett } from "./seite";
import { ansatzStand, erklaeren, freierPlatz, HILFE_STUFEN, hilfe1Paare, nebenDemBlatt, uebungApi, uebungFrage, uebungLaeuft, useAnsatz, useErklaerAngebot, useUebungImChat } from "./uebung";
import { BLATT_ZEIGEN } from "./geometrie";
import { pdfLeiste, zeigeBlockQuelle } from "./pdf-leiste";
import { KettenZeichen } from "./KettenZeichen";
import { UebungKette, UebungKetteKnoepfe } from "./UebungKette";
import { UebungSelbst } from "./UebungSelbst";
import { useKette } from "./uebung-kette";
import { fuelle } from "../design/steckplatz";
import { freiSteuerung } from "../tutor/frei/steuerung";
import "./uebung.css";
/** The chain of the exercise, mounted in the head slot; its window stands in the shell (`StartFenster`). */
export function UebungKopf(_) {
    useUebungImChat();
    return _jsx(UebungKette, {});
}
const brettId = () => tutorBrett.zustand()?.brett ?? null;
/** The board in sight while a part of its exercise runs (0.7, A7), and whether a round is under way. */
function useUebung(ansicht) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
    const da = useSyncExternalStore(plan.abonniere, () => uebungLaeuft(brett));
    const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
    return { brett: ansicht === "tutor" && da ? brett : null, laeuft };
}
/**
 * „Hilfe“ (0.8.21, A2a, test points 11 and 12): the next stage. Before his start it climbs the
 * ladder (it asks as he would, „Weiß nicht“, „Noch nicht“, „Zeig mir den ersten Schritt“), and
 * its arrow picks a stage at once (the core's `hilfe_waehlen`, which knows the ladder only there).
 * After his start a hint to the next line, the second time what to put in.
 */
function HilfeKnopf({ brett, laeuft, a }) {
    const [menue, setMenue] = useState(false);
    const rahmen = useRef(null);
    // Escape or a click beside it closes the menu without choosing.
    useEffect(() => {
        if (!menue)
            return;
        const taste = (e) => e.key === "Escape" && setMenue(false);
        const daneben = (e) => !rahmen.current?.contains(e.target) && setMenue(false);
        document.addEventListener("keydown", taste);
        document.addEventListener("pointerdown", daneben);
        return () => {
            document.removeEventListener("keydown", taste);
            document.removeEventListener("pointerdown", daneben);
        };
    }, [menue]);
    const leiter = !!a?.offen;
    const frage = !a?.offen ? undefined : a.stufe === 0 ? "Weiß nicht." : a.stufe >= 3 ? "Zeig mir den ersten Schritt." : "Noch nicht.";
    return (_jsxs("span", { className: "uebung-hilfe", ref: rahmen, children: [_jsx("button", { type: "button", disabled: laeuft, title: frage ? `Nächste Stufe: „${frage.slice(0, -1)}“` : "Ein Hinweis zur nächsten Zeile, beim zweiten Mal, was einzusetzen ist", onClick: () => void uebungFrage(brett, "hilfe", frage), children: "Hilfe" }), leiter && (_jsx("button", { type: "button", className: "uebung-hilfe-pfeil", "aria-label": "Hilfe-Stufe w\u00E4hlen", "aria-haspopup": "menu", "aria-expanded": menue, disabled: laeuft, onClick: () => setMenue(!menue), children: "\u25BE" })), leiter && menue && (_jsx("span", { className: "uebung-hilfe-menue", role: "menu", children: HILFE_STUFEN.map((t, i) => (_jsx("button", { type: "button", role: "menuitem", onClick: () => {
                        setMenue(false);
                        void uebungFrage(brett, { stufe: i + 1 });
                    }, children: t }, t))) }))] }));
}
/** „Hilfe“ in the row of buttons after his start; before it the ladder's „Hilfe“ stands in {@link UebungAnsatz}. */
export function UebungHilfe({ ansicht }) {
    const { brett, laeuft } = useUebung(ansicht);
    const a = useAnsatz(brett);
    if (!brett || a?.offen)
        return null;
    return _jsx(HilfeKnopf, { brett: brett, laeuft: laeuft, a: a });
}
/** „Zeitdruck“ (0.8.21, A2a, test point 16): small, on his word only, no question back; the core counts it `gezeigt`. */
export function UebungZeitdruck({ ansicht }) {
    const { brett, laeuft } = useUebung(ansicht);
    if (!brett)
        return null;
    return (_jsx("button", { type: "button", className: "hans-knopf-leise uebung-zeitdruck", disabled: laeuft, title: "Die ganze L\u00F6sung dieser Aufgabe, sofort", onClick: () => void uebungFrage(brett, "zeitdruck"), children: "Zeitdruck" }));
}
/**
 * "Theorie" beside the field (test point 35). Not in the design, but without it the core's
 * `uebung::theorie` (theory, then back to the same part, logged) is out of reach: typed text goes to the free tutor.
 */
export function UebungTheorie({ ansicht }) {
    const { brett, laeuft } = useUebung(ansicht);
    if (!brett)
        return null;
    return (_jsx("button", { type: "button", className: "hans-senden", disabled: laeuft, title: "Ich brauche doch die Theorie, dann zur\u00FCck zur Teilaufgabe", onClick: () => void uebungFrage(brett, "theorie"), children: "Theorie" }));
}
/**
 * „Wie fängst du an?“ (0.8, A2, test points 1, 4–7; entwurf/v0.8 „Übung: Ansatz“): big „Ansatz sagen“,
 * beside it „Hilfe“ climbing the help ladder (0.8.21, A2a), far right a quiet „Überspringen“. His sentence goes
 * into the one field of the tutor window, typed or dictated (F1, finding 3: a second field and a
 * second microphone stood above it). Only while the core's question is open.
 */
export function UebungAnsatz({ ansicht }) {
    const { brett, laeuft } = useUebung(ansicht);
    const a = useAnsatz(brett);
    // „Ich erkläre sie“ first (0.8.21, A2b): the next part's question waits until he explained or skipped.
    const erklaeren = useErklaerAngebot(brett);
    if (!brett || !a?.offen || erklaeren)
        return null;
    return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "primaer", disabled: laeuft, onClick: (e) => e.currentTarget.closest(".hans-leiste")?.querySelector('[data-testid="frei-feld"]')?.focus(), children: "Ansatz sagen" }), _jsx(HilfeKnopf, { brett: brett, laeuft: laeuft, a: a }), _jsx("button", { type: "button", className: "hans-knopf-leise", disabled: laeuft, onClick: () => void uebungFrage(brett, "ueberspringen"), children: "\u00DCberspringen \u203A" })] }));
}
/**
 * „Ich erkläre sie“ after each part (0.8.21, A2b, test points 14 and 15): he explains it from his
 * sheet, the tutor listens and logs the verdict (`uebung_erklaeren`). „Überspringen“ is counted,
 * without a word. Also after the exercise's end, for its last part.
 */
export function UebungErklaeren({ ansicht }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
    const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
    const teil = useErklaerAngebot(ansicht === "tutor" ? brett : null);
    const [fehler, setFehler] = useState(null);
    if (!brett || !teil)
        return null;
    return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "primaer", disabled: laeuft, title: "Erkl\u00E4r die Teilaufgabe von deinem Blatt, der Tutor h\u00F6rt zu", onClick: () => void uebungFrage(brett, "erklaeren").then((ok) => ok && erklaeren.setze(teil)), children: "Ich erkl\u00E4re sie" }), _jsx("button", { type: "button", className: "hans-knopf-leise", disabled: laeuft, onClick: () => {
                    setFehler(null);
                    uebungApi.erklaerenUeberspringen(brett).then(() => plan.lies(brett), (e) => setFehler(String(e)));
                }, children: "\u00DCberspringen \u203A" }), fehler && _jsx("span", { className: "fehler", children: fehler })] }));
}
/**
 * „Zurück zum Blatt“ (0.8.21, A2b, test point 11): the tutor explained on the board beside the
 * sheet and the view followed him; this glides back. The sheet's next line brings it back by itself.
 */
export function UebungZumBlatt({ ansicht }) {
    const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
    const s = useSyncExternalStore(plan.abonniere, () => plan.stand(brett));
    const weg = nebenDemBlatt(useVerlauf(brett)) && s?.ablauf === "uebung" && ansicht === "tutor";
    const [zurueck, setZurueck] = useState(false);
    const warWeg = useRef(false);
    useEffect(() => {
        if (warWeg.current && !weg)
            document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN));
        warWeg.current = weg;
        setZurueck(false);
    }, [weg]);
    if (!weg || zurueck)
        return null;
    return (_jsx("button", { type: "button", className: "hans-knopf-leise", onClick: () => {
            setZurueck(true);
            document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN));
        }, children: "Zur\u00FCck zum Blatt" }));
}
// Boards whose exercise sheet stood on the right once: after that his own choice of PDF stays.
const pdfRechts = new Set();
/** The exercise sheet's PDF on the right as its board opens (0.8.21, A2b, test point 2), from the source of its `wb_plan`. */
export function UebungPdf({ brett, stand }) {
    const verlauf = useVerlauf(brett);
    const quellen = verlauf.find((e) => e.art === "wb_plan" && e.plan === stand.plan)?.quellen;
    const datei = stand.ablauf === "uebung" ? quellen?.[0]?.datei : undefined;
    useEffect(() => {
        if (!brett || !datei || pdfRechts.has(brett) || !pdfLeiste.da())
            return;
        pdfRechts.add(brett);
        void zeigeBlockQuelle({ datei, seite: 1 });
    }, [brett, datei]);
    return null;
}
const farbe = (f) => ({ "--c": `var(--farbe-${f})`, "--s": `var(--farbe-${f}-soft)` });
/** The chip at the top right (0.8, A2): „Anfang allein“ with a dot per start found alone, „Hilfe n“, „geführt“, plus the three chain signs when a chain is active (0.8.5, A2). */
export function UebungMarke({ brett, stand }) {
    const kette = useKette();
    const a = ansatzStand(useVerlauf(brett), stand);
    if (!a && !kette)
        return null;
    const gefuehrt = a ? a.urteil === "gezeigt" || a.urteil === "uebersprungen" || (!a.urteil && !stand.selbst) : false;
    const [text, f] = !a
        ? ["", ""]
        : gefuehrt
            ? ["geführt", "hilfe"]
            : a.urteil !== "allein" && a.stufe > 0
                ? [`Hilfe ${a.stufe}`, a.stufe === 2 ? "skript" : "hilfe"]
                : ["Anfang allein", "allein"];
    return (_jsxs(_Fragment, { children: [a && (_jsxs("span", { className: "plan-marke", style: farbe(f), "data-testid": "ansatz-marke", children: [text, text === "Anfang allein" && a.allein > 0 && (_jsx("span", { className: "ansatz-punkte", "aria-label": `${a.allein}-mal allein`, children: " " + "●".repeat(a.allein) }))] })), kette && _jsx(KettenZeichen, { stand: kette.kette.stand })] }));
}
const ABSTAND = 48;
// World pixels: a large area also at the 45 % the board starts with (F1, finding 4: 144 × 56 px on screen).
const VERDECKT = { b: 560, h: 240 };
/**
 * On the board (0.8, A2, F5): while the question is open the solution's place right of the task is
 * covered, with „Rechnen: selbst / nur zeigen“ in its header as in the design.
 */
export function UebungAnsatzEbene({ stand, kisten }) {
    const a = useAnsatz(stand.id);
    if (!a?.offen)
        return null;
    // shortcut: the newest cut from the sheet stands for the task, on a sheet without cuts the newest tile that is
    // no solution and no Hilfe 1 (from part b on it stood beside the solution of a); upgrade if blocks name their part.
    const hilfe1 = hilfe1Paare(stand.elemente);
    const vomTutor = [...stand.elemente].reverse().filter((e) => e.wer !== "ich" && kisten.has(e.id));
    const aufgabe = vomTutor.find((e) => e.art === "ausschnitt") ?? vomTutor.find((e) => e.art !== "strich" && e.art !== "rechnung" && !hilfe1.koepfe.has(e.id) && !hilfe1.verschluckt.has(e.id));
    const neben = aufgabe ? kisten.get(aufgabe.id) : undefined;
    // Frames, arrows and strokes are no tiles: a frame around the task would push the cover out of it.
    const kacheln = stand.elemente.filter((e) => e !== aufgabe && !["kasten", "pfeil", "pfad", "strich"].includes(e.art)).flatMap((e) => kisten.get(e.id) ?? []);
    const k = neben && freierPlatz(neben, kacheln, VERDECKT.b, VERDECKT.h, ABSTAND);
    if (!k)
        return null;
    return (_jsxs("div", { className: "uebung-verdeckt", style: { left: k.x, top: k.y, width: k.b, height: k.h }, children: [_jsxs("div", { className: "uebung-verdeckt-kopf", children: [_jsx("span", { children: "L\u00F6sung" }), _jsx(UebungSelbst, { brett: stand.id, amKasten: true })] }), _jsx("div", { className: "uebung-verdeckt-feld", children: "Verdeckt, bis du deinen Ansatz gesagt hast" })] }));
}
fuelle("kopf", UebungKopf, 1);
fuelle("knoepfe", UebungAnsatz);
fuelle("knoepfe", UebungKetteKnoepfe);
fuelle("marke", UebungMarke);
fuelle("ebene", UebungAnsatzEbene);
fuelle("knoepfe", UebungHilfe);
fuelle("knoepfe", UebungErklaeren, -1);
fuelle("knoepfe", UebungZumBlatt, 1);
fuelle("marke", UebungPdf);
fuelle("rechts", UebungTheorie);
fuelle("rechts", UebungZeitdruck, 1);
