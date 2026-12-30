import type {
  GefuehrtApi,
  GefuehrtStand,
  QuelleZeile,
  SitzungsAnsicht,
  TutorAktion,
  TutorGehirnbild,
  TutorSitzungZeile,
  TutorTreffer,
  Wunsch,
  Zugart,
} from "./api";
import { meldeAppFehler } from "../../feedback/konsole";
import { merkeNutzerEingabe, merkeTutorAufruf, merkeTutorNachricht } from "../../feedback/ringpuffer";
import { leseAppSprache, uebersetze, type AppSprache } from "../../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../../lernen/liste";
import type { Modellmeldung } from "../typen";

/** The core's message on the hard limit starts with this. */
export const BUDGET_STOPP = "Budget-Stopp";

export interface GefuehrtZustand {
  /** `null` while the first state is on its way. */
  stand: GefuehrtStand | null;
  /** The open session; without one the view shows the start. */
  ansicht: SitzungsAnsicht | null;
  /** Lessons found for a wish: the learner decides what to do with them. */
  angebot: { wunsch: Wunsch; treffer: TutorTreffer[] } | null;
  /** Text of the running turn so far; `null` while no turn runs. */
  live: string | null;
  /** One calm line about the last failed action. */
  zeile: string | null;
  stopp: boolean;
  /** A PDF is being read for the first time. */
  liest?: boolean;
  /** What the last turn ran on: "Claude-Abo · Opus 5.5". */
  verbindung?: string | null;
  /** The model that answered the last turn (MA1). */
  meldung?: Modellmeldung | null;
}

const LEER: GefuehrtZustand = { stand: null, ansicht: null, angebot: null, live: null, zeile: null, stopp: false };

export function kosten(usd: number, sprache: AppSprache = leseAppSprache()): string {
  return sprache === "en" ? `$${usd.toFixed(2)}` : `${usd.toFixed(2)} $`;
}

export function fehlerText(e: unknown, sprache: AppSprache = leseAppSprache()): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return uebersetze(sprache, "Unbekannter Fehler.", "Unknown error.");
}

function standWahl(ansicht: SitzungsAnsicht | null): { verbindung: string; modell: string } | undefined {
  return ansicht?.verbindung ? { verbindung: ansicht.verbindung, modell: ansicht.modell } : undefined;
}

/** Earlier sessions matching a search, over the topic and the own core statement. */
export function filtereSitzungen(liste: readonly TutorSitzungZeile[], suche: string): TutorSitzungZeile[] {
  const s = normalisiere(suche.trim());
  if (!s) return [...liste];
  return liste.filter((z) => enthaelt(normalisiere(`${z.thema} ${z.kernaussage ?? ""}`), s));
}

/**
 * What happens next, in one sentence: there is always exactly one thing to do, and it is said
 * instead of guessed from the buttons. Nothing here decides anything, it reads what the core said.
 */
export function naechsterSchritt(
  a: SitzungsAnsicht,
  z: Pick<GefuehrtZustand, "live" | "stopp">,
  sprache: AppSprache = leseAppSprache(),
): string {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  if (z.live !== null) return t("Der Tutor schreibt. Danach bist du wieder dran.", "The tutor is writing. Then it's your turn again.");
  if (z.stopp) return t("Das Budget reicht nicht für den nächsten Aufruf. Die Sitzung bleibt gespeichert.", "The budget is not enough for the next call. The session stays saved.");
  if (a.zug_offen) return t("Der Tutor ist dran. Ein Klick holt seine Antwort, von allein passiert nichts.", "It's the tutor's turn. One click fetches its reply; nothing runs on its own.");
  const aufgabe = a.aufgabe;
  switch (a.phase) {
    case "probe":
      return t("Beantworte seine Frage. Daraus macht er gleich deinen Plan.", "Answer its question. It will use that to build your plan.");
    case "plan":
      return t("Lies den Plan. Passt er, leg los; sonst schreib, was du ändern willst.", "Read the plan. If it fits, get started; otherwise write what you want to change.");
    case "schritt":
      return a.teil === "vorhersagen"
        ? t("Sag voraus, was passiert. Es geht ums Vermuten, nicht ums Wissen.", "Predict what happens. This is about guessing, not knowing.")
        : t("Beantworte die Kontrollfrage. Danach geht es zum nächsten Schritt.", "Answer the check question. Then we move to the next step.");
    case "rueckblick":
      return t("Alle Schritte sind durch. Schreib die Kernaussage in deinen eigenen Worten auf.", "All steps are done. Write the key takeaway in your own words.");
    case "ueben":
      if (!aufgabe || aufgabe.abgeschlossen) {
        return a.modus === "begleiten"
          ? t("Gib die Aufgabe ein, an der du sitzt.", "Enter the task you're working on.")
          : t("Hol dir die nächste Aufgabe.", "Get the next task.");
      }
      return aufgabe.versuche === 0
        ? t("Erst dein Versuch. Danach gibt es Hinweise und die Lösung.", "Your attempt first. Hints and the solution unlock after that.")
        : t("Versuch es noch einmal, oder nimm einen Hinweis oder die Lösung.", "Try again, or take a hint or the solution.");
    case "frage":
      return t("Stell deine nächste Frage zur Quelle, oder beende die Sitzung.", "Ask your next question about the source, or end the session.");
    case "ende":
      return a.seite_moeglich
        ? t("Die Sitzung ist beendet. Auf Wunsch wird daraus eine Seite in deinen Notizen.", "The session is finished. If you like, it can become a page in your notes.")
        : t("Die Sitzung ist beendet.", "The session is finished.");
  }
}

/** Lessons that teach, not single tasks: only those are "a finished learning path". */
export function lernpfade(treffer: readonly TutorTreffer[]): TutorTreffer[] {
  return treffer.filter((t) => t.rolle === null);
}

/**
 * Drives the guided sessions of "Tutor". It holds no rules: what is locked, what is due and what the model
 * sees come from the core. Its one promise of its own: a paid turn only ever starts from a method
 * the view calls on a click (`starte`, `sende`, `versuch`, `hole`), never from loading or opening.
 */
export class GefuehrtSteuerung {
  private z: GefuehrtZustand = LEER;
  private lauscher = new Set<() => void>();
  private zugNr = 0;
  private ladeNr = 0;
  private oeffneNr = 0;
  private aktionLaeuft = false;
  private livePuffer = "";
  private liveRaf: number | null = null;

  constructor(private readonly api: GefuehrtApi) {}

  zustand = (): GefuehrtZustand => this.z;

  abonniere = (l: () => void): (() => void) => {
    this.lauscher.add(l);
    return () => this.lauscher.delete(l);
  };

  laeuft(): boolean {
    return this.z.live !== null;
  }

  async lade(wahl?: { verbindung: string; modell?: string }): Promise<void> {
    const nr = ++this.ladeNr;
    try {
      const stand = wahl ? await this.api.stand(wahl) : await this.api.stand();
      if (nr === this.ladeNr) this.setze({ stand });
    } catch (e) {
      meldeAppFehler("tutor", e);
      if (nr === this.ladeNr) this.setze({ zeile: fehlerText(e) });
    }
  }

  /** Looks through the vault first: a finished learning path is offered before any money is spent. */
  async pruefe(wunsch: Wunsch): Promise<void> {
    if (!wunsch.thema.trim() || !this.z.stand?.bereit || this.laeuft() || this.z.liest || this.aktionLaeuft) return;
    this.setze({ zeile: null, stopp: false, angebot: null });
    let treffer: TutorTreffer[];
    try {
      if (wunsch.modus === "quelle") {
        await this.frageZurQuelle(wunsch);
        return;
      }
      this.aktionLaeuft = true;
      try {
        treffer = await this.api.suche(wunsch.thema);
      } finally {
        this.aktionLaeuft = false;
      }
    } catch (e) {
      meldeAppFehler("tutor", e);
      this.setze({ zeile: fehlerText(e) });
      return;
    }
    // Practice has nothing to choose: found tasks simply are there to pick from.
    if (wunsch.modus === "ueben" || wunsch.modus === "begleiten" || lernpfade(treffer).length === 0) {
      await this.starte(wunsch, treffer);
      return;
    }
    this.setze({ angebot: { wunsch, treffer } });
  }

  /** A source is read once, on the first question; the question itself is the first input. */
  private async frageZurQuelle(wunsch: Wunsch): Promise<void> {
    let quelle: QuelleZeile | null = wunsch.quelle ?? null;
    if (!quelle) {
      this.setze({ zeile: uebersetze(leseAppSprache(), "Wähl zuerst die Quelle aus.", "Select a source first.") });
      return;
    }
    if (!quelle.mit_text) {
      this.aktionLaeuft = true;
      this.setze({ liest: true });
      try {
        quelle = await this.api.quelleLesen(quelle.datei);
      } finally {
        this.aktionLaeuft = false;
        this.setze({ liest: false });
      }
    }
    const neu = { ...wunsch, quelle };
    if (await this.oeffneNeue(neu, [])) await this.sende(wunsch.thema, null);
  }

  angebotZu(): void {
    this.setze({ angebot: null });
  }

  /** The click that starts a session. Teaching begins with the first question at once. */
  async starte(wunsch: Wunsch, inhalte: readonly TutorTreffer[]): Promise<void> {
    if ((await this.oeffneNeue(wunsch, inhalte)) && this.z.ansicht?.zug_offen) await this.zug("weiter");
  }

  private async oeffneNeue(wunsch: Wunsch, inhalte: readonly TutorTreffer[]): Promise<boolean> {
    if (!this.z.stand?.bereit || this.laeuft() || this.aktionLaeuft) return false;
    this.aktionLaeuft = true;
    try {
      const ansicht = await this.api.start(wunsch, inhalte.map((t) => t.lektion));
      this.oeffneNr++;
      this.setze({ ansicht, angebot: null, zeile: null, stopp: false, verbindung: null });
      return true;
    } catch (e) {
      meldeAppFehler("tutor", e);
      this.setze({ zeile: fehlerText(e) });
      return false;
    } finally {
      this.aktionLaeuft = false;
    }
  }

  /** What the tutor is told about the learner, for the view. A help on top: it may fail. */
  async gehirnbild(): Promise<TutorGehirnbild | null> {
    const id = this.z.ansicht?.id;
    if (!id) return null;
    try {
      return await this.api.gehirnbild(id);
    } catch {
      return null;
    }
  }

  /** An earlier session as it was left. Calls nothing, even if a turn is due. */
  async oeffne(id: string): Promise<boolean> {
    const nr = ++this.oeffneNr;
    try {
      const ansicht = await this.api.laden(id);
      if (this.oeffneNr !== nr) return false;
      // Only now: if the loading fails, the running turn keeps the view and still ends its „schreibt“.
      this.zugNr++;
      this.flush();
      this.setze({ ansicht, angebot: null, live: null, zeile: null, stopp: false, meldung: null, verbindung: null });
      await this.lade(standWahl(ansicht));
      return this.oeffneNr === nr;
    } catch (e) {
      if (this.oeffneNr !== nr) return false;
      this.setze({ zeile: fehlerText(e) });
      return false;
    }
  }

  /** The session left open on this device. It may be gone (another vault): then simply none. */
  async oeffneGemerkte(id: string): Promise<boolean> {
    const ok = await this.oeffne(id);
    if (!ok) this.setze({ zeile: null });
    return ok;
  }

  /** Back to the start; the session stays in the log. */
  async schliesse(): Promise<void> {
    this.oeffneNr++;
    this.zugNr++;
    this.flush();
    this.setze({ ansicht: null, angebot: null, live: null, zeile: null, stopp: false, meldung: null, verbindung: null });
    await this.lade();
  }

  /** The learner's text goes into the log first, so a failed turn loses nothing. */
  async sende(text: string, sicherheit: number | null, weissNicht = false): Promise<boolean> {
    const ok = await this.aktion({ art: "eingabe", text, sicherheit, weiss_nicht: weissNicht });
    if (ok) await this.zug("weiter");
    return ok;
  }

  async versuch(text: string, sicherheit: number | null, weissNicht = false): Promise<boolean> {
    const ok = await this.aktion({ art: "versuch", text, sicherheit, weiss_nicht: weissNicht });
    // "Weiß ich nicht" opens the ladder and costs no call.
    if (ok && this.z.ansicht?.zug_offen) await this.zug("weiter");
    return ok;
  }

  async planOk(): Promise<void> {
    if ((await this.aktion({ art: "plan_ok" })) && this.z.ansicht?.zug_offen) await this.zug("weiter");
  }

  /** Writes one event without the model: hint, solution, task from the vault, the end. */
  async aktion(aktion: TutorAktion): Promise<boolean> {
    const id = this.z.ansicht?.id;
    if (!id || this.laeuft() || this.aktionLaeuft) return false;
    if ("text" in aktion && aktion.text) merkeNutzerEingabe(aktion.text);
    this.aktionLaeuft = true;
    try {
      this.setze({ ansicht: await this.api.aktion(id, aktion), zeile: null });
      return true;
    } catch (e) {
      meldeAppFehler("tutor", e);
      this.setze({ zeile: fehlerText(e) });
      return false;
    } finally {
      this.aktionLaeuft = false;
    }
  }

  /** "Abbrechen" while a turn runs on the subscription: ends the process, the slot is free again. */
  abbrechen(): void {
    if (this.laeuft() && this.z.stand?.abbrechbar) {
      this.flush();
      void this.api.abbrechen().catch(() => {});
    }
  }

  /** Flushes any buffered stream chunks synchronously and cancels a pending animation frame. */
  flush(): void {
    this.stoppeLiveRaf();
    if (!this.livePuffer) return;
    const text = this.livePuffer;
    this.livePuffer = "";
    this.setze({ live: (this.z.live ?? "") + text });
  }

  /** The tutor's due answer, a task, a hint, the proposals or the page: always the learner's click. */
  async hole(art: Zugart): Promise<void> {
    await this.zug(art);
  }

  private async zug(art: Zugart): Promise<void> {
    const id = this.z.ansicht?.id;
    if (!id || this.laeuft() || this.aktionLaeuft) return;
    // The learner may close the session or open another while the tutor writes: the answer then
    // stays in the log of its own session and must not take over the view.
    const nr = ++this.zugNr;
    const dabei = () => this.zugNr === nr && this.z.ansicht?.id === id;
    this.flush();
    this.setze({ live: "", zeile: null, stopp: false, meldung: null });
    try {
      const { antwort, ansicht, verbindung, meldung } = await this.api.zug(id, art, (t) => {
        if (this.z.live !== null && dabei() && t) this.pufferLive(t);
      });
      if (!dabei()) return;
      this.flush();
      merkeTutorNachricht(antwort.text);
      merkeTutorAufruf({
        name: `gefuehrt:${art}`,
        abgelehnt: antwort.abgelehnt,
        modell: meldung?.gemeldet ?? meldung?.gewaehlt ?? ansicht.modell,
      });
      const zeile = antwort.abgelehnt
        ? uebersetze(
            leseAppSprache(),
            "Der Tutor hat das abgelehnt. Formuliere es anders oder frag noch einmal.",
            "The tutor declined that. Rephrase it or ask again.",
          )
        : antwort.warnungen[0] ?? null;
      this.setze({ ansicht, live: null, zeile, verbindung: verbindung ?? null, meldung: meldung ?? null });
    } catch (e) {
      if (!dabei()) return;
      this.flush();
      meldeAppFehler("tutor", e);
      const zeile = fehlerText(e);
      this.setze({ live: null, zeile, stopp: zeile.startsWith(BUDGET_STOPP) });
      // The input is in the log: the view shows it with the way to try again.
      await this.nachladen(id);
    }
  }

  private async nachladen(id: string): Promise<void> {
    let ziel: SitzungsAnsicht | null = this.z.ansicht?.id === id ? this.z.ansicht : null;
    try {
      const ansicht = await this.api.laden(id);
      if (this.z.ansicht?.id === id) {
        ziel = ansicht;
        this.setze({ ansicht });
      }
    } catch {
      // The line above already says what went wrong.
    }
    await this.lade(standWahl(ziel));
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

  private setze(teil: Partial<GefuehrtZustand>): void {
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
