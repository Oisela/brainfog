import { useEffect, useRef, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { lies, loesche } from "../einstellungen/speicher";
import type { BudgetZeitraum } from "../../../typen/BudgetZeitraum";
import { BUDGET_ZIEL_KEY, zeitraumText } from "./gefuehrt/BudgetLink";
import { tutorBudget, tutorBudgetSetzen } from "./api";
import type { Budgetstand } from "./typen";

/** Reads "12,50" and "12.50"; `null` for anything that is no amount. */
export function budgetAusEingabe(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

/** The hard limit of the tutor, for all devices (`ki.json`). Stored when the field is left or a
 * period is picked, like every setting; there is no save button. */
export function BudgetEinstellung() {
  const { melde } = useGespeichert();
  const [stand, setStand] = useState<Budgetstand | null>(null);
  const [eingabe, setEingabe] = useState("");
  const [zeitraum, setZeitraum] = useState<BudgetZeitraum | null>(null);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const feld = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let aktiv = true;
    tutorBudget().then(
      (s) => {
        if (!aktiv) return;
        setStand(s);
        setEingabe(s.budget_usd.toFixed(2));
        setZeitraum(s.zeitraum);
        // Came here through "Budget einstellen": the field is what was looked for.
        if (lies(BUDGET_ZIEL_KEY)) {
          loesche(BUDGET_ZIEL_KEY);
          window.setTimeout(() => {
            feld.current?.scrollIntoView?.({ block: "center" });
            feld.current?.focus();
          }, 0);
        }
      },
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, []);

  if (!stand) return null;

  const vorher = stand;
  async function speichere(betrag: string, zr: BudgetZeitraum | null) {
    const usd = budgetAusEingabe(betrag);
    if (usd === null) {
      setMeldung({ text: "Bitte einen Betrag in Dollar eintragen, z. B. 10 oder 12,50.", fehler: true });
      return;
    }
    if (usd === vorher.budget_usd && zr === vorher.zeitraum) return;
    try {
      const neu = await tutorBudgetSetzen(usd, zr);
      setStand(neu);
      setEingabe(neu.budget_usd.toFixed(2));
      setMeldung(null);
      melde("budget");
    } catch (err) {
      setMeldung({ text: String(err), fehler: true });
    }
  }

  return (
    <div className="einstellung" data-testid="tutor-budget">
      <div className="einstellung-text">
        <Hilfe name="Budget des Tutors" text="Harte Grenze für alle Geräte, in Dollar, pro Woche (ab Montag), pro Monat (ab dem 1.) oder insgesamt. Mit Woche oder Monat gilt sie zu Beginn jedes Zeitraums von vorn. Ein Aufruf, der nicht mehr hineinpasst, läuft nicht.">
          <label className="einstellung-name" htmlFor="tutor-budget">
            Budget des Tutors
          </label>
        </Hilfe>
        <span className="klein gedaempft">{`Noch ${stand.rest_usd.toFixed(2)} $${zeitraumText(stand.zeitraum)}, ausgegeben ${stand.ausgegeben_usd.toFixed(2)} $.`}</span>
        {meldung && (
          <span className={meldung.fehler ? "klein fehler" : "klein gedaempft"} role="status">
            {meldung.text}
          </span>
        )}
      </div>
      <div className="einstellung-wert zeile-knoepfe">
        <GespeichertMarke zeile="budget" />
        <span className="minuten-feld">
          <input
            id="tutor-budget"
            ref={feld}
            inputMode="decimal"
            autoComplete="off"
            value={eingabe}
            onChange={(e) => {
              setEingabe(e.target.value);
              setMeldung(null);
            }}
            onBlur={() => void speichere(eingabe, zeitraum)}
            onKeyDown={(e) => e.key === "Enter" && void speichere(eingabe, zeitraum)}
          />
          <span className="gedaempft">$</span>
        </span>
        <select
          aria-label="Zeitraum des Budgets"
          value={zeitraum ?? ""}
          onChange={(e) => {
            const zr = (e.target.value || null) as BudgetZeitraum | null;
            setZeitraum(zr);
            setMeldung(null);
            void speichere(eingabe, zr);
          }}
        >
          <option value="woche">pro Woche</option>
          <option value="monat">pro Monat</option>
          <option value="">insgesamt</option>
        </select>
      </div>
    </div>
  );
}
