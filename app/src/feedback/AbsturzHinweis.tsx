import { useEffect, useState } from "react";
import { absturzBefund, absturzQuittieren, type AbsturzBefund } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fordereFeedbackAn } from "./anfrage";
import "./feedback.css";

export interface AbsturzApi {
  befund: () => Promise<AbsturzBefund | null>;
  quittieren: () => Promise<void>;
}

const tauriAbsturzApi: AbsturzApi = {
  befund: absturzBefund,
  quittieren: absturzQuittieren,
};

/**
 * Calm, dismissible banner at the top of the window when Brainfog detects that the previous
 * run ended unexpectedly (leftover `.lern/lauf-marker.json` or new `panics.log`, CR2632).
 */
export function AbsturzHinweis({ api = tauriAbsturzApi }: { api?: AbsturzApi }) {
  const [sprache] = useAppSprache();
  const [befund, setBefund] = useState<AbsturzBefund | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    let lebt = true;
    void api
      .befund()
      .then((b) => {
        if (lebt) setBefund(b);
      })
      .catch(() => {
        if (lebt) setBefund(null);
      });
    return () => {
      lebt = false;
    };
  }, [api]);

  if (!befund) return null;

  function meldeAbsturz() {
    if (!befund) return;
    fordereFeedbackAn({
      art: "fehler",
      text: uebersetze(
        sprache,
        "Brainfog wurde beim letzten Mal unerwartet beendet.",
        "Brainfog closed unexpectedly last time.",
      ),
      mitLog: true,
      absturzDiagnose: befund.diagnose_markdown,
      onGesendet: () => {
        void api.quittieren().catch(() => {});
        setBefund(null);
      },
    });
  }

  async function ignorieren() {
    setLaeuft(true);
    try {
      await api.quittieren().catch(() => {});
      setBefund(null);
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <aside
      className="absturz-hinweis"
      role="status"
      aria-label={uebersetze(sprache, "Hinweis zu unerwartetem Beenden", "Unexpected exit notice")}
      data-testid="absturz-hinweis"
    >
      <div className="absturz-hinweis-text">
        <strong>
          {uebersetze(
            sprache,
            "Brainfog wurde beim letzten Mal unerwartet beendet — als Feedback melden?",
            "Brainfog closed unexpectedly last time — report as feedback?",
          )}
        </strong>
        {befund.breadcrumb && befund.breadcrumb !== "start" && (
          <span className="klein gedaempft">
            {uebersetze(sprache, "Letzter Schritt", "Last step")}: {befund.breadcrumb}
          </span>
        )}
      </div>
      <div className="absturz-hinweis-aktionen">
        <button type="button" disabled={laeuft} onClick={meldeAbsturz}>
          {uebersetze(sprache, "Absturz als Feedback melden", "Report crash as feedback")}
        </button>
        <button type="button" className="verweis" disabled={laeuft} onClick={() => void ignorieren()}>
          {uebersetze(sprache, "Ignorieren", "Ignore")}
        </button>
      </div>
    </aside>
  );
}
