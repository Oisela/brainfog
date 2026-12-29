import { useContext, useSyncExternalStore, type CSSProperties, type KeyboardEvent } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import { appLocale, uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { protokolliere } from "../api";
import { AbgehaktKontext, BrettKontext, Text } from "../karten";
import { abonniereAuswahl, leseAuswahl, waehleZeile } from "./auswahl";
import "./graph-tabelle.css";

type TabelleEl = Extract<BrettElement, { art: "tabelle" }>;

/** Table tile (0.6, I1): selectable rows linked to a Graph tile via `auswahl.ts` and logged as `wb_gezeigt`. */
export function TabelleKachel({ el, style }: { el: TabelleEl; style: CSSProperties }) {
  const [sprache] = useAppSprache();
  const locale = appLocale(sprache);
  const brett = useContext(BrettKontext);
  const auswahl = useSyncExternalStore(abonniereAuswahl, leseAuswahl, leseAuswahl).get(el.id);
  // The stations of a red thread ticked off, a row each (test point 22).
  const haken = useContext(AbgehaktKontext).get(el.id);
  const hakenLabel = uebersetze(sprache, "abgehakt", "checked off");

  const tippe = (zeile: number) => {
    waehleZeile(el.id, zeile);
    if (brett) {
      void protokolliere({
        art: "wb_gezeigt",
        brett: brett.id,
        wer: "ich",
        stelle: { kachel: el.id, zeile },
      }).catch((f) => console.error("wb_gezeigt fehlgeschlagen:", f));
    }
  };

  const taste = (zeile: number) => (e: KeyboardEvent<HTMLTableRowElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      e.stopPropagation();
      tippe(zeile);
    }
  };

  return (
    <div className="brett-el brett-kachel brett-tabelle" data-id={el.id} style={style}>
      <div className="brett-kasten-titel">
        <Text text={el.titel ?? uebersetze(sprache, "Tabelle", "Table")} />
        {haken?.has(-1) && " ✓"}
      </div>
      <div className="brett-tabelle-inhalt">
        <table>
          <thead>
            <tr>
              {el.spalten.map((sp, i) => (
                <th key={i} className={typeof el.zeilen[0]?.[i] === "number" ? "zahl" : undefined}>
                  <Text text={sp.einheit ? `${sp.name} in ${sp.einheit}` : sp.name} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {el.zeilen.map((zeile, i) => {
              const gewaehlt = auswahl === i;
              const hak = haken?.has(i);
              return (
                <tr
                  key={i}
                  // How the tutor's signs find a row (overall view 0.6, finding 3).
                  data-zeile={i}
                  tabIndex={0}
                  aria-selected={gewaehlt}
                  className={[gewaehlt && "gewaehlt", hak && "abgehakt"].filter(Boolean).join(" ") || undefined}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => tippe(i)}
                  onKeyDown={taste(i)}
                >
                  {zeile.map((zelle, c) =>
                    typeof zelle === "number" ? (
                      <td key={c} className="zahl">
                        {hak && c === 0 && <Haken label={hakenLabel} />}
                        {zelle.toLocaleString(locale)}
                      </td>
                    ) : (
                      <td key={c}>
                        {hak && c === 0 && <Haken label={hakenLabel} />}
                        <Text text={zelle} />
                      </td>
                    ),
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const Haken = ({ label }: { label: string }) => (
  <span className="brett-haken" role="img" aria-label={label}>
    ✓
  </span>
);
