import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lernpauseMerken, pomodoroLesen, type PomodoroLaengen } from "../einstellungen/befehle";
import { pausenErfolg, type PausenErfolg } from "./erfolg";
import { lerntGerade, regung } from "./lernt";
import { PausenBaum } from "./PausenBaum";
import { pauseDauerText, timerStore } from "./timerStore";
import { MAX_SCHRITT_MS, restText, schritt, START, type Laengen, type Uhr } from "./uhr";
import "./pausen.css";

const TAKT_MS = 1000;
const REGUNGEN = ["keydown", "pointerdown", "pointermove", "wheel"] as const;

function alsLaengen(l: PomodoroLaengen): Laengen | null {
  return l.an ? { arbeitMs: l.arbeit_min * 60_000, pauseMs: l.pause_min * 60_000 } : null;
}

/** Hidden or in the background the clock stands: it runs only with the eyes on the app. */
function siehtHin(): boolean {
  return document.visibilityState === "visible" && document.hasFocus();
}

interface Props {
  /** Something else needs the screen now (the feedback dialog): the clock waits. */
  gesperrt: boolean;
}

/**
 * Counts real learning in the background, nothing of it is visible, and darkens the screen for a
 * break when the work phase is over. Lives in the shell, so it does not care which view or mode
 * is underneath. While a break shows it takes every key, so nothing underneath reacts: Esc ends
 * the break and not focus mode, Enter does not send an answer.
 */
export function PausenUhr({ gesperrt }: Props) {
  const [sprache] = useAppSprache();
  const manu = useSyncExternalStore(timerStore.abonniere, timerStore.zustand);
  const manuAktiv = manu.status === "laeuft" || manu.status === "pause";
  const manuAktivRef = useRef(manuAktiv);
  manuAktivRef.current = manuAktiv;
  const [uhr, setUhr] = useState<Uhr>(START);
  const uhrRef = useRef(uhr);
  const arbeitsbeginn = useRef(0);
  const [erfolg, setErfolg] = useState<PausenErfolg | "fehler" | null>(null);
  const manuPause = manu.status === "pause";
  const inPause = manuPause || uhr.phase === "pause";
  const laengen = useRef<Laengen | null>(null);
  const gesperrtRef = useRef(gesperrt);
  gesperrtRef.current = gesperrt;
  const flaeche = useRef<HTMLDivElement>(null);

  function setze(neu: Uhr) {
    const alt = uhrRef.current;
    uhrRef.current = neu;
    // During work nothing is drawn, so a whole phase passes without a render.
    if (alt.phase === "pause" || neu.phase === "pause") setUhr(neu);
    if (alt.phase === "pause" && neu.phase === "arbeit") {
      const sekunden = Math.round((alt.vorbeiMs + TAKT_MS) / 1000);
      lernpauseMerken(sekunden).catch(() => {});
    }
  }

  useEffect(() => {
    const lade = () =>
      pomodoroLesen().then(
        (l) => {
          laengen.current = alsLaengen(l);
        },
        () => {},
      );
    void lade();
    let letzter = Date.now();
    let lernte = false;
    const takt = window.setInterval(() => {
      const jetzt = Date.now();
      const dt = Math.max(0, jetzt - letzter);
      letzter = jetzt;
      const lernt = !gesperrtRef.current && !manuAktivRef.current && siehtHin() && lerntGerade(jetzt);
      // Settings change in another view, so a new start of learning is the moment to read them.
      if (lernt && !lernte) void lade();
      lernte = lernt;
      const alt = uhrRef.current;
      const neu = schritt(alt, dt, lernt, laengen.current);
      if (alt.phase === "arbeit" && alt.arbeitMs === 0 && neu.phase === "arbeit" && neu.arbeitMs > 0) {
        arbeitsbeginn.current = jetzt - Math.min(dt, MAX_SCHRITT_MS);
      }
      setze(neu);
    }, TAKT_MS);
    return () => window.clearInterval(takt);
  }, []);

  useEffect(() => {
    const melde = () => regung();
    for (const art of REGUNGEN) window.addEventListener(art, melde, { capture: true, passive: true });
    return () => {
      for (const art of REGUNGEN) window.removeEventListener(art, melde, { capture: true });
    };
  }, []);

  useEffect(() => {
    if (!inPause) {
      setErfolg(null);
      return;
    }
    let aktiv = true;
    const seit = manuPause ? manu.startZeit : arbeitsbeginn.current;
    void pausenErfolg(seit).then(
      (daten) => {
        if (aktiv) setErfolg(daten);
      },
      () => {
        if (aktiv) setErfolg("fehler");
      },
    );
    return () => {
      aktiv = false;
    };
  }, [inPause, manuPause, manu.startZeit]);

  // Lives here and not in the header, which is gone in focus mode.
  const ansage = (
    <p className="unsichtbar" aria-live="polite" data-testid="timer-ansage">
      {inPause
        ? uebersetze(sprache, "Pause läuft", "Break running")
        : manu.status === "pausiert"
          ? uebersetze(sprache, "Timer angehalten", "Timer paused")
          : manu.status === "bereit"
            ? uebersetze(sprache, "Timer bereit", "Timer ready")
            : manu.modus === "fokus"
              ? uebersetze(sprache, "Fokus läuft", "Focus running")
              : uebersetze(sprache, "Pomodoro läuft", "Pomodoro running")}
    </p>
  );
  if (!inPause) return <>{ansage}</>;
  const gesamtMs = manuPause ? manu.pauseZielMs : laengen.current?.pauseMs ?? 0;
  const vorbeiMs = manuPause ? manu.vergangenMs : uhr.phase === "pause" ? uhr.vorbeiMs : 0;
  const restMs = Math.max(0, gesamtMs - vorbeiMs);
  const fortschritt = gesamtMs > 0 ? Math.max(0, Math.min(1, vorbeiMs / gesamtMs)) : 0;
  const beende = () => {
    if (manuPause) timerStore.beendePause();
    else setze(START);
  };
  const fokusMin = manuPause && manu.modus === "fokus" ? Math.round(manu.gearbeitetMs / 60_000) : 0;
  const daten = erfolg === "fehler" ? null : erfolg;
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <>
      {ansage}
      <Dialog
        ref={flaeche}
        portal
        schleier={false}
        fangTasten
        className="pause-flaeche"
        label={t("Pause", "Break")}
        data-testid="pause-flaeche"
        fokusAuf={flaeche}
        onClick={beende}
        onSchliessen={beende}
      >
        <PausenBaum fortschritt={fortschritt} />
        <p className="pause-rest" role="timer" aria-live="off">
          {t(`Pause · noch ${restText(restMs)}`, `Break · ${restText(restMs)} left`)}
        </p>
        {fokusMin > 0 && (
          <p className="pause-fokus-info">
            {t(
              `${fokusMin} min Fokus → ${pauseDauerText(manu.pauseZielMs)} Pause`,
              `${fokusMin} min focus → ${pauseDauerText(manu.pauseZielMs)} break`,
            )}
          </p>
        )}
        <div role="status" className="pause-erfolg">
          {daten && (
            <>
              <p className="pause-satz">{daten.satz ?? t("Zeit zum Durchatmen.", "Time to take a breath.")}</p>
              <p className="pause-allein">{t(`${daten.allein} allein heute`, `${daten.allein} solo today`)}</p>
            </>
          )}
          {erfolg === "fehler" && (
            <p className="pause-satz">
              {t("Dein Fortschritt konnte gerade nicht geladen werden.", "Could not load your progress right now.")}
            </p>
          )}
        </div>
        <button type="button" className="pause-knopf">
          {t("Pause beenden", "End break")}
          <kbd>Esc</kbd>
        </button>
      </Dialog>
    </>
  );
}
