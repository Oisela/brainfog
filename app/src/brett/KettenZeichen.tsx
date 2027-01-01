import type { CSSProperties } from "react";
import type { KartenKettenStand } from "../../../typen/KartenKettenStand";
import type { KettenGlied } from "../../../typen/KettenGlied";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./uebung-kette.css";

const GLIEDER: { feld: keyof KartenKettenStand; symbol: string; name: string; nameEn: string; farbe: string }[] = [
  { feld: "formel", symbol: "Σ", name: "Formeln", nameEn: "Formulas", farbe: "--farbe-formel" },
  { feld: "ansatz", symbol: "➤", name: "Ansatz", nameEn: "Approach", farbe: "--farbe-aufgabe" },
  { feld: "variante", symbol: "⟳", name: "Variante", nameEn: "Variant", farbe: "--farbe-skript" },
];

const STAND_TEXT: Record<KettenGlied, readonly [string, string]> = {
  offen: ["offen", "open"],
  geschafft: ["geschafft", "done"],
  entfaellt: ["entfällt", "n/a"],
};

/**
 * The three signs of the card chain (0.8.5, A2; entwurf/v0.8/ablaeufe "Karten-Kette"):
 * Σ Formula (clay), ➤ Approach (blue), ⟳ Variant (violet). Filled means done.
 */
export function KettenZeichen({ stand }: { stand: KartenKettenStand }) {
  const [sprache] = useAppSprache();
  return (
    <span className="kette-zeichen-gruppe" role="group" aria-label={uebersetze(sprache, "Karten-Kette", "Card chain")} data-testid="ketten-zeichen">
      {GLIEDER.map(({ feld, symbol, name, nameEn, farbe }) => {
        const z = stand[feld];
        const titel = `${uebersetze(sprache, name, nameEn)}: ${uebersetze(sprache, STAND_TEXT[z][0], STAND_TEXT[z][1])}`;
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
