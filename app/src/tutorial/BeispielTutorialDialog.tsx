import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { fordereFeedbackAn } from "../feedback/anfrage";
import { Markdown } from "../markdown/Markdown";
import {
  beispielDurchlauf,
  berechneG2Null,
  soGedachtText,
  type BeispielDurchlaufId,
  type BeispielSchritt,
} from "./beispiele.daten";
import "./beispielTutorial.css";

export interface BeispielTutorialFeedbackKontext {
  durchlauf: BeispielDurchlaufId;
  schrittId: string;
  schrittNummer: number;
  schrittTitel: string;
}

export interface BeispielTutorialDialogProps {
  /** Whether the tutorial dialog is open. */
  offen: boolean;
  /** Called when the user closes or finishes the tutorial. */
  onSchliessen: () => void;
  /** Which walkthrough opens initially ("lektion" or "uebung"). */
  initialDurchlauf?: BeispielDurchlaufId;
  /** Optional callback for the per-step feedback button; falls back to the global feedback channel. */
  onFeedback?: (kontext: BeispielTutorialFeedbackKontext) => void;
  /** Fallback focus target if the opener element was removed. */
  fallbackFokus?: () => HTMLElement | null;
}

export function BeispielTutorialDialog({
  offen,
  onSchliessen,
  initialDurchlauf = "lektion",
  onFeedback,
  fallbackFokus,
}: BeispielTutorialDialogProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [durchlaufId, setDurchlaufId] = useState<BeispielDurchlaufId>(initialDurchlauf);
  const [schrittIndex, setSchrittIndex] = useState(0);

  // Purely in-memory interactive state — never written to vault, API, or localStorage.
  const [photonenzahl, setPhotonenzahl] = useState(1);
  const [gewaehlteOption, setGewaehlteOption] = useState<string | null>(null);
  const [herleitungOffen, setHerleitungOffen] = useState(false);
  const [entwurf, setEntwurf] = useState("");
  const [aufgedeckt, setAufgedeckt] = useState<Record<string, boolean>>({});
  const [hinweiseOffen, setHinweiseOffen] = useState<Record<string, boolean>>({});
  const [tutorFrageId, setTutorFrageId] = useState<string | null>(null);
  const [feedbackHinweis, setFeedbackHinweis] = useState<string | null>(null);

  const weiterRef = useRef<HTMLButtonElement>(null);
  const titelId = useId();
  const reglerId = useId();
  const notizId = useId();

  const setzeInteraktionZurueck = () => {
    setSchrittIndex(0);
    setPhotonenzahl(1);
    setGewaehlteOption(null);
    setHerleitungOffen(false);
    setEntwurf("");
    setAufgedeckt({});
    setHinweiseOffen({});
    setTutorFrageId(null);
    setFeedbackHinweis(null);
  };

  useEffect(() => {
    if (!offen) return;
    setDurchlaufId(initialDurchlauf);
    setzeInteraktionZurueck();
  }, [offen, initialDurchlauf]);

  if (!offen) return null;

  const durchlauf = beispielDurchlauf(durchlaufId, sprache);
  const index = Math.min(schrittIndex, durchlauf.schritte.length - 1);
  const schritt = durchlauf.schritte[index];
  const istErster = index === 0;
  const istLetzter = index === durchlauf.schritte.length - 1;

  const wechsleDurchlauf = (neu: BeispielDurchlaufId) => {
    if (neu === durchlaufId) return;
    setDurchlaufId(neu);
    setzeInteraktionZurueck();
  };

  const meldeAenderungswunsch = () => {
    const kontext: BeispielTutorialFeedbackKontext = {
      durchlauf: durchlaufId,
      schrittId: schritt.id,
      schrittNummer: index + 1,
      schrittTitel: schritt.titel,
    };
    if (onFeedback) {
      onFeedback(kontext);
      return;
    }
    const vorlage = t(
      `Beispiel-Tutorial (${durchlauf.titel}, Schritt ${index + 1}: ${schritt.titel}): `,
      `Example tutorial (${durchlauf.titel}, step ${index + 1}: ${schritt.titel}): `,
    );
    const geoeffnet = fordereFeedbackAn({ art: "wunsch", text: vorlage });
    if (!geoeffnet) {
      setFeedbackHinweis(
        t(
          "Feedback-Fenster ist erst mit geöffnetem Vault verfügbar.",
          "The feedback dialog is available once a vault is open.",
        ),
      );
    }
  };

  return (
    <Dialog
      className="beispiel-tutorial-dialog"
      aria-labelledby={titelId}
      onSchliessen={onSchliessen}
      fokusAuf={weiterRef}
      fallbackFokus={fallbackFokus}
      portal
    >
      <div className="beispiel-tutorial-kopf">
        <div className="beispiel-tutorial-kopf-text">
          <h2 id={titelId} className="beispiel-tutorial-titel">
            {durchlauf.titel}
          </h2>
          <div className="beispiel-tutorial-untertitel">
            <Markdown text={durchlauf.untertitel} />
          </div>
        </div>
        <button
          type="button"
          onClick={onSchliessen}
          aria-label={t("Tutorial beenden", "Exit tutorial")}
        >
          {t("Tutorial beenden", "Exit tutorial")}
        </button>
      </div>

      <div className="beispiel-tutorial-leiste">
        <div
          className="auswahl"
          role="group"
          aria-label={t("Beispiel-Tutorial wählen", "Choose example tutorial")}
        >
          <button
            type="button"
            aria-pressed={durchlaufId === "lektion"}
            onClick={() => wechsleDurchlauf("lektion")}
          >
            {t("Lektion-Tutorial", "Lesson tutorial")}
          </button>
          <button
            type="button"
            aria-pressed={durchlaufId === "uebung"}
            onClick={() => wechsleDurchlauf("uebung")}
          >
            {t("Übung-Tutorial", "Exercise tutorial")}
          </button>
        </div>
        <span className="beispiel-tutorial-stand" aria-live="polite">
          {t(
            `Schritt ${index + 1} von ${durchlauf.schritte.length}`,
            `Step ${index + 1} of ${durchlauf.schritte.length}`,
          )}
        </span>
      </div>

      <div className="beispiel-tutorial-inhalt">
        <h3 className="beispiel-tutorial-schritt-titel">{schritt.titel}</h3>
        <div className="beispiel-tutorial-text">
          <Markdown text={schritt.inhalt} />
        </div>

        <SchrittInteraktion
          schritt={schritt}
          t={t}
          reglerId={reglerId}
          notizId={notizId}
          photonenzahl={photonenzahl}
          setPhotonenzahl={setPhotonenzahl}
          gewaehlteOption={gewaehlteOption}
          setGewaehlteOption={setGewaehlteOption}
          herleitungOffen={herleitungOffen}
          setHerleitungOffen={setHerleitungOffen}
          entwurf={entwurf}
          setEntwurf={setEntwurf}
          aufgedeckt={aufgedeckt}
          setAufgedeckt={setAufgedeckt}
          hinweiseOffen={hinweiseOffen}
          setHinweiseOffen={setHinweiseOffen}
          tutorFrageId={tutorFrageId}
          setTutorFrageId={setTutorFrageId}
        />

        <div className="beispiel-tutorial-gedacht" data-testid="tutorial-so-gedacht">
          <p className="beispiel-tutorial-gedacht-text">
            <span className="beispiel-tutorial-gedacht-label">
              {t("So ist dieser Schritt gedacht: ", "How this step is meant to work: ")}
            </span>
            {soGedachtText(schritt, sprache)}
          </p>
          <button type="button" className="verweis" onClick={meldeAenderungswunsch}>
            {t("Änderungswunsch melden", "Report suggestion")}
          </button>
        </div>
        {feedbackHinweis && (
          <p className="beispiel-tutorial-notiz-hinweis" role="status">
            {feedbackHinweis}
          </p>
        )}
      </div>

      <div className="beispiel-tutorial-fuss">
        <div className="beispiel-tutorial-fuss-gruppe">
          <span className="beispiel-tutorial-stand">
            {t("Lokal ohne KI · 0 Speicherzugriffe", "Local without AI · 0 vault writes")}
          </span>
        </div>
        <div className="beispiel-tutorial-fuss-gruppe">
          <button
            type="button"
            disabled={istErster}
            onClick={() => {
              setFeedbackHinweis(null);
              setSchrittIndex((n) => Math.max(0, n - 1));
            }}
          >
            {t("Zurück", "Back")}
          </button>
          <button
            ref={weiterRef}
            type="button"
            className="primaer"
            onClick={() => {
              setFeedbackHinweis(null);
              if (istLetzter) onSchliessen();
              else setSchrittIndex((n) => Math.min(durchlauf.schritte.length - 1, n + 1));
            }}
          >
            {istLetzter ? t("Fertig", "Done") : t("Weiter", "Next")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

interface SchrittInteraktionProps {
  schritt: BeispielSchritt;
  t: (de: string, en: string) => string;
  reglerId: string;
  notizId: string;
  photonenzahl: number;
  setPhotonenzahl: (n: number) => void;
  gewaehlteOption: string | null;
  setGewaehlteOption: (id: string) => void;
  herleitungOffen: boolean;
  setHerleitungOffen: (v: boolean) => void;
  entwurf: string;
  setEntwurf: (v: string) => void;
  aufgedeckt: Record<string, boolean>;
  setAufgedeckt: (fn: (prev: Record<string, boolean>) => Record<string, boolean>) => void;
  hinweiseOffen: Record<string, boolean>;
  setHinweiseOffen: (fn: (prev: Record<string, boolean>) => Record<string, boolean>) => void;
  tutorFrageId: string | null;
  setTutorFrageId: (id: string) => void;
}

function SchrittInteraktion({
  schritt,
  t,
  reglerId,
  notizId,
  photonenzahl,
  setPhotonenzahl,
  gewaehlteOption,
  setGewaehlteOption,
  herleitungOffen,
  setHerleitungOffen,
  entwurf,
  setEntwurf,
  aufgedeckt,
  setAufgedeckt,
  hinweiseOffen,
  setHinweiseOffen,
  tutorFrageId,
  setTutorFrageId,
}: SchrittInteraktionProps) {
  const inter = schritt.interaktion;
  if (inter.art === "keine") return null;

  if (inter.art === "photonenzahl") {
    const wert = berechneG2Null(photonenzahl);
    const prozent = Math.round(wert.g2 * 100);
    return (
      <div className="beispiel-tutorial-kasten" data-testid="tutorial-photonenzahl">
        <div className="beispiel-tutorial-regler-kopf">
          <label htmlFor={reglerId}>
            {t(`Photonenzahl n = ${wert.n}`, `Photon number n = ${wert.n}`)}
          </label>
          <span data-testid="tutorial-g2-wert">
            {`g^(2)(0) = ${wert.bruch} = ${wert.g2.toFixed(3)}`}
          </span>
        </div>
        <input
          id={reglerId}
          className="beispiel-tutorial-regler"
          type="range"
          min={inter.min}
          max={inter.max}
          step={1}
          value={wert.n}
          onChange={(e) => setPhotonenzahl(Number(e.target.value))}
        />
        <div className="beispiel-tutorial-balken">
          <div className="beispiel-tutorial-spur" aria-hidden="true">
            <div className="beispiel-tutorial-fuellung" style={{ width: `${prozent}%` }} />
          </div>
          <div className="beispiel-tutorial-skala">
            <span>{t("0 (Antibunching)", "0 (Antibunching)")}</span>
            <span>{t("1 (Klassische Grenze g^(2)(0) ≥ 1)", "1 (Classical bound g^(2)(0) ≥ 1)")}</span>
          </div>
        </div>
        <div className="beispiel-tutorial-werte">
          <span className="status status-geloest">
            {t("Sub-Poisson-Regime (nichtklassisch)", "Sub-Poissonian regime (non-classical)")}
          </span>
          <span>
            {t(
              `Abstand zur klassischen Grenze: ${(1 - wert.g2).toFixed(3)}`,
              `Gap to classical bound: ${(1 - wert.g2).toFixed(3)}`,
            )}
          </span>
        </div>
      </div>
    );
  }

  if (inter.art === "denkfrage") {
    const aktiv = inter.optionen.find((o) => o.id === gewaehlteOption) ?? null;
    return (
      <div className="beispiel-tutorial-kasten" data-testid="tutorial-denkfrage">
        <Markdown text={inter.frage} />
        <div className="beispiel-tutorial-optionen">
          {inter.optionen.map((o) => (
            <button
              key={o.id}
              type="button"
              className="beispiel-tutorial-option"
              aria-pressed={gewaehlteOption === o.id}
              onClick={() => setGewaehlteOption(o.id)}
            >
              <Markdown text={o.text} />
            </button>
          ))}
        </div>
        {aktiv && (
          <div
            className="beispiel-tutorial-feedback"
            data-ergebnis={aktiv.korrekt ? "richtig" : "falsch"}
            role="status"
          >
            <Markdown text={aktiv.feedback} />
          </div>
        )}
      </div>
    );
  }

  if (inter.art === "nebenErklaerung") {
    return (
      <div className="beispiel-tutorial-kasten" data-testid="tutorial-neben-erklaerung">
        <div>
          <button
            type="button"
            aria-expanded={herleitungOffen}
            onClick={() => setHerleitungOffen(!herleitungOffen)}
          >
            {herleitungOffen ? t("Herleitung ausblenden", "Hide derivation") : inter.knopfText}
          </button>
        </div>
        {herleitungOffen && (
          <div className="beispiel-tutorial-feedback">
            <Markdown text={inter.herleitung} />
          </div>
        )}
      </div>
    );
  }

  if (inter.art === "notizfeld") {
    return (
      <div className="beispiel-tutorial-kasten" data-testid="tutorial-notizfeld">
        <label htmlFor={notizId} className="beispiel-tutorial-klapp-titel">
          {t("Dein lokaler Lösungsblatt-Entwurf", "Your local solution scratchpad")}
        </label>
        <textarea
          id={notizId}
          className="beispiel-tutorial-notiz"
          value={entwurf}
          onChange={(e) => setEntwurf(e.target.value)}
          placeholder={inter.platzhalter}
        />
        <p className="beispiel-tutorial-notiz-hinweis">{inter.hinweis}</p>
      </div>
    );
  }

  if (inter.art === "aufdecken") {
    return (
      <div className="beispiel-tutorial-kasten" data-testid="tutorial-aufdecken">
        {inter.teile.map((teil) => {
          const sichtbar = Boolean(aufgedeckt[teil.id]);
          return (
            <div key={teil.id} className="beispiel-tutorial-klapp">
              <div className="beispiel-tutorial-klapp-kopf">
                <span className="beispiel-tutorial-klapp-titel">{teil.titel}</span>
                <button
                  type="button"
                  aria-expanded={sichtbar}
                  onClick={() => setAufgedeckt((prev) => ({ ...prev, [teil.id]: !prev[teil.id] }))}
                >
                  {sichtbar ? t("Abdecken", "Hide") : t("Lösung aufdecken", "Reveal solution")}
                </button>
              </div>
              <Markdown text={teil.aufgabe} />
              {sichtbar && (
                <div className="beispiel-tutorial-feedback">
                  <Markdown text={teil.loesung} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  if (inter.art === "hinweisStufen") {
    return (
      <div className="beispiel-tutorial-kasten" data-testid="tutorial-hinweise">
        {inter.stufen.map((stufe) => {
          const sichtbar = Boolean(hinweiseOffen[stufe.id]);
          return (
            <div key={stufe.id} className="beispiel-tutorial-klapp">
              <div className="beispiel-tutorial-klapp-kopf">
                <div className="beispiel-tutorial-klapp-titel">
                  <Markdown text={stufe.titel} />
                </div>
                <button
                  type="button"
                  aria-expanded={sichtbar}
                  onClick={() => setHinweiseOffen((prev) => ({ ...prev, [stufe.id]: !prev[stufe.id] }))}
                >
                  {sichtbar ? t("Ausblenden", "Hide") : t("Hinweis zeigen", "Show hint")}
                </button>
              </div>
              {sichtbar && (
                <div className="beispiel-tutorial-feedback">
                  <Markdown text={stufe.text} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const aktiveFrage = inter.fragen.find((f) => f.id === tutorFrageId) ?? null;
  return (
    <div className="beispiel-tutorial-kasten" data-testid="tutorial-tutor">
      <p className="beispiel-tutorial-notiz-hinweis">{inter.einleitung}</p>
      <div className="beispiel-tutorial-tutor-fragen">
        {inter.fragen.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={tutorFrageId === f.id}
            onClick={() => setTutorFrageId(f.id)}
          >
            {f.frage}
          </button>
        ))}
      </div>
      {aktiveFrage && (
        <div className="beispiel-tutorial-feedback" role="status">
          <Markdown text={aktiveFrage.antwort} />
        </div>
      )}
    </div>
  );
}
