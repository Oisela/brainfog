import { useState } from "react";
import { gehirnSchrittOeffnen } from "../api";
import { useNavigation } from "../layout/navigation";
import type { Stufe } from "../lernen/typen";
import type { SteuerZiel } from "./api";

/** The word on the button; what lies behind it stands next to it. */
export function zielKnopf(z: SteuerZiel): string {
  switch (z.art) {
    case "karten":
      return "Karten wiederholen";
    case "thema":
      return "Lernpfad öffnen";
    case "lektion":
      return z.aufgabe ? "Aufgabe üben" : z.schritt ? "Zum Schritt" : "Lektion öffnen";
    case "blatt":
      return "Blatt öffnen";
    case "probe":
      return "Probeprüfung";
  }
}

/** The name of the target; the round of cards has none. */
export function zielName(z: SteuerZiel): string | null {
  return z.art === "karten" ? null : z.titel;
}

/**
 * Goes where a recommendation leads. A step opens right away, unless a lesson is running: then
 * "Lernen" shows that one or asks before ending it, as everywhere else. `stufe` comes from the
 * progress log: with it a lesson starts at once, at that level and never at a lower one.
 */
export function useZielOeffnen(vorher?: () => void) {
  const { lernpfad, geheZu, oeffneFach } = useNavigation();
  const [fehler, setFehler] = useState<string | null>(null);

  /** `true` if a new lesson session was opened at the step (and "Lernen" has to read it). */
  async function oeffne(z: SteuerZiel, stufe?: Stufe | null): Promise<boolean> {
    setFehler(null);
    try {
      if (z.art === "lektion" && z.schritt && (await gehirnSchrittOeffnen(z.lektion, z.schritt, performance.now()))) {
        vorher?.();
        geheZu("lernen");
        return true;
      }
      vorher?.();
      if (z.art === "karten") geheZu("wiederholen");
      else if (z.art === "blatt") oeffneFach({ fach: z.fach, reiter: "aufgaben", blatt: z.blatt, ...(z.nr ? { nr: z.nr } : {}) });
      else if (z.art === "probe") oeffneFach({ fach: z.fach, reiter: "probe" });
      else if (z.art === "thema") lernpfad({ thema: z.thema, titel: z.titel, stufe: stufe ?? undefined });
      else lernpfad({ thema: z.thema ?? "", titel: z.titel, lektion: z.lektion, stufe: stufe ?? undefined });
    } catch (e) {
      setFehler(String(e));
    }
    return false;
  }

  return { oeffne, fehler };
}
