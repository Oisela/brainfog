import { jsx as _jsx } from "react/jsx-runtime";
import "./uebung-kette.css";
const GLIEDER = [
    { feld: "formel", symbol: "Σ", name: "Formeln", farbe: "--farbe-formel" },
    { feld: "ansatz", symbol: "➤", name: "Ansatz", farbe: "--farbe-aufgabe" },
    { feld: "variante", symbol: "⟳", name: "Variante", farbe: "--farbe-skript" },
];
const STAND_TEXT = {
    offen: "offen",
    geschafft: "geschafft",
    entfaellt: "entfällt",
};
/**
 * The three signs of the card chain (0.8.5, A2; entwurf/v0.8/ablaeufe "Karten-Kette"):
 * Σ Formula (clay), ➤ Approach (blue), ⟳ Variant (violet). Filled means done.
 */
export function KettenZeichen({ stand }) {
    return (_jsx("span", { className: "kette-zeichen-gruppe", role: "group", "aria-label": "Karten-Kette", "data-testid": "ketten-zeichen", children: GLIEDER.map(({ feld, symbol, name, farbe }) => {
            const z = stand[feld];
            const titel = `${name}: ${STAND_TEXT[z]}`;
            const klasse = z === "geschafft" ? "kette-zeichen voll" : z === "entfaellt" ? "kette-zeichen entfaellt" : "kette-zeichen";
            return (_jsx("span", { className: klasse, style: { "--c": `var(${farbe})` }, "data-stand": z, title: titel, "aria-label": titel, children: symbol }, feld));
        }) }));
}
