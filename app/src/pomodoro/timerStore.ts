import { lernpauseMerken, pomodoroLesen, pomodoroSetzen } from "../einstellungen/befehle";

export type TimerModus = "pomodoro" | "fokus";
export type TimerStatus = "bereit" | "laeuft" | "pausiert" | "pause";

export interface PomodoroPreset {
  readonly arbeitMin: number;
  readonly pauseMin: number;
}

export const POMODORO_PRESETS: readonly PomodoroPreset[] = [
  { arbeitMin: 15, pauseMin: 3 },
  { arbeitMin: 25, pauseMin: 5 },
  { arbeitMin: 50, pauseMin: 10 },
];

export interface TimerStand {
  modus: TimerModus;
  status: TimerStatus;
  arbeitMin: number;
  pauseMin: number;
  /** Elapsed ms in the current work or break phase. */
  vergangenMs: number;
  /** Break length in ms (Pomodoro: pauseMin; Fokus: 1/5 of worked time). */
  pauseZielMs: number;
  /** Worked ms of the completed focus block (shown in the break overlay). */
  gearbeitetMs: number;
  /** Timestamp when the work block started (for `pausenErfolg`). */
  startZeit: number;
}

/** 1/5 of worked time, at least 2 minutes (e.g. <10 min -> 2 min, 25 min -> 5 min, 50 min -> 10 min). */
export function fokusPauseMs(gearbeitetMs: number): number {
  return Math.max(2 * 60_000, Math.round(gearbeitetMs / 5));
}

/** Formats break milliseconds as "2 min" or "2:30 min" when seconds remain. */
export function pauseDauerText(ms: number): string {
  const sek = Math.max(0, Math.round(ms / 1000));
  const min = Math.floor(sek / 60);
  const rest = sek % 60;
  return rest === 0 ? `${min} min` : `${min}:${String(rest).padStart(2, "0")} min`;
}

/** Formats milliseconds as "25:00" or "1:04:12". */
export function zeitText(ms: number): string {
  const gesamt = Math.max(0, Math.floor(ms / 1000));
  const std = Math.floor(gesamt / 3600);
  const min = Math.floor((gesamt % 3600) / 60);
  const sek = gesamt % 60;
  if (std > 0) return `${std}:${String(min).padStart(2, "0")}:${String(sek).padStart(2, "0")}`;
  return `${String(min).padStart(2, "0")}:${String(sek).padStart(2, "0")}`;
}

let stand: TimerStand = {
  modus: "fokus",
  status: "bereit",
  arbeitMin: 25,
  pauseMin: 5,
  vergangenMs: 0,
  pauseZielMs: 5 * 60_000,
  gearbeitetMs: 0,
  startZeit: 0,
};

const hoerer = new Set<() => void>();
let takt: number | null = null;
/** Wall-clock start of the running phase, shifted by pauses: its end is `beginn` plus its length. */
let beginn = 0;
let geladen = false;

function melde() {
  for (const f of hoerer) f();
}

function setze(neu: TimerStand) {
  if (neu.status !== stand.status) beginn = Date.now() - neu.vergangenMs;
  stand = neu;
  syncTakt();
  melde();
}

/** Elapsed ms by the wall clock, so throttled ticks and sleep lose nothing. */
function vergangen(): number {
  return Math.max(0, Date.now() - beginn);
}

function tick() {
  if (stand.status === "laeuft") {
    const vergangenMs = vergangen();
    const zielMs = stand.arbeitMin * 60_000;
    if (stand.modus === "pomodoro" && vergangenMs >= zielMs) {
      setze({
        ...stand,
        status: "pause",
        // The break began when the work ended, not at this late tick, unless a shortened length ended it just now.
        vergangenMs: Math.max(0, vergangenMs - Math.max(zielMs, stand.vergangenMs)),
        gearbeitetMs: zielMs,
        pauseZielMs: stand.pauseMin * 60_000,
      });
      // After a long sleep the break may be over as well.
      if (stand.vergangenMs >= stand.pauseZielMs) timerStore.beendePause();
      return;
    }
    setze({ ...stand, vergangenMs });
  } else if (stand.status === "pause") {
    const vergangenMs = vergangen();
    if (vergangenMs >= stand.pauseZielMs) {
      timerStore.beendePause();
      return;
    }
    setze({ ...stand, vergangenMs });
  }
}

function syncTakt() {
  const braucht = hoerer.size > 0 && (stand.status === "laeuft" || stand.status === "pause");
  if (braucht && takt === null) {
    takt = window.setInterval(tick, 1000);
  } else if (!braucht && takt !== null) {
    window.clearInterval(takt);
    takt = null;
  }
}

let an: boolean | null = null;
let manuellGesetzt = false;

export const timerStore = {
  abonniere(f: () => void) {
    hoerer.add(f);
    // Without listeners the interval stands still: catch up first.
    tick();
    syncTakt();
    if (!geladen) {
      geladen = true;
      pomodoroLesen()
        .then((l) => {
          an = l.an ?? true;
          if (!manuellGesetzt) setze({ ...stand, arbeitMin: l.arbeit_min, pauseMin: l.pause_min });
        })
        .catch(() => {
          geladen = false;
        });
    }
    return () => {
      hoerer.delete(f);
      syncTakt();
    };
  },
  zustand: () => stand,
  setzeModus(modus: TimerModus) {
    if (stand.modus === modus) return;
    setze({ ...stand, modus, status: "bereit", vergangenMs: 0, gearbeitetMs: 0 });
  },
  setzeLaengen(arbeitMin: number, pauseMin: number) {
    const a = Math.min(240, Math.max(1, Math.round(arbeitMin)));
    const p = Math.min(60, Math.max(1, Math.round(pauseMin)));
    manuellGesetzt = true;
    setze({ ...stand, arbeitMin: a, pauseMin: p });
    const schreibe = (aktuellAn: boolean) => pomodoroSetzen({ an: aktuellAn, arbeit_min: a, pause_min: p }).catch(() => {});
    if (an !== null) void schreibe(an);
    else void pomodoroLesen().then((l) => schreibe((an = l.an ?? true)), () => schreibe(true));
  },
  starte() {
    if (stand.status === "laeuft") return;
    setze({
      ...stand,
      status: "laeuft",
      startZeit: stand.status === "bereit" ? Date.now() : stand.startZeit || Date.now(),
    });
  },
  pausiere() {
    tick();
    if (stand.status !== "laeuft") return;
    setze({ ...stand, status: "pausiert" });
  },
  zuruecksetzen() {
    setze({ ...stand, status: "bereit", vergangenMs: 0, gearbeitetMs: 0 });
  },
  startePause() {
    tick();
    // A second click, or the phase ended before this click.
    if (stand.status !== "laeuft" && stand.status !== "pausiert") return;
    const gearbeitetMs = stand.modus === "fokus" ? stand.vergangenMs : stand.vergangenMs || stand.arbeitMin * 60_000;
    const pauseZielMs = stand.modus === "fokus" ? fokusPauseMs(gearbeitetMs) : stand.pauseMin * 60_000;
    setze({
      ...stand,
      status: "pause",
      vergangenMs: 0,
      gearbeitetMs,
      pauseZielMs,
      startZeit: stand.startZeit || Date.now() - gearbeitetMs,
    });
  },
  beendePause() {
    if (stand.status !== "pause") return;
    const sekunden = Math.max(1, Math.round(Math.min(vergangen(), stand.pauseZielMs) / 1000));
    lernpauseMerken(sekunden).catch(() => {});
    // In Fokus mode, seamlessly start the next focus session; in Pomodoro, stay ready to start.
    const weiter = stand.modus === "fokus";
    setze({
      ...stand,
      status: weiter ? "laeuft" : "bereit",
      vergangenMs: 0,
      gearbeitetMs: 0,
      startZeit: weiter ? Date.now() : 0,
    });
  },
};
