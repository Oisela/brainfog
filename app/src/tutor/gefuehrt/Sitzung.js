import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { Abbildung } from "../../bild/Abbildung";
import { useNotizNavigation } from "../../layout/navigation";
import { Denkfeld } from "../../lernen/Denkfeld";
import { Markdown } from "../../markdown/Markdown";
import { ModellZeile } from "../ModellZeile";
import { TutorApplet } from "../TutorPanel";
import { artVon } from "./arten";
import { BudgetLink } from "./BudgetLink";
import { kosten, naechsterSchritt } from "./steuerung";
const STAND_TEXT = { besucht: "erledigt", aktuell: "jetzt", kommend: "kommt noch" };
/** Label of the thinking field in the part of the session. */
export function feldTitel(a) {
    if (a.phase === "plan")
        return "Änderungswunsch oder Rückfrage";
    if (a.phase === "frage")
        return "Deine Frage";
    if (a.teil === "vorhersagen")
        return "Deine Vorhersage";
    return "Deine Antwort";
}
/** What the one button says when the tutor is due. It never fires by itself. */
export function zugKnopf(a, fehlgeschlagen) {
    if (fehlgeschlagen)
        return "Noch einmal versuchen";
    if (a.nachrichten.length === 0)
        return "Erste Frage holen";
    return "Antwort des Tutors holen";
}
/** "Claude-Abo · Opus 5.5": what the last turn ran on, before the first one what the next will. */
export function verbindungText(z, a) {
    if (z.verbindung)
        return z.verbindung;
    if (!z.stand?.verbindung)
        return null;
    const modell = z.stand.modelle.find((m) => m.id === a.modell)?.name.replace(/^Claude /, "") ?? a.modell;
    return `${z.stand.verbindung} · ${modell}`;
}
/** One guided session as a chat: the conversation scrolls, what is due now stays at the bottom. */
export function Sitzung({ steuerung, z, ansicht: a, onZurueck }) {
    const laeuft = z.live !== null;
    const beendbar = a.phase !== "ende";
    const [beenden, setBeenden] = useState(false);
    const [sprung, setSprung] = useState(null);
    const zeigeEnde = beendbar && (beenden || a.phase === "rueckblick");
    const unten = useRef(null);
    const zeigeSeite = (seite) => setSprung((s) => ({ seite, nr: (s?.nr ?? 0) + 1 }));
    // Like any chat: what just arrived is in view.
    useEffect(() => {
        unten.current?.scrollIntoView?.({ block: "nearest" });
    }, [a.nachrichten.length, z.live, a.aufgabe?.hinweise.length, a.aufgabe?.loesung]);
    return (_jsxs("section", { className: "ansicht gefuehrt gefuehrt-sitzung", "aria-labelledby": "gefuehrt-sitzung-titel", children: [_jsxs("nav", { className: "brotkrumen klein", "aria-label": "Pfad", children: [_jsx("button", { className: "verweis", onClick: onZurueck, children: "Tutor" }), _jsx("span", { "aria-hidden": "true", children: "/" }), _jsx("span", { "aria-current": "page", children: artVon(a.modus).name })] }), _jsxs("header", { className: "gefuehrt-kopf", children: [_jsx("h1", { id: "gefuehrt-sitzung-titel", children: a.thema }), _jsx("p", { className: "klein gedaempft", "data-testid": "sitzungskosten", children: kosten(a.kosten_usd) }), verbindungText(z, a) && (_jsx("p", { className: "klein gedaempft", "data-testid": "sitzung-verbindung", children: verbindungText(z, a) }))] }), a.quellen.length > 0 && (_jsx("p", { className: "klein gedaempft", children: `Stützt sich auf: ${a.quellen.map((q) => q.titel).join(", ")}` })), a.pdf && _jsx("p", { className: "klein gedaempft", children: `Quelle: ${a.pdf.titel}` }), a.modus !== "quelle" && _jsx(GehirnAnzeige, { steuerung: steuerung }, a.id), a.plan.length > 0 && (_jsx("ol", { className: "gefuehrt-plan", "aria-label": "Plan", children: a.plan.map((s, i) => (_jsxs("li", { "data-stand": s.stand, children: [_jsx("div", { className: "gefuehrt-plan-titel", children: _jsx(Markdown, { text: s.titel }) }), s.ziel && (_jsx("div", { className: "gefuehrt-plan-ziel klein gedaempft", children: _jsx(Markdown, { text: s.ziel }) })), _jsxs("span", { className: "klein gedaempft", children: [" (", STAND_TEXT[s.stand], ")"] })] }, i))) })), _jsxs("ol", { className: "gefuehrt-verlauf", children: [a.nachrichten.map((n, i) => (_jsx(Nachricht, { n: n, modus: a.modus, angebote: a.angebote.filter((x) => x.nach === i + 1), onSeite: zeigeSeite }, i))), laeuft && (_jsx("li", { "data-rolle": "tutor", "aria-live": "polite", "aria-busy": "true", children: z.live ? _jsx(Markdown, { text: z.live, latexKlammern: true }) : _jsx("p", { className: "gedaempft", children: "\u2026" }) })), !laeuft && _jsx(ModellZeile, { meldung: z.meldung })] }), sprung && a.pdf?.datei && (_jsxs("div", { className: "gefuehrt-pdf", children: [_jsx("button", { className: "verweis klein", onClick: () => setSprung(null), children: "PDF schlie\u00DFen" }), _jsx(PdfFenster, { datei: a.pdf.datei, seite: sprung.seite, sprung: sprung, onFehler: () => setSprung(null) })] })), a.aufgabe && _jsx(Aufgabenkarte, { aufgabe: a.aufgabe, laeuft: laeuft, steuerung: steuerung }, a.aufgabe.id), a.phase === "ende" && _jsx(Abschluss, { ansicht: a, steuerung: steuerung, laeuft: laeuft }), _jsx("div", { ref: unten }), _jsxs("div", { className: "gefuehrt-eingabe", children: [_jsx("p", { className: "gefuehrt-naechstes klein", role: "status", "data-testid": "naechstes", children: naechsterSchritt(a, z) }), z.zeile && (_jsxs("p", { className: z.stopp ? "gefuehrt-stopp" : "fehler klein", role: "alert", children: [z.zeile, " ", z.stopp && _jsx(BudgetLink, {})] })), laeuft && z.stand?.abbrechbar && (_jsx("button", { type: "button", onClick: () => steuerung.abbrechen(), children: "Abbrechen" })), a.zug_offen && !laeuft && !z.stopp && (_jsx("button", { className: "primaer", onClick: () => void steuerung.hole("weiter"), children: zugKnopf(a, z.zeile !== null) })), a.phase === "plan" && !a.zug_offen && !laeuft && (_jsx("div", { className: "gefuehrt-knoepfe", children: _jsx("button", { className: "primaer", onClick: () => void steuerung.planOk(), children: "Plan passt, los" }) })), a.eingabe_moeglich && !zeigeEnde && _jsx(Lehrfeld, { steuerung: steuerung, ansicht: a, laeuft: laeuft }), a.phase === "ueben" && !laeuft && (!a.aufgabe || a.aufgabe.abgeschlossen) && (_jsx(Neue, { ansicht: a, steuerung: steuerung })), zeigeEnde && _jsx(Ende, { steuerung: steuerung, laeuft: laeuft, onAbbruch: a.phase === "rueckblick" ? null : () => setBeenden(false) }), beendbar && !zeigeEnde && !laeuft && (_jsx("button", { className: "verweis gefuehrt-beenden", onClick: () => setBeenden(true), children: "Sitzung beenden" }))] })] }));
}
function Nachricht({ n, modus, angebote, onSeite, }) {
    return (_jsx("li", { "data-rolle": n.rolle, children: n.rolle === "lernender" ? (_jsxs("p", { className: "gefuehrt-eigen", children: [n.text, n.sicherheit !== null && _jsx("span", { className: "klein gedaempft", children: ` (Sicherheit ${n.sicherheit} %)` })] })) : (_jsxs(_Fragment, { children: [_jsx(Markdown, { text: n.text, latexKlammern: true }), n.seiten.length > 0 && (_jsx("div", { className: "gefuehrt-seiten", children: n.seiten.map((s) => (_jsx("button", { className: "gefuehrt-seite", onClick: () => onSeite(s), children: `Seite ${s}` }, s))) })), modus === "quelle" && n.seiten.length === 0 && (_jsx("p", { className: "klein gedaempft", children: "Ohne belegte Seite. Pr\u00FCf das selbst nach." })), angebote.map((x) => (_jsx(AngebotKnopf, { angebot: x }, x.ziel)))] })) }));
}
/** Applet or image the tutor offered: from the vault, and opened only by the learner. */
function AngebotKnopf({ angebot: x }) {
    const [offen, setOffen] = useState(false);
    const ziel = x.ziel.slice(x.ziel.indexOf(":") + 1);
    const name = x.art === "applet" ? "Applet" : "Bild";
    return (_jsxs("div", { className: "gefuehrt-angebot", children: [_jsx("button", { onClick: () => setOffen((o) => !o), children: offen ? `${name} schließen` : `${name} zeigen: ${x.titel}` }), offen &&
                (x.art === "applet" ? (_jsx(TutorApplet, { eintrag: { key: ziel, titel: x.titel }, stufe: "C" })) : (_jsx(Abbildung, { pfad: ziel, text: x.titel })))] }));
}
function Liste({ titel, knoten }) {
    if (knoten.length === 0)
        return null;
    return (_jsxs("p", { className: "klein", children: [_jsx("span", { className: "gedaempft", children: `${titel}: ` }), knoten.map((k) => k.titel).join(", ")] }));
}
/** Says what the tutor was told, in words and without numbers. Nothing is read before it opens. */
function GehirnAnzeige({ steuerung }) {
    const [bild, setBild] = useState(undefined);
    function auf(offen) {
        if (offen && bild === undefined)
            void steuerung.gehirnbild().then(setBild);
    }
    const leer = bild !== undefined &&
        (bild === null ||
            (bild.sitzt.length === 0 &&
                bild.wackelig.length === 0 &&
                bild.fehlt.length === 0 &&
                bild.voraussetzungen.length === 0 &&
                bild.hakt.length === 0 &&
                bild.muster.length === 0));
    return (_jsxs("details", { className: "gefuehrt-gehirn klein", onToggle: (e) => auf(e.currentTarget.open), children: [_jsx("summary", { className: "gedaempft", children: "Was der Tutor \u00FCber dich wei\u00DF" }), bild === undefined && _jsx("p", { className: "gedaempft", children: "Wird gelesen \u2026" }), leer && _jsx("p", { className: "gedaempft", children: "Dazu steht noch nichts im Gehirn. Er fragt dich direkt." }), bild && !leer && (_jsxs("div", { className: "stapel", children: [_jsx(Liste, { titel: "Sitzt", knoten: bild.sitzt }), _jsx(Liste, { titel: "Wackelt", knoten: bild.wackelig }), _jsx(Liste, { titel: "Fehlt noch", knoten: bild.fehlt }), _jsx(Liste, { titel: "Voraussetzungen, die nicht sitzen", knoten: bild.voraussetzungen }), bild.hakt.map((h) => (_jsxs("p", { children: [_jsx("span", { className: "gedaempft", children: `Hakt bei ${h.titel}: ` }), h.gruende.join(" ")] }, h.titel))), bild.muster.map((m) => (_jsx("p", { className: "gedaempft", children: m }, m))), _jsx(Material, { material: bild.material })] }))] }));
}
function Material({ material }) {
    if (material.length === 0)
        return null;
    return _jsx("p", { className: "gedaempft", children: `Passt dazu im Vault: ${material.map((m) => m.titel).join(", ")}` });
}
function Lehrfeld({ steuerung, ansicht, laeuft }) {
    const [text, setText] = useState("");
    const [sicherheit, setSicherheit] = useState(null);
    const feld = useRef(null);
    const quelle = ansicht.phase === "frage";
    // The reply is there: the next word is the learner's.
    useEffect(() => {
        if (!laeuft)
            feld.current?.focus();
    }, [laeuft]);
    async function sende(weissNicht) {
        // A refused input keeps its text, so nothing typed is lost.
        if (await steuerung.sende(weissNicht ? "" : text, weissNicht ? null : sicherheit, weissNicht)) {
            setText("");
            setSicherheit(null);
        }
    }
    return (_jsxs("div", { className: "gefuehrt-feld", children: [_jsx(Denkfeld, { titel: feldTitel(ansicht), wert: text, onWert: setText, onAbschicken: () => void sende(false), sicherheit: sicherheit, onSicherheit: quelle ? undefined : setSicherheit, deaktiviert: laeuft, feldRef: feld, enterSendet: true, knopf: "Senden" }), ansicht.phase !== "plan" && !quelle && (_jsx("button", { disabled: laeuft, onClick: () => void sende(true), children: "Wei\u00DF ich nicht" }))] }));
}
/** A task with its ladder. Hint and solution stay greyed out until an attempt was made. */
export function Aufgabenkarte({ aufgabe: t, laeuft, steuerung, }) {
    const [text, setText] = useState("");
    const [sicherheit, setSicherheit] = useState(null);
    async function sende(weissNicht) {
        if (await steuerung.versuch(weissNicht ? "" : text, weissNicht ? null : sicherheit, weissNicht)) {
            setText("");
            setSicherheit(null);
        }
    }
    const naechster = t.hinweise.length + 1;
    const hinweisGeht = t.hinweis_moeglich || t.hinweis_live;
    return (_jsxs("article", { className: "karte stapel gefuehrt-aufgabe", "aria-label": "Aufgabe", children: [_jsxs("p", { className: "etikett", children: [t.quelle === "eigen" ? "Deine Aufgabe" : "Aufgabe", t.quelle === "tutor" && _jsx("span", { className: "status status-hilfe gefuehrt-ungeprueft", children: "ungepr\u00FCft" })] }), _jsx(Markdown, { text: t.text }), t.hinweise.length > 0 && (_jsx("ol", { className: "gefuehrt-hinweise", "aria-label": "Ge\u00F6ffnete Hinweise", children: t.hinweise.map((h, i) => (_jsx("li", { children: _jsx(Markdown, { text: h }) }, i))) })), t.loesung !== null && (_jsxs("div", { className: "gefuehrt-loesung", children: [_jsx("p", { className: "etikett", children: t.loesung_vom_tutor ? "Lösung vom Tutor (ungeprüft)" : "Lösung" }), _jsx(Markdown, { text: t.loesung })] })), t.bewertung && _jsx("p", { className: "klein gedaempft", children: `Urteil des Tutors: ${t.bewertung}` }), !t.abgeschlossen && (_jsx("div", { className: "gefuehrt-feld", children: _jsx(Denkfeld, { titel: "Dein Versuch", wert: text, onWert: setText, onAbschicken: () => void sende(false), sicherheit: sicherheit, onSicherheit: setSicherheit, deaktiviert: laeuft, knopf: "Versuch abgeben" }) })), _jsxs("div", { className: "gefuehrt-knoepfe", children: [!t.abgeschlossen && (_jsx("button", { disabled: laeuft, onClick: () => void sende(true), children: "Wei\u00DF ich nicht" })), naechster <= t.hinweise_gesamt && !t.abgeschlossen && (_jsx("button", { disabled: laeuft || !hinweisGeht, onClick: () => void (t.hinweis_live ? steuerung.hole("hinweis") : steuerung.aktion({ art: "hinweis" })), children: `Hinweis ${naechster} von ${t.hinweise_gesamt}` })), t.loesung === null && (_jsx("button", { disabled: laeuft || !t.loesung_moeglich, onClick: () => void (t.loesung_live ? steuerung.hole("loesung") : steuerung.aktion({ art: "loesung" })), children: t.loesung_live ? "Lösung vom Tutor (ungeprüft)" : "Lösung zeigen" }))] }), t.versuche === 0 && _jsx("p", { className: "klein gedaempft", children: "Hinweise und L\u00F6sung gibt es nach deinem ersten Versuch." })] }));
}
/** Where the next task comes from. Asking the tutor is a paid call, so it says so by its label. */
function Neue({ ansicht, steuerung }) {
    const begleiten = ansicht.modus === "begleiten";
    return (_jsxs("div", { className: "stapel", children: [begleiten && _jsx(EigeneAufgabe, { steuerung: steuerung }), _jsxs("div", { className: "gefuehrt-knoepfe", children: [(!begleiten || ansicht.vault_aufgaben > 0) && (_jsx("button", { className: ansicht.vault_aufgaben > 0 && !begleiten ? "primaer" : undefined, disabled: ansicht.vault_aufgaben === 0, onClick: () => void steuerung.aktion({ art: "vault_aufgabe" }), children: ansicht.vault_aufgaben > 0 ? `Aufgabe aus dem Vault (${ansicht.vault_aufgaben})` : "Keine Aufgabe im Vault" })), !begleiten && _jsx("button", { onClick: () => void steuerung.hole("neue_aufgabe"), children: "Neue Aufgabe vom Tutor (ungepr\u00FCft)" })] })] }));
}
/** The task as it stands on the sheet; a solution, if there is one, stays hidden until the attempt. */
function EigeneAufgabe({ steuerung }) {
    const [text, setText] = useState("");
    const [loesung, setLoesung] = useState("");
    async function legeAn() {
        const ok = await steuerung.aktion({ art: "eigene_aufgabe", text, loesung: loesung.trim() || null });
        if (ok) {
            setText("");
            setLoesung("");
        }
    }
    return (_jsxs("div", { className: "gefuehrt-feld", children: [_jsx(Denkfeld, { titel: "Die Aufgabe, wie sie auf dem Blatt steht", wert: text, onWert: setText, onAbschicken: () => void legeAn(), knopf: "Aufgabe \u00FCbernehmen" }), _jsxs("details", { className: "klein", children: [_jsx("summary", { className: "gedaempft", children: "Du hast die L\u00F6sung? Sie bleibt bis nach deinem Versuch verdeckt." }), _jsx("textarea", { className: "denkfeld-eingabe", "aria-label": "L\u00F6sung der Aufgabe", rows: 3, spellCheck: false, value: loesung, onChange: (e) => setLoesung(e.target.value) })] })] }));
}
function Ende({ steuerung, laeuft, onAbbruch, }) {
    const [text, setText] = useState("");
    return (_jsxs("div", { className: "gefuehrt-feld", children: [_jsx(Denkfeld, { titel: "Die Kernaussage in deinen eigenen Worten", wert: text, onWert: setText, onAbschicken: () => void steuerung.aktion({ art: "beenden", kernaussage: text }), deaktiviert: laeuft, knopf: "Sitzung beenden" }), onAbbruch && (_jsx("button", { className: "verweis", onClick: onAbbruch, children: "Doch weitermachen" }))] }));
}
function Abschluss({ ansicht: a, steuerung, laeuft }) {
    const { oeffneNotiz } = useNotizNavigation();
    return (_jsxs("div", { className: "karte stapel", "data-testid": "abschluss", children: [_jsx("p", { className: "etikett", children: a.modus === "extern" ? "Zusammenfassung (Claude)" : "Deine Kernaussage" }), _jsx(Markdown, { text: a.kernaussage ?? "" }), a.seite ? (_jsx("button", { onClick: () => oeffneNotiz(a.seite.id), children: "Seite in den Notizen \u00F6ffnen" })) : (a.seite_moeglich && (_jsxs(_Fragment, { children: [_jsx("button", { disabled: laeuft, onClick: () => void steuerung.hole("seite"), children: "Seite f\u00FCr die Notizen schreiben lassen" }), _jsx("p", { className: "klein gedaempft", children: "Der Tutor fasst die Sitzung zusammen, mit Formeln und verkn\u00FCpft mit Fach, Themen und Knoten. Deine Kernaussage bleibt w\u00F6rtlich stehen." })] }))), a.vorschlaege.length > 0 && (_jsxs(_Fragment, { children: [_jsx("p", { className: "etikett", children: "Knoten-Vorschl\u00E4ge im Eingang" }), _jsx("ul", { className: "gefuehrt-pfade", children: a.vorschlaege.map((v) => (_jsx("li", { children: v.titel }, v.pfad))) }), _jsx("p", { className: "klein gedaempft", children: `Sie zählen erst, wenn du sie bestätigst, und die Kernaussage schreibst du dort selbst. Alle zusammen wären etwa ${a.last_vorschlaege_min} Minuten mehr Wiederholung im ersten Monat.` })] })), a.vorschlaege_moeglich && (_jsxs(_Fragment, { children: [_jsx("button", { disabled: laeuft, onClick: () => void steuerung.hole("vorschlaege"), children: "Knoten vorschlagen lassen" }), _jsx("p", { className: "klein gedaempft", children: `Höchstens 7 Vorschläge landen im Eingang, nichts geht ohne dich ins Gehirn. Bestätigst du alle, sind das etwa ${a.last_moeglich_min} Minuten mehr Wiederholung im ersten Monat.` })] }))] }));
}
