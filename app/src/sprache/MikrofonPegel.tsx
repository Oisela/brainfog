import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { hashFuer } from "../einstellungen/seiten";
import { useMikrofonPegel } from "./pegel";
import "./sprache.css";

/**
 * A small level bar for a microphone that records (MP1): you see that sound arrives. When none
 * comes for about three seconds, a notice says so and leads to the choice of the device.
 */
export function MikrofonPegel({
  aktiv = true,
  stummErlaubt = false,
  nurBisErstenTon = false,
  lies,
}: {
  aktiv?: boolean;
  stummErlaubt?: boolean;
  nurBisErstenTon?: boolean;
  lies?: () => Promise<number>;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { pegel, keinTon } = useMikrofonPegel(aktiv, lies, Date.now, stummErlaubt, nurBisErstenTon);
  if (!aktiv) return null;
  const prozent = Math.round(Math.min(1, pegel) * 100);
  return (
    <>
      <span
        className="pegel pegel-klein"
        role="meter"
        aria-label={tr("Mikrofonpegel", "Microphone level")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={prozent}
        data-testid="mikrofon-pegel"
      >
        <span className="pegel-fuellung" style={{ width: `${prozent}%` }} />
      </span>
      {keinTon && (
        <span className="klein fehler" role="alert" data-testid="kein-ton">
          {tr("Mikrofon liefert keinen Ton.", "Microphone has no audio input.")}{" "}
          <a className="verweis" href={hashFuer("tutor")}>
            {tr("Zur Gerätewahl", "Choose device")}
          </a>
        </span>
      )}
    </>
  );
}
