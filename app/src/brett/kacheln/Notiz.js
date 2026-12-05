import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { invoke } from "@tauri-apps/api/core";
import { useContext, useEffect, useRef, useState } from "react";
import { PdfFenster } from "../../ansichten/PdfFenster";
import { Dialog } from "../../design/Dialog";
import { DATEIEN_GEAENDERT, explorerApi } from "../../explorer/api";
import { MdDatei } from "../../explorer/MdDatei";
import { EINHEIT } from "../geometrie";
import { BrettKontext } from "../karten";
import { pdfLeiste } from "../pdf-leiste";
import { NotizKachelKontext } from "../stand";
import "./notiz.css";
export default function NotizKachel({ el }) {
    const brett = useContext(BrettKontext)?.id;
    const { wahl, bearbeitet, fertig } = useContext(NotizKachelKontext);
    const schreibt = bearbeitet === el.id;
    const karte = useRef(null);
    const [inhalt, setInhalt] = useState();
    const [fehler, setFehler] = useState("");
    const [pdf, setPdf] = useState(null);
    const [pdfFehler, setPdfFehler] = useState(null);
    useEffect(() => {
        let stand = 0;
        const laden = async () => {
            const nr = ++stand;
            try {
                const gefunden = await invoke("brett_kachel_datei", { ziel: el.ziel });
                if (!gefunden?.[1].da)
                    throw "Diese Notiz ist auf diesem Gerät nicht verfügbar.";
                const [vault, datei] = gefunden;
                const { dateien } = await explorerApi.baum(vault).catch(() => ({ dateien: [] }));
                if (nr !== stand)
                    return;
                setInhalt({ vault, datei, dateien });
                setFehler("");
            }
            catch (e) {
                if (nr === stand)
                    setFehler(String(e));
            }
        };
        void laden();
        window.addEventListener(DATEIEN_GEAENDERT, laden);
        return () => {
            stand++;
            window.removeEventListener(DATEIEN_GEAENDERT, laden);
        };
    }, [el.ziel]);
    useEffect(() => {
        if (!schreibt)
            return;
        const ausserhalb = (e) => {
            if (!karte.current?.contains(e.target))
                fertig();
        };
        document.addEventListener("pointerdown", ausserhalb, true);
        return () => document.removeEventListener("pointerdown", ausserhalb, true);
    }, [schreibt, fertig]);
    async function folge(link) {
        if (!inhalt)
            return false;
        const id = await explorerApi.verweis(inhalt.vault, inhalt.datei.kennung, link);
        if (!id)
            return false;
        const datei = inhalt.dateien.find((d) => d.kennung === id);
        if (!datei?.da)
            throw "Diese Datei ist auf diesem Gerät nicht verfügbar.";
        // Beside the board, where "Dateien" opens them; the dialog stays for a board without the sidebar.
        if (pdfLeiste.da()) {
            if (/\.pdf$/i.test(datei.pfad)) {
                // "X.original.pdf" is the untouched backup of "X.pdf" and never opens in the sidebar (lern-core pdf.rs): the PDF itself opens.
                const echt = inhalt.dateien.find((d) => d.da && d.pfad === datei.pfad.replace(/\.original\.pdf$/i, ".pdf")) ?? datei;
                pdfLeiste.zeige(echt.pfad, 1, "ich", undefined, { kennung: echt.kennung, cortex: echt.cortex ?? undefined });
                return true;
            }
            if (/\.md$/i.test(datei.pfad)) {
                pdfLeiste.zeigeNotiz({ vault: inhalt.vault, datei });
                return true;
            }
        }
        if (!/\.pdf$/i.test(datei.pfad)) {
            throw "Öffne diesen Verweis in „Dateien“. Hier lassen sich PDF-Dateien öffnen.";
        }
        setPdfFehler(null);
        setPdf(datei);
        return true;
    }
    const name = inhalt?.datei.pfad.split("/").at(-1);
    return (_jsxs("div", { ref: karte, className: "brett-el brett-notiz", "data-id": el.id, style: { left: el.x * EINHEIT, top: el.y * EINHEIT, width: el.b * EINHEIT, height: el.h * EINHEIT }, onPointerDown: (e) => {
            // The board captures a drag. Leave selection of editor text and activation of links to the editor.
            if (e.button === 0 && (schreibt || e.target.closest("button, [role=link]")))
                e.stopPropagation();
        }, onBlur: (e) => {
            if (schreibt && !e.currentTarget.contains(e.relatedTarget))
                fertig();
        }, onKeyDownCapture: (e) => {
            if (!schreibt || e.key !== "Escape")
                return;
            e.preventDefault();
            e.stopPropagation();
            fertig();
            e.currentTarget.closest(".brett-raum")?.focus();
        }, onKeyDown: (e) => {
            if (schreibt)
                e.stopPropagation();
        }, children: [name && _jsx("span", { className: "kachel-datei brett-notiz-name", children: name }), _jsx("div", { className: "brett-notiz-scroll", "data-gewaehlt": wahl === el.id ? "" : undefined, children: fehler ? _jsx("p", { className: "fehler", role: "alert", children: fehler }) : inhalt ? (_jsx(MdDatei, { vault: inhalt.vault, datei: inhalt.datei, dateien: inhalt.dateien, api: explorerApi, onLink: folge, kachel: {
                        bearbeitet: schreibt,
                        speichern: (vorher, text) => invoke("brett_notiz_schreiben", { brett, kachel: el.id, vorher, text }),
                    } }, inhalt.datei.kennung)) : _jsx("p", { className: "gedaempft", children: "Notiz wird gelesen \u2026" }) }), pdf && inhalt && (_jsxs(Dialog, { className: "brett-ausschnitt-pdf", label: pdf.pfad, onSchliessen: () => setPdf(null), onPointerDown: (e) => e.stopPropagation(), onDoubleClick: (e) => e.stopPropagation(), onKeyDown: (e) => e.stopPropagation(), portal: true, children: [_jsx("button", { type: "button", onClick: () => setPdf(null), children: "Schlie\u00DFen" }), _jsx(PdfFenster, { datei: pdf.pfad, seite: 1, kennung: pdf.kennung, lesen: () => explorerApi.lesen(inhalt.vault, pdf.kennung), schreiben: (_datei, bytes, stand) => explorerApi.pdfSchreiben(inhalt.vault, pdf.kennung, bytes, stand), onFehler: setPdfFehler }), pdfFehler && _jsx("p", { className: "fehler", role: "alert", children: pdfFehler })] }))] }));
}
