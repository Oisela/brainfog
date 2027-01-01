import { useEffect, useState } from "react";
import type { BildVerdeckung } from "../../../typen/BildVerdeckung";
import { useBildUrl } from "../bild/Abbildung";
import { dateiname } from "../bild/bild";
import { bildKlasse } from "../bild/BildDialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { Markdown } from "../markdown/Markdown";
import { abfrageMasken } from "./bildVerdeckung";

interface Props {
  verdeckung: BildVerdeckung;
  aufgedeckt: boolean;
}

/**
 * Renders an image occlusion card: the picture with normalized rectangle masks on top.
 * Before reveal, the active target mask is highlighted and other masks stay covered (or act as
 * context via "Nur Ziel verdecken"); on reveal all masks lift and solutions appear below.
 */
export function BildVerdeckungAnsicht({ verdeckung, aufgedeckt }: Props) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const lage = useBildUrl(verdeckung.bild_pfad);
  const [aktivId, setAktivId] = useState<string>(() => verdeckung.felder[0]?.id ?? "");
  const [nurAktives, setNurAktives] = useState(false);

  useEffect(() => {
    setAktivId(verdeckung.felder[0]?.id ?? "");
  }, [verdeckung]);

  const aktuellesZiel = verdeckung.felder.some((f) => f.id === aktivId)
    ? aktivId
    : (verdeckung.felder[0]?.id ?? "");
  const masken = abfrageMasken(verdeckung, aktuellesZiel, nurAktives, aufgedeckt);
  const zustandVon = new Map(masken.map((m) => [m.id, m.zustand]));
  const zielFeld = verdeckung.felder.find((f) => f.id === aktuellesZiel);
  const name = dateiname(verdeckung.bild_pfad);

  return (
    <div className="bild-verdeckung" data-testid="bild-verdeckung">
      {verdeckung.felder.length > 1 && !aufgedeckt && (
        <div className="bild-verdeckung-kopf">
          <button
            type="button"
            className="bild-verdeckung-modus"
            aria-pressed={nurAktives}
            onClick={() => setNurAktives((n) => !n)}
          >
            {t("Nur Ziel verdecken", "Hide target only")}
          </button>
        </div>
      )}

      {lage.art === "da" ? (
        <div className="bild-verdeckung-flaeche">
          <img
            className={`bild-verdeckung-bild ${bildKlasse(verdeckung.bild_pfad)}`}
            src={lage.url}
            alt={t(`Verdecktes Bild: ${name}`, `Occluded image: ${name}`)}
            draggable={false}
          />
          {verdeckung.felder.map((f, i) => {
            const zustand = zustandVon.get(f.id) ?? "verdeckt";
            const istZiel = f.id === aktuellesZiel;
            const label =
              zustand === "ziel"
                ? t(`Gesuchtes verdecktes Feld ${i + 1}`, `Target hidden field ${i + 1}`)
                : zustand === "verdeckt"
                  ? t(`Verdecktes Feld ${i + 1}`, `Hidden field ${i + 1}`)
                  : t(`Aufgedecktes Feld ${i + 1}: ${f.loesung}`, `Revealed field ${i + 1}: ${f.loesung}`);
            return (
              <button
                key={f.id}
                type="button"
                className={`bild-verdeckung-maske maske-${zustand}${istZiel ? " ist-ziel" : ""}`}
                data-testid={`verdeck-maske-${f.id}`}
                data-zustand={zustand}
                aria-label={label}
                aria-pressed={!aufgedeckt ? istZiel : undefined}
                disabled={aufgedeckt || verdeckung.felder.length <= 1}
                onClick={() => !aufgedeckt && setAktivId(f.id)}
                style={{
                  left: `${f.x * 100}%`,
                  top: `${f.y * 100}%`,
                  width: `${f.breite * 100}%`,
                  height: `${f.hoehe * 100}%`,
                }}
              >
                {zustand === "ziel" && (
                  <span className="bild-verdeckung-zeichen" aria-hidden="true">
                    ?
                  </span>
                )}
                {zustand === "verdeckt" && (
                  <span className="bild-verdeckung-zeichen" aria-hidden="true">
                    {i + 1}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : lage.art === "laedt" ? (
        <div className="abbildung-platz gedaempft">{t("Bild lädt …", "Loading image …")}</div>
      ) : (
        <div className="abbildung-platz abbildung-fehlt gedaempft" data-testid="bild-verdeckung-fehlt">
          {t("Bild fehlt:", "Missing image:")} <code>{name}</code>
        </div>
      )}

      {!aufgedeckt && zielFeld?.hinweis && (
        <p className="gedaempft klein" data-testid="verdeck-hinweis">
          {t("Hinweis:", "Hint:")} {zielFeld.hinweis}
        </p>
      )}

      {aufgedeckt && (
        <ul className="bild-verdeckung-loesungen" data-testid="verdeck-loesungen">
          {verdeckung.felder.map((f, i) => (
            <li key={f.id} className={f.id === aktuellesZiel ? "ist-ziel" : undefined}>
              <span className="bild-verdeckung-nr">{i + 1}</span>
              <div className="bild-verdeckung-text">
                <Markdown text={f.loesung} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
