import { useEffect, useRef, useState } from "react";
import { abschnittAbhaken, abschnittOeffnen, type LeseAbschnitt, type Leseplan } from "../api";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import { Formeltext } from "../markdown/Formeltext";
import { artSymbol, seitenText, standText } from "./leseplan-darstellung";
import "./blatt.css";
import "./leseplan.css";

type LeseplanFilter = "alle" | "offen" | "gelesen" | "pflicht";

function passtZurSuche(a: LeseAbschnitt, q: string): boolean {
  if (a.titel.toLowerCase().includes(q)) return true;
  if (a.quelle && a.quelle.toLowerCase().includes(q)) return true;
  return a.themen.some((t) => t.titel.toLowerCase().includes(q));
}

function passtZumFilter(a: LeseAbschnitt, filter: LeseplanFilter): boolean {
  if (filter === "offen") return !a.gelesen;
  if (filter === "gelesen") return a.gelesen;
  if (filter === "pflicht") return !a.optional;
  return true;
}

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
  const [filter, setFilter] = useState<LeseplanFilter>("alle");
  const [suche, setSuche] = useState("");
  const sucheRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setFilter("alle");
    setSuche("");
  }, [plan.fach, plan.titel]);

  const hatAbschnitte = plan.abschnitte.length > 0;
  const hatOptional = plan.abschnitte.some((a) => a.optional);
  const aktiverFilter: LeseplanFilter = filter === "pflicht" && !hatOptional ? "alle" : filter;
  const sucheTrim = suche.trim();
  const q = sucheTrim.toLowerCase();
  const suchTreffer = q ? plan.abschnitte.filter((a) => passtZurSuche(a, q)) : plan.abschnitte;

  const filterOptionen: Array<{ id: LeseplanFilter; name: string; anzahl: number }> = [
    { id: "alle", name: "Alle", anzahl: suchTreffer.length },
    { id: "offen", name: "Offen", anzahl: suchTreffer.filter((a) => !a.gelesen).length },
    { id: "gelesen", name: "Gelesen", anzahl: suchTreffer.filter((a) => a.gelesen).length },
    ...(hatOptional ? [{ id: "pflicht" as const, name: "Pflicht", anzahl: suchTreffer.filter((a) => !a.optional).length }] : []),
  ];

  const sichtbar = suchTreffer.filter((a) => passtZumFilter(a, aktiverFilter));
  const aktiverFilterName = filterOptionen.find((o) => o.id === aktiverFilter)?.name ?? "";
  const leerMeldung = sucheTrim
    ? aktiverFilter === "alle"
      ? `Keine Abschnitte für „${sucheTrim}“.`
      : `Keine Abschnitte für „${sucheTrim}“ in ${aktiverFilterName}.`
    : `Keine Abschnitte für „${aktiverFilterName}“.`;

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
      {hatAbschnitte && (
        <div className="leseplan-filter" data-testid="leseplan-filter">
          <div className="auswahl leseplan-filter-wahl" role="group" aria-label="Abschnitte nach Status filtern">
            {filterOptionen.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={aktiverFilter === opt.id}
                data-testid={`leseplan-filter-${opt.id}`}
                onClick={() => setFilter(opt.id)}
              >
                <span>{opt.name}</span>
                <span className="lese-zahl">{opt.anzahl}</span>
              </button>
            ))}
          </div>
          <div className="leseplan-suche-feld">
            <input
              ref={sucheRef}
              type="search"
              className="leseplan-suche"
              data-testid="leseplan-suche"
              aria-label="Abschnitte durchsuchen"
              placeholder="Abschnitt, Quelle oder Thema …"
              autoComplete="off"
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && suche) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.nativeEvent.stopPropagation();
                  setSuche("");
                }
              }}
            />
            {suche && (
              <button
                type="button"
                className="leseplan-suche-leeren"
                data-testid="leseplan-suche-leeren"
                aria-label="Suche leeren"
                onClick={() => {
                  setSuche("");
                  sucheRef.current?.focus();
                }}
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}
      {hatAbschnitte && sichtbar.length === 0 ? (
        <div className="leseplan-filter-leer" data-testid="leseplan-filter-leer" role="status">
          <p className="klein gedaempft">{leerMeldung}</p>
          <button
            type="button"
            data-testid="leseplan-filter-reset"
            onClick={() => {
              setFilter("alle");
              setSuche("");
              sucheRef.current?.focus();
            }}
          >
            Filter zurücksetzen
          </button>
        </div>
      ) : (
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
            {sichtbar.map((a) => (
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
      )}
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
