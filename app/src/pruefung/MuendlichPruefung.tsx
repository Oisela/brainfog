import { useEffect, useId, useRef, useState } from "react";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { Aufnahme } from "../sprache/aufnahme";
import {
  muendlichModusPrompt,
  muendlichStandLaden,
  useVerzoegertesLaden,
  type PrueferStil,
  type ThemenAuswertung,
  type ThemenStand,
} from "./api";
import { appLocale, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./pruefung.css";

/** Maximum number of follow-up rounds per topic, matching `lern-agent::muendlich_modus`. */
export const MAX_NACHBOHR_RUNDEN = 2;

/** Examiner phases matching `lern-agent::muendlich_modus::PruefPhase`. */
export type PruefPhase =
  | { phase: "bereit" }
  | { phase: "frage" }
  | { phase: "nachbohren"; runde: 1 | 2 }
  | { phase: "bewertet" };

/** Binary topic verdict matching `lern-agent::muendlich_modus::PruefUrteil`. */
export type PruefUrteil = "sitzt" | "unsicher";

/** Outcome for one examined topic, aligned with `lern-agent::muendlich_modus::ThemenErgebnis`. */
export interface ThemenErgebnis {
  thema: string;
  urteil: PruefUrteil;
  nachbohr_runden: number;
  begruendung: string;
  antworten: string[];
}

export type SprachStatus = "inaktiv" | "bereit" | "hoert_zu" | "nicht_verfuegbar";

export interface MuendlichPruefungProps {
  /** Subject id; its topics are loaded from the oral-exam protocols. */
  fach: string;
  /** Optional examiner style pre-selected in ProbeStartDialog. */
  initialStil?: PrueferStil;
  /** Optional exam duration in minutes pre-selected in ProbeStartDialog (`null` = open). */
  initialDauerMin?: number | null;
  /** Optional focus topics pre-selected in ProbeStartDialog. */
  initialThemen?: string[];
  sprachStatus?: SprachStatus;
  frageText?: (thema: string, phase: PruefPhase) => string;
  /** Receives the no-help examiner prompt whenever the questioning of a topic starts. */
  onPrueferPrompt?: (daten: { thema: string; prompt: string }) => void;
  onAntwortGesendet?: (daten: { thema: string; phase: PruefPhase; antwort: string }) => void;
  onBewertet?: (ergebnis: ThemenErgebnis) => void;
  onRundeBeendet?: (ergebnisse: ThemenErgebnis[]) => void;
  aufnahme?: Aufnahme;
}

function standMeta(sprache: AppSprache): Record<ThemenStand, { symbol: string; text: string; klasse: string }> {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return {
    unsicher: { symbol: "●", text: tr("Unsicher", "Uncertain"), klasse: "unsicher" },
    offen: { symbol: "○", text: tr("Offen", "Open"), klasse: "offen" },
    sitzt: { symbol: "✓", text: tr("Sitzt", "Solid"), klasse: "sitzt" },
  };
}

function sprachText(sprache: AppSprache, status: SprachStatus): string {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  if (status === "inaktiv") return tr("Sprache: Aus", "Voice: Off");
  if (status === "bereit") return tr("Sprache: Bereit", "Voice: Ready");
  if (status === "hoert_zu") return tr("Sprache: Hört zu", "Voice: Listening");
  return tr("Sprache: Nicht verfügbar", "Voice: Unavailable");
}

function formatiereQuote(quote?: number | null): string | null {
  if (quote == null || !Number.isFinite(quote)) return null;
  const prozent = Math.round(Math.min(1, Math.max(0, quote)) * 100);
  return `${prozent} %`;
}

function formatiereDatum(iso: string | null | undefined, sprache: AppSprache): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleDateString(appLocale(sprache));
}

function phaseBezeichnung(phase: PruefPhase, sprache: AppSprache): string {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  switch (phase.phase) {
    case "bereit":
      return tr("Bereit", "Ready");
    case "frage":
      return tr("Frage", "Question");
    case "nachbohren":
      return tr(`Nachbohren ${phase.runde}/${MAX_NACHBOHR_RUNDEN}`, `Follow-up ${phase.runde}/${MAX_NACHBOHR_RUNDEN}`);
    case "bewertet":
      return tr("Bewertet", "Rated");
  }
}

function standardFrageText(thema: string, phase: PruefPhase, sprache: AppSprache): string {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  if (phase.phase === "nachbohren") {
    return phase.runde >= MAX_NACHBOHR_RUNDEN
      ? tr(
          `Letzte Nachfrage (${phase.runde}/${MAX_NACHBOHR_RUNDEN}) zu „${thema}“: Welcher Grenzfall oder welche Voraussetzung gilt hier?`,
          `Final follow-up (${phase.runde}/${MAX_NACHBOHR_RUNDEN}) on “${thema}”: Which limiting case or assumption applies here?`,
        )
      : tr(
          `Nachfrage (${phase.runde}/${MAX_NACHBOHR_RUNDEN}) zu „${thema}“: Präzisiere deinen zentralen Schritt ohne Hilfsmittel.`,
          `Follow-up (${phase.runde}/${MAX_NACHBOHR_RUNDEN}) on “${thema}”: Clarify your key step without aids.`,
        );
  }
  return tr(
    `Erkläre „${thema}“ frei in eigenen Worten – ohne Hinweise oder Zwischenschritte.`,
    `Explain “${thema}” freely in your own words — without hints or intermediate steps.`,
  );
}

/**
 * Oral-exam overview and examination mode UI (ephemeral frontend state).
 * Topic states and their order come from `muendlich_stand_laden`; the phase flow
 * (`bereit -> frage -> nachbohren (1..2) -> bewertet`) matches `lern-agent::muendlich_modus`.
 */
export function MuendlichPruefung(props: MuendlichPruefungProps) {
  // Another subject starts from scratch: no topic, answer or late reply of the old one survives.
  return <FachPruefung key={props.fach} {...props} />;
}

function FachPruefung({
  fach,
  initialStil,
  initialDauerMin,
  initialThemen,
  sprachStatus,
  frageText,
  onPrueferPrompt,
  onAntwortGesendet,
  onBewertet,
  onRundeBeendet,
  aufnahme,
}: MuendlichPruefungProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const metaMap = standMeta(sprache);
  const frageErzeugen = frageText ?? ((thema: string, p: PruefPhase) => standardFrageText(thema, p, sprache));
  const antwortId = useId();
  const begruendungId = useId();
  const antwortFeldRef = useRef<HTMLTextAreaElement>(null);
  const begruendungFeldRef = useRef<HTMLInputElement>(null);
  const [themen, setThemen] = useState<ThemenAuswertung[] | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [ladeVersuch, setLadeVersuch] = useState(0);
  const zeigeLaden = useVerzoegertesLaden(themen === null && ladeFehler === null);

  const [startet, setStartet] = useState(false);
  const [startFehler, setStartFehler] = useState<string | null>(null);
  const zeigeStart = useVerzoegertesLaden(startet);
  // Counts prompt requests so that a reply after abort or unmount is ignored.
  const startNr = useRef(0);

  const [phase, setPhase] = useState<PruefPhase>({ phase: "bereit" });
  const [warteschlange, setWarteschlange] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [antwort, setAntwort] = useState("");
  const [antworten, setAntworten] = useState<string[]>([]);
  const [begruendung, setBegruendung] = useState("");
  const [aktuellesErgebnis, setAktuellesErgebnis] = useState<ThemenErgebnis | null>(null);
  const [rundenErgebnisse, setRundenErgebnisse] = useState<ThemenErgebnis[]>([]);

  const aktuellesThema = warteschlange[index] ?? null;
  const hatNaechstesThema = index + 1 < warteschlange.length;

  useEffect(() => {
    let aktiv = true;
    const fokusThemen = (initialThemen ?? []).map((t) => t.trim()).filter(Boolean);
    const mitFokus = (liste: ThemenAuswertung[]): ThemenAuswertung[] => {
      if (fokusThemen.length === 0) return liste;
      const bekannt = new Set(liste.map((t) => t.thema.toLowerCase()));
      const neu: ThemenAuswertung[] = fokusThemen
        .filter((t) => !bekannt.has(t.toLowerCase()))
        .map((thema) => ({ thema, stand: "offen", versuche: 0 }));
      return [...neu, ...liste];
    };
    muendlichStandLaden(fach).then(
      (liste) => aktiv && setThemen(mitFokus(liste)),
      (e) => {
        if (!aktiv) return;
        if (fokusThemen.length > 0) {
          setThemen(mitFokus([]));
        } else {
          setLadeFehler(String(e));
        }
      },
    );
    return () => {
      aktiv = false;
    };
  }, [fach, ladeVersuch, initialThemen]);

  useEffect(
    () => () => {
      startNr.current += 1;
    },
    [],
  );

  /** Questioning starts only with the examiner prompt; on failure the current view stays. */
  async function themaStarten(liste: string[], i: number) {
    const nr = ++startNr.current;
    const thema = liste[i];
    setStartet(true);
    setStartFehler(null);
    let prompt: string;
    try {
      prompt = await muendlichModusPrompt(thema);
    } catch (e) {
      if (nr !== startNr.current) return;
      setStartFehler(String(e));
      setStartet(false);
      return;
    }
    if (nr !== startNr.current) return;
    setStartet(false);
    setWarteschlange(liste);
    setIndex(i);
    setAntwort("");
    setAntworten([]);
    setBegruendung("");
    setAktuellesErgebnis(null);
    setPhase({ phase: "frage" });
    onPrueferPrompt?.({ thema, prompt });
  }

  function zuruecksetzen() {
    startNr.current += 1;
    setStartet(false);
    setStartFehler(null);
    setPhase({ phase: "bereit" });
    setWarteschlange([]);
    setIndex(0);
    setAntwort("");
    setAntworten([]);
    setBegruendung("");
    setAktuellesErgebnis(null);
    setRundenErgebnisse([]);
  }

  function antwortAbsenden() {
    if (!aktuellesThema || (phase.phase !== "frage" && phase.phase !== "nachbohren")) return;
    const bereinigt = antwort.trim();
    if (!bereinigt) return;
    setAntworten((bisher) => [...bisher, bereinigt]);
    setAntwort("");
    onAntwortGesendet?.({ thema: aktuellesThema, phase, antwort: bereinigt });
  }

  function weiterNachbohren() {
    if (phase.phase === "frage") {
      setPhase({ phase: "nachbohren", runde: 1 });
    } else if (phase.phase === "nachbohren" && phase.runde < MAX_NACHBOHR_RUNDEN) {
      setPhase({ phase: "nachbohren", runde: 2 });
    }
  }

  function themaBewerten(urteil: PruefUrteil) {
    if (!aktuellesThema || (phase.phase !== "frage" && phase.phase !== "nachbohren")) return;
    const nachbohrRunden = phase.phase === "nachbohren" ? phase.runde : 0;
    const bereinigteBegruendung =
      begruendung.trim() ||
      (urteil === "sitzt"
        ? tr("Sicher und eigenständig erklärt.", "Explained confidently and independently.")
        : tr("Noch unsicher – erneut abfragen.", "Still uncertain — revisit later."));
    const ergebnis: ThemenErgebnis = {
      thema: aktuellesThema,
      urteil,
      nachbohr_runden: nachbohrRunden,
      begruendung: bereinigteBegruendung,
      antworten: [...antworten],
    };
    setAktuellesErgebnis(ergebnis);
    setRundenErgebnisse((bisher) => [...bisher, ergebnis]);
    setPhase({ phase: "bewertet" });
    onBewertet?.(ergebnis);
  }

  function rundeAbschliessen() {
    onRundeBeendet?.(rundenErgebnisse);
    zuruecksetzen();
  }

  const startMeldung = (
    <>
      {zeigeStart && (
        <p className="klein gedaempft" role="status">
          {tr("Prüfung wird vorbereitet …", "Preparing exam …")}
        </p>
      )}
      {startFehler && (
        <div className="pruefung-fehler-box" role="alert" data-testid="mp-start-fehler">
          {tr("Die Prüfung konnte nicht starten, versuche es noch einmal:", "Could not start the exam, please try again:")} {startFehler}
        </div>
      )}
    </>
  );

  if (phase.phase === "bereit") {
    return (
      <section className="stapel" aria-label={tr("Mündliche Prüfung – Themenübersicht", "Oral exam — topic overview")}>
        <div className="pruefung-zeile-abstand">
          <div>
            <h2 className="mp-titel">{tr("Mündliche Prüfung", "Oral exam")}</h2>
            <p className="klein gedaempft">
              {tr(
                "Reihenfolge nach Priorität: Unsicher zuerst, dann offen, zuletzt älteste sichere Themen.",
                "Ordered by priority: uncertain first, then open, then oldest solid topics.",
              )}
            </p>
            {(initialStil || initialDauerMin !== undefined) && (
              <p className="klein gedaempft" data-testid="mp-rahmen">
                {[
                  initialStil ? tr(`Prüfer-Stil: ${initialStil}`, `Examiner style: ${initialStil}`) : null,
                  initialDauerMin !== undefined
                    ? initialDauerMin === null
                      ? tr("Dauer: offen", "Duration: open")
                      : tr(`Dauer: ${initialDauerMin} min`, `Duration: ${initialDauerMin} min`)
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>
          {themen !== null && themen.length > 0 && (
            <button
              type="button"
              className="primaer"
              data-testid="mp-runde-starten"
              title={tr("Mündliche Prüfungsrunde in Prioritätsreihenfolge starten", "Start oral exam round in priority order")}
              aria-label={tr("Prüfungsrunde starten", "Start exam round")}
              disabled={startet}
              onClick={() => void themaStarten(themen.map((t) => t.thema), 0)}
            >
              {tr("Prüfungsrunde starten", "Start exam round")}
            </button>
          )}
        </div>

        {startMeldung}

        {ladeFehler ? (
          <div className="pruefung-fehler-box" role="alert" data-testid="mp-lade-fehler">
            <span>{tr(`Der Themen-Stand konnte nicht geladen werden: ${ladeFehler}`, `Could not load topic status: ${ladeFehler}`)}</span>
            <button
              type="button"
              data-testid="mp-neu-laden"
              title={tr("Themen-Stand noch einmal laden", "Reload topic status")}
              aria-label={tr("Themen-Stand noch einmal laden", "Reload topic status")}
              onClick={() => {
                setLadeFehler(null);
                setLadeVersuch((n) => n + 1);
              }}
            >
              {tr("Erneut versuchen", "Try again")}
            </button>
          </div>
        ) : themen === null ? (
          zeigeLaden && (
            <p className="klein gedaempft" role="status">
              {tr("Themen-Stand wird geladen …", "Loading topic status …")}
            </p>
          )
        ) : themen.length === 0 ? (
          <div className="pruefung-hinweis" role="status">
            {tr(
              "Keine Themen für die mündliche Prüfung vorhanden. Sie erscheinen hier, sobald du in diesem Fach eine mündliche Prüfung gestartet hast.",
              "No topics for oral exams yet. They appear here once you start an oral exam in this subject.",
            )}
          </div>
        ) : (
          <ul className="mp-themen-liste" aria-label={tr("Priorisierte Themenliste", "Prioritized topic list")}>
            {themen.map((eintrag) => {
              const meta = metaMap[eintrag.stand];
              const quote = formatiereQuote(eintrag.trefferquote);
              const zuletzt = formatiereDatum(eintrag.letzte_abfrage, sprache);
              return (
                <li
                  key={eintrag.thema}
                  className="mp-thema-zeile"
                  data-testid="mp-thema-zeile"
                >
                  <div className="mp-thema-info">
                    <div className="pruefung-zeile">
                      <span className={`pruefung-chip-stand ${meta.klasse}`}>
                        <span aria-hidden="true">{meta.symbol}</span> {meta.text}
                      </span>
                      <strong>{eintrag.thema}</strong>
                    </div>
                    <span className="klein gedaempft">
                      {quote ? tr(`Trefferquote: ${quote}`, `Accuracy: ${quote}`) : tr("Noch nicht geprüft", "Not examined yet")}
                      {zuletzt ? tr(` · Zuletzt: ${zuletzt}`, ` · Last: ${zuletzt}`) : ""}
                      {eintrag.versuche && eintrag.versuche > 0
                        ? tr(
                            ` · ${eintrag.versuche} ${eintrag.versuche === 1 ? "Versuch" : "Versuche"}`,
                            ` · ${eintrag.versuche} ${eintrag.versuche === 1 ? "attempt" : "attempts"}`,
                          )
                        : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="mp-thema-starten"
                    title={tr(`Mündliche Prüfung direkt für „${eintrag.thema}“ starten`, `Start oral exam directly for “${eintrag.thema}”`)}
                    aria-label={tr(`Thema ${eintrag.thema} prüfen`, `Examine topic ${eintrag.thema}`)}
                    disabled={startet}
                    onClick={() => void themaStarten([eintrag.thema], 0)}
                  >
                    {tr("Prüfen", "Examine")}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }

  const kannNachbohren =
    phase.phase === "frage" || (phase.phase === "nachbohren" && phase.runde < MAX_NACHBOHR_RUNDEN);
  const naechsteNachbohrNr = phase.phase === "nachbohren" ? phase.runde + 1 : 1;

  return (
    <section className="stapel" aria-label={tr("Mündliche Prüfung – Prüfungsmodus", "Oral exam — examination mode")}>
      <div
        className="mp-banner"
        role="status"
        aria-live="polite"
        data-testid="mp-keine-hilfe-banner"
      >
        <strong>{tr("Prüfungsmodus · keine Hilfe", "Exam mode · no help")}</strong>
        <span className="klein">
          {tr(
            "Keine Tipps, keine Zwischenschritte und keine Musterlösung während der Abfrage.",
            "No hints, no intermediate steps, and no sample solution during questioning.",
          )}
        </span>
      </div>

      <div className="pruefung-zeile-abstand">
        <div className="pruefung-zeile">
          <span className="pruefung-chip-stand mp-phase-chip" data-testid="mp-phase-anzeige">
            {phaseBezeichnung(phase, sprache)}
          </span>
          <span className="klein gedaempft">
            {tr(`Thema ${index + 1} von ${warteschlange.length}:`, `Topic ${index + 1} of ${warteschlange.length}:`)}{" "}
            <strong>{aktuellesThema}</strong>
          </span>
        </div>
        <div className="pruefung-zeile">
          {sprachStatus && (
            <span className="pruefung-chip-stand" data-testid="mp-sprach-status">
              {sprachText(sprache, sprachStatus)}
            </span>
          )}
          <button
            type="button"
            data-testid="mp-abbrechen"
            title={tr("Prüfung abbrechen und zur Themenübersicht zurückkehren", "Cancel exam and return to topic overview")}
            aria-label={tr("Prüfung abbrechen", "Cancel exam")}
            onClick={zuruecksetzen}
          >
            {tr("Abbrechen", "Cancel")}
          </button>
        </div>
      </div>

      {phase.phase !== "bewertet" && aktuellesThema && (
        <>
          <div className="muendlich-frage-box" aria-label={tr("Aktuelle Prüfungsfrage", "Current exam question")}>
            <span className="klein gedaempft">{phaseBezeichnung(phase, sprache)}</span>
            <p className="mp-frage-text">{frageErzeugen(aktuellesThema, phase)}</p>
          </div>

          {antworten.length > 0 && (
            <div className="muendlich-verlauf" aria-label={tr("Bisherige Antworten in diesem Thema", "Previous answers for this topic")}>
              {antworten.map((text, idx) => (
                <div key={idx} className="muendlich-nachricht nutzer">
                  <span className="muendlich-nachricht-rolle">{tr(`Antwort ${idx + 1}`, `Answer ${idx + 1}`)}</span>
                  <span>{text}</span>
                </div>
              ))}
            </div>
          )}

          <div className="pruefung-feld">
            <div className="pruefung-zeile-abstand">
              <label htmlFor={antwortId}>{tr("Deine Antwort", "Your answer")}</label>
              <FeldDiktat feld={antwortFeldRef} wert={antwort} onWert={setAntwort} aufnahme={aufnahme} />
            </div>
            <textarea
              id={antwortId}
              ref={antwortFeldRef}
              data-testid="mp-antwort-eingabe"
              rows={3}
              placeholder={tr("Formuliere oder diktiere deine Antwort frei in eigenen Worten …", "Write or dictate your answer in your own words …")}
              value={antwort}
              onChange={(e) => setAntwort(e.target.value)}
            />
          </div>

          <div className="pruefung-zeile-abstand">
            <button
              type="button"
              className="primaer"
              data-testid="mp-antwort-absenden"
              disabled={!antwort.trim()}
              title={tr("Aktuelle Antwort einreichen", "Submit current answer")}
              aria-label={tr("Antwort absenden", "Submit answer")}
              onClick={antwortAbsenden}
            >
              {tr("Antwort absenden", "Submit answer")}
            </button>
            <button
              type="button"
              data-testid="mp-nachbohren"
              disabled={!kannNachbohren}
              title={
                kannNachbohren
                  ? tr(
                      `Nachbohr-Runde ${naechsteNachbohrNr} von ${MAX_NACHBOHR_RUNDEN} starten`,
                      `Start follow-up round ${naechsteNachbohrNr} of ${MAX_NACHBOHR_RUNDEN}`,
                    )
                  : tr(
                      `Maximal ${MAX_NACHBOHR_RUNDEN} Nachbohr-Runden erreicht`,
                      `Maximum of ${MAX_NACHBOHR_RUNDEN} follow-up rounds reached`,
                    )
              }
              aria-label={
                kannNachbohren
                  ? tr(
                      `Nachbohren Runde ${naechsteNachbohrNr} von ${MAX_NACHBOHR_RUNDEN}`,
                      `Follow-up round ${naechsteNachbohrNr} of ${MAX_NACHBOHR_RUNDEN}`,
                    )
                  : tr("Maximale Nachbohr-Runden erreicht", "Maximum follow-up rounds reached")
              }
              onClick={weiterNachbohren}
            >
              {kannNachbohren
                ? tr(
                    `Nachbohren (${naechsteNachbohrNr}/${MAX_NACHBOHR_RUNDEN})`,
                    `Follow-up (${naechsteNachbohrNr}/${MAX_NACHBOHR_RUNDEN})`,
                  )
                : tr(
                    `Nachbohren (${MAX_NACHBOHR_RUNDEN}/${MAX_NACHBOHR_RUNDEN} erreicht)`,
                    `Follow-up (${MAX_NACHBOHR_RUNDEN}/${MAX_NACHBOHR_RUNDEN} reached)`,
                  )}
            </button>
          </div>

          <div className="muendlich-bewertung">
            <div className="pruefung-feld">
              <div className="pruefung-zeile-abstand">
                <label htmlFor={begruendungId}>{tr("Kurze Begründung für die Bewertung (optional)", "Brief reason for rating (optional)")}</label>
                <FeldDiktat feld={begruendungFeldRef} wert={begruendung} onWert={setBegruendung} aufnahme={aufnahme} />
              </div>
              <input
                id={begruendungId}
                ref={begruendungFeldRef}
                type="text"
                data-testid="mp-begruendung"
                placeholder={tr("z. B. Herleitung sicher, Grenzfall noch unscharf", "e.g. derivation solid, limiting case unclear")}
                value={begruendung}
                onChange={(e) => setBegruendung(e.target.value)}
              />
            </div>
            <div className="pruefung-zeile">
              <button
                type="button"
                data-testid="mp-bewerten-sitzt"
                title={tr("Thema als „sitzt“ bewerten und abschließen", "Rate topic as solid and finish")}
                aria-label={tr("Thema als sitzt bewerten", "Rate topic as solid")}
                onClick={() => themaBewerten("sitzt")}
              >
                ✓ {tr("Sitzt", "Solid")}
              </button>
              <button
                type="button"
                data-testid="mp-bewerten-unsicher"
                title={tr("Thema als „unsicher“ bewerten und abschließen", "Rate topic as uncertain and finish")}
                aria-label={tr("Thema als unsicher bewerten", "Rate topic as uncertain")}
                onClick={() => themaBewerten("unsicher")}
              >
                ● {tr("Unsicher", "Uncertain")}
              </button>
            </div>
          </div>
        </>
      )}

      {phase.phase === "bewertet" && aktuellesErgebnis && (
        <div className="muendlich-bewertung" data-testid="mp-ergebnis-box">
          <div className="pruefung-zeile-abstand">
            <strong>{tr("Ergebnis:", "Result:")} {aktuellesErgebnis.thema}</strong>
            <span className={`pruefung-chip-stand ${metaMap[aktuellesErgebnis.urteil].klasse}`}>
              <span aria-hidden="true">{metaMap[aktuellesErgebnis.urteil].symbol}</span>{" "}
              {metaMap[aktuellesErgebnis.urteil].text}
            </span>
          </div>
          <p className="klein gedaempft">
            {tr("Nachbohr-Runden:", "Follow-up rounds:")} {aktuellesErgebnis.nachbohr_runden} / {MAX_NACHBOHR_RUNDEN}
          </p>
          <p className="mp-frage-text">{aktuellesErgebnis.begruendung}</p>
          {startMeldung}
          <div className="pruefung-zeile">
            {hatNaechstesThema ? (
              <button
                type="button"
                className="primaer"
                data-testid="mp-naechstes-thema"
                title={tr("Mit dem nächsten priorisierten Thema fortfahren", "Continue with the next prioritized topic")}
                aria-label={tr("Weiter zum nächsten Thema", "Continue to next topic")}
                disabled={startet}
                onClick={() => void themaStarten(warteschlange, index + 1)}
              >
                {tr("Nächstes Thema", "Next topic")}
              </button>
            ) : (
              <button
                type="button"
                className="primaer"
                data-testid="mp-runde-abschliessen"
                title={tr("Prüfungsrunde abschließen und zur Themenübersicht zurückkehren", "Finish exam round and return to topic overview")}
                aria-label={tr("Runde abschließen", "Finish round")}
                onClick={rundeAbschliessen}
              >
                {tr("Runde abschließen", "Finish round")}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
