import { useSyncExternalStore } from "react";
import { tempo, TEMPO } from "./tempo";

/** The tempo of the whiteboard, from half to double (entwuerfe/v0.6/formeln). */
export function TempoRegler() {
  const wert = useSyncExternalStore(tempo.abonniere, tempo.wert);
  return (
    <label className="tempo-regler gedaempft">
      Tempo
      <input type="range" min={TEMPO.min} max={TEMPO.max} step={TEMPO.schritt} value={wert} onChange={(e) => tempo.setze(Number(e.target.value))} />
      <output>{String(wert).replace(".", ",")}×</output>
    </label>
  );
}
