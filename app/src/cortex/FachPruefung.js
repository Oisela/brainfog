import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { heuteLaden } from "../api";
import { Altpruefungen } from "../ansichten/Altpruefungen";
import { Pruefungsangaben } from "../ansichten/Pruefungsangaben";
import { datumText } from "../ansichten/faecher-darstellung";
import { FristNeu, inTagen } from "../tag/Home";
import { explorerApi } from "../explorer/api";
import { fristenLaden, lernmittelListe, lernmittelSetzen } from "./fachApi";
// "Fach: Prüfung" (0.8.20, S5; docs/entwurf/v0.8.20/semesterplan/index.html, "Fach: Prüfung"): what
// is decided for the subject. The exam details, what we learn with, the past exams. Tutor, Claude
// and the mock exams read the same details from `fach.md` and the journal.
const WAHL = [
    { wert: "durcharbeiten", text: "durcharbeiten" },
    { wert: "nachschlagen", text: "nur nachschlagen" },
    { wert: "nicht", text: "nicht" },
];
const ART = { blatt: "Blatt", altpruefung: "Altprüfung", datei: "Datei" };
/** "Womit wir lernen": a choice per file; "nicht" keeps it out of the proposals (core, F2). */
export function Lernmittel({ fachId }) {
    const [zeilen, setZeilen] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [stand, setStand] = useState(0);
    const [dateien, setDateien] = useState([]);
    // Picked with "+ Datei" but not decided yet: nothing is stored until a choice is made.
    const [neu, setNeu] = useState([]);
    useEffect(() => {
        let lebt = true;
        explorerApi
            .vaults()
            .then((vs) => Promise.all(vs.map((v) => explorerApi.baum(v.id))))
            .then((baeume) => lebt && setDateien(baeume.flatMap((b) => b.dateien).sort((a, b) => a.pfad.localeCompare(b.pfad))), () => { });
        return () => {
            lebt = false;
        };
    }, []);
    useEffect(() => {
        let lebt = true;
        lernmittelListe(fachId).then((z) => lebt && setZeilen(z), (e) => lebt && setFehler(String(e)));
        return () => {
            lebt = false;
        };
    }, [fachId, stand]);
    async function setzen(z, wert) {
        try {
            await lernmittelSetzen(fachId, z.datei, wert, z.text);
            setFehler(null);
            setStand((n) => n + 1);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const alle = zeilen && [...zeilen, ...neu.filter((n) => !zeilen.some((z) => z.datei === n.datei))];
    const waehlbar = dateien.filter((d) => !alle?.some((z) => z.datei === d.kennung));
    function dazu(kennung) {
        const d = dateien.find((x) => x.kennung === kennung);
        if (!d)
            return;
        const titel = d.pfad.split("/").pop() ?? d.pfad;
        setNeu((n) => [...n, { datei: d.kennung, titel, art: "datei", entscheidung: null, text: null }]);
    }
    return (_jsxs("section", { className: "stapel lernmittel", "aria-labelledby": `womit-${fachId}`, children: [_jsxs("h2", { id: `womit-${fachId}`, children: ["Womit wir lernen ", _jsx("small", { className: "klein gedaempft", children: "was entschieden ist" })] }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), alle && alle.length === 0 && _jsx("p", { className: "gedaempft klein", children: "Noch keine Bl\u00E4tter, Altpr\u00FCfungen oder Dateien im Plan." }), alle && alle.length > 0 && (_jsx("ul", { className: "liste-schlicht lernmittel-liste", children: alle.map((z) => (_jsxs("li", { className: z.entscheidung === "durcharbeiten" || !z.entscheidung ? undefined : "gedaempft", "data-testid": "lernmittel", children: [_jsxs("span", { children: [z.titel, " ", _jsxs("span", { className: "klein gedaempft", children: ["\u00B7 ", ART[z.art]] }), z.text && _jsxs("span", { className: "klein gedaempft", children: [" \u00B7 ", z.text] })] }), _jsxs("select", { "aria-label": `${z.titel}: womit wir lernen`, value: z.entscheidung ?? "", onChange: (e) => e.target.value && void setzen(z, e.target.value), children: [!z.entscheidung && _jsx("option", { value: "", children: "offen" }), WAHL.map((w) => (_jsx("option", { value: w.wert, children: w.text }, w.wert)))] })] }, z.datei))) })), waehlbar.length > 0 && (_jsxs("select", { "aria-label": "Datei dazunehmen", value: "", onChange: (e) => e.target.value && dazu(e.target.value), children: [_jsx("option", { value: "", children: "+ Datei" }), waehlbar.map((d) => (_jsx("option", { value: d.kennung, children: d.pfad }, d.kennung)))] }))] }));
}
/** "Anmeldung" (Entwurf "Fach: Prüfung"): the registration is a deadline, so this shows the
 *  subject's to-dos with a deadline and "+ Frist" preset with the subject; there is no own field. */
export function Anmeldung({ fach }) {
    const [fristen, setFristen] = useState(null);
    // The learning day for "bis Freitag" comes from the core (day change at 4 am), not from the app.
    const [lerntag, setLerntag] = useState(null);
    const [stand, setStand] = useState(0);
    useEffect(() => {
        let lebt = true;
        fristenLaden(fach.id).then((f) => lebt && setFristen(f.filter((x) => x.art === "todo")), () => lebt && setFristen([]));
        return () => {
            lebt = false;
        };
    }, [fach.id, stand]);
    useEffect(() => {
        heuteLaden().then((h) => setLerntag(h.lerntag), () => { });
    }, []);
    if (!fristen)
        return null;
    return (_jsxs("div", { className: "anmeldung", "data-testid": "anmeldung", children: [_jsxs("p", { children: [_jsx("span", { className: "etikett", children: "Anmeldung" }), " ", fristen.length === 0 ? (_jsx("span", { className: "gedaempft", children: "keine Frist angelegt" })) : (fristen.map((f, i) => (_jsxs("span", { children: [i > 0 && " · ", f.titel, " ", _jsxs("span", { className: "klein gedaempft", children: ["bis ", datumText(f.tag), " \u00B7 ", inTagen(f.tage)] })] }, `${f.id}-${i}`))))] }), lerntag && (_jsx(FristNeu, { faecher: [fach], lerntag: lerntag, fachVorgabe: fach.id, onAngelegt: async () => setStand((s) => s + 1) }))] }));
}
export function FachPruefung({ fach, onGeaendert, onProbe, version, }) {
    return (_jsxs("div", { role: "tabpanel", "aria-label": "Pr\u00FCfung", className: "stapel fach-pruefung", children: [_jsx(Pruefungsangaben, { fach: fach, onGeaendert: onGeaendert, immerOffen: true }), _jsx(Anmeldung, { fach: fach }), _jsx(Lernmittel, { fachId: fach.id }), _jsx(Altpruefungen, { fachId: fach.id, onProbe: onProbe, version: version })] }));
}
