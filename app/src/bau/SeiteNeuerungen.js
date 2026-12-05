import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { updateKanal } from "../einstellungen/befehle";
import { feedbackZu, offeneAusgaben } from "../neu/logik";
import { useAppVersion } from "../update/appVersion";
import { checkReleases } from "../update/releaseCheck";
import { UpdateKnopf } from "../update/UpdateHinweis";
import { updateLage } from "./neuerungen";
import "../neu/neu.css";
import "../update/update.css";
function lageText(l) {
    switch (l.art) {
        case "kein-kanal":
            return "Testbuild, kein Update-Kanal.";
        case "nicht-gesucht":
            return "";
        case "unbekannt":
            return "GitHub war nicht erreichbar. Später noch einmal suchen.";
        case "privat":
            return "Die Releases sind auf GitHub nicht sichtbar, darum findet die App kein Update.";
        case "aktuell":
            return `Du hast die neueste Version, v${l.version}.`;
        case "update":
            return `v${l.version} ist da.`;
    }
}
/** "Nach Update suchen" and, when there is one, "Aktualisieren" (the update notice's own way). */
function UpdateLeiste() {
    const [kanal, setKanal] = useState(null);
    const [ergebnis, setErgebnis] = useState(null);
    const [sucht, setSucht] = useState(false);
    useEffect(() => {
        let aktiv = true;
        // An older shell without the command cannot say: treat it like a test build, never update it.
        updateKanal().then((k) => aktiv && setKanal(k), () => aktiv && setKanal(false));
        return () => {
            aktiv = false;
        };
    }, []);
    async function suche() {
        setSucht(true);
        setErgebnis(await checkReleases(true));
        setSucht(false);
    }
    const lage = updateLage(kanal, ergebnis);
    const text = lageText(lage);
    return (_jsxs("div", { className: "neuerungen-kopf", "data-testid": "update-leiste", children: [kanal && (_jsx("button", { type: "button", disabled: sucht, onClick: () => void suche(), children: sucht ? "Suche …" : "Nach Update suchen" })), lage.art === "update" && _jsx(UpdateKnopf, { beschriftung: "Aktualisieren" }), text && (_jsx("span", { className: "klein gedaempft", role: "status", children: text }))] }));
}
function NeuerungZeile({ n, version }) {
    const zeile = useRef(null);
    return (_jsxs("li", { ref: zeile, "data-id": n.id, children: [_jsxs("div", { className: "neu-text", children: [_jsx("span", { className: "neu-titel", children: n.titel }), _jsx("span", { children: n.satz }), _jsxs("span", { className: "klein neu-probier", children: [_jsx("strong", { children: "Probier das, teste das, gib Feedback." }), n.probier && ` ${n.probier}`] })] }), _jsx("span", { className: "neu-knoepfe", children: _jsx("button", { type: "button", "aria-label": `Feedback dazu: ${n.titel}`, onClick: () => feedbackZu(n, version, zeile.current), children: "Feedback dazu" }) })] }));
}
/** Bau › Neuerungen: what each release of the running app brought, newest first, and updates. */
export function SeiteNeuerungen() {
    const version = useAppVersion();
    // Everything the running version contains; ticking off stays under Einstellungen › Über.
    const ausgaben = offeneAusgaben(version, new Set());
    return (_jsxs("section", { "aria-labelledby": "h-neuerungen", children: [_jsx("h2", { id: "h-neuerungen", children: _jsx(Hilfe, { name: "Neuerungen", text: "Was jede Version gebracht hat. \u201EFeedback dazu\u201C \u00F6ffnet den Feedback-Dialog mit dem Bezug auf die Neuerung.", children: "Neuerungen" }) }), _jsx(UpdateLeiste, {}), ausgaben.map((a) => (_jsxs("section", { "aria-label": `Neu in v${a.version}`, children: [_jsxs("h3", { className: "neu-version", children: ["Neu in ", _jsxs("span", { className: "mono", children: ["v", a.version] })] }), _jsx("ul", { className: "neu-liste", children: a.eintraege.map((n) => (_jsx(NeuerungZeile, { n: n, version: a.version }, n.id))) })] }, a.version)))] }));
}
