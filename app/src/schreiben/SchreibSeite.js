import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { notizBestand, useNotizBestand } from "../notizen/bestand";
import { Seite } from "../notizen/Seite";
import { schreibenAuftrag, schreibenFehler, schreibenZaehlen, } from "./api";
import { AuftragAnlegen, AuftragListe, grenzenText, UebenListe, useUeben } from "./AuftragRand";
import { coach } from "./coach";
import { CoachZeile } from "./CoachZeile";
import { startStufe } from "./stufe";
import { textMelder } from "./textMelder";
/** Pause after a keystroke before the words are counted again: counting must never slow typing. */
export const ZAEHLEN_MS = 300;
/**
 * One text in "Schreiben": the note page (load, save, conflicts, outline) as a sheet like A4,
 * above only the file name, below the coach line. The coach hangs on the editor through
 * `erweiterungen`; the file never holds anything of it.
 */
export function SchreibSeite({ id, onZurueck, onOeffne }) {
    const { liste, faecher } = useNotizBestand();
    const [text, setText] = useState(null);
    const [zaehlung, setZaehlung] = useState(null);
    const [stufe, setStufe] = useState(startStufe);
    const [marken, setMarken] = useState(null);
    const [gliederung, setGliederung] = useState(false);
    // One coach per open text; it keeps its stage itself, so changing it never rebuilds the editor.
    const [ki, setKi] = useState(null);
    const [ueber, setUeber] = useState(null);
    const [wort, setWort] = useState(null);
    const [rand, setRand] = useState(null);
    const [auftrag, setAuftrag] = useState(null);
    // Counts the repaired words, so the list „Üben“ is read again after each one.
    const [fehlerZahl, setFehlerZahl] = useState(0);
    const [steuerung] = useState(() => coach(stufe, setMarken, setKi, setUeber, (falsch, richtig, versuche, loesung) => {
        // A failed log line only costs this word its place in the list; writing goes on.
        schreibenFehler(id, falsch, richtig, versuche, loesung).then(() => setFehlerZahl((n) => n + 1), () => { });
    }, setWort));
    const ueben = useUeben(rand === "ueben", fehlerZahl);
    const erweiterungen = useMemo(() => [textMelder(setText), steuerung.erweiterung], [steuerung]);
    const zeile = liste?.notizen.find((n) => n.id === id);
    // The title as a file name, as in the design: the file's own name starts with the note's ID.
    const datei = zeile ? `${zeile.titel || "Ohne Titel"}.md` : "";
    useEffect(() => {
        if (text === null)
            return;
        let lebt = true;
        const uhr = setTimeout(() => {
            schreibenZaehlen(text).then((z) => lebt && setZaehlung(z), 
            // Without a count the line simply shows none; writing goes on.
            () => lebt && setZaehlung(null));
        }, ZAEHLEN_MS);
        return () => {
            lebt = false;
            clearTimeout(uhr);
        };
    }, [text]);
    // The assignment: read when the text opens, again when the count changes (the core counts) and
    // after saving; the margin and the line ask for what it requires.
    useEffect(() => {
        let lebt = true;
        schreibenAuftrag(id).then((a) => lebt && setAuftrag(a), () => lebt && setAuftrag(null));
        return () => {
            lebt = false;
        };
    }, [id, zaehlung, rand]);
    function waehleRand(r) {
        setRand((alt) => (alt === r || (r === "auftrag" && alt === "anlegen") ? null : r));
    }
    function waehleStufe(s) {
        setStufe(s);
        steuerung.setzeStufe(s);
    }
    const kopf = (rechts) => (_jsxs("div", { className: "schreiben-kopf", children: [_jsx("button", { type: "button", className: "verweis", onClick: onZurueck, children: "Schreiben" }), _jsx("span", { className: "gedaempft", "aria-hidden": "true", children: "/" }), _jsx("span", { className: "schreiben-datei", "data-testid": "schreiben-datei", children: datei }), _jsx("span", { className: "schreiben-frei" }), rechts] }));
    return (_jsxs(_Fragment, { children: [_jsxs("div", { className: `schreiben-flaeche${rand ? " mit-rand" : ""}`, children: [_jsx(Seite, { id: id, faecher: faecher, stillBeiFehlen: true, onZurueck: onZurueck, onOeffne: onOeffne, onGeloescht: () => {
                            void notizBestand.laden();
                            onZurueck();
                        }, onTitelGeaendert: () => void notizBestand.laden(), erweiterungen: erweiterungen, kopf: kopf, gliederung: gliederung, onGliederung: () => setGliederung((g) => !g) }), rand && (_jsx("aside", { className: "schreiben-rand", "aria-label": rand === "ueben" ? "Wörter zum Üben" : "Auftrag", children: rand === "ueben" ? (_jsx(UebenListe, { liste: ueben })) : rand === "anlegen" ? (_jsx(AuftragAnlegen, { text: id, stand: auftrag, titelVon: (i) => liste?.notizen.find((n) => n.id === i)?.titel || "Ohne Titel", onFertig: () => setRand("auftrag") }, auftrag?.auftrag.stand ?? "neu")) : (_jsx(AuftragListe, { titel: zeile?.titel || "Ohne Titel", stand: auftrag, onAendern: () => setRand("anlegen") })) }))] }), _jsx(CoachZeile, { stufe: stufe, onStufe: waehleStufe, zaehlung: zaehlung, marken: marken, ki: ki, ueber: ueber, onUeberdenken: () => void steuerung.ueberdenke(id), wort: wort, onWortStimmt: () => void steuerung.wortStimmt(), rand: rand, onRand: waehleRand, verlangt: auftrag && grenzenText(auftrag.auftrag.woerter_min, auftrag.auftrag.woerter_max), uebenAnzahl: ueben?.length ?? null })] }));
}
