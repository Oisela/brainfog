import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { gehirnAnsicht, gehirnThemaAendern } from "../api";
import { themaNummer } from "../ansichten/faecher-darstellung";
import { Hilfe } from "../design/Hilfe";
import { lies, schreib } from "../einstellungen/speicher";
import { useNavigation, useNotizNavigation } from "../layout/navigation";
import { useVault } from "../vault";
import { Chronik } from "./Chronik";
import { BEHERRSCHUNG, istThemaStern, ortVon, STERN_FARBE, STERN_STUFEN, sternFarbeVon, STUFEN, themaSterneVon, themaSternFarbe, themenWahlFuer, umfeldVon, zaehle, zaehleSterne, } from "./darstellung";
import { GehirnDetails } from "./GehirnDetails";
import { GehirnGraph } from "./GehirnGraph";
import { ALLE, OHNE_FACH, rechneLayout } from "./layout";
import { useSprung } from "./sprung";
import { Sternbild } from "./Sternbild";
import { OhneThemaTafel } from "./SternbildTafel";
import "./gehirn.css";
const FACH_KEY = "lern.gehirn.fach";
const REITER_KEY = "lern.gehirn.reiter";
const REITER = [
    { id: "wolke", name: "Sternbild" },
    { id: "liste", name: "Liste" },
    { id: "zuletzt", name: "Was ist passiert" },
];
function gemerkterReiter() {
    return REITER.find((r) => r.id === lies(REITER_KEY))?.id ?? "wolke";
}
/** Only subjects that have nodes or topics: an empty one would show an empty graph. */
function fachWahl(a) {
    const da = new Set(a.knoten.map((k) => k.fach ?? OHNE_FACH));
    const liste = a.faecher.filter((f) => da.has(f.id) || f.themen.length > 0).map((f) => ({ id: f.id, name: f.kurz ?? f.titel }));
    return da.has(OHNE_FACH) ? [...liste, { id: OHNE_FACH, name: "Ohne Fach" }] : liste;
}
/** The topics that have statements, in the order of the overview. */
function themaWahl(a, fach) {
    const da = new Set(a.knoten.map((k) => k.thema));
    const mehrere = fach === ALLE && a.faecher.length > 1;
    return a.faecher
        .filter((f) => fach === ALLE || f.id === fach)
        .flatMap((f) => f.themen
        .filter((t) => da.has(t.id))
        .map((t) => {
        const name = `${themaNummer(t)} ${t.titel}`.trim();
        return { id: t.id, name: mehrere ? `${f.kurz ?? f.titel} · ${name}` : name };
    }));
}
/**
 * "Gehirn": what is known, as a constellation that shows how firmly it is held. The second tab keeps the
 * ordered view by topic and depth, with the stages of the learning paths. The legend counts in
 * both: at a glance what carries already and what is missing.
 */
export function Gehirn() {
    const { vault } = useVault();
    const { lernpfad, geheZu, knotenZiel, oeffneFach } = useNavigation();
    const { oeffneNotiz } = useNotizNavigation();
    const { springe, fehler: sprungFehler, setFehler: setSprungFehler } = useSprung();
    const [daten, setDaten] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [gemerkt, setGemerkt] = useState(() => lies(FACH_KEY) ?? ALLE);
    const [thema, setThema] = useState(ALLE);
    const [reiter, setReiter] = useState(gemerkterReiter);
    const [auswahl, setAuswahl] = useState(null);
    /** All of a node over the constellation, beyond what its panel shows. */
    const [alles, setAlles] = useState(false);
    const [ohneThemaOffen, setOhneThemaOffen] = useState(false);
    const [filterOffen, setFilterOffen] = useState(false);
    const [themaFehler, setThemaFehler] = useState(null);
    const flaeche = useRef(null);
    const filterWrap = useRef(null);
    useEffect(() => {
        if (!filterOffen)
            return;
        const zu = (e) => {
            if (!filterWrap.current?.contains(e.target))
                setFilterOffen(false);
        };
        const esc = (e) => {
            if (e.key === "Escape")
                setFilterOffen(false);
        };
        document.addEventListener("pointerdown", zu, true);
        document.addEventListener("keydown", esc);
        return () => {
            document.removeEventListener("pointerdown", zu, true);
            document.removeEventListener("keydown", esc);
        };
    }, [filterOffen]);
    useEffect(() => {
        let aktuell = true;
        setDaten(null);
        setFehler(null);
        setAuswahl(null);
        setOhneThemaOffen(false);
        setThemaFehler(null);
        gehirnAnsicht().then((a) => aktuell && setDaten(a), (e) => aktuell && setFehler(String(e)));
        return () => {
            aktuell = false;
        };
    }, [vault.id]);
    // Opened for one node (a link in a note): no filter may hide it, and the cloud has no exercises.
    useEffect(() => {
        const k = knotenZiel && daten?.knoten.find((k) => k.id.toUpperCase() === knotenZiel.toUpperCase());
        if (k)
            zeigeKnoten(k);
    }, [daten, knotenZiel]);
    function zeigeKnoten(k) {
        setGemerkt((g) => (g === ALLE || g === (k.fach ?? OHNE_FACH) ? g : ALLE));
        setThema(ALLE);
        setReiter((r) => (!k.wissen ? "liste" : r === "zuletzt" ? "wolke" : r));
        waehle(k.id);
    }
    const faecher = useMemo(() => (daten ? fachWahl(daten) : []), [daten]);
    // A subject remembered from another vault, or one without nodes by now, filters nothing.
    const fach = faecher.some((f) => f.id === gemerkt) ? gemerkt : ALLE;
    const themen = useMemo(() => (daten ? themaWahl(daten, fach) : []), [daten, fach]);
    // A topic of another subject, or one without statements by now, filters nothing.
    const themaFilter = themen.some((t) => t.id === thema) ? thema : ALLE;
    const layout = useMemo(() => {
        if (!daten)
            return null;
        const knoten = daten.knoten.filter((k) => themaFilter === ALLE || k.thema === themaFilter);
        return rechneLayout({ ...daten, knoten }, fach);
    }, [daten, fach, themaFilter]);
    const alle = useMemo(() => new Map(daten?.knoten.map((k) => [k.id, k])), [daten]);
    const sichtbar = useMemo(() => daten?.knoten.filter((k) => layout?.punkte.has(k.id)) ?? [], [daten, layout]);
    const zahlen = useMemo(() => zaehle(sichtbar), [sichtbar]);
    // The cloud shows what is known, exercises stay in the list, plus pale/whiteboard topic stars.
    const aussagen = useMemo(() => sichtbar.filter((k) => k.wissen), [sichtbar]);
    const themenStand = useMemo(() => new Map(daten?.themen.map((t) => [t.thema, t])), [daten]);
    const sterne = useMemo(() => {
        if (!daten)
            return [];
        const vorhanden = new Set(aussagen.flatMap((k) => (k.thema ? [k.thema] : [])));
        return [...aussagen, ...themaSterneVon(daten, fach, themaFilter, vorhanden, ALLE)];
    }, [daten, aussagen, fach, themaFilter]);
    const sternZahlen = useMemo(() => zaehleSterne(sterne.map((k) => {
        const ts = k.thema ? themenStand.get(k.thema) : null;
        return istThemaStern(k.id) ? themaSternFarbe(ts) : sternFarbeVon(k, ts);
    })), [sterne, themenStand]);
    const wahlFuer = useMemo(() => (f) => (daten ? themenWahlFuer(daten, f) : []), [daten]);
    const hatThemen = useMemo(() => daten?.faecher.some((f) => f.themen.length > 0) ?? false, [daten]);
    const ohneThema = useMemo(() => daten?.eintraege.filter((e) => !e.thema) ?? [], [daten]);
    const gewaehlt = auswahl ? (alle.get(auswahl) ?? null) : null;
    const gewaehltThemaStand = gewaehlt?.thema ? (themenStand.get(gewaehlt.thema) ?? null) : null;
    const gewaehltEintraege = useMemo(() => (gewaehlt?.thema ? (daten?.eintraege.filter((e) => e.thema === gewaehlt.thema) ?? []) : []), [daten, gewaehlt]);
    const umfeld = useMemo(() => (gewaehlt ? umfeldVon(gewaehlt) : null), [gewaehlt]);
    const verbindungen = useMemo(() => (auswahl ? (daten?.kanten.filter((l) => l.von === auswahl || l.nach === auswahl) ?? []) : []), [daten, auswahl]);
    function waehle(id) {
        setSprungFehler(null);
        setThemaFehler(null);
        setAlles(false);
        if (id)
            setOhneThemaOffen(false);
        setAuswahl(id);
    }
    async function aendereThema(plan, neuesThema) {
        setThemaFehler(null);
        try {
            await gehirnThemaAendern(plan, neuesThema);
            const neu = await gehirnAnsicht();
            setDaten(neu);
            if (neu.eintraege.every((e) => e.thema !== null))
                setOhneThemaOffen(false);
        }
        catch (e) {
            setThemaFehler(String(e));
        }
    }
    /** The panel goes away with the focus in it: the keyboard returns to the graph. */
    function schliesse() {
        waehle(null);
        flaeche.current?.focus({ preventScroll: true });
    }
    function waehleFach(id) {
        setGemerkt(id);
        setThema(ALLE);
        schreib(FACH_KEY, id);
        const k = auswahl ? alle.get(auswahl) : null;
        if (k && id !== ALLE && (k.fach ?? OHNE_FACH) !== id)
            waehle(null);
    }
    function waehleThema(id) {
        setThema(id);
        const k = auswahl ? alle.get(auswahl) : null;
        if (k && id !== ALLE && k.thema !== id)
            waehle(null);
    }
    function waehleReiter(r) {
        setReiter(r);
        schreib(REITER_KEY, r);
        setAlles(false);
        if (r === "wolke" && gewaehlt && !gewaehlt.wissen)
            waehle(null);
    }
    /** A click in "Was ist passiert": everything there leads to the place of what happened. */
    function folge(z) {
        if (z.art === "knoten") {
            const k = alle.get(z.id);
            if (k)
                zeigeKnoten(k);
        }
        else if (z.art === "lektion")
            lernpfad({ thema: z.thema ?? "", titel: z.titel, lektion: z.lektion });
        else if (z.art === "notiz")
            oeffneNotiz(z.id);
        else if (z.art === "fach") {
            oeffneFach({ fach: z.fach, thema: z.thema ?? undefined, reiter: z.probe ? "probe" : undefined });
        }
        else if (z.art === "karten")
            geheZu("wiederholen");
        else if (z.art === "tutor")
            geheZu("tutor");
        else if (z.art === "eingang")
            geheZu("eingang");
    }
    function onTaste(e) {
        if (e.key === "Escape" && auswahl) {
            // Taken here, or the shell would also end the focus mode.
            e.preventDefault();
            schliesse();
        }
    }
    if (fehler) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Gehirn" }), _jsx("p", { className: "fehler", children: fehler })] }));
    }
    if (!daten || !layout) {
        return (_jsxs("section", { className: "ansicht", children: [_jsx("h1", { children: "Gehirn" }), _jsx("p", { className: "gedaempft", children: "Gehirn wird geladen \u2026" })] }));
    }
    if (daten.knoten.length === 0 && !hatThemen && daten.eintraege.length === 0) {
        return (_jsxs("section", { className: "ansicht", "data-testid": "gehirn-leer", children: [_jsx("h1", { children: "Gehirn" }), _jsx("p", { children: "Hier w\u00E4chst dein Wissensgraph, sobald es Knoten gibt." }), _jsx("p", { className: "gedaempft", children: "Dieser Vault hat noch keine. Knoten entstehen aus Lektionen und Sitzungen; best\u00E4tigte Vorschl\u00E4ge erscheinen dann hier." })] }));
    }
    const istNacht = reiter === "wolke" && sterne.length > 0;
    const aktiverFilter = fach !== ALLE
        ? faecher.find((f) => f.id === fach)?.name ?? null
        : themaFilter !== ALLE
            ? themen.find((t) => t.id === themaFilter)?.name ?? null
            : null;
    const hatFilter = fach !== ALLE || themaFilter !== ALLE;
    return (_jsxs("section", { className: `gehirn${istNacht ? " gehirn-nacht" : ""}`, onKeyDown: onTaste, children: [_jsx("h1", { className: "unsichtbar", children: "Gehirn" }), _jsxs("header", { className: "gehirn-oben-links", children: [_jsx("div", { className: "reiter gehirn-reiter", role: "tablist", "aria-label": "Darstellung", children: REITER.map((r) => (_jsx("button", { role: "tab", "aria-selected": reiter === r.id, onClick: () => waehleReiter(r.id), children: r.name }, r.id))) }), ohneThema.length > 0 && (_jsxs("button", { className: "gehirn-ohne-thema", "aria-pressed": ohneThemaOffen, "data-testid": "gehirn-ohne-thema", onClick: () => {
                            setAuswahl(null);
                            setOhneThemaOffen((o) => !o);
                        }, children: ["Ohne Thema (", ohneThema.length, ")"] }))] }), reiter !== "zuletzt" && (_jsxs("div", { className: "gehirn-oben-rechts", ref: filterWrap, children: [_jsxs("button", { type: "button", className: `gehirn-filter-knopf${hatFilter ? " aktiv" : ""}`, "aria-expanded": filterOffen, "aria-haspopup": "dialog", "data-testid": "gehirn-filter-knopf", onClick: () => setFilterOffen((o) => !o), children: [_jsxs("span", { className: "gehirn-filter-icon", "aria-hidden": "true", children: [_jsx("i", {}), _jsx("i", {}), _jsx("i", {})] }), _jsx("span", { children: "Filter" }), aktiverFilter && _jsx("span", { className: "gehirn-filter-marke", children: aktiverFilter })] }), _jsxs("div", { className: "gehirn-filter-feld", role: "region", "aria-label": "Filter", hidden: !filterOffen, children: [_jsxs("div", { className: "gehirn-filter-kopf", children: [_jsx("span", { className: "klein gedaempft", children: "Fach" }), hatFilter && (_jsx("button", { type: "button", className: "verweis klein", onClick: () => {
                                            waehleFach(ALLE);
                                            waehleThema(ALLE);
                                        }, children: "Zur\u00FCcksetzen" }))] }), _jsxs("div", { className: "auswahl", role: "group", "aria-label": "Fach", children: [_jsx("button", { "aria-pressed": fach === ALLE, onClick: () => waehleFach(ALLE), children: "Alle" }), faecher.map((f) => (_jsx("button", { "aria-pressed": fach === f.id, onClick: () => waehleFach(f.id), children: f.name }, f.id)))] }), themen.length > 0 && (_jsxs("label", { className: "gehirn-filter-thema", children: [_jsx("span", { className: "klein gedaempft", children: "Thema" }), _jsxs("select", { "aria-label": "Thema", value: themaFilter, onChange: (e) => waehleThema(e.target.value), children: [_jsx("option", { value: ALLE, children: "Alle Themen" }), themen.map((t) => (_jsx("option", { value: t.id, children: t.name }, t.id)))] })] })), daten.zirkel.length > 0 && (_jsxs("p", { className: "klein gehirn-zirkel", title: "Diese Knoten begr\u00FCnden sich gegenseitig; `lern pruefe` nennt sie.", children: [daten.zirkel.length === 1 ? "1 Zirkel" : `${daten.zirkel.length} Zirkel`, " in den Begr\u00FCndungen"] }))] })] })), _jsxs("div", { className: "gehirn-koerper", children: [reiter === "zuletzt" ? (_jsx(Chronik, { onZiel: folge })) : reiter === "liste" ? (_jsx(GehirnGraph, { layout: layout, alle: alle, auswahl: auswahl, umfeld: umfeld, onWaehle: waehle, flaeche: flaeche })) : sterne.length === 0 ? (_jsx("div", { className: "gehirn-flaeche gehirn-leer", "data-testid": "gehirn-keine-aussagen", children: _jsx("p", { className: "gedaempft", children: "In dieser Auswahl gibt es noch keine Aussagen." }) })) : (_jsx("div", { className: "gehirn-himmel", children: _jsx(Sternbild, { daten: daten, knoten: sterne, auswahl: auswahl, onWaehle: waehle, flaeche: flaeche, ohneTafel: alles, mehr: { text: "Alle Details", onKlick: () => setAlles(true) }, onThemaAendern: (plan, t) => void aendereThema(plan, t), themaFehler: themaFehler }) })), ohneThemaOffen && ohneThema.length > 0 && (_jsx(OhneThemaTafel, { eintraege: ohneThema, themenWahlFuer: wahlFuer, onThemaAendern: (plan, t) => void aendereThema(plan, t), fehler: themaFehler, onSchliesse: () => setOhneThemaOffen(false) })), gewaehlt && (reiter !== "wolke" || alles) && (_jsx(GehirnDetails, { knoten: gewaehlt, ort: ortVon(gewaehlt, daten), alle: alle, kanten: verbindungen, themaStand: gewaehltThemaStand, eintraege: gewaehltEintraege, themenWahlFuer: wahlFuer, onThemaAendern: (plan, t) => void aendereThema(plan, t), themaFehler: themaFehler, fehler: sprungFehler, onWaehle: waehle, onSpringe: (v) => void springe(v), onNotiz: oeffneNotiz, onSchliesse: schliesse }))] }), reiter !== "zuletzt" && (_jsxs("div", { className: "gehirn-legende-schwebend", children: [reiter === "wolke" ? (_jsx("ul", { className: "gehirn-legende", "aria-label": "K\u00F6nnen", children: STERN_STUFEN.map((s) => (_jsxs("li", { className: "gehirn-legende-punkt", "data-testid": `stern-${s}`, children: [_jsx("i", { className: `gehirn-dot dot-${s}`, "aria-hidden": "true" }), STERN_FARBE[s].wort, " ", _jsx("b", { children: sternZahlen[s] })] }, s))) })) : (_jsx("ul", { className: "gehirn-legende", "aria-label": "Beherrschung", children: STUFEN.map((s) => (_jsxs("li", { className: `status ${BEHERRSCHUNG[s].status}`, "data-testid": `legende-${s}`, children: [BEHERRSCHUNG[s].wort, " ", _jsx("b", { children: zahlen[s] })] }, s))) })), _jsx(Hilfe, { name: "Bedienung", text: reiter === "wolke" ? (_jsxs(_Fragment, { children: ["Gr\u00F6\u00DFe: Zahl der Verbindungen \u00B7 Hell: neu \u00B7 Blass: lange nicht gesehen \u00B7 Punkte lassen sich ziehen und bleiben dort liegen \u00B7 Rad oder ", _jsx("kbd", { children: "+" }), " ", _jsx("kbd", { children: "\u2212" }), " zoomen \u00B7 ", _jsx("kbd", { children: "0" }), " alles \u00B7 ", _jsx("kbd", { children: "Pfeile" }), " von Punkt zu Punkt"] })) : (_jsxs(_Fragment, { children: ["Ziehen oder ", _jsx("kbd", { children: "Pfeile" }), " verschieben \u00B7 Rad oder ", _jsx("kbd", { children: "+" }), " ", _jsx("kbd", { children: "\u2212" }), " zoomen \u00B7 ", _jsx("kbd", { children: "0" }), " alles \u00B7", " ", _jsx("kbd", { children: "Umschalt" }), "+", _jsx("kbd", { children: "Pfeile" }), " von Knoten zu Knoten"] })), children: _jsx("span", { className: "unsichtbar", children: "Bedienung" }) })] }))] }));
}
