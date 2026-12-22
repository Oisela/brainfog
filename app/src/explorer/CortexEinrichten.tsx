import { SteckbriefAssistent } from "../cortex/SteckbriefAssistent";
import { Dialog } from "../design/Dialog";
import type { ExplorerApi } from "./api";
import "../brett/abschluss.css";
import "../cortex/fach.css";
import "./cortex-einrichten.css";

/**
 * Explorer entry point ("Als Cortex einrichten"): wraps the unified 5-step WF6
 * `SteckbriefAssistent` in a modal dialog while keeping the existing `CortexEinrichten` export
 * and prop contract intact.
 */
export function CortexEinrichten({
  api,
  vault,
  ordner,
  onZu,
  onFertig,
}: {
  api: ExplorerApi;
  vault: string;
  ordner: string;
  onZu: () => void;
  onFertig: () => void;
}) {
  return (
    <Dialog className="lektion-fenster ende steckbrief-dialog" label={`Cortex einrichten: ${ordner}`} onSchliessen={onZu} portal>
      <SteckbriefAssistent
        api={api}
        vault={vault}
        ordner={ordner}
        onSchliessen={onZu}
        onFertig={() => onFertig()}
      />
    </Dialog>
  );
}
