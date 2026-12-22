import { useState, type FormEvent } from "react";
import type { CortexNotationsEintrag } from "../../../typen/CortexNotationsEintrag";
import { SymbolBild } from "../design/SymbolBild";
import { renderKatexSicher } from "./steckbrief";

export interface NotationsTabelleProps {
  eintraege: readonly CortexNotationsEintrag[];
  onAendern?: (neu: CortexNotationsEintrag[]) => void;
  nurLesen?: boolean;
  kompakt?: boolean;
}

const LEER = { symbol: "", bedeutung: "", einheit: "", standard_abweichung: "", quelle: "" };

/**
 * KaTeX notation table for a Cortex (WF6). Displays every symbol rendered via KaTeX with safe
 * empty/error fallback, highlights deviations from secondary scripts, and allows adding/removing
 * entries when editable.
 */
export function NotationsTabelle({
  eintraege,
  onAendern,
  nurLesen = false,
  kompakt = false,
}: NotationsTabelleProps) {
  const [form, setForm] = useState(LEER);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const bearbeitbar = !nurLesen && Boolean(onAendern);
  const vorschau = renderKatexSicher(form.symbol);

  function hinzufuegen(e: FormEvent) {
    e.preventDefault();
    if (!onAendern) return;
    const symbol = form.symbol.trim();
    const bedeutung = form.bedeutung.trim();
    if (!symbol || !bedeutung) {
      setHinweis("Bitte mindestens Zeichen (LaTeX/Symbol) und Bedeutung angeben.");
      return;
    }
    const neu: CortexNotationsEintrag = {
      symbol,
      bedeutung,
      einheit: form.einheit.trim() || null,
      standard_abweichung: form.standard_abweichung.trim() || null,
      quelle: form.quelle.trim() || null,
    };
    onAendern([...eintraege, neu]);
    setForm(LEER);
    setHinweis(null);
  }

  function entfernen(index: number) {
    if (!onAendern) return;
    onAendern(eintraege.filter((_, i) => i !== index));
  }

  return (
    <div className={kompakt ? "cortex-notation kompakt" : "cortex-notation"} data-testid="cortex-notation-tabelle">
      {eintraege.length === 0 ? (
        <p className="klein gedaempft" data-testid="cortex-notation-leer">
          Noch keine Notation hinterlegt. Ergänze wichtige Formelzeichen (z. B. <code>\vec&#123;E&#125;</code>,{" "}
          <code>\varphi</code>, <code>\varepsilon_0</code>), damit Formeln und Übungen einheitlich bleiben.
        </p>
      ) : (
        <div className="cortex-tabelle-rahmen">
          <table className="cortex-tabelle">
            <thead>
              <tr>
                <th scope="col">Zeichen</th>
                <th scope="col">Bedeutung</th>
                <th scope="col">Einheit</th>
                <th scope="col">Abweichung</th>
                {bearbeitbar && <th scope="col" className="cortex-tabelle-aktion">Aktion</th>}
              </tr>
            </thead>
            <tbody>
              {eintraege.map((e, i) => {
                const katex = renderKatexSicher(e.symbol);
                return (
                  <tr
                    key={`${e.symbol}-${i}`}
                    data-abweichung={e.standard_abweichung ? "ja" : undefined}
                    data-testid="cortex-notation-zeile"
                  >
                    <td className="cortex-notation-symbol">
                      {katex.html ? (
                        <span
                          className={katex.fehler ? "cortex-katex-warnung" : undefined}
                          title={katex.fehler ? `KaTeX-Hinweis: ${e.symbol}` : e.symbol}
                          dangerouslySetInnerHTML={{ __html: katex.html }}
                        />
                      ) : (
                        <span className="gedaempft">–</span>
                      )}
                    </td>
                    <td>
                      <span>{e.bedeutung}</span>
                      {e.quelle && <span className="klein gedaempft"> · {e.quelle}</span>}
                    </td>
                    <td className="klein">{e.einheit || <span className="gedaempft">–</span>}</td>
                    <td className="klein">
                      {e.standard_abweichung ? (
                        <span className="cortex-abweichung-chip">{e.standard_abweichung}</span>
                      ) : (
                        <span className="gedaempft">–</span>
                      )}
                    </td>
                    {bearbeitbar && (
                      <td className="cortex-tabelle-aktion">
                        <button
                          type="button"
                          className="verweis klein"
                          aria-label={`Notation ${e.symbol} entfernen`}
                          title={`Notation ${e.symbol} entfernen`}
                          onClick={() => entfernen(i)}
                        >
                          <SymbolBild name="schliessen" groesse={12} />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {bearbeitbar && (
        <form className="cortex-notation-form" onSubmit={hinzufuegen}>
          <div className="cortex-notation-felder">
            <label className="cortex-feld-klein">
              <span>Zeichen (KaTeX)</span>
              <input
                aria-label="Notations-Symbol (KaTeX)"
                placeholder="z. B. \vec{E} oder \varphi"
                value={form.symbol}
                onChange={(e) => setForm((alt) => ({ ...alt, symbol: e.target.value }))}
              />
            </label>
            <label className="cortex-feld-klein">
              <span>Bedeutung</span>
              <input
                aria-label="Notations-Bedeutung"
                placeholder="z. B. Elektrisches Feld"
                value={form.bedeutung}
                onChange={(e) => setForm((alt) => ({ ...alt, bedeutung: e.target.value }))}
              />
            </label>
            <label className="cortex-feld-klein">
              <span>Einheit</span>
              <input
                aria-label="Notations-Einheit"
                placeholder="z. B. V/m"
                value={form.einheit}
                onChange={(e) => setForm((alt) => ({ ...alt, einheit: e.target.value }))}
              />
            </label>
            <label className="cortex-feld-klein">
              <span>Abweichung</span>
              <input
                aria-label="Notations-Abweichung"
                placeholder="z. B. V statt φ im Buch"
                value={form.standard_abweichung}
                onChange={(e) => setForm((alt) => ({ ...alt, standard_abweichung: e.target.value }))}
              />
            </label>
          </div>
          <div className="cortex-notation-fuss">
            <span className="klein gedaempft cortex-notation-vorschau" aria-live="polite">
              {form.symbol.trim() ? (
                <>
                  Vorschau:{" "}
                  <span
                    className={vorschau.fehler ? "cortex-katex-warnung" : undefined}
                    dangerouslySetInnerHTML={{ __html: vorschau.html }}
                  />
                  {vorschau.fehler && " (Rohtext-Fallback)"}
                </>
              ) : (
                "KaTeX-Vorschau erscheint beim Tippen"
              )}
            </span>
            <button
              type="submit"
              aria-label="Notationszeile hinzufügen"
              title="Notationszeile zur Tabelle hinzufügen"
              data-testid="cortex-notation-add"
            >
              + Zeichen hinzufügen
            </button>
          </div>
          {hinweis && (
            <p className="klein fehler" role="alert">
              {hinweis}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
