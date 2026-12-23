import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Teilaufgabe } from "../api";
import { probeAbgeben, probePausieren, probeWeiter } from "../api";
import { Dialog } from "../design/Dialog";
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
 * - Right: Visibly muted Tutor margin until hand-in, then `PruefbilanzKachel`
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
  const [ansicht, setAnsicht] = useState<BlattAnsicht>("seiten");
  const [schreibModus, setSchreibModus] = useState<SchreibModus>(initialSchreibModus);
  const [hilfsmittelOffen, setHilfsmittelOffen] = useState(false);
  const [pausiert, setPausiert] = useState(initialPausiert);
  const [abgegeben, setAbgegeben] = useState(false);
  const [abgabeBestaetigen, setAbgabeBestaetigen] = useState(false);
  const [bearbeitetAnzahl, setBearbeitetAnzahl] = useState(0);
  const [infoOffen, setInfoOffen] = useState(false);
  const [statusFehler, setStatusFehler] = useState<string | null>(null);
  const speicherRef = useRef<(() => Promise<void>) | null>(null);
  const abgabeLaeuftRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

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
    ? `Prüfungsregeln aus Cortex: ${hilfsmittel.join(", ")} erlaubt.`
    : "Prüfungsregeln aus Cortex: Keine Hilfsmittel erlaubt.";

  const fuehreAbgabeAus = useCallback(async () => {
    if (abgabeLaeuftRef.current || abgegeben) return;
    abgabeLaeuftRef.current = true;
    setAbgabeBestaetigen(false);
    setStatusFehler(null);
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
        if (lebtRef.current) setStatusFehler(String(e));
      }
    }
    if (!lebtRef.current) return;
    setPausiert(false);
    setAbgegeben(true);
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

  const bilanzAufgaben: BilanzAufgabe[] = useMemo(
    () =>
      teile.map((t) => ({
        nr: t.nr,
        titel: t.titel ?? null,
        thema: t.themen[0] ?? t.familie ?? t.titel ?? null,
        erreicht: 0,
        max: t.punkte,
        hinweis: "Bereit zur Selbstkorrektur oder Schritt-für-Schritt-Zerlegung.",
      })),
    [teile],
  );

  return (
    <div className="pruef-whiteboard" data-testid="pruef-whiteboard" data-abgegeben={abgegeben ? "true" : "false"}>
      <PruefKopfLeiste
        titel={titel}
        aufgabenAnzahl={teile.length}
        initialZeitAktiv={initialZeitAktiv}
        initialDauerMin={initialDauerMin}
        initialLaeuft={!initialPausiert}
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
            {quelleLabel ?? `${teile.length} Aufgaben`} · {hilfsmittelHinweis}
            {aufgespart
              ? abgegeben
                ? " · Altprüfung als bearbeitet markiert."
                : " · Aufgespart (wird erst nach Abgabe markiert)."
              : ""}
          </span>
          <div className="pruef-info-aktionen">
            <button
              type="button"
              className="pruef-kopf-knopf"
              aria-expanded={infoOffen}
              title="Prüfungsdetails ein- oder ausblenden"
              aria-label="Prüfungsdetails umschalten"
              onClick={() => setInfoOffen((v) => !v)}
            >
              {infoOffen ? "Details ausblenden" : "Info"}
            </button>
            <button
              type="button"
              className="pruef-kopf-knopf"
              title="Prüfungs-Whiteboard schließen"
              aria-label="Prüfungs-Whiteboard schließen"
              onClick={onSchliessen}
            >
              Schließen
            </button>
          </div>
        </div>
        {infoOffen && (
          <ul className="pruef-info-liste klein gedaempft">
            <li>Quelle: {quelleLabel ?? titel}</li>
            <li>{hilfsmittelHinweis}</li>
            <li>
              Aufgespart-Status:{" "}
              {aufgespart
                ? abgegeben
                  ? "Nach Abgabe auf bearbeitet gesetzt."
                  : "Noch unberührt — bleibt bei Pause geschützt."
                : "Freigegebene Prüfung"}
            </li>
            <li>
              Tutor-Status:{" "}
              {abgegeben
                ? "Freigeschaltet für Auswertung & Musterlösung."
                : "Hart stummgeschaltet im Kern bis zur Abgabe."}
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
          <strong>Prüfung pausiert</strong>
          <span className="gedaempft klein">
            Dein Stand ist zwischengespeichert. Klicke oben auf „Start“, um exakt hier weiterzumachen.
          </span>
        </div>
      )}

      <div className={`pruef-wb-raster${pausiert && !abgegeben ? " pruef-wb-pausiert" : ""}`}>
        {/* Left zone: Exam sheet & optional read-only Cortex aids */}
        <section className="pruef-kachel pruef-aufgaben-spalte" aria-label="Prüfungsblatt" data-ansicht={ansicht}>
          <header className="pruef-kachel-kopf">
            <h2 className="pruef-kachel-titel">Prüfungsblatt</h2>
            <span className="gedaempft klein">{ansicht === "seiten" ? "A4-Seiten" : "Scrollen"}</span>
          </header>

          {hilfsmittelOffen && erlaubt && (
            <aside className="pruef-hilfsmittel-box" aria-label="Erlaubte Hilfsmittel">
              <strong>Erlaubte Hilfsmittel (nur lesend)</strong>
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
                  <strong className="mono">Aufgabe {t.nr}</strong>
                  <span className="gedaempft klein">{t.punkte} Punkte</span>
                </div>
                {t.titel && <p className="pruef-aufgabe-titel">{t.titel}</p>}
                {t.link && <p className="gedaempft klein">Quelle: {t.link}</p>}
              </article>
            ))}
          </div>
        </section>

        {/* Center zone: PruefblattKachel (board element `pruefblatt`) */}
        <PruefblattKachel
          probeId={probeId}
          titel="Lösungsblatt"
          teile={teile}
          schreibModus={schreibModus}
          zwischenKorrektur={zwischenKorrektur}
          abgegeben={abgegeben}
          speicherRef={speicherRef}
          onAntwortenStand={(done) => setBearbeitetAnzahl(done)}
        />

        {/* Right zone: Muted Tutor margin during exam -> PruefbilanzKachel after hand-in */}
        {abgegeben ? (
          <PruefbilanzKachel
            titel="Auswertung & Bilanz"
            probeId={hatBackendProbe ? probeId : null}
            cortex={cortex}
            aufgaben={bilanzAufgaben}
            minuten={initialZeitAktiv ? initialDauerMin : null}
            onAufgabeZerlegen={onAufgabeZerlegen}
            onNachuebungGestartet={onSchliessen}
          />
        ) : (
          <aside className="pruef-kachel pruef-tutor-stumm" data-testid="pruef-tutor-stumm" aria-label="Tutor stummgeschaltet">
            <header className="pruef-kachel-kopf">
              <h2 className="pruef-kachel-titel">Tutor</h2>
              <span className="pruef-stumm-badge">Stumm</span>
            </header>
            <p className="gedaempft klein">
              Prüfungsmodus aktiv — Tutor schweigt bis zur Abgabe. Im Kern sind alle Tutor-Anfragen bis zur Abgabe hart gesperrt.
            </p>
            <div className="pruef-stumm-eingabe">
              <input
                type="text"
                disabled
                value=""
                readOnly
                placeholder="Tutor-Hilfe ist während der Prüfung gesperrt."
                aria-label="Tutor-Eingabe während der Prüfung gesperrt"
              />
              <button
                type="button"
                disabled
                title="Tutor-Hilfe ist während der Prüfung gesperrt"
                aria-label="Senden während der Prüfung gesperrt"
              >
                Senden
              </button>
            </div>
          </aside>
        )}
      </div>

      {abgabeBestaetigen && (
        <Dialog
          className="dialog-fenster"
          label="Wirklich abgeben?"
          onSchliessen={() => setAbgabeBestaetigen(false)}
        >
          <div className="stapel">
            <h2>Wirklich abgeben?</h2>
            <p>
              {bearbeitetAnzahl === 0
                ? "Alle Aufgaben sind noch leer. Trotzdem abgeben?"
                : `Es sind noch nicht alle Aufgaben markiert (${bearbeitetAnzahl} von ${teile.length}). Wirklich abgeben?`}
            </p>
            <div className="zeile pruef-dialog-knoepfe">
              <button
                type="button"
                title="Zurück zur Prüfung und weiterarbeiten"
                aria-label="Weiterarbeiten"
                onClick={() => setAbgabeBestaetigen(false)}
              >
                Weiterarbeiten
              </button>
              <button
                type="button"
                className="primaer"
                title="Prüfung trotz offener Aufgaben jetzt abgeben"
                aria-label="Trotzdem abgeben"
                onClick={() => void fuehreAbgabeAus()}
              >
                Trotzdem abgeben
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
