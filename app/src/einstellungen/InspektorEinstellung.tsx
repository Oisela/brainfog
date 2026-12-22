import { useState } from "react";
import { Schalter } from "../design/Schalter";
import { InspektorPanel } from "../inspektor/InspektorPanel";
import { lies, schreib } from "./speicher";
import { Zeile } from "./Zeile";

export const ENTWICKLER_INSPEKTOR_KEY = "lern.entwicklerInspektor";

/** Reads whether the developer inspector is enabled (strictly off by default). */
export function leseInspektorAktiv(): boolean {
  return lies(ENTWICKLER_INSPEKTOR_KEY) === "1";
}

/**
 * Opt-in settings switch for the developer inspector (default: OFF).
 * The inspector panel is only mounted and reachable while enabled.
 */
export function InspektorEinstellung() {
  const [aktiv, setAktiv] = useState<boolean>(leseInspektorAktiv);

  function wechseln(an: boolean) {
    setAktiv(an);
    schreib(ENTWICKLER_INSPEKTOR_KEY, an ? "1" : "0");
  }

  return (
    <section id="e-inspektor" aria-labelledby="h-inspektor">
      <h2 id="h-inspektor">Entwickler-Inspektor</h2>
      <Zeile
        name="Entwickler-Inspektor"
        hilfe="Standardmäßig aus. Wenn aktiv, öffnet sich ein schreibgeschütztes Diagnose-Panel mit Live-Trace (Ringpuffer max. 500 Einträge), DB-/Speicher-Kennzahlen und anonymisiertem 1-Klick-Export."
      >
        <Schalter an={aktiv} onWechsel={wechseln}>
          Entwickler-Inspektor
        </Schalter>
      </Zeile>
      {aktiv && <InspektorPanel />}
    </section>
  );
}
