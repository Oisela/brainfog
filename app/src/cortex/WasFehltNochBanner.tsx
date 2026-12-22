import type { SteckbriefLuecke, SteckbriefSchritt } from "./steckbrief";

export interface WasFehltNochBannerProps {
  luecken: readonly SteckbriefLuecke[];
  onKlaeren: (schritt: SteckbriefSchritt) => void;
  kompakt?: boolean;
}

/**
 * Quiet "Was fehlt noch" banner (WF6): lists missing Steckbrief fields with 1-click jumps to the
 * exact wizard step without ever blocking lessons or exercises.
 */
export function WasFehltNochBanner({ luecken, onKlaeren, kompakt = false }: WasFehltNochBannerProps) {
  if (luecken.length === 0) return null;
  const erste = luecken[0];

  if (kompakt) {
    return (
      <div className="cortex-luecken-banner kompakt" role="status" data-testid="was-fehlt-noch-banner">
        <span className="klein">
          <strong>Was fehlt noch ({luecken.length}):</strong> {luecken.map((l) => l.text).join(" · ")}
        </span>
        <button
          type="button"
          className="verweis klein"
          aria-label={`Jetzt ergänzen: ${erste.text}`}
          title={`Steckbrief bei Schritt ${erste.schritt} öffnen`}
          onClick={() => onKlaeren(erste.schritt)}
        >
          Jetzt ergänzen
        </button>
      </div>
    );
  }

  return (
    <section
      className="cortex-luecken-banner"
      aria-label="Was fehlt noch im Steckbrief"
      data-testid="was-fehlt-noch-banner"
    >
      <div className="cortex-luecken-kopf">
        <strong>Was fehlt noch ({luecken.length})</strong>
        <span className="klein gedaempft">Optional – du kannst trotzdem jederzeit lernen.</span>
      </div>
      <ul className="cortex-luecken-liste">
        {luecken.map((l) => (
          <li key={l.id}>
            <span className="klein">{l.text}</span>
            <button
              type="button"
              className="verweis klein"
              aria-label={`Jetzt klären: ${l.text}`}
              title={`Direkt zu Schritt ${l.schritt} springen`}
              onClick={() => onKlaeren(l.schritt)}
            >
              Jetzt klären
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
