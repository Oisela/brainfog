import { useSyncExternalStore } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { tempo, TEMPO } from "./tempo";

/** The tempo of the whiteboard, from half to double (entwuerfe/v0.6/formeln). */
export function TempoRegler() {
  const [sprache] = useAppSprache();
  const wert = useSyncExternalStore(tempo.abonniere, tempo.wert);
  return (
    <label className="tempo-regler gedaempft">
      {uebersetze(sprache, "Tempo", "Speed")}
      <input type="range" min={TEMPO.min} max={TEMPO.max} step={TEMPO.schritt} value={wert} onChange={(e) => tempo.setze(Number(e.target.value))} />
      <output>{sprache === "en" ? `${wert}×` : `${String(wert).replace(".", ",")}×`}</output>
    </label>
  );
}
