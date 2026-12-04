import { useEffect, useState } from "react";
import { GespeichertMarke, useGespeichert } from "../../einstellungen/gespeichert";
import { Zeile } from "../../einstellungen/Zeile";
import { tauriGefuehrtApi, type GefuehrtStand } from "./api";
import { AUFWAND_TEXT } from "./aufwand";
import { gemerkteWahl, merkeWahl } from "./wahl";

/**
 * Default effort of guided sessions on this device; each session can still pick its own. The
 * model is not here: it is `normal` of the connection (Settings › Verbindungen).
 */
export function TutorStandard() {
  const [stand, setStand] = useState<GefuehrtStand | null>(null);
  const [aufwand, setAufwand] = useState<string | null>(null);
  const { melde } = useGespeichert();

  useEffect(() => {
    let aktiv = true;
    tauriGefuehrtApi.stand().then(
      (s) => {
        if (!aktiv) return;
        setStand(s);
        setAufwand(gemerkteWahl(s).aufwand);
      },
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, []);

  if (!stand || !aufwand) return null;

  return (
    <Zeile name="Aufwand" hilfe="Wie gründlich der Tutor nachdenkt, bevor er antwortet. Gilt für neue Sitzungen auf diesem Gerät, beim Start kannst du es ändern.">
      <span className="zeile-knoepfe" data-testid="tutor-standard">
        <GespeichertMarke zeile="aufwand" />
        <select
          aria-label="Standard-Aufwand"
          value={aufwand}
          onChange={(e) => {
            setAufwand(e.target.value);
            merkeWahl({ aufwand: e.target.value });
            melde("aufwand");
          }}
        >
          {stand.aufwaende.map((a) => (
            <option key={a} value={a}>
              {AUFWAND_TEXT[a] ?? a}
            </option>
          ))}
        </select>
      </span>
    </Zeile>
  );
}
