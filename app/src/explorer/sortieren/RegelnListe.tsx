import { useCallback, useEffect, useState } from "react";
import { ARTEN } from "../abgleich";
import { sortierenApi, type SortierRegel, type SortierenApi } from "./api";
import "./sortieren.css";

type LadeStand =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; regeln: SortierRegel[] };

/** Delays showing the loading message until `aktiv` has lasted `ms` (D12: > 200 ms). */
export function useNachVerzoegerung(aktiv: boolean, ms = 200): boolean {
  const [sichtbar, setSichtbar] = useState(false);
  useEffect(() => {
    if (!aktiv) {
      setSichtbar(false);
      return;
    }
    const timer = setTimeout(() => setSichtbar(true), ms);
    return () => clearTimeout(timer);
  }, [aktiv, ms]);
  return sichtbar;
}

/** Compact list of active local sorting rules (`sortier_regel`) with delete action. */
export function RegelnListe({
  vault,
  api = sortierenApi,
  version = 0,
}: {
  vault: string;
  api?: SortierenApi;
  /** Increment from parent after adding a rule so the list reloads. */
  version?: number;
}) {
  const [stand, setStand] = useState<LadeStand>({ art: "laedt" });
  const [loeschtId, setLoeschtId] = useState<string | null>(null);
  const [aktionsFehler, setAktionsFehler] = useState<string | null>(null);
  const zeigeLaden = useNachVerzoegerung(stand.art === "laedt", 200);

  const laden = useCallback(async () => {
    setStand({ art: "laedt" });
    setAktionsFehler(null);
    try {
      const alle = await api.regelnLaden(vault);
      setStand({ art: "da", regeln: alle.filter((r) => r.aktiv) });
    } catch (e) {
      setStand({ art: "fehler", text: e instanceof Error ? e.message : String(e) });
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
        Gelernte Sortier-Regeln
      </h3>
      {aktionsFehler && (
        <p className="sortieren-fehler-text" role="alert">
          Regel konnte nicht gelöscht werden: {aktionsFehler}
        </p>
      )}
      {stand.art === "laedt" ? (
        zeigeLaden ? (
          <p className="gedaempft klein">Sortier-Regeln werden geladen …</p>
        ) : null
      ) : stand.art === "fehler" ? (
        <div className="sortieren-meldung" role="alert">
          <p className="sortieren-fehler-text">
            Sortier-Regeln konnten nicht geladen werden: {stand.text}
          </p>
          <button type="button" onClick={() => void laden()}>
            Erneut versuchen
          </button>
        </div>
      ) : stand.regeln.length === 0 ? (
        <p className="gedaempft klein">
          Noch keine lokalen Sortier-Regeln. Über „Als Regel merken“ in einem Vorschlag legst du
          kostenlose Regeln für künftiges Aufräumen an.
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
                  <span className="chip">{ARTEN[r.art] ?? r.art}</span>
                )}
              </div>
              <button
                type="button"
                disabled={loeschtId !== null}
                aria-label={`Regel ${r.muster} löschen`}
                onClick={() => void loesche(r)}
              >
                {loeschtId === r.id ? "Löscht …" : "Löschen"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
