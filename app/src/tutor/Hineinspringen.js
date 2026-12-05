import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { alleBlaetter } from "../api";
import { fristWort } from "../ansichten/blatt-darstellung";
import { whiteboardOeffnen, whiteboardsListe } from "../brett/api";
import { lektionApi, lektionFenster, plan, planWeiter } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { uebungApi } from "../brett/uebung";
import { blattDatei, blattWhiteboard } from "../cortex/aufgaben";
import { Dialog } from "../design/Dialog";
import { useNavigation } from "../layout/navigation";
import { Formeltext } from "../markdown/Formeltext";
import { freiSteuerung } from "./frei/steuerung";
import "../brett/lektion.css";
import "../brett/uebung-kette.css";
import "./hineinspringen.css";
/**
 * The exercise of a sheet as the core's plan wants it (`uebung::plan_aus` form), built from the
 * numbers the sheet already has: no preparation by the model, so nothing holds the exercise up
 * (0.8.21, A4). It begins at the first part still to do; tasks keep their order on the sheet.
 * `null` if a part has no number like `2` or `1a`.
 */
export function planAusBlatt(b) {
    const teile = b.teile.map((t) => ({ t, m: /^\s*(\d+)\s*([a-z])?\s*$/i.exec(t.nr) }));
    if (!teile.length || teile.some(({ m }) => !m))
        return null;
    const ab = Math.max(0, teile.findIndex(({ t }) => t.stand === "offen" || t.wieder));
    const aufgaben = new Map();
    for (const { t, m } of teile.slice(ab)) {
        const nr = Number(m[1]);
        const liste = aufgaben.get(nr) ?? [];
        if (m[2])
            liste.push(`${m[2].toLowerCase()}) ${t.titel ?? ""}`.trim());
        aufgaben.set(nr, liste);
    }
    return {
        plan: {
            titel: b.titel,
            schritte: [...aufgaben].map(([nr, teile]) => (teile.length ? { titel: `Aufgabe ${nr}`, teile } : { titel: `Aufgabe ${nr}` })),
        },
        aufgaben: [...aufgaben.keys()],
    };
}
/** Sheets with something open first, the nearest deadline first, a past one after; the rest keep the core's order. */
export function blattReihenfolge(liste) {
    const rang = ([, b]) => (b.offen > 0 ? 0 : 1) * 1e6 + (b.frist && b.frist.tage >= 0 ? b.frist.tage : 1e5);
    return [...liste].sort((a, b) => rang(a) - rang(b));
}
/** Opens a board on the page Tutor as it was left: its overview shows the part he is at. */
export async function oeffneBrett(id) {
    const s = await whiteboardOeffnen(id);
    tutorBrett.setze({ art: "brett", brett: s.id, titel: s.titel });
    await freiSteuerung.frisch();
    await plan.lies(s.id);
}
/**
 * The sheet's exercise: its board if one still runs, else a new one begun at once from the
 * sheet's numbers. The tutor reads the sheet in his first round, on the board, not before it.
 */
async function springeInUebung(b, signal) {
    if (!b.link)
        throw new Error("Zu diesem Blatt ist keine Datei hinterlegt.");
    const quelle = await blattDatei(b.link);
    if (!quelle)
        throw new Error("Die Datei des Blatts liegt nicht auf diesem Gerät.");
    const brett = await blattWhiteboard(quelle.datei.kennung, signal);
    if (signal.aborted)
        return;
    if (brett && !(await lektionApi.stand(brett.id))?.fertig)
        return oeffneBrett(brett.id);
    const p = planAusBlatt(b);
    if (!p)
        throw new Error("Die Aufgaben des Blatts haben keine Nummern wie 1a oder 2.");
    const begonnen = await uebungApi.go({ cortex: null, blatt: quelle.datei.kennung, aufgaben: p.aufgaben, theorie_zuerst: false, selbst: true, pruefung: b.id }, p.plan, null);
    tutorBrett.setze({ art: "brett", brett: begonnen.kopf.id, titel: begonnen.kopf.titel });
    await freiSteuerung.frisch();
    await plan.lies(begonnen.kopf.id);
    await planWeiter(begonnen.kopf.id);
}
/** Lesson boards, the last used first, unfinished ones before finished ones. */
async function lektionsBretter() {
    const alle = await whiteboardsListe();
    const staende = await Promise.all(alle.map((w) => lektionApi.stand(w.id).catch(() => null)));
    const liste = alle.flatMap((w, i) => (staende[i]?.ablauf === "lektion" ? [{ w, fertig: staende[i].fertig }] : []));
    return [...liste.filter((l) => !l.fertig), ...liste.filter((l) => l.fertig)];
}
/**
 * „Gleich hineinspringen“ (0.8.21, A4, test point 29): „Übung“ or „Lektion“, pick which, and he is
 * in. An exercise never waits for a preparation; a new lesson still opens its window, because
 * it is built from sources first.
 */
export function Hineinspringen({ art: start, onZu }) {
    const { geheZu } = useNavigation();
    const [art, setArt] = useState(start);
    const [blaetter, setBlaetter] = useState(null);
    const [lektionen, setLektionen] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [wartet, setWartet] = useState(null);
    const anfrage = useRef(null);
    useEffect(() => () => anfrage.current?.abort(), []);
    useEffect(() => {
        let aus = false;
        setFehler(null);
        const laden = art === "uebung" ? alleBlaetter().then((l) => aus || setBlaetter(blattReihenfolge(l))) : lektionsBretter().then((l) => aus || setLektionen(l));
        laden.catch((e) => aus || setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, [art]);
    async function springe(id, lauf) {
        if (anfrage.current)
            return;
        const c = new AbortController();
        anfrage.current = c;
        setFehler(null);
        setWartet(id);
        try {
            await lauf(c.signal);
            if (c.signal.aborted)
                return;
            geheZu("tutor");
            onZu();
        }
        catch (e) {
            if (!c.signal.aborted)
                setFehler(e instanceof Error ? e.message : String(e));
        }
        finally {
            anfrage.current = null;
            if (!c.signal.aborted)
                setWartet(null);
        }
    }
    const liste = art === "uebung" ? blaetter : lektionen;
    return (_jsxs(Dialog, { className: "lektion-fenster", label: "Gleich hineinspringen", onSchliessen: onZu, portal: true, children: [_jsxs("header", { className: "lektion-kopf", children: [_jsx("h2", { children: "Gleich hineinspringen" }), _jsxs("div", { className: "uebung-modus", role: "group", "aria-label": "Was willst du machen?", children: [_jsx("button", { type: "button", "aria-pressed": art === "uebung", disabled: !!wartet, onClick: () => setArt("uebung"), children: "\u00DCbung" }), _jsx("button", { type: "button", "aria-pressed": art === "lektion", disabled: !!wartet, onClick: () => setArt("lektion"), children: "Lektion" })] }), _jsx("button", { type: "button", className: "mit-symbol", "aria-label": "Schlie\u00DFen", onClick: onZu, children: "\u00D7" })] }), _jsxs("div", { className: "lektion-seite", children: [liste === null && !fehler && _jsx("p", { className: "gedaempft", children: "Wird geladen \u2026" }), art === "uebung" && blaetter?.length === 0 && _jsx("p", { className: "gedaempft", children: "Noch kein \u00DCbungsblatt. Leg eines im Fach an." }), art === "lektion" && lektionen?.length === 0 && _jsx("p", { className: "gedaempft", children: "Noch keine Lektion auf einem Whiteboard." }), _jsxs("ul", { className: "lektion-quellen sprung-liste", "data-testid": "sprung-liste", children: [art === "uebung" &&
                                blaetter?.map(([fach, b]) => (_jsx("li", { children: _jsxs("button", { type: "button", className: "lektion-quelle sprung-ziel", disabled: !!wartet || !b.link, title: b.link ? undefined : "Zu diesem Blatt ist keine Datei hinterlegt.", onClick: () => void springe(b.id, (s) => springeInUebung(b, s)), children: [_jsx("span", { children: _jsx(Formeltext, { text: b.titel }) }), _jsxs("small", { children: [[fach, b.frist && (b.frist.tage < 0 ? "Abgabe vorbei" : `Abgabe ${fristWort(b.frist.tage)}`), b.offen ? `${b.offen} offen` : "fertig"].filter(Boolean).join(" · "), wartet === b.id && " · öffnet …"] })] }) }, b.id))), art === "lektion" &&
                                lektionen?.map(({ w, fertig }) => (_jsx("li", { children: _jsxs("button", { type: "button", className: "lektion-quelle sprung-ziel", disabled: !!wartet, onClick: () => void springe(w.id, () => oeffneBrett(w.id)), children: [_jsx("span", { children: w.titel }), _jsxs("small", { children: [fertig ? "fertig" : "weitermachen", wartet === w.id && " · öffnet …"] })] }) }, w.id)))] }), art === "lektion" && (_jsx("p", { children: _jsx("button", { type: "button", disabled: !!wartet, onClick: () => {
                                lektionFenster.oeffne({ cortex: null });
                                geheZu("tutor");
                                onZu();
                            }, children: "Neue Lektion aus Quellen \u2026" }) })), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler }))] })] }));
}
