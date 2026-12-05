import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { blattAnsatzSetzen, blattAusPdf, blattNeu, blattSchreiben, blattStandSetzen, pdfStand, } from "../api";
import { Hilfe } from "../design/Hilfe";
import { Formeltext } from "../markdown/Formeltext";
import { useNavigation, useNotizNavigation } from "../layout/navigation";
import { Bearbeitfeld } from "./Bearbeiten";
import { abgabeText, nachAufgabe, standWort, uebungWort } from "./blatt-darstellung";
import { blattZweckSetzen, notationSetzen, uebungZweckSetzen } from "../cortex/fachApi";
import { PdfFenster } from "./PdfFenster";
import { Dialog } from "../design/Dialog";
import { explorerApi } from "../explorer/api";
import { whiteboardOeffnen } from "../brett/api";
import { tutorBrett } from "../brett/seite";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { blattDatei, blattWhiteboard } from "../cortex/aufgaben";
import { BlattUebung } from "../cortex/BlattUebung";
import "./blatt.css";
const STAENDE = ["allein", "hilfe", "offen"];
/** The ladder: first your own work, the tutor last. Every rung opens with a click. */
const LEITER = ["Eigener Ansatz", "Eigene Notiz", "Skriptstelle", "Hinweis", "Tutor"];
function Skriptstelle({ teil }) {
    const [pdf, setPdf] = useState(null);
    const [meldung, setMeldung] = useState(null);
    async function zeige(link) {
        try {
            const s = await pdfStand(link);
            if (s?.vorhanden)
                setPdf({ datei: s.datei, seite: s.seite ?? 1 });
            else
                setMeldung(s ? `${s.datei} liegt nicht auf diesem Gerät.` : "Das ist kein PDF auf diesem Gerät.");
        }
        catch (e) {
            setMeldung(String(e));
        }
    }
    if (!teil.quelle && !teil.link)
        return _jsx("p", { className: "klein gedaempft", children: "Keine Stelle hinterlegt." });
    return (_jsxs(_Fragment, { children: [teil.quelle && _jsx("p", { className: "klein", children: teil.quelle }), teil.link && !pdf && (_jsx("button", { className: "klein", onClick: () => void zeige(teil.link), children: "PDF zeigen" })), meldung && _jsx("p", { className: "klein gedaempft", children: meldung }), pdf && _jsx(PdfFenster, { datei: pdf.datei, seite: pdf.seite, onFehler: setMeldung })] }));
}
function Hilfeleiter({ blatt, teil, onGeaendert }) {
    const [stufe, setStufe] = useState(0);
    const [hinweise, setHinweise] = useState(1);
    const { geheZu } = useNavigation();
    const { oeffneNotiz } = useNotizNavigation();
    return (_jsxs("div", { className: "hilfeleiter", "data-testid": "hilfeleiter", children: [_jsxs("ol", { children: [_jsxs("li", { children: [_jsx("span", { className: "etikett", children: LEITER[0] }), _jsx(Bearbeitfeld, { name: `Dein Ansatz zu ${teil.nr}`, wert: teil.ansatz ?? "", platzhalter: "Wie w\u00FCrdest du anfangen?", onSpeichern: async (text) => {
                                    await blattAnsatzSetzen(blatt, teil.nr, text);
                                    onGeaendert();
                                } })] }), stufe >= 1 && (_jsxs("li", { children: [_jsx("span", { className: "etikett", children: LEITER[1] }), teil.notizen.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Noch keine Notiz zu dieser Aufgabe." })) : (_jsx("ul", { className: "liste-schlicht", children: teil.notizen.map((n) => (_jsx("li", { children: _jsx("button", { className: "verweis", onClick: () => oeffneNotiz(n.id), children: n.titel }) }, n.id))) }))] })), stufe >= 2 && (_jsxs("li", { children: [_jsx("span", { className: "etikett", children: LEITER[2] }), _jsx(Skriptstelle, { teil: teil })] })), stufe >= 3 && (_jsxs("li", { children: [_jsx("span", { className: "etikett", children: LEITER[3] }), teil.hinweise.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Kein Hinweis hinterlegt." })) : (_jsxs(_Fragment, { children: [teil.hinweise.slice(0, hinweise).map((h) => (_jsx("p", { className: "klein", children: h }, h))), hinweise < teil.hinweise.length && (_jsx("button", { className: "klein", onClick: () => setHinweise((n) => n + 1), children: "Noch ein Hinweis" }))] }))] })), stufe >= 4 && (_jsxs("li", { children: [_jsx("span", { className: "etikett", children: LEITER[4] }), _jsx("button", { onClick: () => geheZu("tutor"), children: "Zum Tutor" })] }))] }), stufe < LEITER.length - 1 && (_jsxs("button", { className: "klein", onClick: () => setStufe((s) => s + 1), children: ["Weiter: ", LEITER[stufe + 1]] }))] }));
}
function TeilZeile({ blatt, teil, onLektion, onGeaendert, uebung, }) {
    const [hilfe, setHilfe] = useState(uebung ?? false);
    const [fehler, setFehler] = useState(null);
    async function setze(stand) {
        if (stand === teil.stand)
            return;
        try {
            await blattStandSetzen(blatt.id, teil.nr, stand);
            setFehler(null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const titel = teil.titel ?? `Teilaufgabe ${teil.nr}`;
    const zeile = useRef(null);
    useEffect(() => {
        if (uebung)
            zeile.current?.focus();
    }, [uebung]);
    return (_jsxs("li", { className: "teil-zeile", "data-testid": "blatt-teil", ref: zeile, tabIndex: uebung ? -1 : undefined, children: [_jsx("span", { className: "nr", children: teil.nr }), _jsxs("span", { className: "teil-text", children: [teil.lektionen[0] ? (_jsx("button", { className: "verweis", onClick: () => onLektion(teil.lektionen[0], titel), children: _jsx(Formeltext, { text: titel }) })) : (_jsx(Formeltext, { text: titel })), teil.wieder && _jsx("span", { className: "status status-hilfe", children: "wieder dran" }), teil.abgabe && _jsx("span", { className: "klein gedaempft", children: abgabeText(teil.abgabe, teil.abgabe_ab) }), teil.themen.map((t) => (_jsx("span", { className: "chip", children: t }, t)))] }), _jsx("span", { className: "teil-stand", role: "group", "aria-label": `Stand von ${teil.nr}`, children: STAENDE.map((s) => (_jsx("button", { className: "segment", "aria-pressed": teil.stand === s, onClick: () => void setze(s), children: standWort(s) }, s))) }), _jsx("button", { className: "klein", "aria-expanded": hilfe, onClick: () => setHilfe((h) => !h), children: "Hilfe" }), hilfe && _jsx(Hilfeleiter, { blatt: blatt.id, teil: teil, onGeaendert: onGeaendert }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler }))] }));
}
const ZWECK_WORT = { verstehen: "zum Verstehen", koennen: "muss ich können" };
/** Two quiet segments; a click on the pressed one changes nothing. */
function Zweiwahl({ name, werte, wert, onWahl }) {
    const [fehler, setFehler] = useState(null);
    return (_jsxs("span", { className: "teil-stand", role: "group", "aria-label": name, children: [werte.map(([w, text]) => (_jsx("button", { className: "segment klein", "aria-pressed": w === wert, onClick: () => {
                    if (w !== wert)
                        onWahl(w).then(() => setFehler(null), (e) => setFehler(String(e)));
                }, children: text }, w))), fehler && (_jsx("span", { className: "klein fehler", role: "alert", children: fehler }))] }));
}
/** The switches of a subject (0.8.21, A3): exercise sheets to understand or to master, and whose
 *  notation the solutions use. Small, above the sheets; each sheet can differ. */
export function FachSchalter({ fach, onGeaendert }) {
    return (_jsxs("p", { className: "fach-schalter klein", "data-testid": "fach-schalter", children: [_jsx("span", { className: "gedaempft", children: "\u00DCbungen" }), _jsx(Zweiwahl, { name: "\u00DCbungen im Fach", werte: [["verstehen", ZWECK_WORT.verstehen], ["koennen", ZWECK_WORT.koennen]], wert: fach.uebung_zweck ?? "koennen", onWahl: (z) => uebungZweckSetzen(fach.id, z).then(onGeaendert) }), _jsx("span", { className: "gedaempft", children: "Schreibweise" }), _jsx(Zweiwahl, { name: "Schreibweise im Fach", werte: [["skriptum", "Skriptum"], ["eigen", "meine Notation"]], wert: fach.notation ?? "skriptum", onWahl: (n) => notationSetzen(fach.id, n).then(onGeaendert) })] }));
}
/** Per task the boxes of its parts with their state from the whiteboard (0.8.21, A3). */
function AufgabenKaestchen({ teile }) {
    return (_jsx("ul", { className: "aufgaben-kaestchen", "aria-label": "Stand je Aufgabe", "data-testid": "aufgaben-kaestchen", children: nachAufgabe(teile).map((g) => (_jsxs("li", { children: [_jsx("span", { className: "nr", children: g.aufgabe }), g.teile.map(({ teil, zeichen }) => {
                    const text = `${teil.nr}: ${uebungWort(teil.uebung)}`;
                    return (_jsx("span", { className: `kaestchen uebung-${teil.uebung}`, "aria-label": text, title: text, children: zeichen }, teil.nr));
                })] }, g.aufgabe))) }));
}
/** The sheet opened: its deadlines stay editable, its parts carry where they stand. */
function BlattOffen({ blatt, onLektion, onGeaendert, uebung, }) {
    const aendere = (teil) => blattSchreiben({ id: blatt.id, fach: blatt.fach, ...teil }).then(onGeaendert);
    return (_jsxs("div", { className: "blatt-offen", children: [_jsxs("div", { className: "blatt-felder", children: [_jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Name" }), _jsx(Bearbeitfeld, { name: "Name des Blatts", wert: blatt.titel, onSpeichern: (titel) => aendere({ titel }) })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Abgabe" }), _jsx(Bearbeitfeld, { name: "Abgabe", art: "date", wert: blatt.abgabe?.slice(0, 10) ?? "", onSpeichern: (abgabe) => aendere({ abgabe }) })] }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "M\u00F6glich ab" }), _jsx(Bearbeitfeld, { name: "Abgabe m\u00F6glich ab", art: "date", wert: blatt.abgabe_ab?.slice(0, 10) ?? "", onSpeichern: (abgabe_ab) => aendere({ abgabe_ab }) })] }), _jsxs("div", { children: [_jsx("span", { className: "etikett", children: "\u00DCbungen" }), _jsx(Zweiwahl, { name: "\u00DCbungen in diesem Blatt", werte: [["verstehen", ZWECK_WORT.verstehen], ["koennen", ZWECK_WORT.koennen]], wert: blatt.zweck, onWahl: (z) => blattZweckSetzen(blatt.id, z).then(onGeaendert) })] })] }), blatt.teile.length > 0 && _jsx(AufgabenKaestchen, { teile: blatt.teile }), blatt.teile.length === 0 ? (_jsx("p", { className: "gedaempft klein", children: "Dieses Blatt hat noch keine Teilaufgaben." })) : (_jsx("ul", { className: "teil-liste", children: blatt.teile.map((t) => (_jsx(TeilZeile, { blatt: blatt, teil: t, onLektion: onLektion, onGeaendert: onGeaendert, uebung: t.nr === uebung?.nr }, t.nr === uebung?.nr ? "uebung-" + t.nr : t.nr))) }))] }));
}
/** A sheet by hand: name, deadline, parts. Everything else can come later. With a PDF the core
 * reads name and numbers from it (0.8.21, T1b); what is typed counts over what it reads. */
export function BlattNeu({ fachId, onFertig, onAbbrechen, }) {
    const [titel, setTitel] = useState("");
    const [abgabe, setAbgabe] = useState("");
    const [nummern, setNummern] = useState("");
    const [pdf, setPdf] = useState("");
    const [fehler, setFehler] = useState(null);
    // The ref blocks a second click before React has drawn the disabled button.
    const [legtAn, setLegtAn] = useState(false);
    const legtAnRef = useRef(false);
    const ausPdf = (trocken) => blattAusPdf({
        fach: fachId,
        pdf: pdf.trim(),
        titel: titel.trim() || undefined,
        abgabe: abgabe || undefined,
        nummern: nummern.trim() || undefined,
        trocken,
    });
    async function einmal(tun) {
        if (legtAnRef.current)
            return;
        legtAnRef.current = true;
        setLegtAn(true);
        setFehler(null);
        try {
            await tun();
        }
        catch (x) {
            setFehler(String(x));
        }
        finally {
            legtAnRef.current = false;
            setLegtAn(false);
        }
    }
    function anlegen(e) {
        e.preventDefault();
        void einmal(async () => {
            if (pdf.trim()) {
                const b = await ausPdf(false);
                if (b.id)
                    onFertig(b.id);
            }
            else {
                onFertig(await blattNeu(fachId, titel, abgabe, nummern));
            }
        });
    }
    function lesen() {
        void einmal(async () => {
            const b = await ausPdf(true);
            setTitel(b.titel);
            setNummern(b.nummern.join(", "));
        });
    }
    return (_jsxs("form", { className: "blatt-neu", "data-testid": "blatt-neu", onSubmit: anlegen, children: [_jsx("input", { "aria-label": "Name des Blatts", placeholder: "Blatt 3", autoFocus: true, value: titel, onChange: (e) => setTitel(e.target.value) }), _jsx("input", { "aria-label": "Abgabe", type: "date", value: abgabe, onChange: (e) => setAbgabe(e.target.value) }), _jsx("input", { "aria-label": "Teilaufgaben", placeholder: "5 oder 1a, 1b, 2", value: nummern, onChange: (e) => setNummern(e.target.value) }), _jsx("input", { "aria-label": "PDF des Blatts", placeholder: "PDF, z. B. blatt3.pdf", value: pdf, onChange: (e) => setPdf(e.target.value) }), _jsx("button", { type: "button", disabled: legtAn || !pdf.trim(), onClick: lesen, children: "Aus PDF lesen" }), _jsx("button", { className: "primaer", type: "submit", disabled: legtAn || (!titel.trim() && !pdf.trim()), children: "Anlegen" }), _jsx("button", { type: "button", onClick: onAbbrechen, children: "Abbrechen" }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler }))] }));
}
/** The sheets of a subject in chapter order, with their existing details below the cards. */
export function Blaetter({ blaetter, kapitel = [{ titel: "", blaetter }], offen, onOffen, onLektion, onGeaendert, }) {
    return (_jsxs("section", { className: "blaetter", "aria-labelledby": "blaetter-titel", "data-testid": "blaetter", children: [_jsx("h3", { id: "blaetter-titel", children: _jsx(Hilfe, { name: "Bl\u00E4tter", text: "\u201EAllein\u201C z\u00E4hlt als guter Beleg, \u201Emit Hilfe\u201C h\u00F6chstens wie \u201Eschwer\u201C und kommt sp\u00E4ter wieder dran. Abgaben \u00E4nderst du hier jederzeit.", children: "Bl\u00E4tter" }) }), kapitel.map((k) => (_jsxs("div", { className: "blatt-kapitel", children: [k.titel && _jsx("h4", { children: k.titel }), _jsx("ul", { className: "blatt-raster", children: k.blaetter.map((b) => (_jsx(BlattKachel, { blatt: b, offen: offen === b.id, onOffen: () => onOffen(b.id), onUmschalten: () => onOffen(offen === b.id ? null : b.id), onLektion: onLektion, onGeaendert: onGeaendert }, b.id))) })] }, k.titel)))] }));
}
function BlattKachel({ blatt, offen, onOffen, onUmschalten, onLektion, onGeaendert, }) {
    const { geheZu } = useNavigation();
    const [pdf, setPdf] = useState(null);
    const [uebung, setUebung] = useState(null);
    const [teilUebung, setTeilUebung] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [wartet, setWartet] = useState(false);
    const anfrage = useRef(null);
    useEffect(() => () => anfrage.current?.abort(), []);
    async function aktion(lauf) {
        if (anfrage.current)
            return;
        const controller = new AbortController();
        anfrage.current = controller;
        setFehler(null);
        setWartet(true);
        try {
            await lauf(controller.signal);
        }
        catch (e) {
            if (!controller.signal.aborted)
                setFehler(e instanceof Error ? e.message : String(e));
        }
        finally {
            anfrage.current = null;
            if (!controller.signal.aborted)
                setWartet(false);
        }
    }
    const f = blatt.frist;
    const nah = f !== null && f.tage >= 0 && f.tage <= 3;
    // The core names the part to go on with (`weiter`) and whether anything is done (`begonnen`).
    const naechste = blatt.teile.find((t) => t.nr === blatt.weiter);
    const stand = blatt.teile.length > 0 && !naechste ? "fertig" : blatt.begonnen ? "angefangen" : "offen";
    const link = blatt.link;
    const pdfQuelle = pdf?.quelle;
    function starte() {
        if (!naechste)
            return;
        const nr = naechste.nr;
        const direkt = () => {
            setTeilUebung({ nr });
            onOffen();
        };
        const lektion = naechste.lektionen[0];
        if (lektion) {
            onLektion(lektion, naechste.titel ?? `Teilaufgabe ${nr}`);
            return;
        }
        const nummer = /^(\d+)([a-z]?)$/i.exec(nr.trim());
        if (link && nummer && Number(nummer[1]) > 0) {
            void aktion(async (signal) => {
                const quelle = await blattDatei(link);
                if (signal.aborted)
                    return;
                if (quelle && /\.(pdf|md)$/i.test(quelle.datei.pfad)) {
                    setUebung({
                        datei: quelle.datei.kennung,
                        nr,
                        aufgabe: Number(nummer[1]),
                        buchstabe: nummer[2].toLowerCase(),
                    });
                }
                else {
                    direkt();
                }
            });
        }
        else {
            direkt();
        }
    }
    return (_jsxs("li", { className: offen ? "blatt-raster-offen" : undefined, children: [_jsxs("article", { 
                // "blatt-offen" is the opened sheet below (blatt.css); an untouched one must not take its grid.
                className: `blatt-kachel-karte blatt-${stand === "offen" ? "unberuehrt" : stand}`, "data-testid": "blatt-zeile", children: [_jsx("h5", { children: _jsx("button", { className: "verweis", "aria-expanded": offen, onClick: () => {
                                setTeilUebung(null);
                                onUmschalten();
                            }, children: _jsx(Formeltext, { text: blatt.titel }) }) }), naechste && blatt.begonnen && (_jsx("button", { className: "klein blatt-weiter", disabled: wartet, onClick: starte, children: "Weitermachen" })), f && _jsx("span", { className: nah ? "blatt-frist nah klein" : "blatt-frist klein", children: abgabeText(f.bis, f.ab) }), _jsxs("span", { className: "blatt-stand klein", "aria-label": `${blatt.allein} allein, ${blatt.hilfe} mit Hilfe, ${blatt.offen} offen`, children: [blatt.teile.length, " ", blatt.teile.length === 1 ? "Aufgabe" : "Aufgaben", " \u00B7 ", stand] }), _jsx("ul", { className: "blatt-punkte", "aria-label": "Stand der Aufgaben", children: blatt.teile.map((t) => {
                            const text = `Aufgabe ${t.nr}: ${standWort(t.stand)}`;
                            return _jsx("li", { className: `${t.stand} uebung-${t.uebung}`, "aria-label": text, title: text }, t.nr);
                        }) }), _jsxs("div", { className: "blatt-kachel-aktionen", children: [link && (_jsxs(_Fragment, { children: [_jsx("button", { className: "klein", disabled: wartet, onClick: () => void aktion(async (signal) => {
                                            const quelle = await blattDatei(link);
                                            if (signal.aborted)
                                                return;
                                            if (quelle && /\.pdf$/i.test(quelle.datei.pfad)) {
                                                const seite = Number(/[#&]page=(\d+)/.exec(link)?.[1]) || 1;
                                                setPdf({ datei: quelle.datei.pfad, seite, quelle });
                                                return;
                                            }
                                            const s = await pdfStand(link);
                                            if (!s?.vorhanden)
                                                throw new Error(s?.hinweis ?? "Das PDF liegt nicht auf diesem Gerät.");
                                            if (!signal.aborted)
                                                setPdf({ datei: s.datei, seite: s.seite ?? 1 });
                                        }), children: "PDF" }), _jsx("button", { className: "klein", disabled: wartet, onClick: () => void aktion(async (signal) => {
                                            const quelle = await blattDatei(link);
                                            const brett = quelle && await blattWhiteboard(quelle.datei.kennung, signal);
                                            if (signal.aborted)
                                                return;
                                            if (!brett)
                                                throw new Error("Zu diesem Blatt gibt es noch kein Übungs-Whiteboard.");
                                            const s = await whiteboardOeffnen(brett.id);
                                            tutorBrett.setze({ art: "brett", brett: s.id, titel: s.titel });
                                            await freiSteuerung.frisch();
                                            if (!signal.aborted)
                                                geheZu("tutor");
                                        }), children: "Whiteboard" })] })), naechste && !blatt.begonnen && (_jsx("button", { className: "primaer klein", disabled: wartet, onClick: starte, children: "\u00DCbung starten" }))] }), fehler && _jsx("p", { className: "fehler klein", role: "alert", children: fehler })] }), offen && (_jsx(BlattOffen, { blatt: blatt, onLektion: onLektion, onGeaendert: onGeaendert, uebung: teilUebung })), pdf && (_jsxs(Dialog, { className: "blatt-pdf-dialog", label: `PDF zu ${blatt.titel}`, onSchliessen: () => setPdf(null), portal: true, children: [_jsx("button", { onClick: () => setPdf(null), children: "Schlie\u00DFen" }), _jsx(PdfFenster, { datei: pdf.datei, seite: pdf.seite, kennung: pdfQuelle?.datei.kennung, lesen: pdfQuelle ? () => explorerApi.lesen(pdfQuelle.vault, pdfQuelle.datei.kennung) : undefined, onFehler: (e) => {
                            setPdf(null);
                            setFehler(e);
                        } })] })), uebung && _jsx(BlattUebung, { ...uebung, titel: blatt.titel, pruefung: blatt.id, onZu: () => setUebung(null) })] }));
}
