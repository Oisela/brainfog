import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useContext, useMemo, useState } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { lies, schreib } from "../einstellungen/speicher";
import { VaultContext } from "../vault";
import { ebene, MAX_EBENEN, notizenIm, ordnerVon, ziele } from "./baum";
import { uniZuerst } from "./liste";
import { Zeichen } from "./Zeichen";
import { useNotizZiehen } from "./ziehen";
import "./notizen.css";
const ZU_KEY = "lern.notizen.zu";
const ZIEL = "ziel:";
/** The key of the thoughts in the set of closed folders; no path can contain `\0`. */
export const GEDANKEN_ZU = "\0gedanken";
/** The folders closed last time; anything unreadable leaves all of them open. */
export function gemerktZu() {
    try {
        const l = JSON.parse(lies(ZU_KEY) ?? "[]");
        return new Set(Array.isArray(l) ? l.filter((x) => typeof x === "string") : []);
    }
    catch {
        return new Set();
    }
}
/** Opens a closed folder and closes an open one, and remembers it. */
export function umgeschaltet(zu, pfad) {
    const neu = new Set(zu);
    if (!neu.delete(pfad))
        neu.add(pfad);
    schreib(ZU_KEY, JSON.stringify([...neu]));
    return neu;
}
/** The one small form of the tree: a name for a note or a folder. */
export function NameFeld(props) {
    const { bezeichnung, anfang = "", onFertig, onAbbruch } = props;
    const [name, setName] = useState(anfang);
    function absenden(e) {
        e.preventDefault();
        onFertig(name.trim());
    }
    function onTaste(e) {
        if (e.key !== "Escape")
            return;
        e.preventDefault();
        e.stopPropagation();
        onAbbruch();
    }
    return (_jsx("form", { className: "baum-feld", onSubmit: absenden, onKeyDown: onTaste, children: _jsx("input", { autoFocus: true, "aria-label": bezeichnung, "data-testid": "baum-name", placeholder: bezeichnung, value: name, onChange: (e) => setName(e.target.value) }) }));
}
/** Middle click and Ctrl+click open a tab of their own, as in Obsidian and every browser. */
function neuerTab(e) {
    return e.button === 1 || e.ctrlKey || e.metaKey;
}
/**
 * The folders below `notizen/` with their notes, as in Obsidian, and among them the folders of
 * the subjects and fields: one tree. Matches docs/design/lichtbank/A-Notizen.dc.html.
 */
export function NotizBaum(props) {
    const { wurzel, gedanken, faecher, offen, onOeffne, onVerschieben, onNeueNotiz, onNeuerOrdner, onUmbenennen } = props;
    const { onOrdnerFach, onAlsBereich, onFachSeite, onSuche, children } = props;
    const [zu, setZu] = useState(gemerktZu);
    const [auf, setAuf] = useState(null);
    const [suche, setSuche] = useState("");
    const vaultCtx = useContext(VaultContext);
    const root = vaultCtx?.vault.root;
    const vaultName = root ? (root.split(/[/\\]+/).filter(Boolean).pop() ?? "Vault") : "Vault";
    const moegliche = useMemo(() => ziele(wurzel), [wurzel]);
    const geordnet = useMemo(() => uniZuerst(faecher), [faecher]);
    const notizVon = useMemo(() => {
        const m = notizenIm(wurzel);
        for (const n of gedanken)
            m.set(n.id, n);
        return m;
    }, [wurzel, gedanken]);
    const ziehen = useNotizZiehen((id, ablage) => {
        const n = notizVon.get(id);
        if (n)
            onVerschieben(n, ablage);
    });
    function umschalten(pfad) {
        setZu((alt) => umgeschaltet(alt, pfad));
    }
    function menue(pfad) {
        setAuf((a) => (a?.art === "menue" && a.pfad === pfad ? null : { art: "menue", pfad }));
    }
    /** The right mouse button opens the same menu as `…`. */
    function kontext(pfad) {
        return (e) => {
            e.preventDefault();
            setAuf({ art: "menue", pfad });
        };
    }
    function passtSuche(titel) {
        if (!suche.trim())
            return true;
        return titel.toLowerCase().includes(suche.trim().toLowerCase());
    }
    function ordnerHatTreffer(o) {
        if (!suche.trim())
            return true;
        if (passtSuche(o.titel))
            return true;
        if (o.notizen.some((n) => passtSuche(n.titel || "Ohne Titel")))
            return true;
        return o.unter.some(ordnerHatTreffer);
    }
    // Plain functions, no components: a component made here would be a new type on every render,
    // and React would rebuild the rows under the pointer while a note is being dragged.
    function notizReihe(n, gruppe) {
        const titel = n.titel || "Ohne Titel";
        if (suche.trim() && !passtSuche(titel))
            return null;
        const schluessel = `${gruppe}:${n.id}:${n.pfad}`;
        const menueAuf = auf?.art === "menue" && auf.pfad === schluessel;
        return (_jsxs("li", { children: [_jsxs("div", { className: `baum-zeile${ziehen.zieht === n.id ? " zieht" : ""}`, onContextMenu: kontext(schluessel), children: [_jsx("button", { className: "baum-notiz", "data-testid": "baum-notiz", "aria-current": n.id === offen ? "page" : undefined, title: titel, onClick: (e) => onOeffne(n.id, neuerTab(e)), 
                            // The middle button would start scrolling instead.
                            onMouseDown: (e) => {
                                if (e.button === 1)
                                    e.preventDefault();
                            }, onAuxClick: (e) => {
                                if (e.button === 1)
                                    onOeffne(n.id, true);
                            }, children: titel }), _jsx("button", { className: "baum-griff", "aria-label": `${titel} verschieben`, title: "In einen Ordner ziehen", "data-testid": "baum-griff", ...ziehen.griff(n.id), children: _jsx(SymbolBild, { name: "griff", groesse: 14 }) }), _jsx("button", { className: "baum-mehr", "aria-label": `Mehr zu ${titel}`, "aria-expanded": menueAuf, "data-testid": "baum-mehr", onClick: () => menue(schluessel), children: "\u2026" })] }), menueAuf && (_jsxs("div", { className: "baum-menue klein", children: [_jsx("button", { className: "verweis", onClick: () => {
                                setAuf(null);
                                onOeffne(n.id, true);
                            }, children: "In neuem Tab \u00F6ffnen" }), _jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Verschieben nach" }), _jsxs("select", { "aria-label": "Verschieben nach", "data-testid": "baum-verschieben", value: "", onChange: (e) => {
                                        // `notizen/` itself is the empty path, the value of the empty choice.
                                        if (!e.target.value)
                                            return;
                                        setAuf(null);
                                        onVerschieben(n, e.target.value.slice(ZIEL.length));
                                    }, children: [_jsx("option", { value: "", children: "Ordner w\u00E4hlen" }), moegliche.map((o) => (_jsx("option", { value: ZIEL + o.pfad, children: o.titel }, o.pfad)))] })] })] }))] }, schluessel));
    }
    function ordnerReihe(o) {
        if (suche.trim() && !ordnerHatTreffer(o))
            return null;
        const geschlossen = zu.has(o.pfad) && !suche.trim();
        const fachIndex = o.fach ? faecher.findIndex((f) => f.id === o.fach) : -1;
        const fach = faecher.find((f) => f.id === o.fach);
        const fachName = fach ? (fach.kurz ?? fach.titel) : null;
        const reihe = auf?.pfad === o.pfad ? auf.art : null;
        const name = o.pfad.slice(o.pfad.lastIndexOf("/") + 1);
        const echt = !o.virtuell;
        return (_jsxs("li", { "data-ablage": o.pfad, "data-testid": "baum-ordner", "data-fach": o.fach ?? undefined, children: [_jsxs("div", { className: `baum-zeile${ziehen.zieht && ziehen.abwurf === o.pfad ? " abwurf" : ""}`, onContextMenu: kontext(o.pfad), children: [_jsxs("button", { className: "baum-ordner", "aria-expanded": !geschlossen, "data-leer": o.unter.length === 0 && o.notizen.length === 0 ? "" : undefined, title: o.virtuell ? `${o.titel}: Der Ordner entsteht, sobald etwas hineinkommt.` : undefined, onClick: () => umschalten(o.pfad), children: [_jsx("span", { className: "baum-pfeil", "aria-hidden": "true", children: _jsx(Zeichen, { name: "pfeil" }) }), _jsx("span", { className: "baum-ordner-symbol", "aria-hidden": "true", "data-farbe": fachIndex >= 0 ? `x${(fachIndex % 5) + 1}` : undefined, children: _jsx(Zeichen, { name: "ordner" }) }), _jsx("span", { className: "baum-titel", children: o.titel }), _jsx("span", { className: "anzahl", children: o.notizen.length }), fachName && fachName !== o.titel && _jsx("span", { className: "klein gedaempft", children: fachName })] }), fach && (_jsx("button", { className: "baum-fach", "aria-label": `Fachseite von ${fachName}`, title: `Fachseite von ${fachName}`, "data-testid": "baum-fachseite", onClick: () => onFachSeite(fach.id), children: _jsx(SymbolBild, { name: "faecher", groesse: 14 }) })), _jsx("button", { className: "baum-mehr", "aria-label": `Mehr zu ${o.titel}`, "aria-expanded": reihe === "menue", "data-testid": "baum-mehr", onClick: () => menue(o.pfad), children: "\u2026" })] }), reihe === "menue" && (_jsxs("div", { className: "baum-menue klein", children: [_jsx("button", { className: "verweis", onClick: () => {
                                setAuf(null);
                                // The new note has to show where it was made.
                                if (geschlossen)
                                    umschalten(o.pfad);
                                onNeueNotiz(o.pfad);
                            }, children: "Neue Notiz hier" }), echt && ebene(o.pfad) < MAX_EBENEN && (_jsx("button", { className: "verweis", onClick: () => setAuf({ art: "ordner", pfad: o.pfad }), children: "Neuer Ordner hier" })), echt && (_jsx("button", { className: "verweis", onClick: () => setAuf({ art: "name", pfad: o.pfad }), children: "Umbenennen" })), echt && !o.fach && (_jsx("button", { className: "verweis", "data-testid": "als-bereich", onClick: () => {
                                setAuf(null);
                                onAlsBereich(o.pfad, o.titel);
                            }, children: "Als Bereich f\u00FChren" })), echt && (_jsxs("label", { children: [_jsx("span", { className: "etikett", children: "Fach oder Bereich" }), _jsxs("select", { "aria-label": `Fach oder Bereich von ${o.titel}`, value: o.fach ?? "", onChange: (e) => {
                                        setAuf(null);
                                        onOrdnerFach(o.pfad, e.target.value || null);
                                    }, children: [_jsx("option", { value: "", children: "Keins" }), geordnet.map((f) => (_jsx("option", { value: f.id, children: f.kurz ?? f.titel }, f.id)))] })] }))] })), reihe === "ordner" && (_jsx(NameFeld, { bezeichnung: "Name des Ordners", onAbbruch: () => setAuf(null), onFertig: (t) => {
                        setAuf(null);
                        if (t)
                            onNeuerOrdner(`${o.pfad}/${t}`);
                    } })), reihe === "name" && (_jsx(NameFeld, { bezeichnung: "Neuer Name", anfang: name, onAbbruch: () => setAuf(null), onFertig: (t) => {
                        setAuf(null);
                        if (t && t !== name)
                            onUmbenennen(o.pfad, t);
                    } })), !geschlossen && (o.unter.length > 0 || o.notizen.length > 0) && inhalt(o)] }, o.pfad));
    }
    function inhalt(o) {
        return (_jsxs("ul", { className: "baum-liste", children: [o.unter.map(ordnerReihe), o.notizen.map((n) => notizReihe(n, o.pfad))] }));
    }
    const gedankenZu = zu.has(GEDANKEN_ZU) && !suche.trim();
    const amAnfang = auf?.pfad === "" ? auf.art : null;
    function onBaumTaste(e) {
        if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
            return;
        const zielEl = e.target;
        if (zielEl.tagName === "INPUT" || zielEl.tagName === "SELECT")
            return;
        const nav = e.currentTarget;
        const items = Array.from(nav.querySelectorAll("button.baum-ordner, button.baum-notiz"));
        if (items.length === 0)
            return;
        const idx = items.indexOf(zielEl);
        if (idx < 0)
            return;
        if (e.key === "ArrowDown") {
            e.preventDefault();
            const next = items[Math.min(idx + 1, items.length - 1)];
            next?.focus();
        }
        else if (e.key === "ArrowUp") {
            e.preventDefault();
            const prev = items[Math.max(idx - 1, 0)];
            prev?.focus();
        }
        else if (e.key === "ArrowRight") {
            e.preventDefault();
            if (zielEl.classList.contains("baum-ordner")) {
                const expanded = zielEl.getAttribute("aria-expanded") === "true";
                if (!expanded) {
                    zielEl.click();
                }
                else {
                    const next = items[idx + 1];
                    next?.focus();
                }
            }
        }
        else if (e.key === "ArrowLeft") {
            e.preventDefault();
            if (zielEl.classList.contains("baum-ordner") && zielEl.getAttribute("aria-expanded") === "true") {
                zielEl.click();
            }
            else {
                const li = zielEl.closest("li");
                const parentLi = li?.parentElement?.closest("li");
                const parentBtn = parentLi?.querySelector("button.baum-ordner");
                if (parentBtn) {
                    parentBtn.focus();
                }
            }
        }
        else if (e.key === "Home") {
            e.preventDefault();
            items[0]?.focus();
        }
        else if (e.key === "End") {
            e.preventDefault();
            items[items.length - 1]?.focus();
        }
    }
    return (_jsxs("nav", { className: "notiz-baum", "aria-label": "Ordner", "data-testid": "notiz-baum", onKeyDown: onBaumTaste, children: [_jsxs("div", { className: "baum-kopf", children: [_jsxs("div", { className: "baum-suche-feld", role: "search", children: [_jsx(Zeichen, { name: "suche" }), _jsx("input", { type: "search", placeholder: "Suchen", "aria-label": "Notizen durchsuchen", "data-testid": "baum-filter", value: suche, onChange: (e) => setSuche(e.target.value), onKeyDown: (e) => {
                                    if (e.key === "Escape")
                                        setSuche("");
                                    if (e.key === "Enter" && onSuche && !suche.trim())
                                        onSuche();
                                } })] }), _jsxs("div", { className: "baum-kopf-aktionen", children: [_jsx("button", { className: "baum-knopf akzent", "aria-label": "Neue Notiz", title: "Neue Notiz", "data-testid": "baum-notiz-neu", 
                                // Beside the note on screen, as when Obsidian makes new notes in the folder of the current file.
                                onClick: () => onNeueNotiz((offen && ordnerVon(wurzel, offen)) ?? ""), children: _jsx(Zeichen, { name: "notiz-neu" }) }), _jsx("button", { className: "baum-knopf", "aria-label": "Neuer Ordner", title: "Neuer Ordner", "data-testid": "ordner-neu", onClick: () => setAuf({ art: "ordner", pfad: "" }), children: _jsx(Zeichen, { name: "ordner-neu" }) }), onSuche && (_jsx("button", { className: "baum-knopf", "aria-label": "Notiz suchen", "aria-keyshortcuts": "Control+O", title: "Notiz suchen (Strg+O)", "data-testid": "baum-suche", onClick: onSuche, children: _jsx(Zeichen, { name: "suche" }) }))] })] }), amAnfang === "ordner" && (_jsx(NameFeld, { bezeichnung: "Name des Ordners", onAbbruch: () => setAuf(null), onFertig: (t) => {
                    setAuf(null);
                    if (t)
                        onNeuerOrdner(t);
                } })), children, gedanken.length > 0 && (_jsxs("section", { className: "baum-gedanken", "data-testid": "baum-gedanken", "aria-label": "Gedanken", children: [_jsx("div", { className: "baum-zeile", children: _jsxs("button", { className: "baum-ordner", "aria-expanded": !gedankenZu, onClick: () => umschalten(GEDANKEN_ZU), children: [_jsx("span", { className: "baum-pfeil", "aria-hidden": "true", children: _jsx(Zeichen, { name: "pfeil" }) }), _jsx("span", { className: "baum-titel", children: "Gedanken" }), _jsx("span", { className: "anzahl", children: gedanken.length })] }) }), !gedankenZu && _jsx("ul", { className: "baum-liste", children: gedanken.map((n) => notizReihe(n, "gedanken")) })] })), _jsx("div", { className: `baum-wurzel${ziehen.zieht && ziehen.abwurf === "" ? " abwurf" : ""}`, "data-ablage": "", children: inhalt(wurzel) }), _jsxs("div", { className: "baum-vault", title: `Vault: ${vaultName}`, children: [_jsx(Zeichen, { name: "ordner" }), _jsx("span", { children: vaultName })] })] }));
}
