import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { Markdown } from "../markdown/Markdown";
import { ideenListe, ideeSetzen, } from "../einstellungen/befehle";
import { fehlerText } from "../einstellungen/meldungen";
import { rang, SortKopf, sortiert } from "./tabelle";
// Display names only; which values exist and which count as active comes from `lern_core::ideen`.
const NAMEN = {
    vorschlag: "Vorschlag",
    offen: "Offen",
    geplant: "Geplant",
    "in-arbeit": "In Arbeit",
    erledigt: "Erledigt",
    verworfen: "Verworfen",
    hoch: "Hoch",
    mittel: "Mittel",
    niedrig: "Niedrig",
};
const name = (wert) => NAMEN[wert] ?? wert;
export function IdeeZeile({ idee, statusWerte, onStatusWechsel }) {
    const [fehler, setFehler] = useState(null);
    // A status the core does not know (written by hand) gets its own option, so it is shown
    // as it is and only replaced when the user picks another one.
    const optionen = statusWerte.includes(idee.status) ? statusWerte : [idee.status, ...statusWerte];
    async function waehle(status) {
        setFehler(null);
        try {
            await onStatusWechsel(idee.id, status);
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
    }
    return (_jsxs("tr", { className: "idee-eintrag", "data-testid": "idee-eintrag", "data-id": idee.id, "data-status": idee.status, children: [_jsx("td", { className: "bau-datum gedaempft", children: idee.zeile }), _jsxs("td", { className: "bau-text", children: [idee.text.trim() ? (_jsxs("details", { children: [_jsx("summary", { children: idee.titel }), _jsx("div", { className: "idee-text", children: _jsx(Markdown, { text: idee.text }) })] })) : (_jsx("span", { className: "bau-titel", children: idee.titel })), _jsxs("span", { className: "klein gedaempft idee-id", children: ["#", idee.id] })] }), _jsx("td", { children: idee.prio && _jsx("span", { className: `prio-chip prio-${idee.prio}`, children: name(idee.prio) }) }), _jsx("td", { children: idee.quelle && _jsx("span", { className: "art-chip", children: idee.quelle }) }), _jsxs("td", { children: [_jsx("select", { className: "idee-status-wahl", "aria-label": `Status von ${idee.titel}`, value: idee.status, onChange: (e) => void waehle(e.target.value), children: optionen.map((s) => (_jsx("option", { value: s, children: statusWerte.includes(s) ? name(s) : `${s} (unbekannt)` }, s))) }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler }))] })] }));
}
/** The ideas as a table, sortable by their place in ideen.md (newest last there) and by status. */
function IdeenTabelle({ ideen, statusWerte, onStatusWechsel }) {
    const [sortierung, setSortierung] = useState({ spalte: "datum", ab: true });
    const zeilen = sortierung.spalte === "datum"
        ? sortiert(ideen, (i) => i.zeile, sortierung.ab)
        : sortiert(ideen, (i) => rang(statusWerte, i.status), sortierung.ab);
    return (_jsx("div", { className: "bau-tabelle-huelle", children: _jsxs("table", { className: "blatt-tabelle bau-tabelle", "aria-label": "Ideenliste", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx(SortKopf, { spalte: "datum", sortierung: sortierung, onSortiere: setSortierung, children: "Zeile" }), _jsx("th", { scope: "col", children: "Idee" }), _jsx("th", { scope: "col", children: "Prio" }), _jsx("th", { scope: "col", children: "Quelle" }), _jsx(SortKopf, { spalte: "status", sortierung: sortierung, onSortiere: setSortierung, children: "Status" })] }) }), _jsx("tbody", { children: zeilen.map((idee) => (_jsx(IdeeZeile, { idee: idee, statusWerte: statusWerte, onStatusWechsel: onStatusWechsel }, idee.id))) })] }) }));
}
export function NeueIdeeForm({ prioWerte, onNeu }) {
    const [offen, setOffen] = useState(false);
    const [titel, setTitel] = useState("");
    const [prio, setPrio] = useState("");
    const [text, setText] = useState("");
    const [beschaeftigt, setBeschaeftigt] = useState(false);
    const [fehler, setFehler] = useState(null);
    async function onSubmit(e) {
        e.preventDefault();
        const t = titel.trim();
        if (!t)
            return;
        setBeschaeftigt(true);
        setFehler(null);
        try {
            await onNeu({
                titel: t,
                prio: prio ? prio : null,
                text: text.trim() ? text.trim() : null,
                // Tells ideas from the app apart from `mcp` ones (docs/FORMAT.md, "Ideen").
                quelle: "nutzer",
            });
            setTitel("");
            setPrio("");
            setText("");
            setOffen(false);
        }
        catch (err) {
            setFehler(fehlerText(err));
        }
        finally {
            setBeschaeftigt(false);
        }
    }
    return (_jsxs("details", { className: "neue-idee-kasten", open: offen, onToggle: (e) => setOffen(e.currentTarget.open), children: [_jsx("summary", { className: "neue-idee-schalter", children: "+ Neue Idee vorschlagen" }), _jsxs("form", { className: "neue-idee-form", onSubmit: (e) => void onSubmit(e), children: [fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })), _jsxs("div", { className: "form-zeile", children: [_jsx("label", { htmlFor: "neue-idee-titel", children: "Titel" }), _jsx("input", { id: "neue-idee-titel", type: "text", required: true, maxLength: 200, value: titel, placeholder: "Kurzer, pr\u00E4gnanter Titel", onChange: (e) => setTitel(e.target.value), disabled: beschaeftigt })] }), _jsxs("div", { className: "form-zeile", children: [_jsx("label", { htmlFor: "neue-idee-prio", children: "Priorit\u00E4t (optional)" }), _jsxs("select", { id: "neue-idee-prio", value: prio, onChange: (e) => setPrio(e.target.value), disabled: beschaeftigt, children: [_jsx("option", { value: "", children: "Ohne Prio" }), prioWerte.map((p) => (_jsx("option", { value: p, children: name(p) }, p)))] })] }), _jsxs("div", { className: "form-zeile", children: [_jsx("label", { htmlFor: "neue-idee-text", children: "Beschreibung (optional, Markdown)" }), _jsx("textarea", { id: "neue-idee-text", rows: 4, value: text, placeholder: "Worum geht es? Was ist das Ziel?", onChange: (e) => setText(e.target.value), disabled: beschaeftigt })] }), _jsx("button", { type: "submit", disabled: beschaeftigt || !titel.trim(), children: beschaeftigt ? "Speichere …" : "Idee anlegen" })] })] }));
}
/** Puts the idea the core returned into the list, replacing one with the same id. */
function mitIdee(prev, idee) {
    if (prev.art !== "da")
        return prev;
    const alt = prev.daten.ideen;
    const ideen = alt.some((i) => i.id === idee.id)
        ? alt.map((i) => (i.id === idee.id ? idee : i))
        : [...alt, idee];
    return { art: "da", daten: { ...prev.daten, ideen, vorhanden: true } };
}
export function SeiteIdeen() {
    const [stand, setStand] = useState({ art: "laedt" });
    const [filter, setFilter] = useState("aktiv");
    const lade = useCallback(() => {
        let aktiv = true;
        ideenListe().then((daten) => aktiv && setStand({ art: "da", daten }), (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }));
        return () => {
            aktiv = false;
        };
    }, []);
    useEffect(lade, [lade]);
    // Both take the idea the core wrote; a failed write throws to the caller, which shows it.
    const onStatusWechsel = useCallback(async (id, status) => {
        const g = await ideeSetzen({ id, status });
        setStand((prev) => mitIdee(prev, g.idee));
    }, []);
    const onNeu = useCallback(async (aenderung) => {
        const g = await ideeSetzen(aenderung);
        setStand((prev) => mitIdee(prev, g.idee));
    }, []);
    const daten = stand.art === "da" ? stand.daten : null;
    const gefiltert = useMemo(() => {
        if (!daten)
            return [];
        switch (filter) {
            case "alle":
                return daten.ideen;
            case "aktiv":
                return daten.ideen.filter((i) => daten.aktiv_werte.includes(i.status));
            default:
                return daten.ideen.filter((i) => i.status === filter);
        }
    }, [daten, filter]);
    const aktivAnzahl = daten ? daten.ideen.filter((i) => daten.aktiv_werte.includes(i.status)).length : null;
    // Known statuses first, then unknown ones from the file, so each has a filter button.
    const filterStatus = daten
        ? [...new Set([...daten.status_werte, ...daten.ideen.map((i) => i.status)])]
        : [];
    return (_jsxs("section", { "aria-labelledby": "h-ideen", children: [_jsxs("h2", { id: "h-ideen", className: "mit-aktion", children: [_jsx(Hilfe, { name: "Ideen", text: "Ideen f\u00FCr die Plattform selbst, gesammelt in ideen.md im Vault. Du, die Leitung und MCP-Werkzeuge greifen auf dieselbe Liste zu.", children: "Ideen" }), aktivAnzahl !== null && _jsxs("span", { className: "anzahl", children: [aktivAnzahl, " aktiv"] }), _jsx("button", { type: "button", className: "verweis", onClick: () => void lade(), children: "Neu lesen" })] }), stand.art === "laedt" && _jsx("p", { className: "gedaempft", children: "Ideen werden gelesen \u2026" }), stand.art === "fehler" && _jsx("p", { className: "fehler", children: stand.text }), stand.art === "da" && (_jsxs(_Fragment, { children: [daten && !daten.vorhanden && daten.ideen.length === 0 && (_jsxs("p", { className: "gedaempft", children: ["Die Datei ", _jsx("code", { children: "ideen.md" }), " existiert noch nicht im Vault. Sobald die erste Idee angelegt wird, wird sie erstellt."] })), daten && daten.kaputt.length > 0 && (_jsxs("div", { className: "kaputt-hinweis", "data-testid": "kaputt-hinweis", children: [_jsx("p", { className: "etikett", children: "Besch\u00E4digte Abschnitte in ideen.md" }), _jsx("ul", { children: daten.kaputt.map((k, i) => (_jsxs("li", { children: ["Zeile ", k.zeile, ": ", k.grund] }, i))) })] })), _jsx(NeueIdeeForm, { prioWerte: stand.daten.prio_werte, onNeu: onNeu }), _jsxs("div", { className: "ideen-filter-leiste", role: "group", "aria-label": "Ideen filtern", children: [_jsx("button", { type: "button", className: filter === "aktiv" ? "aktiv" : "", "aria-pressed": filter === "aktiv", onClick: () => setFilter("aktiv"), children: "Aktiv" }), _jsxs("button", { type: "button", className: filter === "alle" ? "aktiv" : "", "aria-pressed": filter === "alle", onClick: () => setFilter("alle"), children: ["Alle (", daten?.ideen.length ?? 0, ")"] }), filterStatus.map((s) => {
                                const anzahl = daten?.ideen.filter((i) => i.status === s).length ?? 0;
                                // The pressed button stays, even at 0, so the current choice never vanishes.
                                if (anzahl === 0 && filter !== s)
                                    return null;
                                return (_jsxs("button", { type: "button", className: filter === s ? "aktiv" : "", "aria-pressed": filter === s, onClick: () => setFilter(s), children: [name(s), " (", anzahl, ")"] }, s));
                            })] }), gefiltert.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Keine Ideen in dieser Auswahl." })) : (_jsx(IdeenTabelle, { ideen: gefiltert, statusWerte: stand.daten.status_werte, onStatusWechsel: onStatusWechsel }))] }))] }));
}
