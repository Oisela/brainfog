import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { useEntwicklerModus } from "./entwickler";

/**
 * Settings section for the device-local `Entwickler` switch (default OFF).
 * When disabled, normal users see 0% of the 2-way developer feedback UI.
 */
export function EntwicklerEinstellung() {
  const [an, setzeAn] = useEntwicklerModus();
  return (
    <section id="e-entwickler" aria-labelledby="h-entwickler">
      <h2 id="h-entwickler">Entwickler</h2>
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name="Entwickler"
            text="Standardmäßig aus. Aktiviert am Feedback-Knopf die 2-Wege-Thread-Ansicht mit sicheren A/B/C-Vorschauen, 1-Klick-Antworten und Anti-Nerv-Badge. Gilt nur für dieses Gerät."
          >
            <span className="einstellung-name">Entwickler</span>
          </Hilfe>
          <span className="einstellung-beschreibung">
            2-Wege-Feedback-Threads und isolierte A/B/C-Vorschauen am Feedback-Knopf anzeigen.
          </span>
        </div>
        <div className="einstellung-wert">
          <Schalter
            an={an}
            onWechsel={setzeAn}
            title="Entwicklermodus für 2-Wege-Feedback ein- oder ausschalten"
          >
            Entwickler
          </Schalter>
        </div>
      </div>
    </section>
  );
}
