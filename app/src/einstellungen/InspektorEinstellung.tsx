import { useState } from "react";
import { Schalter } from "../design/Schalter";
import { glassboxOeffnen } from "../glassbox/api";
import {
  setzeGlasboxAutoFeedback,
  setzeInspektorAktiv,
  useGlasboxAutoFeedback,
  useInspektorAktiv,
} from "../inspektor/aktiv";
import { InspektorPanel } from "../inspektor/InspektorPanel";
import { uebersetze, useAppSprache } from "./appSprache";
import { fehlerText } from "./meldungen";
import { Zeile } from "./Zeile";

export {
  ENTWICKLER_INSPEKTOR_KEY,
  GLASBOX_AUTO_FEEDBACK_KEY,
  leseGlasboxAutoFeedback,
  leseInspektorAktiv,
} from "../inspektor/aktiv";

/**
 * Opt-in settings switch for the developer inspector (default: OFF).
 * The inspector panel is only mounted and reachable while enabled.
 */
export function InspektorEinstellung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const aktiv = useInspektorAktiv();
  const autoFeedback = useGlasboxAutoFeedback();
  const [fehler, setFehler] = useState<string | null>(null);
  const titel = t("Entwickler-Inspektor", "Developer inspector");
  const autoTitel = t("Automatisches Technik-Feedback", "Automatic technical feedback");

  return (
    <section id="e-inspektor" aria-labelledby="h-inspektor">
      <h2 id="h-inspektor">{titel}</h2>
      <Zeile
        name={titel}
        hilfe={t(
          "Standardmäßig aus. Wenn aktiv, öffnet sich ein schreibgeschütztes Diagnose-Panel mit Live-Trace (Ringpuffer max. 500 Einträge), DB-/Speicher-Kennzahlen und anonymisiertem 1-Klick-Export.",
          "Off by default. When enabled, opens a read-only diagnostics panel with live trace (ring buffer max 500 entries), DB/storage metrics, and anonymized 1-click export.",
        )}
      >
        <Schalter an={aktiv} onWechsel={setzeInspektorAktiv}>
          {titel}
        </Schalter>
      </Zeile>
      {aktiv && (
        <Zeile
          name={t("Glasbox", "Glass box")}
          hilfe={t(
            "Eigenes Fenster, nur lesend: was bei jedem aufgezeichneten KI-Aufruf wirklich gesendet wurde. Auch über das Zeichen in der Kopfzeile.",
            "A separate read-only window: what was really sent with each recorded AI call. Also from the sign in the header.",
          )}
        >
          <button
            type="button"
            onClick={() => {
              setFehler(null);
              glassboxOeffnen().catch((e) => setFehler(fehlerText(e, sprache)));
            }}
          >
            {t("Glasbox öffnen", "Open glass box")}
          </button>
        </Zeile>
      )}
      {aktiv && (
        <Zeile
          name={autoTitel}
          hilfe={t(
            "Legt bei klaren Glasbox-Pannen (z. B. Drops, Präfix-Bruch, G5 verworfen, Dauer > 30 s) automatisch ein anonymisiertes Technik-Feedback an — höchstens 1× pro Tag je Muster und Version.",
            "Automatically saves an anonymized technical feedback entry on clear Glassbox anomalies (e.g. drops, prefix break, G5 rejected, duration > 30 s) — at most once per day per pattern and version.",
          )}
        >
          <Schalter an={autoFeedback} onWechsel={setzeGlasboxAutoFeedback}>
            {autoTitel}
          </Schalter>
        </Zeile>
      )}
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      {aktiv && <InspektorPanel />}
    </section>
  );
}
