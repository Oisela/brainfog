import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { useNavigation } from "../../layout/navigation";
import { Formeltext } from "../../markdown/Formeltext";
import { blattDatei } from "./blatt-datei";
/** Hands a sheet to the tutor: a PDF or a photo, nothing else to do. */
export function BlattKnopf({ steuerung, aus }) {
    const feld = useRef(null);
    return (_jsxs(_Fragment, { children: [_jsx("input", { ref: feld, type: "file", hidden: true, accept: "application/pdf,.pdf,image/*", "aria-label": "Blatt als PDF oder Foto", "data-testid": "blatt-datei", onChange: (e) => {
                    const d = e.target.files?.[0];
                    e.target.value = "";
                    if (d)
                        void steuerung.blattGeben(d.name, () => blattDatei(d));
                } }), _jsx("button", { type: "button", className: "tutor-symbol", "aria-label": "Blatt geben", title: "Blatt als PDF oder Foto geben", disabled: aus, onClick: () => feld.current?.click(), children: _jsx(SymbolBild, { name: "anhang" }) })] }));
}
/**
 * The preview of a sheet. Only what stands on it, the fields the code could not fill are open, and
 * one click enters it. A deadline may stay empty.
 */
export function BlattVorschauKarte({ gelesen, onEintragen, onZu, }) {
    const v = gelesen.vorschau;
    const [fach, setFach] = useState(v.fach ?? "");
    const [titel, setTitel] = useState(v.titel ?? "");
    const [abgabe, setAbgabe] = useState(v.abgabe ?? "");
    const bereit = !!fach && !!titel.trim();
    return (_jsxs("div", { className: "blatt-vorschau stapel", "data-testid": "blatt-vorschau", children: [v.hinweise.map((h) => (_jsx("p", { className: "klein gedaempft", children: h }, h))), _jsxs("label", { className: "klein", children: [_jsx("span", { className: "etikett", children: "Fach" }), _jsxs("select", { value: fach, "aria-label": "Fach des Blatts", onChange: (e) => setFach(e.target.value), children: [!v.fach && _jsx("option", { value: "", children: "W\u00E4hlen" }), v.faecher.map((f) => (_jsx("option", { value: f.id, children: f.titel }, f.id)))] })] }), _jsxs("label", { className: "klein", children: [_jsx("span", { className: "etikett", children: "Titel" }), _jsx("input", { value: titel, "aria-label": "Titel des Blatts", onChange: (e) => setTitel(e.target.value) })] }), _jsxs("label", { className: "klein", children: [_jsx("span", { className: "etikett", children: "Abgabe" }), _jsx("input", { value: abgabe, "aria-label": "Abgabe des Blatts", placeholder: "JJJJ-MM-TT", onChange: (e) => setAbgabe(e.target.value) })] }), v.teile.length > 0 && (_jsx("ul", { className: "blatt-vorschau-teile klein", children: v.teile.map((t) => (_jsxs("li", { children: [_jsx("span", { className: "nr", children: t.nr }), " ", t.titel && _jsx(Formeltext, { text: t.titel }), t.abgabe && _jsxs("span", { className: "gedaempft", children: [" ", t.abgabe] })] }, t.nr))) })), _jsxs("div", { className: "zeile-knoepfe", children: [_jsx("button", { className: "primaer", disabled: !bereit, onClick: () => onEintragen({ fach, titel, abgabe, abgabe_ab: v.abgabe_ab ?? "" }), children: v.bestehend ? "Blatt ändern" : "Eintragen" }), _jsx("button", { onClick: onZu, children: "Verwerfen" })] })] }));
}
/** What is going on with a sheet, wherever the panel stands. */
export function BlattBereich({ steuerung, mitZeile = false }) {
    const z = useSyncExternalStore(steuerung.abonniere, steuerung.zustand, steuerung.zustand);
    const { oeffneFach } = useNavigation();
    const b = z.blatt;
    if (!b) {
        // Next to a lesson nothing else would say why a sheet did not go through.
        return mitZeile && z.zeile ? (_jsx("p", { className: "gedaempft tutor-zeile", role: "status", children: z.zeile })) : null;
    }
    if (b.art === "liest") {
        return (_jsx("p", { className: "klein gedaempft", role: "status", children: b.name ? `${b.name} wird gelesen …` : "Blatt wird gelesen …" }));
    }
    if (b.art === "vorschau") {
        return (_jsx(BlattVorschauKarte, { gelesen: b.gelesen, onEintragen: (w) => void steuerung.blattEintragen(w), onZu: () => steuerung.blattZu() }));
    }
    return (_jsxs("div", { className: "zeile-knoepfe klein", "data-testid": "blatt-fertig", children: [_jsxs("span", { children: ["\u201E", b.titel, "\u201C steht unter Aufgaben."] }), _jsx("button", { className: "verweis", onClick: () => {
                    oeffneFach({ fach: b.ergebnis.fach, reiter: "aufgaben", blatt: b.ergebnis.blatt });
                    steuerung.blattZu();
                }, children: "Blatt \u00F6ffnen" })] }));
}
/** Loads the state once; several places show the same controller. */
export function useFreiStand(steuerung) {
    useEffect(() => {
        void steuerung.lade();
    }, [steuerung]);
}
