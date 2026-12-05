import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { faecherUebersicht } from "../api";
import { BrettProbe } from "../brett/BrettProbe";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import { AKZENTE, akzentHex, APPLET_BREITE_MAX, APPLET_BREITE_MIN, aufgeloestesThema, GRUND_DUNKEL, GRUND_HELL, LESETEXT_MAX, LESETEXT_MIN, STANDARD, useDarstellung, } from "../einstellungen/darstellung";
import { GespeichertKopf, GespeichertRahmen, useGespeichert } from "../einstellungen/gespeichert";
import { SeiteDaten } from "../einstellungen/SeiteDaten";
import { SeiteDateien } from "../einstellungen/SeiteDateien";
import { GeraetEinstellung } from "../einstellungen/GeraetEinstellung";
import { SeiteMcp } from "../einstellungen/SeiteMcp";
import { SeiteSchreiben } from "../einstellungen/SeiteSchreiben";
import { SeiteSprache } from "../einstellungen/SeiteSprache";
import { Zeile } from "../einstellungen/Zeile";
import { KalenderEinstellung, WetterEinstellung } from "../einstellungen/SeiteHeute";
import { KartenGrenzenEinstellung, PausenEinstellung, Tagesgrenze } from "../einstellungen/SeiteLernen";
import { LernstandZuruecksetzen } from "../einstellungen/Zuruecksetzen";
import { LernzeitJeTag, StufenZahlen } from "../cortex/CortexEinstellungen";
import { NachrichtenEinstellung } from "../nachrichten/NachrichtenEinstellung";
import { gemerkteSeite, merkeSeite, SEITEN, seiteAusHash, seiteFuerTaste, vergissHash } from "../einstellungen/seiten";
import { setzeKontext } from "../feedback/kontext";
import { WasIstNeu } from "../neu/WasIstNeu";
import { ChatGptAnmeldung } from "./ChatGptAnmeldung";
import { BudgetEinstellung } from "../tutor/BudgetEinstellung";
import { TutorStandard } from "../tutor/gefuehrt/TutorStandard";
import { TutorModelle } from "../tutor/TutorModelle";
import { VerbindungenEinstellung } from "../tutor/VerbindungenEinstellung";
import UpdateBereich from "../update/UpdateBereich";
import VersionInfo from "../update/VersionInfo";
import { useVault } from "../vault";
import { datumText } from "./faecher-darstellung";
import "./einstellungen.css";
/** Segmented choice: every option visible, the chosen one filled. */
function Wahl({ name, wert, optionen, onWahl, }) {
    return (_jsx("span", { className: "auswahl", role: "group", "aria-label": name, children: optionen.map((o) => (_jsx("button", { "aria-pressed": o.wert === wert, onClick: () => onWahl(o.wert), children: o.titel }, String(o.wert)))) }));
}
/** Little picture of the lesson player, drawn from the current choices. */
function SpielerSkizze({ d }) {
    const applet = _jsx("div", { className: "skizze-applet", children: "Applet" });
    const text = _jsx("div", { className: "skizze-text", children: "Schritte" });
    const feld = _jsx("div", { className: "skizze-feld", children: "Denkfeld" });
    const breite = `${d.appletBreite}fr`;
    if (d.denkfeld === "unten") {
        const links = d.appletLage === "links";
        return (_jsxs("div", { className: "spieler-skizze unten", style: { gridTemplateColumns: links ? `${breite} 1fr` : `1fr ${breite}` }, "aria-hidden": "true", children: [links ? applet : null, _jsxs("div", { className: "skizze-stapel", children: [text, feld] }), links ? null : applet] }));
    }
    const reihe = d.appletLage === "links" ? [applet, text, feld] : d.appletLage === "rechts" ? [text, feld, applet] : [text, applet, feld];
    const spalten = reihe.map((el) => (el === applet ? breite : el === feld ? "0.8fr" : "1fr")).join(" ");
    return (_jsx("div", { className: "spieler-skizze", style: { gridTemplateColumns: spalten }, "aria-hidden": "true", children: reihe.map((el, i) => (_jsx("div", { className: "skizze-zelle", children: el }, i))) }));
}
function Pruefungstermine() {
    const [faecher, setFaecher] = useState(null);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        faecherUebersicht().then((u) => setFaecher(u.faecher), (e) => setFehler(String(e)));
    }, []);
    if (fehler)
        return _jsxs("p", { className: "fehler klein", children: ["Termine konnten nicht gelesen werden: ", fehler] });
    if (!faecher)
        return _jsx("p", { className: "gedaempft klein", children: "Termine werden gelesen \u2026" });
    if (faecher.length === 0)
        return _jsx("p", { className: "gedaempft klein", children: "Noch keine F\u00E4cher im Vault." });
    return (_jsx("ul", { className: "termine", children: faecher.map((f) => (_jsxs("li", { children: [_jsx("span", { children: f.titel }), _jsx("span", { className: f.datum ? "termin" : "termin gedaempft", children: f.datum ? datumText(f.datum) : "kein Termin" })] }, f.id))) }));
}
function SeiteDarstellung() {
    const [d, setzeDarstellung] = useDarstellung();
    const { melde } = useGespeichert();
    const [bearbeiteModus, setBearbeiteModus] = useState(() => aufgeloestesThema(d.thema));
    const aendere = (teil) => {
        setzeDarstellung(teil);
        melde("darstellung");
    };
    const akzentWert = bearbeiteModus === "dunkel" ? d.akzentDunkel : d.akzentHell;
    const akzentFarbe = akzentHex(akzentWert, bearbeiteModus);
    const istEigenAkzent = !AKZENTE.some((a) => a.id === akzentWert);
    const grundListe = bearbeiteModus === "dunkel" ? GRUND_DUNKEL : GRUND_HELL;
    const grundWert = bearbeiteModus === "dunkel" ? d.grundDunkel : d.grundHell;
    const grundAktiv = grundListe.find((g) => g.id === grundWert) ?? grundListe[0];
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-aussehen", "aria-labelledby": "h-aussehen", children: [_jsx("h2", { id: "h-aussehen", children: "Aussehen" }), _jsx(Zeile, { name: "Farbschema", hilfe: "System folgt hell oder dunkel dem Betriebssystem.", children: _jsx(Wahl, { name: "Farbschema", wert: d.thema, optionen: [
                                { wert: "system", titel: "System" },
                                { wert: "hell", titel: "Hell" },
                                { wert: "dunkel", titel: "Dunkel" },
                            ], onWahl: (thema) => {
                                aendere({ thema });
                                if (thema === "hell" || thema === "dunkel")
                                    setBearbeiteModus(thema);
                            } }) }), _jsx(Zeile, { name: "Farben bearbeiten f\u00FCr", hilfe: "Hell und Dunkel merken sich Hintergrund und Akzentfarbe getrennt.", children: _jsx(Wahl, { name: "Modus f\u00FCr Farben", wert: bearbeiteModus, optionen: [
                                { wert: "hell", titel: "Hell" },
                                { wert: "dunkel", titel: "Dunkel" },
                            ], onWahl: setBearbeiteModus }) }), _jsx(Zeile, { name: `Hintergrund (${bearbeiteModus === "dunkel" ? "Dunkel" : "Hell"})`, children: _jsx("div", { className: "farbwahl-reihe", role: "group", "aria-label": "Hintergrund", children: grundListe.map((g) => (_jsxs("button", { type: "button", className: "grund-knopf", "aria-pressed": grundWert === g.id, onClick: () => aendere(bearbeiteModus === "dunkel" ? { grundDunkel: g.id } : { grundHell: g.id }), children: [_jsx("span", { className: "grund-muster", style: { background: g.farbe }, "aria-hidden": "true", children: _jsx("i", { style: { background: g.flaeche } }) }), g.titel] }, g.id))) }) }), _jsx(Zeile, { name: `Akzentfarbe (${bearbeiteModus === "dunkel" ? "Dunkel" : "Hell"})`, children: _jsxs("div", { className: "farbwahl-reihe", role: "group", "aria-label": "Akzentfarbe", children: [AKZENTE.map((a) => {
                                    const hex = a[bearbeiteModus];
                                    return (_jsx("button", { type: "button", className: "akzent-punkt", "aria-label": a.titel, title: a.titel, "aria-pressed": akzentWert === a.id, style: { background: hex }, onClick: () => aendere(bearbeiteModus === "dunkel" ? { akzentDunkel: a.id } : { akzentHell: a.id }) }, a.id));
                                }), _jsxs("label", { className: `akzent-eigen${istEigenAkzent ? " an" : ""}`, title: "Eigene Akzentfarbe w\u00E4hlen", children: [_jsx("input", { type: "color", "aria-label": "Eigene Akzentfarbe", value: akzentFarbe, onChange: (e) => aendere(bearbeiteModus === "dunkel" ? { akzentDunkel: e.target.value } : { akzentHell: e.target.value }) }), _jsx("span", { className: "akzent-eigen-punkt", style: { background: akzentFarbe }, "aria-hidden": "true" }), "Eigene"] })] }) }), _jsx("div", { className: "farben-vorschau", style: {
                            background: grundAktiv.farbe,
                            color: bearbeiteModus === "dunkel" ? "#e6e8ea" : "#1a1d23",
                            borderColor: bearbeiteModus === "dunkel" ? "#3b4147" : "#cdd1d5",
                        }, children: _jsxs("span", { className: "farben-vorschau-karte", style: {
                                background: grundAktiv.flaeche,
                                borderColor: bearbeiteModus === "dunkel" ? "#2d3238" : "#dce0e3",
                            }, children: [_jsxs("span", { children: ["Vorschau (", bearbeiteModus === "dunkel" ? "Dunkel" : "Hell", ")"] }), _jsx("span", { className: "farben-vorschau-knopf", style: { background: akzentFarbe, color: bearbeiteModus === "dunkel" ? "#16181a" : "#fff" }, children: "Akzent" })] }) }), _jsx(Zeile, { name: "Dichte", hilfe: "Kompakt r\u00FCckt alles enger zusammen, die Schrift bleibt gleich.", children: _jsx(Wahl, { name: "Dichte", wert: d.dichte, optionen: [
                                { wert: "normal", titel: "Normal" },
                                { wert: "kompakt", titel: "Kompakt" },
                            ], onWahl: (dichte) => aendere({ dichte }) }) }), _jsx(Zeile, { name: "Weniger Bewegung", hilfe: "Ohne Start-Animation und ohne Bewegung auf den Seiten. Die App fragt daf\u00FCr nicht das Betriebssystem, nur diesen Schalter.", children: _jsx(Schalter, { an: d.wenigerBewegung, onWechsel: (wenigerBewegung) => aendere({ wenigerBewegung }), children: "Weniger Bewegung" }) })] }), _jsxs("section", { id: "e-schrift", "aria-labelledby": "h-schrift", children: [_jsx("h2", { id: "h-schrift", children: "Schrift" }), _jsx(Zeile, { name: "Textschrift", hilfe: "F\u00FCr Lesetext und Lektionen. Die Bedienung bleibt in Inter.", children: _jsx(Wahl, { name: "Textschrift", wert: d.schrift, optionen: [
                                { wert: "sans", titel: "Inter" },
                                { wert: "atkinson", titel: "Atkinson" },
                                { wert: "serif", titel: "Mit Serifen" },
                            ], onWahl: (schrift) => aendere({ schrift }) }) }), _jsx(Zeile, { name: "Lesemodus", hilfe: "Ohne Serifen und zwei Pixel gr\u00F6\u00DFer, f\u00FCr m\u00FCde Augen.", children: _jsx(Schalter, { an: d.lesemodus, onWechsel: (lesemodus) => aendere({ lesemodus }), children: "Lesemodus" }) }), _jsx(Zeile, { name: "Schriftgr\u00F6\u00DFe", children: _jsxs("label", { className: "regler", children: [_jsx("input", { type: "range", min: LESETEXT_MIN, max: LESETEXT_MAX, step: 1, value: d.lesetext, "aria-label": "Schriftgr\u00F6\u00DFe", onChange: (e) => aendere({ lesetext: Number(e.target.value) }) }), _jsxs("span", { className: "regler-wert", children: [d.lesetext, " px"] })] }) }), _jsx("p", { className: "schrift-probe", children: "Im reziproken Gitter liegt zu jeder Netzebenenschar ein Gittervektor senkrecht auf ihr, seine L\u00E4nge ist 2\u03C0 durch den Ebenenabstand." })] }), _jsxs("section", { id: "e-anordnung", "aria-labelledby": "h-anordnung", children: [_jsx("h2", { id: "h-anordnung", children: "Anordnung" }), _jsx(Zeile, { name: "Breite der Seiten", hilfe: "Wie weit Seiten mit dem Fenster mitwachsen. Flie\u00DFtext beh\u00E4lt immer eine lesbare Breite.", children: _jsx(Wahl, { name: "Breite der Seiten", wert: d.breite, optionen: [
                                { wert: "voll", titel: "Ganzes Fenster" },
                                { wert: "breit", titel: "Breit" },
                                { wert: "mittel", titel: "Mittel" },
                            ], onWahl: (breite) => aendere({ breite }) }) }), _jsxs("details", { className: "einst-alt", children: [_jsx("summary", { className: "klein gedaempft", children: "Alter Lektionsspieler (veraltet \u2013 nur noch f\u00FCr fr\u00FChere Lektionen)" }), _jsx(Zeile, { name: "Applet in der Lektion", hilfe: "Das Applet ist die B\u00FChne; hier steht es.", children: _jsx(Wahl, { name: "Lage des Applets", wert: d.appletLage, optionen: [
                                        { wert: "links", titel: "Links" },
                                        { wert: "mitte", titel: "Mitte" },
                                        { wert: "rechts", titel: "Rechts" },
                                    ], onWahl: (appletLage) => aendere({ appletLage }) }) }), _jsx(Zeile, { name: "Denkfeld", hilfe: "Unten: Schritte und Denkfeld teilen sich eine Spalte, das Applet wird gr\u00F6\u00DFer.", children: _jsx(Wahl, { name: "Lage des Denkfelds", wert: d.denkfeld, optionen: [
                                        { wert: "rechts", titel: "Eigene Spalte" },
                                        { wert: "unten", titel: "Unter den Schritten" },
                                    ], onWahl: (denkfeld) => aendere({ denkfeld }) }) }), _jsx(Zeile, { name: "Breite des Applets", hilfe: "Im Verh\u00E4ltnis zur Spalte mit den Schritten.", children: _jsxs("label", { className: "regler", children: [_jsx("input", { type: "range", min: APPLET_BREITE_MIN, max: APPLET_BREITE_MAX, step: 0.1, value: d.appletBreite, "aria-label": "Breite des Applets", onChange: (e) => aendere({ appletBreite: Number(e.target.value) }) }), _jsxs("span", { className: "regler-wert", children: [d.appletBreite.toFixed(1).replace(".", ","), " : 1"] })] }) }), _jsx(SpielerSkizze, { d: d })] }), _jsx("p", { className: "zuruecksetzen", children: _jsx("button", { onClick: () => aendere({ ...STANDARD }), children: "Darstellung zur\u00FCcksetzen" }) })] })] }));
}
function SeiteLernen() {
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-lernen", "aria-labelledby": "h-lernzeit", children: [_jsx("h2", { id: "h-lernzeit", children: "Lernzeit & Tagesziel" }), _jsx(Tagesgrenze, {}), _jsx(LernzeitJeTag, {})] }), _jsxs("section", { id: "e-pausen", "aria-labelledby": "h-pausen", children: [_jsx("h2", { id: "h-pausen", children: "Timer & Pausen" }), _jsx(PausenEinstellung, {})] }), _jsxs("section", { id: "e-karten", "aria-labelledby": "h-karten", children: [_jsx("h2", { id: "h-karten", children: "Karten (Wiederholen)" }), _jsx(KartenGrenzenEinstellung, {})] }), _jsxs("section", { id: "e-stufen", "aria-labelledby": "h-stufen", children: [_jsx("h2", { id: "h-stufen", children: _jsx(Hilfe, { name: "Stufen", text: "Wie sicher du ein Thema auf dieser Stufe noch wei\u00DFt, wenn es wiederkommt (Ziel-Behaltensrate). H\u00F6her hei\u00DFt \u00F6fter. In den letzten drei Wochen vor der Pr\u00FCfung gilt mindestens 0,92.", children: "Stufen" }) }), _jsx(StufenZahlen, {})] }), _jsxs("section", { id: "e-termine", "aria-labelledby": "h-termine", children: [_jsx("h2", { id: "h-termine", children: _jsx(Hilfe, { name: "Pr\u00FCfungstermine", text: "Kommen aus dem Feld datum im Fach. \u00C4ndern geht im Fach selbst.", children: "Pr\u00FCfungstermine" }) }), _jsx(Pruefungstermine, {})] }), _jsx("section", { id: "e-heute", "aria-labelledby": "h-auf-heute", children: _jsxs("details", { className: "einst-alt", children: [_jsx("summary", { id: "h-auf-heute", className: "klein gedaempft", children: "Wetter, Kalender & Nachrichten (derzeit auf Home ausgeblendet)" }), _jsx(WetterEinstellung, {}), _jsx(KalenderEinstellung, {}), _jsx(NachrichtenEinstellung, {})] }) }), _jsxs("section", { id: "e-zuruecksetzen", "aria-labelledby": "h-zuruecksetzen", children: [_jsx("h2", { id: "h-zuruecksetzen", children: "Lernstand zur\u00FCcksetzen" }), _jsx(LernstandZuruecksetzen, {})] })] }));
}
function SeiteVerbindungen() {
    return (_jsxs(_Fragment, { children: [_jsx(VerbindungenEinstellung, {}), _jsx(ChatGptAnmeldung, {}), _jsxs("section", { id: "e-budget", "aria-labelledby": "h-budget", children: [_jsx("h2", { id: "h-budget", children: _jsx(Hilfe, { name: "Budget", text: "Gesamtgrenze f\u00FCr alle Verbindungen, die je Aufruf kosten. Jede davon kann unter Verbindungen zus\u00E4tzlich eine eigene Obergrenze haben. Verbindungen ohne Kosten je Aufruf z\u00E4hlen hier nicht.", children: "Budget" }) }), _jsx(BudgetEinstellung, {})] })] }));
}
function SeiteTutor({ onSeite }) {
    return (_jsxs(_Fragment, { children: [_jsx(TutorModelle, { onVerbindungen: () => onSeite("verbindungen"), onLiveModus: () => {
                    onSeite("sprache");
                    setTimeout(() => document.getElementById("e-sprache-live")?.scrollIntoView?.(), 0);
                } }), _jsxs("section", { id: "e-tutor", "aria-labelledby": "h-tutor", children: [_jsx("h2", { id: "h-tutor", children: "Sitzungen" }), _jsx(TutorStandard, {}), _jsx(Zeile, { name: "Verbindung", hilfe: "Schl\u00FCssel, Abos und welche Verbindung ein Tutor nutzt.", children: _jsx("button", { type: "button", className: "verweis", onClick: () => onSeite("verbindungen"), children: "Unter Verbindungen" }) })] })] }));
}
function SeiteUeber({ onSeite }) {
    const { vault } = useVault();
    function geheZuDatenUpdate() {
        onSeite("daten");
        setTimeout(() => {
            const ziel = document.getElementById("e-update");
            if (ziel) {
                ziel.scrollIntoView?.();
                ziel.focus?.();
            }
        }, 0);
    }
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-ueber", "aria-labelledby": "h-ueber", children: [_jsx("h2", { id: "h-ueber", children: "\u00DCber die App" }), _jsx(VersionInfo, {}), _jsx(WasIstNeu, { onSeite: onSeite }), _jsx(UpdateBereich, { mitStaenden: false, onSeiteDaten: geheZuDatenUpdate })] }), _jsxs("section", { id: "e-geraet", "aria-labelledby": "h-geraet", children: [_jsx("h2", { id: "h-geraet", children: "Vault und Ger\u00E4t" }), _jsx(Zeile, { name: "Vault-Ordner", hilfe: "Alles, was du lernst, liegt in diesem Ordner.", children: _jsx("button", { type: "button", className: "verweis", onClick: () => onSeite("daten"), children: "Wechseln unter Daten" }) }), _jsx("p", { className: "mono pfad", "data-testid": "vault-pfad", children: vault.root }), _jsx(GeraetEinstellung, {}), _jsx(Zeile, { name: "Format", hilfe: "Version des Datenformats im Vault.", children: _jsxs("span", { className: "gedaempft", children: ["Schema ", vault.schema] }) })] }), vault.test && _jsx(BrettProbe, {})] }));
}
function SeitenInhalt({ seite, onSeite }) {
    switch (seite) {
        case "darstellung":
            return _jsx(SeiteDarstellung, {});
        case "lernen":
            return _jsx(SeiteLernen, {});
        case "verbindungen":
            return _jsx(SeiteVerbindungen, {});
        case "tutor":
            return _jsx(SeiteTutor, { onSeite: onSeite });
        case "sprache":
            return _jsx(SeiteSprache, {});
        case "schreiben":
            return _jsx(SeiteSchreiben, {});
        case "dateien":
            return _jsx(SeiteDateien, {});
        case "daten":
            return _jsx(SeiteDaten, {});
        case "mcp":
            return _jsx(SeiteMcp, {});
        case "ueber":
            return _jsx(SeiteUeber, { onSeite: onSeite });
    }
}
/**
 * The sub-navigation of the settings: a vertical tab list (WAI-ARIA). Only the chosen page is
 * in the tab order; arrows, Home and End move between pages and open them at once.
 */
export function SeitenNavigation({ seite, onSeite, filter = "", onFilter = () => { }, }) {
    const knoepfe = useRef(new Map());
    const treffer = filter.trim()
        ? SEITEN.filter((s) => s.titel.toLowerCase().includes(filter.toLowerCase()) ||
            s.kurz.toLowerCase().includes(filter.toLowerCase()))
        : SEITEN;
    const seiten = SEITEN.filter((s) => s.id === seite || treffer.includes(s));
    function onKey(e) {
        const ziel = seiteFuerTaste(seite, e.key, seiten);
        if (!ziel)
            return;
        e.preventDefault();
        onSeite(ziel);
        knoepfe.current.get(ziel)?.focus();
    }
    return (_jsxs("aside", { className: "einstellungen-index", "aria-label": "Einstellungsgruppen", children: [_jsx("h1", { className: "einstellungen-titel", children: "Einstellungen" }), _jsx("label", { htmlFor: "esuche", className: "visuell-verborgen", children: "Einstellungen durchsuchen" }), _jsxs("div", { className: "einstellungen-suche", children: [_jsx("span", { className: "einstellungen-suche-symbol", "aria-hidden": "true", children: _jsxs("svg", { viewBox: "0 0 24 24", width: "18", height: "18", fill: "none", stroke: "currentColor", strokeWidth: "2", strokeLinecap: "round", children: [_jsx("circle", { cx: "11", cy: "11", r: "7" }), _jsx("path", { d: "M20 20l-4-4" })] }) }), _jsx("input", { id: "esuche", type: "search", placeholder: "Suchen", value: filter, onChange: (e) => onFilter(e.target.value) })] }), _jsx("div", { role: "tablist", "aria-orientation": "vertical", "aria-label": "Einstellungen", onKeyDown: onKey, children: seiten.map((s) => (_jsxs("button", { ref: (el) => {
                        if (el)
                            knoepfe.current.set(s.id, el);
                        else
                            knoepfe.current.delete(s.id);
                    }, type: "button", role: "tab", id: `tab-${s.id}`, "aria-selected": s.id === seite, "aria-controls": "einstellungen-seite", tabIndex: s.id === seite ? 0 : -1, "data-testid": `einstellungen-${s.id}`, onClick: () => onSeite(s.id), children: [_jsx("span", { className: `einstellungen-symbol-huelle symbol-${s.id}`, "aria-hidden": "true", children: _jsx(SymbolBild, { name: s.symbol, groesse: 18 }) }), s.titel] }, s.id))) }), filter.trim() && treffer.length === 0 && (_jsx("p", { className: "klein gedaempft", role: "status", children: "Keine Treffer" }))] }));
}
export function Einstellungen() {
    const [seite, setSeite] = useState(gemerkteSeite);
    const [filter, setFilter] = useState("");
    const aktuell = SEITEN.find((s) => s.id === seite) ?? SEITEN[0];
    useEffect(() => {
        merkeSeite(seite);
        // A feedback written here says which page it was about.
        setzeKontext({ ansicht: `einstellungen/${seite}` });
    }, [seite]);
    useEffect(() => vergissHash, []);
    // A link that sets `#einstellungen/<seite>` while the settings are open switches the page.
    useEffect(() => {
        function onHash() {
            const ziel = seiteAusHash(location.hash);
            if (ziel)
                setSeite(ziel);
        }
        window.addEventListener("hashchange", onHash);
        return () => window.removeEventListener("hashchange", onHash);
    }, []);
    return (_jsx("section", { className: "ansicht einstellungen", children: _jsxs("div", { className: "einstellungen-raster", children: [_jsx(SeitenNavigation, { seite: seite, onSeite: setSeite, filter: filter, onFilter: setFilter }), _jsx("div", { className: "einstellungen-inhalt", role: "tabpanel", id: "einstellungen-seite", "aria-labelledby": `tab-${seite}`, "data-seite": seite, children: _jsxs(GespeichertRahmen, { children: [_jsxs("header", { className: "einstellungen-seite-kopf", children: [_jsxs("div", { className: "einstellungen-seite-titel", children: [_jsx("h2", { children: aktuell.titel }), _jsx(GespeichertKopf, {})] }), _jsx("p", { className: "einstellungen-untertitel", children: aktuell.kurz })] }), _jsx("div", { className: "einstellungen-spalten", children: _jsx(SeitenInhalt, { seite: seite, onSeite: setSeite }) })] }) })] }) }));
}
