import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import type { AnsichtId } from "../layout/ansichten";
import { einfuehrungSchritte, type EinfuehrungModus } from "./rundgang.daten";
import { markiereEinfuehrungGesehen } from "./rundgang.speicher";
import "./rundgang.css";

export interface RundgangDialogProps {
  /** Whether the dialog is open. */
  offen: boolean;
  /** Called when the dialog is dismissed, skipped, finished, or navigated out of. */
  onSchliessen: () => void;
  /** Optional direct-jump handler to open the view featured in the current step. */
  onOeffneBereich?: (ansicht: AnsichtId) => void;
  /** Optional initial walkthrough mode when opened. Defaults to "rundgang". */
  initialModus?: EinfuehrungModus;
  /** Fallback focus target if the opener element was removed. */
  fallbackFokus?: () => HTMLElement | null;
}

export function RundgangDialog({
  offen,
  onSchliessen,
  onOeffneBereich,
  initialModus = "rundgang",
  fallbackFokus,
}: RundgangDialogProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [modus, setModus] = useState<EinfuehrungModus>(initialModus);
  const [schrittIndex, setSchrittIndex] = useState(0);
  const weiterRef = useRef<HTMLButtonElement>(null);
  const titelId = useId();

  useEffect(() => {
    if (!offen) return;
    setModus(initialModus);
    setSchrittIndex(0);
  }, [offen, initialModus]);

  if (!offen) return null;

  const schritte = einfuehrungSchritte(modus, sprache);
  const index = Math.min(schrittIndex, schritte.length - 1);
  const schritt = schritte[index];
  const istErster = index === 0;
  const istLetzter = index === schritte.length - 1;

  const schliesse = () => {
    markiereEinfuehrungGesehen(modus);
    onSchliessen();
  };

  const wechsleModus = (neu: EinfuehrungModus) => {
    if (neu === modus) return;
    setModus(neu);
    setSchrittIndex(0);
  };

  const oeffneBereich = () => {
    if (!schritt.ziel || !onOeffneBereich) return;
    markiereEinfuehrungGesehen(modus);
    onOeffneBereich(schritt.ziel);
    onSchliessen();
  };

  return (
    <Dialog
      className="rundgang-dialog"
      aria-labelledby={titelId}
      onSchliessen={schliesse}
      fokusAuf={weiterRef}
      fallbackFokus={fallbackFokus}
      portal
    >
      <div className="rundgang-kopf">
        <h2 id={titelId} className="rundgang-titel">
          {modus === "lektion"
            ? t("Lektion-Tutorial", "Lesson tutorial")
            : t("App-Rundgang", "App tour")}
        </h2>
        <button
          type="button"
          className="rundgang-zu"
          aria-label={t("Einführung schließen", "Close walkthrough")}
          onClick={schliesse}
        >
          {t("Schließen", "Close")}
        </button>
      </div>

      <div className="rundgang-leiste">
        <div className="auswahl" role="group" aria-label={t("Einführung wählen", "Choose walkthrough")}>
          <button
            type="button"
            aria-pressed={modus === "rundgang"}
            onClick={() => wechsleModus("rundgang")}
          >
            {t("App-Rundgang", "App tour")}
          </button>
          <button
            type="button"
            aria-pressed={modus === "lektion"}
            onClick={() => wechsleModus("lektion")}
          >
            {t("Lektion-Tutorial", "Lesson tutorial")}
          </button>
        </div>
        <span className="rundgang-schritt-stand" aria-live="polite">
          {`${index + 1} / ${schritte.length}`}
        </span>
      </div>

      <div className="rundgang-inhalt">
        <h3 className="rundgang-schritt-titel">{schritt.titel}</h3>
        <p className="rundgang-nutzen">{schritt.nutzen}</p>
        {schritt.beispiel && <p className="rundgang-beispiel">{schritt.beispiel}</p>}
        <ul className="rundgang-tipps">
          {schritt.tipps.map((tipp, i) => (
            <li key={`${schritt.id}-${i}`}>{tipp}</li>
          ))}
        </ul>
      </div>

      <div className="rundgang-fuss">
        <div className="rundgang-fuss-gruppe">
          <button type="button" className="verweis" onClick={schliesse}>
            {t("Überspringen", "Skip")}
          </button>
          {schritt.ziel && onOeffneBereich && (
            <button type="button" onClick={oeffneBereich}>
              {t("Bereich öffnen", "Open section")}
            </button>
          )}
        </div>
        <div className="rundgang-fuss-gruppe">
          <button
            type="button"
            disabled={istErster}
            onClick={() => setSchrittIndex((n) => Math.max(0, n - 1))}
          >
            {t("Zurück", "Back")}
          </button>
          <button
            ref={weiterRef}
            type="button"
            className="primaer"
            onClick={() => {
              if (istLetzter) schliesse();
              else setSchrittIndex((n) => Math.min(schritte.length - 1, n + 1));
            }}
          >
            {istLetzter ? t("Fertig", "Done") : t("Weiter", "Next")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
