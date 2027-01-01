import { useRef, useState } from "react";
import type { AppletZeile, FachZeile } from "../api";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { Hilfe } from "../design/Hilfe";
import { enthaelt, normalisiere } from "../lernen/liste";
import { appletGruppen, appletThemen } from "./applets-darstellung";
import { kapitelVon, themaNummer } from "./faecher-darstellung";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./applets.css";

type Filter = "Alle" | "Bereit" | "Defekt";

function filterLabel(sprache: AppSprache, f: Filter): string {
  if (f === "Alle") return uebersetze(sprache, "Alle", "All");
  if (f === "Bereit") return uebersetze(sprache, "Bereit", "Ready");
  return uebersetze(sprache, "Defekt", "Broken");
}

function passt(a: AppletZeile, filter: Filter): boolean {
  return filter === "Alle" || (filter === "Defekt") === Boolean(a.kaputt);
}

interface Props {
  fach: FachZeile;
  applets: readonly AppletZeile[];
  /** Opens the applet on its own, without a lesson and without bets. */
  onOeffne: (applet: AppletZeile) => void;
}

/** Tab "Applets" of a subject: every applet of the subject, grouped by chapter. */
export function Applets({ fach, applets, onOeffne }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [suche, setSuche] = useState("");
  const [wahl, setWahl] = useState<Filter>("Alle");
  const sucheRef = useRef<HTMLInputElement>(null);

  const filterListe: Filter[] = applets.some((a) => a.kaputt) ? ["Alle", "Bereit", "Defekt"] : ["Alle", "Bereit"];
  // The last broken applet can be repaired while "Defekt" is chosen: its button is gone then.
  const filter = filterListe.includes(wahl) ? wahl : "Alle";
  const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
  const gefunden = applets.filter((a) => {
    const text = normalisiere(`${a.titel} ${appletThemen(a)}`);
    return woerter.every((w) => enthaelt(text, w));
  });
  const treffer = gefunden.filter((a) => passt(a, filter));

  const titel = new Map<number, string>();
  for (const k of kapitelVon(fach.themen)) if (k.nr !== null) titel.set(k.nr, k.titel);
  const alleGruppen = appletGruppen(applets, titel);
  // A single group without a chapter needs no heading of its own. Filtering does not change that.
  const mitKoepfen = alleGruppen.length > 1 || alleGruppen[0]?.nr != null;
  const gruppen = appletGruppen(treffer, titel);

  function setzeZurueck() {
    setWahl("Alle");
    setSuche("");
    // The button that was clicked disappears.
    sucheRef.current?.focus();
  }

  return (
    <div className="applets">
      {applets.length > 0 && (
        <FilterLeiste
          name="applets"
          optionen={filterListe.map((f) => ({ wert: f, label: filterLabel(sprache, f), anzahl: gefunden.filter((a) => passt(a, f)).length }))}
          wahl={filter}
          onWahl={setWahl}
          wahlLabel={tr("Applets nach Zustand filtern", "Filter applets by status")}
          suche={suche}
          onSuche={setSuche}
          sucheLabel={tr("Applets durchsuchen", "Search applets")}
          platzhalter={tr("Suchen …", "Search …")}
          sucheRef={sucheRef}
        />
      )}
      {applets.length > 0 && treffer.length === 0 && (
        // The class is the handle of Applets.test.tsx, the look comes from the component.
        <div className="applets-leer">
          <FilterLeerZustand
            name="applets"
            was="Applets"
            suche={suche}
            filter={filter === "Alle" ? undefined : filterLabel(sprache, filter)}
            onZuruecksetzen={setzeZurueck}
          />
        </div>
      )}
      {gruppen.map((g) => (
        <section key={g.schluessel} className="applet-gruppe" aria-label={g.titel}>
          {mitKoepfen && (
            <h2 className="kapitel-titel">
              {g.nr !== null && <span className="nr">{g.nr}</span>}
              {g.titel}
              <span className="kapitel-stand klein gedaempft">
                {g.applets.length} {g.applets.length === 1 ? "Applet" : "Applets"}
              </span>
            </h2>
          )}
          <ol className="applet-liste">
            {g.applets.map((a) => (
              <li key={a.key} className={a.kaputt ? "applet-zeile kaputt" : "applet-zeile"} data-applet={a.key}>
                <span className="nr">{a.themen[0] ? themaNummer(a.themen[0]) : ""}</span>
                <span className="applet-text">
                  {a.kaputt ? (
                    <span className="applet-titel">{a.titel}</span>
                  ) : (
                    <button className="applet-titel" title={tr("Das Applet ohne Lektion öffnen", "Open applet without lesson")} onClick={() => onOeffne(a)}>
                      {a.titel}
                    </button>
                  )}
                  <span className="klein gedaempft">{a.themen.length > 0 ? appletThemen(a) : tr("Keinem Thema zugeordnet", "Not assigned to a topic")}</span>
                  {a.kaputt && <span className="klein applet-grund">{tr(`Lässt sich nicht öffnen: ${a.kaputt}`, `Cannot open: ${a.kaputt}`)}</span>}
                </span>
                <span className="klein gedaempft applet-version">
                  {a.version !== null ? `Version ${a.version}` : ""}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
      <p className="thema-hinweis">
        <Hilfe
          name="Applets"
          text={tr(
            "Ein Klick öffnet das Applet ohne Lektion: zum Ausprobieren, ohne Wette und ohne Wertung.",
            "Click to open the applet without a lesson: for exploring, without bets or scoring.",
          )}
        />
      </p>
    </div>
  );
}
