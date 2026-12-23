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

const STAND_META: Record<ThemenStand, { symbol: string; text: string; klasse: string }> = {
  unsicher: { symbol: "●", text: "Unsicher", klasse: "unsicher" },
  offen: { symbol: "○", text: "Offen", klasse: "offen" },
  sitzt: { symbol: "✓", text: "Sitzt", klasse: "sitzt" },
};

const SPRACH_TEXT: Record<SprachStatus, string> = {
  inaktiv: "Sprache: Aus",
  bereit: "Sprache: Bereit",
  hoert_zu: "Sprache: Hört zu",
  nicht_verfuegbar: "Sprache: Nicht verfügbar",
};

function formatiereQuote(quote?: number | null): string | null {
  if (quote == null || !Number.isFinite(quote)) return null;
  const prozent = Math.round(Math.min(1, Math.max(0, quote)) * 100);
  return `${prozent} %`;
}

function formatiereDatum(iso?: string | null): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleDateString("de-AT");
}

function phaseBezeichnung(phase: PruefPhase): string {
  switch (phase.phase) {
    case "bereit":
      return "Bereit";
    case "frage":
      return "Frage";
    case "nachbohren":
      return `Nachbohren ${phase.runde}/${MAX_NACHBOHR_RUNDEN}`;
    case "bewertet":
      return "Bewertet";
  }
}

function standardFrageText(thema: string, phase: PruefPhase): string {
  if (phase.phase === "nachbohren") {
    return phase.runde >= MAX_NACHBOHR_RUNDEN
      ? `Letzte Nachfrage (${phase.runde}/${MAX_NACHBOHR_RUNDEN}) zu „${thema}“: Welcher Grenzfall oder welche Voraussetzung gilt hier?`
      : `Nachfrage (${phase.runde}/${MAX_NACHBOHR_RUNDEN}) zu „${thema}“: Präzisiere deinen zentralen Schritt ohne Hilfsmittel.`;
  }
  return `Erkläre „${thema}“ frei in eigenen Worten – ohne Hinweise oder Zwischenschritte.`;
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
  frageText = standardFrageText,
  onPrueferPrompt,
  onAntwortGesendet,
  onBewertet,
  onRundeBeendet,
  aufnahme,
}: MuendlichPruefungProps) {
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
        ? "Sicher und eigenständig erklärt."
        : "Noch unsicher – erneut abfragen.");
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
          Prüfung wird vorbereitet …
        </p>
      )}
      {startFehler && (
        <div className="pruefung-fehler-box" role="alert" data-testid="mp-start-fehler">
          Die Prüfung konnte nicht starten, versuche es noch einmal: {startFehler}
        </div>
      )}
    </>
  );

  if (phase.phase === "bereit") {
    return (
      <section className="stapel" aria-label="Mündliche Prüfung – Themenübersicht">
        <div className="pruefung-zeile-abstand">
          <div>
            <h2 className="mp-titel">Mündliche Prüfung</h2>
            <p className="klein gedaempft">
              Reihenfolge nach Priorität: Unsicher zuerst, dann offen, zuletzt älteste sichere Themen.
            </p>
            {(initialStil || initialDauerMin !== undefined) && (
              <p className="klein gedaempft" data-testid="mp-rahmen">
                {[
                  initialStil ? `Prüfer-Stil: ${initialStil}` : null,
                  initialDauerMin !== undefined
                    ? initialDauerMin === null
                      ? "Dauer: offen"
                      : `Dauer: ${initialDauerMin} min`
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
              title="Mündliche Prüfungsrunde in Prioritätsreihenfolge starten"
              aria-label="Prüfungsrunde starten"
              disabled={startet}
              onClick={() => void themaStarten(themen.map((t) => t.thema), 0)}
            >
              Prüfungsrunde starten
            </button>
          )}
        </div>

        {startMeldung}

        {ladeFehler ? (
          <div className="pruefung-fehler-box" role="alert" data-testid="mp-lade-fehler">
            <span>Der Themen-Stand konnte nicht geladen werden: {ladeFehler}</span>
            <button
              type="button"
              data-testid="mp-neu-laden"
              title="Themen-Stand noch einmal laden"
              aria-label="Themen-Stand noch einmal laden"
              onClick={() => {
                setLadeFehler(null);
                setLadeVersuch((n) => n + 1);
              }}
            >
              Erneut versuchen
            </button>
          </div>
        ) : themen === null ? (
          zeigeLaden && (
            <p className="klein gedaempft" role="status">
              Themen-Stand wird geladen …
            </p>
          )
        ) : themen.length === 0 ? (
          <div className="pruefung-hinweis" role="status">
            Keine Themen für die mündliche Prüfung vorhanden. Sie erscheinen hier, sobald du in
            diesem Fach eine mündliche Prüfung gestartet hast.
          </div>
        ) : (
          <ul className="mp-themen-liste" aria-label="Priorisierte Themenliste">
            {themen.map((eintrag) => {
              const meta = STAND_META[eintrag.stand];
              const quote = formatiereQuote(eintrag.trefferquote);
              const zuletzt = formatiereDatum(eintrag.letzte_abfrage);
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
                      {quote ? `Trefferquote: ${quote}` : "Noch nicht geprüft"}
                      {zuletzt ? ` · Zuletzt: ${zuletzt}` : ""}
                      {eintrag.versuche && eintrag.versuche > 0
                        ? ` · ${eintrag.versuche} ${eintrag.versuche === 1 ? "Versuch" : "Versuche"}`
                        : ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    data-testid="mp-thema-starten"
                    title={`Mündliche Prüfung direkt für „${eintrag.thema}“ starten`}
                    aria-label={`Thema ${eintrag.thema} prüfen`}
                    disabled={startet}
                    onClick={() => void themaStarten([eintrag.thema], 0)}
                  >
                    Prüfen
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
    <section className="stapel" aria-label="Mündliche Prüfung – Prüfungsmodus">
      <div
        className="mp-banner"
        role="status"
        aria-live="polite"
        data-testid="mp-keine-hilfe-banner"
      >
        <strong>Prüfungsmodus · keine Hilfe</strong>
        <span className="klein">
          Keine Tipps, keine Zwischenschritte und keine Musterlösung während der Abfrage.
        </span>
      </div>

      <div className="pruefung-zeile-abstand">
        <div className="pruefung-zeile">
          <span className="pruefung-chip-stand mp-phase-chip" data-testid="mp-phase-anzeige">
            {phaseBezeichnung(phase)}
          </span>
          <span className="klein gedaempft">
            Thema {index + 1} von {warteschlange.length}: <strong>{aktuellesThema}</strong>
          </span>
        </div>
        <div className="pruefung-zeile">
          {sprachStatus && (
            <span className="pruefung-chip-stand" data-testid="mp-sprach-status">
              {SPRACH_TEXT[sprachStatus]}
            </span>
          )}
          <button
            type="button"
            data-testid="mp-abbrechen"
            title="Prüfung abbrechen und zur Themenübersicht zurückkehren"
            aria-label="Prüfung abbrechen"
            onClick={zuruecksetzen}
          >
            Abbrechen
          </button>
        </div>
      </div>

      {phase.phase !== "bewertet" && aktuellesThema && (
        <>
          <div className="muendlich-frage-box" aria-label="Aktuelle Prüfungsfrage">
            <span className="klein gedaempft">{phaseBezeichnung(phase)}</span>
            <p className="mp-frage-text">{frageText(aktuellesThema, phase)}</p>
          </div>

          {antworten.length > 0 && (
            <div className="muendlich-verlauf" aria-label="Bisherige Antworten in diesem Thema">
              {antworten.map((text, idx) => (
                <div key={idx} className="muendlich-nachricht nutzer">
                  <span className="muendlich-nachricht-rolle">Antwort {idx + 1}</span>
                  <span>{text}</span>
                </div>
              ))}
            </div>
          )}

          <div className="pruefung-feld">
            <div className="pruefung-zeile-abstand">
              <label htmlFor={antwortId}>Deine Antwort</label>
              <FeldDiktat feld={antwortFeldRef} wert={antwort} onWert={setAntwort} aufnahme={aufnahme} />
            </div>
            <textarea
              id={antwortId}
              ref={antwortFeldRef}
              data-testid="mp-antwort-eingabe"
              rows={3}
              placeholder="Formuliere oder diktiere deine Antwort frei in eigenen Worten …"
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
              title="Aktuelle Antwort einreichen"
              aria-label="Antwort absenden"
              onClick={antwortAbsenden}
            >
              Antwort absenden
            </button>
            <button
              type="button"
              data-testid="mp-nachbohren"
              disabled={!kannNachbohren}
              title={
                kannNachbohren
                  ? `Nachbohr-Runde ${naechsteNachbohrNr} von ${MAX_NACHBOHR_RUNDEN} starten`
                  : `Maximal ${MAX_NACHBOHR_RUNDEN} Nachbohr-Runden erreicht`
              }
              aria-label={
                kannNachbohren
                  ? `Nachbohren Runde ${naechsteNachbohrNr} von ${MAX_NACHBOHR_RUNDEN}`
                  : "Maximale Nachbohr-Runden erreicht"
              }
              onClick={weiterNachbohren}
            >
              {kannNachbohren
                ? `Nachbohren (${naechsteNachbohrNr}/${MAX_NACHBOHR_RUNDEN})`
                : `Nachbohren (${MAX_NACHBOHR_RUNDEN}/${MAX_NACHBOHR_RUNDEN} erreicht)`}
            </button>
          </div>

          <div className="muendlich-bewertung">
            <div className="pruefung-feld">
              <div className="pruefung-zeile-abstand">
                <label htmlFor={begruendungId}>Kurze Begründung für die Bewertung (optional)</label>
                <FeldDiktat feld={begruendungFeldRef} wert={begruendung} onWert={setBegruendung} aufnahme={aufnahme} />
              </div>
              <input
                id={begruendungId}
                ref={begruendungFeldRef}
                type="text"
                data-testid="mp-begruendung"
                placeholder="z. B. Herleitung sicher, Grenzfall noch unscharf"
                value={begruendung}
                onChange={(e) => setBegruendung(e.target.value)}
              />
            </div>
            <div className="pruefung-zeile">
              <button
                type="button"
                data-testid="mp-bewerten-sitzt"
                title="Thema als „sitzt“ bewerten und abschließen"
                aria-label="Thema als sitzt bewerten"
                onClick={() => themaBewerten("sitzt")}
              >
                ✓ Sitzt
              </button>
              <button
                type="button"
                data-testid="mp-bewerten-unsicher"
                title="Thema als „unsicher“ bewerten und abschließen"
                aria-label="Thema als unsicher bewerten"
                onClick={() => themaBewerten("unsicher")}
              >
                ● Unsicher
              </button>
            </div>
          </div>
        </>
      )}

      {phase.phase === "bewertet" && aktuellesErgebnis && (
        <div className="muendlich-bewertung" data-testid="mp-ergebnis-box">
          <div className="pruefung-zeile-abstand">
            <strong>Ergebnis: {aktuellesErgebnis.thema}</strong>
            <span className={`pruefung-chip-stand ${STAND_META[aktuellesErgebnis.urteil].klasse}`}>
              <span aria-hidden="true">{STAND_META[aktuellesErgebnis.urteil].symbol}</span>{" "}
              {STAND_META[aktuellesErgebnis.urteil].text}
            </span>
          </div>
          <p className="klein gedaempft">
            Nachbohr-Runden: {aktuellesErgebnis.nachbohr_runden} / {MAX_NACHBOHR_RUNDEN}
          </p>
          <p className="mp-frage-text">{aktuellesErgebnis.begruendung}</p>
          {startMeldung}
          <div className="pruefung-zeile">
            {hatNaechstesThema ? (
              <button
                type="button"
                className="primaer"
                data-testid="mp-naechstes-thema"
                title="Mit dem nächsten priorisierten Thema fortfahren"
                aria-label="Weiter zum nächsten Thema"
                disabled={startet}
                onClick={() => void themaStarten(warteschlange, index + 1)}
              >
                Nächstes Thema
              </button>
            ) : (
              <button
                type="button"
                className="primaer"
                data-testid="mp-runde-abschliessen"
                title="Prüfungsrunde abschließen und zur Themenübersicht zurückkehren"
                aria-label="Runde abschließen"
                onClick={rundeAbschliessen}
              >
                Runde abschließen
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
