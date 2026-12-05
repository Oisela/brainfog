import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { zeitpunktText } from "../einstellungen/meldungen";
import { linkOeffnen } from "../link/oeffnen";
// The build state from `~/.cache/plattform/` (docs/format/plattform-stand.md), read by
// `lern_core::baustand`. Only shows: "Aktualisieren" reads the file again, no programs started
// (docs/plan/dashboard-in-app.md).
// The lists reuse the building blocks of the feedback page.
const ZUSTAND = {
    laeuft: { name: "läuft", klasse: "status-laeuft" },
    unklar: { name: "unklar", klasse: "status-hilfe" },
    fertig: { name: "fertig", klasse: "status-geloest" },
};
/** Age in words: "vor 12 Minuten", from an hour on in whole hours, from two days on in days. */
function vorText(min) {
    if (min < 1)
        return "gerade eben";
    if (min < 60)
        return `vor ${min} ${min === 1 ? "Minute" : "Minuten"}`;
    const h = Math.floor(min / 60);
    if (h >= 48)
        return `vor ${Math.floor(h / 24)} Tagen`;
    return `vor ${h} ${h === 1 ? "Stunde" : "Stunden"}`;
}
/** Age of the data in words: "Stand vor 12 Minuten". */
export function alterText(min) {
    return `Stand ${vorText(min)}`;
}
const MONATE = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};
function parseDatum(text, jetzt) {
    const d = new Date(text);
    if (!Number.isNaN(d.getTime()))
        return d;
    const m = /^([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i.exec(text.trim());
    if (!m)
        return null;
    const mo = MONATE[m[1].toLowerCase()];
    if (mo === undefined)
        return null;
    let std = Number(m[3]);
    const min = m[4] ? Number(m[4]) : 0;
    if (m[5].toLowerCase() === "pm" && std < 12)
        std += 12;
    if (m[5].toLowerCase() === "am" && std === 12)
        std = 0;
    let jahr = jetzt.getFullYear();
    if (mo < jetzt.getMonth())
        jahr += 1;
    return new Date(jahr, mo, Number(m[2]), std, min);
}
/** The files carry UTC or Claude's free text; `zeitpunktText` reads local time as written, so convert first. */
export function wann(iso, jetzt) {
    const d = parseDatum(iso, jetzt);
    if (!d)
        return iso;
    const z = (n) => String(n).padStart(2, "0");
    const lokal = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`;
    return zeitpunktText(lokal, jetzt);
}
function Zustand({ zustand }) {
    const z = ZUSTAND[zustand] ?? { name: zustand, klasse: "status-offen" };
    return _jsx("span", { className: `status ${z.klasse}`, children: z.name });
}
function AgentZeile({ a, jetzt }) {
    const zustand = a.zustand ?? "unklar";
    const teile = [
        a.modell && (a.stufe ? `${a.modell} (${a.stufe})` : a.modell),
        a.start && `seit ${wann(a.start, jetzt)}`,
        a.ende && `fertig ${wann(a.ende, jetzt)}`,
        zustand === "unklar" && a.still_min !== null && `still seit ${a.still_min} min`,
    ].filter(Boolean);
    return (_jsxs("li", { className: "mein-feedback", "data-zustand": zustand, children: [_jsxs("div", { className: "mein-feedback-kopf", children: [_jsx("span", { className: "mein-feedback-titel", children: a.aufgabe ?? "ohne Aufgabe" }), _jsx(Zustand, { zustand: zustand })] }), teile.length > 0 && _jsx("p", { className: "klein gedaempft mein-feedback-wann", children: teile.join(" · ") })] }));
}
function LaeuferZeile({ l }) {
    const teile = [l.ordner, l.modell, l.seit_min !== null && `seit ${l.seit_min} min`].filter(Boolean);
    return (_jsxs("li", { className: "mein-feedback", "data-zustand": "laeuft", children: [_jsxs("div", { className: "mein-feedback-kopf", children: [_jsx("span", { className: "art-chip", children: "Antigravity" }), _jsx("span", { className: "mein-feedback-titel", children: l.rolle ?? "Helfer" }), _jsx(Zustand, { zustand: "laeuft" })] }), teile.length > 0 && _jsx("p", { className: "klein gedaempft mein-feedback-wann", children: teile.join(" · ") })] }));
}
function PrZeile({ pr, jetzt }) {
    const titel = pr.titel || "ohne Titel";
    const url = pr.url;
    const [fehler, setFehler] = useState(null);
    return (_jsxs("li", { className: "mein-feedback", children: [_jsxs("div", { className: "mein-feedback-kopf", children: [_jsx("span", { className: "art-chip", children: `${pr.repo ?? "?"} #${pr.nr ?? "?"}` }), _jsx("span", { className: "mein-feedback-titel", children: url ? (_jsx("a", { href: url, onClick: (e) => {
                                e.preventDefault();
                                setFehler(null);
                                linkOeffnen(url).catch((err) => setFehler(err.message));
                            }, children: titel })) : (titel) }), pr.entwurf && _jsx("span", { className: "status status-offen", children: "Entwurf" })] }), pr.urteil && _jsx("p", { className: "klein gedaempft mein-feedback-wann", children: `Urteil: ${pr.urteil}` }), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), pr.am && jetzt && _jsx("p", { className: "klein gedaempft mein-feedback-wann", children: `gemergt ${wann(pr.am, jetzt)}` })] }));
}
/** One row per readable value; a missing group or value gives no row, never 0 %. */
function konten(g, jetzt) {
    const k = [];
    const rein = (name, wert, richtung, reset) => {
        if (wert != null)
            k.push({ name, wert, richtung, reset: reset ?? null });
    };
    const c = g.claude;
    // Claude's reset is free text from Claude Code; Antigravity's is ISO.
    rein("Claude, 5 h", c?.fuenf_h_verbraucht, "verbraucht", c?.fuenf_h_reset && wann(c.fuenf_h_reset, jetzt));
    rein("Claude, Woche", c?.woche_verbraucht, "verbraucht", c?.woche_reset && wann(c.woche_reset, jetzt));
    for (const [gruppe, w] of Object.entries(g.antigravity)) {
        const n = gruppe.charAt(0).toUpperCase() + gruppe.slice(1);
        rein(`${n}, 5 h`, w.fuenf_h_uebrig, "übrig", w.fuenf_h_reset && wann(w.fuenf_h_reset, jetzt));
        rein(`${n}, Woche`, w.woche_uebrig, "übrig", w.woche_reset && wann(w.woche_reset, jetzt));
    }
    return k;
}
/** A quiet bar per value (the Lernzeit bar), always filled with what is left so all bars read alike;
 * the text keeps the direction word. Only an almost empty account gets a status word. */
function KontoZeile({ k }) {
    const p = Math.max(0, Math.min(100, Math.round(k.wert)));
    const uebrig = k.richtung === "übrig" ? p : 100 - p;
    return (_jsxs("div", { className: "lernzeit guthaben-zeile", "data-guthaben": k.name, children: [_jsxs("span", { children: [`${k.name}: ${p} % ${k.richtung}`, k.reset && _jsx("span", { className: "gedaempft", children: ` · neu ab ${k.reset}` }), uebrig <= 10 && (_jsxs(_Fragment, { children: [" ", _jsx("span", { className: "status status-hilfe", children: uebrig === 0 ? "leer" : "fast leer" })] }))] }), _jsx("span", { className: "lernzeit-balken", role: "meter", "aria-label": `${k.name} übrig`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": uebrig, children: _jsx("i", { style: { width: `${uebrig}%` } }) })] }));
}
/** `alterMin` is null when it says the same as the head line. */
function GuthabenTeil({ g, alterMin, jetzt }) {
    const liste = g ? konten(g, jetzt) : [];
    return (_jsxs(_Fragment, { children: [_jsx("h3", { children: "Guthaben" }), !g ? (_jsx("p", { className: "gedaempft", children: "Guthaben unbekannt, guthaben.json fehlt." })) : (_jsxs(_Fragment, { children: [alterMin != null && _jsx("p", { className: "klein gedaempft mein-feedback-wann", children: alterText(alterMin) }), liste.length > 0 ? liste.map((k) => _jsx(KontoZeile, { k: k }, k.name)) : _jsx("p", { className: "gedaempft", children: "Keine Werte lesbar." })] }))] }));
}
function ReleaseTeil({ r }) {
    // The PRs of the next version; without them the commit lines say what changed.
    const zeilen = r.inhalt_naechste.length > 0 ? r.inhalt_naechste.map((p) => `#${p.nr ?? "?"} ${p.titel ?? ""}`) : r.beispiele;
    return (_jsxs(_Fragment, { children: [_jsx("h3", { children: r.naechste ? `Nächste Version ${r.naechste}` : "Nächste Version" }), r.letzte && r.aenderungen_seit != null && (_jsx("p", { className: "klein gedaempft mein-feedback-wann", children: `${r.aenderungen_seit} ${r.aenderungen_seit === 1 ? "Änderung" : "Änderungen"} seit ${r.letzte}` })), r.hinweis && _jsx("p", { children: r.hinweis }), zeilen.length > 0 && (_jsx("ul", { className: "meine-feedbacks", "aria-label": "Inhalt der n\u00E4chsten Version", children: zeilen.map((z, i) => (_jsx("li", { className: "mein-feedback", children: _jsx("span", { className: "mein-feedback-titel", children: z }) }, i))) }))] }));
}
/** Next to "Aktualisieren": when bau.json was written ("Stand heute 09:05, vor 5 Minuten") and whether
 * an agent or helper is working right now. Nothing without a readable `stand`. */
export function BauKopf({ stand, jetzt }) {
    const bau = stand?.bau;
    if (!bau?.stand || stand?.bau_alter_min == null)
        return null;
    const laufend = bau.agenten.filter((a) => a.zustand === "laeuft").length + bau.laeufer.length;
    return (_jsxs("span", { className: "klein gedaempft", "data-bau-kopf": true, children: [`Stand ${wann(bau.stand, jetzt)}, ${vorText(stand.bau_alter_min)} · `, laufend > 0 ? _jsx("span", { className: "status status-laeuft", children: `läuft (${laufend})` }) : _jsx("span", { className: "status status-offen", children: "ruht" })] }));
}
/** The page from data, testable without a webview. */
export function BauAnsicht({ stand, jetzt }) {
    const bau = stand?.bau;
    const pausiert = stand?.pausiert ?? false;
    // The age of bau.json stands in the head line (`BauKopf`).
    const kopf = bau?.platte_prozent != null ? `Platte ${bau.platte_prozent} % belegt` : "";
    return (_jsxs(_Fragment, { children: [(kopf || pausiert) && (_jsxs("p", { className: "klein gedaempft mein-feedback-wann", children: [kopf, kopf && pausiert && " · ", pausiert && _jsx("span", { className: "status status-hilfe", children: "Bauen pausiert" })] })), (bau || stand?.guthaben) && (_jsx(GuthabenTeil, { g: stand?.guthaben ?? null, alterMin: stand?.guthaben_alter_min !== stand?.bau_alter_min ? (stand?.guthaben_alter_min ?? null) : null, jetzt: jetzt })), !bau ? (_jsx("p", { className: "gedaempft", children: "Kein Bau-Stand auf diesem Ger\u00E4t: Die Datei bau.json fehlt oder ist nicht lesbar. Sie entsteht nur auf dem Bau-PC." })) : (_jsxs(_Fragment, { children: [_jsx("h3", { children: "Agenten" }), bau.agenten.length + bau.laeufer.length > 0 ? (_jsxs("ul", { className: "meine-feedbacks", "aria-label": "Laufende Agenten", children: [bau.agenten.map((a, i) => (_jsx(AgentZeile, { a: a, jetzt: jetzt }, i))), bau.laeufer.map((l, i) => (_jsx(LaeuferZeile, { l: l }, i)))] })) : (_jsx("p", { className: "gedaempft", children: "Gerade l\u00E4uft kein Agent." })), bau.agenten_verlauf.length > 0 && (_jsxs("details", { className: "feedback-archiv", children: [_jsxs("summary", { children: ["Verlauf 48 h ", _jsx("span", { className: "anzahl", children: bau.agenten_verlauf.length })] }), _jsx("ul", { className: "meine-feedbacks", "aria-label": "Verlauf 48 h", children: bau.agenten_verlauf.map((a, i) => (_jsx(AgentZeile, { a: a, jetzt: jetzt }, i))) })] })), _jsx("h3", { children: "Offene PRs" }), bau.in_arbeit.length > 0 ? (_jsx("ul", { className: "meine-feedbacks", "aria-label": "Offene PRs", children: bau.in_arbeit.map((pr, i) => (_jsx(PrZeile, { pr: pr }, i))) })) : (_jsx("p", { className: "gedaempft", children: "Keine offenen PRs." })), bau.release && _jsx(ReleaseTeil, { r: bau.release }), bau.warteschlange.length > 0 && (_jsxs("details", { className: "feedback-archiv", children: [_jsxs("summary", { children: ["Warteschlange ", _jsx("span", { className: "anzahl", children: bau.warteschlange.length })] }), _jsx("ul", { className: "meine-feedbacks", "aria-label": "Warteschlange", children: bau.warteschlange.map((w, i) => (_jsx("li", { className: "mein-feedback", children: _jsxs("div", { className: "mein-feedback-kopf", children: [_jsx("span", { className: "art-chip", children: w.id ?? "?" }), w.titel && _jsx("span", { className: "mein-feedback-titel", children: w.titel })] }) }, i))) })] })), bau.gebaut.length > 0 && (_jsxs("details", { className: "feedback-archiv", children: [_jsxs("summary", { children: ["Zuletzt gebaut ", _jsx("span", { className: "anzahl", children: bau.gebaut.length })] }), _jsx("ul", { className: "meine-feedbacks", "aria-label": "Zuletzt gebaut", children: bau.gebaut.map((pr, i) => (_jsx(PrZeile, { pr: pr, jetzt: jetzt }, i))) })] }))] }))] }));
}
/** "Geladen um 14:05", the moment the page last read the state. */
export function geladenText(d) {
    return `Geladen um ${d.toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" })}`;
}
export function SeiteBau() {
    const [stand, setStand] = useState("laedt");
    const [geladen, setGeladen] = useState(null);
    const [liest, setLiest] = useState(false);
    const lade = useCallback(() => {
        let aktiv = true;
        setLiest(true);
        // A failed call is shown like a missing file: one calm sentence, no error.
        const fertig = (s) => {
            if (!aktiv)
                return;
            setStand(s);
            setGeladen(new Date());
            // Reading takes milliseconds; keep "liest …" long enough to be seen.
            setTimeout(() => aktiv && setLiest(false), 400);
        };
        invoke("baustand_laden").then(fertig, () => fertig(null));
        return () => {
            aktiv = false;
        };
    }, []);
    useEffect(lade, [lade]);
    return (_jsxs("section", { className: "breit", "aria-labelledby": "h-bau", children: [_jsxs("h2", { id: "h-bau", className: "mit-aktion", children: [_jsx(Hilfe, { name: "Bau", text: "Wie es um das Bauen der Plattform steht, aus ~/.cache/plattform/ auf dem Bau-PC. Aufgefrischt wird die Datei au\u00DFerhalb der App; \u201EAktualisieren\u201C liest sie neu.", children: "Bau" }), stand !== "laedt" && _jsx(BauKopf, { stand: stand, jetzt: geladen ?? new Date() }), geladen && _jsx("span", { className: "klein gedaempft", children: geladenText(geladen) }), _jsx("button", { type: "button", className: "verweis", disabled: liest, "aria-busy": liest, onClick: () => void lade(), children: liest ? "liest …" : "Aktualisieren" })] }), stand === "laedt" ? _jsx("p", { className: "gedaempft", children: "Bau-Stand wird gelesen \u2026" }) : _jsx(BauAnsicht, { stand: stand, jetzt: new Date() })] }));
}
