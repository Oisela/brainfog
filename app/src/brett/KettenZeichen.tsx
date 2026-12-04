import type { CSSProperties } from "react";
import type { KartenKettenStand } from "../../../typen/KartenKettenStand";
import type { KettenGlied } from "../../../typen/KettenGlied";
import "./uebung-kette.css";

const GLIEDER: { feld: keyof KartenKettenStand; symbol: string; name: string; farbe: string }[] = [
  { feld: "formel", symbol: "Σ", name: "Formeln", farbe: "--farbe-formel" },
  { feld: "ansatz", symbol: "➤", name: "Ansatz", farbe: "--farbe-aufgabe" },
  { feld: "variante", symbol: "⟳", name: "Variante", farbe: "--farbe-skript" },
];

const STAND_TEXT: Record<KettenGlied, string> = {
  offen: "offen",
  geschafft: "geschafft",
  entfaellt: "entfällt",
};

/**
 * The three signs of the card chain (0.8.5, A2; entwurf/v0.8/ablaeufe "Karten-Kette"):
 * Σ Formula (clay), ➤ Approach (blue), ⟳ Variant (violet). Filled means done.
 */
export function KettenZeichen({ stand }: { stand: KartenKettenStand }) {
  return (
    <span className="kette-zeichen-gruppe" role="group" aria-label="Karten-Kette" data-testid="ketten-zeichen">
      {GLIEDER.map(({ feld, symbol, name, farbe }) => {
        const z = stand[feld];
        const titel = `${name}: ${STAND_TEXT[z]}`;
        const klasse = z === "geschafft" ? "kette-zeichen voll" : z === "entfaellt" ? "kette-zeichen entfaellt" : "kette-zeichen";
        return (
          <span
            key={feld}
            className={klasse}
            style={{ "--c": `var(${farbe})` } as CSSProperties}
            data-stand={z}
            title={titel}
            aria-label={titel}
          >
            {symbol}
          </span>
        );
      })}
    </span>
  );
}
