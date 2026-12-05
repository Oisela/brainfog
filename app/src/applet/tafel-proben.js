import { jsx as _jsx } from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import { RahmenKarte } from "../brett/RahmenKarte";
import { TafelFlaeche } from "../buehne/TafelBuehne";
import { BEREIT_FRIST_MS } from "./AppletRahmen";
import freiHtml from "./tafel-proben/frei.html?raw";
import freiJs from "./tafel-proben/frei.js?url&no-inline";
import ohneHtml from "./tafel-proben/ohne.html?raw";
import vorlageHtml from "./tafel-proben/vorlage.html?raw";
import vorlageJs from "./tafel-proben/vorlage.js?url&no-inline";
import vorlageDaten from "./tafel-proben/vorlage.daten.json";
const tafel = (id, titel, html, skript, daten = null) => ({
    tafel: { id, titel },
    html,
    skript,
    daten,
});
/** Free page with script (the user's test, 23. 11.), free page without script, template `funktion`. */
export const TAFEL_PROBEN = {
    frei: tafel("01JPR0BE000000000000000FR1", "Probe frei", freiHtml, freiJs),
    "ohne-skript": tafel("01JPR0BE000000000000000S0N", "Probe ohne Skript", ohneHtml, null),
    vorlage: tafel("01JPR0BE000000000000000V0R", "Probe Vorlage", vorlageHtml, vorlageJs, vorlageDaten),
};
/** The vault stand-in: tafeln by ID, `skript` is already a URL of the app. */
export const PROBEN_API = {
    tafel: async (id) => {
        const t = Object.values(TAFEL_PROBEN).find((p) => p.tafel.id === id);
        if (!t)
            throw `Keine Tafel mit der ID „${id}“.`;
        return t;
    },
    codeUrl: (url) => new URL(url, document.baseURI).href,
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Mounts each tafel on the stage and as a tile, one at a time, and waits until its frame says
 * `bereit` or gives up. The box is in the viewport (the tile mounts its frame only in view) but
 * neither visible nor clickable.
 */
export async function pruefeTafelWege(fristMs = BEREIT_FRIST_MS + 1000) {
    const box = document.createElement("div");
    box.setAttribute("aria-hidden", "true");
    box.style.cssText = "position:fixed;left:0;top:0;width:640px;height:440px;opacity:0;pointer-events:none;z-index:-1";
    document.body.appendChild(box);
    const ergebnis = [];
    try {
        for (const [name, t] of Object.entries(TAFEL_PROBEN)) {
            for (const ort of ["buehne", "kachel"]) {
                const root = createRoot(box);
                // No `act` here: production React has none; the loop below waits for the commit anyway.
                root.render(ort === "buehne" ? (_jsx(TafelFlaeche, { id: t.tafel.id, api: PROBEN_API })) : (_jsx(RahmenKarte, { el: { id: `probe-${name}`, ziel: t.tafel.id }, art: "tafel", style: { width: 600, height: 420 }, tafelApi: PROBEN_API })));
                const ende = performance.now() + fristMs;
                let zustand = "laedt";
                while (performance.now() < ende) {
                    zustand = box.querySelector(".applet-rahmen")?.getAttribute("data-zustand") ?? "laedt";
                    if (zustand !== "laedt")
                        break;
                    await pause(50);
                }
                ergebnis.push({ weg: `${ort}/${name}`, zustand });
                root.unmount();
            }
        }
    }
    finally {
        box.remove();
    }
    return ergebnis;
}
