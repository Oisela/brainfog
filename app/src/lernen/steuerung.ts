import type { SzeneNachricht, Teil } from "../applet/protokoll";
import type { LernApi } from "./api";
import type { SpielerTaste } from "./tasten";
import type { Aktion, KernNachricht, SchrittAnsicht, Stand, Stufe, Tiefe } from "./typen";

/** The bet's measurement must arrive within this time (docs/FORMAT.md, "Messung"). */
export const WETTE_FRIST_MS = 5000;
/**
 * Typing is reported at most once per this interval: the 90 s clock only needs to know that
 * someone is typing, not every key. The glow is cleared at once (see `eingabe`).
 */
export const EINGABE_TAKT_MS = 1000;

/** The part of the applet bridge the player sends through (`Bruecke` fits). */
export interface AppletZiel {
  szene(szene: SzeneNachricht, nr: number): unknown;
  preset(name: string, nr: number): unknown;
  sperre(aktiv: boolean): void;
  ausblenden(teile: readonly Teil[]): void;
}

export interface SpielerZustand {
  stand: Stand | null;
  /** One calm line: what the core said about the last refused action. */
  zeile: string | null;
  /** Lock and hidden parts as last sent by the core; the applet frame re-applies them. */
  sperre: boolean;
  ausblenden: Teil[];
  /** Step where the learner last said "Weiß ich nicht" (the core keeps no result for it). */
  weissNicht: string | null;
}

/** Actions that come from the clock or the applet, not from the learner. */
const NEBENBEI = new Set<Aktion["art"]>([
  "uhr",
  "eingabe",
  "denkfeld",
  "hintergrund",
  "messwert",
  "wette_zeitlimit",
  "applet_neu",
]);

/**
 * Drives one lesson through the core. It holds no rules: it forwards actions, keeps the last
 * state, posts the core's applet messages in order and runs the two timers the core asks for
 * (the help clock and the 5 s of a bet). Calls are serialized, so a fast key sequence reaches
 * the core in the order it was typed.
 */
export class Steuerung {
  private z: SpielerZustand = { stand: null, zeile: null, sperre: false, ausblenden: [], weissNicht: null };
  private lauscher = new Set<() => void>();
  private kette: Promise<unknown> = Promise.resolve();
  private uhrTimer: ReturnType<typeof setTimeout> | undefined;
  private wetteTimer: ReturnType<typeof setTimeout> | undefined;
  /** The bet `nr` the running 5 s timer belongs to; the same `nr` again does not restart it. */
  private wetteTimerNr: number | null = null;
  private ziel: AppletZiel | null = null;
  private warteschlange: KernNachricht[] = [];
  private letzteEingabe = Number.NEGATIVE_INFINITY;
  /** A choice of the Haenger line is on its way to the core (see `haenger`). */
  private haengerUnterwegs = false;
  /** After `beende` no timer is set any more, also not by an answer still on its way. */
  private beendet = false;
  /** Monotonic generation incremented on every lesson start/resume to discard stale async replies. */
  private startSeq = 0;

  constructor(
    private readonly api: LernApi,
    private readonly jetzt: () => number = () => performance.now(),
  ) {}

  zustand = (): SpielerZustand => this.z;

  abonniere = (l: () => void): (() => void) => {
    this.lauscher.add(l);
    return () => this.lauscher.delete(l);
  };

  /** The current step, if a step is open. */
  aktuell(): SchrittAnsicht | null {
    const a = this.z.stand?.ansicht;
    return a?.phase === "schritt" ? (a.schritte[a.schritte.length - 1] ?? null) : null;
  }

  /**
   * Starts a lesson; `false` if the core refused (the reason is in `zeile`). A refused start
   * leaves the running lesson and its applet exactly as they were.
   */
  starte(lektion: string, stufe: Stufe | null, tiefe?: Tiefe): Promise<boolean> {
    const seq = ++this.startSeq;
    this.beendet = false;
    return this.reihe(async () => {
      if (this.beendet || seq !== this.startSeq) return false;
      try {
        const stand = await (tiefe && tiefe !== "voll"
          ? this.api.start(lektion, stufe, this.jetzt(), tiefe)
          : this.api.start(lektion, stufe, this.jetzt()));
        if (this.beendet || seq !== this.startSeq) return false;
        this.neuesApplet();
        this.uebernimm(stand, true);
        return true;
      } catch (e) {
        if (this.beendet || seq !== this.startSeq) return false;
        this.setze({ zeile: text(e) });
        return false;
      }
    });
  }

  /** Picks up a running lesson after the view was left. */
  fortsetzen(): Promise<Stand | null> {
    const seq = ++this.startSeq;
    // StrictMode mounts twice (mount, `beende`, mount): the second mount must run timers again.
    this.beendet = false;
    return this.reihe(async () => {
      if (this.beendet || seq !== this.startSeq) return this.z.stand;
      try {
        const stand = await this.api.stand(this.jetzt());
        if (this.beendet || seq !== this.startSeq) return this.z.stand;
        if (stand) {
          this.neuesApplet();
          this.uebernimm(stand, true);
          // The applet frame is new and blank: the core sends what restores it.
          const neu = await this.api.aktion({ art: "applet_neu" }, this.jetzt());
          if (this.beendet || seq !== this.startSeq) return this.z.stand;
          this.uebernimm(neu, false);
        }
      } catch (e) {
        if (!this.beendet && seq === this.startSeq) this.setze({ zeile: text(e) });
      }
      return this.z.stand;
    });
  }

  /** Sends one action. A refusal of the core becomes the one line, the state stays. */
  tu(aktion: Aktion): Promise<Stand | null> {
    if (this.beendet) return Promise.resolve(this.z.stand);
    const seq = this.startSeq;
    return this.reihe(async () => {
      if (this.beendet || seq !== this.startSeq || !this.z.stand) return null;
      try {
        const schritt = this.aktuell()?.id ?? null;
        const stand = await this.api.aktion(aktion, this.jetzt());
        if (this.beendet || seq !== this.startSeq) return this.z.stand;
        if (aktion.art === "weiss_nicht") this.setze({ weissNicht: schritt });
        else if (aktion.art === "versuch" || aktion.art === "auswahl") this.setze({ weissNicht: null });
        this.uebernimm(stand, !NEBENBEI.has(aktion.art));
      } catch (e) {
        if (!this.beendet && seq === this.startSeq && !NEBENBEI.has(aktion.art)) this.setze({ zeile: text(e) });
      }
      return this.z.stand;
    });
  }

  /** Returns whether the key was used (then the caller prevents its default). */
  taste(t: SpielerTaste): boolean {
    const stand = this.z.stand;
    if (!stand) return false;
    const phase = stand.ansicht.phase;
    switch (t.art) {
      case "weiter":
        if (phase !== "einleitung" && phase !== "schritt") return false;
        void this.tu({ art: "weiter" });
        return true;
      case "ueberspringen":
        void this.tu({ art: "ueberspringen" });
        return true;
      case "hinweis":
        if (phase !== "schritt") return false;
        void this.tu({ art: "hinweis" });
        return true;
      case "weiss_nicht":
        if (phase !== "schritt") return false;
        void this.tu({ art: "weiss_nicht" });
        return true;
      case "papier":
        void this.tu({ art: "papier", an: !stand.papier });
        return true;
      case "abschicken":
        return false;
      case "haenger":
        return this.haenger({ art: "haenger_wahl", wahl: t.wahl });
      case "haenger_weg":
        return this.haenger({ art: "haenger_weg" });
      case "woran_weg":
        if (!this.aktuell()?.woran_frage) return false;
        void this.tu({ art: "fehlertyp_weg" });
        return true;
      case "pause_ende":
        if (!stand.pause) return false;
        void this.tu({ art: "pause_ende" });
        return true;
      case "option": {
        // Digits place an open bet; for a choice question the field toggles options itself.
        const wette = this.aktuell()?.wette;
        if (wette?.stand.stand !== "offen" || wette.optionen.length === 0) return false;
        if (t.nr >= wette.optionen.length) return true;
        void this.tu({ art: "wetten", wahl: t.nr });
        return true;
      }
    }
  }

  /**
   * A choice in the Haenger line or dismissing it, by key or click. Only while the core shows
   * the line, and one at a time: the core logs every choice, so a second press before its
   * answer arrives (the line still visible here) must not log a second one.
   */
  haenger(aktion: Extract<Aktion, { art: "haenger_wahl" | "haenger_weg" }>): boolean {
    if (this.z.stand?.hilfe !== "haenger_zeile") return false;
    if (this.haengerUnterwegs) return true;
    this.haengerUnterwegs = true;
    void this.tu(aktion).finally(() => {
      this.haengerUnterwegs = false;
    });
    return true;
  }

  /** Typing in the thinking field. Throttled, except while `H` glows (it must fade at once). */
  eingabe(): void {
    const t = this.jetzt();
    if (t - this.letzteEingabe < EINGABE_TAKT_MS && this.z.stand?.hilfe !== "h_leuchten") return;
    this.letzteEingabe = t;
    void this.tu({ art: "eingabe" });
  }

  /** The applet reported `bereit`: queued scene and preset messages go out now. */
  appletBereit(ziel: AppletZiel): void {
    this.ziel = ziel;
    const offen = this.warteschlange;
    this.warteschlange = [];
    for (const n of offen) this.sende(n);
  }

  /** A `wert` of the applet. Only while a bet measures is it worth a call; the core decides. */
  messwert(name: string, wert: number, nr: number | undefined): void {
    if (this.aktuell()?.wette?.stand.stand !== "misst") return;
    void this.tu({ art: "messwert", name, wert, ...(nr === undefined ? {} : { nr }) });
  }

  appletFehlt(): void {
    this.ziel = null;
    this.warteschlange = [];
    void this.tu({ art: "applet_fehlt" });
  }

  /** Stops the timers, e.g. when the view unmounts. The session itself goes on in the core. */
  beende(): void {
    this.beendet = true;
    clearTimeout(this.uhrTimer);
    clearTimeout(this.wetteTimer);
    this.uhrTimer = undefined;
    this.wetteTimer = undefined;
    this.wetteTimerNr = null;
  }

  // --- internals -----------------------------------------------------------------------------

  private reihe<T>(f: () => Promise<T>): Promise<T> {
    const weiter = this.kette.then(f, f);
    this.kette = weiter.catch(() => undefined);
    return weiter;
  }

  private setze(teil: Partial<SpielerZustand>): void {
    this.z = { ...this.z, ...teil };
    for (const l of [...this.lauscher]) l();
  }

  /** A new applet frame starts unlocked and shows everything until the core says otherwise. */
  private neuesApplet(): void {
    this.ziel = null;
    this.warteschlange = [];
    this.z = { ...this.z, sperre: false, ausblenden: [] };
    clearTimeout(this.wetteTimer);
    this.wetteTimer = undefined;
    this.wetteTimerNr = null;
  }

  private uebernimm(stand: Stand, zeileWeg: boolean): void {
    let { sperre, ausblenden } = this.z;
    for (const n of stand.nachrichten) {
      if (n.typ === "sperre") sperre = n.aktiv;
      else if (n.typ === "ausblenden") ausblenden = n.teile;
      this.sende(n);
    }
    this.setze({
      stand,
      sperre,
      ausblenden,
      ...(zeileWeg ? { zeile: null } : {}),
    });

    clearTimeout(this.uhrTimer);
    this.uhrTimer = undefined;
    if (this.beendet) return;
    if (stand.naechste_uhr_ms !== null) {
      this.uhrTimer = setTimeout(() => void this.tu({ art: "uhr" }), stand.naechste_uhr_ms);
    }
    // The core reports the `nr` as long as the bet measures: one timer per `nr`, also after
    // coming back to the view (then the 5 s start again, the bet must not hang).
    if (stand.wette_nr === null) {
      clearTimeout(this.wetteTimer);
      this.wetteTimer = undefined;
      this.wetteTimerNr = null;
    } else if (stand.wette_nr !== this.wetteTimerNr) {
      const nr = stand.wette_nr;
      clearTimeout(this.wetteTimer);
      this.wetteTimerNr = nr;
      this.wetteTimer = setTimeout(() => {
        this.wetteTimerNr = null;
        void this.tu({ art: "wette_zeitlimit", nr });
      }, WETTE_FRIST_MS);
    }
  }

  /**
   * Lock and hidden parts also live in the state, which the frame applies once the applet is
   * ready; scenes and presets carry a number and must arrive in order, so they wait.
   */
  private sende(n: KernNachricht): void {
    const ziel = this.ziel;
    if (!ziel) {
      if (n.typ === "szene" || n.typ === "preset") this.warteschlange.push(n);
      return;
    }
    switch (n.typ) {
      case "szene": {
        const szene: SzeneNachricht = { fest: n.fest };
        if (n.preset !== undefined) szene.preset = n.preset;
        if (n.parameter !== undefined) szene.parameter = n.parameter;
        ziel.szene(szene, n.nr);
        break;
      }
      case "preset":
        ziel.preset(n.name, n.nr);
        break;
      case "sperre":
        ziel.sperre(n.aktiv);
        break;
      case "ausblenden":
        ziel.ausblenden(n.teile);
        break;
    }
  }
}

function text(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return "Unbekannter Fehler.";
}
