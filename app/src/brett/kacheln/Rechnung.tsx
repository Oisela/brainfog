import { Fragment, useContext, useSyncExternalStore, type CSSProperties } from "react";
import type { BrettElement } from "../../../../typen/BrettElement";
import { Herkunft } from "../formel/Herkunft";
import { FormelSpiel, Rechenzeile, RechnungWaechst, ZeileAntippen } from "../formel/Rechenzeile";
import { formelWahl } from "../formel/wahl";
import { BrettKontext, px, Text } from "../karten";
import { bezug, kennung } from "../stand";
import { UebungSelbst } from "../UebungSelbst";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";

/** A calculation (0.6, A3): its lines grow downwards, aligned at their sign, set by the formula engine. */
export function RechnungKachel({ el, style }: { el: Extract<BrettElement, { art: "rechnung" }>; style: CSSProperties }) {
  const spiel = useContext(FormelSpiel);
  const waechst = useContext(RechnungWaechst).has(el.id);
  const tippe = useContext(ZeileAntippen);
  const stand = useContext(BrettKontext);
  // Only the latest solution tile carries „Rechnen: selbst / nur zeigen“, in its header flow (0.8, F5, point 3).
  const letzteRechnung = stand ? [...stand.elemente].reverse().find((e) => e.art === "rechnung")?.id === el.id : false;
  const schreibt = (i: number) => spiel?.kachel === el.id && spiel.zeile === i;
  // Detail "kurz" leaves out the in-between steps; the next line then comes from the one before.
  const kurz = useSyncExternalStore(formelWahl.abonniere, formelWahl.detail) === "kurz";
  const zeigt = (i: number) => !(kurz && el.zeilen[i].ausfuehrlich);
  // The last line shown is the result: doubly underlined once the calculation stands to its end
  // (no line being written, none held back by a block).
  const letzte = el.zeilen.reduce((l, _, i) => (zeigt(i) ? i : l), -1);
  const ergebnis = spiel?.kachel !== el.id && !waechst && el.zeilen.length > 1 ? letzte : -1;
  // A title and four units per line shown (`bretter::kurz`): "kurz" leaves no empty rows.
  const hoehe = px(el.zeilen.filter((_, i) => zeigt(i)).length * 4 + 3);
  const davor = (i: number) => {
    for (let j = i - 1; j >= 0; j--) if (zeigt(j)) return el.zeilen[j];
    return undefined;
  };
  return (
    <div
      className="brett-el brett-rechnung"
      data-id={el.id}
      // As wide as its widest line, at least `b`: the tutor does not know how wide a formula sets.
      // The note's column only where a line has a note, the same in every line, always far right.
      style={{ ...style, minHeight: hoehe, width: "max-content", minWidth: style.width, "--rz-warum": el.zeilen.some((z) => z.warum) ? "minmax(110px, 220px)" : "0px" } as CSSProperties}
    >
      {(el.titel || letzteRechnung) && (
        <div className="brett-rechnung-kopf">
          {el.titel && (
            <div className="brett-rechnung-titel">
              <Text text={el.titel} />
            </div>
          )}
          {letzteRechnung && stand && <UebungSelbst brett={stand.id} />}
        </div>
      )}
      {el.zeilen.map((z, i) =>
        zeigt(i) && (
        <Fragment key={i}>
          {/* A new key when the block starts or stops writing the line: its phases start over. */}
          <Rechenzeile key={schreibt(i) ? `${i}:${spiel!.schritt}` : i} nr={i} zeile={z} vorher={davor(i)} spielt={schreibt(i)} ort={bezug(el as BrettLiegend)} kennung={kennung(el as BrettLiegend)} titel={i === 0 ? el.titel : undefined} antippen={tippe ? () => tippe(el.id, i) : undefined} ergebnis={i === ergebnis} />
          <Herkunft kachel={el.id} zeile={i} herkunft={z.herkunft} marke={z.marke} />
        </Fragment>
        ),
      )}
    </div>
  );
}
