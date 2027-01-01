import { useEffect, useState, useSyncExternalStore } from "react";
import { Text } from "../../brett/karten";
import { usePlanStand } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import type { Plaetze } from "../../design/steckplatz";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { sendeAnTutor } from "../anfrage";
import {
  auswertenNachricht,
  freiVorwissenCheck,
  ohneCheckNachricht,
  type CheckAuswahl,
} from "./vorwissenCheck.logik";
import "./vorwissen-check.css";

const LEERE_WAHL: CheckAuswahl = {
  stichprobe: undefined,
  grundlagen: [undefined, undefined],
};

/**
 * Compact, voluntary 2-part prior-knowledge check in the "oben" slot of the tutor bar (Weg A,
 * Karte 3523): 1 spot check against overconfidence (when the brain reports a prerequisite as solid)
 * + 2 concrete prerequisites for the new topic. Never shown during prepared lessons.
 */
export function VorwissenCheckImTutor({ ansicht }: Plaetze["oben"]) {
  const [sprache] = useAppSprache();
  const check = useSyncExternalStore(
    freiVorwissenCheck.abonniere,
    freiVorwissenCheck.zustand,
    freiVorwissenCheck.zustand,
  );
  const brett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand);
  const brettId = ansicht === "tutor" ? (brett?.brett ?? null) : null;
  const plan = usePlanStand(brettId);
  const [eingeklappt, setEingeklappt] = useState(false);
  const [wahl, setWahl] = useState<CheckAuswahl>(LEERE_WAHL);

  useEffect(() => {
    setEingeklappt(false);
    setWahl(LEERE_WAHL);
  }, [check]);

  // Never show the free-tutor check while a prepared lesson is running.
  if (!check || (plan && !plan.fertig)) return null;

  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const hatStichprobe = Boolean(check.stichprobe);

  const waehleGrundlage = (idx: 0 | 1, wert: number | "auffrischen") => {
    setWahl((prev) => {
      const next: [number | "auffrischen" | undefined, number | "auffrischen" | undefined] = [
        prev.grundlagen[0],
        prev.grundlagen[1],
      ];
      next[idx] = wert;
      return { ...prev, grundlagen: next };
    });
  };

  const auswerten = () => {
    const text = auswertenNachricht(check, wahl, sprache);
    freiVorwissenCheck.schliesse();
    sendeAnTutor({ aktion: "weiter", text });
  };

  const ohneCheck = () => {
    const text = ohneCheckNachricht(check.thema, sprache);
    freiVorwissenCheck.schliesse();
    sendeAnTutor({ aktion: "weiter", text });
  };

  return (
    <section
      className={`vw-check${eingeklappt ? " zu" : ""}`}
      aria-label={t(`Vorwissen-Check: ${check.thema}`, `Prior-knowledge check: ${check.thema}`)}
      data-testid="frei-vorwissen-check"
    >
      <button
        type="button"
        className="vw-check-kopf"
        aria-expanded={!eingeklappt}
        onClick={() => setEingeklappt((v) => !v)}
      >
        <span className="vw-check-titel">
          <span className="vw-check-punkt" aria-hidden="true" />
          <span>{t("Vorwissen-Check", "Prior-knowledge check")}</span>
          <span className="vw-check-thema">· {check.thema}</span>
        </span>
        <span className="vw-check-pfeil" aria-hidden="true">
          {eingeklappt ? "▸" : "▾"}
        </span>
      </button>
      {!eingeklappt && (
        <div className="vw-check-koerper">
          <div className={`vw-check-raster${hatStichprobe ? "" : " einstufig"}`}>
            {check.stichprobe && (
              <div className="vw-check-block" data-testid="vw-check-stichprobe">
                <p className="vw-check-spaltenkopf">
                  <strong>{t("Stichprobe", "Spot check")}</strong>
                  <span>{check.stichprobe.konzept}</span>
                </p>
                <p className="vw-check-untertitel">
                  {t(
                    "Gehirn meldet „sitzt“ — kurz im Transfer prüfen",
                    "Brain reports “solid” — quick transfer check",
                  )}
                </p>
                <p className="vw-check-frage">
                  <Text text={check.stichprobe.frage} />
                </p>
                <div className="vw-check-chips" role="group" aria-label={check.stichprobe.konzept}>
                  {check.stichprobe.optionen.map((opt, i) => (
                    <button
                      key={i}
                      type="button"
                      className={`vw-check-chip${wahl.stichprobe === i ? " aktiv" : ""}`}
                      aria-pressed={wahl.stichprobe === i}
                      onClick={() => setWahl((prev) => ({ ...prev, stichprobe: i }))}
                    >
                      <Text text={opt} />
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`vw-check-chip ehrlich${wahl.stichprobe === "unsicher" ? " aktiv" : ""}`}
                    aria-pressed={wahl.stichprobe === "unsicher"}
                    onClick={() => setWahl((prev) => ({ ...prev, stichprobe: "unsicher" }))}
                  >
                    {t("Gerade unsicher", "Unsure right now")}
                  </button>
                </div>
              </div>
            )}
            <div className="vw-check-block" data-testid="vw-check-grundlagen">
              <p className="vw-check-spaltenkopf">
                <strong>{t("2 Grundvoraussetzungen", "2 prerequisites")}</strong>
              </p>
              <div className="vw-check-liste">
                {check.grundlagen.map((g, rawIdx) => {
                  const idx = rawIdx as 0 | 1;
                  const akt = wahl.grundlagen[idx];
                  return (
                    <div key={g.konzept} className="vw-check-eintrag" data-testid={`vw-check-grundlage-${idx}`}>
                      <p className="vw-check-frage">
                        <strong className="vw-check-konzept">{g.konzept}:</strong> <Text text={g.frage} />
                      </p>
                      <div className="vw-check-chips" role="group" aria-label={g.konzept}>
                        {g.optionen.map((opt, i) => (
                          <button
                            key={i}
                            type="button"
                            className={`vw-check-chip${akt === i ? " aktiv" : ""}`}
                            aria-pressed={akt === i}
                            onClick={() => waehleGrundlage(idx, i)}
                          >
                            <Text text={opt} />
                          </button>
                        ))}
                        <button
                          type="button"
                          className={`vw-check-chip ehrlich${akt === "auffrischen" ? " aktiv" : ""}`}
                          aria-pressed={akt === "auffrischen"}
                          onClick={() => waehleGrundlage(idx, "auffrischen")}
                        >
                          {t("Kurz auffrischen", "Quick refresher")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          <div className="vw-check-aktionen">
            <button
              type="button"
              className="primaer vw-check-primaer"
              data-testid="vw-check-auswerten"
              onClick={auswerten}
            >
              {t("Auswerten & passend starten", "Check & start right")}
            </button>
            <button
              type="button"
              className="vw-check-leise"
              data-testid="vw-check-ohne"
              onClick={ohneCheck}
            >
              {t("Ohne Check direkt loslegen", "Start without check")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
