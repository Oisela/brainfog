import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { neueId } from "./api";
import {
  halteBrett,
  ladeAbspiel,
  laufSpeicher,
  lektionApi,
  merkeAbspiel,
  merkeBrettWunsch,
  lektionFenster,
  plan,
  planWeiter,
  type LektionVorbereitet,
  type LektionWo,
  vorbereitungApi,
} from "./lektion";
import {
  abschnittFertig,
  abschnittHinweis,
  abschnitteBereit,
  aktuelleLiveAktionen,
  bucheLiveVerbrauch,
  erledigt,
  formatiereLiveProtokoll,
  formatiereTokens,
  fortschritt,
  liveBilanz,
  schrittQuelle,
  schrittTokenText,
  verlaufZeilen,
  zerlegeAktion,
  type LiveVerbrauch,
} from "./fortschritt";
import { kopiereInZwischenablage } from "../zwischenablage";
import { Text } from "./karten";
import { ProbeLaeufer } from "./kacheln/Erklaer";
import { Kapitelwahl, spanne, type KapitelWahl } from "./Kapitelwahl";
import { tauriBrettApi } from "./api";
import { tutorWartet } from "./wartet";
import { messen, messenApi } from "./messen/messen";
import "./messen/messen.css";
import { halten } from "./halten";
import { tutorBrett } from "./seite";
import { Dialog } from "../design/Dialog";
import { SymbolBild } from "../design/SymbolBild";
import { Haken } from "../design/Tinte";
import { hashFuer } from "../einstellungen/seiten";
import { useNavigation } from "../layout/navigation";
import { enthaelt, normalisiere } from "../lernen/liste";
import { explorerApi } from "../explorer/api";
import { meldeAppFehler } from "../feedback/konsole";
import type { FreiKontext } from "../tutor/frei/api";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { zettelApi } from "../zettel/zettel.api";
import type { LektionBegonnen } from "../../../typen/LektionBegonnen";
import type { LektionNaehe } from "../../../typen/LektionNaehe";
import type { LektionPlan } from "../../../typen/LektionPlan";
import type { LektionQuelle } from "../../../typen/LektionQuelle";
import type { LektionSprache } from "../../../typen/LektionSprache";
import type { LektionStil } from "../../../typen/LektionStil";
import type { LektionWunsch } from "../../../typen/LektionWunsch";
import type { Genauigkeit } from "../../../typen/Genauigkeit";
import type { ErklaerVorbereitung } from "../../../typen/ErklaerVorbereitung";
import type { Vorbereitung } from "../../../typen/Vorbereitung";
import type { VorbereitungZeile } from "../../../typen/VorbereitungZeile";
import { LektionModellwahl, modellwahlApi, type LektionModell } from "../tutor/frei/modellwahl.platz";
import { haengtAb, machtGerade, modellKurz, pauseNach } from "./warten";
import "./lektion.css";

const SPRACHE: [LektionSprache, string][] = [
  ["einfach", "Einfach"],
  ["normal", "Normal"],
  ["fachlich", "Fachlich"],
];
const NAEHE: [LektionNaehe, string][] = [
  ["genau", "Genau wie dort"],
  ["darueber", "Darüber hinaus"],
  ["uebersicht", "Übersicht"],
];
/** Template (8. 12.): each choice with a sign in front, as in the window of the exercise. */
const mitZeichen = <T,>(werte: [T, string][], zeichen: string[]): [T, string][] => werte.map(([w, text], i) => [w, `${zeichen[i]} ${text}`]);
const GENAU: [Genauigkeit, string][] = [
  ["kurz", "Kurz"],
  ["normal", "Normal"],
  ["streng", "Streng"],
];

/** One line of what he does while preparing: it runs, then it has its tick and stays (4. 12.). */
export function Schritt({ fertig = false, laeuft = !fertig, children }: { fertig?: boolean; laeuft?: boolean; children: ReactNode }) {
  return (
    <li className={laeuft ? "lektion-schritt laeuft" : "lektion-schritt"} data-fertig={fertig || undefined}>
      <span className="lektion-schritt-zeichen" aria-hidden="true">
        {fertig ? <Haken zieht /> : laeuft ? <span className="dreht" /> : "•"}
      </span>
      <span>{children}</span>
    </li>
  );
}

const schritteText = (n: number) => (n === 1 ? "1 Schritt" : `${n} Schritte`);

/** Shared scrollable live activity list for lesson and exercise preparation (#3087, #3103). */
export function LiveAktionsListe({
  aktionen,
  laeuft,
  verbrauch,
}: {
  aktionen: string[];
  laeuft: boolean;
  verbrauch?: Record<number, LiveVerbrauch>;
}) {
  const listeRef = useRef<HTMLOListElement | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const [kopierStand, setKopierStand] = useState<"bereit" | "ok" | "fehler">("bereit");
  useEffect(() => {
    if (!laeuft || !listeRef.current) return;
    listeRef.current.scrollTop = listeRef.current.scrollHeight;
  }, [aktionen.length, laeuft]);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  if (aktionen.length === 0) return null;
  const bilanz = liveBilanz(aktionen, verbrauch);
  const kopiere = async () => {
    window.clearTimeout(timerRef.current);
    try {
      await kopiereInZwischenablage(formatiereLiveProtokoll(aktionen, laeuft, verbrauch));
      setKopierStand("ok");
    } catch {
      setKopierStand("fehler");
    }
    timerRef.current = window.setTimeout(() => setKopierStand("bereit"), 2000);
  };
  return (
    <section className="lektion-live-protokoll" aria-label="Live-Aktivität">
      <div className="lektion-live-kopf">
        <span className="lektion-live-titel">Live-Aktivität</span>
        <span className="lektion-live-kopf-rechts">
          <span>{schritteText(aktionen.length)}</span>
          <button
            type="button"
            className="lektion-live-kopieren"
            aria-label="Live-Aktivität kopieren"
            onClick={() => void kopiere()}
          >
            {kopierStand === "ok"
              ? "Kopiert"
              : kopierStand === "fehler"
                ? "Kopieren fehlgeschlagen"
                : "Kopieren"}
          </button>
        </span>
      </div>
      <div className="lektion-live-bilanz" aria-label="Token-Übersicht">
        <span className="lektion-live-quelle code">Code: {bilanz.codeSchritte} (0 Tokens)</span>
        <span className="lektion-live-quelle ki">
          {bilanz.tokensGesamt > 0
            ? `KI: ${bilanz.kiSchritte} · ${formatiereTokens(bilanz.tokensGesamt)} Tokens (${formatiereTokens(bilanz.tokensEin)} In / ${formatiereTokens(bilanz.tokensAus)} Out)`
            : `KI: ${bilanz.kiSchritte} · 0 Tokens`}
        </span>
      </div>
      <ol ref={listeRef} className="lektion-live-liste">
        {aktionen.map((roh, i) => {
          const aktiv = laeuft && i === aktionen.length - 1;
          const anzeige = zerlegeAktion(aktiv ? roh : erledigt(roh));
          const quelle = schrittQuelle(roh);
          return (
            <li
              key={`${i}-${roh}`}
              className={aktiv ? "lektion-live-zeile laeuft" : "lektion-live-zeile"}
              data-fertig={!aktiv || undefined}
              data-quelle={quelle}
            >
              <span className="lektion-schritt-zeichen" aria-hidden="true">
                {aktiv ? <span className="dreht" /> : <Haken zieht />}
              </span>
              <span className="lektion-live-text">
                {anzeige.bereich && (
                  <>
                    <span className="lektion-live-tag">{anzeige.bereich}</span>{" "}
                  </>
                )}
                {aktiv ? `${anzeige.text} …` : anzeige.text}
              </span>
              <span className={`lektion-live-quelle ${quelle}`}>
                {schrittTokenText(quelle, verbrauch?.[i], aktiv)}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const dateiname = (pfad: string) => pfad.split("/").pop()!;
export const name = (pfad: string) =>
  dateiname(pfad).replace(/\.(pdf|md)$/i, "");
export const art = (pfad: string) => (/\.pdf$/i.test(pfad) ? "PDF" : "Notiz");

/** Without a Cortex the window offers nothing: then the search goes through all his readable files. */
export async function alleDateien(): Promise<LektionQuelle[]> {
  const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
  const baeume = await Promise.all(vaults.map((v) => explorerApi.baum(v.id)));
  return baeume
    .flatMap((b) => b.dateien)
    .filter((d) => d.da && /\.(pdf|md)$/i.test(d.pfad))
    .map((d) => ({ datei: d.kennung, pfad: d.pfad, gewaehlt: false, dateiart: d.art ?? undefined }));
}

/** Lines that start a step in what he writes while planning ("1. …"), for the progress. */
export const geplant = (text: string) =>
  text.split("\n").filter((z) => /^\s*\d+[.)]\s/.test(z)).length;

/** Seconds without incoming output/activity before showing the hang warning (LZ1). */

/** The running line before the core names an action and before the plan has a step (LZ1). */
function fortschrittText(gelesenAnzahl: number): string {
  return gelesenAnzahl === 0 ? "Die Quellen werden gelesen …" : "Die Lektion wird geplant …";
}

const gelesenZahl = (lauf: Lauf | null) =>
  lauf?.art === "bereit" ? lauf.v.gelesen.length : lauf?.art === "liest" ? lauf.gelesen.length : 0;

/** The chip value of "Weiß ich nicht mehr", next to the answers' indices. */
const WEISS_NICHT = "weiss-nicht";

export type Lauf =
  | {
      art: "liest";
      text: string;
      gelesen: string[];
      aktion: string | null;
      letzteAktivitaet: number;
      /** The longest pause so far that something came after, in ms (T6j). */
      pause?: number;
      /** When Los was pressed, and the step whose script is being written (LP1). */
      seit: number;
      schreibt: number;
      /** The core's live labels in order, each once in a row: the list that stays (LP1). */
      aktionen: string[];
      /** Token usage booked onto AI steps in `aktionen` (#3103). */
      verbrauch: Record<number, LiveVerbrauch>;
      /** Model and connection actually running this attempt, reported by the core (T6p). */
      modell?: string;
    }
  | { art: "bereit"; v: LektionVorbereitet }
  | { art: "go" };

export function Wahl<T extends string>({
  titel,
  werte,
  wert,
  onWahl,
  name = titel,
  hilfe,
}: {
  titel: string;
  werte: [T, string][];
  wert: T;
  onWahl: (w: T) => void;
  name?: string;
  hilfe?: string;
}) {
  return (
    <fieldset className="lektion-wahl">
      <legend>
        <Text text={titel} />
        {hilfe && (
          <span className="lektion-info" title={hilfe} aria-label={hilfe} tabIndex={0}>
            ⓘ
          </span>
        )}
      </legend>
      {werte.map(([w, text]) => (
        <label
          key={w}
          className={w === wert ? "lektion-chip gewaehlt" : "lektion-chip"}
        >
          <input
            type="radio"
            name={name}
            checked={w === wert}
            onChange={() => onWahl(w)}
          />
          {/* One span, so the chip's flex box does not split text and formulas into items and drop the spaces between them (T6m). */}
          <span>
            <Text text={text} />
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function vorbereitungFehler(text: string, was: "Lektion" | "Übung") {
  if (/context_length_exceeded|prompt is too long/i.test(text)) {
    return was === "Übung"
      ? "Das gewählte Blatt ist für das Modell zu lang. Wähle weniger Aufgaben oder ein anderes Modell."
      : "Der gewählte Text ist für das Modell zu lang. Wähle weniger Seiten oder ein anderes Modell.";
  }
  const fehler = was === "Lektion" && text.startsWith("Rückfrage des Tutors: ")
    ? "Der Tutor konnte keinen Lernweg vorbereiten."
    : text;
  if (was === "Übung" && /Theorie-Kacheln/i.test(fehler)) {
    return /Theorie erneut bauen/.test(fehler) ? fehler : `${fehler} Klicke auf „Theorie erneut bauen“.`;
  }
  return `${fehler} Klicke auf „Neu versuchen“.`;
}

/** What Los and Go call: the lesson's commands or the exercise's (0.7, K4, K6). */
export interface Vorbereiter<W> {
  vorbereiten: (
    wunsch: W,
    kontext: FreiKontext,
    stueck: (text: string) => void,
    gelesen: (zeile: string) => void,
    aktion?: (text: string) => void,
    vorbereitung?: string,
    aktivesModell?: (name: string) => void,
    lebt?: () => void,
    verbrauch?: (v: LiveVerbrauch) => void,
  ) => Promise<LektionVorbereitet>;
  go: (
    wunsch: W,
    plan: LektionPlan,
    chat: string | null,
    vorbereitung?: string,
  ) => Promise<LektionBegonnen>;
}

/** How often a running preparation's list is read from the core (VH1); the log is read cached. */
const ZEILEN_MS = 1500;

function istLektionVorbereitet(ergebnis: unknown): ergebnis is LektionVorbereitet {
  if (!ergebnis || typeof ergebnis !== "object") return false;
  const v = ergebnis as Partial<LektionVorbereitet>;
  return !!v.plan && Array.isArray(v.plan.schritte);
}

/** What the window starts with when the header brings a run back (VH1). */
function laufVon(w: Vorbereitung | undefined): Lauf | null {
  if (w?.art === "bereit" && istLektionVorbereitet(w.ergebnis)) return { art: "bereit", v: w.ergebnis };
  if (w?.art !== "laeuft") return null;
  const jetzt = Date.now();
  return {
    art: "liest",
    text: "",
    gelesen: [],
    aktion: null,
    letzteAktivitaet: jetzt,
    seit: jetzt,
    schreibt: 0,
    aktionen: [],
    verbrauch: {},
  };
}

/**
 * Los and Go of a window in `lektionFenster`, the same for lesson and exercise: Los prepares in a
 * chat of its own, Go makes the new board and asks for its first dot; closing without Go goes back.
 */
export function useVorbereiten<W>(api: Vorbereiter<W>, was: "Lektion" | "Übung" = "Lektion", wieder?: Vorbereitung, schluessel?: string) {
  const { geheZu } = useNavigation();
  const [lauf, setLauf] = useState<Lauf | null>(() => laufVon(wieder));
  // VH1: the run's ID in the core's log, and its fixed steps as the core counts them.
  const id = useRef<string | null>(wieder?.id ?? null);
  const [zeilen, setZeilen] = useState<VorbereitungZeile[]>(wieder?.zeilen ?? []);
  // A run brought back goes on with his wish of then; the pages may not show all of it.
  const [gemerkt, setGemerkt] = useState<W | undefined>(wieder?.wunsch as W | undefined);
  const liesZeilen = () => {
    const i = id.current;
    if (i) void vorbereitungApi.stand(i).then((st) => i === id.current && Array.isArray(st?.zeilen) && setZeilen(st.zeilen), () => {});
  };
  const [fehler, setFehler] = useState<string | null>(() =>
    wieder?.fehler ? vorbereitungFehler(wieder.fehler, was) : null,
  );
  // NO2b: a stalled preparation reports its reason to the error mark in the header without popping up.
  const [warnung, setWarnung] = useState<string | null>(null);
  const klein = useSyncExternalStore(lektionFenster.abonniere, () => lektionFenster.klein(schluessel));
  // NO7: while its check questions are open the run needs him („braucht dich“, „Beantworten“).
  const fragt = useSyncExternalStore(messen.abonniere, () => !!schluessel && messen.wartet(schluessel));
  // LV1982: a silence warning while still running stays calm ("laeuft" + warnung), never red "fehler".
  const laufWarnung = lauf?.art === "liest" ? warnung : null;
  const stand = lauf?.art === "bereit"
    ? "bereit"
    : lauf && fragt
      ? "wartet"
      : lauf
        ? "laeuft"
        : fehler
          ? "fehler"
          : klein
            ? "wartet"
            : null;
  // VH2: the header lists every run with its ID and how far its steps are.
  const fertig = zeilen.filter((z) => z.stand === "fertig").length;
  useEffect(
    () => lektionFenster.melde(stand && { was, art: stand }, schluessel, { vid: id.current, fertig, gesamt: zeilen.length, schritte: zeilen.map(({ text, stand }) => ({ text, stand })), fehler, warnung: laufWarnung }),
    [stand, was, schluessel, fertig, zeilen, lauf, fehler, laufWarnung],
  );
  const begonnen = useRef(false);
  const laufRef = useRef(lauf);
  laufRef.current = lauf;
  const zeilenRef = useRef(zeilen);
  zeilenRef.current = zeilen;
  const gemerktRef = useRef(gemerkt);
  gemerktRef.current = gemerkt;
  // The round of Los or Go still running: until it ends the shell holds the panel and refuses another board.
  const runde = useRef<Promise<unknown>>(Promise.resolve());
  const offen = useRef(true);
  const abgebrochen = useRef(false);
  // VH1: while a run goes, its list is read from the core; the log grows with sources read and
  // sections built, on any connection. A run brought back while it still goes (after a reload)
  // has no stream to this window, so here it also learns the end: its plan or its error.
  const laeuft = lauf?.art === "liest";
  useEffect(() => {
    if (!laeuft) return;
    const t = setInterval(() => {
      const i = id.current;
      if (!i) return;
      void vorbereitungApi.stand(i).then((st) => {
        if (i !== id.current || !Array.isArray(st?.zeilen)) return;
        setZeilen(st.zeilen);
        if (i !== wieder?.id || st.art === "laeuft") return;
        laufSpeicher.weg(i);
        if (st.art === "bereit" && istLektionVorbereitet(st.ergebnis)) setLauf({ art: "bereit", v: st.ergebnis });
        else {
          setLauf(null);
          setFehler(vorbereitungFehler(st.fehler ?? "Die Vorbereitung ist abgebrochen.", was));
        }
      }, () => {});
    }, ZEILEN_MS);
    return () => clearInterval(t);
  }, [laeuft]);
  // VB1: only an explicit close (via `lektionFenster.schliesse`) drops the run; an unexpected unmount
  // (crash/reload/remount) keeps it so it comes back as interrupted with „Neu versuchen“.
  useEffect(() => {
    offen.current = true;
    return () => {
      offen.current = false;
      const bewusst = schluessel !== undefined ? !lektionFenster.hat(schluessel) : !lektionFenster.zustand();
      if (bewusst) {
        if (schluessel) messen.weg(schluessel);
        if (id.current && !begonnen.current) void vorbereitungApi.weg(id.current).catch(() => {});
        if (id.current) laufSpeicher.weg(id.current);
        return;
      }
      if (laufRef.current?.art === "liest" && id.current) {
        lektionFenster.unterbrich(schluessel, {
          id: id.current,
          was: was === "Übung" ? "uebung" : "lektion",
          art: "unterbrochen",
          zeilen: zeilenRef.current,
          wunsch: gemerktRef.current ?? null,
          ergebnis: null,
          fehler: "Die Vorbereitung wurde unterbrochen.",
        });
      }
    };
  }, []);

  // Closing unmounts the window; its cleanup above aborts and goes back.
  const zu = () => lektionFenster.schliesse(schluessel);
  // The cross and Esc: while a preparation runs, is ready or failed
  // they only put the window away, he gets it back from the header; "Abbrechen" stops it.
  const ablegen = () => {
    if (!lauf && !fehler) return zu();
    (document.activeElement as HTMLElement | null)?.blur();
    lektionFenster.setzeKlein(true, schluessel);
  };

  const startetRef = useRef(false);

  function abbrechen() {
    abgebrochen.current = true;
    startetRef.current = false;
    if (schluessel) messen.weg(schluessel);
    if (id.current) {
      void vorbereitungApi.weg(id.current).catch(() => {});
      laufSpeicher.weg(id.current);
    }
    id.current = null;
    setGemerkt(undefined);
    setZeilen([]);
    setWarnung(null);
    setLauf(null);
  }

  async function los(wunsch: W) {
    if (startetRef.current) return;
    startetRef.current = true;
    setFehler(null);
    setWarnung(null);
    // A previous failed run is done; this Los starts a new one.
    if (id.current) {
      void vorbereitungApi.weg(id.current).catch(() => {});
      laufSpeicher.weg(id.current);
    }
    const neu = neueId();
    id.current = neu;
    laufSpeicher.merke(neu, was === "Übung" ? "uebung" : "lektion", wunsch);
    // A run replaced by "Neu versuchen" or stopped may still answer: only this run's own news count (T6j).
    const aktuell = () => id.current === neu;
    setZeilen([]);
    setGemerkt(wunsch);
    abgebrochen.current = false;
    // NO2b: stay visible in the window after Los; only Minimieren/× puts it up into the header mark.
    setLauf({
      art: "liest",
      text: "",
      gelesen: [],
      aktion: null,
      letzteAktivitaet: Date.now(),
      seit: Date.now(),
      schreibt: 0,
      aktionen: [],
      verbrauch: {},
    });
    // NO7 / #1950: MC/Feynman measurement runs strictly before lessons, never before exercises.
    if (schluessel) {
      messen.weg(schluessel);
      if (was === "Lektion") {
        void messenApi.fragen("lektion", wunsch).then(
          (m) => m && aktuell() && messen.frage(schluessel, neu, m),
          () => {},
        );
      }
    }
    try {
      const v = await (runde.current = api.vorbereiten(
        wunsch,
        {
          ansicht: "tutor",
          fach: null,
          blatt: null,
          brett: null,
          datei: null,
          stift: null,
        },
        (t) =>
          aktuell() &&
          setLauf((l) =>
            l?.art === "liest"
              ? {
                  ...l,
                  text: l.text + t,
                  letzteAktivitaet:
                    t.length > 0 ? Date.now() : l.letzteAktivitaet,
                  pause: t.length > 0 ? pauseNach(l, Date.now()) : l.pause,
                }
              : l,
          ),
        (z) => {
          if (!aktuell()) return;
          setLauf((l) =>
            l?.art === "liest"
              ? {
                  ...l,
                  gelesen: [...l.gelesen, z],
                  letzteAktivitaet: Date.now(),
                  pause: pauseNach(l, Date.now()),
                }
              : l,
          );
          liesZeilen();
        },
        (a) =>
          aktuell() &&
          setLauf((l) => {
            if (l?.art !== "liest") return l;
            const letzte = l.aktionen.at(-1) ?? "";
            // Unnumbered `Kachel bauen` from the protocol log matches the API path's `Kachel N bauen` right before it.
            const doppelt =
              letzte === a ||
              (a === "Kachel bauen" && /^Kachel \d+ bauen$/.test(letzte));
            return {
              ...l,
              aktion: doppelt ? l.aktion : a,
              letzteAktivitaet: Date.now(),
              pause: pauseNach(l, Date.now()),
              aktionen: doppelt ? l.aktionen : [...l.aktionen, a],
              // Tile messages only prove writing started; revised tiles must not count as new steps.
              schreibt: Math.max(
                l.schreibt,
                Number(/^Schritt (\d+) schreiben$/.exec(a)?.[1] ?? 0),
                /^Kachel (?:\d+ )?bauen$/.test(a) ? 1 : 0,
              ),
            };
          }),
        neu,
        (m) =>
          aktuell() &&
          setLauf((l) =>
            l?.art === "liest"
              ? {
                  ...l,
                  modell: m,
                  letzteAktivitaet: Date.now(),
                  pause: undefined,
                }
              : l,
          ),
        () =>
          aktuell() &&
          setLauf((l) =>
            l?.art === "liest"
              ? {
                  ...l,
                  letzteAktivitaet: Date.now(),
                  pause: pauseNach(l, Date.now()),
                }
              : l,
          ),
        (t) =>
          aktuell() &&
          setLauf((l) =>
            l?.art === "liest"
              ? {
                  ...l,
                  verbrauch: bucheLiveVerbrauch(l.aktionen, l.verbrauch, t),
                  letzteAktivitaet: Date.now(),
                  pause: pauseNach(l, Date.now()),
                }
              : l,
          ),
      ));
      laufSpeicher.weg(neu);
      if (!aktuell()) return;
      liesZeilen();
      if (offen.current && !abgebrochen.current) setLauf({ art: "bereit", v });
    } catch (e) {
      laufSpeicher.weg(neu);
      if (!offen.current || abgebrochen.current || !aktuell()) return;
      setLauf(null);
      setFehler(vorbereitungFehler(String(e), was));
    } finally {
      if (aktuell()) startetRef.current = false;
    }
    void freiSteuerung.lade();
  }

  const goLaeuftRef = useRef(false);

  async function go(wunsch: W, v: LektionVorbereitet) {
    if (goLaeuftRef.current) return;
    goLaeuftRef.current = true;
    setFehler(null);
    setLauf({ art: "go" });
    try {
      const b = await (runde.current = api.go(wunsch, v.plan, v.chat, id.current ?? undefined));
      begonnen.current = true;
      if (id.current) laufSpeicher.weg(id.current);
      const w = wunsch as { cortex?: string | null; dateien?: string[]; blatt?: string; was?: string; aufgaben?: string };
      const istUebungWunsch = was === "Übung" || Boolean(w.blatt);
      merkeBrettWunsch(b.kopf.id, {
        cortex: w.cortex ?? undefined,
        ...(w.blatt ? { datei: w.blatt, uebung: true } : { dateien: w.dateien, was: w.was || b.kopf.titel, uebung: istUebungWunsch }),
      });
      const vorher = tutorBrett.zustand()?.brett;
      if (vorher && vorher !== b.kopf.id) halteBrett(vorher);
      tutorBrett.setze(
        { art: "brett", brett: b.kopf.id, titel: b.kopf.titel },
        {
          ablauf: istUebungWunsch ? "uebung" : "lektion",
          cortex: w.cortex ?? null,
        },
      );
      await freiSteuerung.frisch();
      // VR1821: preparations started from Dateien stay there until the user clicks Go / Los.
      geheZu("tutor");
      lektionFenster.schliesse(schluessel);
      // 0.8.9, H5: a preparation that built sections plays them; „Weiter“ then needs no model.
      // Only ready sections play; a step whose section is not ready falls to the model (`nochmal`).
      if (v.abschnitte && (await ladeAbspiel(b.kopf.id, v.abschnitte, v.plan.schritte.length))) {
        await merkeAbspiel(b.kopf.id, b.plan, v.abschnitte);
      }
      await plan.lies(b.kopf.id);
      // 0.8, I3: when the brain filled a prior-knowledge slip, Hans asks first before step 1.
      const z = await zettelApi.stand(b.kopf.id).catch(() => null);
      // The slip's own buttons set Hans' sentence (ZettelKnoepfe).
      // SL2: from another page the tutor does not start to talk; it begins when he is on the page Tutor.
      // BG1: after Go the first dot of a lesson is a bigger preparation; exercises never show the old „Start“ box (NO9c).
      const istUebung = plan.stand(b.kopf.id)?.ablauf === "uebung";
      if (!(z?.zettelart === "vorwissen" && z.offen))
        await tutorWartet.starte(b.kopf.id, () => {
          if (!istUebung) halten.gross(b.kopf.id);
          return planWeiter(b.kopf.id);
        });
    } catch (e) {
      if (!offen.current) {
        meldeAppFehler("lektion", e);
        return;
      }
      setLauf({ art: "bereit", v });
      setFehler(String(e));
    } finally {
      goLaeuftRef.current = false;
    }
  }

  // Keep the live action list and token usage across „bereit“ and „go“ so both dialogs retain what ran (#3087, #3103).
  const aktionenRef = useRef<string[]>([]);
  const verbrauchRef = useRef<Record<number, LiveVerbrauch>>({});
  if (!lauf) {
    aktionenRef.current = [];
    verbrauchRef.current = {};
  } else if (lauf.art === "liest") {
    aktionenRef.current = lauf.aktionen;
    verbrauchRef.current = lauf.verbrauch;
  }
  const aktionen = aktionenRef.current;
  const verbrauch = verbrauchRef.current;

  return { lauf, setLauf, fehler, setFehler, setWarnung, zu, ablegen, klein, abbrechen, los, go, zeilen, aktionen, verbrauch, gemerkt, setGemerkt };
}

/** AT1895: bounded wait for an in-flight probe after plan completion (above PROBE_FRIST_MS = 10 s). */
const POST_PROBE_FRIST_MS = 15_000;

/** The single-sheet window "Lektion erstellen" (NO2b, template 8. 12.): sources, chapters of chosen
 * PDFs, style and model on one sheet, one main button at the bottom right (Los, then Minimieren,
 * then Go). Errors and timeouts blink in the header mark instead of popping the window open.
 */
export function LektionFenster({ wo, schluessel }: { wo: LektionWo; schluessel?: string }) {
  const [cortex, setCortex] = useState<string | null>(wo.cortex ?? null);
  const [liste, setListe] = useState<LektionQuelle[] | null>(null);
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [suche, setSuche] = useState("");
  const [ordnerBaum, setOrdnerBaum] = useState(false);
  const [was, setWas] = useState(wo.was ?? "");
  // #1337: ticked chapters or pages per chosen PDF; none means the whole file.
  const [wahlen, setWahlen] = useState<Record<string, KapitelWahl>>({});
  const [stil, setStil] = useState<LektionStil>(
    (wo.wieder?.wunsch as LektionWunsch | undefined)?.stil ?? {
      sprache: "normal",
      naehe: "genau",
      genauigkeit: "normal",
    },
  );
  // MW1: model and thinking level for this lesson only; the choice goes with every Los of it.
  const [modell, setModell] = useState<LektionModell | null>(null);
  const { lauf, setLauf, fehler, setFehler, setWarnung, zu, ablegen, klein, abbrechen, los, go, zeilen: kernZeilen, aktionen, verbrauch, gemerkt } =
    useVorbereiten<LektionWunsch>(
      { ...lektionApi, vorbereiten: (w, k, s, g, a, v, m, l, t) => lektionApi.vorbereiten(w, k, s, g, a, v, modell, m, l, t) },
      "Lektion",
      wo.wieder,
      schluessel,
    );
  // T6j: the model's name in the status line, this lesson's pick or else the preparation default.
  const [modellName, setModellName] = useState<string | null>(null);
  useEffect(() => {
    if (lauf?.art !== "liest") return;
    let aus = false;
    modellwahlApi.lies().then(
      (w) => {
        if (aus || !w) return;
        const m = modell
          ? w.modelle?.find((x) => x.verbindung === modell.verbindung && x.modell === modell.modell)
          : w.vorbereiten;
        setModellName(m?.name ?? null);
      },
      () => {},
    );
    return () => {
      aus = true;
    };
  }, [lauf?.art, modell]);
  const [jetzt, setJetzt] = useState(() => Date.now());
  useEffect(() => {
    if (lauf?.art !== "liest") return;
    setJetzt(Date.now());
    const id = setInterval(() => setJetzt(Date.now()), 1000);
    return () => clearInterval(id);
  }, [lauf?.art]);
  // "Überspringen" of the questions at the start (K7b): Go sends them without answers.
  const [weg, setWeg] = useState(false);
  // 0.8.9, H5: the sections of the preparation, from the log; the ID from the first probe request.
  const [vorbereitung, setVorbereitung] = useState<ErklaerVorbereitung | null>(null);
  const [abschnittPlan, setAbschnittPlan] = useState<string | null>(null);
  const [probeAntworten, setProbeAntworten] = useState(0);
  const [probeAbgelaufen, setProbeAbgelaufen] = useState(false);
  useEffect(() => {
    if (!lauf) setAbschnittPlan(null);
  }, [lauf]);
  const boxen = useRef(new Map<string, HTMLInputElement>());
  const klappeRef = useRef<HTMLElement | null>(null);
  const naechsterFokus = useRef<
    { art: "datei"; id: string } | { art: "klappe" } | null
  >(null);
  useEffect(() => {
    let aus = false;
    (async () => {
      const a = await lektionApi.start(wo);
      const quellen = a.quellen.length ? a.quellen : await alleDateien();
      if (aus) return;
      setCortex(a.cortex);
      setListe(quellen);
      setGewaehlt(
        new Set(
          // Only what the list shows: a source from another Cortex would go along unseen.
          wo.dateien?.filter((d) => quellen.some((q) => q.datei === d)) ??
            quellen.filter((q) => q.gewaehlt).map((q) => q.datei),
        ),
      );
    })().catch((e) => aus || setFehler(String(e)));
    return () => {
      aus = true;
    };
  }, [wo.datei, wo.cortex]);

  const anfrage = normalisiere(suche.trim());
  const sichtbar = useMemo(
    () =>
      (liste ?? []).filter(
        (q) => !anfrage || enthaelt(normalisiere(dateiname(q.pfad)), anfrage),
      ),
    [liste, anfrage],
  );
  const ausgewaehlt = sichtbar.filter((q) => gewaehlt.has(q.datei));
  const uebrige = sichtbar.filter((q) => !gewaehlt.has(q.datei));
  // Moving a source between chosen and collapsed unmounts its checkbox; restore focus to a visible neighbour.
  useEffect(() => {
    const ziel = naechsterFokus.current;
    if (!ziel) return;
    naechsterFokus.current = null;
    if (ziel.art === "klappe") klappeRef.current?.focus();
    else boxen.current.get(ziel.id)?.focus();
  }, [gewaehlt]);
  const wunsch: LektionWunsch = {
    cortex,
    quellen: [...gewaehlt],
    was: was.trim(),
    stil,
    bereiche: [...gewaehlt].flatMap((datei) =>
      (wahlen[datei]?.bereiche ?? []).map((b) => ({ datei, ...b })),
    ),
  };
  const pdfs = (liste ?? []).filter((q) => gewaehlt.has(q.datei) && /\.pdf$/i.test(q.pfad));
  const gewaehltNamen = (liste ?? [])
    .filter((q) => gewaehlt.has(q.datei))
    .map((q) => name(q.pfad));

  const v = lauf?.art === "bereit" && istLektionVorbereitet(lauf.v) ? lauf.v : null;
  const idDerAbschnitte = v ? (v.abschnitte ?? null) : lauf?.art === "liest" ? abschnittPlan : null;
  const zahlGeplant = v ? v.plan.schritte.length : lauf?.art === "liest" ? geplant(lauf.text) : 0;
  useEffect(() => {
    if (!idDerAbschnitte || !zahlGeplant) return setVorbereitung(null);
    let aus = false;
    let weg: (() => void) | undefined;
    const lies = () =>
      lektionApi.vorbereitung(idDerAbschnitte, zahlGeplant).then(
        (st) => aus || setVorbereitung(st),
        () => {},
      );
    void lies();
    tauriBrettApi.beiVerlauf(() => void lies()).then(
      (w) => (aus ? w() : (weg = w)),
      () => {},
    );
    return () => {
      aus = true;
      weg?.();
    };
  }, [idDerAbschnitte, zahlGeplant, lauf?.art, probeAntworten]);
  // Sections built under this preparation: playable sections (including bounded layout findings,
  // AT1895) count as ready so the dialog finishes cleanly on 100 % / Bereit / Go instead of hanging.
  // Only the count of this plan: a run that brings another plan must not show the old one's count.
  const abschnitte = vorbereitung?.plan === idDerAbschnitte && vorbereitung?.geplant === zahlGeplant ? vorbereitung : null;
  const fertigeAbschnitte = abschnitte ? abschnitteBereit(abschnitte) : 0;
  const hatOffeneProbe = !!abschnitte && abschnitte.abschnitte.some((a) => !abschnittFertig(a) && a.probe === "gebeten");
  useEffect(() => {
    setProbeAbgelaufen(false);
    if (!v || !hatOffeneProbe) return;
    const t = setTimeout(() => setProbeAbgelaufen(true), POST_PROBE_FRIST_MS);
    return () => clearTimeout(t);
  }, [v, hatOffeneProbe, idDerAbschnitte]);
  const probeWartet = !!v && hatOffeneProbe && !probeAbgelaufen;
  const abschnitteLaeuft = lauf?.art === "liest" || probeWartet;
  const unfertig = !!v && !!abschnitte && fertigeAbschnitte < abschnitte.geplant;
  const ohneAbschnitte = !!v && !!abschnitte && abschnitte.geplant > 0 && fertigeAbschnitte === 0;
  // T6f / AT1895: the header counts playable sections; with a section plan whose count has not come
  // yet (or could not be read) none counts as ready.
  useEffect(() => {
    const kopf = idDerAbschnitte && zahlGeplant ? {
      geplant: zahlGeplant,
      bereitePunkte: abschnitte?.abschnitte.filter(abschnittFertig).map((abschnitt) => abschnitt.punkt) ?? [],
      ...(abschnitte ? {} : { laedt: true as const }),
    } : null;
    lektionFenster.meldeAbschnitte(kopf, schluessel);
  }, [abschnitte, idDerAbschnitte, zahlGeplant, schluessel]);
  const aktivesModell = (lauf?.art === "liest" ? lauf.modell : null) ?? modellName;
  const liest = lauf?.art === "liest" || lauf?.art === "go";
  const stilleSek =
    lauf?.art === "liest"
      ? Math.max(0, Math.floor((jetzt - lauf.letzteAktivitaet) / 1000))
      : 0;
  const haengt = lauf?.art === "liest" && stilleSek >= haengtAb(lauf.pause ?? 0);
  // Each source's line shows as soon as the core has read it (K4b), the answer has them all again.
  const gelesen = v ? v.gelesen : lauf?.art === "liest" ? lauf.gelesen : [];
  // LP1: the honest bars, from the events the run already sent; the counting is in fortschritt.ts.
  const f = fortschritt({
    quellen: gewaehlt.size,
    gelesen: gelesenZahl(lauf),
    geplant: zahlGeplant,
    schreibt: lauf?.art === "liest" ? lauf.schreibt : 0,
    planFertig: !!v,
    abschnitte: abschnitte ? { bereit: fertigeAbschnitte, geplant: abschnitte.geplant } : null,
    seitMs: lauf?.art === "liest" ? jetzt - lauf.seit : 0,
  });
  // A step's script can grow the plan and so lower a share: the bar never goes back within a run.
  const hoechst = useRef(0);
  if (!lauf) hoechst.current = 0;
  else hoechst.current = f.fertig ? 1 : Math.max(hoechst.current, f.gesamt);
  const prozent = Math.floor(100 * hoechst.current);
  // VH1: the core's fixed steps; the guessed lines only where the core has none (no vault log).
  const geraten = verlaufZeilen({
    gelesen,
    aktionen,
    geplant: zahlGeplant,
    planFertig: !!v,
    // The sections have their own line with its bar below (UI 4. 12.).
    abschnitte: null,
  });
  const zeilen = kernZeilen.length
    ? kernZeilen.filter((z) => z.stand !== "offen").map((z) => ({ text: z.stand === "laeuft" ? `${z.text} …` : z.text, fertig: z.stand === "fertig" }))
    : geraten;
  const live = aktuelleLiveAktionen(
    aktionen,
    kernZeilen,
    abschnitte ? { bereit: fertigeAbschnitte, geplant: abschnitte.geplant } : null,
  );
  // NO2b: a stalled preparation shows on the header's error mark instead of popping the window open.
  useEffect(() => {
    setWarnung(haengt ? `${modellKurz(aktivesModell)} antwortet seit ${stilleSek} s nicht.` : null);
  }, [haengt, aktivesModell, stilleSek]);
  // While running or ready, keep the run's wish (VH1); back in the form after error/abort, edited options win.
  const wunschLos = lauf ? (gemerkt ?? wunsch) : wunsch;
  const ohneZiel = !wunsch.was && gewaehlt.size === 0;
  // #2022: once MessenFenster already measured prior knowledge, don't ask the legacy plan.fragen again.
  const messenAbgegeben = useSyncExternalStore(messen.abonniere, () =>
    !!schluessel && messen.abgegeben(schluessel),
  );
  const haupt =
    lauf?.art === "bereit"
      ? ohneAbschnitte
        ? {
            text: "Neu versuchen",
            aus: false,
            tu: () => {
              abbrechen();
              setWeg(false);
              void los(wunschLos);
            },
          }
        : {
            text: unfertig ? `Mit ${fertigeAbschnitte} von ${abschnitte!.geplant} starten` : "Go",
            aus: false,
            tu: () =>
              void go(
                wunschLos,
                messenAbgegeben
                  ? {
                      ...lauf.v,
                      plan: { ...lauf.v.plan, fragen: [] },
                    }
                  : weg
                    ? {
                        ...lauf.v,
                        plan: {
                          ...lauf.v.plan,
                          fragen: lauf.v.plan.fragen?.map(
                            ({ gewaehlt: _, weiss_nicht: __, geraten: ___, ...f }) => f,
                          ),
                        },
                      }
                    : lauf.v,
              ),
          }
      : lauf?.art === "liest"
        ? // MN1 / #3028: while it runs, the button explicitly says it continues in the background.
          { text: "Im Hintergrund weiterlaufen lassen (Minimieren)", aus: false, tu: ablegen }
        : {
            text: fehler ? "Neu versuchen" : "Los",
            aus: liest || ohneZiel,
            tu: () => {
              setWeg(false);
              void los(wunschLos);
            },
          };

  const fragen = messenAbgegeben ? [] : (v?.plan.fragen ?? []);
  const offeneFragen = !weg && fragen.some((f) => f.gewaehlt === undefined && !f.weiss_nicht);
  // UG1828: short visible takeaway of what Messen took over for this lesson.
  const messenHinweis = useSyncExternalStore(messen.abonniere, () =>
    schluessel ? messen.zusammenfassung(schluessel) : null,
  );
  // NO2 / LK8 / LV2014: ready, the header's „Los“ starts directly only once prior-knowledge questions are answered (or skipped) and at least 1 chapter exists.
  const losImKopf = lauf?.art === "bereit" && !ohneAbschnitte && !offeneFragen ? haupt.tu : null;
  useEffect(() => lektionFenster.setzeStart(schluessel, losImKopf));
  // NO2b / LV2014: error mark actions („Neu versuchen“, „Anderes Modell“) work from the header without a popup.
  useEffect(() => {
    const hatFehler = !!fehler || haengt || ohneAbschnitte;
    lektionFenster.setzeWiederholen(schluessel, hatFehler ? () => { abbrechen(); void los(wunschLos); } : null);
    lektionFenster.setzeModellWechsel(schluessel, hatFehler ? () => { abbrechen(); setFehler(null); lektionFenster.setzeKlein(false, schluessel); } : null);
  });

  const zusammen = [
    gewaehltNamen.length ? gewaehltNamen.join(" und ") : "ohne Quellen",
    [...gewaehlt].flatMap((datei) => wahlen[datei]?.titel ?? []).join(", "),
    wunschLos.bereiche?.length ? `Seiten ${wunschLos.bereiche.map(spanne).join(", ")}` : "",
    wunsch.was,
    `${SPRACHE.find(([w]) => w === stil.sprache)![1].toLowerCase()}e Sprache`,
    NAEHE.find(([w]) => w === stil.naehe)![1].toLowerCase(),
    GENAU.find(([w]) => w === stil.genauigkeit)![1].toLowerCase(),
  ]
    .filter(Boolean)
    .join(" · ");
  const teile =
    v?.plan.schritte.reduce((n, s) => n + (s.teile?.length ?? 0), 0) ?? 0;
  // An answer stays once chosen: seeing whether it was right must not let him change it.
  // "Weiß ich nicht mehr" is an answer too (Entwurf, Reiter 9).
  const waehle = (i: number, w: string) =>
    v &&
    fragen[i].gewaehlt === undefined &&
    !fragen[i].weiss_nicht &&
    setLauf({
      art: "bereit",
      v: {
        ...v,
        plan: {
          ...v.plan,
          fragen: fragen.map((f, j) =>
            j !== i
              ? f
              : w === WEISS_NICHT
                ? { ...f, weiss_nicht: true }
                : { ...f, gewaehlt: Number(w) },
          ),
        },
      },
    });
  // #1930 (MC1829): after a right pick, let the learner mark it as guessed/unsure so it won't count as `sitzt`.
  const toggleGeraten = (i: number) =>
    v &&
    fragen[i].gewaehlt === fragen[i].richtig &&
    setLauf({
      art: "bereit",
      v: {
        ...v,
        plan: {
          ...v.plan,
          fragen: fragen.map((f, j) => (j !== i ? f : { ...f, geraten: !f.geraten })),
        },
      },
    });

  const quellenNachOrdner = useMemo(() => {
    const gruppen = new Map<string, LektionQuelle[]>();
    for (const q of sichtbar) {
      const i = q.pfad.lastIndexOf("/");
      const ordner = i > 0 ? q.pfad.slice(0, i) : "Hauptordner";
      const arr = gruppen.get(ordner) ?? [];
      arr.push(q);
      gruppen.set(ordner, arr);
    }
    return [...gruppen.entries()];
  }, [sichtbar]);

  const quelleZeile = (q: LektionQuelle) => (
    <li key={q.datei}>
      <label
        className={
          gewaehlt.has(q.datei)
            ? "lektion-quelle gewaehlt"
            : "lektion-quelle"
        }
      >
        <input
          type="checkbox"
          ref={(el) => {
            if (!el) return;
            boxen.current.set(q.datei, el);
            return () => {
              if (boxen.current.get(q.datei) === el)
                boxen.current.delete(q.datei);
            };
          }}
          checked={gewaehlt.has(q.datei)}
          onChange={(e) => {
            const an = e.target.checked;
            if (anfrage) {
              naechsterFokus.current = { art: "datei", id: q.datei };
            } else {
              const gruppe = an ? uebrige : ausgewaehlt;
              const idx = gruppe.findIndex((x) => x.datei === q.datei);
              const nachbar = gruppe[idx + 1] ?? gruppe[idx - 1];
              naechsterFokus.current = nachbar
                ? { art: "datei", id: nachbar.datei }
                : an
                  ? { art: "datei", id: q.datei }
                  : { art: "klappe" };
            }
            const neu = new Set(gewaehlt);
            if (an) neu.add(q.datei);
            else neu.delete(q.datei);
            setGewaehlt(neu);
            // Unticked means the whole choice goes; ticked again it starts empty, as it shows.
            if (!an)
              setWahlen(({ [q.datei]: _, ...rest }) => rest);
          }}
        />
        <span title={q.pfad}>{name(q.pfad)}</span>
        <small>{art(q.pfad)}</small>
      </label>
    </li>
  );

  return (
    <>
      {/* Outside the window, so putting it away never stops a probe (0.8.9, H5; AT1895 bounded post-probe). */}
      {abschnitteLaeuft && <ProbeLaeufer beiPlan={setAbschnittPlan} beiAntwort={() => setProbeAntworten((n) => n + 1)} />}
      <Dialog
      className="lektion-fenster"
      label="Lektion erstellen"
      groesseMerken="lektion"
      onSchliessen={ablegen}
      schliessenBeiEsc={(e) => !(suche && e.target instanceof HTMLInputElement && e.target.type === "search")}
      schliessenBeiSchleier={false}
      versteckt={klein}
      portal
    >
      <header className="lektion-kopf">
        <h2>Lektion erstellen</h2>
        <button
          type="button"
          className="mit-symbol"
          aria-label="Schließen"
          onClick={ablegen}
        >
          ×
        </button>
      </header>
      <p className="lektion-erklaert">Der Tutor erklärt dir ein Thema aus deinen Quellen, Schritt für Schritt.</p>
      <div className="lektion-rumpf">
        <div className="lektion-seite">
          {!lauf && liste === null && !fehler ? (
            <div className="lektion-laden" role="status">
              <span className="dreht" aria-hidden="true" />
              <span>Quellen werden geladen …</span>
            </div>
          ) : !lauf && liste === null ? null : !lauf ? (
            <>
              <div className="lektion-suche-zeile">
                <input
                  type="search"
                  className="lektion-suche"
                  placeholder="⌕  Quellen suchen"
                  aria-label="Quellen suchen"
                  value={suche}
                  onChange={(e) => setSuche(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && suche) {
                      e.preventDefault();
                      e.stopPropagation();
                      e.nativeEvent.stopPropagation();
                      setSuche("");
                    }
                  }}
                />
                <span className="auswahl" role="group" aria-label="Quellen-Ansicht">
                  <button type="button" aria-pressed={!ordnerBaum} onClick={() => setOrdnerBaum(false)}>
                    Liste
                  </button>
                  <button type="button" aria-pressed={ordnerBaum} onClick={() => setOrdnerBaum(true)}>
                    Ordnerbaum
                  </button>
                </span>
              </div>
              <p className="lektion-titel">
                {cortex ? `In diesem Cortex: ${cortex}` : "Deine Dateien"}
              </p>
              {liste === null && !fehler && (
                <p className="gedaempft">Quellen werden gesucht …</p>
              )}
              {liste !== null && sichtbar.length === 0 && (
                <p className="gedaempft">
                  {anfrage
                    ? "Keine passende Datei."
                    : "Keine Quellen. Er erklärt dann frei."}
                </p>
              )}
              {ordnerBaum ? (
                <div className="lektion-baum" role="tree" aria-label="Quellen-Ordnerbaum">
                  {quellenNachOrdner.map(([ordner, dateien]) => (
                    <details key={ordner} className="lektion-ordner" open>
                      <summary>
                        <SymbolBild name="ordner" /> {ordner}
                      </summary>
                      <ul className="lektion-quellen">{dateien.map(quelleZeile)}</ul>
                    </details>
                  ))}
                </div>
              ) : (
                <>
                  {(anfrage ? sichtbar : ausgewaehlt).length > 0 && (
                    <ul className="lektion-quellen">
                      {(anfrage ? [...ausgewaehlt, ...uebrige] : ausgewaehlt).map(
                        quelleZeile,
                      )}
                    </ul>
                  )}
                  {!anfrage && uebrige.length > 0 && (
                    <details className="lektion-uebrige">
                      <summary ref={klappeRef}>
                        Weitere Quellen ({uebrige.length})
                      </summary>
                      <ul className="lektion-quellen">
                        {uebrige.map(quelleZeile)}
                      </ul>
                    </details>
                  )}
                </>
              )}
              {pdfs.map((q) => (
                <section key={q.datei} className="lektion-pdf" aria-label={name(q.pfad)}>
                  <p className="lektion-titel">{name(q.pfad)}</p>
                  <Kapitelwahl
                    datei={q.datei}
                    wahl={wahlen[q.datei]}
                    onWahl={(w) => setWahlen((alt) => ({ ...alt, [q.datei]: w }))}
                  />
                </section>
              ))}
              {(pdfs.length === 0 || !!wo.was) && (
                <>
                  <label className="lektion-titel" htmlFor="lektion-was">
                    {gewaehlt.size === 0 ? "Thema" : "Thema (optional)"}
                  </label>
                  <input
                    id="lektion-was"
                    type="text"
                    value={was}
                    placeholder="Kapitel 2, Gaußsches Gesetz"
                    onChange={(e) => setWas(e.target.value)}
                  />
                </>
              )}
              <Wahl
                hilfe="Einfach erklärt jedes Fachwort. Normal ist wie im Skriptum. Fachlich ist knapp und in Fachsprache."
                titel="Sprache"
                werte={mitZeichen(SPRACHE, ["🙂", "📘", "🎓"])}
                wert={stil.sprache}
                onWahl={(sprache) => setStil({ ...stil, sprache })}
              />
              <Wahl
                hilfe="„Genau wie dort“ bleibt bei Reihenfolge und Zeichen des Skriptums. „Darüber hinaus“ nimmt Hintergründe und Beispiele dazu. „Übersicht“ zeigt nur den roten Faden."
                titel="Nähe zum Skriptum"
                werte={mitZeichen(NAEHE, ["📄", "➕", "🗺"])}
                wert={stil.naehe}
                onWahl={(naehe) => setStil({ ...stil, naehe })}
              />
              <Wahl
                hilfe="Kurz ist das Nötigste. Normal hat die Zwischenschritte. Streng führt jede Herleitung ganz aus."
                titel="Wie genau"
                werte={mitZeichen(GENAU, ["⚡", "✔", "🔬"])}
                wert={stil.genauigkeit}
                onWahl={(genauigkeit) => setStil({ ...stil, genauigkeit })}
              />
              <fieldset className="lektion-wahl">
                <LektionModellwahl wert={modell} onWahl={setModell} />
              </fieldset>
            </>
          ) : (
            <>
              <p>{zusammen}</p>
              <div className="lektion-fortschritt">
                  {lauf.art === "liest" && <Nebel />}
                  {/* LP1: two honest bars, the whole run and the step now; full only when done. */}
                  <div className="lektion-balken-zeile">
                    <span className="gedaempft">Gesamt</span>
                    <span
                      className={f.fertig ? "lektion-balken voll" : "lektion-balken anteil"}
                      role="progressbar"
                      aria-label="Lektion erstellen, gesamt"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={prozent}
                      style={{ "--anteil": `${prozent}%` } as CSSProperties}
                    />
                    <span className="lektion-prozent">{prozent} %</span>
                  </div>
                  {!f.fertig && lauf.art !== "go" && abschnitteLaeuft && (
                    <div className="lektion-balken-zeile">
                      <span className="gedaempft">{f.schritt.text}</span>
                      <span
                        className={f.schritt.anteil === null ? "lektion-balken" : "lektion-balken anteil"}
                        role="progressbar"
                        aria-label={`Jetzt: ${f.schritt.text}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={f.schritt.anteil === null ? undefined : Math.floor(100 * f.schritt.anteil)}
                        style={{ "--anteil": `${100 * (f.schritt.anteil ?? 0)}%` } as CSSProperties}
                      />
                    </div>
                  )}
                  {lauf.art === "liest" && zahlGeplant > 0 && lauf.schreibt === 0 && !live.planAbgeschlossen && (
                    <p className="gedaempft">Die Zahl wächst, bis die Gliederung fertig ist.</p>
                  )}
                  {lauf.art === "liest" && <p className="gedaempft lektion-live">{f.zeit}</p>}
                  {v?.plan.skizze?.ziel && (
                    <p className="lektion-ziel">
                      Am Ende kannst du:{" "}
                      <b>
                        <Text text={v.plan.skizze.ziel} />
                      </b>
                    </p>
                  )}
                  {v?.plan.skizze?.erklaer_auftrag && (
                    <p className="lektion-ziel lektion-erklaer-auftrag" data-testid="lektion-erklaer-auftrag">
                      Erklär-Auftrag:{" "}
                      <b>
                        <Text text={v.plan.skizze.erklaer_auftrag} />
                      </b>
                    </p>
                  )}
                  {messenHinweis && (
                    <p className="lektion-messen-hinweis" role="status">
                      {messenHinweis}
                    </p>
                  )}
                  <ol className="lektion-schritte" role="status" aria-label="Vorbereiten">
                    {/* What happened stays, ticked; only the last line runs (LP1, Nachtrag 4. 12.). */}
                    {zeilen.map((z, i) => (
                      <Schritt key={i} fertig={z.fertig}>
                        <Text text={z.text} />
                      </Schritt>
                    ))}
                    {lauf.art === "liest" && !zeilen.some((z) => !z.fertig) && (
                      <Schritt>{fortschrittText(lauf.gelesen.length)}</Schritt>
                    )}
                    {v && (
                      <Schritt fertig>
                        „<Text text={v.plan.titel} />“: {schritteText(v.plan.schritte.length)} geplant
                        {teile ? `, ${teile === 1 ? "1 Teil" : `${teile} Teile`}` : ""}
                      </Schritt>
                    )}
                    {abschnitte && (
                      // Honest (0.8.9, H5; AT1895): tick once all planned sections are ready to play; stop spinning once preparation ends.
                      <Schritt fertig={fertigeAbschnitte >= abschnitte.geplant} laeuft={abschnitteLaeuft && fertigeAbschnitte < abschnitte.geplant}>
                        {fertigeAbschnitte} von {abschnitte.geplant} Abschnitten bereit
                        <span
                          className={fertigeAbschnitte >= abschnitte.geplant ? "lektion-balken voll" : "lektion-balken anteil"}
                          role="progressbar"
                          aria-label="Abschnitte"
                          aria-valuemin={0}
                          aria-valuemax={abschnitte.geplant}
                          aria-valuenow={fertigeAbschnitte}
                          style={{ "--anteil": `${(100 * fertigeAbschnitte) / abschnitte.geplant}%` } as CSSProperties}
                        />
                      </Schritt>
                    )}
                    {v && !unfertig && (
                      <Schritt fertig>
                        <b className="lektion-bereit">Bereit.</b>
                      </Schritt>
                    )}
                    {lauf.art === "go" && <Schritt>Das Whiteboard wird angelegt …</Schritt>}
                  </ol>
                  {kernZeilen.length > 0 && (
                    <LiveAktionsListe aktionen={live.aktionen} laeuft={lauf.art === "liest"} verbrauch={verbrauch} />
                  )}
                  {v?.antwort?.warnungen?.map((w) => (
                    <p key={w} className="gedaempft" role="status">
                      {w}
                    </p>
                  ))}
                  {lauf.art === "liest" && (
                    <>
                      <p className="lektion-weiter">
                        Läuft weiter, ich sage Bescheid. Mit „Minimieren“ geht das Fenster weg, oben in der Leiste holst du es zurück.
                      </p>
                      <p className="gedaempft lektion-live">
                        {machtGerade({
                          was:
                            live.laufend ??
                            [...zeilen].reverse().find((z) => !z.fertig)?.text.replace(/ …$/, "") ??
                            "bereitet vor",
                          zeichen: lauf.text.length,
                          stilleS: stilleSek,
                          modell: modellKurz(aktivesModell),
                        })}
                      </p>
                      {haengt && (
                        // Yellow, a warning: nothing broke yet, it may still come (T6j, LV1982). Errors stay red below.
                        <div className="lektion-haengt" role="status">
                          <p>
                            {modellKurz(aktivesModell)} antwortet seit {stilleSek} s nicht. Versuch es neu oder nimm ein anderes Modell.
                          </p>
                          <div className="lektion-haengt-knoepfe">
                            <button
                              type="button"
                              onClick={() => {
                                abbrechen();
                                void los(wunschLos);
                              }}
                            >
                              Neu versuchen
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                abbrechen();
                                setFehler(null);
                              }}
                            >
                              Anderes Modell
                            </button>
                            <button type="button" onClick={abbrechen}>
                              Abbrechen
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                  {abschnitte &&
                    (lauf.art === "liest" || unfertig) &&
                    abschnitte.abschnitte
                      .filter((a) => !abschnittFertig(a))
                      .map((a) => (
                        <p key={a.punkt} className="gedaempft">
                          {abschnittHinweis(a, abschnitteLaeuft)}
                        </p>
                      ))}
                  {v && fragen.length > 0 && !weg && (
                    <div className="lektion-fragen">
                      <p className="lektion-titel">
                        Fragen am Anfang: Was sitzt, wird kürzer.
                      </p>
                      {fragen.map((f, i) => (
                        <div key={i}>
                          <Wahl
                            titel={f.text}
                            name={`frage-${i}`}
                            werte={[
                              ...f.optionen.map((o, j): [string, string] => [
                                String(j),
                                o,
                              ]),
                              [WEISS_NICHT, "Weiß ich nicht mehr"],
                            ]}
                            wert={
                              f.weiss_nicht
                                ? WEISS_NICHT
                                : String(f.gewaehlt ?? "")
                            }
                            onWahl={(w) => waehle(i, w)}
                          />
                          {(f.gewaehlt !== undefined || f.weiss_nicht) && (
                            <p className="gedaempft lektion-frage-rueckmeldung">
                              {f.weiss_nicht ? (
                                <>
                                  Richtig ist:{" "}
                                  <Text text={f.optionen[f.richtig]} />
                                </>
                              ) : f.gewaehlt === f.richtig ? (
                                <>
                                  <span>
                                    {f.geraten
                                      ? "? Unsicher – wird mit erklärt."
                                      : "✓ Stimmt."}
                                  </span>
                                  <button
                                    type="button"
                                    className={`messen-unsicher-knopf${f.geraten ? " aktiv" : ""}`}
                                    aria-pressed={!!f.geraten}
                                    onClick={() => toggleGeraten(i)}
                                  >
                                    War geraten / Unsicher
                                  </button>
                                </>
                              ) : (
                                <>
                                  ✗ Richtig ist:{" "}
                                  <Text text={f.optionen[f.richtig]} />
                                </>
                              )}
                            </p>
                          )}
                        </div>
                      ))}
                      <button type="button" onClick={() => setWeg(true)}>
                        Überspringen
                      </button>
                    </div>
                  )}
                  {v && fragen.length > 0 && weg && (
                    <p className="gedaempft">Fragen übersprungen.</p>
                  )}
                </div>
            </>
          )}
          {ohneAbschnitte && !fehler && (
            <p className="fehler" role="alert">
              Es wurden keine Kapitel gebaut. Versuch es neu oder wähle ein anderes Modell.
            </p>
          )}
          {fehler && (
            <p className="fehler" role="alert">
              {fehler}
              {/Budget|Obergrenze|Schlüssel|Verbindung/i.test(fehler) && (
                <>
                  {" "}
                  <a className="verweis" href={hashFuer("verbindungen")} onClick={ablegen}>
                    Zu den Verbindungen
                  </a>
                </>
              )}
            </p>
          )}
        </div>
      </div>
      <footer className="lektion-fuss">
        {/* The cross only puts the window away while he prepares; this stops or dismisses it. */}
        {(lauf || fehler) && (
          <button
            type="button"
            className="lektion-abbrechen"
            disabled={lauf?.art === "go"}
            onClick={lauf?.art === "liest" ? abbrechen : zu}
          >
            Abbrechen
          </button>
        )}
        {ohneAbschnitte && (
          <button
            type="button"
            onClick={() => {
              abbrechen();
              setFehler(null);
            }}
          >
            Anderes Modell
          </button>
        )}
        <button
          type="button"
          className="primaer"
          disabled={haupt.aus}
          onClick={haupt.tu}
        >
          {haupt.text}
        </button>
      </footer>
      </Dialog>
    </>
  );
}

/** LP1: calm fog and a light while he waits, like the start (design/Start.tsx); still with „Weniger Bewegung“. */
function Nebel() {
  return (
    <div className="lektion-nebel" aria-hidden="true">
      <i />
      <i />
      <i />
      <b />
    </div>
  );
}
