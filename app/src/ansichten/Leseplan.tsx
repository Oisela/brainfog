import { useEffect, useRef, useState } from "react";
import { abschnittAbhaken, abschnittOeffnen, type LeseAbschnitt, type Leseplan } from "../api";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import { enthaelt, normalisiere } from "../lernen/liste";
import { Formeltext } from "../markdown/Formeltext";
import { artSymbol, seitenText, standText } from "./leseplan-darstellung";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./blatt.css";
import "./leseplan.css";

type LeseplanFilter = "alle" | "offen" | "gelesen" | "pflicht";

function passtZurSuche(a: LeseAbschnitt, q: string): boolean {
  if (enthaelt(normalisiere(a.titel), q)) return true;
  if (a.quelle && enthaelt(normalisiere(a.quelle), q)) return true;
  return a.themen.some((t) => enthaelt(normalisiere(t.titel), q));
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
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);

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
          aria-label={tr(`${a.titel} gelesen`, `${a.titel} read`)}
          checked={a.gelesen}
          onChange={(e) => void setze(e.target.checked)}
        />
      </td>
      <td className="nr">{a.nr}</td>
      <td>
        <span className="lese-titel">
          <SymbolBild name={artSymbol(a)} groesse={14} />
          {a.link ? (
            <button className="verweis" title={tr("Öffnen", "Open")} onClick={() => void oeffne()}>
              <Formeltext text={a.titel} />
            </button>
          ) : (
            <Formeltext text={a.titel} />
          )}
          {a.optional && <span className="klein gedaempft">{tr("optional", "optional")}</span>}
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
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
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
  const q = normalisiere(suche.trim());
  const suchTreffer = q ? plan.abschnitte.filter((a) => passtZurSuche(a, q)) : plan.abschnitte;

  const filterOptionen: Array<{ wert: LeseplanFilter; label: string; anzahl: number }> = [
    { wert: "alle", label: tr("Alle", "All"), anzahl: suchTreffer.length },
    { wert: "offen", label: tr("Offen", "Open"), anzahl: suchTreffer.filter((a) => !a.gelesen).length },
    { wert: "gelesen", label: tr("Gelesen", "Read"), anzahl: suchTreffer.filter((a) => a.gelesen).length },
    ...(hatOptional ? [{ wert: "pflicht" as const, label: tr("Pflicht", "Required"), anzahl: suchTreffer.filter((a) => !a.optional).length }] : []),
  ];

  const sichtbar = suchTreffer.filter((a) => passtZumFilter(a, aktiverFilter));

  function setzeZurueck() {
    setFilter("alle");
    setSuche("");
    // The button that was clicked disappears.
    sucheRef.current?.focus();
  }

  return (
    <section className="leseplan" aria-labelledby="leseplan-titel" data-testid="leseplan">
      <h3 id="leseplan-titel">
        <Hilfe
          name={plan.titel}
          text={tr(
            "Ein Haken merkt sich nur, wo du stehst. Auch was du auf dem E-Reader gelesen hast, hakst du hier ab, und ein Haken lässt sich wieder entfernen. Stufen und Wiederholungen ändert das nicht.",
            "A checkmark only tracks where you are. Check off what you read on an e-reader too, and uncheck anytime. It does not affect stages or reviews.",
          )}
        >
          <Formeltext text={plan.titel} />
        </Hilfe>
        <span className="klein gedaempft"> {standText(plan)}</span>
      </h3>
      {hatAbschnitte && (
        <FilterLeiste
          name="leseplan"
          optionen={filterOptionen}
          wahl={aktiverFilter}
          onWahl={setFilter}
          wahlLabel={tr("Abschnitte nach Status filtern", "Filter sections by status")}
          suche={suche}
          onSuche={setSuche}
          sucheLabel={tr("Abschnitte durchsuchen", "Search sections")}
          platzhalter={tr("Abschnitt, Quelle oder Thema …", "Section, source, or topic …")}
          sucheRef={sucheRef}
        />
      )}
      {hatAbschnitte && sichtbar.length === 0 ? (
        <FilterLeerZustand
          name="leseplan"
          was={tr("Abschnitte", "sections")}
          suche={suche}
          filter={filterOptionen.find((o) => o.wert !== "alle" && o.wert === aktiverFilter)?.label}
          onZuruecksetzen={setzeZurueck}
        />
      ) : (
        <table className="blatt-tabelle">
          <thead>
            <tr>
              <th scope="col" aria-label={tr("Gelesen", "Read")} />
              <th scope="col">{tr("Nr", "No")}</th>
              <th scope="col">{tr("Abschnitt", "Section")}</th>
              <th scope="col">{tr("Quelle", "Source")}</th>
              <th scope="col">{tr("Seiten", "Pages")}</th>
              <th scope="col">{tr("Min", "Min")}</th>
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
