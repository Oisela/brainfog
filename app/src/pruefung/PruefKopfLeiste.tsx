import { useEffect, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";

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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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

  const uhrAnzeige = abgegeben ? t("Abgegeben", "Handed in") : zeitAktiv ? formatiereUhr(restS) : formatiereUhr(vergangenS);

  return (
    <header className="pruef-kopf-leiste" data-testid="pruef-kopf-leiste">
      <div className="pruef-kopf-gruppe">
        <strong className="pruef-kopf-titel">{titel}</strong>

        <button
          type="button"
          className="pruef-kopf-knopf"
          aria-pressed={zeitAktiv}
          disabled={abgegeben}
          title={zeitAktiv ? t("Zeitlimit ausschalten (ohne Countdown)", "Disable time limit (no countdown)") : t("Zeitlimit einschalten", "Enable time limit")}
          aria-label={zeitAktiv ? t("Zeitlimit ausschalten", "Disable time limit") : t("Zeitlimit einschalten", "Enable time limit")}
          onClick={toggleZeitAktiv}
        >
          {zeitAktiv ? t("Zeit: AN", "Timer: ON") : t("Zeit: AUS", "Timer: OFF")}
        </button>

        <div
          className={`pruef-zeit-kachel${knapp ? " pruef-zeit-knapp" : ""}`}
          role="group"
          aria-label={t("Zeitsteuerung", "Timer controls")}
        >
          <span className="pruef-uhr-anzeige mono" data-testid="pruef-uhr-anzeige">
            {uhrAnzeige}
          </span>
          {knapp && (
            <span className="pruef-zeit-hinweis" role="status">
              {t("Noch unter 5 min", "Under 5 min left")}
            </span>
          )}
          <button
            type="button"
            className={`pruef-kopf-knopf${!laeuft && !abgegeben ? " aktiv" : ""}`}
            disabled={abgegeben}
            title={laeuft ? t("Prüfung pausieren", "Pause exam") : t("Prüfung starten oder fortsetzen", "Start or resume exam")}
            aria-label={laeuft ? t("Prüfung pausieren", "Pause exam") : t("Prüfung starten oder fortsetzen", "Start or resume exam")}
            onClick={togglePause}
          >
            {laeuft ? t("Pause", "Pause") : t("Start", "Start")}
          </button>
          <button
            type="button"
            className="pruef-kopf-knopf"
            disabled={abgegeben || (!laeuft && (zeitAktiv ? restS === dauerMin * 60 : vergangenS === 0))}
            title={t("Uhr stoppen und zurücksetzen", "Stop and reset timer")}
            aria-label={t("Uhr stoppen und zurücksetzen", "Stop and reset timer")}
            onClick={stoppeUhr}
          >
            {t("Stopp", "Stop")}
          </button>
          {zeitAktiv && (
            <>
              <span className="pruef-dauer-gruppe" role="group" aria-label={t("Prüfungsdauer", "Exam duration")}>
                {([60, 90, 120] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className="pruef-kopf-knopf"
                    disabled={laeuft || abgegeben}
                    aria-pressed={dauerMin === m}
                    title={t(`Prüfungsdauer auf ${m} Minuten setzen`, `Set exam duration to ${m} minutes`)}
                    aria-label={t(`Prüfungsdauer ${m} Minuten`, `Exam duration ${m} minutes`)}
                    onClick={() => waehleDauer(m)}
                  >
                    {m}m
                  </button>
                ))}
              </span>
              <span className="gedaempft klein">~{proAufgabe} {t("min/Aufg.", "min/task")}</span>
            </>
          )}
        </div>
      </div>

      <div className="pruef-kopf-gruppe pruef-kopf-rechts">
        <span className="pruef-umschalter" role="group" aria-label={t("Blattansicht", "Sheet view")}>
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={ansicht === "seiten"}
            title={t("Aufgabenblatt als einzelne A4-Seiten anzeigen", "Show exam sheet as individual A4 pages")}
            aria-label={t("Ansicht Seiten", "Pages view")}
            onClick={() => onAnsichtChange("seiten")}
          >
            {t("Seiten", "Pages")}
          </button>
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={ansicht === "scrollen"}
            title={t("Aufgabenblatt fortlaufend scrollen", "Scroll exam sheet continuously")}
            aria-label={t("Ansicht Scrollen", "Scroll view")}
            onClick={() => onAnsichtChange("scrollen")}
          >
            {t("Scrollen", "Scroll")}
          </button>
        </span>

        <span className="pruef-umschalter" role="group" aria-label={t("Schreibmodus", "Writing mode")}>
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={schreibModus === "app"}
            title={t("Direkt in der App auf dem Lösungsblatt schreiben", "Write directly on the answer sheet in the app")}
            aria-label={t("In der App schreiben", "Write in the app")}
            onClick={() => onSchreibModusChange("app")}
          >
            {t("In der App", "In the app")}
          </button>
          <button
            type="button"
            className="pruef-kopf-knopf"
            aria-pressed={schreibModus === "papier"}
            title={t("Auf Papier oder externem Gerät rechnen", "Work on paper or an external device")}
            aria-label={t("Auf Papier oder extern rechnen", "Work on paper or externally")}
            onClick={() => onSchreibModusChange("papier")}
          >
            {t("Auf Papier", "On paper")}
          </button>
        </span>

        <button
          type="button"
          className="pruef-kopf-knopf"
          disabled={!erlaubt}
          aria-pressed={erlaubt && hilfsmittelOffen}
          title={
            erlaubt
              ? t(`Erlaubte Hilfsmittel anzeigen: ${hilfsmittel.join(", ")}`, `Show allowed aids: ${hilfsmittel.join(", ")}`)
              : t("Keine Hilfsmittel erlaubt", "No aids allowed")
          }
          aria-label={erlaubt ? t("Erlaubte Hilfsmittel umschalten", "Toggle allowed aids") : t("Keine Hilfsmittel erlaubt", "No aids allowed")}
          onClick={onHilfsmittelToggle}
        >
          {t("Hilfsmittel", "Aids")}
        </button>

        <button
          type="button"
          className="primaer pruef-kopf-abgeben"
          disabled={abgegeben}
          title={abgegeben ? t("Prüfung wurde bereits abgegeben", "Exam has already been handed in") : t("Prüfung jetzt abgeben und auswerten", "Hand in and grade exam now")}
          aria-label={abgegeben ? t("Prüfung abgegeben", "Exam handed in") : t("Prüfung abgeben", "Hand in exam")}
          onClick={onAbgeben}
        >
          {abgegeben ? t("Abgegeben", "Handed in") : t("Abgeben", "Hand in")}
        </button>
      </div>
    </header>
  );
}
