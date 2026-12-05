import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { notizSeiteAnlegen, notizVerschieben, notizVerschiebenZurueck, ordnerAlsBereich, ordnerAnlegen, ordnerBereichZurueck, ordnerFachSetzen, ordnerFuerFach, ordnerUmbenennen, } from "../api";
import { gedanken } from "../sprache/gedanke";
import { ablageVon, baue, fachVonZiel, ziele } from "./baum";
import { notizBestand, useNotizBestand } from "./bestand";
import { gliedere } from "./liste";
import { NotizBaum } from "./NotizBaum";
import { notizTabs, useNotizTabs } from "./tabs";
/** The folder on disk for `ablage`: the folder of a subject that is only shown is made now. */
export async function echteAblage(ablage) {
    const fach = fachVonZiel(ablage);
    if (fach === null)
        return ablage;
    return (await ordnerFuerFach(fach)).pfad;
}
/**
 * The tree of notes with everything it does: under "Notizen" in the sidebar, or in the view when
 * the sidebar shows only symbols. Whatever the tree does, the file system answers, the list
 * follows, and a refusal is said.
 */
export function NotizLeiste({ onZeige, onFachSeite, onSuche }) {
    const { liste, faecher, fehler } = useNotizBestand();
    const { aktiv } = useNotizTabs();
    const [gezogen, setGezogen] = useState(null);
    const [bereich, setBereich] = useState(null);
    const [baumFehler, setBaumFehler] = useState(null);
    // A thought can land at any time; the bar that stored it sits elsewhere.
    const gesammelt = useSyncExternalStore(gedanken.abonniere, () => gedanken.zustand().gesammelt);
    useEffect(() => {
        void notizBestand.laden();
    }, [gesammelt]);
    useEffect(() => {
        void notizBestand.ladeFaecher();
    }, []);
    const wurzel = useMemo(() => (liste ? baue(liste, faecher) : null), [liste, faecher]);
    const gedankenListe = useMemo(() => (liste ? gliedere(liste.notizen, []).gedanken : []), [liste]);
    async function imBaum(tue) {
        setBaumFehler(null);
        try {
            await tue();
        }
        catch (e) {
            setBaumFehler(String(e));
        }
        await notizBestand.laden();
    }
    function ordnerName(ablage) {
        if (ablage === "")
            return "Notizen";
        return (wurzel ? ziele(wurzel) : []).find((o) => o.pfad === ablage)?.titel ?? ablage;
    }
    function oeffne(id, neu) {
        notizTabs.oeffne(id, neu);
        onZeige();
    }
    function verschieben(n, ablage) {
        if (ablageVon(n.pfad) === ablage)
            return;
        setBereich(null);
        void imBaum(async () => {
            const wohin = ordnerName(ablage);
            const ziel = await echteAblage(ablage);
            if (ablageVon(n.pfad) === ziel)
                return;
            const m = await notizVerschieben(n.id, ziel);
            setGezogen({ ...m, titel: n.titel || "Ohne Titel", wohin });
        });
    }
    function zurueck(g) {
        setGezogen(null);
        void imBaum(() => notizVerschiebenZurueck(g.id, g.von, g.fach));
    }
    function neueNotiz(ablage) {
        void imBaum(async () => {
            const ziel = await echteAblage(ablage);
            const n = await notizSeiteAnlegen("Ohne Titel", null, [], [], ziel);
            oeffne(n.id, false);
        });
    }
    /** Turns an existing folder into a field (Bereich, subject without an exam) in one step. */
    function alsBereich(pfad) {
        setGezogen(null);
        void imBaum(async () => {
            const o = await ordnerAlsBereich(pfad);
            if (o.fach) {
                setBereich({ pfad: o.pfad, fach: o.fach, titel: o.titel });
                await notizBestand.ladeFaecher();
            }
        });
    }
    function bereichZurueck(b) {
        setBereich(null);
        void imBaum(async () => {
            await ordnerBereichZurueck(b.pfad, b.fach);
            await notizBestand.ladeFaecher();
        });
    }
    const fachName = (id) => {
        const f = faecher.find((x) => x.id === id);
        return f ? (f.kurz ?? f.titel) : "dem Fach";
    };
    if (!wurzel) {
        return (_jsx("p", { className: "klein gedaempft notiz-baum-leer", role: fehler ? "alert" : undefined, children: fehler ?? "Notizen werden gelesen …" }));
    }
    return (_jsxs(NotizBaum, { wurzel: wurzel, gedanken: gedankenListe, faecher: faecher, offen: aktiv, onOeffne: oeffne, onVerschieben: verschieben, onNeueNotiz: neueNotiz, onNeuerOrdner: (pfad) => void imBaum(() => ordnerAnlegen(pfad)), onUmbenennen: (pfad, name) => void imBaum(() => ordnerUmbenennen(pfad, name)), onOrdnerFach: (pfad, fach) => void imBaum(() => ordnerFachSetzen(pfad, fach)), onAlsBereich: alsBereich, onFachSeite: onFachSeite, onSuche: onSuche, children: [gezogen && (_jsxs("p", { className: "notiz-rueckgaengig klein", role: "status", "data-testid": "notiz-gezogen", children: [_jsxs("span", { children: ["\u201E", gezogen.titel, "\u201C liegt jetzt in ", gezogen.wohin, gezogen.fach && ` und gehört zu ${fachName(gezogen.fach)}`, "."] }), _jsx("button", { className: "verweis", onClick: () => zurueck(gezogen), children: "R\u00FCckg\u00E4ngig" })] })), bereich && (_jsxs("p", { className: "notiz-rueckgaengig klein", role: "status", "data-testid": "notiz-bereich", children: [_jsxs("span", { children: ["\u201E", bereich.titel, "\u201C ist jetzt ein Bereich."] }), _jsx("button", { className: "verweis", onClick: () => bereichZurueck(bereich), children: "R\u00FCckg\u00E4ngig" })] })), baumFehler && (_jsx("p", { className: "klein fehler", role: "alert", children: baumFehler }))] }));
}
