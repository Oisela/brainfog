import { useEffect, useState } from "react";

export type BlattAnsicht = "seiten" | "scrollen";
export type SchreibModus = "app" | "papier";

export interface PruefKopfLeisteProps {
  titel: string;
  aufgabenAnzahl: number;
  initialZeitAktiv?: boolean;
  initialDauerMin?: number;
  initialLaeuft?: boolean;
  /** Optional remaining seconds synced from backend `probe_uhr` on resume. */
  externRestS?: number | null;
  /** Optional elapsed seconds synced from backend `probe_uhr` on resume. */
  externVergangenS?: number | null;
  ansicht: BlattAnsicht;
  onAnsichtChange: (ansicht: BlattAnsicht) => void;
  schreibModus: SchreibModus;
  onSchreibModusChange: (modus: SchreibModus) => void;
  /** Allowed aids from Cortex; empty or only "nichts" disables the aids button. */
  hilfsmittel: string[];
  hilfsmittelOffen: boolean;
  onHilfsmittelToggle: () => void;
  abgegeben: boolean;
  onAbgeben: () => void;
  /** Optional callback when timer hits 00:00 (auto hand-in). Defaults to `onAbgeben`. */
  onZeitAbgelaufen?: () => void;
  /** Optional callbacks synced with backend `probe_pausieren` / `probe_weiter`. */
  onPauseChange?: (pausiert: boolean) => void;
  onZeitAktivChange?: (aktiv: boolean) => void;
}

export function formatiereUhr(sekunden: number): string {
  const s = Math.max(0, Math.floor(sekunden));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
    : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function hatErlaubteHilfsmittel(hilfsmittel: string[]): boolean {
  return hilfsmittel.some((h) => {
    const k = h.trim().toLowerCase();
    return k.length > 0 && k !== "nichts" && k !== "keine" && k !== "keine hilfsmittel";
  });
}

/**
 * Productive exam header bar (WF3):
 * - Calm timer with `Zeit: AN/AUS`, `Start/Pause`, `Stopp`, duration presets and 00:00 auto-hand-in
 * - View switcher (`Seiten · Scrollen`) & write-mode switcher (`In der App · Auf Papier`)
 * - Strict Cortex-backed `Hilfsmittel` button (disabled when none allowed)
 * - Right-anchored primary green `Abgeben` button that never clips on narrow viewports
 */
export function PruefKopfLeiste({
  titel,
  aufgabenAnzahl,
  initialZeitAktiv = true,
  initialDauerMin = 90,
  initialLaeuft = true,
  externRestS = null,
  externVergangenS = null,
  ansicht,
  onAnsichtChange,
  schreibModus,
  onSchreibModusChange,
  hilfsmittel,
  hilfsmittelOffen,
  onHilfsmittelToggle,
  abgegeben,
  onAbgeben,
  onZeitAbgelaufen,
  onPauseChange,
  onZeitAktivChange,
}: PruefKopfLeisteProps) {
  const [zeitAktiv, setZeitAktiv] = useState(initialZeitAktiv);
  const [dauerMin, setDauerMin] = useState(Math.max(1, Math.round(initialDauerMin)));
  const [restS, setRestS] = useState(
    externRestS != null && Number.isFinite(externRestS)
      ? Math.max(0, Math.floor(externRestS))
      : Math.max(1, Math.round(initialDauerMin)) * 60,
  );
  const [vergangenS, setVergangenS] = useState(
    externVergangenS != null && Number.isFinite(externVergangenS) ? Math.max(0, Math.floor(externVergangenS)) : 0,
  );
  const [laeuft, setLaeuft] = useState(initialLaeuft && !abgegeben);

  useEffect(() => {
    if (externRestS != null && Number.isFinite(externRestS)) {
      setRestS(Math.max(0, Math.floor(externRestS)));
    }
  }, [externRestS]);

  useEffect(() => {
    if (externVergangenS != null && Number.isFinite(externVergangenS)) {
      setVergangenS(Math.max(0, Math.floor(externVergangenS)));
    }
  }, [externVergangenS]);

  useEffect(() => {
    if (abgegeben) setLaeuft(false);
  }, [abgegeben]);

  useEffect(() => {
    if (!laeuft || abgegeben) return;
    const id = window.setInterval(() => {
      if (zeitAktiv) {
        setRestS((prev) => Math.max(0, prev - 1));
      } else {
        setVergangenS((prev) => prev + 1);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [zeitAktiv, laeuft, abgegeben]);

  useEffect(() => {
    if (zeitAktiv && laeuft && restS === 0 && !abgegeben) {
      setLaeuft(false);
      (onZeitAbgelaufen ?? onAbgeben)();
    }
  }, [zeitAktiv, laeuft, restS, abgegeben, onZeitAbgelaufen, onAbgeben]);

  const erlaubt = hatErlaubteHilfsmittel(hilfsmittel);
  const knapp = zeitAktiv && !abgegeben && restS > 0 && restS <= 300;
  const proAufgabe = aufgabenAnzahl > 0 ? Math.max(1, Math.round(dauerMin / aufgabenAnzahl)) : dauerMin;

  function toggleZeitAktiv() {
    if (abgegeben) return;
    const naechstes = !zeitAktiv;
    setZeitAktiv(naechstes);
    onZeitAktivChange?.(naechstes);
  }

  function togglePause() {
    if (abgegeben) return;
    const naechstes = !laeuft;
    setLaeuft(naechstes);
    onPauseChange?.(!naechstes);
  }

  function stoppeUhr() {
    if (abgegeben) return;
    setLaeuft(false);
    setRestS(dauerMin * 60);
    setVergangenS(0);
    onPauseChange?.(true);
  }

  function waehleDauer(min: number) {
    if (laeuft || abgegeben) return;
    setDauerMin(min);
    setRestS(min * 60);
  }

  const uhrAnzeige = abgegeben ? "Abgegeben" : zeitAktiv ? formatiereUhr(restS) : formatiereUhr(vergangenS);

  return (
    <header className="pruef-kopf-leiste" data-testid="pruef-kopf-leiste">
      <div className="pruef-kopf-gruppe">
        <strong className="pruef-kopf-titel">{titel}</strong>

        <button
          type="button"
          className="pruef-kopf-knopf"
          aria-pressed={zeitAktiv}
          disabled={abgegeben}
          title={zeitAktiv ? "Zeitlimit ausschalten (ohne Countdown)" : "Zeitlimit einschalten"}
          aria-label={zeitAktiv ? "Zeitlimit ausschalten" : "Zeitlimit einschalten"}
          onClick={toggleZeitAktiv}
        >
          {zeitAktiv ? "Zeit: AN" : "Zeit: AUS"}
        </button>

        <div
          className={`pruef-zeit-kachel${knapp ? " pruef-zeit-knapp" : ""}`}
          role="group"
          aria-label="Zeitsteuerung"
        >
          <span className="pruef-uhr-anzeige mono" data-testid="pruef-uhr-anzeige">
            {uhrAnzeige}
          </span>
          {knapp && (
            <span className="pruef-zeit-hinweis" role="status">
              Noch unter 5 min
            </span>
          )}
          <button
            type="button"
            className={`pruef-kopf-knopf${!laeuft && !abgegeben ? " aktiv" : ""}`}
            disabled={abgegeben}
            title={laeuft ? "Prüfung pausieren" : "Prüfung starten oder fortsetzen"}
            aria-label={laeuft ? "Prüfung pausieren" : "Prüfung starten oder fortsetzen"}
            onClick={togglePause}
          >
            {laeuft ? "Pause" : "Start"}
          </button>
          <button
            type="button"
            className="pruef-kopf-knopf"
            disabled={abgegeben || (!laeuft && (zeitAktiv ? restS === dauerMin * 60 : vergangenS === 0))}
            title="Uhr stoppen und zurücksetzen"
            aria-label="Uhr stoppen und zurücksetzen"
            onClick={stoppeUhr}
          >
            Stopp
          </button>
          {zeitAktiv && (
            <>
              <span className="pruef-dauer-gruppe" role="group" aria-label="Prüfungsdauer">
                {([60, 90, 120] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="pruef-kopf-knopf"
                    disabled={laeuft || abgegeben}
                    aria-pressed={dauerMin === m}
                    title={`Prüfungsdauer auf ${m} Minuten setzen`}
                    aria-label={`Prüfungsdauer ${m} Minuten`}
                    onClick={() => waehleDauer(m)}
                  >
                    {m}m
                  </button>
                ))}
              </span>
              <span className="gedaempft klein">~{proAufgabe} min/Aufg.</span>
            </>
          )}
        </div>
      </div>

      <div className="pruef-kopf-gruppe pruef-kopf-rechts">
        <span className="pruef-umschalter" role="group" aria-label="Blattansicht">
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={ansicht === "seiten"}
            title="Aufgabenblatt als einzelne A4-Seiten anzeigen"
            aria-label="Ansicht Seiten"
            onClick={() => onAnsichtChange("seiten")}
          >
            Seiten
          </button>
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={ansicht === "scrollen"}
            title="Aufgabenblatt fortlaufend scrollen"
            aria-label="Ansicht Scrollen"
            onClick={() => onAnsichtChange("scrollen")}
          >
            Scrollen
          </button>
        </span>

        <span className="pruef-umschalter" role="group" aria-label="Schreibmodus">
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={schreibModus === "app"}
            title="Direkt in der App auf dem Lösungsblatt schreiben"
            aria-label="In der App schreiben"
            onClick={() => onSchreibModusChange("app")}
          >
            In der App
          </button>
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={schreibModus === "papier"}
            title="Auf Papier oder externem Gerät rechnen"
            aria-label="Auf Papier oder extern rechnen"
            onClick={() => onSchreibModusChange("papier")}
          >
            Auf Papier
          </button>
        </span>

        <button
          type="button"
          className="pruef-kopf-knopf"
          disabled={!erlaubt}
          aria-pressed={erlaubt && hilfsmittelOffen}
          title={erlaubt ? `Erlaubte Hilfsmittel anzeigen: ${hilfsmittel.join(", ")}` : "Keine Hilfsmittel erlaubt"}
          aria-label={erlaubt ? "Erlaubte Hilfsmittel umschalten" : "Keine Hilfsmittel erlaubt"}
          onClick={onHilfsmittelToggle}
        >
          Hilfsmittel
        </button>

        <button
          type="button"
          className="primaer pruef-kopf-abgeben"
          disabled={abgegeben}
          title={abgegeben ? "Prüfung wurde bereits abgegeben" : "Prüfung jetzt abgeben und auswerten"}
          aria-label={abgegeben ? "Prüfung abgegeben" : "Prüfung abgeben"}
          onClick={onAbgeben}
        >
          {abgegeben ? "Abgegeben" : "Abgeben"}
        </button>
      </div>
    </header>
  );
}
