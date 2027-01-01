import { useCallback, useEffect, useRef, useState } from "react";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { useNachVerzoegerung } from "../../sync/SyncPopover";
import { artenFuer } from "../abgleich";
import { sortierenApi, type SortierRegel, type SortierenApi } from "./api";
import "./sortieren.css";

type LadeStand =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; regeln: SortierRegel[] };

/** Compact list of active local sorting rules (`sortier_regel`) with delete action. */
export function RegelnListe({
  vault,
  api = sortierenApi,
  version = 0,
  onAnzahl,
}: {
  vault: string;
  api?: SortierenApi;
  /** Increment from parent after adding a rule so the list reloads. */
  version?: number;
  /** Reports the active rule count once loaded, or `null` while loading or on error. */
  onAnzahl?: (anzahl: number | null) => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const arten = artenFuer(sprache);
  const [stand, setStand] = useState<LadeStand>({ art: "laedt" });
  const [loeschtId, setLoeschtId] = useState<string | null>(null);
  const [aktionsFehler, setAktionsFehler] = useState<string | null>(null);
  const onAnzahlRef = useRef(onAnzahl);
  onAnzahlRef.current = onAnzahl;
  const zeigeLaden = useNachVerzoegerung(stand.art === "laedt", 200);

  const laden = useCallback(async () => {
    setStand({ art: "laedt" });
    onAnzahlRef.current?.(null);
    setAktionsFehler(null);
    try {
      const alle = await api.regelnLaden(vault);
      const regeln = alle.filter((r) => r.aktiv);
      setStand({ art: "da", regeln });
      onAnzahlRef.current?.(regeln.length);
    } catch (e) {
      setStand({ art: "fehler", text: e instanceof Error ? e.message : String(e) });
      onAnzahlRef.current?.(null);
    }
  }, [api, vault]);

  useEffect(() => {
    void laden();
  }, [laden, version]);

  async function loesche(regel: SortierRegel) {
    setLoeschtId(regel.id);
    setAktionsFehler(null);
    try {
      await api.regelLoeschen(vault, regel.id);
      await laden();
    } catch (e) {
      setAktionsFehler(e instanceof Error ? e.message : String(e));
    } finally {
      setLoeschtId(null);
    }
  }

  return (
    <section className="sortieren-regeln" aria-labelledby="h-sortieren-regeln">
      <h3 id="h-sortieren-regeln" className="sortieren-abschnitt-titel">
        {tr("Gelernte Sortier-Regeln", "Learned sorting rules")}
      </h3>
      {aktionsFehler && (
        <p className="sortieren-fehler-text" role="alert">
          {tr("Regel konnte nicht gelöscht werden:", "Could not delete rule:")} {aktionsFehler}
        </p>
      )}
      {stand.art === "laedt" ? (
        zeigeLaden ? (
          <p className="gedaempft klein">{tr("Sortier-Regeln werden geladen …", "Loading sorting rules …")}</p>
        ) : null
      ) : stand.art === "fehler" ? (
        <div className="sortieren-meldung" role="alert">
          <p className="sortieren-fehler-text">
            {tr("Sortier-Regeln konnten nicht geladen werden:", "Could not load sorting rules:")} {stand.text}
          </p>
          <button type="button" onClick={() => void laden()}>
            {tr("Erneut versuchen", "Try again")}
          </button>
        </div>
      ) : stand.regeln.length === 0 ? (
        <p className="gedaempft klein">
          {tr(
            "Noch keine lokalen Sortier-Regeln. Über „Als Regel merken“ in einem Vorschlag legst du kostenlose Regeln für künftiges Aufräumen an.",
            'No local sorting rules yet. Use "Save as rule" in a proposal to create free rules for future cleanups.',
          )}
        </p>
      ) : (
        <ul className="sortieren-regeln-liste">
          {stand.regeln.map((r) => (
            <li key={r.id} className="sortieren-regel-zeile">
              <div className="sortieren-regel-info">
                <span className="mono sortieren-regel-muster">{r.muster}</span>
                <span className="gedaempft" aria-hidden="true">→</span>
                <span className="mono sortieren-regel-ziel">{r.ziel_ordner || "/"}</span>
                {r.art && (
                  <span className="chip">{arten[r.art] ?? r.art}</span>
                )}
              </div>
              <button
                type="button"
                disabled={loeschtId !== null}
                aria-label={tr(`Regel ${r.muster} löschen`, `Delete rule ${r.muster}`)}
                onClick={() => void loesche(r)}
              >
                {loeschtId === r.id ? tr("Löscht …", "Deleting …") : tr("Löschen", "Delete")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
