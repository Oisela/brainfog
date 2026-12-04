import type { AppletZeile, FachZeile } from "../api";
import { Hilfe } from "../design/Hilfe";
import { appletGruppen, appletThemen } from "./applets-darstellung";
import { kapitelVon, themaNummer } from "./faecher-darstellung";
import "./applets.css";

interface Props {
  fach: FachZeile;
  applets: readonly AppletZeile[];
  /** Opens the applet on its own, without a lesson and without bets. */
  onOeffne: (applet: AppletZeile) => void;
}

/** Tab "Applets" of a subject: every applet of the subject, grouped by chapter. */
export function Applets({ fach, applets, onOeffne }: Props) {
  const titel = new Map<number, string>();
  for (const k of kapitelVon(fach.themen)) if (k.nr !== null) titel.set(k.nr, k.titel);
  const gruppen = appletGruppen(applets, titel);
  // A single group without a chapter needs no heading of its own.
  const mitKoepfen = gruppen.length > 1 || gruppen[0]?.nr != null;

  return (
    <div className="applets">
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
