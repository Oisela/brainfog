import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { neueId } from "./api";
import { abspiel, lektionApi, lektionFenster, plan, planWeiter, vorbereitungApi, } from "./lektion";
import { fortschritt, verlaufZeilen } from "./fortschritt";
import { Text } from "./karten";
import { ProbeLaeufer } from "./kacheln/Erklaer";
import { Kapitelwahl, spanne } from "./Kapitelwahl";
import { tauriBrettApi } from "./api";
import { tutorBrett } from "./seite";
import { Dialog } from "../design/Dialog";
import { Haken } from "../design/Tinte";
import { hashFuer } from "../einstellungen/seiten";
import { explorerApi } from "../explorer/api";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { zettelApi } from "../zettel/zettel.api";
import { LektionModellwahl } from "../tutor/frei/modellwahl.platz";
import "./lektion.css";
const SEITEN = ["Quellen", "Seiten", "Stil", "Start"];
/** The page with the summary and Los. */
const START = SEITEN.length - 1;
const SPRACHE = [
    ["einfach", "Einfach"],
    ["normal", "Normal"],
    ["fachlich", "Fachlich"],
];
const NAEHE = [
    ["genau", "Genau wie dort"],
    ["darueber", "Darüber hinaus"],
    ["uebersicht", "Übersicht"],
];
const GENAU = [
    ["kurz", "Kurz"],
    ["normal", "Normal"],
    ["streng", "Streng"],
];
/** One line of what he does while preparing: it runs, then it has its tick and stays (4. 12.). */
export function Schritt({ fertig = false, children }) {
    return (_jsxs("li", { className: fertig ? "lektion-schritt" : "lektion-schritt laeuft", "data-fertig": fertig || undefined, children: [_jsx("span", { className: "lektion-schritt-zeichen", "aria-hidden": "true", children: fertig ? _jsx(Haken, { zieht: true }) : _jsx("span", { className: "dreht" }) }), _jsx("span", { children: children })] }));
}
const schritteText = (n) => (n === 1 ? "1 Schritt" : `${n} Schritte`);
const dateiname = (pfad) => pfad.split("/").pop();
export const name = (pfad) => dateiname(pfad).replace(/\.(pdf|md)$/i, "");
export const art = (pfad) => (/\.pdf$/i.test(pfad) ? "PDF" : "Notiz");
/** Without a Cortex the window offers nothing: then the search goes through all his readable files. */
export async function alleDateien() {
    const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
    const baeume = await Promise.all(vaults.map((v) => explorerApi.baum(v.id)));
    return baeume
        .flatMap((b) => b.dateien)
        .filter((d) => d.da && /\.(pdf|md)$/i.test(d.pfad))
        .map((d) => ({ datei: d.kennung, pfad: d.pfad, gewaehlt: false }));
}
/** Lines that start a step in what he writes while planning ("1. …"), for the progress. */
export const geplant = (text) => text.split("\n").filter((z) => /^\s*\d+[.)]\s/.test(z)).length;
/** Seconds without incoming output/activity before showing the hang warning (LZ1). */
const HAENGT_SEKUNDEN = 60;
/** The running line before the core names an action and before the plan has a step (LZ1). */
function fortschrittText(gelesenAnzahl) {
    return gelesenAnzahl === 0 ? "Die Quellen werden gelesen …" : "Die Lektion wird geplant …";
}
const gelesenZahl = (lauf) => lauf?.art === "bereit" ? lauf.v.gelesen.length : lauf?.art === "liest" ? lauf.gelesen.length : 0;
/** The chip value of "Weiß ich nicht mehr", next to the answers' indices. */
const WEISS_NICHT = "weiss-nicht";
export function Wahl({ titel, werte, wert, onWahl, name = titel, }) {
    return (_jsxs("fieldset", { className: "lektion-wahl", children: [_jsx("legend", { children: _jsx(Text, { text: titel }) }), werte.map(([w, text]) => (_jsxs("label", { className: w === wert ? "lektion-chip gewaehlt" : "lektion-chip", children: [_jsx("input", { type: "radio", name: name, checked: w === wert, onChange: () => onWahl(w) }), _jsx(Text, { text: text })] }, w)))] }));
}
/** Starts the error of a preparation that ended in his question (`plan::RUECKFRAGE`, LZ1). */
export const RUECKFRAGE = "Rückfrage des Tutors: ";
/** How often a running preparation's list is read from the core (VH1); the log is read cached. */
const ZEILEN_MS = 1500;
/** What the window starts with when the header brings a run back (VH1). */
function laufVon(w) {
    if (w?.art === "bereit" && w.ergebnis)
        return { art: "bereit", v: w.ergebnis };
    if (w?.art !== "laeuft")
        return null;
    const jetzt = Date.now();
    return { art: "liest", text: "", gelesen: [], aktion: null, letzteAktivitaet: jetzt, seit: jetzt, schreibt: 0, aktionen: [] };
}
/**
 * Los and Go of a window in `lektionFenster`, the same for lesson and exercise: Los prepares in a
 * chat of its own, Go makes the new board and asks for its first dot; closing without Go goes back.
 */
export function useVorbereiten(api, was = "Lektion", wieder, schluessel) {
    const [lauf, setLauf] = useState(() => laufVon(wieder));
    // VH1: the run's ID in the core's log, and its fixed steps as the core counts them.
    const id = useRef(wieder?.id ?? null);
    const [zeilen, setZeilen] = useState(wieder?.zeilen ?? []);
    // A run brought back goes on with his wish of then; the pages may not show all of it.
    const [gemerkt, setGemerkt] = useState(wieder?.wunsch);
    const liesZeilen = () => {
        const i = id.current;
        if (i)
            void vorbereitungApi.stand(i).then((st) => i === id.current && Array.isArray(st?.zeilen) && setZeilen(st.zeilen), () => { });
    };
    const klein = useSyncExternalStore(lektionFenster.abonniere, () => lektionFenster.klein(schluessel));
    // Put away and no run any more: it ended in an error or a question, so the header says it waits.
    const stand = lauf?.art === "bereit" ? "bereit" : lauf ? "laeuft" : klein ? "wartet" : null;
    // VH2: the header lists every run with its ID and how far its steps are.
    const fertig = zeilen.filter((z) => z.stand === "fertig").length;
    useEffect(() => lektionFenster.melde(stand && { was, art: stand }, schluessel, { vid: id.current, fertig, gesamt: zeilen.length }), [stand, was, schluessel, fertig, zeilen.length, lauf]);
    const [fehler, setFehler] = useState(() => wieder?.fehler ? `${wieder.fehler} Drück noch einmal Los.` : null);
    // LZ1: a question back instead of a plan; the lesson window asks it, the exercise shows the error.
    const [rueckfrage, setRueckfrage] = useState(null);
    const begonnen = useRef(false);
    const gelaufen = useRef(false);
    // The round of Los or Go still running: until it ends the shell holds the panel and refuses another board.
    const runde = useRef(Promise.resolve());
    const offen = useRef(true);
    const abgebrochen = useRef(false);
    // VH1: while a run goes, its list is read from the core; the log grows with sources read and
    // sections built, on any connection. A run brought back while it still goes (after a reload)
    // has no stream to this window, so here it also learns the end: its plan or its error.
    const laeuft = lauf?.art === "liest";
    useEffect(() => {
        if (!laeuft)
            return;
        const t = setInterval(() => {
            const i = id.current;
            if (!i)
                return;
            void vorbereitungApi.stand(i).then((st) => {
                if (i !== id.current || !Array.isArray(st?.zeilen))
                    return;
                setZeilen(st.zeilen);
                if (i !== wieder?.id || st.art === "laeuft")
                    return;
                if (st.art === "bereit" && st.ergebnis)
                    setLauf({ art: "bereit", v: st.ergebnis });
                else {
                    setLauf(null);
                    setFehler(`${st.fehler ?? "Die Vorbereitung ist abgebrochen."} Drück noch einmal Los.`);
                }
            }, () => { });
        }, ZEILEN_MS);
        return () => clearInterval(t);
    }, [laeuft]);
    // Cleanup on unmount, not only on the close button: switching the view (Ctrl+2) unmounts the page Tutor mid-Los.
    useEffect(() => {
        offen.current = true;
        return () => {
            offen.current = false;
            // Closed without Go: the header does not bring the run back.
            if (id.current && !begonnen.current)
                void vorbereitungApi.weg(id.current).catch(() => { });
            if (!gelaufen.current)
                return;
            // Otherwise the window would open again later on the page Tutor, empty, with the preparation lost.
            lektionFenster.schliesse(schluessel);
            // VH2: the run has a chat of its own and `weg` ended it; the chat and the board he has open are not touched.
        };
    }, []);
    // Closing unmounts the window; its cleanup above aborts and goes back.
    const zu = () => lektionFenster.schliesse(schluessel);
    // The cross, Esc and a click beside the window: while a preparation runs or is ready they only put
    // the window away, he gets it back from the header; "Abbrechen" is the way to stop it.
    const ablegen = () => {
        if (!lauf)
            return zu();
        document.activeElement?.blur();
        lektionFenster.setzeKlein(true, schluessel);
    };
    function abbrechen() {
        abgebrochen.current = true;
        if (id.current)
            void vorbereitungApi.weg(id.current).catch(() => { });
        id.current = null;
        setZeilen([]);
        setLauf(null);
    }
    async function los(wunsch, antwort) {
        setFehler(null);
        setRueckfrage(null);
        // The run before (an error, his question) is done with: this Los is a new one.
        if (id.current)
            void vorbereitungApi.weg(id.current).catch(() => { });
        const neu = neueId();
        id.current = neu;
        setZeilen([]);
        setGemerkt(wunsch);
        abgebrochen.current = false;
        gelaufen.current = true;
        setLauf({
            art: "liest",
            text: "",
            gelesen: [],
            aktion: null,
            letzteAktivitaet: Date.now(),
            seit: Date.now(),
            schreibt: 0,
            aktionen: [],
        });
        try {
            const v = await (runde.current = api.vorbereiten(wunsch, {
                ansicht: "tutor",
                fach: null,
                blatt: null,
                brett: null,
                datei: null,
                stift: null,
            }, (t) => setLauf((l) => l?.art === "liest"
                ? {
                    ...l,
                    text: l.text + t,
                    letzteAktivitaet: t.length > 0 ? Date.now() : l.letzteAktivitaet,
                }
                : l), (z) => {
                setLauf((l) => l?.art === "liest"
                    ? {
                        ...l,
                        gelesen: [...l.gelesen, z],
                        letzteAktivitaet: Date.now(),
                    }
                    : l);
                liesZeilen();
            }, (a) => setLauf((l) => l?.art === "liest"
                ? {
                    ...l,
                    aktion: a,
                    letzteAktivitaet: Date.now(),
                    aktionen: l.aktionen.at(-1) === a ? l.aktionen : [...l.aktionen, a],
                    schreibt: Math.max(l.schreibt, Number(/^Schritt (\d+) schreiben$/.exec(a)?.[1] ?? 0)),
                }
                : l), antwort, neu));
            liesZeilen();
            if (offen.current && !abgebrochen.current)
                setLauf({ art: "bereit", v });
        }
        catch (e) {
            if (!offen.current || abgebrochen.current)
                return;
            setLauf(null);
            const text = String(e);
            if (text.startsWith(RUECKFRAGE))
                setRueckfrage(text.slice(RUECKFRAGE.length));
            setFehler(`${text} Drück noch einmal Los.`);
        }
        void freiSteuerung.lade();
    }
    async function go(wunsch, v) {
        setFehler(null);
        setLauf({ art: "go" });
        try {
            const b = await (runde.current = api.go(wunsch, v.plan, v.chat, id.current ?? undefined));
            begonnen.current = true;
            tutorBrett.setze({ art: "brett", brett: b.kopf.id, titel: b.kopf.titel });
            await freiSteuerung.frisch();
            lektionFenster.schliesse(schluessel);
            // 0.8.9, H5: a preparation that built sections plays them; „Weiter“ then needs no model.
            // Only ready sections play; a step whose section is not ready falls to the model (`nochmal`).
            if (v.abschnitte) {
                const [alle, stand] = await Promise.all([
                    lektionApi.abschnitte(v.abschnitte),
                    lektionApi.vorbereitung(v.abschnitte, v.plan.schritte.length),
                ]);
                const bereit = alle.filter((a) => stand.abschnitte.some((s) => s.punkt === a.punkt && s.bereit));
                if (bereit.length)
                    abspiel.beginne(b.kopf.id, bereit);
            }
            await plan.lies(b.kopf.id);
            // 0.8, I3: when the brain filled a prior-knowledge slip, Hans asks first before step 1.
            const z = await zettelApi.stand(b.kopf.id).catch(() => null);
            // The slip's own buttons set Hans' sentence (ZettelKnoepfe).
            if (!(z?.zettelart === "vorwissen" && z.offen))
                await planWeiter(b.kopf.id);
        }
        catch (e) {
            if (!offen.current)
                return;
            setLauf({ art: "bereit", v });
            setFehler(String(e));
        }
    }
    return { lauf, setLauf, fehler, setFehler, rueckfrage, zu, ablegen, klein, abbrechen, los, go, zeilen, gemerkt, setGemerkt };
}
/**
 * The window "Lektion erstellen" (0.7, A5; entwuerfe/v0.7/ablaeufe, "Lektion" and "Aus dem
 * Cortex starten"): pages Quellen, Stil, Start, one main button at the bottom right that is
 * Weiter, then Los, then Go. Los prepares in the window until "Bereit"; Go makes the new
 * whiteboard, opens it and starts step one. Everything it decides comes from the core (K4).
 */
export function LektionFenster({ wo, schluessel }) {
    const [seite, setSeite] = useState(wo.seite === "start" ? START : 0);
    const [cortex, setCortex] = useState(wo.cortex ?? null);
    const [liste, setListe] = useState(null);
    const [gewaehlt, setGewaehlt] = useState(new Set());
    const [suche, setSuche] = useState("");
    const [was, setWas] = useState(wo.was ?? "");
    // #1337: ticked chapters or pages per chosen PDF; none means the whole file.
    // Held here, not in the picker: it is unmounted on Weiter, in the search and on unticking.
    const [wahlen, setWahlen] = useState({});
    const [stil, setStil] = useState(wo.wieder?.wunsch?.stil ?? {
        sprache: "normal",
        naehe: "genau",
        genauigkeit: "normal",
    });
    // MW1: model and thinking level for this lesson only; the choice goes with every Los of it.
    const [modell, setModell] = useState(null);
    const { lauf, setLauf, fehler, setFehler, rueckfrage, zu, ablegen, klein, abbrechen, los, go, zeilen: kernZeilen, gemerkt, setGemerkt } = useVorbereiten({ ...lektionApi, vorbereiten: (w, k, s, g, a, r, v) => lektionApi.vorbereiten(w, k, s, g, a, r, v, modell) }, "Lektion", wo.wieder, schluessel);
    const [antwort, setAntwort] = useState("");
    const [jetzt, setJetzt] = useState(() => Date.now());
    useEffect(() => {
        if (lauf?.art !== "liest")
            return;
        setJetzt(Date.now());
        const id = setInterval(() => setJetzt(Date.now()), 1000);
        return () => clearInterval(id);
    }, [lauf?.art]);
    // "Überspringen" of the questions at the start (K7b): Go sends them without answers.
    const [weg, setWeg] = useState(false);
    // 0.8.9, H5: the sections of the preparation, from the log; the ID from the first probe request.
    const [vorbereitung, setVorbereitung] = useState(null);
    const [abschnittPlan, setAbschnittPlan] = useState(null);
    const boxen = useRef(new Map());
    const klappeRef = useRef(null);
    const naechsterFokus = useRef(null);
    useEffect(() => {
        let aus = false;
        (async () => {
            const a = await lektionApi.start(wo);
            const quellen = a.quellen.length ? a.quellen : await alleDateien();
            if (aus)
                return;
            setCortex(a.cortex);
            setListe(quellen);
            setGewaehlt(new Set(
            // Only what the list shows: a source from another Cortex would go along unseen.
            wo.dateien?.filter((d) => quellen.some((q) => q.datei === d)) ??
                quellen.filter((q) => q.gewaehlt).map((q) => q.datei)));
        })().catch((e) => aus || setFehler(String(e)));
        return () => {
            aus = true;
        };
    }, [wo.datei, wo.cortex]);
    const anfrage = suche.trim().toLowerCase();
    const sichtbar = useMemo(() => (liste ?? []).filter((q) => !anfrage || dateiname(q.pfad).toLowerCase().includes(anfrage)), [liste, anfrage]);
    const ausgewaehlt = sichtbar.filter((q) => gewaehlt.has(q.datei));
    const uebrige = sichtbar.filter((q) => !gewaehlt.has(q.datei));
    // Moving a source between chosen and collapsed unmounts its checkbox; restore focus to a visible neighbour.
    useEffect(() => {
        const ziel = naechsterFokus.current;
        if (!ziel)
            return;
        naechsterFokus.current = null;
        if (ziel.art === "klappe")
            klappeRef.current?.focus();
        else
            boxen.current.get(ziel.id)?.focus();
    }, [gewaehlt]);
    const wunsch = {
        cortex,
        quellen: [...gewaehlt],
        was: was.trim(),
        stil,
        bereiche: [...gewaehlt].flatMap((datei) => (wahlen[datei]?.bereiche ?? []).map((b) => ({ datei, ...b }))),
    };
    const pdfs = (liste ?? []).filter((q) => gewaehlt.has(q.datei) && /\.pdf$/i.test(q.pfad));
    const gewaehltNamen = (liste ?? [])
        .filter((q) => gewaehlt.has(q.datei))
        .map((q) => name(q.pfad));
    const v = lauf?.art === "bereit" ? lauf.v : null;
    const idDerAbschnitte = v ? (v.abschnitte ?? null) : lauf?.art === "liest" ? abschnittPlan : null;
    const zahlGeplant = v ? v.plan.schritte.length : lauf?.art === "liest" ? geplant(lauf.text) : 0;
    useEffect(() => {
        if (!idDerAbschnitte || !zahlGeplant)
            return setVorbereitung(null);
        let aus = false;
        let weg;
        const lies = () => lektionApi.vorbereitung(idDerAbschnitte, zahlGeplant).then((st) => aus || setVorbereitung(st), () => { });
        void lies();
        tauriBrettApi.beiVerlauf(() => void lies()).then((w) => (aus ? w() : (weg = w)), () => { });
        return () => {
            aus = true;
            weg?.();
        };
    }, [idDerAbschnitte, zahlGeplant]);
    // Sections built under this preparation: the bar counts the ready ones, Go waits for all.
    // Also with none built yet: „0 von 7“, not a full bar.
    const abschnitte = vorbereitung;
    const unfertig = !!v && !!abschnitte && abschnitte.bereit < abschnitte.geplant;
    const liest = lauf?.art === "liest" || lauf?.art === "go";
    const stilleSek = lauf?.art === "liest"
        ? Math.max(0, Math.floor((jetzt - lauf.letzteAktivitaet) / 1000))
        : 0;
    const haengt = lauf?.art === "liest" && stilleSek >= HAENGT_SEKUNDEN;
    // Each source's line shows as soon as the core has read it (K4b), the answer has them all again.
    const gelesen = v ? v.gelesen : lauf?.art === "liest" ? lauf.gelesen : [];
    // LP1: the honest bars, from the events the run already sent; the counting is in fortschritt.ts.
    const f = fortschritt({
        quellen: gewaehlt.size,
        gelesen: gelesenZahl(lauf),
        geplant: zahlGeplant,
        schreibt: lauf?.art === "liest" ? lauf.schreibt : 0,
        planFertig: !!v,
        abschnitte,
        seitMs: lauf?.art === "liest" ? jetzt - lauf.seit : 0,
    });
    // A step's script can grow the plan and so lower a share: the bar never goes back within a run.
    const hoechst = useRef(0);
    if (!lauf)
        hoechst.current = 0;
    else
        hoechst.current = f.fertig ? 1 : Math.max(hoechst.current, f.gesamt);
    const prozent = Math.floor(100 * hoechst.current);
    // What happened stays after the run, too (Nachtrag 4. 12.): Bereit and Go keep the last list.
    const aktionen = useRef([]);
    if (!lauf)
        aktionen.current = [];
    else if (lauf.art === "liest")
        aktionen.current = lauf.aktionen;
    // VH1: the core's fixed steps; the guessed lines only where the core has none (no vault log).
    const geraten = verlaufZeilen({
        gelesen,
        aktionen: aktionen.current,
        geplant: zahlGeplant,
        planFertig: !!v,
        // The sections have their own line with its bar below (UI 4. 12.).
        abschnitte: null,
    });
    const zeilen = kernZeilen.length
        ? kernZeilen.filter((z) => z.stand !== "offen").map((z) => ({ text: z.stand === "laeuft" ? `${z.text} …` : z.text, fertig: z.stand === "fertig" }))
        : geraten;
    // Never quietly: an error, his question or a hang bring the window back at once. A run that
    // came back interrupted after a start waits in the header instead (VH1): it is not new.
    const ersterFehler = useRef(fehler);
    useEffect(() => {
        if ((fehler && fehler !== ersterFehler.current) || rueckfrage !== null || haengt)
            lektionFenster.setzeKlein(false, schluessel);
    }, [fehler, rueckfrage, haengt, schluessel]);
    // A plan prepared for other pages is not the one Go may take: back on them, Los comes again.
    const gehe = (i) => {
        setSeite(i);
        if (i < START) {
            setLauf(null);
            setGemerkt(undefined);
        }
    };
    // A run brought back keeps his wish of then (VH1); the pages may not show all of it.
    const wunschLos = gemerkt ?? wunsch;
    const ohneZiel = !wunsch.was && gewaehlt.size === 0;
    const haupt = seite < START
        ? {
            text: "Weiter",
            aus: seite === 0 && ohneZiel,
            tu: () => gehe(seite + 1),
        }
        : lauf?.art === "bereit"
            ? {
                text: unfertig ? `Mit ${abschnitte.bereit} von ${abschnitte.geplant} starten` : "Go",
                aus: false,
                tu: () => void go(wunschLos, weg
                    ? {
                        ...lauf.v,
                        plan: {
                            ...lauf.v.plan,
                            fragen: lauf.v.plan.fragen?.map(({ gewaehlt: _, weiss_nicht: __, ...f }) => f),
                        },
                    }
                    : lauf.v),
            }
            : {
                text: "Los",
                aus: liest || ohneZiel,
                tu: () => {
                    setWeg(false);
                    void los(wunschLos);
                },
            };
    const zusammen = [
        gewaehltNamen.length ? gewaehltNamen.join(" und ") : "ohne Quellen",
        wunsch.bereiche?.length ? `Seiten ${wunsch.bereiche.map(spanne).join(", ")}` : "",
        wunsch.was,
        `${SPRACHE.find(([w]) => w === stil.sprache)[1].toLowerCase()}e Sprache`,
        NAEHE.find(([w]) => w === stil.naehe)[1].toLowerCase(),
        GENAU.find(([w]) => w === stil.genauigkeit)[1].toLowerCase(),
    ]
        .filter(Boolean)
        .join(" · ");
    const teile = v?.plan.schritte.reduce((n, s) => n + (s.teile?.length ?? 0), 0) ?? 0;
    const fragen = v?.plan.fragen ?? [];
    // An answer stays once chosen: seeing whether it was right must not let him change it.
    // "Weiß ich nicht mehr" is an answer too (Entwurf, Reiter 9).
    const waehle = (i, w) => v &&
        fragen[i].gewaehlt === undefined &&
        !fragen[i].weiss_nicht &&
        setLauf({
            art: "bereit",
            v: {
                ...v,
                plan: {
                    ...v.plan,
                    fragen: fragen.map((f, j) => j !== i
                        ? f
                        : w === WEISS_NICHT
                            ? { ...f, weiss_nicht: true }
                            : { ...f, gewaehlt: Number(w) }),
                },
            },
        });
    const quelleZeile = (q) => (_jsx("li", { children: _jsxs("label", { className: gewaehlt.has(q.datei)
                ? "lektion-quelle gewaehlt"
                : "lektion-quelle", children: [_jsx("input", { type: "checkbox", ref: (el) => {
                        if (!el)
                            return;
                        boxen.current.set(q.datei, el);
                        return () => {
                            if (boxen.current.get(q.datei) === el)
                                boxen.current.delete(q.datei);
                        };
                    }, checked: gewaehlt.has(q.datei), onChange: (e) => {
                        const an = e.target.checked;
                        if (anfrage) {
                            naechsterFokus.current = { art: "datei", id: q.datei };
                        }
                        else {
                            const gruppe = an ? uebrige : ausgewaehlt;
                            const idx = gruppe.findIndex((x) => x.datei === q.datei);
                            const nachbar = gruppe[idx + 1] ?? gruppe[idx - 1];
                            naechsterFokus.current = nachbar
                                ? { art: "datei", id: nachbar.datei }
                                : an
                                    ? { art: "datei", id: q.datei }
                                    : { art: "klappe" };
                        }
                        const neu = new Set(gewaehlt);
                        if (an)
                            neu.add(q.datei);
                        else
                            neu.delete(q.datei);
                        setGewaehlt(neu);
                        // Unticked means the whole choice goes; ticked again it starts empty, as it shows.
                        if (!an)
                            setWahlen(({ [q.datei]: _, ...rest }) => rest);
                    } }), _jsx("span", { title: q.pfad, children: name(q.pfad) }), _jsx("small", { children: art(q.pfad) })] }) }, q.datei));
    return (_jsxs(_Fragment, { children: [lauf?.art === "liest" && _jsx(ProbeLaeufer, { beiPlan: setAbschnittPlan }), _jsxs(Dialog, { className: "lektion-fenster", label: "Lektion erstellen", onSchliessen: ablegen, versteckt: klein, portal: true, children: [_jsxs("header", { className: "lektion-kopf", children: [_jsx("h2", { children: "Lektion erstellen" }), _jsx("button", { type: "button", className: "mit-symbol", "aria-label": "Schlie\u00DFen", onClick: ablegen, children: "\u00D7" })] }), _jsx("p", { className: "lektion-erklaert", children: "Der Tutor erkl\u00E4rt dir ein Thema aus deinen Quellen, Schritt f\u00FCr Schritt." }), _jsxs("div", { className: "lektion-rumpf", children: [_jsx("ol", { className: "lektion-schiene", "aria-label": "Seiten", children: SEITEN.map((t, i) => (_jsx("li", { "aria-current": i === seite ? "step" : undefined, children: _jsxs("button", { type: "button", disabled: liest || (i > 0 && ohneZiel), onClick: () => gehe(i), children: [i + 1, "\u00A0 ", t] }) }, t))) }), _jsxs("div", { className: "lektion-seite", children: [seite === 0 && (_jsxs(_Fragment, { children: [_jsx("input", { type: "search", className: "lektion-suche", placeholder: "\u2315  Quellen suchen", "aria-label": "Quellen suchen", value: suche, onChange: (e) => setSuche(e.target.value) }), _jsx("p", { className: "lektion-titel", children: cortex ? `In diesem Cortex: ${cortex}` : "Deine Dateien" }), liste === null && !fehler && (_jsx("p", { className: "gedaempft", children: "Quellen werden gesucht \u2026" })), liste !== null && sichtbar.length === 0 && (_jsx("p", { className: "gedaempft", children: anfrage
                                                    ? "Keine passende Datei."
                                                    : "Keine Quellen. Er erklärt dann frei." })), (anfrage ? sichtbar : ausgewaehlt).length > 0 && (_jsx("ul", { className: "lektion-quellen", children: (anfrage ? [...ausgewaehlt, ...uebrige] : ausgewaehlt).map(quelleZeile) })), !anfrage && uebrige.length > 0 && (_jsxs("details", { className: "lektion-uebrige", children: [_jsxs("summary", { ref: klappeRef, children: ["Weitere Quellen (", uebrige.length, ")"] }), _jsx("ul", { className: "lektion-quellen", children: uebrige.map(quelleZeile) })] })), _jsx("label", { className: "lektion-titel", htmlFor: "lektion-was", children: "Welcher Teil? (leer = alles)" }), _jsx("input", { id: "lektion-was", type: "text", autoFocus: true, value: was, placeholder: "Kapitel 2, Gau\u00DFsches Gesetz", onChange: (e) => setWas(e.target.value) })] })), seite === 1 && (_jsxs(_Fragment, { children: [pdfs.length === 0 && (_jsx("p", { className: "gedaempft", children: "Keine PDF gew\u00E4hlt. Der Tutor nimmt die Quellen ganz." })), pdfs.map((q) => (_jsxs("section", { className: "lektion-pdf", "aria-label": name(q.pfad), children: [_jsx("p", { className: "lektion-titel", children: name(q.pfad) }), _jsx(Kapitelwahl, { datei: q.datei, wahl: wahlen[q.datei], onWahl: (w) => setWahlen((alt) => ({ ...alt, [q.datei]: w })) })] }, q.datei)))] })), seite === 2 && (_jsxs(_Fragment, { children: [_jsx(Wahl, { titel: "Sprache", werte: SPRACHE, wert: stil.sprache, onWahl: (sprache) => setStil({ ...stil, sprache }) }), _jsx(Wahl, { titel: "N\u00E4he zum Skriptum", werte: NAEHE, wert: stil.naehe, onWahl: (naehe) => setStil({ ...stil, naehe }) }), _jsx(Wahl, { titel: "Wie genau", werte: GENAU, wert: stil.genauigkeit, onWahl: (genauigkeit) => setStil({ ...stil, genauigkeit }) }), _jsxs("fieldset", { className: "lektion-wahl", children: [_jsx("legend", { children: "Modell" }), _jsx(LektionModellwahl, { wert: modell, onWahl: setModell })] })] })), seite === START && (_jsxs(_Fragment, { children: [_jsx("p", { children: zusammen }), lauf && (_jsxs("div", { className: "lektion-fortschritt", children: [lauf.art === "liest" && _jsx(Nebel, {}), _jsxs("div", { className: "lektion-balken-zeile", children: [_jsx("span", { className: "gedaempft", children: "Gesamt" }), _jsx("span", { className: f.fertig ? "lektion-balken voll" : "lektion-balken anteil", role: "progressbar", "aria-label": "Lektion erstellen, gesamt", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": prozent, style: { "--anteil": `${prozent}%` } }), _jsxs("span", { className: "lektion-prozent", children: [prozent, " %"] })] }), !f.fertig && lauf.art !== "go" && (_jsxs("div", { className: "lektion-balken-zeile", children: [_jsx("span", { className: "gedaempft", children: f.schritt.text }), _jsx("span", { className: f.schritt.anteil === null ? "lektion-balken" : "lektion-balken anteil", role: "progressbar", "aria-label": `Jetzt: ${f.schritt.text}`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": f.schritt.anteil === null ? undefined : Math.floor(100 * f.schritt.anteil), style: { "--anteil": `${100 * (f.schritt.anteil ?? 0)}%` } })] })), lauf.art === "liest" && _jsx("p", { className: "gedaempft lektion-live", children: f.zeit }), _jsxs("ol", { className: "lektion-schritte", role: "status", "aria-label": "Vorbereiten", children: [zeilen.map((z, i) => (_jsx(Schritt, { fertig: z.fertig, children: z.text }, i))), lauf.art === "liest" && !zeilen.some((z) => !z.fertig) && (_jsx(Schritt, { children: fortschrittText(lauf.gelesen.length) })), v && (_jsxs(Schritt, { fertig: true, children: ["\u201E", v.plan.titel, "\u201C: ", schritteText(v.plan.schritte.length), " geplant", teile ? `, ${teile === 1 ? "1 Teil" : `${teile} Teile`}` : ""] })), abschnitte && (
                                                            // Honest (0.8.9, H5): the tick only once every section passed its probe.
                                                            _jsxs(Schritt, { fertig: abschnitte.bereit >= abschnitte.geplant, children: [abschnitte.bereit, " von ", abschnitte.geplant, " Abschnitten bereit", _jsx("span", { className: abschnitte.bereit >= abschnitte.geplant ? "lektion-balken voll" : "lektion-balken anteil", role: "progressbar", "aria-label": "Abschnitte", "aria-valuemin": 0, "aria-valuemax": abschnitte.geplant, "aria-valuenow": abschnitte.bereit, style: { "--anteil": `${(100 * abschnitte.bereit) / abschnitte.geplant}%` } })] })), v && !unfertig && (_jsx(Schritt, { fertig: true, children: _jsx("b", { className: "lektion-bereit", children: "Bereit." }) })), lauf.art === "go" && _jsx(Schritt, { children: "Das Whiteboard wird angelegt \u2026" })] }), lauf.art === "liest" && (_jsxs(_Fragment, { children: [_jsx("p", { className: "lektion-weiter", children: "Du kannst das Fenster schlie\u00DFen, er arbeitet weiter. Oben in der Leiste holst du es zur\u00FCck." }), _jsx("p", { className: "gedaempft lektion-live", children: lauf.text.length > 0 && stilleSek < 2
                                                                    ? `Zeichen kommen an (${lauf.text.length} Zeichen)`
                                                                    : lauf.text.length > 0
                                                                        ? `${lauf.text.length} Zeichen · wartet auf Anbieter seit ${stilleSek} s`
                                                                        : `wartet auf Anbieter seit ${stilleSek} s` }), haengt && (_jsxs("div", { className: "lektion-haengt", role: "alert", children: [_jsxs("p", { children: ["Seit ", stilleSek, " s keine Zeichen vom Anbieter. Die Anfrage h\u00E4ngt m\u00F6glicherweise."] }), _jsxs("div", { className: "lektion-haengt-knoepfe", children: [_jsx("button", { type: "button", onClick: abbrechen, children: "Abbrechen" }), _jsx("button", { type: "button", onClick: () => {
                                                                                    abbrechen();
                                                                                    zu();
                                                                                    location.hash = hashFuer("verbindungen");
                                                                                }, children: "Anderer Anbieter" })] })] }))] })), unfertig &&
                                                        abschnitte.abschnitte
                                                            .filter((a) => !a.bereit)
                                                            .map((a) => (_jsxs("p", { className: "gedaempft", children: ["Schritt ", a.punkt + 1, ":", " ", a.probe === "befunde"
                                                                    ? `Probe mit Befund: ${a.befunde[0]?.text ?? ""}`
                                                                    : a.drehbuch.length
                                                                        ? `Drehbuch passt nicht: ${a.drehbuch[0]}`
                                                                        : a.fragen === 0
                                                                            ? "keine Frage geschrieben"
                                                                            : "Probe läuft noch"] }, a.punkt))), v && fragen.length > 0 && !weg && (_jsxs("div", { className: "lektion-fragen", children: [_jsx("p", { className: "lektion-titel", children: "Fragen am Anfang: Was sitzt, wird k\u00FCrzer." }), fragen.map((f, i) => (_jsxs("div", { children: [_jsx(Wahl, { titel: f.text, name: `frage-${i}`, werte: [
                                                                            ...f.optionen.map((o, j) => [
                                                                                String(j),
                                                                                o,
                                                                            ]),
                                                                            [WEISS_NICHT, "Weiß ich nicht mehr"],
                                                                        ], wert: f.weiss_nicht
                                                                            ? WEISS_NICHT
                                                                            : String(f.gewaehlt ?? ""), onWahl: (w) => waehle(i, w) }), (f.gewaehlt !== undefined || f.weiss_nicht) && (_jsx("p", { className: "gedaempft", children: f.weiss_nicht ? (_jsxs(_Fragment, { children: ["Richtig ist:", " ", _jsx(Text, { text: f.optionen[f.richtig] })] })) : f.gewaehlt === f.richtig ? ("✓ Stimmt.") : (_jsxs(_Fragment, { children: ["\u2717 Richtig ist:", " ", _jsx(Text, { text: f.optionen[f.richtig] })] })) }))] }, i))), _jsx("button", { type: "button", onClick: () => setWeg(true), children: "\u00DCberspringen" })] })), v && fragen.length > 0 && weg && (_jsx("p", { className: "gedaempft", children: "Fragen \u00FCbersprungen." }))] }))] })), rueckfrage !== null && !liest ? (_jsxs("div", { className: "lektion-rueckfrage", role: "alert", children: [_jsxs("p", { children: ["Der Tutor fragt: ", rueckfrage] }), _jsx("textarea", { "aria-label": "Deine Antwort", value: antwort, onChange: (e) => setAntwort(e.target.value) }), _jsxs("div", { className: "lektion-haengt-knoepfe", children: [_jsx("button", { type: "button", disabled: !antwort.trim(), onClick: () => {
                                                            void los(wunsch, { frage: rueckfrage, antwort });
                                                            setAntwort("");
                                                        }, children: "Antworten" }), _jsx("button", { type: "button", onClick: () => {
                                                            void los(wunsch, { frage: rueckfrage, antwort: "" });
                                                            setAntwort("");
                                                        }, children: "Mach einfach" })] })] })) : (fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })))] })] }), _jsxs("footer", { className: "lektion-fuss", children: [lauf && (_jsx("button", { type: "button", className: "lektion-abbrechen", disabled: lauf.art === "go", onClick: lauf.art === "liest" ? abbrechen : zu, children: "Abbrechen" })), _jsx("button", { type: "button", disabled: seite === 0 || liest, onClick: () => gehe(seite - 1), children: "Zur\u00FCck" }), _jsx("button", { type: "button", className: "primaer", disabled: haupt.aus, onClick: haupt.tu, children: haupt.text })] })] })] }));
}
/** LP1: calm fog and a light while he waits, like the start (design/Start.tsx); still with „Weniger Bewegung“. */
function Nebel() {
    return (_jsxs("div", { className: "lektion-nebel", "aria-hidden": "true", children: [_jsx("i", {}), _jsx("i", {}), _jsx("i", {}), _jsx("b", {})] }));
}
