import { useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { Zeile } from "../einstellungen/Zeile";
import type { BeispielDurchlaufId } from "./beispiele.daten";
import { BeispielTutorialDialog } from "./BeispielTutorialDialog";

/** Entry row inside Settings › About the app to launch either local university-physics tutorial in one click. */
export function BeispielTutorialEinstieg() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [offen, setOffen] = useState<BeispielDurchlaufId | null>(null);

  return (
    <>
      <Zeile
        name={t("Interaktives Beispiel-Tutorial", "Interactive example tutorial")}
        hilfe={t(
          "Anspruchsvolles Uni-Physik-Beispiel für Lektion und Übung — komplett lokal ohne KI und ohne Vault-Änderung.",
          "University physics walkthrough for lessons and exercises — completely local without AI or vault writes.",
        )}
      >
        <div className="beispiel-tutorial-einstieg-knoepfe">
          <button
            type="button"
            data-testid="tutorial-start-lektion"
            onClick={() => setOffen("lektion")}
          >
            {t("Lektion-Tutorial (Uni-Beispiel)", "Lesson tutorial (uni example)")}
          </button>
          <button
            type="button"
            data-testid="tutorial-start-uebung"
            onClick={() => setOffen("uebung")}
          >
            {t("Übung-Tutorial (Uni-Beispiel)", "Exercise tutorial (uni example)")}
          </button>
        </div>
      </Zeile>
      <BeispielTutorialDialog
        offen={offen !== null}
        initialDurchlauf={offen ?? "lektion"}
        onSchliessen={() => setOffen(null)}
      />
    </>
  );
}
