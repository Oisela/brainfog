import { useRef, useState } from "react";
import type { AppletZeile, FachZeile } from "../api";
import { Hilfe } from "../design/Hilfe";
import { normalisiere } from "../lernen/liste";
import { appletGruppen, appletThemen } from "./applets-darstellung";
import { kapitelVon, themaNummer } from "./faecher-darstellung";
import "./applets.css";

type Filter = "Alle" | "Bereit" | "Defekt";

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
  const [suche, setSuche] = useState("");
  const [wahl, setWahl] = useState<Filter>("Alle");
  const sucheRef = useRef<HTMLInputElement>(null);

  const filterListe: Filter[] = applets.some((a) => a.kaputt) ? ["Alle", "Bereit", "Defekt"] : ["Alle", "Bereit"];
  // The last broken applet can be repaired while "Defekt" is chosen: its button is gone then.
  const filter = filterListe.includes(wahl) ? wahl : "Alle";
  const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
  const gefunden = applets.filter((a) => {
    const text = normalisiere(`${a.titel} ${appletThemen(a)}`);
    return woerter.every((w) => text.includes(w));
  });
  const treffer = gefunden.filter((a) => passt(a, filter));

  const titel = new Map<number, string>();
  for (const k of kapitelVon(fach.themen)) if (k.nr !== null) titel.set(k.nr, k.titel);
  const alleGruppen = appletGruppen(applets, titel);
  // A single group without a chapter needs no heading of its own. Filtering does not change that.
  const mitKoepfen = alleGruppen.length > 1 || alleGruppen[0]?.nr != null;
  const gruppen = appletGruppen(treffer, titel);

  function leereSuche() {
    setSuche("");
    // The button that was clicked disappears.
    sucheRef.current?.focus();
  }

  return (
    <div className="applets">
      {applets.length > 0 && (
        <div className="applets-filter">
          <div className="auswahl" role="group" aria-label="Applets nach Zustand filtern">
            {filterListe.map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setWahl(f)}>
                <span>{f}</span>
                <span className="applets-filter-zahl">{gefunden.filter((a) => passt(a, f)).length}</span>
              </button>
            ))}
          </div>
          <div className="applets-suche-feld">
            <input
              ref={sucheRef}
              type="search"
              className="applets-suche"
              aria-label="Applets durchsuchen"
              placeholder="Suchen …"
              autoComplete="off"
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && suche) {
                  e.preventDefault();
                  e.stopPropagation();
                  setSuche("");
                }
              }}
            />
            {suche && (
              <button type="button" className="applets-suche-leeren" aria-label="Suche leeren" onClick={leereSuche}>
                ×
              </button>
            )}
          </div>
        </div>
      )}
      {applets.length > 0 && treffer.length === 0 && (
        <div className="applets-leer" role="status">
          <p>
            Keine Applets
            {suche.trim() && ` für „${suche.trim()}“`}
            {filter !== "Alle" && ` unter „${filter}“`}.
          </p>
          <button
            type="button"
            onClick={() => {
              setWahl("Alle");
              leereSuche();
            }}
          >
            Filter zurücksetzen
          </button>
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
                    <button className="applet-titel" title="Das Applet ohne Lektion öffnen" onClick={() => onOeffne(a)}>
                      {a.titel}
                    </button>
                  )}
                  <span className="klein gedaempft">{a.themen.length > 0 ? appletThemen(a) : "Keinem Thema zugeordnet"}</span>
                  {a.kaputt && <span className="klein applet-grund">Lässt sich nicht öffnen: {a.kaputt}</span>}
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
        <Hilfe name="Applets" text="Ein Klick öffnet das Applet ohne Lektion: zum Ausprobieren, ohne Wette und ohne Wertung." />
      </p>
    </div>
  );
}
