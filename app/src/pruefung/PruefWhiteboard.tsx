import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Teilaufgabe } from "../api";
import { probeAbgeben, probeKorrigieren, probePausieren, probeUhr, probeWeiter } from "../api";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useTutorBelegen } from "../tutor/frei/belegt";
import { PruefbilanzKachel, type BilanzAufgabe } from "./PruefbilanzKachel";
import { PruefblattKachel } from "./PruefblattKachel";
import {
  hatErlaubteHilfsmittel,
  PruefKopfLeiste,
  type BlattAnsicht,
  type SchreibModus,
} from "./PruefKopfLeiste";
import { ladeAktiveProbe, leereAktiveProbe } from "./api";
import "./pruefung.css";

export interface PruefWhiteboardProps {
  probeId: string;
  titel: string;
  cortex?: string | null;
  quelleLabel?: string | null;
  aufgespart?: boolean;
  teile: Teilaufgabe[];
  hilfsmittel: string[];
  initialZeitAktiv?: boolean;
  initialDauerMin?: number;
  initialPausiert?: boolean;
  initialSchreibModus?: SchreibModus;
  zwischenKorrektur?: boolean;
  /** True when backed by a real vault probe ID (calls Tauri pause/resume/hand-in). */
  hatBackendProbe?: boolean;
  onSchliessen: () => void;
  onAufgabeZerlegen?: (nr: string) => void;
}

/**
 * Productive 3-zone WF3 Prüfungs-Whiteboard:
 * - Sticky `PruefKopfLeiste` (timer Zeit AN/AUS, Start/Pause/Stopp, Seiten/Scrollen, App/Papier, Hilfsmittel, Abgeben)
 * - Calm Info-Balken (source, Cortex aids rules, aufgespart status)
 * - Left: Exam sheet (`Seiten` / `Scrollen`) + optional read-only Cortex aids
 * - Center: `PruefblattKachel` (`In der App` auto-save or `Auf Papier / Extern`)
 * - Right: Visibly muted Tutor margin until hand-in, then Selbstbewertung + `PruefbilanzKachel`
 */
export function PruefWhiteboard({
  probeId,
  titel,
  cortex = null,
  quelleLabel = null,
  aufgespart = false,
  teile,
  hilfsmittel,
  initialZeitAktiv = true,
  initialDauerMin = 90,
  initialPausiert = false,
  initialSchreibModus = "app",
  zwischenKorrektur = false,
  hatBackendProbe = false,
  onSchliessen,
  onAufgabeZerlegen,
}: PruefWhiteboardProps) {
  const [sprache] = useAppSprache();
  const tx = (de: string, en: string) => uebersetze(sprache, de, en);
  const [ansicht, setAnsicht] = useState<BlattAnsicht>("seiten");
  const [schreibModus, setSchreibModus] = useState<SchreibModus>(initialSchreibModus);
  const [hilfsmittelOffen, setHilfsmittelOffen] = useState(false);
  const [pausiert, setPausiert] = useState(initialPausiert);
  const [abgegeben, setAbgegeben] = useState(false);
  const [abgabeBestaetigen, setAbgabeBestaetigen] = useState(false);
  const [bearbeitetAnzahl, setBearbeitetAnzahl] = useState(0);
  const [infoOffen, setInfoOffen] = useState(false);
  const [statusFehler, setStatusFehler] = useState<string | null>(null);
  const [externRestS, setExternRestS] = useState<number | null>(null);
  const [externVergangenS, setExternVergangenS] = useState<number | null>(null);
  const [punkteStand, setPunkteStand] = useState<Record<string, number>>({});
  const [punkteSpeichert, setPunkteSpeichert] = useState(false);
  const [punkteGespeichert, setPunkteGespeichert] = useState(false);
  const speicherRef = useRef<(() => Promise<void>) | null>(null);
  const abgabeLaeuftRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  // Sync remaining/elapsed clock from backend on mount/resume so restarted exams never reset to full duration.
  useEffect(() => {
    if (!hatBackendProbe || abgegeben) return;
    let aktiv = true;
    void probeUhr(probeId)
      .then((uhr) => {
        if (!aktiv || !lebtRef.current) return;
        if (!uhr.ohne_limit && uhr.limit_s > 0) {
          setExternRestS(uhr.rest_s);
        }
        setExternVergangenS(uhr.gerechnet_s);
        if (uhr.abgegeben) {
          setPausiert(false);
          setAbgegeben(true);
        }
      })
      .catch(() => {});
    return () => {
      aktiv = false;
    };
  }, [hatBackendProbe, probeId, abgegeben]);

  // Lock HansLeiste / global tutor bar while written exam is active (hard-blocked in Rust too).
  useTutorBelegen(!abgegeben);

  useEffect(() => {
    document.body.classList.toggle("pruefung-tutor-stumm", !abgegeben);
    return () => {
      document.body.classList.remove("pruefung-tutor-stumm");
    };
  }, [abgegeben]);

  const erlaubt = hatErlaubteHilfsmittel(hilfsmittel);
  const hilfsmittelHinweis = erlaubt
    ? tx(`Prüfungsregeln aus Cortex: ${hilfsmittel.join(", ")} erlaubt.`, `Exam rules from Cortex: ${hilfsmittel.join(", ")} allowed.`)
    : tx("Prüfungsregeln aus Cortex: Keine Hilfsmittel erlaubt.", "Exam rules from Cortex: No aids allowed.");

  const fuehreAbgabeAus = useCallback(async () => {
    if (abgabeLaeuftRef.current || abgegeben) return;
    abgabeLaeuftRef.current = true;
    setAbgabeBestaetigen(false);
    setStatusFehler(null);
    try {
      try {
        await speicherRef.current?.();
      } catch {
        // Never block hand-in if local draft flush fails.
      }
      if (!lebtRef.current) return;
      if (hatBackendProbe) {
        try {
          await probeAbgeben(probeId);
          leereAktiveProbe();
        } catch (e) {
          if (lebtRef.current) {
            setStatusFehler(e instanceof Error ? e.message : String(e));
          }
          return;
        }
      }
      if (!lebtRef.current) return;
      setPausiert(false);
      setAbgegeben(true);
    } finally {
      abgabeLaeuftRef.current = false;
    }
  }, [abgegeben, hatBackendProbe, probeId]);

  function klickeAbgeben() {
    if (abgegeben) return;
    if (teile.length > 0 && bearbeitetAnzahl < teile.length) {
      setAbgabeBestaetigen(true);
      return;
    }
    void fuehreAbgabeAus();
  }

  function handlePauseChange(jetztPausiert: boolean) {
    setPausiert(jetztPausiert);
    if (!hatBackendProbe || abgegeben) return;
    const aktion = jetztPausiert ? probePausieren(probeId) : probeWeiter(probeId);
    void aktion.then(() => ladeAktiveProbe()).catch(() => {});
  }

  function handleSchliessen() {
    if (hatBackendProbe && !abgegeben && !pausiert) {
      setPausiert(true);
      void probePausieren(probeId)
        .then(() => ladeAktiveProbe())
        .catch(() => {});
    }
    onSchliessen();
  }

  function handlePunkteChange(nr: string, max: number, roh: string) {
    const geparst = Number(roh.replace(",", "."));
    const sicher = Number.isFinite(geparst) ? Math.min(Math.max(0, max), Math.max(0, geparst)) : 0;
    setPunkteStand((prev) => ({ ...prev, [nr]: sicher }));
    setPunkteGespeichert(false);
  }

  async function speichereSelbstbewertung() {
    if (!hatBackendProbe || punkteSpeichert) return;
    setPunkteSpeichert(true);
    setStatusFehler(null);
    try {
      for (const t of teile) {
        await probeKorrigieren(probeId, t.nr, punkteStand[t.nr] ?? 0);
      }
      if (lebtRef.current) setPunkteGespeichert(true);
    } catch (e) {
      if (lebtRef.current) {
        setStatusFehler(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (lebtRef.current) setPunkteSpeichert(false);
    }
  }

  const bilanzAufgaben: BilanzAufgabe[] = useMemo(
    () =>
      teile.map((t) => ({
        nr: t.nr,
        titel: t.titel ?? null,
        thema: t.themen[0] ?? t.familie ?? t.titel ?? null,
        erreicht: punkteStand[t.nr] ?? 0,
        max: t.punkte,
        hinweis:
          punkteStand[t.nr] !== undefined
            ? uebersetze(sprache, "Selbstbewertung eingetragen.", "Self-assessment entered.")
            : uebersetze(
                sprache,
                "Bereit zur Selbstkorrektur oder Schritt-für-Schritt-Zerlegung.",
                "Ready for self-grading or step-by-step breakdown.",
              ),
      })),
    [teile, punkteStand, sprache],
  );

  return (
    <div className="pruef-whiteboard" data-testid="pruef-whiteboard" data-abgegeben={abgegeben ? "true" : "false"}>
      <PruefKopfLeiste
        titel={titel}
        aufgabenAnzahl={teile.length}
        initialZeitAktiv={initialZeitAktiv}
        initialDauerMin={initialDauerMin}
        initialLaeuft={!initialPausiert}
        externRestS={externRestS}
        externVergangenS={externVergangenS}
        ansicht={ansicht}
        onAnsichtChange={setAnsicht}
        schreibModus={schreibModus}
        onSchreibModusChange={setSchreibModus}
        hilfsmittel={hilfsmittel}
        hilfsmittelOffen={hilfsmittelOffen}
        onHilfsmittelToggle={() => erlaubt && setHilfsmittelOffen((v) => !v)}
        abgegeben={abgegeben}
        onAbgeben={klickeAbgeben}
        onZeitAbgelaufen={() => void fuehreAbgabeAus()}
        onPauseChange={handlePauseChange}
      />

      <div className="pruef-info-balken" role="status" data-testid="pruef-info-balken">
        <div className="pruef-info-zeile">
          <span className="klein">
            {quelleLabel ?? tx(`${teile.length} Aufgaben`, `${teile.length} tasks`)} · {hilfsmittelHinweis}
            {aufgespart
              ? abgegeben
                ? tx(" · Altprüfung als bearbeitet markiert.", " · Past exam marked as worked through.")
                : tx(" · Aufgespart (wird erst nach Abgabe markiert).", " · Saved for later (only marked after hand-in).")
              : ""}
          </span>
          <div className="pruef-info-aktionen">
            <button
              type="button"
              className="pruef-kopf-knopf"
              aria-expanded={infoOffen}
              title={tx("Prüfungsdetails ein- oder ausblenden", "Show or hide exam details")}
              aria-label={tx("Prüfungsdetails umschalten", "Toggle exam details")}
              onClick={() => setInfoOffen((v) => !v)}
            >
              {infoOffen ? tx("Details ausblenden", "Hide details") : tx("Info", "Info")}
            </button>
            <button
              type="button"
              className="pruef-kopf-knopf"
              title={tx("Prüfungs-Whiteboard schließen", "Close exam whiteboard")}
              aria-label={tx("Prüfungs-Whiteboard schließen", "Close exam whiteboard")}
              onClick={handleSchliessen}
            >
              {tx("Schließen", "Close")}
            </button>
          </div>
        </div>
        {infoOffen && (
          <ul className="pruef-info-liste klein gedaempft">
            <li>{tx("Quelle:", "Source:")} {quelleLabel ?? titel}</li>
            <li>{hilfsmittelHinweis}</li>
            <li>
              {tx("Aufgespart-Status:", "Saved-for-later status:")}{" "}
              {aufgespart
                ? abgegeben
                  ? tx("Nach Abgabe auf bearbeitet gesetzt.", "Marked as worked through after hand-in.")
                  : tx("Noch unberührt — bleibt bei Pause geschützt.", "Still untouched — stays protected while paused.")
                : tx("Freigegebene Prüfung", "Unlocked exam")}
            </li>
            <li>
              {tx("Tutor-Status:", "Tutor status:")}{" "}
              {abgegeben
                ? tx("Freigeschaltet für Auswertung & Musterlösung.", "Unlocked for grading & sample solution.")
                : tx("Hart stummgeschaltet im Kern bis zur Abgabe.", "Hard-muted in core until hand-in.")}
            </li>
          </ul>
        )}
        {statusFehler && (
          <p className="fehler klein" role="alert">
            {statusFehler}
          </p>
        )}
      </div>

      {pausiert && !abgegeben && (
        <div className="pruef-pause-banner" role="status" data-testid="pruef-pause-banner">
          <strong>{tx("Prüfung pausiert", "Exam paused")}</strong>
          <span className="gedaempft klein">
            {tx(
              "Dein Stand ist zwischengespeichert. Klicke oben auf „Start“, um exakt hier weiterzumachen.",
              "Your progress is saved. Click “Start” above to continue right here.",
            )}
          </span>
        </div>
      )}

      <div className={`pruef-wb-raster${pausiert && !abgegeben ? " pruef-wb-pausiert" : ""}`}>
        {/* Left zone: Exam sheet & optional read-only Cortex aids */}
        <section className="pruef-kachel pruef-aufgaben-spalte" aria-label={tx("Prüfungsblatt", "Exam sheet")} data-ansicht={ansicht}>
          <header className="pruef-kachel-kopf">
            <h2 className="pruef-kachel-titel">{tx("Prüfungsblatt", "Exam sheet")}</h2>
            <span className="gedaempft klein">{ansicht === "seiten" ? tx("A4-Seiten", "A4 pages") : tx("Scrollen", "Scroll")}</span>
          </header>

          {hilfsmittelOffen && erlaubt && (
            <aside className="pruef-hilfsmittel-box" aria-label={tx("Erlaubte Hilfsmittel", "Allowed aids")}>
              <strong>{tx("Erlaubte Hilfsmittel (nur lesend)", "Allowed aids (read-only)")}</strong>
              <ul className="klein">
                {hilfsmittel.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </aside>
          )}

          <div className={`pruef-aufgaben-liste pruef-ansicht-${ansicht}`}>
            {teile.map((t) => (
              <article key={t.nr} className="pruef-aufgabe-seite">
                <div className="pruef-aufgabe-kopf">
                  <strong className="mono">{tx(`Aufgabe ${t.nr}`, `Task ${t.nr}`)}</strong>
                  <span className="gedaempft klein">{t.punkte} {tx("Punkte", "points")}</span>
                </div>
                {t.titel && <p className="pruef-aufgabe-titel">{t.titel}</p>}
                {t.link && <p className="gedaempft klein">{tx("Quelle:", "Source:")} {t.link}</p>}
              </article>
            ))}
          </div>
        </section>

        {/* Center zone: PruefblattKachel (board element `pruefblatt`) */}
        <PruefblattKachel
          probeId={probeId}
          titel={tx("Lösungsblatt", "Answer sheet")}
          teile={teile}
          schreibModus={schreibModus}
          zwischenKorrektur={zwischenKorrektur}
          abgegeben={abgegeben}
          speicherRef={speicherRef}
          onAntwortenStand={(done) => setBearbeitetAnzahl(done)}
        />

        {/* Right zone: Muted Tutor margin during exam -> Selbstbewertung + PruefbilanzKachel after hand-in */}
        {abgegeben ? (
          <div className="stapel pruefbilanz-kachel">
            {teile.length > 0 && (
              <section
                className="pruef-kachel"
                aria-label={tx("Selbstbewertung", "Self-assessment")}
                data-testid="pruef-selbstbewertung"
              >
                <header className="pruef-kachel-kopf">
                  <h2 className="pruef-kachel-titel">{tx("Selbstbewertung", "Self-assessment")}</h2>
                  <span className="gedaempft klein">{tx("Punkte je Aufgabe", "Points per task")}</span>
                </header>
                <ul className="pruefbilanz-liste">
                  {teile.map((t) => (
                    <li key={t.nr} className="pruefbilanz-zeile">
                      <div className="pruefbilanz-zeile-kopf">
                        <label htmlFor={`pruef-punkte-${t.nr}`}>
                          <strong className="mono">{tx(`A${t.nr}`, `T${t.nr}`)}</strong>
                          {t.titel ? ` · ${t.titel}` : ""}
                        </label>
                        <div className="pruefung-zeile">
                          <input
                            id={`pruef-punkte-${t.nr}`}
                            type="number"
                            min={0}
                            max={t.punkte}
                            step={0.5}
                            value={punkteStand[t.nr] ?? 0}
                            aria-label={tx(`Erreichte Punkte Aufgabe ${t.nr}`, `Points achieved task ${t.nr}`)}
                            data-testid={`pruef-punkte-${t.nr}`}
                            style={{ width: "4.5rem" }}
                            onChange={(e) => handlePunkteChange(t.nr, t.punkte, e.target.value)}
                          />
                          <span className="mono klein gedaempft">/ {t.punkte} {tx("P", "pts")}</span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
                {hatBackendProbe && (
                  <div className="pruefung-zeile-abstand">
                    <span className="gedaempft klein">
                      {punkteGespeichert ? tx("Punkte im Protokoll gespeichert.", "Points saved to log.") : ""}
                    </span>
                    <button
                      type="button"
                      className="pruef-kopf-knopf aktiv"
                      data-testid="pruef-selbstbewertung-speichern"
                      disabled={punkteSpeichert}
                      onClick={() => void speichereSelbstbewertung()}
                    >
                      {punkteSpeichert ? tx("Speichert …", "Saving …") : tx("Punkte speichern", "Save points")}
                    </button>
                  </div>
                )}
              </section>
            )}
            <PruefbilanzKachel
              titel={tx("Auswertung & Bilanz", "Grading & summary")}
              probeId={hatBackendProbe ? probeId : null}
              cortex={cortex}
              aufgaben={bilanzAufgaben}
              minuten={initialZeitAktiv ? initialDauerMin : null}
              onAufgabeZerlegen={onAufgabeZerlegen}
              onNachuebungGestartet={onSchliessen}
            />
          </div>
        ) : (
          <aside className="pruef-kachel pruef-tutor-stumm" data-testid="pruef-tutor-stumm" aria-label={tx("Tutor stummgeschaltet", "Tutor muted")}>
            <header className="pruef-kachel-kopf">
              <h2 className="pruef-kachel-titel">{tx("Tutor", "Tutor")}</h2>
              <span className="pruef-stumm-badge">{tx("Stumm", "Muted")}</span>
            </header>
            <p className="gedaempft klein">
              {tx(
                "Prüfungsmodus aktiv — Tutor schweigt bis zur Abgabe. Im Kern sind alle Tutor-Anfragen bis zur Abgabe hart gesperrt.",
                "Exam mode active — Tutor stays silent until hand-in. All tutor requests are hard-blocked in core until hand-in.",
              )}
            </p>
            <div className="pruef-stumm-eingabe">
              <input
                type="text"
                disabled
                value=""
                readOnly
                placeholder={tx("Tutor-Hilfe ist während der Prüfung gesperrt.", "Tutor help is locked during the exam.")}
                aria-label={tx("Tutor-Eingabe während der Prüfung gesperrt", "Tutor input locked during the exam")}
              />
              <button
                type="button"
                disabled
                title={tx("Tutor-Hilfe ist während der Prüfung gesperrt", "Tutor help is locked during the exam")}
                aria-label={tx("Senden während der Prüfung gesperrt", "Send locked during the exam")}
              >
                {tx("Senden", "Send")}
              </button>
            </div>
          </aside>
        )}
      </div>

      {abgabeBestaetigen && (
        <Dialog
          className="dialog-fenster"
          label={tx("Wirklich abgeben?", "Hand in anyway?")}
          onSchliessen={() => setAbgabeBestaetigen(false)}
        >
          <div className="stapel">
            <h2>{tx("Wirklich abgeben?", "Hand in anyway?")}</h2>
            <p>
              {bearbeitetAnzahl === 0
                ? tx("Alle Aufgaben sind noch leer. Trotzdem abgeben?", "All tasks are still empty. Hand in anyway?")
                : tx(
                    `Es sind noch nicht alle Aufgaben markiert (${bearbeitetAnzahl} von ${teile.length}). Wirklich abgeben?`,
                    `Not all tasks are marked yet (${bearbeitetAnzahl} of ${teile.length}). Hand in anyway?`,
                  )}
            </p>
            <div className="zeile pruef-dialog-knoepfe">
              <button
                type="button"
                title={tx("Zurück zur Prüfung und weiterarbeiten", "Return to exam and keep working")}
                aria-label={tx("Weiterarbeiten", "Keep working")}
                onClick={() => setAbgabeBestaetigen(false)}
              >
                {tx("Weiterarbeiten", "Keep working")}
              </button>
              <button
                type="button"
                className="primaer"
                title={tx("Prüfung trotz offener Aufgaben jetzt abgeben", "Hand in exam now despite open tasks")}
                aria-label={tx("Trotzdem abgeben", "Hand in anyway")}
                onClick={() => void fuehreAbgabeAus()}
              >
                {tx("Trotzdem abgeben", "Hand in anyway")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
