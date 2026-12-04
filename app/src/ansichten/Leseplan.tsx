import { useState } from "react";
import { abschnittAbhaken, abschnittOeffnen, type LeseAbschnitt, type Leseplan } from "../api";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import { Formeltext } from "../markdown/Formeltext";
import { artSymbol, seitenText, standText } from "./leseplan-darstellung";
import "./blatt.css";
import "./leseplan.css";

function AbschnittZeile({
  fach,
  abschnitt: a,
  naechster,
  onThema,
  onGeaendert,
  onFehler,
}: {
  fach: string;
  abschnitt: LeseAbschnitt;
  naechster: boolean;
  onThema: (id: string) => void;
  onGeaendert: () => void;
  onFehler: (text: string | null) => void;
}) {
  async function setze(gelesen: boolean) {
    try {
      await abschnittAbhaken(fach, a.nr, gelesen);
      onFehler(null);
      onGeaendert();
    } catch (e) {
      onFehler(String(e));
    }
  }

  async function oeffne() {
    try {
      await abschnittOeffnen(fach, a.nr);
      onFehler(null);
    } catch (e) {
      onFehler(String(e));
    }
  }

  return (
    <tr data-testid="lese-abschnitt" className={naechster ? "lese-naechster" : undefined}>
      <td>
        <input
          type="checkbox"
          aria-label={`${a.titel} gelesen`}
          checked={a.gelesen}
          onChange={(e) => void setze(e.target.checked)}
        />
      </td>
      <td className="nr">{a.nr}</td>
      <td>
        <span className="lese-titel">
          <SymbolBild name={artSymbol(a)} groesse={14} />
          {a.link ? (
            <button className="verweis" title="Öffnen" onClick={() => void oeffne()}>
              <Formeltext text={a.titel} />
            </button>
          ) : (
            <Formeltext text={a.titel} />
          )}
          {a.optional && <span className="klein gedaempft">optional</span>}
        </span>
        {a.themen.length > 0 && (
          <span className="lese-themen klein">
            {a.themen.map((t) => (
              <button key={t.id} className="verweis" onClick={() => onThema(t.id)}>
                {t.titel}
              </button>
            ))}
          </span>
        )}
      </td>
      <td className="klein gedaempft">{a.quelle ?? "–"}</td>
      <td className="klein gedaempft">{a.seiten ? seitenText(a.seiten) : "–"}</td>
      <td className="klein gedaempft lese-zahl">{a.minuten ?? "–"}</td>
    </tr>
  );
}

/** The plan of a subject as a table: ticks in the first column, the next section marked. */
export function LeseplanListe({
  plan,
  onThema,
  onGeaendert,
}: {
  plan: Leseplan;
  onThema: (id: string) => void;
  onGeaendert: () => void;
}) {
  const [fehler, setFehler] = useState<string | null>(null);
  return (
    <section className="leseplan" aria-labelledby="leseplan-titel" data-testid="leseplan">
      <h3 id="leseplan-titel">
        <Hilfe
          name={plan.titel}
          text="Ein Haken merkt sich nur, wo du stehst. Auch was du auf dem E-Reader gelesen hast, hakst du hier ab, und ein Haken lässt sich wieder entfernen. Stufen und Wiederholungen ändert das nicht."
        >
          <Formeltext text={plan.titel} />
        </Hilfe>
        <span className="klein gedaempft"> {standText(plan)}</span>
      </h3>
      <table className="blatt-tabelle">
        <thead>
          <tr>
            <th scope="col" aria-label="Gelesen" />
            <th scope="col">Nr</th>
            <th scope="col">Abschnitt</th>
            <th scope="col">Quelle</th>
            <th scope="col">Seiten</th>
            <th scope="col">Min</th>
          </tr>
        </thead>
        <tbody>
          {plan.abschnitte.map((a) => (
            <AbschnittZeile
              key={a.nr}
              fach={plan.fach}
              abschnitt={a}
              naechster={a.nr === plan.naechster}
              onThema={onThema}
              onGeaendert={onGeaendert}
              onFehler={setFehler}
            />
          ))}
        </tbody>
      </table>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {plan.kaputt.map((k) => (
        <p key={k} className="klein gedaempft">
          {k}
        </p>
      ))}
    </section>
  );
}
