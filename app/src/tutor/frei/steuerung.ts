import { neueId, protokolliere } from "../../brett/api";
import { lesezeit } from "../../brett/block";
import { chat } from "../../brett/chat";
import { tutorBrett } from "../../brett/seite";
import { WEITER_BLOCK } from "../../brett/stand";
import { tempo } from "../../brett/tempo";
import { halten } from "../../brett/halten";
import { meldeAppFehler } from "../../feedback/konsole";
import { merkeNutzerEingabe, merkeTutorAufruf, merkeTutorNachricht } from "../../feedback/ringpuffer";
import type { Modellmeldung } from "../typen";
import { istVerdeckteRunde } from "./verdeckt";
import { extrahiereVorwissenCheck, freiVorwissenCheck } from "./vorwissenCheck.logik";
import {
  tauriFreiApi,
  type BildAnhang,
  type BlattDatei,
  type BlattEingetragen,
  type BlattGelesen,
  type BlattWahl,
  type FreiApi,
  type FreiKontext,
  type FreiStand,
  type FreiStreamMeldungen,
  type KlickKarte,
  type Vorhaben,
} from "./api";

export type BlattLage =
  | { art: "liest"; name: string | null }
  | { art: "vorschau"; gelesen: BlattGelesen }
  | { art: "fertig"; ergebnis: BlattEingetragen; titel: string };

export interface FreiZustand {
  /** `null` while the first state is on its way. */
  stand: FreiStand | null;
  frage: string | null;
  live: string | null;
  karten: KlickKarte[];
  vorhaben: Vorhaben[];
  blatt: BlattLage | null;
  /** One calm line about what failed. */
  zeile: string | null;
  /** The model that answered the last question (MA1). */
  meldung?: Modellmeldung | null;
  /** Active free background preparation ID (`tutor_frei_vorbereiten`), if one is running. */
  hintergrund?: string | null;
  /** `zeile` is only a hint or warning, not a failure. */
  hinweis?: boolean;
  /** Board ID active when the latest non-hidden reply arrived (`null` if no board was open). */
  letzteAntwortBrett?: string | null;
  /** Monotonic turn ID incremented on each frage() so identical follow-up prompts start a fresh TTS round. */
  zugId?: number;
  /** Monotonic counter incremented whenever a BG2 background preparation completes in the active chat. */
  bgFertig?: number;
}

const LEER: FreiZustand = { stand: null, frage: null, live: null, karten: [], vorhaben: [], blatt: null, zeile: null };

function text(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return "Unbekannter Fehler.";
}

function grau(grund: string, bisher?: FreiStand | null): FreiStand {
  return {
    bereit: false,
    grund,
    budget: null,
    chat_id: bisher?.chat_id ?? null,
    verlauf: bisher?.verlauf ?? [],
    meldungen: bisher?.meldungen,
    laeuft: false,
  };
}

/**
 * Drives the free tutor. One per app: the panel and the page show the same talk. It holds no rules:
 * what the tutor may reach and what goes on a card is decided behind the shell, and what waits for
 * a click stays there too, so here there are only IDs to say yes or no to.
 */
export class FreiSteuerung {
  private z: FreiZustand = LEER;
  private lauscher = new Set<() => void>();
  /** Counts the questions: one cut off by the next leaves the state to that one. */
  private lauf = 0;
  /** Monotonic counter so stale stand() responses never overwrite newer state. */
  private ladeNr = 0;
  /** Incremented whenever the active chat changes (leeren/oeffnen). */
  private chatNr = 0;
  /** Running BG2 background preparation IDs in start order. */
  private hintergrundLaeufe = new Set<string>();
  /** Foreground rounds explicitly aborted by the user (must not leak late chunks or answers). */
  private abgebrocheneLaeufe = new Set<number>();
  /** Background preparations explicitly aborted by the user. */
  private abgebrocheneHintergruende = new Set<string>();
  private leseUhr: ReturnType<typeof setTimeout> | undefined;
  /** True while we paused playback ourselves for an in-between question (survives back-to-back questions). */
  private selbstAngehalten = false;
  private livePuffer = "";
  private liveRaf: number | null = null;

  constructor(private readonly api: FreiApi) {}

  zustand = (): FreiZustand => this.z;

  /** How many questions were asked so far: what the whiteboard said before the last one is older. */
  runde = (): number => this.lauf;

  /**
   * The round in which he stopped the tutor himself, `null` if he did not (0.8.11, B6): leaving the
   * board clears `angehalten` (BrettAbspielen), the Tutor page sets it again from this. Only his own
   * stop, set by the button: a pause of ours (a question in between, the voice) lets go by itself.
   */
  gestoppt: number | null = null;

  abonniere = (l: () => void): (() => void) => {
    this.lauscher.add(l);
    return () => this.lauscher.delete(l);
  };

  async lade(): Promise<void> {
    const nr = ++this.ladeNr;
    try {
      const stand = await this.api.stand();
      if (nr === this.ladeNr) this.setze({ stand });
    } catch (e) {
      meldeAppFehler("tutor", e);
      if (nr === this.ladeNr) this.setze({ stand: grau(text(e), this.z.stand) });
    }
  }

  liveAntwort(karten: KlickKarte[], vorhaben: Vorhaben[]): void {
    this.setze({ karten, vorhaben: [...this.z.vorhaben, ...vorhaben] });
    void this.lade();
  }

  laeuft(): boolean {
    return this.z.frage !== null || this.z.blatt?.art === "liest";
  }

  /** `ruf` asks in place of the free question, with the same window: "Weiter" of a lesson (0.7, A5). */
  async frage(
    eingabe: string,
    kontext: FreiKontext,
    eigenerRuf?: FreiApi["frage"],
    bilder?: BildAnhang[],
    meldungen?: FreiStreamMeldungen,
  ): Promise<boolean> {
    const ruf: FreiApi["frage"] =
      eigenerRuf ??
      ((f, k, s, b, m) =>
        m ? this.api.frage(f, k, s, b, m) : b?.length ? this.api.frage(f, k, s, b) : this.api.frage(f, k, s));
    const hatBilder = !!bilder && bilder.length > 0;
    const frage = eingabe.trim() || (hatBilder ? "Schau dir das Bild an." : "");
    if (!frage || this.z.blatt?.art === "liest" || !this.z.stand?.bereit) return false;
    // Typed and spoken (live transcript via `sendeAnTutor`) both arrive here (#2332).
    merkeNutzerEingabe(frage);
    // Sent into a running round (0.6, K3): the shell ends that round, the tutor answers and goes on
    // from there by himself. What plays on the whiteboard stands still until he has answered.
    // A block still plays after its round is over, with the Abo for a long time (test finding 4):
    // a question then is one in between too. The shell knows only rounds, so that line is written here.
    const spielt = chat.zustand().spielt;
    // Only pause the whiteboard when a block is actually playing; without one there is nothing to pause (#1700).
    const dazwischen = spielt !== null;
    if (dazwischen) {
      if (!chat.zustand().angehalten) this.selbstAngehalten = true;
      chat.setze({ angehalten: true });
    }
    // Clear any stale spoken/Drehbuch sentence when starting a fresh turn so it never sticks below the new answer (#1907, #1928).
    else if (chat.zustand().satz !== null) chat.setze({ satz: null });
    if (this.z.frage === null && spielt) void protokolliere({ art: "wb_unterbrochen", ...spielt }).catch(() => {});
    clearTimeout(this.leseUhr);
    const lauf = ++this.lauf;
    let fehler: string | null = null;
    // The answer to a question in between, so it stands its reading time before the board goes on.
    let antwort = "";
    this.flush();
    freiVorwissenCheck.schliesse();
    this.setze({ frage, live: null, karten: [], zeile: null, meldung: null, zugId: lauf });
    // BG2: the core decides by the words whether this is bigger than one tile; the app only reads it.
    const ansage = eigenerRuf || hatBilder ? null : await Promise.resolve(this.api.hintergrundAnsage(frage)).catch(() => null);
    // Cut off by user stop or a newer question while asking.
    if (this.abgebrocheneLaeufe.delete(lauf)) return false;
    if (this.lauf !== lauf) return true;
    if (ansage && !kontext.brett) {
      // Without a board the tutor takes it to the background and stays free to talk.
      if (dazwischen && this.selbstAngehalten && this.gestoppt === null) {
        this.selbstAngehalten = false;
        chat.setze({ angehalten: false });
      }
      return this.hintergrund(frage, ansage, kontext);
    }
    // BG1: long without anything to show, the board reserves a frame and the answer waits for „Start“.
    // His own question is bigger by its words (the core said so); Theorie and Go mark their round themselves (`halten.gross`).
    halten.beginne(lauf, kontext.brett?.id ?? null, () => void this.frage(eingabe, kontext, eigenerRuf, bilder, meldungen), !!ansage);
    try {
      const stueckCb = (t: string) => {
        if (this.lauf === lauf && t) this.pufferLive(t);
      };
      const a = await (meldungen
        ? ruf(frage, kontext, stueckCb, hatBilder ? bilder : undefined, meldungen)
        : hatBilder
          ? ruf(frage, kontext, stueckCb, bilder)
          : ruf(frage, kontext, stueckCb));
      if (this.abgebrocheneLaeufe.has(lauf)) return false;
      if (this.lauf !== lauf) {
        // Answered just before it was cut off: what it proposed still waits for its click.
        this.setze({ vorhaben: [...this.z.vorhaben, ...a.vorhaben] });
        return true;
      }
      this.flush();
      antwort = a.text;
      freiVorwissenCheck.setze(eigenerRuf || a.abgelehnt ? null : extrahiereVorwissenCheck(a.text));
      const modell = a.meldung?.gemeldet ?? a.meldung?.gewaehlt ?? null;
      merkeTutorNachricht(a.text);
      merkeTutorAufruf({ name: "tutor_frei_frage", abgelehnt: a.abgelehnt, modell });
      for (const v of a.vorhaben) merkeTutorAufruf({ name: `vorhaben:${v.art}`, abgelehnt: false, modell });
      const unterdrueckt = frage === WEITER_BLOCK && !a.text.trim();
      const verlaufNeu = unterdrueckt ? this.z.stand?.verlauf : this.z.stand && [...this.z.stand.verlauf, { frage, antwort: a.text }];
      const stand = this.z.stand && verlaufNeu ? { ...this.z.stand, verlauf: verlaufNeu } : this.z.stand;
      this.ladeNr++;
      this.setze({
        frage: null,
        live: null,
        stand,
        karten: a.karten,
        vorhaben: [...this.z.vorhaben, ...a.vorhaben],
        zeile: a.abgelehnt ? "Der Tutor möchte darauf nicht antworten." : (a.warnungen[0] ?? null),
        hinweis: !a.abgelehnt,
        meldung: a.meldung ?? null,
        ...(!unterdrueckt && !istVerdeckteRunde(frage) ? { letzteAntwortBrett: kontext.brett?.id ?? null } : {}),
      });
      await this.lade();
      return true;
    } catch (e) {
      // Aborted by the user or cut off by a newer question: leave the current UI state untouched.
      if (this.abgebrocheneLaeufe.has(lauf)) return false;
      if (this.lauf !== lauf) return true;
      this.flush();
      meldeAppFehler("tutor", e);
      fehler = text(e);
      this.setze({ frage: null, live: null, zeile: fehler });
      await this.lade();
      return false;
    } finally {
      this.abgebrocheneLaeufe.delete(lauf);
      halten.ende(lauf, fehler);
      // Whatever ended the turn (answer, error, cut off, an exception in between): the sign must not
      // stay on „schreibt“ (SH1). A turn that a newer one replaced leaves the state and timer to that one.
      if (this.lauf === lauf) {
        if (this.z.frage !== null) {
          this.flush();
          this.setze({ frage: null, live: null });
        }
        // Not at once (N4): the next step would take the bar before the answer could be read.
        const weiter = () => {
          if (this.lauf !== lauf) return;
          const darfWeiter = this.selbstAngehalten && this.gestoppt === null;
          this.selbstAngehalten = false;
          if (darfWeiter) chat.setze({ angehalten: false });
        };
        clearTimeout(this.leseUhr);
        if (dazwischen && antwort) this.leseUhr = setTimeout(weiter, lesezeit(antwort, tempo.wert()));
        else if (dazwischen) weiter();
      }
    }
  }

  private naechsterHintergrund(): string | null {
    return [...this.hintergrundLaeufe].at(-1) ?? null;
  }

  /**
   * BG2: a bigger question without a board runs in a run of its own. The tutor's announcement
   * stands in the talk at once and the input stays free; „bereitet vor“ stands in the status bar
   * until the answer comes, and the answer is added to the talk (its tiles come by themselves).
   */
  private async hintergrund(frage: string, ansage: string, kontext: FreiKontext): Promise<boolean> {
    const id = neueId();
    const meinChat = this.chatNr;
    const dazu = (f: string, antwort: string) =>
      this.z.stand && { ...this.z.stand, verlauf: [...this.z.stand.verlauf, { frage: f, antwort }] };
    this.hintergrundLaeufe.add(id);
    this.ladeNr++;
    this.flush();
    this.setze({ frage: null, live: null, hintergrund: id, stand: dazu(frage, ansage), zeile: null, meldung: null });
    halten.hintergrund(id);
    try {
      const a = await this.api.vorbereiten(id, frage, kontext);
      if (this.abgebrocheneHintergruende.has(id)) return false;
      this.hintergrundLaeufe.delete(id);
      halten.hintergrundEnde(id);
      const modell = a.meldung?.gemeldet ?? a.meldung?.gewaehlt ?? null;
      merkeTutorNachricht(a.text);
      merkeTutorAufruf({ name: "tutor_frei_vorbereiten", abgelehnt: a.abgelehnt, modell });
      // #1925: avoid duplicate "Fertig:" bubble if lade() already pulled the finished turn from the backend.
      const fertigFrage = frage.startsWith("Fertig: ") ? frage : `Fertig: ${frage}`;
      const letzte = this.z.stand?.verlauf.at(-1);
      const schonDa = letzte?.frage === fertigFrage && letzte?.antwort === a.text;
      const gleicherChat = this.chatNr === meinChat;
      this.setze({
        hintergrund: this.naechsterHintergrund(),
        ...(gleicherChat
          ? {
              stand: schonDa ? this.z.stand : dazu(fertigFrage, a.text),
              karten: a.karten,
              vorhaben: [...this.z.vorhaben, ...a.vorhaben],
              zeile: a.abgelehnt ? "Der Tutor möchte darauf nicht antworten." : (a.warnungen[0] ?? null),
              hinweis: !a.abgelehnt,
              letzteAntwortBrett: null,
              bgFertig: (this.z.bgFertig ?? 0) + 1,
            }
          : {}),
      });
      // The shell wrote announcement and answer into the open chat: it is the one the next turn loads.
      if (gleicherChat) await this.lade();
      return true;
    } catch (e) {
      if (this.abgebrocheneHintergruende.has(id)) return false;
      meldeAppFehler("tutor", e);
      this.hintergrundLaeufe.delete(id);
      halten.hintergrundEnde(id);
      const gleicherChat = this.chatNr === meinChat;
      this.setze({
        hintergrund: this.naechsterHintergrund(),
        ...(gleicherChat ? { zeile: text(e) } : {}),
      });
      if (gleicherChat) await this.lade();
      return false;
    } finally {
      this.abgebrocheneHintergruende.delete(id);
      if (this.hintergrundLaeufe.delete(id)) {
        this.setze({ hintergrund: this.naechsterHintergrund() });
      }
      halten.hintergrundEnde(id);
    }
  }

  /** The question (or free background preparation) in flight ends immediately in the UI and backend. */
  abbrechen(id?: string): void {
    const beendeHintergrund = (ziel: string) => {
      if (!this.hintergrundLaeufe.has(ziel)) return;
      this.abgebrocheneHintergruende.add(ziel);
      this.hintergrundLaeufe.delete(ziel);
      halten.hintergrundEnde(ziel);
      this.setze({ hintergrund: this.naechsterHintergrund(), zeile: "Abgebrochen." });
      void this.api.abbrechen(ziel).catch(() => {});
    };
    if (id !== undefined) {
      beendeHintergrund(id);
      return;
    }
    if (this.z.frage !== null) {
      const lauf = this.lauf;
      this.abgebrocheneLaeufe.add(lauf);
      this.lauf++;
      clearTimeout(this.leseUhr);
      halten.ende(lauf, "Abgebrochen.");
      this.flush();
      this.setze({ frage: null, live: null, zeile: "Abgebrochen." });
      if (this.selbstAngehalten) {
        const darfWeiter = this.gestoppt === null;
        this.selbstAngehalten = false;
        if (darfWeiter) chat.setze({ angehalten: false });
      }
      void this.api.abbrechen().catch(() => {});
      return;
    }
    const hintergrundId = this.z.hintergrund;
    if (hintergrundId) beendeHintergrund(hintergrundId);
  }

  /** Flushes any buffered stream chunks synchronously and cancels a pending animation frame. */
  flush(): void {
    this.stoppeLiveRaf();
    if (!this.livePuffer) return;
    const text = this.livePuffer;
    this.livePuffer = "";
    this.setze({ live: (this.z.live ?? "") + text });
  }

  async leeren(): Promise<void> {
    if (this.laeuft()) return;
    try {
      await this.api.leeren();
      this.chatNr++;
    } catch (e) {
      meldeAppFehler("tutor", e);
      this.setze({ zeile: text(e) });
      return;
    }
    await this.frisch();
  }

  /** An earlier chat, to read and go on with. Calls no model. */
  async oeffnen(id: string): Promise<boolean> {
    if (this.laeuft()) return false;
    try {
      await this.api.oeffnen(id);
      this.chatNr++;
    } catch (e) {
      meldeAppFehler("tutor", e);
      this.setze({ zeile: text(e) });
      return false;
    }
    await this.frisch();
    return true;
  }

  async loeschen(id: string): Promise<void> {
    if (this.laeuft()) return;
    try {
      await this.api.loeschen(id);
      if (this.z.stand?.chat_id === id) await this.frisch();
      else await this.lade();
    } catch (e) {
      this.setze({ zeile: text(e) });
    }
  }

  /** Cards, proposals, and stale chat/playback buffers belong to the talk they came from (#1907). */
  async frisch(): Promise<void> {
    clearTimeout(this.leseUhr);
    this.selbstAngehalten = false;
    this.lauf++;
    this.chatNr++;
    this.flush();
    freiVorwissenCheck.schliesse();
    this.setze({
      stand: this.z.stand ? { ...this.z.stand, chat_id: null, verlauf: [] } : null,
      frage: null,
      live: null,
      karten: [],
      vorhaben: [],
      blatt: null,
      zeile: null,
      meldung: null,
      letzteAntwortBrett: undefined,
    });
    // An open wb_frage belongs to the active board log, not the old chat buffer (#3079).
    const offenesBrett = tutorBrett.zustand()?.brett;
    const frageBehalten = !!offenesBrett && chat.zustand().frage?.brett === offenesBrett;
    chat.setze({ satz: null, ...(frageBehalten ? {} : { frage: null }), spielt: null, angehalten: false, halt: false });
    await this.lade();
  }

  async vorhabenAusfuehren(id: string): Promise<void> {
    try {
      await this.api.vorhabenAusfuehren(id);
      merkeTutorAufruf({ name: "vorhaben_ausfuehren", abgelehnt: false });
      this.setze({ vorhaben: this.z.vorhaben.filter((v) => v.id !== id), zeile: "Liegt im Eingang.", hinweis: true });
    } catch (e) {
      meldeAppFehler("tutor", e);
      this.setze({ zeile: text(e) });
    }
  }

  async vorhabenVerwerfen(id: string): Promise<void> {
    merkeTutorAufruf({ name: "vorhaben_verwerfen", abgelehnt: false });
    this.setze({ vorhaben: this.z.vorhaben.filter((v) => v.id !== id) });
    await this.api.vorhabenVerwerfen(id).catch(() => {});
  }

  /** The file is in; reading it may take a moment, and the call only starts with text or pictures. */
  async blattGeben(name: string | null, lesen: () => Promise<BlattDatei>): Promise<void> {
    if (this.laeuft()) return;
    const meinChat = this.chatNr;
    this.setze({ blatt: { art: "liest", name }, zeile: null });
    try {
      const gelesen = await this.api.blattLesen(await lesen());
      if (this.chatNr !== meinChat) return;
      this.setze({ blatt: { art: "vorschau", gelesen }, zeile: gelesen.warnungen[0] ?? null, hinweis: true });
    } catch (e) {
      meldeAppFehler("tutor", e);
      if (this.chatNr !== meinChat) return;
      this.setze({ blatt: null, zeile: text(e) });
    }
    if (this.chatNr === meinChat) await this.lade();
  }

  async blattEintragen(wahl: BlattWahl): Promise<void> {
    const b = this.z.blatt;
    if (b?.art !== "vorschau") return;
    try {
      const ergebnis = await this.api.blattEintragen(b.gelesen.schluessel, wahl);
      this.setze({ blatt: { art: "fertig", ergebnis, titel: wahl.titel }, zeile: null });
    } catch (e) {
      this.setze({ zeile: text(e) });
    }
  }

  blattZu(): void {
    this.setze({ blatt: null });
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

  private setze(teil: Partial<FreiZustand>): void {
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
    // A new line is a failure unless its setter says otherwise.
    this.z = { ...this.z, ...("zeile" in teil ? { hinweis: false } : {}), ...teil };
    for (const l of this.lauscher) l();
  }
}

export const freiSteuerung = new FreiSteuerung(tauriFreiApi);
