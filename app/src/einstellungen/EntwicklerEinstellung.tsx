import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { uebersetze, useAppSprache } from "./appSprache";
import { useEntwicklerModus } from "./entwickler";

/**
 * Settings section for the device-local `Entwickler` switch (default OFF).
 * When disabled, normal users see 0% of the 2-way developer feedback UI.
 */
export function EntwicklerEinstellung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [an, setzeAn] = useEntwicklerModus();
  const titel = t("Entwickler", "Developer");
  return (
    <section id="e-entwickler" aria-labelledby="h-entwickler">
      <h2 id="h-entwickler">{titel}</h2>
      <div className="einstellung">
        <div className="einstellung-text">
          <Hilfe
            name={titel}
            text={t(
              "Standardmäßig aus. Aktiviert am Feedback-Knopf die 2-Wege-Thread-Ansicht mit sicheren A/B/C-Vorschauen, 1-Klick-Antworten und Anti-Nerv-Badge. Gilt nur für dieses Gerät.",
              "Off by default. Enables the 2-way thread view on the feedback button with safe A/B/C previews, 1-click replies, and quiet badges. Applies only to this device.",
            )}
          >
            <span className="einstellung-name">{titel}</span>
          </Hilfe>
          <span className="einstellung-beschreibung">
            {t(
              "2-Wege-Feedback-Threads und isolierte A/B/C-Vorschauen am Feedback-Knopf anzeigen.",
              "Show 2-way feedback threads and isolated A/B/C previews on the feedback button.",
            )}
          </span>
        </div>
        <div className="einstellung-wert">
          <Schalter
            an={an}
            onWechsel={setzeAn}
            title={t(
              "Entwicklermodus für 2-Wege-Feedback ein- oder ausschalten",
              "Toggle developer mode for 2-way feedback",
            )}
          >
            {titel}
          </Schalter>
        </div>
      </div>
    </section>
  );
}
