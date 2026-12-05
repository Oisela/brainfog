import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useId, useRef, useState } from "react";
import { heuteWeiter } from "../../api";
import { fristWort } from "../../ansichten/blatt-darstellung";
import { obersterDialog } from "../../design/Dialog";
import { useNavigation } from "../../layout/navigation";
import { istTextfeld } from "../../layout/tastatur";
import { Formeltext } from "../../markdown/Formeltext";
import { useZielOeffnen, zielKnopf, zielName } from "../../steuerung/ziel";
import { Hineinspringen } from "../Hineinspringen";
import { sitzungswahl } from "../sitzungswahl";
export function gruss(stunde) {
    return stunde < 11 ? "Guten Morgen" : stunde < 18 ? "Guten Tag" : "Guten Abend";
}
/** The question "Einfach üben" puts to Hans, worded like `/üben`. */
export function uebenFrage(knoten) {
    const namen = knoten.map((k) => k.titel);
    const liste = namen.length > 1 ? `${namen.slice(0, -1).join(", ")} und ${namen.at(-1)}` : (namen[0] ?? "");
    return `Frag mich ab zu ${liste}.`;
}
/** The two lines of a way: what it is, and what lies behind it. `null` if its part is missing. */
export function wegZeile(w, s) {
    switch (w.art) {
        case "weiter":
            if (!s.weiter)
                return null;
            return {
                titel: "Weiter lernen",
                text: s.weiter.schritte > 0 ? `${s.weiter.titel}, Schritt ${s.weiter.nummer} von ${s.weiter.schritte}` : s.weiter.titel,
            };
        case "blatt":
            if (!s.blatt)
                return null;
            return { titel: "Übungsblatt rechnen", text: `${s.blatt.titel}, Abgabe ${fristWort(s.blatt.frist.tage)}` };
        case "ueben":
            return { titel: "Einfach üben", text: w.knoten.map((k) => k.titel).join(", ") };
    }
}
/**
 * The start card of the tutor (UI-G-3, entwuerfe/gesamt flow e): what is next and why, and the ways
 * of the core's start package (`stunde::start`) as numbered buttons; `↵` takes the first. Nothing is
 * worked out here, the card only says what the core put together.
 */
export function Startkarte({ stunde, onUeben }) {
    const { geheZu, oeffneFach } = useNavigation();
    const { oeffne, fehler: zielFehler } = useZielOeffnen();
    const [fehler, setFehler] = useState(null);
    const [sprung, setSprung] = useState(null);
    const titelId = useId();
    const wege = stunde.wege.flatMap((w) => {
        const z = wegZeile(w, stunde);
        return z ? [{ weg: w, ...z }] : [];
    });
    async function nimm(w) {
        setFehler(null);
        switch (w.art) {
            case "weiter":
                // The core opens the session at the right step; "Lernen" then picks up the running one.
                try {
                    await heuteWeiter(performance.now());
                }
                catch (e) {
                    setFehler(String(e));
                    return;
                }
                geheZu("lernen");
                return;
            case "blatt":
                if (stunde.blatt)
                    oeffneFach({ fach: stunde.blatt.fach, reiter: "aufgaben", blatt: stunde.blatt.blatt });
                return;
            case "ueben":
                onUeben(uebenFrage(w.knoten));
                return;
        }
    }
    const ref = useRef({ wege, nimm, geheZu, setSprung });
    ref.current = { wege, nimm, geheZu, setSprung };
    useEffect(() => {
        function onKey(e) {
            if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || istTextfeld(e.target) || obersterDialog())
                return;
            const { wege, nimm, geheZu, setSprung } = ref.current;
            // A focused button or link takes Enter itself.
            const aufKnopf = e.target instanceof HTMLElement && !!e.target.closest("button, a");
            const i = e.key === "Enter" && !aufKnopf ? 0 : "123".indexOf(e.key);
            if (i >= 0 && wege[i]) {
                e.preventDefault();
                void nimm(wege[i].weg);
            }
            else if (e.key.toLowerCase() === "o") {
                e.preventDefault();
                geheZu("dateien");
            }
            else if (e.key.toLowerCase() === "u" || e.key.toLowerCase() === "l") {
                e.preventDefault();
                setSprung(e.key.toLowerCase() === "u" ? "uebung" : "lektion");
            }
        }
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);
    const dran = stunde.dran;
    const name = dran && zielName(dran.ziel);
    return (_jsxs("section", { className: "hans-karte hans-start", "aria-labelledby": titelId, "data-testid": "startkarte", children: [_jsx("header", { className: "hans-karte-kopf", children: _jsx("h2", { id: titelId, children: gruss(new Date().getHours()) }) }), _jsxs("div", { className: "hans-start-inhalt", children: [dran ? (_jsxs("p", { className: "hans-start-satz", children: [_jsx(Formeltext, { text: name ? `${name}: ${dran.grund}` : dran.grund }), " ", _jsx("button", { className: "verweis", onClick: () => void oeffne(dran.ziel), children: zielKnopf(dran.ziel) })] })) : (wege.length === 0 && _jsx("p", { className: "hans-start-satz", children: "Gerade steht nichts an. Hol dir etwas aus deinen Dateien oder frag Hans." })), stunde.hinweise.map((h) => (_jsx("p", { className: "klein gedaempft", children: h }, h))), wege.length > 0 && (_jsx("div", { className: "hans-wege", children: wege.map((w, i) => (_jsxs("button", { className: i === 0 ? "primaer hans-weg" : "hans-weg", "aria-keyshortcuts": i === 0 ? "1 Enter" : String(i + 1), onClick: () => void nimm(w.weg), children: [_jsx("b", { children: w.titel }), _jsx("kbd", { children: i + 1 }), _jsx("span", { children: _jsx(Formeltext, { text: w.text }) })] }, w.weg.art))) })), _jsxs("p", { className: "hans-start-reihe", role: "group", "aria-label": "\u00DCbung oder Lektion", children: [_jsxs("button", { "aria-keyshortcuts": "U", onClick: () => setSprung("uebung"), children: ["\u00DCbung ", _jsx("kbd", { children: "U" })] }), _jsxs("button", { "aria-keyshortcuts": "L", onClick: () => setSprung("lektion"), children: ["Lektion ", _jsx("kbd", { children: "L" })] })] }), _jsxs("p", { className: "hans-start-reihe", children: [_jsxs("button", { "aria-keyshortcuts": "O", onClick: () => geheZu("dateien"), children: ["Etwas aus den Dateien holen ", _jsx("kbd", { children: "O" })] }), _jsx("button", { className: "verweis", onClick: () => sitzungswahl.setze("alle"), children: "Gef\u00FChrte Sitzung oder fr\u00FChere Sitzungen" })] }), (fehler ?? zielFehler) && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler ?? zielFehler }))] }), sprung && _jsx(Hineinspringen, { art: sprung, onZu: () => setSprung(null) })] }));
}
