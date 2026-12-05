import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { altpruefungen, blaetter as blaetterLesen, fachJetzt, kiProbeStand, leseplan, prioSetzen, pruefbereich, anschauen as anschauenListe, appletsListe, faecherUebersicht, kapitelTitelSetzen, themaVerschieben, themenTauschen, titelSetzen, wirkungen, } from "../api";
import { Anlegen } from "../anlegen/Anlegen";
import { Abdeckung } from "../anlegen/Abdeckung";
import { Bestand } from "../anlegen/Bestand";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import { FACH_REITER, MEHR_REITER, useNavigation } from "../layout/navigation";
import { steuerungLage } from "../steuerung/api";
import { useVault } from "../vault";
import { FachKarten } from "../cortex/FachKarten";
import { FachPruefung } from "../cortex/FachPruefung";
import { AnschauenListe } from "./Anschauen";
import { Applets } from "./Applets";
import { Aufgaben } from "./Aufgaben";
import { Blaetter, BlattNeu, FachSchalter } from "./Blaetter";
import { JetztZeile } from "./JetztZeile";
import { LeseplanListe } from "./Leseplan";
import { Bearbeitfeld } from "./Bearbeiten";
import { AppletBuehne } from "../lernen/AppletBuehne";
import { tauriLernApi } from "../lernen/api";
import { Probepruefung } from "./Probepruefung";
import { AngabenZeile, Pruefungsangaben } from "./Pruefungsangaben";
import { kartenListe } from "../wiederholen/api";
import { KapitelOptionen, kapitelWahl, ThemaNeu } from "./ThemaNeu";
import { ThemaEinstufung } from "./ThemaEinstufung";
import { ThemaNotiz } from "./ThemaNotiz";
import { useThemenZiehen } from "./themen-ziehen";
import { StufenBalken, StufenMarke } from "./Stufen";
import { CortexThemen } from "../cortex/CortexThemen";
import { blattKapitel } from "../cortex/aufgaben";
import { CortexUebersicht } from "../cortex/CortexUebersicht";
import { FachKopf, FachThemen } from "../cortex/FachThemen";
import { LektionenArchiv } from "../cortex/LektionenArchiv";
import { fachPauseSetzen, themenBloecke } from "../cortex/fachApi";
import { hatFortschritt, kapitelVon, naechsterIndex, naechstesThema, stufenWort, themaNummer, wirkungSatz, } from "./faecher-darstellung";
import "./faecher.css";
/** The "what moved" section looks back one week. */
const WIRKUNG_TAGE = 7;
/** Subject color: the one chosen (`farbe`, 0.8.20), else x1–x5 by position. */
export function fachFarbe(index, farbe) {
    return farbe ?? `var(--x${(index % 5) + 1})`;
}
function themaZiel(t) {
    return { thema: t.id, titel: t.titel };
}
function kapitelSchluessel(t) {
    return t.kapitel === null ? "ohne" : String(t.kapitel);
}
/**
 * The priority of a subject. The date decides until someone sets it, so the field stays out of the
 * way of fields and of exams that are over, unless a value is there to be taken back.
 */
function PrioWahl({ fach, onGeaendert }) {
    const [fehler, setFehler] = useState(null);
    const wirkt = !fach.gebiet && (fach.tage_bis === null || fach.tage_bis >= 0);
    if (!wirkt && !fach.prio)
        return null;
    async function setze(wert) {
        try {
            await prioSetzen(fach.id, (wert || null));
            setFehler(null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    return (_jsxs("span", { className: "prio-wahl klein", children: [fach.prio && _jsx("span", { className: "status status-laeuft", children: "von Hand" }), _jsxs("select", { "aria-label": `Priorität von ${fach.titel}`, value: fach.prio ?? "", onChange: (e) => void setze(e.target.value), children: [_jsx("option", { value: "", children: "Aus dem Termin" }), _jsx("option", { value: "hoch", children: "Hoch" }), _jsx("option", { value: "mittel", children: "Mittel" }), _jsx("option", { value: "niedrig", children: "Niedrig" })] }), fehler && (_jsx("span", { className: "fehler", role: "alert", children: fehler }))] }));
}
const AUFGABEN_ROLLEN = new Set(["uebung", "altaufgabe"]);
/** Keys typed into a field stay text. */
function schreibtGerade(ziel) {
    return ziel instanceof HTMLElement && (ziel.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ziel.tagName));
}
/** A subject: the tabs under its title, in Themen the chapters as tabs. */
export function FachAnsicht({ fach, index, start, onZurueck, onLernpfad, onProbe, version, onGeaendert = () => { }, lektionen = [], ruht = false, cortexWahl, }) {
    const { meldeFachOffen } = useNavigation();
    const [bearbeiten, setBearbeiten] = useState(false);
    const [buehne, setBuehne] = useState(null);
    const [fachReiter, setFachReiter] = useState(start.reiter ?? "themen");
    const [alt, setAlt] = useState(null);
    const [pruefenMoeglich, setPruefenMoeglich] = useState(false);
    const [appletListe, setAppletListe] = useState([]);
    const [anschauen, setAnschauen] = useState([]);
    const [anschauenVon, setAnschauenVon] = useState(null);
    const [karten, setKarten] = useState([]);
    const [kartenStand, setKartenStand] = useState(0);
    const [bestandOffen, setBestandOffen] = useState(false);
    const [abdeckungOffen, setAbdeckungOffen] = useState(false);
    const [offen, setOffen] = useState(new Set());
    const [notizVon, setNotizVon] = useState(null);
    const [einstufungVon, setEinstufungVon] = useState(null);
    const [lage, setLage] = useState(null);
    const [jetzt, setJetzt] = useState(null);
    const [blaetter, setBlaetter] = useState([]);
    const [blattStand, setBlattStand] = useState(0);
    const [blattOffen, setBlattOffen] = useState(start.blatt ?? null);
    const [blattNeu, setBlattNeu] = useState(false);
    const [plan, setPlan] = useState(null);
    const [planFehler, setPlanFehler] = useState(null);
    const [leseStand, setLeseStand] = useState(0);
    const [bloecke, setBloecke] = useState(null);
    const [bloeckeFehler, setBloeckeFehler] = useState(null);
    const [pauseFehler, setPauseFehler] = useState(null);
    const kapitel = kapitelVon(fach.themen);
    const naechstes = naechstesThema(fach.themen);
    const mitStufen = hatFortschritt(fach.themen);
    const erstes = start.kapitel ?? (naechstes ? kapitelSchluessel(naechstes) : kapitel[0]?.schluessel);
    const [gewaehlt, setReiter] = useState(erstes ?? "");
    // A chapter can vanish while editing (its last topic moved away): then the first one counts.
    const reiter = kapitel.some((k) => k.schluessel === gewaehlt) ? gewaehlt : (kapitel[0]?.schluessel ?? "");
    const [markiert, setMarkiert] = useState(start.thema ?? null);
    const listeRef = useRef(null);
    const aktuell = kapitel.find((k) => k.schluessel === reiter);
    // Moving a topic: busy while the core writes, the error stays until the next move.
    const [tauscht, setTauscht] = useState(false);
    const tauschtRef = useRef(false);
    const [reihenFehler, setReihenFehler] = useState(null);
    // After a move the focus follows the topic to its new place (the list is read again).
    const folgen = useRef(null);
    useEffect(() => {
        const f = folgen.current;
        if (!f)
            return;
        const zeile = listeRef.current?.querySelector(`[data-thema="${f.thema}"]`);
        if (!zeile)
            return;
        folgen.current = null;
        const knoepfe = [...zeile.querySelectorAll("button.verschieben")];
        const ziel = knoepfe.find((b) => b.dataset.richtung === String(f.richtung) && !b.disabled) ?? knoepfe.find((b) => !b.disabled);
        ziel?.focus();
    }, [fach.themen]);
    async function verschiebe(themen, i, richtung) {
        const nachbar = themen[i + richtung];
        if (!nachbar || tauschtRef.current)
            return;
        tauschtRef.current = true;
        setTauscht(true);
        try {
            await themenTauschen(themen[i].id, nachbar.id);
            setReihenFehler(null);
            folgen.current = { thema: themen[i].id, richtung };
            onGeaendert();
        }
        catch (e) {
            setReihenFehler(String(e));
        }
        finally {
            tauschtRef.current = false;
            setTauscht(false);
        }
    }
    /** The drag and the chapter choice: to another chapter, or within this one to any place. */
    async function bringe(themaId, ziel, vor) {
        if (tauschtRef.current)
            return;
        tauschtRef.current = true;
        setTauscht(true);
        try {
            await themaVerschieben(themaId, ziel, vor);
            setReihenFehler(null);
            onGeaendert();
        }
        catch (e) {
            setReihenFehler(String(e));
        }
        finally {
            tauschtRef.current = false;
            setTauscht(false);
        }
    }
    const ziehen = useThemenZiehen(reiter, (thema, a) => {
        void bringe(thema, kapitelWahl(a.kapitel), a.vor);
    });
    useEffect(() => {
        let lebt = true;
        // Without the blocks the tab says why; "Mehr" still has the list of topics.
        themenBloecke(fach.id).then((b) => {
            if (!lebt)
                return;
            setBloecke(b);
            setBloeckeFehler(null);
        }, (e) => lebt && setBloeckeFehler(String(e)));
        return () => {
            lebt = false;
        };
    }, [fach.id, version, blattStand, fach.themen]);
    useEffect(() => {
        let lebt = true;
        altpruefungen(fach.id).then((d) => lebt && setAlt(d), () => { });
        return () => {
            lebt = false;
        };
    }, [fach.id, version]);
    useEffect(() => {
        let lebt = true;
        // Without an answer the tab follows the past exams alone, as it always did.
        Promise.allSettled([pruefbereich(fach.id), kiProbeStand(fach.id)]).then(([b, k]) => {
            if (!lebt)
                return;
            const mini = b.status === "fulfilled" && b.value.mini.frei.length + b.value.mini.warten.length > 0;
            setPruefenMoeglich(mini || (k.status === "fulfilled" && k.value.key_da && k.value.plan !== null));
        });
        return () => {
            lebt = false;
        };
    }, [fach.id, version]);
    useEffect(() => {
        let lebt = true;
        // Without the list the tab stays hidden; the rest of the subject works as before.
        appletsListe(fach.id).then((d) => lebt && setAppletListe(d), () => { });
        return () => {
            lebt = false;
        };
    }, [fach.id, version]);
    useEffect(() => {
        let lebt = true;
        // Without the list the topics show no "Anschauen"; the rest of the subject works as before.
        // Opening a topic's list reads it again, so a tafel the tutor just built is there.
        anschauenListe(fach.id).then((d) => lebt && setAnschauen(d), () => { });
        return () => {
            lebt = false;
        };
    }, [fach.id, version, anschauenVon]);
    useEffect(() => {
        let lebt = true;
        // Without the list the tab stays hidden; the rest of the subject works as before.
        kartenListe(fach.id).then((d) => lebt && setKarten(d), () => { });
        return () => {
            lebt = false;
        };
    }, [fach.id, version, kartenStand]);
    useEffect(() => {
        let lebt = true;
        // Without it the subject shows what it always showed, in the order of the list.
        steuerungLage(fach.id).then((l) => lebt && setLage(l), () => { });
        return () => {
            lebt = false;
        };
    }, [fach.id, version, blattStand]);
    useEffect(() => {
        let lebt = true;
        // Without these the subject has no button and no sheets; everything else works as before.
        fachJetzt(fach.id).then((j) => lebt && setJetzt(j), () => { });
        blaetterLesen(fach.id).then((b) => lebt && setBlaetter(b), () => { });
        return () => {
            lebt = false;
        };
    }, [fach.id, version, blattStand, fach.themen]);
    useEffect(() => {
        let lebt = true;
        // A subject without a plan has no tab; a file that cannot be read says so there.
        leseplan(fach.id).then((p) => {
            if (!lebt)
                return;
            setPlan(p);
            setPlanFehler(null);
        }, (e) => {
            if (!lebt)
                return;
            setPlan(null);
            setPlanFehler(String(e));
        });
        return () => {
            lebt = false;
        };
    }, [fach.id, version, leseStand, fach.themen]);
    // A jump inside the open subject brings the same `start` key along, so only a new target moves.
    useEffect(() => {
        if (start.reiter)
            setFachReiter(start.reiter);
        if (start.blatt)
            setBlattOffen(start.blatt);
    }, [start]);
    const applets = new Map();
    const aufgabenVon = new Map();
    for (const l of lektionen) {
        if (!l.thema)
            continue;
        if (l.applet && !applets.has(l.thema))
            applets.set(l.thema, l.applet);
        if (l.rolle && AUFGABEN_ROLLEN.has(l.rolle)) {
            aufgabenVon.set(l.thema, [...(aufgabenVon.get(l.thema) ?? []), l]);
        }
    }
    const mitAufgaben = fach.themen.some((t) => aufgabenVon.has(t.id));
    const anschauenBei = new Map(anschauen.map((g) => [g.thema, g.eintraege]));
    const ohneThema = anschauenBei.get(null) ?? [];
    // The order of practice comes from the core: what a result moved up stands first.
    const stand = new Map((lage?.uebungen ?? []).map((u, i) => [u.lektion, { ...u, platz: i }]));
    for (const liste of aufgabenVon.values()) {
        const platz = (l) => stand.get(l.id)?.platz ?? Number.MAX_SAFE_INTEGER;
        liste.sort((a, b) => platz(a) - platz(b));
    }
    const echte = alt?.pruefungen.filter((p) => p.art !== "ki_probe" && p.art !== "uebung") ?? [];
    const altMitTeilen = echte.some((p) => p.teilaufgaben && p.teilaufgaben.length > 0);
    const uebungen = lage?.uebungen ?? [];
    const belegt = {
        themen: true,
        stufen: true,
        aufgaben: altMitTeilen || blaetter.length > 0 || uebungen.length > 0 || blattNeu,
        // Nothing here needs an exam: mini-tests and generated exams carry the tab on their own.
        // Every exam subject: the tab holds what is decided about it (0.8.20, S5).
        probe: !fach.gebiet || echte.length > 0 || (alt?.pruefungen.some((p) => p.art === "ki_probe") ?? false) || pruefenMoeglich,
        karten: karten.length > 0,
        applets: appletListe.length > 0,
        lesen: (plan?.abschnitte.length ?? 0) > 0 || planFehler !== null,
    };
    const sichtbar = FACH_REITER.filter((r) => belegt[r.id]);
    const zeigeReiter = belegt[fachReiter] ? fachReiter : "themen";
    const imMehr = MEHR_REITER.some((r) => r.id === zeigeReiter);
    const sichtbarSchluessel = sichtbar.map((r) => r.id).join(" ");
    // The sidebar shows the tabs of the open subject.
    useEffect(() => {
        meldeFachOffen?.({ fach: fach.id, reiter: sichtbarSchluessel.split(" "), aktuell: zeigeReiter });
        return () => meldeFachOffen?.(null);
    }, [fach.id, sichtbarSchluessel, zeigeReiter, meldeFachOffen]);
    // The digits go to the tabs. A hidden tab keeps its digit, so the same key always means the same.
    useEffect(() => {
        if (ruht || bearbeiten || buehne)
            return;
        function onTaste(e) {
            if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey)
                return;
            if (schreibtGerade(e.target))
                return;
            const r = FACH_REITER.find((x) => x.taste === e.key);
            if (r && sichtbarSchluessel.split(" ").includes(r.id))
                setFachReiter(r.id);
        }
        window.addEventListener("keydown", onTaste);
        return () => window.removeEventListener("keydown", onTaste);
    }, [ruht, bearbeiten, buehne, sichtbarSchluessel]);
    // A grid cell opened this view: bring that topic into sight and onto the keyboard.
    useEffect(() => {
        if (!markiert)
            return;
        const zeile = listeRef.current?.querySelector(`[data-thema="${markiert}"]`);
        zeile?.scrollIntoView?.({ block: "nearest" });
        zeile?.querySelector("button")?.focus();
    }, [markiert]);
    /** From a section of the reading plan to its topic. */
    function zeigeThema(id) {
        const t = fach.themen.find((x) => x.id === id);
        if (!t)
            return;
        setFachReiter("stufen");
        setReiter(kapitelSchluessel(t));
        setMarkiert(id);
    }
    function waehle(schluessel) {
        setReiter(schluessel);
        setMarkiert(null);
    }
    function umschalten(id) {
        setOffen((o) => {
            const n = new Set(o);
            if (!n.delete(id))
                n.add(id);
            return n;
        });
    }
    function onReiterTaste(e) {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight")
            return;
        const schluessel = kapitel.map((k) => k.schluessel);
        const i = schluessel.indexOf(reiter);
        const neu = schluessel[naechsterIndex(i, e.key === "ArrowLeft" ? -1 : 1, schluessel.length)];
        waehle(neu);
        e.currentTarget.querySelector(`[data-reiter="${neu}"]`)?.focus();
        e.preventDefault();
    }
    function onListeTaste(e) {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown")
            return;
        if (bearbeiten) {
            // Alt+↑/↓ moves the topic of the focused row; plain arrows stay with the text fields.
            if (!e.altKey || !aktuell)
                return;
            const id = e.target.closest("[data-thema]")?.dataset.thema;
            const i = aktuell.themen.findIndex((t) => t.id === id);
            if (i < 0)
                return;
            e.preventDefault();
            void verschiebe(aktuell.themen, i, e.key === "ArrowUp" ? -1 : 1);
            return;
        }
        const knoepfe = [...e.currentTarget.querySelectorAll("button.lernpfad")];
        const i = knoepfe.findIndex((b) => b === document.activeElement);
        const ziel = i < 0 ? 0 : naechsterIndex(i, e.key === "ArrowUp" ? -1 : 1, knoepfe.length);
        knoepfe[ziel]?.focus();
        e.preventDefault();
    }
    const aufA = aktuell ? aktuell.themen.filter((t) => t.stufe === "A").length : 0;
    if (buehne) {
        return _jsx(AppletBuehne, { appletKey: buehne.key, titel: buehne.titel, onSchliessen: () => setBuehne(null) });
    }
    return (_jsxs("section", { className: "ansicht fach-ansicht", "data-testid": "fach-ansicht", style: { ["--fach"]: fachFarbe(index, fach.farbe) }, children: [_jsxs("nav", { className: "brotkrumen klein", "aria-label": "Pfad", children: [_jsx("button", { className: "verweis", onClick: onZurueck, children: "\u00DCbersicht" }), _jsx("span", { "aria-hidden": "true", children: "/" }), cortexWahl ? cortexWahl(zeigeReiter) : _jsx("span", { "aria-current": "page", children: fach.titel }), !bearbeiten && (_jsx("button", { className: "verweis brotkrumen-aktion", onClick: () => {
                            setBearbeiten(true);
                            setFachReiter("stufen");
                        }, children: "Bearbeiten" }))] }), bearbeiten ? (_jsxs("div", { className: "fach-bearbeiten", children: [_jsxs("label", { children: [_jsx("span", { className: "etikett", children: fach.gebiet ? "Name des Bereichs" : "Name des Fachs" }), _jsx(Bearbeitfeld, { name: fach.gebiet ? "Name des Bereichs" : "Name des Fachs", wert: fach.titel, className: "gross", onSpeichern: async (t) => {
                                    await titelSetzen("fach", fach.id, t);
                                    onGeaendert();
                                } })] }), _jsx("button", { className: "primaer", onClick: () => setBearbeiten(false), children: "Fertig" }), _jsx(PrioWahl, { fach: fach, onGeaendert: onGeaendert }), _jsx(Pruefungsangaben, { fach: fach, onGeaendert: onGeaendert }), _jsxs("p", { children: [_jsx("button", { "data-testid": "fach-pause", onClick: async () => {
                                    try {
                                        await fachPauseSetzen(fach.id, !fach.pausiert);
                                        setPauseFehler(null);
                                        onGeaendert();
                                    }
                                    catch (e) {
                                        setPauseFehler(String(e));
                                    }
                                }, children: fach.pausiert ? "Pause beenden" : "Fach pausieren" }), pauseFehler && (_jsxs("span", { className: "klein fehler", role: "alert", children: [" ", pauseFehler] }))] }), _jsxs("details", { className: "bestand-klappe", onToggle: (e) => setBestandOffen(e.currentTarget.open), children: [_jsx("summary", { children: "Bestand und Auftrag f\u00FCr eine KI" }), bestandOffen && _jsx(Bestand, { fachId: fach.id, pruefung: !fach.gebiet })] }), _jsxs("details", { className: "bestand-klappe", onToggle: (e) => setAbdeckungOffen(e.currentTarget.open), children: [_jsx("summary", { children: "Abdeckung der Lernpfade" }), abdeckungOffen && _jsx(Abdeckung, { fachId: fach.id })] })] })) : (_jsxs("header", { children: [_jsx("h1", { children: fach.titel }), fach.pausiert && _jsx("p", { className: "klein gedaempft", children: "pausiert" }), _jsx(FachKopf, { fach: fach })] })), _jsxs("div", { className: "fach-reiter", role: "tablist", "aria-label": "Reiter des Fachs", children: [sichtbar.map((r) => (_jsxs("button", { role: "tab", "data-testid": `fach-reiter-${r.id}`, "aria-label": r.titel, "aria-keyshortcuts": r.taste, "aria-selected": r.id === "stufen" ? imMehr : zeigeReiter === r.id, onClick: () => setFachReiter(r.id), children: [_jsx(SymbolBild, { name: r.symbol, groesse: 16 }), r.titel, _jsx("kbd", { children: r.taste })] }, r.id))), !bearbeiten && (_jsx("button", { className: "fach-reiter-neu klein", "data-testid": "blatt-anlegen", onClick: () => {
                            setBlattNeu(true);
                            setFachReiter("aufgaben");
                        }, children: "Blatt anlegen" }))] }), !bearbeiten && (_jsx(JetztZeile, { schritt: jetzt?.jetzt ?? null, onImFach: (z) => {
                    if (z.art === "blatt")
                        setBlattOffen(z.blatt);
                    setFachReiter(z.art === "blatt" ? "aufgaben" : "probe");
                } })), imMehr && !bearbeiten && (_jsx("div", { className: "reiter", role: "tablist", "aria-label": "Mehr", children: MEHR_REITER.filter((r) => belegt[r.id]).map((r) => (_jsx("button", { role: "tab", "aria-selected": zeigeReiter === r.id, onClick: () => setFachReiter(r.id), children: r.titel }, r.id))) })), zeigeReiter === "stufen" && !bearbeiten && _jsx(AngabenZeile, { angaben: fach.angaben }), zeigeReiter === "stufen" && !bearbeiten && (_jsx(CortexThemen, { fach: fach, onGeaendert: onGeaendert, onThema: (id, titel) => onLernpfad({ thema: id, titel }), version: blattStand })), zeigeReiter === "stufen" && mitStufen && _jsx(StufenBalken, { themen: fach.themen }), zeigeReiter === "themen" && (_jsx(LektionenArchiv, { fach: fach.id, themen: bloecke ?? [], onGeaendert: () => setBlattStand((n) => n + 1) })), zeigeReiter === "themen" ? (bloecke ? (_jsx(FachThemen, { bloecke: bloecke, start: start.thema, onLernpfad: onLernpfad, onAufgabe: (pruefung) => {
                    // shortcut: opens the sheet, not its part `nr`; the sheet view has no jump to a part yet.
                    setBlattOffen(pruefung);
                    setFachReiter("aufgaben");
                }, onBlatt: (pruefung) => {
                    setBlattOffen(pruefung);
                    setFachReiter("aufgaben");
                }, onLesen: () => setFachReiter("lesen"), onKarten: () => setFachReiter("karten") })) : bloeckeFehler ? (_jsxs("p", { className: "klein fehler", role: "alert", children: ["Die Themen konnten nicht gelesen werden: ", bloeckeFehler] })) : (_jsx("p", { className: "gedaempft", children: "Themen werden gelesen \u2026" }))) : zeigeReiter === "karten" ? (_jsx(FachKarten, { fachId: fach.id, alle: karten, onGeaendert: () => setKartenStand((n) => n + 1) })) : zeigeReiter === "lesen" ? (_jsxs("div", { role: "tabpanel", "aria-label": "Lesen", children: [planFehler && (_jsxs("p", { className: "klein fehler", role: "alert", children: ["Der Leseplan konnte nicht gelesen werden: ", planFehler] })), plan && _jsx(LeseplanListe, { plan: plan, onThema: zeigeThema, onGeaendert: () => setLeseStand((n) => n + 1) })] })) : zeigeReiter === "aufgaben" ? (_jsxs("div", { role: "tabpanel", "aria-label": "Aufgaben", className: "stapel", children: [!fach.gebiet && (_jsx(FachSchalter, { fach: fach, onGeaendert: () => {
                            onGeaendert();
                            setBlattStand((n) => n + 1);
                        } })), blattNeu && (_jsx(BlattNeu, { fachId: fach.id, onAbbrechen: () => setBlattNeu(false), onFertig: (id) => {
                            setBlattNeu(false);
                            setBlattOffen(id);
                            setBlattStand((n) => n + 1);
                        } })), blaetter.length > 0 && (_jsx(Blaetter, { blaetter: blaetter, kapitel: blattKapitel(kapitel, blaetter, alt?.pruefungen ?? []), offen: blattOffen, onOffen: setBlattOffen, onLektion: (lektion, titel) => onLernpfad({ thema: lektionen.find((l) => l.id === lektion)?.thema ?? "", titel, lektion }), onGeaendert: () => setBlattStand((n) => n + 1) })), _jsx(Aufgaben, { fach: fach, daten: alt, blaetter: [], blattOffen: blattOffen, onBlattOffen: setBlattOffen, onBlattGeaendert: () => setBlattStand((n) => n + 1), uebungen: uebungen, gemischt: jetzt?.gemischt ?? [], onLektion: (lektion, titel, thema) => onLernpfad({ thema: thema ?? "", titel, lektion }) })] })) : zeigeReiter === "probe" ? (_jsx(FachPruefung, { fach: fach, onGeaendert: onGeaendert, onProbe: onProbe, version: version })) : zeigeReiter === "applets" ? (_jsx("div", { role: "tabpanel", "aria-label": "Applets", children: _jsx(Applets, { fach: fach, applets: appletListe, onOeffne: (a) => setBuehne({ key: a.key, titel: a.titel }) }) })) : (_jsxs(_Fragment, { children: [kapitel.length > 0 && (_jsx("div", { className: "reiter", role: "tablist", "aria-label": "Kapitel", onKeyDown: onReiterTaste, children: kapitel.map((k) => (_jsxs("button", { role: "tab", "data-reiter": k.schluessel, className: ziehen.abwurf?.kapitel === k.schluessel && reiter !== k.schluessel ? "abwurf" : undefined, "aria-selected": reiter === k.schluessel, tabIndex: reiter === k.schluessel ? 0 : -1, onClick: () => waehle(k.schluessel), children: [k.nr !== null && _jsx("span", { className: "nr", children: k.nr }), k.titel, _jsx("span", { className: "anzahl", children: k.themen.length })] }, k.schluessel))) })), aktuell ? (_jsxs("div", { role: "tabpanel", "aria-label": aktuell.titel, className: "kapitel", children: [_jsxs("h2", { className: "kapitel-titel", children: [aktuell.nr !== null && _jsx("span", { className: "nr", children: aktuell.nr }), bearbeiten && aktuell.nr !== null ? (_jsx(Bearbeitfeld, { name: `Name von Kapitel ${aktuell.nr}`, wert: aktuell.themen.find((t) => t.kapitel_titel)?.kapitel_titel ?? "", platzhalter: `Kapitel ${aktuell.nr}`, onSpeichern: async (neu) => {
                                            await kapitelTitelSetzen(fach.id, aktuell.nr, neu);
                                            onGeaendert();
                                        } })) : (aktuell.titel), _jsx("span", { className: "kapitel-stand klein gedaempft", children: mitStufen
                                            ? `${aufA} von ${aktuell.themen.length} auf A`
                                            : `${aktuell.themen.length} ${aktuell.themen.length === 1 ? "Thema" : "Themen"}` }), bearbeiten ? (_jsx(Hilfe, { name: "Themen ordnen", text: _jsxs(_Fragment, { children: ["Namen \u00E4ndern sich beim Verlassen des Felds oder mit Enter. Zieh ein Thema am Griff an seinen Platz oder auf einen Kapitel-Reiter. Ohne Maus: Die Pfeile tauschen es mit seinem Nachbarn, auch mit", " ", _jsx("kbd", { children: "Alt+\u2191" }), " und ", _jsx("kbd", { children: "Alt+\u2193" }), ", die Auswahl darunter bringt es in ein anderes Kapitel. Nummern, Fortschritt und Notizen bleiben beim Thema. Inhalte \u00E4ndert die KI \u00FCber den MCP."] }) })) : (!mitAufgaben && (_jsx(Hilfe, { name: "Themen", text: "Ein Klick auf ein Thema startet seinen Lernpfad. \u00DCbungs- und Altaufgaben erscheinen hier beim Thema, sobald sie im Vault sind." })))] }), _jsx("ol", { className: ziehen.abwurf?.kapitel === reiter && ziehen.abwurf.vor === null
                                    ? "themen-liste abwurf-ende"
                                    : "themen-liste", ref: listeRef, onKeyDown: onListeTaste, children: aktuell.themen.map((t, i) => {
                                    const aufgaben = aufgabenVon.get(t.id) ?? [];
                                    const auf = offen.has(t.id);
                                    return (_jsxs("li", { "data-thema": t.id, className: [
                                            "thema-zeile",
                                            t.id === markiert ? "bestaetigt markiert" : "",
                                            t.id === naechstes?.id ? "ist-naechstes" : "",
                                            ziehen.zieht === t.id ? "zieht" : "",
                                            ziehen.abwurf?.kapitel === reiter && ziehen.abwurf.vor === t.id ? "abwurf-vor" : "",
                                        ]
                                            .filter(Boolean)
                                            .join(" "), children: [_jsxs("span", { className: "nr", children: [bearbeiten && (
                                                    // No tab stop: the arrows and the chapter choice are the way without a mouse.
                                                    _jsx("button", { className: "griff", tabIndex: -1, "aria-hidden": "true", title: "Ziehen, um das Thema zu verschieben", disabled: tauscht, ...ziehen.griff(t.id), children: _jsx(SymbolBild, { name: "griff", groesse: 16 }) })), themaNummer(t)] }), _jsxs("span", { className: "thema-text", children: [bearbeiten ? (_jsxs(_Fragment, { children: [_jsx(Bearbeitfeld, { name: `Titel von ${themaNummer(t)}`, wert: t.titel, onSpeichern: async (neu) => {
                                                                    await titelSetzen("thema", t.id, neu);
                                                                    onGeaendert();
                                                                } }), _jsx("select", { className: "thema-kapitel", "aria-label": `Kapitel von ${t.titel}`, value: aktuell.schluessel, disabled: tauscht, onChange: (e) => void bringe(t.id, kapitelWahl(e.target.value), null), children: _jsx(KapitelOptionen, { kapitel: kapitel }) })] })) : (_jsx("button", { className: "thema-titel lernpfad", "data-testid": "thema-lernpfad", title: "Lernpfad starten", onClick: () => onLernpfad(themaZiel(t)), children: t.titel })), mitStufen && _jsx("span", { className: "klein gedaempft", children: stufenWort(t.stufe) })] }), mitStufen ? _jsx(StufenMarke, { stufe: t.stufe }) : _jsx("span", {}), bearbeiten ? (_jsx("span", { className: "thema-knoepfe", role: "group", "aria-label": `Reihenfolge von ${t.titel}`, children: [-1, 1].map((richtung) => (_jsx("button", { className: "verschieben", "data-richtung": richtung, "aria-label": richtung < 0 ? `${t.titel} nach oben` : `${t.titel} nach unten`, title: richtung < 0 ? "Nach oben (Alt+↑)" : "Nach unten (Alt+↓)", disabled: tauscht || !aktuell.themen[i + richtung], onClick: () => void verschiebe(aktuell.themen, i, richtung), children: richtung < 0 ? "↑" : "↓" }, richtung))) })) : (_jsxs("span", { className: "thema-knoepfe", children: [applets.has(t.id) && (_jsx("button", { className: "applet-knopf", title: "Das Applet ohne Lektion \u00F6ffnen", onClick: () => setBuehne({ key: applets.get(t.id), titel: t.titel }), children: "Applet" })), anschauenBei.has(t.id) && (_jsxs("button", { className: "aufgaben-knopf", "data-testid": "anschauen-knopf", title: "Tafeln und Applets zu diesem Thema", "aria-expanded": anschauenVon === t.id, onClick: () => setAnschauenVon((n) => (n === t.id ? null : t.id)), children: ["Anschauen ", _jsx("span", { className: "anzahl", children: anschauenBei.get(t.id).length })] })), mitAufgaben && (_jsxs("button", { className: "aufgaben-knopf", "aria-expanded": auf, onClick: () => umschalten(t.id), disabled: aufgaben.length === 0, children: ["Aufgaben ", _jsx("span", { className: "anzahl", children: aufgaben.length })] })), _jsx("button", { className: "notiz-knopf", "data-testid": "notiz-knopf", "aria-expanded": notizVon === t.id, onClick: () => setNotizVon((n) => (n === t.id ? null : t.id)), children: "Notiz" }), _jsx("button", { className: "einstufen-knopf", "data-testid": "einstufen-knopf", "aria-expanded": einstufungVon === t.id, onClick: () => setEinstufungVon((n) => (n === t.id ? null : t.id)), children: "Einstufen" })] })), auf && !bearbeiten && (_jsx("ul", { className: "thema-aufgaben", children: aufgaben.map((l) => (_jsxs("li", { children: [_jsx("button", { className: "verweis", onClick: () => onLernpfad({ thema: t.id, titel: l.titel, lektion: l.id }), children: l.titel }), _jsxs("span", { className: "klein gedaempft", children: [l.rolle === "altaufgabe" ? "Altaufgabe" : "Übung", stand.get(l.id)?.warum && ` · ${stand.get(l.id)?.warum}`] })] }, l.id))) })), anschauenVon === t.id && !bearbeiten && _jsx(AnschauenListe, { eintraege: anschauenBei.get(t.id) ?? [] }), notizVon === t.id && _jsx(ThemaNotiz, { themaId: t.id, titel: t.titel }), einstufungVon === t.id && !bearbeiten && (_jsx(ThemaEinstufung, { themaId: t.id, titel: t.titel, 
                                                // A premise's path belongs to another topic: the lesson knows which.
                                                onLernpfad: (p) => onLernpfad({
                                                    thema: lektionen.find((l) => l.id === p.id)?.thema ?? t.id,
                                                    titel: p.titel,
                                                    lektion: p.id,
                                                }) }))] }, t.id));
                                }) }), bearbeiten && reihenFehler && (_jsx("p", { className: "klein fehler", role: "alert", children: reihenFehler }))] })) : (_jsx("p", { className: "gedaempft", children: "In diesem Fach gibt es noch keine Themen." })), !bearbeiten && ohneThema.length > 0 && (_jsxs("section", { className: "anschauen-ohne", "aria-label": "Anschauen ohne Thema", children: [_jsx("h3", { className: "etikett", children: "Anschauen \u00B7 Ohne Thema" }), _jsx(AnschauenListe, { eintraege: ohneThema })] })), bearbeiten && (_jsx(ThemaNeu, { fachId: fach.id, kapitel: kapitel, vorgabe: aktuell?.schluessel ?? "", onAngelegt: (k) => {
                            setReiter(k === null ? "ohne" : String(k));
                            onGeaendert();
                        } }))] }))] }));
}
export function Faecher() {
    const { vault } = useVault();
    const [daten, setDaten] = useState(null);
    const [bewegt, setBewegt] = useState([]);
    const [fehler, setFehler] = useState(null);
    const [probeZiel, setProbeZiel] = useState(null);
    const [probeVersion, setProbeVersion] = useState(0);
    const [anlegen, setAnlegen] = useState(null);
    const { lernpfad, fachZiel, leistenKlick } = useNavigation();
    const [offen, setOffen] = useState(fachZiel);
    const titelRef = useRef(null);
    const cortexRef = useRef(null);
    const [stand, setStand] = useState(0);
    const [lektionen, setLektionen] = useState([]);
    useEffect(() => {
        // For "Applet" and the tasks of a topic; without the list the rest works as before.
        tauriLernApi.lektionen().then(setLektionen, () => { });
    }, [vault.root]);
    const ersterKlick = useRef(leistenKlick);
    useEffect(() => {
        if (fachZiel)
            setOffen(fachZiel);
    }, [fachZiel]);
    // "Fächer" in the sidebar while a subject is open leads back to the overview.
    useEffect(() => {
        if (leistenKlick !== ersterKlick.current) {
            setOffen(null);
            setAnlegen(null);
        }
    }, [leistenKlick]);
    useEffect(() => {
        let aktuell = true;
        setFehler(null);
        Promise.all([faecherUebersicht(), wirkungen(WIRKUNG_TAGE)])
            .then(([u, w]) => {
            if (!aktuell)
                return;
            setDaten(u);
            setBewegt(w);
        })
            .catch((e) => aktuell && setFehler(String(e)));
        return () => {
            aktuell = false;
        };
    }, [vault.root, stand]);
    const probe = probeZiel && (_jsx(Probepruefung, { ziel: probeZiel, onEnde: () => {
            setProbeZiel(null);
            setProbeVersion((v) => v + 1);
        } }));
    if (fehler) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Cortex" }), _jsxs("p", { className: "fehler", children: ["Die F\u00E4cher konnten nicht gelesen werden: ", fehler] })] }));
    }
    if (!daten) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Cortex" }), _jsx("p", { className: "gedaempft", children: "F\u00E4cher werden gelesen \u2026" })] }));
    }
    if (anlegen) {
        return (_jsx(Anlegen, { art: anlegen, onAbbrechen: () => setAnlegen(null), onFertig: (fach) => {
                setAnlegen(null);
                setOffen({ fach });
                setStand((n) => n + 1);
            } }));
    }
    const index = offen ? daten.faecher.findIndex((f) => f.id === offen.fach) : -1;
    const cortexWahl = (reiter) => (_jsxs("select", { ref: cortexRef, "aria-label": "Cortex w\u00E4hlen", value: index >= 0 ? daten.faecher[index].id : "", onChange: (e) => {
            const fokussiert = document.activeElement === e.currentTarget;
            setOffen({ fach: e.target.value, reiter });
            if (fokussiert)
                requestAnimationFrame(() => cortexRef.current?.focus());
        }, children: [index < 0 && _jsx("option", { value: "", disabled: true, children: "Cortex w\u00E4hlen" }), daten.faecher.map((f) => _jsx("option", { value: f.id, children: f.titel }, f.id))] }));
    if (offen && index >= 0) {
        return (_jsxs(_Fragment, { children: [_jsx(FachAnsicht, { fach: daten.faecher[index], index: index, start: offen, onZurueck: () => {
                        setOffen(null);
                        requestAnimationFrame(() => titelRef.current?.focus());
                    }, onLernpfad: lernpfad, onProbe: setProbeZiel, version: probeVersion, onGeaendert: () => setStand((n) => n + 1), lektionen: lektionen, ruht: probeZiel !== null, cortexWahl: cortexWahl }, `${offen.fach}-${offen.kapitel ?? ""}-${offen.thema ?? ""}-${offen.reiter ?? ""}`), probe] }));
    }
    const fachTitel = (id) => daten.faecher.find((f) => f.id === id)?.titel;
    const uni = daten.faecher.filter((f) => !f.gebiet);
    const gebiete = daten.faecher.filter((f) => f.gebiet);
    const zeilen = (faecher) => (_jsx(CortexUebersicht, { faecher: faecher, alle: daten.faecher, onOeffne: setOffen, onGeaendert: () => setStand((n) => n + 1) }));
    return (_jsxs("section", { className: "ansicht faecher", children: [_jsxs("header", { className: "ansicht-kopf", children: [_jsx("h1", { ref: titelRef, tabIndex: -1, children: "Cortex" }), _jsxs("div", { className: "faecher-neu", children: [daten.faecher.length > 0 && cortexWahl(), _jsx("button", { "data-testid": "neue-pruefung", onClick: () => setAnlegen("pruefung"), children: "Ich habe jetzt eine Pr\u00FCfung" }), _jsx("button", { "data-testid": "neues-gebiet", onClick: () => setAnlegen("gebiet"), children: "Neuer Bereich" })] })] }), daten.faecher.length === 0 ? (_jsxs("p", { className: "gedaempft", children: ["Noch keine F\u00E4cher im Vault. Ein Fach ist ein Ordner unter ", _jsx("span", { className: "mono", children: "faecher/" }), " mit einer Datei ", _jsx("span", { className: "mono", children: "fach.md" }), "."] })) : (uni.length > 0 && zeilen(uni)), gebiete.length > 0 && (_jsxs("section", { className: "gebiete-block", "aria-labelledby": "gebiete-titel", "data-testid": "gebiete", children: [_jsx("h2", { id: "gebiete-titel", children: _jsx(Hilfe, { name: "Bereiche", text: "Ohne Pr\u00FCfung, einfach weil es dich interessiert. Die Uni geht vor.", children: "Bereiche" }) }), zeilen(gebiete)] })), bewegt.length > 0 && (_jsxs("section", { className: "bewegt-block", "aria-labelledby": "bewegt-titel", children: [_jsx("h2", { id: "bewegt-titel", children: "Was sich bewegt hat" }), _jsx("ul", { className: "bewegt", children: bewegt.map((w) => (_jsxs("li", { children: [wirkungSatz(w.titel, w.nach), fachTitel(w.fach) && _jsxs("span", { className: "gedaempft", children: [", ", fachTitel(w.fach)] })] }, `${w.t}-${w.thema}-${w.nach}`))) })] })), daten.kaputt.length > 0 && (_jsxs("details", { className: "gedaempft kaputt", children: [_jsx("summary", { children: daten.kaputt.length === 1
                            ? "Eine Datei konnte nicht gelesen werden."
                            : `${daten.kaputt.length} Dateien konnten nicht gelesen werden.` }), _jsx("ul", { children: daten.kaputt.map((k) => (_jsx("li", { className: "mono", children: k.pfad }, k.pfad))) })] })), probe] }));
}
