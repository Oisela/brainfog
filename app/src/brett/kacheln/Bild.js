import { jsx as _jsx } from "react/jsx-runtime";
import { useBildUrl } from "../../bild/Abbildung";
import { bildKlasse } from "../../bild/BildDialog";
import { dateiname } from "../../bild/bild";
import "./bild.css";
/** Tile `bild` (0.7, I4): a picture from `anhang/`, whole in its box; a missing file names itself. */
export function BildKachel({ el, style }) {
    const lage = useBildUrl(el.pfad);
    const name = dateiname(el.pfad);
    return (_jsx("div", { className: "brett-el brett-bild", "data-id": el.id, style: style, children: lage.art === "da" ? (_jsx("img", { className: bildKlasse(el.pfad), src: lage.url, alt: el.text ?? name, draggable: false })) : (_jsx("span", { className: "gedaempft", children: lage.art === "laedt" ? "Bild lädt …" : `Bild fehlt: ${name}` })) }));
}
