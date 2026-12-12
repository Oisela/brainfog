import { useState } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import type { LatexFehler } from "./typen";

export interface LatexKonsoleProps {
  fehlerListe: LatexFehler[];
  rohLog?: string;
  offen: boolean;
  aktiveFehlerId?: string | null;
  onSchliessen: () => void;
  onZeileSpringen: (fehler: LatexFehler) => void;
  onFehlerAnTutor?: (fehler: LatexFehler) => void;
}

type KonsoleReiter = "probleme" | "log";

/**
 * Collapsible compiler log and error list below the LaTeX editor.
 * Clicking an entry jumps to the file and line; errors can be sent to the tutor without changing text.
 */
export function LatexKonsole({
  fehlerListe,
  rohLog = "",
  offen,
  aktiveFehlerId = null,
  onSchliessen,
  onZeileSpringen,
  onFehlerAnTutor,
}: LatexKonsoleProps) {
  const [reiter, setReiter] = useState<KonsoleReiter>("probleme");

  if (!offen) return null;

  const fehlerAnzahl = fehlerListe.filter((f) => f.schwere === "fehler").length;
  const warnAnzahl = fehlerListe.filter((f) => f.schwere === "warnung").length;

  return (
    <section className="latex-konsole" aria-label="Kompilier-Konsole" data-testid="latex-konsole">
      <div className="latex-konsole-kopf">
        <div className="reiter" role="tablist" aria-label="Konsolen-Ansicht">
          <button
            type="button"
            role="tab"
            aria-selected={reiter === "probleme"}
            onClick={() => setReiter("probleme")}
          >
            Probleme
            <span className="anzahl">
              {fehlerAnzahl} Fehler · {warnAnzahl} {warnAnzahl === 1 ? "Warnung" : "Warnungen"}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reiter === "log"}
            onClick={() => setReiter("log")}
          >
            Rohes Log
          </button>
        </div>
        <button
          type="button"
          className="symbol-knopf"
          aria-label="Konsole schließen"
          onClick={onSchliessen}
        >
          <SymbolBild name="schliessen" groesse={16} />
        </button>
      </div>

      <div className="latex-konsole-inhalt">
        {reiter === "probleme" ? (
          fehlerListe.length === 0 ? (
            <p className="latex-konsole-leer klein gedaempft">
              Keine Fehler oder Warnungen beim letzten Kompilieren.
            </p>
          ) : (
            <ul className="liste-schlicht">
              {fehlerListe.map((f) => {
                const aktiv = aktiveFehlerId === f.id;
                return (
                  <li
                    key={f.id}
                    className={aktiv ? "latex-fehler-zeile aktiv" : "latex-fehler-zeile"}
                    data-testid={`latex-fehler-${f.id}`}
                  >
                    <button
                      type="button"
                      className="liste-zeile latex-fehler-sprung"
                      onClick={() => onZeileSpringen(f)}
                    >
                      <span
                        className={
                          f.schwere === "fehler" ? "status status-fehler" : "status status-hilfe"
                        }
                      >
                        {f.schwere === "fehler" ? "Fehler" : "Warnung"}
                      </span>
                      <span className="mono latex-fehler-ort">
                        {f.datei}:{f.zeile}
                      </span>
                      <span className="latex-fehler-meldung">{f.meldung}</span>
                    </button>
                    {f.schwere === "fehler" && onFehlerAnTutor && (
                      <button
                        type="button"
                        className="mit-symbol latex-fehler-tutor"
                        onClick={() => onFehlerAnTutor(f)}
                        data-testid={`latex-fehler-tutor-${f.id}`}
                      >
                        <SymbolBild name="tutor" groesse={16} />
                        Fehler an Tutor senden
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        ) : (
          <pre className="latex-log-roh mono">
            {rohLog.trim() || "Noch keine Compiler-Ausgabe vorhanden."}
          </pre>
        )}
      </div>
    </section>
  );
}
