import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { Formeltext } from "../markdown/Formeltext";
import { uebungenWiederholen, type AlteAufgabe, type SteuerZiel } from "../steuerung/api";
import { useZielOeffnen } from "../steuerung/ziel";
import { useVault } from "../vault";

/** A lesson comes back as itself, a part of a sheet (`<sheet>#<nr>`) at its sheet in the subject. */
export function zielVon(a: AlteAufgabe): SteuerZiel {
  const [blatt, nr] = a.aufgabe.split("#");
  if (nr !== undefined && a.fach) return { art: "blatt", blatt, titel: a.titel, fach: a.fach, nr };
  return a.aufgabe.includes("#")
    ? { art: "thema", thema: a.thema, titel: a.titel }
    : { art: "lektion", lektion: a.aufgabe, titel: a.titel, thema: a.thema, schritt: null, aufgabe: true };
}

/**
 * "Übungen wiederholen" (0.8.5): for every due topic one old task, mixed and without chapter
 * names. What counts and in which order is the core's; this only shows and opens it. Calm: no
 * count of what is overdue, and nothing at all when nothing is due.
 */
export function UebungenWiederholen({ laden = uebungenWiederholen }: { laden?: () => Promise<AlteAufgabe[]> }) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const { vault } = useVault();
  const [liste, setListe] = useState<AlteAufgabe[]>([]);
  const { oeffne, fehler } = useZielOeffnen();

  useEffect(() => {
    let aktuell = true;
    // A convenience: if it cannot be read, "Heute" still works.
    laden().then(
      (l) => aktuell && setListe(l),
      () => {},
    );
    return () => {
      aktuell = false;
    };
  }, [vault.root, laden]);

  if (liste.length === 0) return null;
  return (
    <section className="home-uebungen" data-testid="uebungen-wiederholen" aria-label={t("Übungen wiederholen", "Review exercises")}>
      <h2 className="klein gedaempft">{t("Übungen wiederholen", "Review exercises")}</h2>
      <ul>
        {liste.map((a) => (
          <li key={a.aufgabe}>
            <button type="button" className="verweis" onClick={() => void oeffne(zielVon(a))}>
              <Formeltext text={a.titel} />
            </button>
            <span className="klein gedaempft"> {a.ganz ? t("ganz rechnen", "solve fully") : t("nur der Anfang", "just the start")}</span>
          </li>
        ))}
      </ul>
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
    </section>
  );
}
