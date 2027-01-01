import { uebersetze, useAppSprache } from "../einstellungen/appSprache";

export type LiveSyncBannerProps =
  | {
      art: "hinweis";
      onSchliessen: () => void;
    }
  | {
      art: "konflikt";
      onEigene: () => void;
      onAndere: () => void;
      onBeide: () => void;
    };

/**
 * Compact banner above the note editor for concurrent edits across devices:
 * either a dismissible auto-merge notice or a three-way conflict prompt.
 */
export function LiveSyncBanner(props: LiveSyncBannerProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);

  if (props.art === "hinweis") {
    return (
      <div className="notiz-live-sync notiz-live-sync-hinweis" role="status" data-testid="notiz-live-sync-hinweis">
        <p className="klein">
          {tr(
            "Änderungen von anderem Gerät automatisch zusammengeführt",
            "Merged updates from another device",
          )}
        </p>
        <button
          type="button"
          className="klein"
          data-testid="notiz-live-sync-schliessen"
          onClick={props.onSchliessen}
        >
          {tr("Schließen", "Dismiss")}
        </button>
      </div>
    );
  }

  return (
    <div className="notiz-konflikt" role="alert" data-testid="notiz-konflikt">
      <p className="klein">
        {tr(
          "Diese Notiz wurde auf einem anderen Gerät gleichzeitig geändert",
          "This note was modified on another device at the same time",
        )}
      </p>
      <div className="notiz-konflikt-aktionen">
        <button type="button" data-testid="notiz-konflikt-eigene" onClick={props.onEigene}>
          {tr("Meine Fassung behalten", "Keep my version")}
        </button>
        <button type="button" data-testid="notiz-konflikt-andere" onClick={props.onAndere}>
          {tr("Andere Fassung übernehmen", "Use other version")}
        </button>
        <button type="button" data-testid="notiz-konflikt-beide" onClick={props.onBeide}>
          {tr("Beide behalten (untereinander)", "Keep both (stacked)")}
        </button>
      </div>
    </div>
  );
}
