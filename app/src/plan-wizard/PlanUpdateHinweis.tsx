import { useCallback, useEffect, useState } from "react";
import type { PlanAenderungen } from "../../../typen/PlanAenderungen";
import { tauriPlanWizardApi, type PlanWizardApi } from "./api";
import { PlanWizard } from "./PlanWizard";
import "./plan-wizard.css";

/** Default snooze when the learner picks "Später". */
export const SNOOZE_TAGE = 7;

/**
 * Calm proactive plan update prompt (0.8.56, P2), shared by Home and the Tutor entry card.
 * Driven deterministically by `lern-core` (`plan_aenderungen`), zero AI cost.
 */
export function PlanUpdateHinweis({
  api = tauriPlanWizardApi,
  version = 0,
  onGeschlossen,
}: {
  api?: PlanWizardApi;
  /** Bump to re-check after the caller changed plan or subject data. */
  version?: number;
  onGeschlossen?: () => void;
}) {
  const [stand, setStand] = useState<PlanAenderungen | null>(null);
  const [offen, setOffen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);

  const laden = useCallback(async () => {
    try {
      const s = await api.aenderungen();
      setStand(s);
    } catch {
      // Transient errors never nag on Home or Tutor.
      setStand(null);
    }
  }, [api]);

  useEffect(() => {
    void laden();
  }, [laden, version]);

  async function spaeter() {
    setLaeuft(true);
    try {
      await api.snoozeSetzen(SNOOZE_TAGE);
      setStand((alt) => (alt ? { ...alt, hinweis: false, gesnoozt: true } : alt));
      onGeschlossen?.();
    } catch {
      // Leave the prompt quietly in place if persisting failed.
    } finally {
      setLaeuft(false);
    }
  }

  const zeige = Boolean(stand?.hinweis);
  if (!zeige && !offen) return null;

  return (
    <>
      {zeige && stand && (
        <aside className="plan-update-hinweis" role="status" data-testid="plan-update-hinweis">
          <div className="plan-update-text">
            <strong>Anscheinend hat sich etwas geändert — sollen wir kurz den Plan updaten?</strong>
            {stand.gruende.length > 0 && (
              <span className="klein gedaempft">{stand.gruende.map((g) => g.titel).join(" · ")}</span>
            )}
          </div>
          <div className="plan-update-aktionen">
            <button type="button" disabled={laeuft} onClick={() => setOffen(true)}>
              Plan updaten
            </button>
            <button type="button" className="verweis" disabled={laeuft} onClick={() => void spaeter()}>
              Später
            </button>
          </div>
        </aside>
      )}
      {offen && stand && (
        <PlanWizard
          api={api}
          startModus="update"
          startSchritt={stand.schritte[0] ?? 0}
          geaenderteSchritte={stand.schritte}
          onSchliessen={() => {
            setOffen(false);
            void laden();
            onGeschlossen?.();
          }}
        />
      )}
    </>
  );
}
