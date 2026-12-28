import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { beobachteDialoge, obersterDialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { useFokusFalle } from "../design/useFokusFalle";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { ansichtStand } from "../layout/ansichtStand";
import { fokusPauseMs, pauseDauerText, POMODORO_PRESETS, timerStore, zeitText } from "./timerStore";
import "./pausen.css";

const UMFANG = 2 * Math.PI * 80;

/**
 * Header timer beside Feedback and Focus mode (4. 12.):
 * - Fokus: counts up quietly (header shows only a subtle dot so the clock never pulls you out of flow);
 *   opening it shows the round dial, and stopping launches 1/5 of the worked time as a break.
 * - Pomodoro: configurable work/break minutes on a round dial, triggers the break overlay automatically.
 */
export function TimerKnopf() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const s = useSyncExternalStore(timerStore.abonniere, timerStore.zustand);
  const [offen, setOffen] = useState(false);
  const [ort, setOrt] = useState({ top: 48, right: 12 });
  const [arbeit, setArbeit] = useState(String(s.arbeitMin));
  const [pause, setPause] = useState(String(s.pauseMin));
  const wrap = useRef<HTMLDivElement>(null);
  const feldRef = useRef<HTMLDivElement>(null);
  const aussenKlick = useRef(false);

  useEffect(() => {
    setArbeit(String(s.arbeitMin));
    setPause(String(s.pauseMin));
  }, [offen, s.arbeitMin, s.pauseMin]);

  useEffect(() => {
    if (!offen) return;
    aussenKlick.current = false;
    const platziere = () => {
      const r = wrap.current?.getBoundingClientRect();
      if (!r) return;
      setOrt({ top: r.bottom + 8, right: Math.max(8, window.innerWidth - r.right) });
    };
    platziere();
    const schliesseLeise = () => {
      aussenKlick.current = true;
      setOffen(false);
    };
    if (obersterDialog() !== null) {
      schliesseLeise();
      return;
    }
    const zu = (e: PointerEvent) => {
      if (obersterDialog() !== null) {
        schliesseLeise();
        return;
      }
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !feldRef.current?.contains(t)) {
        schliesseLeise();
      }
    };
    const abDialog = beobachteDialoge(() => {
      if (obersterDialog() !== null) schliesseLeise();
    });
    const abAnsicht = ansichtStand.abonniere(schliesseLeise);
    window.addEventListener("resize", platziere);
    document.addEventListener("pointerdown", zu, true);
    return () => {
      abDialog();
      abAnsicht();
      window.removeEventListener("resize", platziere);
      document.removeEventListener("pointerdown", zu, true);
    };
  }, [offen]);

  // The popup hangs at the end of the body, so Tab alone would never reach it.
  useFokusFalle({
    containerRef: feldRef,
    offen,
    onSchliessen: () => setOffen(false),
    istAktiv: () => obersterDialog() === null,
    fokusZurueck: () => !aussenKlick.current && obersterDialog() === null,
  });

  const istFokus = s.modus === "fokus";
  const aktiv = s.status === "laeuft" || s.status === "pausiert";
  const restMs = Math.max(0, s.arbeitMin * 60_000 - s.vergangenMs);
  const anzeigeMs = istFokus ? s.vergangenMs : restMs;
  const fokusPauseLabel = pauseDauerText(fokusPauseMs(s.vergangenMs));
  // In Fokus work mode keep the header free of ticking digits so checking the time is a deliberate stop.
  const kopfZeit =
    s.status === "pause"
      ? zeitText(s.pauseZielMs - s.vergangenMs)
      : aktiv && !istFokus
        ? zeitText(anzeigeMs)
        : null;

  const fortschritt = istFokus
    ? s.status === "bereit"
      ? 0
      : Math.max(0.02, (s.vergangenMs % 3_600_000) / 3_600_000)
    : s.status === "bereit"
      ? 1
      : Math.max(0, Math.min(1, restMs / (s.arbeitMin * 60_000)));

  function uebernimmLaengen() {
    const a = Number(arbeit);
    const p = Number(pause);
    if (arbeit.trim() !== "" && pause.trim() !== "" && Number.isFinite(a) && Number.isFinite(p) && a >= 1 && p >= 1) {
      timerStore.setzeLaengen(a, p);
    }
    const aktuell = timerStore.zustand();
    setArbeit(String(aktuell.arbeitMin));
    setPause(String(aktuell.pauseMin));
  }

  /** Arrows only move the focus: choosing a mode resets a running timer, so that stays with Enter. */
  function reiterTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>('[role="tab"]:not(:focus)')?.focus();
  }

  function setzeZurueck() {
    // The reset button disappears, so the focus goes to Start.
    feldRef.current?.querySelector<HTMLElement>(".timer-knoepfe > .primaer")?.focus();
    timerStore.zuruecksetzen();
  }

  function stoppeUndPause() {
    setOffen(false);
    timerStore.startePause();
  }

  return (
    <div className="timer-wrap" ref={wrap}>
      <button
        type="button"
        className={`kopf-knopf timer-knopf${aktiv ? " aktiv" : ""}`}
        aria-label="Timer"
        aria-expanded={offen}
        aria-haspopup="dialog"
        title={
          aktiv
            ? istFokus
              ? t("Fokus läuft – klicken zum Nachsehen & Stoppen", "Focus running — click to check or stop")
              : `Pomodoro (${zeitText(anzeigeMs)})`
            : t("Timer (Fokus & Pomodoro)", "Timer (Focus & Pomodoro)")
        }
        onClick={() => setOffen((o) => !o)}
      >
        <svg className="symbol" viewBox="0 0 20 20" width={18} height={18} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="10" cy="11" r="6.5" />
          <path d="M10 7.5V11l2.5 1.5M8 2.5h4" />
        </svg>
        {kopfZeit && <span className="timer-kopf-zeit">{kopfZeit}</span>}
        {aktiv && istFokus && <span className="timer-punkt" aria-hidden="true" />}
      </button>

      {offen &&
        createPortal(
          <div ref={feldRef} className="timer-feld" role="dialog" aria-label="Timer" style={{ top: ort.top, right: ort.right }}>
          <div className="timer-kopfzeile">
            <div className="timer-modi" role="tablist" aria-label={t("Timer-Modus", "Timer mode")} onKeyDown={reiterTaste}>
              <button type="button" role="tab" aria-selected={istFokus} tabIndex={istFokus ? 0 : -1} onClick={() => timerStore.setzeModus("fokus")}>
                {t("Fokus", "Focus")}
              </button>
              <button type="button" role="tab" aria-selected={!istFokus} tabIndex={istFokus ? -1 : 0} onClick={() => timerStore.setzeModus("pomodoro")}>
                Pomodoro
              </button>
            </div>
            <Hilfe
              name={t("Timer-Modus", "Timer mode")}
              text={t(
                "Fokus zählt deine Lernzeit leise mit. Beim Stoppen startet automatisch eine Pause von 1/5 deiner Lernzeit (mind. 2 min — z. B. 25 min Fokus → 5 min Pause). Abbruch beendet ohne Pause.",
                "Focus quietly tracks your study time. Stopping automatically starts a break of 1/5 of your study time (at least 2 min — e.g. 25 min focus → 5 min break). Cancel stops without a break.",
              )}
            />
          </div>

          <div className="timer-mitte">
            <div className={`timer-uhr${s.status === "laeuft" ? " laeuft" : ""}`}>
              <svg className="timer-ring" viewBox="0 0 180 180" aria-hidden="true">
                <circle className="timer-ring-spur" cx="90" cy="90" r="80" />
                <circle
                  className="timer-ring-stand"
                  cx="90"
                  cy="90"
                  r="80"
                  strokeDasharray={UMFANG}
                  strokeDashoffset={UMFANG * (1 - fortschritt)}
                />
              </svg>
              <div className="timer-uhr-innen">
                <div className="timer-zeit" role="timer" aria-live="off">
                  {zeitText(anzeigeMs)}
                </div>
                <span className="klein gedaempft">
                  {s.status === "laeuft" ? t("läuft", "running") : s.status === "pausiert" ? t("angehalten", "paused") : s.status === "pause" ? t("Pause", "Break") : t("bereit", "ready")}
                </span>
              </div>
            </div>

            <div className="timer-knoepfe">
              {aktiv && (
                <button type="button" aria-label={t("Zurücksetzen", "Reset")} title={t("Abbrechen ohne Pause", "Cancel without break")} onClick={setzeZurueck}>
                  {t("Abbruch", "Cancel")}
                </button>
              )}
              {s.status === "laeuft" ? (
                <button type="button" className="primaer" aria-label={t("Anhalten", "Pause")} title={t("Timer kurz anhalten", "Pause timer")} onClick={() => timerStore.pausiere()}>
                  {t("Halt", "Pause")}
                </button>
              ) : (
                <button type="button" className="primaer" aria-label={s.status === "pausiert" ? t("Weiter", "Resume") : t("Starten", "Start")} onClick={() => timerStore.starte()}>
                  {s.status === "pausiert" ? t("Weiter", "Resume") : t("Starten", "Start")}
                </button>
              )}
              {aktiv && (
                <button
                  type="button"
                  aria-label={
                    istFokus
                      ? t(`Stoppen und ${fokusPauseLabel} Pause starten (1/5)`, `Stop and start ${fokusPauseLabel} break (1/5)`)
                      : t(`Stoppen und ${s.pauseMin} min Pause starten`, `Stop and start ${s.pauseMin} min break`)
                  }
                  title={
                    istFokus
                      ? t(`Stopp → ${fokusPauseLabel} Pause (1/5)`, `Stop → ${fokusPauseLabel} break (1/5)`)
                      : t(`Stopp → ${s.pauseMin} min Pause`, `Stop → ${s.pauseMin} min break`)
                  }
                  onClick={stoppeUndPause}
                >
                  {t("Pause", "Break")}
                </button>
              )}
            </div>

            {istFokus && (
              <p className="klein gedaempft timer-hinweis">
                {aktiv
                  ? t(
                      `Stopp → ${fokusPauseLabel} Pause (1/5 der Fokuszeit)`,
                      `Stop → ${fokusPauseLabel} break (1/5 of focus time)`,
                    )
                  : t(
                      "Zählt leise mit · Stopp startet mind. 2 min Pause.",
                      "Counts quietly · Stop starts at least a 2 min break.",
                    )}
              </p>
            )}
          </div>

          {!istFokus && (
            <div className="timer-laengen">
              <div className="auswahl timer-presets" role="group" aria-label={t("Lernblock-Vorlagen", "Study block presets")}>
                {POMODORO_PRESETS.map((p) => (
                  <button
                    key={`${p.arbeitMin}/${p.pauseMin}`}
                    type="button"
                    aria-pressed={s.arbeitMin === p.arbeitMin && s.pauseMin === p.pauseMin}
                    aria-label={t(
                      `${p.arbeitMin} Minuten Lernen, ${p.pauseMin} Minuten Pause`,
                      `${p.arbeitMin} minutes study, ${p.pauseMin} minutes break`,
                    )}
                    onClick={() => timerStore.setzeLaengen(p.arbeitMin, p.pauseMin)}
                  >
                    {p.arbeitMin}/{p.pauseMin}
                  </button>
                ))}
              </div>
              <label>
                <span className="klein gedaempft">{t("Lernen", "Study")}</span>
                <span className="timer-min">
                  <input
                    type="number"
                    min={1}
                    max={240}
                    value={arbeit}
                    onChange={(e) => setArbeit(e.target.value)}
                    onBlur={uebernimmLaengen}
                    onKeyDown={(e) => e.key === "Enter" && uebernimmLaengen()}
                  />
                  min
                </span>
              </label>
              <label>
                <span className="klein gedaempft">{t("Pause", "Break")}</span>
                <span className="timer-min">
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={pause}
                    onChange={(e) => setPause(e.target.value)}
                    onBlur={uebernimmLaengen}
                    onKeyDown={(e) => e.key === "Enter" && uebernimmLaengen()}
                  />
                  min
                </span>
              </label>
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
