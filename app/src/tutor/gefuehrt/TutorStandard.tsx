import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { GespeichertMarke, useGespeichert } from "../../einstellungen/gespeichert";
import { Zeile } from "../../einstellungen/Zeile";
import { tauriGefuehrtApi, type GefuehrtStand } from "./api";
import { aufwandText } from "./aufwand";
import { gemerkteWahl, merkeWahl } from "./wahl";

/**
 * Default effort of guided sessions on this device; each session can still pick its own. The
 * model is not here: it is `normal` of the connection (Settings › Verbindungen).
 */
export function TutorStandard() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
    <Zeile
      name={t("Aufwand", "Effort")}
      hilfe={t(
        "Wie gründlich der Tutor nachdenkt, bevor er antwortet. Gilt für neue Sitzungen auf diesem Gerät, beim Start kannst du es ändern.",
        "How thoroughly the tutor thinks before replying. Applies to new sessions on this device; you can change it when starting.",
      )}
    >
      <span className="zeile-knoepfe" data-testid="tutor-standard">
        <GespeichertMarke zeile="aufwand" />
        <select
          aria-label={t("Standard-Aufwand", "Default effort")}
          value={aufwand}
          onChange={(e) => {
            setAufwand(e.target.value);
            merkeWahl({ aufwand: e.target.value });
            melde("aufwand");
          }}
        >
          {stand.aufwaende.map((a) => (
            <option key={a} value={a}>
              {aufwandText(a, sprache)}
            </option>
          ))}
        </select>
      </span>
    </Zeile>
  );
}
