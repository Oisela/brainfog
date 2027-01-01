import { useMemo, useSyncExternalStore } from "react";
import type { BrettStand } from "../../../typen/BrettStand";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { KACHEL_ZEIGEN } from "./geometrie";
import { plan } from "./lektion";
import { ermittleTheorieKacheln, kachelKurzTitel, splitAnsicht } from "./splitAnsicht";
import { ermittleAufgabenKacheln, unterbrettAnsicht } from "./unterbrettAnsicht";

/**
 * Compact breadcrumb & task-switcher bar for per-task sub-whiteboards (Karte 3507):
 * - On the main board: offers 1-click chips to focus any task (`loesungsblatt`) sub-whiteboard.
 * - Inside a task sub-whiteboard: shows a 1-click "← Hauptbrett" breadcrumb, active task badge,
 *   sibling task switches, and an indicator for any pinned main-board theory tile.
 */
export function UnterbrettLeiste({ stand }: { stand: BrettStand }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const unterbrett = useSyncExternalStore(unterbrettAnsicht.abonniere, unterbrettAnsicht.zustand);
  const split = useSyncExternalStore(splitAnsicht.abonniere, splitAnsicht.zustand);
  const planStand = useSyncExternalStore(plan.abonniere, () => plan.stand(stand.id));

  const aufgaben = useMemo(
    () => ermittleAufgabenKacheln(stand.elemente, planStand, sprache),
    [stand.elemente, planStand, sprache],
  );
  const aktivAufgabeId =
    unterbrett.brettId === stand.id && unterbrett.aufgabeId ? unterbrett.aufgabeId : null;
  const aktivAufgabe = useMemo(
    () => (aktivAufgabeId ? aufgaben.find((a) => a.id === aktivAufgabeId) ?? null : null),
    [aufgaben, aktivAufgabeId],
  );

  const aktivePinId =
    split.angepinnteTheorieId &&
    (!split.angepinnteTheorieBrett || split.angepinnteTheorieBrett === stand.id)
      ? split.angepinnteTheorieId
      : null;

  const angepinnteTheorie = useMemo(() => {
    if (!aktivePinId) return null;
    const optionen = ermittleTheorieKacheln(stand.elemente, planStand);
    const bekannt = optionen.find((o) => o.id === aktivePinId);
    if (bekannt) return { id: bekannt.id, titel: bekannt.titel };
    const el = stand.elemente.find((e) => e.id === aktivePinId);
    return el ? { id: el.id, titel: kachelKurzTitel(el) } : null;
  }, [aktivePinId, stand.elemente, planStand]);

  if (aufgaben.length === 0) return null;

  return (
    <nav
      className={`wb-unterbrett-leiste${aktivAufgabe ? " aktiv" : ""}`}
      aria-label={t("Aufgaben-Unter-Whiteboards", "Task sub-whiteboards")}
      data-testid="wb-unterbrett-leiste"
      data-modus={aktivAufgabe ? "unterbrett" : "hauptbrett"}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {aktivAufgabe ? (
        <>
          <button
            type="button"
            className="wb-unterbrett-zurueck"
            data-testid="unterbrett-zurueck"
            title={t(
              "Zurück zum Hauptbrett (alle Aufgaben & Theorie anzeigen)",
              "Back to main board (show all tasks & theory)",
            )}
            onClick={() => unterbrettAnsicht.schliesse()}
          >
            <SymbolBild name="zurueck" groesse={14} />
            <span>{t("Hauptbrett", "Main board")}</span>
          </button>
          <span className="wb-unterbrett-trenner" aria-hidden="true">
            ›
          </span>
          <span
            className="wb-unterbrett-badge"
            data-testid="unterbrett-aktiv-badge"
            aria-current="page"
            title={t(
              `Aktives Unter-Whiteboard: ${aktivAufgabe.titel}`,
              `Active sub-whiteboard: ${aktivAufgabe.titel}`,
            )}
          >
            {aktivAufgabe.titel}
          </span>
          {aufgaben.length > 1 && (
            <div className="wb-unterbrett-wechsel" role="group" aria-label={t("Aufgabe wechseln", "Switch task")}>
              {aufgaben
                .filter((a) => a.id !== aktivAufgabe.id)
                .slice(0, 6)
                .map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="wb-unterbrett-chip"
                    data-testid={`unterbrett-chip-${opt.id}`}
                    title={t(
                      `Zum Unter-Whiteboard „${opt.titel}“ wechseln`,
                      `Switch to sub-whiteboard "${opt.titel}"`,
                    )}
                    onClick={() => unterbrettAnsicht.oeffne(stand.id, opt.id)}
                  >
                    <span>{opt.titel}</span>
                  </button>
                ))}
            </div>
          )}
          {angepinnteTheorie && (
            <button
              type="button"
              className="wb-unterbrett-theorie-badge"
              data-testid="unterbrett-theorie-badge"
              title={t(
                `Angepinnte Theorie „${angepinnteTheorie.titel}“ aus dem Hauptbrett fokussieren`,
                `Focus pinned theory "${angepinnteTheorie.titel}" from main board`,
              )}
              onClick={() =>
                document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: [angepinnteTheorie.id] }))
              }
            >
              <SymbolBild name="pin" groesse={13} />
              <span>{angepinnteTheorie.titel}</span>
            </button>
          )}
        </>
      ) : (
        <>
          <span className="wb-unterbrett-etikett">
            <SymbolBild name="aufgaben" groesse={14} />
            <span>{t("Aufgaben", "Tasks")}</span>
          </span>
          {aufgaben.slice(0, 6).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className="wb-unterbrett-chip"
              data-testid={`unterbrett-chip-${opt.id}`}
              title={t(
                `Unter-Whiteboard für „${opt.titel}“ öffnen (fokussierte Ansicht ohne andere Aufgaben)`,
                `Open sub-whiteboard for "${opt.titel}" (focused view without other tasks)`,
              )}
              onClick={() => unterbrettAnsicht.oeffne(stand.id, opt.id)}
            >
              <span>{opt.titel}</span>
            </button>
          ))}
        </>
      )}
    </nav>
  );
}
