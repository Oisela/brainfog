import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { explorerApi } from "../../explorer/api";
import "../../ansichten/probepruefung.css";
import "../karten-k2.css";
import "./pdf.css";
const basename = (pfad) => pfad.split("/").at(-1) ?? pfad;
/**
 * Tile `pdf` (0.8.9, A3; docs/nachbau/obsidian-canvas.md, Teil 3): a whole PDF in the app's
 * existing `PdfFenster`, not a picture. Inactive by default so the mouse wheel pans the board;
 * clicking into the tile activates it so the wheel scrolls the PDF until a click outside or Esc.
 */
export function PdfKachel({ el, style }) {
    const [lage, setLage] = useState({ art: "laedt" });
    const [aktiv, setAktiv] = useState(false);
    const aktivRef = useRef(aktiv);
    aktivRef.current = aktiv;
    const wurzel = useRef(null);
    useEffect(() => {
        let aktuell = true;
        setLage({ art: "laedt" });
        (async () => {
            const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
            for (const v of vaults) {
                const baum = await explorerApi.baum(v.id);
                const d = baum.dateien.find((x) => x.kennung === el.ziel);
                if (!d)
                    continue;
                if (!aktuell)
                    return;
                if (!d.da) {
                    setLage({ art: "fehlt", titel: "Kommt noch", grund: "Drive hat diese Datei auf diesem Gerät noch nicht gebracht.", name: basename(d.pfad) });
                }
                else {
                    setLage({ art: "da", vault: v.id, datei: d });
                }
                return;
            }
            if (aktuell)
                setLage({ art: "fehlt", titel: "Datei fehlt", grund: el.ziel });
        })().catch((e) => {
            if (!aktuell)
                return;
            const grund = String(e);
            setLage({ art: "fehlt", titel: grund.includes("zurückgehalten") ? "PDF gesperrt" : "PDF fehlt", grund });
        });
        return () => {
            aktuell = false;
        };
    }, [el.ziel]);
    // Native wheel listener on the tile: React's synthetic onWheel sits above `.brett-raum`'s native
    // wheel listener, so only a native listener here can keep the wheel in the PDF when active.
    useEffect(() => {
        const n = wurzel.current;
        if (!n)
            return;
        const beimRad = (e) => {
            if (aktivRef.current)
                e.stopPropagation();
        };
        n.addEventListener("wheel", beimRad);
        return () => n.removeEventListener("wheel", beimRad);
    }, []);
    useEffect(() => {
        if (!aktiv)
            return;
        const weg = (e) => {
            if (!wurzel.current?.contains(e.target))
                setAktiv(false);
        };
        const esc = (e) => {
            if (e.key === "Escape")
                setAktiv(false);
        };
        document.addEventListener("pointerdown", weg);
        document.addEventListener("keydown", esc);
        return () => {
            document.removeEventListener("pointerdown", weg);
            document.removeEventListener("keydown", esc);
        };
    }, [aktiv]);
    const name = lage.art === "da" ? basename(lage.datei.pfad) : lage.art === "fehlt" ? lage.name : undefined;
    const vault = lage.art === "da" ? lage.vault : "";
    const kennung = lage.art === "da" ? lage.datei.kennung : "";
    const lesen = useCallback(() => explorerApi.lesen(vault, kennung), [vault, kennung]);
    const onFehler = useCallback((grund) => setLage({
        art: "fehlt",
        titel: grund.includes("zurückgehalten") ? "PDF gesperrt" : "PDF fehlt",
        grund,
        name,
    }), [name]);
    return (_jsxs(_Fragment, { children: [name && (_jsx("span", { className: "kachel-datei", "data-fuer": el.id, style: { left: style.left, top: style.top }, children: name })), _jsx("div", { ref: wurzel, className: `brett-el brett-pdf${aktiv ? " aktiv" : ""}`, "data-id": el.id, style: style, role: "region", "aria-label": name ? `PDF: ${name}` : "PDF-Kachel", onPointerDown: (e) => {
                    if (aktiv) {
                        e.stopPropagation();
                        return;
                    }
                    if (e.button !== 0)
                        return;
                    const { pointerId, clientX, clientY } = e;
                    // The board captures the pointer on this press (BrettFlaeche `runter`), so the release goes
                    // to `.brett-raum`, never to the tile; it still bubbles up to the document.
                    const los = (u) => {
                        if (u.pointerId !== pointerId)
                            return;
                        document.removeEventListener("pointerup", los);
                        document.removeEventListener("pointercancel", los);
                        if (u.type === "pointerup" && Math.hypot(u.clientX - clientX, u.clientY - clientY) < 4)
                            setAktiv(true);
                    };
                    document.addEventListener("pointerup", los);
                    document.addEventListener("pointercancel", los);
                }, children: _jsxs("div", { className: "brett-pdf-inhalt", children: [lage.art === "da" && (_jsx(PdfFenster, { datei: lage.datei.pfad, seite: 1, lesen: lesen, kennung: lage.datei.kennung, cortex: lage.datei.cortex ?? undefined, melden: false, onFehler: onFehler }, lage.datei.kennung)), lage.art === "laedt" && _jsx("p", { className: "gedaempft brett-pdf-hinweis", children: "PDF wird geladen \u2026" }), lage.art === "fehlt" && (_jsxs("div", { className: "brett-ausschnitt-ersatz", children: [_jsx("span", { className: "etikett", children: lage.titel }), _jsx("span", { className: "mono gedaempft", children: lage.grund })] }))] }) })] }));
}
