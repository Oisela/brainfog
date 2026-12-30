import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { Zeile } from "../einstellungen/Zeile";
import { gemerkterGespraechsweg } from "../sprache/live";
import { freiSteuerung } from "./frei/steuerung";
import { AUFWAENDE, AUFWAND_AUTO, aufwandText, FREI_AUFWAENDE, STANDARD_AUFWAND } from "./gefuehrt/aufwand";
import { ModellAuswahl, modelleAusVerbindungen, modellSchluessel } from "./ModellAuswahl";
import {
  openrouterAuswahl,
  tauriVerbindungenApi,
  VERBINDUNGEN_GEAENDERT,
  type Verbindungen,
  type VerbindungenApi,
  type VerbindungenStand,
} from "./verbindungen";

/**
 * Settings › Tutor: default model and effort for free conversation and lesson preparation.
 * Stored in the same `verbindungen.json` the tutor panel reads and updates.
 */
export function TutorModelle({
  api = tauriVerbindungenApi,
  onVerbindungen,
  onLiveModus,
}: {
  api?: Pick<VerbindungenApi, "lesen" | "speichern">;
  onVerbindungen?: () => void;
  onLiveModus?: () => void;
}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<VerbindungenStand | null>(null);
  // Gemini Live replaces only the spoken conversation; without this the model below looks unused (#1329).
  const [geminiLive] = useState(() => gemerkterGespraechsweg() === "gemini_live");
  const [fehler, setFehler] = useState<string | null>(null);
  const { melde } = useGespeichert();

  useEffect(() => {
    let aktiv = true;
    api.lesen().then(
      (s) => aktiv && setStand(s),
      (e) => aktiv && setFehler(String(e)),
    );
    return () => {
      aktiv = false;
    };
  }, [api]);

  const titel = t("Standard-Modell und Aufwand", "Default model & effort");

  if (!stand) {
    return (
      <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
        <h2 id="h-tutor-modelle">{titel}</h2>
        {fehler ? (
          <p className="fehler klein">{fehler}</p>
        ) : (
          <p className="gedaempft klein">{t("Modelle werden gelesen …", "Loading models …")}</p>
        )}
      </section>
    );
  }

  if (stand.kaputt) {
    return (
      <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
        <h2 id="h-tutor-modelle">{titel}</h2>
        <p className="gedaempft klein">
          {t(
            "Die Datei mit deinen Verbindungen lässt sich nicht lesen.",
            "The file with your connections cannot be read.",
          )}{" "}
          {onVerbindungen && (
            <button type="button" className="verweis" onClick={onVerbindungen}>
              {t("Unter Verbindungen beheben", "Fix under Connections")}
            </button>
          )}
        </p>
      </section>
    );
  }

  const { daten } = stand;
  // Shared source of truth with Settings › Verbindungen, gear, lessons, exercises, and Werkstatt.
  const gehirnModelle = modelleAusVerbindungen(stand);

  if (gehirnModelle.length === 0) {
    return (
      <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
        <h2 id="h-tutor-modelle">{titel}</h2>
        <p className="gedaempft klein">
          {t("Noch keine Verbindung mit Modell angelegt.", "No connection with a model set up yet.")}{" "}
          {onVerbindungen && (
            <button type="button" className="verweis" onClick={onVerbindungen}>
              {t("Unter Verbindungen anlegen", "Set up under Connections")}
            </button>
          )}
        </p>
      </section>
    );
  }

  async function speichere(neu: Verbindungen, wo: string) {
    try {
      await api.speichern(neu);
      setStand((s) => s && { ...s, daten: neu });
      setFehler(null);
      melde(wo);
      void freiSteuerung.lade();
      window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
    } catch (e) {
      setFehler(String(e));
    }
  }

  const modellWert = (id: string | undefined, zweck: "schnell" | "normal") => {
    if (!id) return "";
    const v = daten.verbindungen.find((x) => x.id === id);
    if (!v) return "";
    const k = `${v.id}\n${v.modelle[zweck]}`;
    return gehirnModelle.some((m) => modellSchluessel(m) === k) ? k : "";
  };
  const freiWert = modellWert(daten.tutoren.frei, "schnell");
  const vorbereitenWert = modellWert(daten.tutoren.vorbereiten ?? daten.tutoren.frei, "normal");
  const aufwandWert = (w: string | undefined) =>
    w && (AUFWAENDE as readonly string[]).includes(w) ? w : STANDARD_AUFWAND;
  const freiAufwandWert = (w: string | undefined) =>
    w && (FREI_AUFWAENDE as readonly string[]).includes(w) ? w : AUFWAND_AUTO;

  const setzeModell = (v: Verbindungen["verbindungen"][number], zweck: "schnell" | "normal", modell: string) => ({
    ...v,
    modelle:
      v.art === "openrouter"
        ? { ...v.modelle, auswahl: openrouterAuswahl(v), [zweck]: modell }
        : { ...v.modelle, [zweck]: modell },
  });

  const waehleGespraech = (wert: string) => {
    const [id, modell] = wert.split("\n");
    if (!id || !modell) return;
    const wechsel = id !== daten.tutoren.frei;
    const gefuehrt = wechsel ? (daten.tutoren.gefuehrt ?? daten.tutoren.frei) : daten.tutoren.gefuehrt;
    const vorbereiten = wechsel ? (daten.tutoren.vorbereiten ?? daten.tutoren.frei) : daten.tutoren.vorbereiten;
    const verbindungen = daten.verbindungen.map((v) => (v.id === id ? setzeModell(v, "schnell", modell) : v));
    void speichere(
      { ...daten, verbindungen, tutoren: { ...daten.tutoren, frei: id, gefuehrt, vorbereiten } },
      "t-frei",
    );
  };

  const waehleVorbereiten = (wert: string) => {
    const [id, modell] = wert.split("\n");
    if (!id || !modell) return;
    const verbindungen = daten.verbindungen.map((v) => (v.id === id ? setzeModell(v, "normal", modell) : v));
    void speichere({ ...daten, verbindungen, tutoren: { ...daten.tutoren, vorbereiten: id } }, "t-vorbereiten");
  };

  const setzeAufwand = (feld: "frei_aufwand" | "vorbereiten_aufwand", wert: string, zeile: string) =>
    void speichere({ ...daten, tutoren: { ...daten.tutoren, [feld]: wert } }, zeile);

  return (
    <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
      <h2 id="h-tutor-modelle">{titel}</h2>
      <Zeile
        name={t("Gespräch", "Conversation")}
        hilfe={t(
          "Freier Tutor neben dem Stoff. Standard-Modell und Aufwand („Automatisch“ wählt je Zug), im Tutor jederzeit änderbar.",
          'Free tutor alongside your material. Default model and effort ("Automatic" picks per turn), changeable anytime in the tutor.',
        )}
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="t-frei" />
          <ModellAuswahl
            ariaLabel={t("Standard-Modell für Gespräch", "Default model for conversation")}
            modelle={gehirnModelle}
            wert={freiWert}
            leerText={t("Keine", "None")}
            leerDisabled={false}
            onWahl={(m) => m && waehleGespraech(modellSchluessel(m))}
          />
          <select
            aria-label={t("Standard-Aufwand für Gespräch", "Default effort for conversation")}
            value={freiAufwandWert(daten.tutoren.frei_aufwand)}
            disabled={!freiWert}
            onChange={(e) => setzeAufwand("frei_aufwand", e.target.value, "t-frei")}
          >
            {FREI_AUFWAENDE.map((a) => (
              <option key={a} value={a}>
                {aufwandText(a, sprache)}
              </option>
            ))}
          </select>
        </span>
      </Zeile>
      {geminiLive && (
        <p className="klein gedaempft" data-testid="tutor-gemini-live-hinweis">
          {t(
            "Live (gesprochen) läuft über Gemini Live; getippt nimmt der Tutor dieses Modell.",
            "Live (spoken) uses Gemini Live; typed messages use this model.",
          )}{" "}
          {onLiveModus && (
            <button type="button" className="verweis" onClick={onLiveModus}>
              {t("Live-Modus", "Live mode")}
            </button>
          )}
        </p>
      )}
      <Zeile
        name={t("Lektion", "Lesson")}
        hilfe={t(
          "Vorbereiten von Lektionen und Übungen. Vorgabe für neue Lektionen; der Aufwand gilt auch für Korrektur und KI-Probeprüfung.",
          "Preparing lessons and exercises. Default for new lessons; effort also applies to grading and AI mock exams.",
        )}
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="t-vorbereiten" />
          <ModellAuswahl
            ariaLabel={t("Standard-Modell für Lektion", "Default model for lessons")}
            modelle={gehirnModelle}
            wert={vorbereitenWert}
            leerText={t("Keine", "None")}
            leerDisabled={false}
            onWahl={(m) => m && waehleVorbereiten(modellSchluessel(m))}
          />
          <select
            aria-label={t("Standard-Aufwand für Lektion", "Default effort for lessons")}
            value={aufwandWert(daten.tutoren.vorbereiten_aufwand)}
            disabled={!vorbereitenWert}
            onChange={(e) => setzeAufwand("vorbereiten_aufwand", e.target.value, "t-vorbereiten")}
          >
            {AUFWAENDE.map((a) => (
              <option key={a} value={a}>
                {aufwandText(a, sprache)}
              </option>
            ))}
          </select>
        </span>
      </Zeile>
      {fehler && (
        <p className="fehler klein" role="status">
          {fehler}
        </p>
      )}
    </section>
  );
}
