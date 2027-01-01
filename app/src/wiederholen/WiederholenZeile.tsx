import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useNavigation } from "../layout/navigation";
import { useVault } from "../vault";
import { tauriWiederholenApi, type Wiederholen, type WiederholenApi } from "./api";
import "./wiederholen.css";

interface Props {
  api?: WiederholenApi;
}

/** A calm alternative on "Heute": the time it takes, never how much is overdue. */
export function WiederholenZeile({ api = tauriWiederholenApi }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { vault } = useVault();
  const { geheZu } = useNavigation();
  const [runde, setRunde] = useState<Wiederholen | null>(null);

  useEffect(() => {
    let aktuell = true;
    // A convenience: if the cards cannot be read, "Heute" still works.
    api
      .heute()
      .then((r) => aktuell && setRunde(r))
      .catch(() => {});
    return () => {
      aktuell = false;
    };
  }, [vault.root, api]);

  if (!runde || runde.karten.length === 0) return null;
  return (
    <p className="wiederholen-zeile klein" data-testid="wiederholen-zeile">
      <button className="verweis" onClick={() => geheZu("wiederholen")}>
        {t(`Wiederholen · ca. ${runde.minuten} Min.`, `Review · ~${runde.minuten} min`)}
      </button>
      {runde.rueckstand && (
        <span className="gedaempft">
          {t(" Der Rest verteilt sich auf die nächsten Tage.", " The rest is spread over the next few days.")}
        </span>
      )}
    </p>
  );
}
