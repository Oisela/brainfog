/**
 * The honest progress of "Lektion erstellen" (LP1, 0.8.18): counted only from what the run already
 * reports (sources read, steps planned, step being written, sections passed their probe). The view
 * only shows it. Never full before the run is done; a phase not reached yet counts zero.
 */
export interface LaufStand {
  /** Sources he ticked; zero means the tutor explains freely and there is nothing to read. */
  quellen: number;
  gelesen: number;
  /** Steps of the plan so far: counted in the streamed text, or the finished plan's. */
  geplant: number;
  /** The step whose script is being written now (1-based), 0 before the first. */
  schreibt: number;
  /** The plan came back (window "bereit"): reading, planning and writing are over. */
  planFertig: boolean;
  /** Sections with their probe, once the core reports them (0.8.9, H5). */
  abschnitte: { bereit: number; geplant: number } | null;
  /** Milliseconds since Los. */
  seitMs: number;
}

export interface Fortschritt {
  /** 0 … 1, exactly 1 only when done. */
  gesamt: number;
  /** The current step: its words and share; `null` when its share cannot be known (planning). */
  schritt: { text: string; anteil: number | null };
  /** "0:42" and, once it can be estimated, "noch etwa 3 min". */
  zeit: string;
  fertig: boolean;
}

// Weights of the phases; writing the step scripts is the long part.
const LESEN = 0.15;
const PLANEN = 0.15;
const SCHREIBEN = 0.5;
const PRUEFEN = 0.2;
/** Before this share and this time an estimate of what is left would only jump around. */
const SCHAETZEN_AB = 0.2;
const SCHAETZEN_AB_MS = 15_000;
/** The planning phase, its length unknown, fills only up to this share of its weight. */
const PLAN_HALB = 0.5;

const anteil = (a: number, b: number) =>
  b > 0 ? Math.min(1, Math.max(0, a / b)) : 0;

export function uhr(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fortschritt(l: LaufStand): Fortschritt {
  const schreibtSchon = l.schreibt > 0 || l.planFertig;
  const lesen =
    l.quellen === 0 || l.geplant > 0 || schreibtSchon
      ? 1
      : anteil(l.gelesen, l.quellen);
  const planen = schreibtSchon ? 1 : l.geplant > 0 ? PLAN_HALB : 0;
  const schreiben = l.planFertig ? 1 : anteil(l.schreibt - 1, l.geplant);
  const pruefen = l.abschnitte
    ? anteil(l.abschnitte.bereit, l.abschnitte.geplant)
    : l.planFertig
      ? 1
      : 0;
  const fertig = l.planFertig && pruefen === 1;
  const summe =
    LESEN * lesen + PLANEN * planen + SCHREIBEN * schreiben + PRUEFEN * pruefen;
  // Only "done" may fill the bar; until then a hair stays open.
  const gesamt = fertig ? 1 : Math.min(0.99, summe);

  const schritt = fertig
    ? { text: "Fertig", anteil: 1 }
    : l.planFertig && l.abschnitte
      ? {
          text: `Abschnitte prüfen: ${l.abschnitte.bereit} von ${l.abschnitte.geplant}`,
          anteil: pruefen,
        }
      : l.schreibt > 0 && l.geplant > 0
        ? {
            text: `Schritte schreiben: ${Math.min(l.schreibt, l.geplant)} von ${l.geplant}`,
            anteil: schreiben,
          }
        : l.geplant > 0 ||
            (l.quellen > 0 && l.gelesen >= l.quellen) ||
            l.quellen === 0
          ? {
              text:
                l.geplant > 0
                  ? `Gliederung: ${l.geplant} Schritte bisher`
                  : "Gliederung",
              anteil: null,
            }
          : {
              text: `Quellen lesen: ${l.gelesen} von ${l.quellen}`,
              anteil: lesen,
            };

  let zeit = uhr(l.seitMs);
  if (!fertig && gesamt >= SCHAETZEN_AB && l.seitMs >= SCHAETZEN_AB_MS) {
    const rest = (l.seitMs * (1 - gesamt)) / gesamt;
    zeit +=
      rest < 60_000
        ? " · noch unter 1 min"
        : ` · noch etwa ${Math.ceil(rest / 60_000)} min`;
  }
  return { gesamt, schritt, zeit, fertig };
}
