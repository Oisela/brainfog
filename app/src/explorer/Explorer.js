import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { PdfFenster } from "../ansichten/PdfFenster";
import { lektionFenster } from "../brett/lektion";
import { SymbolBild } from "../design/SymbolBild";
import { useNavigation } from "../layout/navigation";
import { useZiehBreite } from "../layout/ziehbreite";
import { NameFeld } from "../notizen/NotizBaum";
import { Zeichen } from "../notizen/Zeichen";
import { abgleichen, abgleichStand, abgleichText, ARTEN, beiAbgleich } from "./abgleich";
import { appOrdnerArt, ArtZeichen, artWort } from "./ArtZeichen";
import { DATEIEN_GEAENDERT, explorerApi } from "./api";
import { baueBaum, ordnerVon } from "./baum";
import { LektionDatei } from "./LektionDatei";
import { MdDatei } from "./MdDatei";
import { brettId, WhiteboardDatei } from "./WhiteboardDatei";
import "../notizen/notizen.css";
import "../ansichten/probepruefung.css";
import "./explorer.css";
// Per session: the tree on disk may be different when the app starts again.
const GEMERKT_KEY = "lern.explorer";
function gemerkt() {
    const leer = { auf: [], offen: null, hier: null };
    try {
        return { ...leer, ...JSON.parse(sessionStorage.getItem(GEMERKT_KEY) ?? "{}") };
    }
    catch {
        return leer;
    }
}
const schluessel = (o) => `${o.vault}\0${o.pfad}`;
const verbinde = (ordner, name) => (ordner ? `${ordner}/${name}` : name);
const endung = (pfad) => pfad.slice(pfad.lastIndexOf(".") + 1).toLowerCase();
const mitMd = (name) => (endung(name) === "md" ? name : `${name}.md`);
const nameVon = (pfad) => pfad.slice(pfad.lastIndexOf("/") + 1);
/** The folder a row of the tree stands for, from its `data-ablage-*` (a file: the folder it lies in). */
function ablageVon(el) {
    const z = el?.closest("[data-ablage-pfad]");
    return z ? { vault: z.getAttribute("data-ablage-vault"), pfad: z.getAttribute("data-ablage-pfad") } : null;
}
/**
 * "Dateien" (0.5, D5): every Datei-Vault as a plain tree on the left, the file clicked on the right,
 * a PDF in `PdfFenster`, a Markdown file in the notes' editor. Replaces Ablage and Notizen.
 */
export function Explorer({ api = explorerApi }) {
    const [vaults, setVaults] = useState(null);
    const [baeume, setBaeume] = useState({});
    const [fehler, setFehler] = useState(null);
    const [langsam, setLangsam] = useState(false);
    const [start] = useState(gemerkt);
    const [auf, setAuf] = useState(() => new Set(start.auf));
    const [offen, setOffen] = useState(start.offen);
    const { geheZu } = useNavigation();
    // Where the three symbols at the top create something: the folder clicked last.
    const [hier, setHier] = useState(start.hier);
    const [plus, setPlus] = useState(null);
    const [neu, setNeu] = useState(null);
    const [anzeigeFehler, setAnzeigeFehler] = useState(null);
    const [lektionAlsMd, setLektionAlsMd] = useState(() => new Set());
    const [vorschlaege, setVorschlaege] = useState([]);
    const [zeigeNeu, setZeigeNeu] = useState(false);
    // Filters the tree by file name; while it holds text every folder with a hit stands open.
    const [suche, setSuche] = useState("");
    const [aenderung, setAenderung] = useState(null);
    // The already filed file whose kind is being changed.
    const [artWahl, setArtWahl] = useState(null);
    // The file dragged inside the tree, and the folder it would land in.
    const gezogen = useRef(null);
    const [ueber, setUeber] = useState(null);
    const neuRef = useRef(null);
    const abgleich = useSyncExternalStore(beiAbgleich, abgleichStand);
    // The handle stands on the tree's right edge: -1 turns the hook's direction (made for a left edge) around.
    const { breite, griff } = useZiehBreite({
        key: "lern.explorerBaumBreite",
        standard: 320,
        min: 200,
        max: 640,
        schritt: -20,
        proPx: () => -1,
        grenze: () => window.innerWidth / 2,
    });
    useEffect(() => {
        sessionStorage.setItem(GEMERKT_KEY, JSON.stringify({ auf: [...auf], offen, hier }));
    }, [auf, offen, hier]);
    const laden = useCallback(async () => {
        setFehler(null);
        try {
            // Vaults set up on another device only have no folder here.
            const v = (await api.vaults()).filter((d) => d.pfad);
            const [b, p] = await Promise.all([
                Promise.all(v.map((d) => api.baum(d.id))),
                Promise.all(v.map((d) => api.vorschlaege(d.id))),
            ]);
            const neuBaeume = Object.fromEntries(v.map((d, i) => [d.id, b[i]]));
            setBaeume(neuBaeume);
            setVorschlaege(p.flat());
            setVaults(v);
            // Refresh the open file's metadata (e.g. cortex after accepting "Neu", 0.7, Z4-A).
            setOffen((o) => {
                if (!o)
                    return o;
                const frisch = neuBaeume[o.vault]?.dateien.find((d) => d.kennung === o.datei.kennung);
                return frisch ? { vault: o.vault, datei: frisch } : o;
            });
        }
        catch (e) {
            setFehler(String(e));
        }
    }, [api]);
    useEffect(() => {
        void laden();
        const uhr = setTimeout(() => setLangsam(true), 200);
        window.addEventListener(DATEIEN_GEAENDERT, laden);
        return () => {
            clearTimeout(uhr);
            window.removeEventListener(DATEIEN_GEAENDERT, laden);
        };
    }, [laden]);
    // A file from the system's file manager dropped on a folder of the tree is copied in, the original stays.
    useEffect(() => api.abwurf((pfade, x, y) => {
        const o = ablageVon(document.elementFromPoint(x, y));
        if (!o || !pfade.length)
            return;
        void tue(async () => {
            for (const p of pfade)
                await api.hineinlegen(o.vault, p, o.pfad);
            if (o.pfad)
                setAuf((s) => new Set(s).add(schluessel(o)));
        });
    }), 
    // `tue` only uses setters and `laden`, which changes with `api`.
    [api]);
    // The pop-up of new files closes on a click outside it and its symbol.
    useEffect(() => {
        if (!zeigeNeu)
            return;
        const zu = (e) => neuRef.current?.contains(e.target) || setZeigeNeu(false);
        document.addEventListener("pointerdown", zu);
        return () => document.removeEventListener("pointerdown", zu);
    }, [zeigeNeu]);
    // The folder "+" menu closes on a click outside it.
    useEffect(() => {
        if (!plus)
            return;
        const zu = (e) => {
            const t = e.target;
            if (!t?.closest?.(".explorer-menue, .explorer-plus"))
                setPlus(null);
        };
        document.addEventListener("pointerdown", zu, true);
        return () => document.removeEventListener("pointerdown", zu, true);
    }, [plus]);
    function oeffne(vault, datei) {
        setOffen({ vault, datei });
        setAnzeigeFehler(null);
        setHier({ vault, pfad: ordnerVon(datei.pfad) });
        if (!datei.da)
            return;
        // The log is a record, not a condition for reading: a failed entry must not keep the file shut.
        api.geoeffnet(vault, datei.kennung).catch(() => { });
    }
    /** Double click on a whiteboard (EX2): its board on the page Tutor. */
    async function brettOeffnen(vault, datei) {
        try {
            const id = brettId(await api.textLesen(vault, datei.kennung));
            if (!id)
                throw new Error("Die Datei zeigt auf kein Whiteboard.");
            await api.brettOeffnen(id);
            geheZu("tutor");
        }
        catch (e) {
            setAnzeigeFehler(e instanceof Error ? e.message : String(e));
        }
    }
    /** Opens the file a `[[link]]` in `von` leads to, with its folders; `false` if there is none. */
    async function folge(vault, von, link) {
        const kennung = await api.verweis(vault, von.kennung, link);
        const d = kennung ? baeume[vault]?.dateien.find((x) => x.kennung === kennung) : undefined;
        if (!d)
            return false;
        setAuf((s) => {
            const n = new Set(s);
            for (let o = ordnerVon(d.pfad); o; o = ordnerVon(o))
                n.add(schluessel({ vault, pfad: o }));
            return n;
        });
        oeffne(vault, d);
        return true;
    }
    function klappe(o) {
        setHier(o);
        setAuf((s) => {
            const n = new Set(s);
            if (!n.delete(schluessel(o)))
                n.add(schluessel(o));
            return n;
        });
    }
    function beginne(n) {
        setPlus(null);
        setNeu(n);
        if (n.pfad)
            setAuf((s) => new Set(s).add(schluessel(n)));
    }
    async function lege(n, name) {
        setNeu(null);
        if (!name)
            return;
        setAnzeigeFehler(null);
        try {
            if (n.art === "ordner") {
                const pfad = verbinde(n.pfad, name);
                await api.ordnerAnlegen(n.vault, pfad);
                await laden();
                setAuf((s) => new Set(s).add(schluessel({ vault: n.vault, pfad })));
                setHier({ vault: n.vault, pfad });
            }
            else {
                const pfad = verbinde(n.pfad, mitMd(name));
                const kennung = await api.notizAnlegen(n.vault, pfad);
                await laden();
                oeffne(n.vault, { kennung, pfad, art: null, cortex: null, herkunft: null, da: true });
            }
        }
        catch (e) {
            setAnzeigeFehler(String(e));
        }
    }
    /** Runs `schritt`, shows its error on the right, and reads the tree again. */
    async function tue(schritt) {
        setAnzeigeFehler(null);
        try {
            await schritt();
        }
        catch (e) {
            setAnzeigeFehler(String(e));
        }
        await laden();
    }
    async function abgleichKlick() {
        await abgleichen(api, false);
        setZeigeNeu(true);
    }
    function uebernimm(p, art, cortex) {
        setAenderung(null);
        void tue(() => api.uebernehmen(p.vault, p.kennung, art, cortex));
    }
    /** `ordner` `null`: every proposal of every vault. */
    function alleZustimmen(vault, ordner) {
        const welche = vault ? [vault] : [...new Set(vorschlaege.map((p) => p.vault))];
        void tue(async () => {
            for (const v of welche)
                await api.alleZustimmen(v, ordner);
        });
    }
    /** Moves or renames `d`; the open file stays open under its new path. */
    function verschiebe(vault, d, nach) {
        if (!nach || nach === d.pfad)
            return;
        void tue(async () => {
            await api.verschieben(vault, d.kennung, nach);
            setOffen((o) => (o?.vault === vault && o.datei.kennung === d.kennung ? { vault, datei: { ...o.datei, pfad: nach } } : o));
        });
    }
    /** Updates the kind of an already filed file, keeping its Cortex if still valid. */
    function ordneEin(vault, d, art, cortex) {
        setArtWahl(null);
        if (art === d.art)
            return;
        void tue(async () => {
            await api.einordnen(vault, d.kennung, art, cortex);
            setOffen((o) => (o?.vault === vault && o.datei.kennung === d.kennung ? { vault, datei: { ...o.datei, art, cortex } } : o));
        });
    }
    /** Where a dragged file would land: a folder of its own vault. */
    function ablageFuerZug(e) {
        const o = ablageVon(e.target);
        return o && gezogen.current?.vault === o.vault ? o : null;
    }
    function zugUeber(e) {
        const o = ablageFuerZug(e);
        if (!o)
            return;
        e.preventDefault();
        if (e.dataTransfer)
            e.dataTransfer.dropEffect = "move";
        setUeber(schluessel(o));
    }
    function zugAb(e) {
        const o = ablageFuerZug(e);
        const g = gezogen.current;
        zugEnde();
        if (!o || !g)
            return;
        e.preventDefault();
        verschiebe(o.vault, g.datei, verbinde(o.pfad, nameVon(g.datei.pfad)));
    }
    function zugEnde() {
        gezogen.current = null;
        setUeber(null);
    }
    function oben(art) {
        const ziel = hier ?? (vaults?.[0] ? { vault: vaults[0].id, pfad: "" } : null);
        if (ziel)
            beginne({ ...ziel, art });
    }
    function nameFeld(n) {
        return (_jsx("li", { children: _jsx(NameFeld, { bezeichnung: n.art === "notiz" ? "Name der Notiz" : "Name des Ordners", onAbbruch: () => setNeu(null), onFertig: (name) => void lege(n, name) }) }));
    }
    function zeilen(vault, knoten, ordner, cortex) {
        const hierNeu = neu && neu.vault === vault && neu.pfad === ordner ? neu : null;
        return (_jsxs("ul", { className: "baum-liste", children: [hierNeu && nameFeld(hierNeu), knoten.map((k) => (k.kinder ? ordnerZeile(vault, k, cortex) : dateiZeile(vault, k.datei)))] }));
    }
    function ordnerZeile(vault, k, cortex) {
        const o = { vault, pfad: k.pfad };
        const id = schluessel(o);
        const istAuf = auf.has(id) || suche.trim() !== "";
        // The folders the app made and fills in a Cortex are no ordinary folders: they show their kind.
        const appArt = cortex.includes(ordnerVon(k.pfad)) ? appOrdnerArt(k.name) : undefined;
        const menueZu = (e) => {
            if (e.key !== "Escape")
                return;
            e.preventDefault();
            e.stopPropagation();
            setPlus(null);
        };
        return (_jsxs("li", { children: [_jsxs("div", { className: "baum-zeile explorer-ordner", "data-app-ordner": appArt, "data-ablage-vault": vault, "data-ablage-pfad": k.pfad, "data-ablage-ziel": ueber === id ? "" : undefined, children: [_jsxs("button", { className: "baum-ordner", "aria-expanded": istAuf, title: cortex.includes(k.pfad) ? `${k.name} · Cortex` : appArt ? `${k.name} · von der App verwaltet` : k.name, onClick: () => klappe(o), children: [_jsx("span", { className: "baum-pfeil", "aria-hidden": "true", children: _jsx(Zeichen, { name: "pfeil" }) }), appArt && (_jsx("span", { className: "explorer-app-zeichen", "aria-hidden": "true", children: _jsx(ArtZeichen, { art: appArt }) })), _jsx("span", { className: "baum-titel", children: k.name }), cortex.includes(k.pfad) && _jsx("span", { className: "gedaempft", children: "Cortex" }), appArt && _jsx("span", { className: "gedaempft", children: "App" })] }), _jsx("button", { className: "baum-knopf explorer-plus", "aria-label": `Neu in ${k.name}`, title: `Neu in ${k.name}`, "aria-haspopup": "menu", "aria-expanded": plus === id, onClick: () => setPlus(plus === id ? null : id), children: _jsx(Zeichen, { name: "plus", groesse: 14 }) }), plus === id && (_jsxs("div", { className: "explorer-menue", role: "menu", "aria-label": `Neu in ${k.name}`, onKeyDown: menueZu, children: [_jsxs("button", { role: "menuitem", autoFocus: true, onClick: () => beginne({ ...o, art: "notiz" }), children: [_jsx(Zeichen, { name: "notiz", groesse: 14 }), "Notiz"] }), _jsxs("button", { role: "menuitem", onClick: () => beginne({ ...o, art: "ordner" }), children: [_jsx(Zeichen, { name: "ordner", groesse: 14 }), "Ordner"] })] }))] }), istAuf && zeilen(vault, k.kinder, k.pfad, cortex)] }, k.pfad));
    }
    function artAuswahl(name, value, onChange) {
        return (_jsx("select", { "aria-label": `Art von ${name}`, value: value, onChange: (e) => onChange(e.target.value), children: Object.entries(ARTEN).map(([k, t]) => (_jsx("option", { value: k, children: t }, k))) }));
    }
    function dateiZeile(vault, d) {
        const name = nameVon(d.pfad);
        const gewaehlt = offen?.vault === vault && offen.datei.kennung === d.kennung;
        if (artWahl?.kennung === d.kennung) {
            const cortex = d.cortex && baeume[vault]?.cortex.includes(d.cortex) ? d.cortex : null;
            return (_jsxs("li", { className: "explorer-vorschlag", onKeyDown: (e) => {
                    if (e.key !== "Escape")
                        return;
                    e.stopPropagation();
                    setArtWahl(null);
                }, children: [_jsx("span", { className: "explorer-vorschlag-name", children: name }), _jsxs("span", { className: "explorer-vorschlag-knoepfe", children: [artAuswahl(name, artWahl.art, (art) => setArtWahl({ ...artWahl, art })), _jsx("button", { type: "button", onClick: () => ordneEin(vault, d, artWahl.art, cortex), children: "Speichern" }), _jsx("button", { type: "button", onClick: () => setArtWahl(null), children: "Abbrechen" })] })] }, d.kennung));
        }
        return (_jsx("li", { children: _jsxs("div", { className: "baum-zeile explorer-datei", "data-gewaehlt": gewaehlt ? "" : undefined, "data-ablage-vault": vault, "data-ablage-pfad": ordnerVon(d.pfad), children: [_jsxs("button", { className: "baum-notiz", title: [name, d.da ? d.art && artWort(d.art) : "kommt noch", d.da && d.herkunft].filter(Boolean).join(" · "), "aria-current": gewaehlt ? "page" : undefined, "data-kommt-noch": d.da ? undefined : "", draggable: !!d.da, onDragStart: (e) => {
                            gezogen.current = { vault, datei: d };
                            // WebKit starts no drag without data.
                            e.dataTransfer?.setData("text/plain", name);
                            if (e.dataTransfer)
                                e.dataTransfer.effectAllowed = "move";
                        }, onDragEnd: zugEnde, onClick: () => oeffne(vault, d), onDoubleClick: () => d.da && d.art === "whiteboard" && void brettOeffnen(vault, d), children: [_jsx("span", { className: "explorer-art", children: d.da && d.art && _jsx(ArtZeichen, { art: d.art }) }), name, !d.da && _jsx("span", { className: "gedaempft", children: " kommt noch" }), d.da && d.herkunft && _jsxs("span", { className: "gedaempft", children: [" ", d.herkunft] })] }), d.da && d.art && d.art in ARTEN && (_jsx("button", { type: "button", className: "baum-knopf explorer-plus", "aria-label": `Art von ${name} ändern`, title: `Art ändern (${artWort(d.art)})`, onClick: () => setArtWahl({ kennung: d.kennung, art: d.art }), children: _jsx(Zeichen, { name: "mehr" }) }))] }) }, d.kennung));
    }
    const woVon = (p) => ordnerVon(p.pfad) || (vaults?.find((v) => v.id === p.vault)?.name ?? "");
    /** Proposals by vault and folder, in the order they come (sorted by path). */
    function gruppen() {
        const out = new Map();
        for (const p of vorschlaege) {
            const k = schluessel({ vault: p.vault, pfad: ordnerVon(p.pfad) });
            out.set(k, [...(out.get(k) ?? []), p]);
        }
        return [...out.entries()];
    }
    function vorschlagZeile(p) {
        const name = nameVon(p.pfad);
        const wo = woVon(p);
        const a = aenderung?.kennung === p.kennung ? aenderung : null;
        const cortexe = [...new Set([...(baeume[p.vault]?.cortex ?? []), ...(p.cortex ? [p.cortex] : [])])];
        return (_jsxs("li", { className: "explorer-vorschlag", children: [_jsx("span", { className: "explorer-vorschlag-name", children: name }), _jsxs("span", { className: "gedaempft explorer-vorschlag-wo", children: ["in ", wo, " \u2192 ", p.cortex ?? "kein Cortex", ", ", ARTEN[p.art] ?? p.art] }), a ? (_jsxs("span", { className: "explorer-vorschlag-knoepfe", children: [artAuswahl(name, a.art, (art) => setAenderung({ ...a, art })), _jsxs("select", { "aria-label": `Cortex von ${name}`, value: a.cortex ?? "", onChange: (e) => setAenderung({ ...a, cortex: e.target.value || null }), children: [_jsx("option", { value: "", children: "kein Cortex" }), cortexe.map((c) => (_jsx("option", { value: c, children: c }, c)))] }), _jsx("button", { onClick: () => uebernimm(p, a.art, a.cortex), children: "Speichern" }), _jsx("button", { onClick: () => setAenderung(null), children: "Abbrechen" })] })) : (_jsxs("span", { className: "explorer-vorschlag-knoepfe", children: [_jsx("button", { onClick: () => uebernimm(p, p.art, p.cortex), children: "Zustimmen" }), _jsx("button", { onClick: () => setAenderung({ kennung: p.kennung, art: p.art, cortex: p.cortex }), children: "\u00C4ndern" })] }))] }, p.kennung));
    }
    function rechts() {
        if (anzeigeFehler)
            return _jsx("p", { className: "fehler", role: "alert", children: anzeigeFehler });
        if (!offen) {
            return (_jsx("p", { className: "gedaempft explorer-leer", children: vorschlaege.length > 0
                    ? `Wähle links eine Datei. Für „Lektion daraus“ zuerst oben links unter „Neu (${vorschlaege.length})“ zustimmen.`
                    : "Wähle links eine Datei." }));
        }
        const { vault, datei } = offen;
        if (!datei.da) {
            return _jsx("p", { className: "gedaempft explorer-leer", children: "Diese Datei kommt noch: Google Drive hat sie auf dieses Ger\u00E4t noch nicht gebracht." });
        }
        const art = endung(datei.pfad);
        // In the PDF's bar only symbols, so it stays one slim row as in the tutor's sidebar (4. 12.).
        const kurz = art === "pdf";
        // At the open file of a Cortex (0.7, A5): the window of the lesson on the tutor page, this file ticked.
        const lektion = datei.cortex && (_jsxs("button", { type: "button", className: "mit-symbol", "aria-label": "Lektion daraus", title: "Lektion daraus", onClick: () => {
                lektionFenster.oeffne({ datei: datei.kennung });
                geheZu("tutor");
            }, children: [_jsx(SymbolBild, { name: "buch" }), !kurz && "Lektion"] }));
        // Beside it the exercise (0.7, A7): the window of the exercise, this file the sheet.
        const uebung = datei.cortex && (_jsxs("button", { type: "button", className: "mit-symbol", "aria-label": "\u00DCbung daraus", title: "\u00DCbung daraus", onClick: () => {
                lektionFenster.oeffne({ datei: datei.kennung, uebung: true });
                geheZu("tutor");
            }, children: [_jsx(SymbolBild, { name: kurz ? "aufgaben" : "stift" }), !kurz && "Übung"] }));
        // Without a Cortex, explain why "Lektion daraus" / "Übung daraus" are missing (0.7, Z3-A, point 1).
        const neuOffen = !datei.cortex && vorschlaege.some((p) => p.vault === vault && p.kennung === datei.kennung);
        const warum = neuOffen ? `erst unter „Neu (${vorschlaege.length})“ zustimmen` : "erst in einen Cortex legen";
        const kopf = datei.cortex ? (_jsxs(_Fragment, { children: [lektion, uebung] })) : kurz ? (
        // Greyed out, the reason is the name the bar shows under the pointer.
        _jsxs(_Fragment, { children: [_jsx("button", { type: "button", disabled: true, "aria-label": `Lektion daraus: ${warum}`, title: `Lektion daraus: ${warum}`, children: _jsx(SymbolBild, { name: "buch" }) }), _jsx("button", { type: "button", disabled: true, "aria-label": `Übung daraus: ${warum}`, title: `Übung daraus: ${warum}`, children: _jsx(SymbolBild, { name: "aufgaben" }) })] })) : (_jsxs("span", { className: "gedaempft klein", children: ["F\u00FCr Lektion oder \u00DCbung ", warum, "."] }));
        if (art === "pdf") {
            return (_jsx(PdfFenster, { datei: datei.pfad, seite: 1, lesen: () => api.lesen(vault, datei.kennung), schreiben: (_d, daten, stand) => api.pdfSchreiben(vault, datei.kennung, daten, stand), notizenLesen: () => api.pdfNotizen(vault, datei.kennung), notizSetzen: (_d, s, x, y, t) => api.pdfNotizSetzen(vault, datei.kennung, s, x, y, t), kennung: datei.kennung, cortex: datei.cortex ?? undefined, onFehler: setAnzeigeFehler, kopf: kopf }, datei.kennung));
        }
        if (art === "whiteboard") {
            return (_jsx(WhiteboardDatei, { api: api, vault: vault, kennung: datei.kennung, onOeffne: (id) => {
                    void api.brettOeffnen(id).then(() => geheZu("tutor"), (e) => setAnzeigeFehler(String(e)));
                } }, datei.kennung));
        }
        if (art === "md") {
            const schluessel = `${vault}:${datei.kennung}`;
            if (datei.art === "lektion" && !lektionAlsMd.has(schluessel)) {
                return (_jsx(LektionDatei, { api: api, vault: vault, datei: datei, dateien: baeume[vault]?.dateien ?? [], onFehltKopf: () => setLektionAlsMd((s) => new Set(s).add(schluessel)) }, datei.kennung));
            }
            return (_jsx(MdDatei, { api: api, vault: vault, datei: datei, dateien: baeume[vault]?.dateien ?? [], onLink: (link) => folge(vault, datei, link), onOeffne: (d) => oeffne(vault, d), onUmbenennen: (name) => verschiebe(vault, datei, verbinde(ordnerVon(datei.pfad), mitMd(name))), kopf: kopf }, datei.kennung));
        }
        return _jsx("p", { className: "gedaempft explorer-leer", children: "Diese Art Datei kann die App noch nicht zeigen." });
    }
    let baum;
    if (fehler) {
        baum = (_jsxs("div", { role: "alert", children: [_jsxs("p", { className: "fehler", children: ["Die Dateien lassen sich nicht lesen: ", fehler] }), _jsx("button", { onClick: () => void laden(), children: "Erneut versuchen" })] }));
    }
    else if (!vaults) {
        baum = langsam ? _jsx("p", { className: "gedaempft", children: "Die Dateien werden gelesen \u2026" }) : null;
    }
    else if (vaults.length === 0) {
        baum = _jsx("p", { className: "gedaempft", children: "Hier ist noch kein Ordner eingerichtet. Beim ersten Start w\u00E4hlst du deine Vaults." });
    }
    else {
        baum = vaults.map((v) => {
            const b = baeume[v.id];
            return (_jsxs("section", { className: "explorer-vault", "aria-label": v.name, "data-ablage-vault": v.id, "data-ablage-pfad": "", "data-ablage-ziel": ueber === schluessel({ vault: v.id, pfad: "" }) ? "" : undefined, children: [_jsx("h2", { className: "explorer-vault-name", children: v.name }), suche.trim()
                        ? zeilen(v.id, baueBaum(b.dateien.filter((d) => d.pfad.slice(d.pfad.lastIndexOf("/") + 1).toLowerCase().includes(suche.trim().toLowerCase())), []), "", b.cortex)
                        : zeilen(v.id, baueBaum(b.dateien, b.ordner, b.cortex), "", b.cortex)] }, v.id));
        });
    }
    const zeile = abgleichText(abgleich, new Date());
    return (_jsxs("div", { className: "explorer", style: { "--baum-breite": `${breite}px` }, children: [_jsxs("nav", { className: "explorer-baum", "aria-label": "Dateien", "data-testid": "explorer-baum", onDragOver: zugUeber, onDrop: zugAb, children: [_jsxs("div", { className: "baum-kopf-aktionen explorer-symbole", ref: neuRef, children: [_jsx("input", { type: "search", className: "explorer-suche", placeholder: "Suchen", "aria-label": "Dateien suchen", value: suche, onChange: (e) => setSuche(e.target.value), onKeyDown: (e) => e.key === "Escape" && setSuche("") }), vorschlaege.length > 0 && (_jsxs("button", { className: "baum-knopf explorer-neu-knopf", "aria-label": `Neu (${vorschlaege.length})`, title: "Neue Dateien", "aria-haspopup": "dialog", "aria-expanded": zeigeNeu, onClick: () => setZeigeNeu(!zeigeNeu), children: [_jsx(ArtZeichen, { art: "neu" }), _jsx("span", { className: "explorer-zahl", children: vorschlaege.length })] })), _jsx("button", { className: "baum-knopf", "aria-label": "Neue Notiz", title: "Neue Notiz", disabled: !vaults?.length, onClick: () => oben("notiz"), children: _jsx(Zeichen, { name: "notiz-neu", groesse: 15 }) }), _jsx("button", { className: "baum-knopf", "aria-label": "Neuer Ordner", title: "Neuer Ordner", disabled: !vaults?.length, onClick: () => oben("ordner"), children: _jsx(Zeichen, { name: "ordner-neu", groesse: 15 }) }), _jsxs("button", { className: "baum-knopf explorer-abgleich", "aria-label": vorschlaege.length ? `Abgleich, ${vorschlaege.length} neu` : "Abgleich", title: zeile ? `Abgleich (${zeile.text})` : "Abgleich", disabled: abgleich.laeuft, onClick: () => void abgleichKlick(), children: [_jsx(Zeichen, { name: "abgleich", groesse: 15 }), vorschlaege.length > 0 && _jsx("span", { className: "explorer-punkt", "data-testid": "abgleich-punkt", "aria-hidden": "true" })] }), zeigeNeu && vorschlaege.length > 0 && (_jsxs("section", { className: "explorer-neu", role: "dialog", "aria-label": "Neue Dateien", onKeyDown: (e) => {
                                    if (e.key !== "Escape")
                                        return;
                                    e.stopPropagation();
                                    setZeigeNeu(false);
                                }, children: [_jsxs("div", { className: "explorer-neu-kopf", children: [_jsxs("span", { children: ["Neue Dateien (", vorschlaege.length, ")"] }), _jsx("button", { className: "explorer-alle", "aria-label": "Allen neuen Dateien zustimmen", onClick: () => alleZustimmen(null, null), children: "Alle zustimmen" }), _jsx("button", { className: "explorer-neu-zu", "aria-label": "Schlie\u00DFen", title: "Schlie\u00DFen", onClick: () => setZeigeNeu(false), children: "\u00D7" })] }), _jsx("ul", { className: "explorer-neu-liste", children: gruppen().map(([k, ps]) => (_jsxs(Fragment, { children: [_jsxs("li", { className: "explorer-neu-ordner", children: [_jsxs("span", { className: "gedaempft", children: [woVon(ps[0]), " (", ps.length, ")"] }), _jsx("button", { className: "explorer-alle", "aria-label": `Alle in ${woVon(ps[0])} zustimmen`, onClick: () => alleZustimmen(ps[0].vault, ordnerVon(ps[0].pfad)), children: "Alle zustimmen" })] }), ps.map(vorschlagZeile)] }, k))) })] }))] }), zeile?.fehler && (_jsx("p", { className: "explorer-abgleich-zeile fehler", role: "status", title: zeile.titel, "data-testid": "abgleich-zeile", children: zeile.text })), baum] }), _jsx("div", { className: "explorer-ziehgriff", "aria-label": "Breite des Baums anpassen", title: "Ziehen, Doppelklick: Standardbreite", ...griff }), _jsx("div", { className: "explorer-inhalt", children: rechts() })] }));
}
