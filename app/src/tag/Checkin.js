import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { todoBisText } from "../ansichten/heute-karten";
import { Haken, Skizze } from "../design/Tinte";
import { tauriTagApi } from "./api";
import { Blatt, PunktText, restText, umschalten, Wahl, WocheBalken, fachVon } from "./teile";
const SCHRITTE = ["Überblick", "Heute wählen", "Dein Tag"];
/**
 * Morning check-in (0.8.20, S1): full-page calm start to lower mental load.
 * Step 0: reassurance ("alles im Plan" or calm catch-up shift), week & deadlines, yesterday's note.
 * Step 1: pick today's items (chosen always on top, grouped by Cortex, actions at the top).
 * Step 2: clear first-step anchor ("Als Erstes") + calm day plan + "Los".
 */
export function Checkin({ datum, faecher, onFertig, api = tauriTagApi, }) {
    const [vorschau, setVorschau] = useState(null);
    const [woche, setWoche] = useState(null);
    const [gewaehlt, setGewaehlt] = useState([]);
    const [schritt, setSchritt] = useState(0);
    const [planBestaetigt, setPlanBestaetigt] = useState(false);
    const [speichert, setSpeichert] = useState(false);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aktuell = true;
        api.checkinVorschau().then((v) => {
            if (!aktuell)
                return;
            setVorschau(v);
            setGewaehlt(v.vorgewaehlt.filter((id) => v.auswahl.some((p) => p.id === id)));
        }, (e) => aktuell && setFehler(String(e)));
        // Without a plan the week simply stays out.
        api.woche().then((w) => aktuell && setWoche(w), () => { });
        return () => {
            aktuell = false;
        };
    }, [api]);
    async function los() {
        if (speichert)
            return;
        setSpeichert(true);
        setFehler(null);
        try {
            await api.checkinAbschliessen(gewaehlt);
            onFertig();
        }
        catch (e) {
            setFehler(String(e));
            setSpeichert(false);
        }
    }
    const fehlerZeile = fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler }));
    if (!vorschau) {
        return (_jsx("div", { className: "tag-seite", "data-testid": "checkin", children: fehlerZeile ?? _jsx("p", { className: "gedaempft", children: "Dein Tag wird vorbereitet \u2026" }) }));
    }
    // Sort today's chosen points by Cortex so Step 2 matches Step 1's calm grouping.
    const tag = vorschau.auswahl
        .filter((p) => gewaehlt.includes(p.id))
        .sort((a, b) => {
        const ra = fachVon(faecher, a.fach)?.rang ?? 999;
        const rb = fachVon(faecher, b.fach)?.rang ?? 999;
        return ra - rb;
    });
    const fristen = vorschau.fristen.filter((f) => f.tage >= 0).slice(0, 4);
    const offeneFaecher = woche?.faecher.filter((f) => f.offen_lerntage > 0) ?? [];
    const erster = tag[0] ?? null;
    const ersterFach = erster ? fachVon(faecher, erster.fach) : null;
    const aktionen = schritt === 0 ? (_jsx("button", { type: "button", className: "primaer", onClick: () => setSchritt(1), children: "Weiter" })) : schritt === 1 ? (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", onClick: () => setSchritt(0), children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", onClick: () => setSchritt(2), children: "Passt so" })] })) : (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", disabled: speichert, onClick: () => setSchritt(1), children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", disabled: speichert, onClick: () => void los(), children: "Los" })] }));
    return (_jsx("div", { className: "tag-seite", "data-testid": "checkin", children: _jsxs(Blatt, { schritt: schritt, von: 3, schritte: SCHRITTE, aktionen: aktionen, onSchritt: (i) => !speichert && setSchritt(i), children: [schritt === 0 && (_jsxs("div", { className: "tag-fluss", children: [_jsxs("div", { className: "tag-spalte", children: [_jsxs("div", { className: "tag-kopf", children: [_jsxs("div", { children: [_jsx("p", { className: "klein gedaempft", children: datum }), _jsxs("h1", { children: ["Guten ", _jsx("em", { className: "titelwort", children: "Morgen" }), _jsx("span", { className: "titelpunkt", children: "." })] })] }), _jsx(Skizze, { name: "sonne" })] }), offeneFaecher.length > 0 ? (_jsxs("div", { className: `tag-plancheck${planBestaetigt ? " bestaetigt" : ""}`, children: [_jsxs("div", { className: "tag-plancheck-kopf", children: [_jsx("span", { className: "tag-status-punkt", "aria-hidden": "true" }), _jsx("strong", { children: planBestaetigt ? "Neuer Plan übernommen – alles wieder ruhig im Takt." : "Kurz nachjustieren – kein Stress" })] }), _jsx("p", { className: "klein gedaempft", children: planBestaetigt
                                                ? "Die offenen Stücke wandern entspannt in die nächsten Lerntage."
                                                : "Das blieb noch offen und wird ruhig in diese Woche mitgenommen:" }), _jsx("ul", { className: "tag-schieben-liste", children: offeneFaecher.map((f) => {
                                                const info = fachVon(faecher, f.fach);
                                                return (_jsxs("li", { children: [_jsx("b", { className: "tag-fach", style: info ? { color: info.farbe } : undefined, children: info?.name ?? "Fach" }), _jsx("span", { className: "klein gedaempft", children: restText(f.offen_lerntage) }), _jsx("span", { className: "tag-pfeil", "aria-hidden": "true", children: "\u2192" }), _jsx("span", { className: "klein", children: "diese Woche eingeplant" })] }, f.fach));
                                            }) }), !planBestaetigt && (_jsx("div", { className: "tag-plancheck-aktion", children: _jsx("button", { type: "button", onClick: () => setPlanBestaetigt(true), children: "Macht Sinn, \u00FCbernehmen" }) }))] })) : (_jsxs("div", { className: "tag-ruhe-banner", children: [_jsx(Haken, { zieht: true }), _jsxs("div", { children: [_jsx("strong", { children: "Alles im Plan." }), _jsx("p", { className: "klein gedaempft", children: "F\u00FCr heute ist vorgesorgt \u2013 du musst nichts im Kopf behalten." })] })] })), vorschau.notiz && (_jsxs("div", { className: "tag-notiz tag-notiz-karte", "data-testid": "checkin-notiz", children: [_jsx("span", { className: "klein gedaempft", children: "Gestern vorgemerkt" }), _jsxs("p", { children: ["\u201E", vorschau.notiz, "\u201C"] })] }))] }), _jsxs("div", { className: "tag-spalte", children: [_jsxs("div", { className: "tag-karte", children: [_jsxs("div", { className: "tag-karte-kopf", children: [_jsx("h2", { children: "Diese Woche" }), woche && _jsxs("span", { className: "klein gedaempft", children: [woche.verfuegbar_lerntage, " Lerntage"] })] }), woche && woche.faecher.length > 0 ? (_jsx(WocheBalken, { woche: woche, faecher: faecher })) : (_jsx("p", { className: "klein gedaempft", children: "F\u00FCr diese Woche ist noch nichts geplant." }))] }), fristen.length > 0 && (_jsxs("div", { className: "tag-karte tag-notiz", children: [_jsx("h2", { children: "Fristen im Blick" }), _jsx("ul", { className: "tag-fristen-liste", children: fristen.map((f, i) => {
                                                const fach = fachVon(faecher, f.fach);
                                                return (_jsxs("li", { children: [_jsx("span", { className: "tag-frist-datum", children: todoBisText(f.tag) }), _jsxs("span", { children: [fach && (_jsx("b", { className: "tag-fach", style: { color: fach.farbe }, children: fach.name })), f.titel, f.gesamt ? ` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig` : ""] })] }, f.id ?? `${f.tag}-${i}`));
                                            }) })] }))] })] })), schritt === 1 && (_jsxs("div", { className: "tag-fluss", children: [_jsxs("div", { className: "tag-kopf-kompakt", children: [_jsxs("h1", { children: ["Was gehst du ", _jsx("em", { className: "titelwort", children: "heute" }), " an?"] }), _jsx("p", { className: "klein gedaempft", children: vorschau.vorgewaehlt.length > 0
                                        ? "Das hast du gestern geplant. Passt das, oder willst du tauschen?"
                                        : "Wähl aus dieser Woche, was du heute angehst." })] }), vorschau.auswahl.length > 0 ? (_jsx(Wahl, { auswahl: vorschau.auswahl, gewaehlt: gewaehlt, faecher: faecher, onWechsel: (id) => setGewaehlt((g) => umschalten(g, id)) })) : (_jsx("p", { className: "gedaempft", children: "Diese Woche ist nichts offen." }))] })), schritt === 2 && (_jsxs("div", { className: "tag-fluss", children: [_jsxs("div", { className: "tag-spalte", children: [_jsxs("div", { className: "tag-kopf", children: [_jsxs("div", { children: [_jsx("p", { className: "klein gedaempft", children: "Alles im Plan \u00B7 Alles andere wartet bis morgen" }), _jsxs("h1", { children: ["Dein ", _jsx("em", { className: "titelwort", children: "Tag" }), _jsx("span", { className: "titelpunkt", children: "." })] })] }), _jsx(Skizze, { name: "heft" })] }), erster ? (_jsxs("div", { className: "tag-fokus-karte", style: ersterFach ? { "--cortex": ersterFach.farbe } : undefined, children: [_jsx("span", { className: "tag-fokus-marke", children: "Vorschlag f\u00FCr den Start" }), _jsx("div", { className: "tag-fokus-titel", children: _jsx(PunktText, { punkt: erster, faecher: faecher }) }), _jsx("p", { className: "klein gedaempft", children: "Du kannst hier starten \u2013 oder einfach bei einem anderen Punkt." })] })) : (_jsxs("div", { className: "tag-leer-karte", children: [_jsx("strong", { children: "Kein fester Plan f\u00FCr heute." }), _jsx("p", { className: "klein gedaempft", children: "Du kannst einfach frei starten \u2013 oder kurz 1\u20132 Punkte aus dieser Woche w\u00E4hlen, damit der Kopf frei bleibt." }), vorschau.auswahl.length > 0 && (_jsx("button", { type: "button", onClick: () => setSchritt(1), children: "Punkte f\u00FCr heute w\u00E4hlen" }))] })), _jsxs("div", { className: "tag-start-anker", children: [_jsx("button", { type: "button", className: "primaer tag-los-knopf", disabled: speichert, onClick: () => void los(), children: "Tag starten" }), _jsx("span", { className: "klein gedaempft", children: "Du kannst den Plan jederzeit anpassen." })] })] }), tag.length > 0 && (_jsx("div", { className: "tag-spalte", children: _jsxs("div", { className: "tag-karte", children: [_jsxs("div", { className: "tag-karte-kopf", children: [_jsx("h2", { children: "Vorschlag f\u00FCr heute" }), _jsxs("span", { className: "klein gedaempft", children: [tag.length, " ", tag.length === 1 ? "Punkt" : "Punkte"] })] }), _jsx("ol", { className: "tag-liste tag-reihum", "data-testid": "checkin-tag", children: tag.map((p, i) => {
                                            const f = fachVon(faecher, p.fach);
                                            return (_jsxs("li", { className: i === 0 ? "tag-erster" : undefined, style: { "--i": Math.min(i, 8), ...(f ? { "--cortex": f.farbe } : {}) }, children: [_jsx("span", { className: "tag-nr", children: i + 1 }), _jsx(PunktText, { punkt: p, faecher: faecher })] }, p.id));
                                        }) })] }) }))] })), fehlerZeile] }) }));
}
