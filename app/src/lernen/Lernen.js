import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigation } from "../layout/navigation";
import { parseMeta } from "../applet/protokoll";
import { testFeder } from "../applet/test-applet";
import { mitFeedbackKontext } from "../feedback/spielerKontext";
import { tauriLernApi } from "./api";
import { laufendeLektion, lektionenZumThema, lernpfadSchritt } from "./lernpfad";
import { faecherUebersicht, titelSetzen } from "../api";
import { steuerungLage } from "../steuerung/api";
import { naechstesThema, themaNummer } from "../ansichten/faecher-darstellung";
import { Lektionsliste } from "./Lektionsliste";
import { Spieler } from "./Spieler";
import { StartWahl } from "./StartWahl";
import { Steuerung } from "./steuerung";
import "./lernen.css";
/** "E4, Thema 1.2 in Kristallstruktur": where a lesson sits, for the choice before the start. */
export function ortVon(l, faecher) {
    for (const f of faecher ?? []) {
        const t = f.themen.find((t) => t.id === l.thema);
        if (!t)
            continue;
        const nr = themaNummer(t);
        const kapitel = t.kapitel_titel ?? (t.kapitel !== null ? `Kapitel ${t.kapitel}` : null);
        const thema = t.titel.trim() !== l.titel.trim() ? `${nr} ${t.titel}`.trim() : nr;
        const wo = [thema ? `Thema ${thema}` : null, kapitel ? `in ${kapitel}` : null].filter(Boolean).join(" ");
        return [f.kurz ?? f.titel, wo].filter(Boolean).join(", ");
    }
    return null;
}
/**
 * Applet of the vault (`applets/<key>/`). Without `applet.js` there the built-in synthetic
 * test applet stands in for its own key, so the example lesson works out of the box.
 */
export async function ladeApplet(api, key) {
    try {
        const daten = await api.applet(key);
        if (daten)
            return { art: "da", quelle: { meta: parseMeta(daten.meta), codeUrl: api.codeUrl(daten.code) } };
    }
    catch {
        // A broken meta.json is reported by `lern pruefe`; the lesson runs without the applet.
    }
    return key === testFeder.meta.key ? { art: "da", quelle: testFeder } : { art: "fehlt" };
}
/**
 * "Lernen": pick a lesson, choose how to learn it (C, H or A), then play it. A running lesson
 * survives switching views.
 */
export function Lernen({ api = tauriLernApi }) {
    const steuerung = useMemo(() => new Steuerung(mitFeedbackKontext(api)), [api]);
    const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
    const [liste, setListe] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [waehlen, setWaehlen] = useState(false);
    const [applet, setApplet] = useState({ art: "laedt" });
    const { lernZiel, alleLektionen, lernpfad, oeffneKnoten } = useNavigation();
    const [empfehlung, setEmpfehlung] = useState(null);
    // Set once the core said whether a lesson is running; only then a topic may start one.
    const [fortgesetzt, setFortgesetzt] = useState(false);
    const [zielErledigt, setZielErledigt] = useState(null);
    // The lesson whose start choice is open (C, H or A).
    const [wahl, setWahl] = useState(null);
    const [faecher, setFaecher] = useState(null);
    const [lage, setLage] = useState(null);
    const [voraus, setVoraus] = useState([]);
    // What the plan suggests for the depth, asked when a start choice opens.
    const [tiefeVorschlag, setTiefeVorschlag] = useState(null);
    useEffect(() => {
        void steuerung.fortsetzen().then(() => setFortgesetzt(true));
        return () => steuerung.beende();
    }, [steuerung]);
    // Opened from a topic in "Fächer": its only lesson asks for the level, several are listed.
    useEffect(() => {
        if (!lernZiel || !liste || !fortgesetzt || zielErledigt === lernZiel)
            return;
        setZielErledigt(lernZiel);
        const schritt = lernpfadSchritt(lektionenZumThema(liste, lernZiel.thema, lernZiel.lektion), steuerung.zustand().stand, lernZiel.stufe);
        if (schritt.art === "starte")
            void starteOderWaehle(liste, schritt.id, schritt.stufe);
        else if (schritt.art === "waehle") {
            setWahl(liste.find((l) => l.id === schritt.id) ?? null);
            setWaehlen(true);
        }
        else if (schritt.art === "liste") {
            setWahl(null);
            setWaehlen(true);
        }
        else {
            // The running lesson itself: back to its player, also from the choice of another lesson.
            weiter();
        }
    }, [lernZiel, liste, fortgesetzt, zielErledigt]);
    // Before the choice of the level: what the path takes for granted and does not sit yet.
    useEffect(() => {
        setVoraus([]);
        if (!wahl || !api.voraussetzungen)
            return;
        let aktuell = true;
        api.voraussetzungen(wahl.id).then((v) => aktuell && setVoraus(v), () => { });
        return () => {
            aktuell = false;
        };
    }, [api, wahl]);
    useEffect(() => {
        setTiefeVorschlag(null);
        if (!wahl || !api.tiefeVorschlag)
            return;
        let aktuell = true;
        api.tiefeVorschlag().then((v) => aktuell && setTiefeVorschlag(v), () => { });
        return () => {
            aktuell = false;
        };
    }, [api, wahl]);
    useEffect(() => {
        api.lektionen().then(setListe, (e) => setFehler(String(e)));
        // Chapters are a convenience: without them the list is one plain list.
        faecherUebersicht().then((u) => setFaecher(u.faecher), () => setFaecher([]));
    }, [api]);
    const key = z.stand?.applet ?? null;
    useEffect(() => {
        let aktuell = true;
        setApplet({ art: "laedt" });
        if (key)
            void ladeApplet(api, key).then((l) => aktuell && setApplet(l));
        return () => {
            aktuell = false;
        };
    }, [api, key, z.stand?.sitzung]);
    // At the end of a lesson: what a result moved up, otherwise the next open topic of the same
    // subject (U10).
    const beendet = z.stand?.ansicht.phase === "beendet";
    const lektionId = z.stand?.lektion;
    useEffect(() => {
        let aktuell = true;
        // Only the block above the list and a better next step hang on it.
        steuerungLage(null).then((l) => aktuell && setLage(l), () => { });
        return () => {
            aktuell = false;
        };
    }, [beendet]);
    useEffect(() => {
        setEmpfehlung(null);
        if (!beendet || !liste || !lektionId)
            return;
        const thema = liste.find((l) => l.id === lektionId)?.thema;
        if (!thema)
            return;
        let aktuell = true;
        faecherUebersicht()
            .then((u) => {
            const fach = u.faecher.find((f) => f.themen.some((t) => t.id === thema));
            if (!fach || !aktuell)
                return;
            const vorn = lage?.uebungen.find((a) => a.vorn && a.lektion !== lektionId);
            if (vorn) {
                setEmpfehlung({
                    titel: vorn.titel,
                    onStart: () => lernpfad({ thema: vorn.thema ?? "", titel: vorn.titel, lektion: vorn.lektion }),
                });
                return;
            }
            const i = fach.themen.findIndex((t) => t.id === thema);
            const naechstes = naechstesThema(fach.themen.slice(i + 1));
            if (!naechstes)
                return;
            setEmpfehlung({
                titel: `${themaNummer(naechstes)} ${naechstes.titel}`.trim(),
                onStart: () => lernpfad({ thema: naechstes.id, titel: naechstes.titel }),
            });
        })
            .catch(() => { });
        return () => {
            aktuell = false;
        };
    }, [beendet, liste, lektionId, lage]);
    // On a refusal the picker stays and shows the core's reason as the one quiet line.
    async function starte(id, stufe, tiefe) {
        if (await steuerung.starte(id, stufe, tiefe)) {
            setWahl(null);
            setWaehlen(false);
        }
    }
    // A topic that starts at a known level still stops at the choice while a prerequisite is shaky.
    async function starteOderWaehle(alle, id, stufe) {
        const offen = api.voraussetzungen ? await api.voraussetzungen(id).catch(() => []) : [];
        if (offen.length === 0)
            return starte(id, stufe);
        setWahl(alle.find((l) => l.id === id) ?? null);
        setWaehlen(true);
    }
    function weiter() {
        setWahl(null);
        setWaehlen(false);
    }
    const laufend = laufendeLektion(z.stand);
    if (wahl) {
        return (_jsx(StartWahl, { lektion: wahl, ort: ortVon(wahl, faecher), laufend: laufend, zeile: z.zeile, voraussetzungen: voraus, onKnoten: oeffneKnoten, tiefeVorschlag: tiefeVorschlag, onStart: (stufe, tiefe) => void starte(wahl.id, stufe, tiefe), onWeiter: weiter, onZurueck: () => setWahl(null) }));
    }
    // Until the topic is handled, an empty view instead of a list that flashes up and goes.
    // Checked before the player: `fortsetzen()` may report another running lesson before the
    // list is loaded, and its player must not flash up before the topic's list replaces it.
    if (lernZiel && zielErledigt !== lernZiel && !fehler) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Lernen" }), _jsxs("p", { className: "gedaempft", children: ["Lernpfad zu \u201E", lernZiel.titel, "\u201C wird ge\u00F6ffnet \u2026"] })] }));
    }
    const laeuft = z.stand && z.stand.ansicht.phase !== "bereit" && !waehlen;
    if (laeuft) {
        return (_jsx(Spieler, { steuerung: steuerung, applet: applet, onZurueck: () => setWaehlen(true), empfehlung: empfehlung }));
    }
    const gezeigt = lernZiel && liste ? lektionenZumThema(liste, lernZiel.thema, lernZiel.lektion) : liste;
    return (_jsxs("section", { className: "ansicht lernen-ansicht", children: [_jsx("header", { className: "ansicht-kopf", children: _jsx("h1", { children: "Lernen" }) }), lernZiel && (_jsxs("p", { className: "lernpfad-filter klein", children: [_jsxs("span", { children: ["Lektionen zu \u201E", lernZiel.titel, "\u201C"] }), _jsx("button", { className: "verweis", onClick: alleLektionen, children: "Alle Lektionen" })] })), fehler && _jsx("p", { className: "fehler", children: fehler }), z.zeile && _jsx("p", { className: "gedaempft", children: z.zeile }), lernZiel && gezeigt?.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Zu diesem Thema gibt es noch keine Lektion." })) : (!fehler && (_jsx(Lektionsliste, { liste: faecher === null ? null : gezeigt, faecher: faecher, laufend: laufend, onWaehle: (l) => setWahl(l), onWeiter: weiter, zuerst: lernZiel ? [] : lage?.uebungen.filter((u) => u.vorn), onUmbenennen: async (l, titel) => {
                    await titelSetzen("lektion", l.id, titel);
                    // Read the lessons again so the new title (and its sort place) shows.
                    setListe(await api.lektionen());
                } })))] }));
}
