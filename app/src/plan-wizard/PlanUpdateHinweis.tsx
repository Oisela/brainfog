import { useCallback, useEffect, useRef, useState } from "react";
import type { PlanAenderungen } from "../../../typen/PlanAenderungen";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { tauriPlanWizardApi, type PlanWizardApi } from "./api";
import { zuWizardSchritt } from "./logik";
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<PlanAenderungen | null>(null);
  const [offen, setOffen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const montiertRef = useRef(true);
  const ladeSeqRef = useRef(0);
  const spaeterLaeuftRef = useRef(false);

  useEffect(() => {
    montiertRef.current = true;
    return () => {
      montiertRef.current = false;
    };
  }, []);

  const laden = useCallback(async () => {
    const seq = ++ladeSeqRef.current;
    try {
      const s = await api.aenderungen();
      if (!montiertRef.current || seq !== ladeSeqRef.current) return;
      setStand(s);
      setFehler(null);
    } catch {
      if (!montiertRef.current || seq !== ladeSeqRef.current) return;
      // Transient errors never nag on Home or Tutor.
      setStand(null);
    }
  }, [api]);

  useEffect(() => {
    void laden();
  }, [laden, version]);

  async function spaeter() {
    if (spaeterLaeuftRef.current) return;
    spaeterLaeuftRef.current = true;
    setLaeuft(true);
    setFehler(null);
    try {
      await api.snoozeSetzen(SNOOZE_TAGE);
      if (!montiertRef.current) return;
      // Invalidate any older in-flight `laden()` so it cannot restore the snoozed banner.
      ladeSeqRef.current += 1;
      setStand((alt) => (alt ? { ...alt, hinweis: false, gesnoozt: true } : alt));
    } catch (e) {
      if (!montiertRef.current) return;
      setFehler(String(e));
    } finally {
      spaeterLaeuftRef.current = false;
      if (montiertRef.current) setLaeuft(false);
    }
  }

  const zeige = Boolean(stand?.hinweis);
  if (!zeige && !offen) return null;

  return (
    <>
      {zeige && stand && (
        <aside className="plan-update-hinweis" role="status" data-testid="plan-update-hinweis">
          <div className="plan-update-text">
            <strong>
              {t(
                "Anscheinend hat sich etwas geändert — sollen wir kurz den Plan updaten?",
                "Looks like something changed — should we briefly update the plan?",
              )}
            </strong>
            {stand.gruende.length > 0 && (
              <span className="klein gedaempft">{stand.gruende.map((g) => g.titel).join(" · ")}</span>
            )}
            {fehler && (
              <p className="klein fehler" role="alert">
                {fehler}
              </p>
            )}
          </div>
          <div className="plan-update-aktionen">
            <button
              type="button"
              disabled={laeuft}
              onClick={() => {
                setFehler(null);
                setOffen(true);
              }}
            >
              {t("Plan updaten", "Update plan")}
            </button>
            <button type="button" className="verweis" disabled={laeuft} onClick={() => void spaeter()}>
              {t("Später", "Later")}
            </button>
          </div>
        </aside>
      )}
      {offen && stand && (
        <PlanWizard
          api={api}
          startModus="update"
          startSchritt={stand.schritte.length ? zuWizardSchritt(stand.schritte[0]) : 0}
          geaenderteSchritte={[...new Set(stand.schritte.map(zuWizardSchritt))]}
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
