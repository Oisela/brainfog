import { meldeAppFehler } from "../feedback/konsole";
import { merkeNutzerEingabe, merkeTutorAufruf, merkeTutorNachricht } from "../feedback/ringpuffer";
import type { TutorApi } from "./api";
import type { AppletEintrag, Modellmeldung, PanelStand } from "./typen";

/** What the last answer offered as buttons. Nothing is opened before the learner clicks. */
export interface Angebot {
  hinweis: number | null;
  applet: AppletEintrag | null;
}

export interface TutorZustand {
  /** `null` while the first state is on its way. */
  stand: PanelStand | null;
  /** The question of the running turn and its text so far (streamed). */
  frage: string | null;
  live: string | null;
  angebot: Angebot | null;
  /** Applet the learner opened from an offer. */
  applet: AppletEintrag | null;
  /** One calm line about the last failed turn. */
  zeile: string | null;
  /** The model that answered the last turn (MA1). */
  meldung?: Modellmeldung | null;
}

const LEER: TutorZustand = { stand: null, frage: null, live: null, angebot: null, applet: null, zeile: null };

/**
 * Drives the tutor panel. It holds no rules: whether the panel is grey, the cut after three
 * sentences and which tool may offer what come from the core. Turns run one after another
 * (the budget check in the core is not atomic), so a question while one is running is ignored.
 */
export class TutorSteuerung {
  private z: TutorZustand = LEER;
  private lauscher = new Set<() => void>();
  private nr = 0;
  private lauf = 0;
  private livePuffer = "";
  private liveRaf: number | null = null;

  constructor(private readonly api: TutorApi) {}

  zustand = (): TutorZustand => this.z;

  abonniere = (l: () => void): (() => void) => {
    this.lauscher.add(l);
    return () => this.lauscher.delete(l);
  };

  /** Fresh state from the core, e.g. after a key was set or a new lesson started. */
  async lade(): Promise<void> {
    const nr = ++this.nr;
    try {
      const stand = await this.api.stand();
      if (nr === this.nr) this.setze({ stand });
    } catch (e) {
      meldeAppFehler("tutor", e);
      if (nr === this.nr) this.setze({ stand: grau(text(e)) });
    }
  }

  /** A new lesson: offers and an open applet belonged to the old one. */
  neueLektion(): Promise<void> {
    this.lauf++;
    this.flush();
    this.setze({ frage: null, live: null, angebot: null, applet: null, zeile: null });
    return this.lade();
  }

  /** Flushes any buffered stream chunks synchronously and cancels a pending animation frame. */
  flush(): void {
    this.stoppeLiveRaf();
    if (!this.livePuffer) return;
    const text = this.livePuffer;
    this.livePuffer = "";
    this.setze({ live: (this.z.live ?? "") + text });
  }

  laeuft(): boolean {
    return this.z.frage !== null;
  }

  /** Asks one question. Only the text goes out; the core adds what the learner sees. */
  async frage(eingabe: string): Promise<boolean> {
    const frage = eingabe.trim();
    if (!frage || this.laeuft() || !this.z.stand?.bereit) return false;
    merkeNutzerEingabe(frage);
    const lauf = ++this.lauf;
    this.flush();
    this.setze({ frage, live: "", angebot: null, applet: null, zeile: null, meldung: null });
    try {
      const a = await this.api.frage(frage, (t) => {
        if (this.lauf === lauf && this.z.frage === frage && t) this.pufferLive(t);
      });
      if (this.lauf !== lauf) return false;
      this.flush();
      merkeTutorNachricht(a.text);
      merkeTutorAufruf({
        name: "tutor_frage",
        abgelehnt: a.abgelehnt,
        modell: a.meldung?.gemeldet ?? a.meldung?.gewaehlt ?? null,
      });
      const angebot =
        a.hinweis_angeboten !== null || a.applet_angeboten !== null
          ? { hinweis: a.hinweis_angeboten, applet: a.applet_angeboten }
          : null;
      // Shown at once; the core's state that follows holds the same exchange.
      const stand = this.z.stand && {
        ...this.z.stand,
        verlauf: [...this.z.stand.verlauf, { frage, antwort: a.text }],
      };
      this.setze({ angebot, frage: null, live: null, stand, zeile: a.warnungen[0] ?? null, meldung: a.meldung ?? null });
      await this.lade();
      return true;
    } catch (e) {
      if (this.lauf !== lauf) return false;
      this.flush();
      meldeAppFehler("tutor", e);
      this.setze({ frage: null, live: null, zeile: text(e) });
      // Budget or key may be gone now; the state then turns the panel grey.
      await this.lade();
      return false;
    } finally {
      // Whatever ended the turn: the sign must not stay on „schreibt“ (SH1).
      if (this.lauf === lauf && this.z.frage === frage) {
        this.flush();
        this.setze({ frage: null, live: null });
      }
    }
  }

  /** A new step: offers and an open applet belonged to the old one. */
  schrittGewechselt(): void {
    if (this.z.angebot || this.z.applet) this.setze({ angebot: null, applet: null });
  }

  /** The number of open hints changed (e.g. by `H`): an offered hint is stale now. */
  hinweiseGeaendert(): void {
    if (this.z.angebot?.hinweis != null) this.hinweisGeoeffnet();
  }

  /** The hint button was clicked and the lesson opened the hint. */
  hinweisGeoeffnet(): void {
    const a = this.z.angebot;
    if (a) this.setze({ angebot: a.applet ? { ...a, hinweis: null } : null });
  }

  oeffneApplet(): void {
    const applet = this.z.angebot?.applet ?? null;
    if (applet) this.setze({ applet });
  }

  schliesseApplet(): void {
    this.setze({ applet: null });
  }

  private stoppeLiveRaf(): void {
    if (this.liveRaf !== null) {
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.liveRaf);
      this.liveRaf = null;
    }
  }

  private pufferLive(t: string): void {
    if (typeof requestAnimationFrame !== "function") {
      this.setze({ live: (this.z.live ?? "") + t });
      return;
    }
    if (this.liveRaf === null) {
      this.setze({ live: (this.z.live ?? "") + t });
      this.liveRaf = requestAnimationFrame(() => {
        this.liveRaf = null;
        this.flush();
      });
      return;
    }
    this.livePuffer += t;
  }

  private setze(teil: Partial<TutorZustand>): void {
    if (!("live" in teil)) {
      if (this.liveRaf !== null) this.stoppeLiveRaf();
      if (this.livePuffer) {
        const text = this.livePuffer;
        this.livePuffer = "";
        teil = { ...teil, live: (this.z.live ?? "") + text };
      }
    } else if (this.liveRaf !== null) {
      this.stoppeLiveRaf();
      this.livePuffer = "";
    }
    this.z = { ...this.z, ...teil };
    for (const l of this.lauscher) l();
  }
}

function grau(grund: string): PanelStand {
  return { bereit: false, grund, budget: null, verlauf: [], laeuft: false };
}

function text(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return "Unbekannter Fehler.";
}
