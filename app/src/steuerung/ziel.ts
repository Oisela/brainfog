import { useCallback, useState } from "react";
import { gehirnSchrittOeffnen } from "../api";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { useNavigation } from "../layout/navigation";
import type { Stufe } from "../lernen/typen";
import { oeffneUebungEinstieg } from "../tutor/einstieg";
import type { SteuerZiel } from "./api";
import { gemischtQueue } from "./gemischt";

/** The word on the button; what lies behind it stands next to it. */
export function zielKnopf(z: SteuerZiel, sprache: AppSprache = leseAppSprache()): string {
  switch (z.art) {
    case "karten":
      return uebersetze(sprache, "Karten wiederholen", "Review cards");
    case "thema":
      return uebersetze(sprache, "Lernpfad öffnen", "Open learning path");
    case "lektion":
      return z.aufgabe
        ? uebersetze(sprache, "Aufgabe üben", "Practice problem")
        : z.schritt
          ? uebersetze(sprache, "Zum Schritt", "Go to step")
          : uebersetze(sprache, "Lektion öffnen", "Open lesson");
    case "blatt":
      return uebersetze(sprache, "Blatt öffnen", "Open sheet");
    case "probe":
      return uebersetze(sprache, "Probeprüfung", "Mock exam");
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
  const oeffneIntern = useCallback(
    async (z: SteuerZiel, stufe?: Stufe | null): Promise<boolean> => {
      setFehler(null);
      try {
        if (z.art === "lektion" && z.schritt && (await gehirnSchrittOeffnen(z.lektion, z.schritt, performance.now()))) {
          vorher?.();
          geheZu("lernen");
          return true;
        }
        vorher?.();
        if (z.art === "karten") geheZu("wiederholen");
        else if (z.art === "blatt") {
          void oeffneUebungEinstieg({
            titel: z.titel,
            fachId: z.fach,
            pruefung: z.blatt,
            nr: z.nr ?? undefined,
            geheZu,
          });
        } else if (z.art === "probe") oeffneFach({ fach: z.fach, reiter: "probe" });
        else if (z.art === "thema") lernpfad({ thema: z.thema, titel: z.titel, stufe: stufe ?? undefined });
        else
          lernpfad({
            thema: z.thema ?? "",
            titel: z.titel,
            lektion: z.lektion,
            stufe: stufe ?? undefined,
            ...(z.aufgabe ? { uebung: true } : {}),
          });
      } catch (e) {
        setFehler(String(e));
      }
      return false;
    },
    [geheZu, lernpfad, oeffneFach, vorher],
  );

  const oeffne = useCallback(
    async (z: SteuerZiel, stufe?: Stufe | null): Promise<boolean> => {
      gemischtQueue.leere();
      return oeffneIntern(z, stufe);
    },
    [oeffneIntern],
  );

  const oeffneGemischt = useCallback(
    async (ziele: readonly SteuerZiel[], stufe?: Stufe | null): Promise<boolean> => {
      const erste = gemischtQueue.starte(ziele);
      if (!erste) return false;
      return oeffneIntern(erste, stufe);
    },
    [oeffneIntern],
  );

  const weiterGemischt = useCallback(
    async (stufe?: Stufe | null): Promise<boolean> => {
      const naechste = gemischtQueue.vorruecken();
      if (!naechste) return false;
      return oeffneIntern(naechste, stufe);
    },
    [oeffneIntern],
  );

  return { oeffne, oeffneGemischt, weiterGemischt, fehler };
}
