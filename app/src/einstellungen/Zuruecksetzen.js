import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { faecherUebersicht } from "../api";
import { Dialog } from "../design/Dialog";
import { zuruecksetzenAufheben, zuruecksetzenAusfuehren, zuruecksetzenListe, zuruecksetzenVorschau, zuruecksetzenVorschlaege, zuruecksetzenVorschlagLassen, } from "./befehle";
import { fehlerText } from "./meldungen";
import "./zuruecksetzen.css";
const BLEIBT = "Material, Lektionen, Tafeln, Themen, Plan und Fristen";
/** Today as `YYYY-MM-DD` in local time: the latest day the date field offers. */
function heuteIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** „1. 12. 2026“ from the date part of an ISO string, in the offset it was written in. */
export function tagText(iso) {
    const [j, m, t] = iso.slice(0, 10).split("-").map(Number);
    return `${t}. ${m}. ${j}`;
}
/** „Optik, alles vor dem 1. 12. 2026“: what a reset forgets, for the window and the list. */
export function bereichText(fach, vor) {
    return `${fach ?? "Alle Fächer"}, alles ${vor ? `vor dem ${tagText(vor)}` : "bis heute"}`;
}
/** The lines of the confirmation window, from the numbers the core computed. */
export function vorschauZeilen(v, verlauf) {
    const z = [
        `${v.karten} ${v.karten === 1 ? "Karte wandert" : "Karten wandern"} in den Papierkorb`,
        `${v.wiederholungen} ${v.wiederholungen === 1 ? "Wiederholung zählt" : "Wiederholungen zählen"} nicht mehr (die Wiederholung beginnt neu)`,
        `Stufen und Belege im Gehirn zählen nicht mehr${v.belege > 0 ? ` (${v.belege})` : ""}`,
    ];
    if (verlauf)
        z.push("Verlauf und Lernzeit davor werden ausgeblendet");
    return z;
}
function zeileText(z) {
    // `bis` at the moment of the reset is „bis heute“, otherwise 00:00 of the chosen day.
    const vor = z.bis === z.t ? null : z.bis;
    const fach = z.fach ? (z.fach_titel ?? "ein gelöschtes Fach") : null;
    return `${tagText(z.t)} · ${bereichText(fach, vor)}${z.verlauf ? " · mit Verlauf" : ""}`;
}
/** Settings › Lernen: forget the learning state, with the numbers first and undo at any time. */
export function LernstandZuruecksetzen() {
    const [faecher, setFaecher] = useState([]);
    const [fach, setFach] = useState("");
    const [mitDatum, setMitDatum] = useState(false);
    const [datum, setDatum] = useState("");
    const [verlauf, setVerlauf] = useState(false);
    const [liste, setListe] = useState(null);
    const [vorschlaege, setVorschlaege] = useState([]);
    // The window shows the choice it was opened with: the form, or a proposal of the tutor.
    const [fenster, setFenster] = useState(null);
    const [meldung, setMeldung] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    function neuLaden() {
        zuruecksetzenListe().then(setListe, (e) => setMeldung({ text: fehlerText(e), fehler: true }));
        zuruecksetzenVorschlaege().then(setVorschlaege, () => setVorschlaege([]));
    }
    useEffect(() => {
        faecherUebersicht().then((u) => setFaecher(u.faecher), () => setFaecher([]));
        neuLaden();
    }, []);
    const auswahl = {
        fach: fach || null,
        vor: mitDatum ? datum || null : null,
        verlauf,
    };
    const fachTitel = faecher.find((f) => f.id === fach)?.titel ?? null;
    async function ansehen(a = auswahl, titel = fachTitel, vorschlag = null) {
        if (mitDatum && !datum && !vorschlag) {
            setMeldung({ text: "Bitte ein Datum wählen.", fehler: true });
            return;
        }
        setMeldung(null);
        setLaeuft(true);
        try {
            setFenster({ zahlen: await zuruecksetzenVorschau(a), auswahl: a, titel, vorschlag });
        }
        catch (e) {
            setMeldung({ text: fehlerText(e), fehler: true });
        }
        finally {
            setLaeuft(false);
        }
    }
    /** „Ansehen …“: the form takes the proposal, and the window opens with its numbers. */
    function vorschlagAnsehen(v) {
        setFach(v.fach ?? "");
        setMitDatum(!!v.vor);
        setDatum(v.vor ?? "");
        setVerlauf(v.verlauf);
        const titel = v.fach ? (v.fach_titel ?? "ein gelöschtes Fach") : null;
        void ansehen({ fach: v.fach ?? null, vor: v.vor ?? null, verlauf: v.verlauf }, titel, v.vorschlag);
    }
    async function lassen(id) {
        setLaeuft(true);
        try {
            await zuruecksetzenVorschlagLassen(id);
            neuLaden();
        }
        catch (e) {
            setMeldung({ text: fehlerText(e), fehler: true });
        }
        finally {
            setLaeuft(false);
        }
    }
    async function bestaetigen() {
        if (!fenster)
            return;
        setLaeuft(true);
        try {
            await zuruecksetzenAusfuehren(fenster.auswahl, fenster.vorschlag);
            setFenster(null);
            setMeldung({ text: "Zurückgesetzt. Rückgängig geht jederzeit hier unten.", fehler: false });
            neuLaden();
        }
        catch (e) {
            setMeldung({ text: fehlerText(e), fehler: true });
        }
        finally {
            setLaeuft(false);
        }
    }
    async function rueckgaengig(id) {
        setLaeuft(true);
        try {
            await zuruecksetzenAufheben(id);
            setMeldung({ text: "Rückgängig gemacht.", fehler: false });
            neuLaden();
        }
        catch (e) {
            setMeldung({ text: fehlerText(e), fehler: true });
        }
        finally {
            setLaeuft(false);
        }
    }
    return (_jsxs("div", { className: "zuruecksetzen", children: [vorschlaege.map((v) => (_jsxs("div", { className: "einstellung zuruecksetzen-vorschlag", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: "Vom Tutor" }), _jsxs("span", { children: ["Vorschlag: ", bereichText(v.fach ? (v.fach_titel ?? "ein gelöschtes Fach") : null, v.vor ?? null)] }), _jsxs("span", { className: "einstellung-beschreibung", children: ["\u201E", v.grund, "\u201C"] })] }), _jsxs("div", { className: "einstellung-wert", children: [_jsx("button", { type: "button", disabled: laeuft, onClick: () => vorschlagAnsehen(v), children: "Ansehen \u2026" }), _jsx("button", { type: "button", disabled: laeuft, onClick: () => void lassen(v.vorschlag), children: "Lassen" })] })] }, v.vorschlag))), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx("label", { className: "einstellung-name", htmlFor: "zs-bereich", children: "Bereich" }) }), _jsx("div", { className: "einstellung-wert", children: _jsxs("select", { id: "zs-bereich", value: fach, onChange: (e) => setFach(e.target.value), children: [_jsx("option", { value: "", children: "Alle F\u00E4cher" }), faecher.map((f) => (_jsx("option", { value: f.id, children: f.titel }, f.id)))] }) })] }), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx("span", { className: "einstellung-name", id: "zs-vergessen", children: "Vergessen" }) }), _jsxs("div", { className: "einstellung-wert", role: "radiogroup", "aria-labelledby": "zs-vergessen", children: [_jsxs("label", { children: [_jsx("input", { type: "radio", name: "zs-bis", checked: !mitDatum, onChange: () => setMitDatum(false) }), " alles bis heute"] }), _jsxs("label", { children: [_jsx("input", { type: "radio", name: "zs-bis", checked: mitDatum, onChange: () => setMitDatum(true) }), " alles vor dem"] }), _jsx("input", { type: "date", "aria-label": "Datum", max: heuteIso(), value: datum, disabled: !mitDatum, onChange: (e) => setDatum(e.target.value) })] })] }), _jsxs("div", { className: "einstellung", children: [_jsx("div", { className: "einstellung-text", children: _jsx("label", { className: "einstellung-name", htmlFor: "zs-verlauf", children: "Auch Verlauf und Lernzeit vergessen" }) }), _jsx("div", { className: "einstellung-wert", children: _jsx("input", { id: "zs-verlauf", type: "checkbox", checked: verlauf, onChange: (e) => setVerlauf(e.target.checked) }) })] }), _jsx("p", { children: _jsx("button", { type: "button", className: "gefahr", disabled: laeuft, onClick: () => void ansehen(), children: "Zur\u00FCcksetzen \u2026" }) }), _jsxs("p", { className: "klein gedaempft", children: ["Bleibt immer: ", BLEIBT, "."] }), meldung && (_jsx("p", { className: meldung.fehler ? "fehler klein" : "klein gedaempft", role: "status", children: meldung.text })), _jsx("h3", { className: "einstellung-name", children: "Bisher zur\u00FCckgesetzt" }), _jsxs("ul", { className: "zuruecksetzen-liste", "data-testid": "zuruecksetzen-liste", children: [liste?.length === 0 && _jsx("li", { className: "gedaempft", children: "noch nie" }), liste?.map((z) => (_jsxs("li", { children: [_jsxs("span", { children: [zeileText(z), z.aufgehoben && _jsx("i", { children: " \u00B7 r\u00FCckg\u00E4ngig gemacht" })] }), !z.aufgehoben && (_jsx("button", { type: "button", disabled: laeuft, onClick: () => void rueckgaengig(z.id), children: "R\u00FCckg\u00E4ngig" }))] }, z.id)))] }), fenster && (_jsxs(Dialog, { "aria-labelledby": "zs-fenster-titel", onSchliessen: () => setFenster(null), portal: true, children: [_jsx("h2", { id: "zs-fenster-titel", children: "Lernstand zur\u00FCcksetzen?" }), _jsxs("p", { children: [bereichText(fenster.titel, fenster.auswahl.vor), ":"] }), _jsx("ul", { children: vorschauZeilen(fenster.zahlen, fenster.auswahl.verlauf).map((z) => (_jsx("li", { children: z }, z))) }), _jsxs("p", { className: "klein gedaempft", children: ["Bleibt: ", BLEIBT, ". R\u00FCckg\u00E4ngig geht jederzeit."] }), _jsxs("p", { className: "zuruecksetzen-knoepfe", children: [_jsx("button", { type: "button", onClick: () => setFenster(null), children: "Abbrechen" }), _jsx("button", { type: "button", className: "primaer", disabled: laeuft, onClick: () => void bestaetigen(), children: "Zur\u00FCcksetzen" })] })] }))] }));
}
