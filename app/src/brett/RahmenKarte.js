import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppletRahmen } from "../applet/AppletRahmen";
import { tafelQuelle, tauriTafelApi } from "../buehne/TafelBuehne";
import { tauriLernApi } from "../lernen/api";
import { useFarbschema } from "../lernen/farbschema";
import { ladeApplet } from "../lernen/Lernen";
import "./rahmenkarte.css";
// Cards `tafel` and `applet` (B5): the tafel or applet in its sandboxed frame. Frames are expensive,
// so at most three live at once (contract); the others stand as a placeholder with their title.
/** At most this many live frames on the board at once (docs/format/bretter.md). */
export const HOECHSTENS = 3;
// Which cards have a live frame (longest woken first) and which one takes pointer and keys.
// Module-wide: one board is on screen at a time.
let stand = { lebend: [], aktiv: null };
let aktivKarte = null;
const hoerer = new Set();
const abonniere = (h) => {
    hoerer.add(h);
    return () => void hoerer.delete(h);
};
function setze(lebend, aktiv) {
    if (lebend.join() === stand.lebend.join() && aktiv === stand.aktiv)
        return;
    stand = { lebend, aktiv };
    if (!aktiv)
        aktivKarte = null;
    hoerer.forEach((h) => h());
}
/** A card in view takes a free frame; over the limit it waits. */
const bitte = (id) => !stand.lebend.includes(id) && stand.lebend.length < HOECHSTENS && setze([...stand.lebend, id], stand.aktiv);
/** A click wakes a card even over the limit (the longest-woken one goes to rest) and lets it take pointer and keys. */
function wecke(id, karte) {
    setze([...stand.lebend.filter((l) => l !== id), id].slice(-HOECHSTENS), id);
    aktivKarte = karte;
}
const ruhe = (id) => setze(stand.lebend.filter((l) => l !== id), stand.aktiv === id ? null : stand.aktiv);
const loese = () => setze(stand.lebend, null);
if (typeof window !== "undefined") {
    // Registered at import, before any dialog's listener: with a card active, Esc gives the focus back
    // to the surface instead of closing the dialog around the board (dialogs skip prevented keys).
    window.addEventListener("keydown", (e) => {
        if (e.key !== "Escape" || !stand.aktiv)
            return;
        e.preventDefault();
        const raum = aktivKarte?.closest(".brett-raum");
        loese();
        raum?.focus();
    }, true);
    // Pressing anywhere outside the active card (the surface, another card) ends its operation.
    window.addEventListener("pointerdown", (e) => {
        if (stand.aktiv && !aktivKarte?.contains(e.target))
            loese();
    }, true);
}
async function lade(art, ziel, tafelApi) {
    if (art === "applet") {
        const l = await ladeApplet(tauriLernApi, ziel);
        // shortcut: the core gives `None` for a missing and a broken applet alike, so no reason is shown;
        // upgrade when `applet_quelle` returns the reason from the applet list (bretter.md, "Wenn ein Ziel fehlt").
        return l.art === "da" ? l : { art: "fehlt", titel: "Applet fehlt", grund: ziel };
    }
    try {
        return { art: "da", quelle: tafelQuelle(await tafelApi.tafel(ziel), tafelApi) };
    }
    catch (e) {
        const grund = String(e);
        // The core refuses a tafel that fails its check with the reason, a missing one with its ID.
        // shortcut: tells them apart by the wording in tafeln.rs, upgrade when the shell returns a kind.
        return grund.includes("besteht die Prüfung nicht")
            ? { art: "fehlt", titel: "Tafel nicht anzeigbar", grund }
            : { art: "fehlt", titel: "Tafel fehlt", grund: ziel };
    }
}
/**
 * One card: loads its target (cheap), and mounts the frame only while in view and within the limit.
 * The frame is inert until the card is clicked, so dragging over it still pans the surface.
 */
export function RahmenKarte({ el, art, style, tafelApi = tauriTafelApi, }) {
    const ref = useRef(null);
    const farbschema = useFarbschema();
    const [lage, setLage] = useState({ art: "laedt" });
    const [imBlick, setImBlick] = useState(false);
    const s = useSyncExternalStore(abonniere, () => stand);
    const da = lage.art === "da";
    const lebt = da && imBlick && s.lebend.includes(el.id);
    const aktiv = lebt && s.aktiv === el.id;
    const name = art === "tafel" ? "Tafel" : "Applet";
    useEffect(() => {
        let aktuell = true;
        setLage({ art: "laedt" });
        void lade(art, el.ziel, tafelApi).then((l) => aktuell && setLage(l));
        return () => {
            aktuell = false;
        };
    }, [art, el.ziel, tafelApi]);
    useEffect(() => {
        const r = ref.current;
        if (!r)
            return;
        if (typeof IntersectionObserver === "undefined")
            return setImBlick(true);
        // Let the browser include both the board and any outer clipping of the view.
        const io = new IntersectionObserver(([e]) => setImBlick(e.isIntersecting));
        io.observe(r);
        return () => io.disconnect();
    }, []);
    useEffect(() => {
        if (da && imBlick)
            bitte(el.id);
        else
            ruhe(el.id);
    }, [da, imBlick, s, el.id]);
    useEffect(() => () => ruhe(el.id), [el.id]);
    const runter = (e) => {
        if (e.button !== 0 || !da || aktiv)
            return;
        // A click, not a drag: the surface captures the pointer, so the release is read on the window.
        const [x, y] = [e.clientX, e.clientY];
        const karte = e.currentTarget;
        const los = (u) => {
            window.removeEventListener("pointerup", los);
            window.removeEventListener("pointercancel", los);
            if (u.type === "pointerup" && Math.hypot(u.clientX - x, u.clientY - y) < 5)
                wecke(el.id, karte);
        };
        window.addEventListener("pointerup", los);
        window.addEventListener("pointercancel", los);
    };
    const taste = (e) => {
        if (!da || aktiv || (e.key !== "Enter" && e.key !== " "))
            return;
        e.preventDefault();
        wecke(el.id, e.currentTarget);
    };
    const titel = lage.art === "da" ? lage.quelle.meta.titel : lage.art === "fehlt" ? lage.titel : name;
    return (_jsx("div", { ref: ref, className: `brett-el brett-karte${aktiv ? " aktiv" : ""}${lebt ? "" : " brett-platzhalter"}`, "data-id": el.id, "data-lebt": lebt ? "1" : "0", style: style, tabIndex: da ? 0 : undefined, role: "group", "aria-label": da ? `${name} ${titel}${aktiv ? ", in Bedienung, Esc zurück zur Fläche" : ", Eingabe zum Bedienen"}` : `${name}: ${titel}`, onPointerDown: runter, onKeyDown: taste, children: lebt && lage.art === "da" ? (_jsxs(_Fragment, { children: [_jsx("div", { className: "brett-karte-rahmen", inert: !aktiv, children: _jsx(AppletRahmen, { applet: lage.quelle, farbschema: farbschema, einpassen: true }) }), _jsx("span", { className: "brett-karte-hinweis", children: aktiv ? "Esc: zurück zur Fläche" : "Klicken zum Bedienen" })] })) : (_jsxs(_Fragment, { children: [_jsx("span", { className: "etikett", children: name }), _jsx("span", { className: "brett-platzhalter-titel", children: titel }), _jsx("span", { className: "mono gedaempft brett-karte-grund", children: lage.art === "fehlt" ? lage.grund : da ? "Klicken zum Starten" : el.ziel })] })) }));
}
