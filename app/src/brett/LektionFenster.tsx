import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { neueId } from "./api";
import {
  ladeAbspiel,
  lektionApi,
  merkeAbspiel,
  lektionFenster,
  plan,
  planWeiter,
  type LektionVorbereitet,
  type LektionWo,
  vorbereitungApi,
} from "./lektion";
import { befundAnzeige, fortschritt, verlaufZeilen } from "./fortschritt";
import { Text } from "./karten";
import { ProbeLaeufer } from "./kacheln/Erklaer";
import { Kapitelwahl, spanne, type KapitelWahl } from "./Kapitelwahl";
import { tauriBrettApi } from "./api";
import { tutorWartet } from "./wartet";
import { halten } from "./halten";
import { tutorBrett } from "./seite";
import { SpielInhalt } from "../dev/spiel/Spiel";
import { spiel } from "../dev/spiel/spiel";
import { useVariante } from "../dev/Variante";
import { Dialog } from "../design/Dialog";
import { Haken } from "../design/Tinte";
import { explorerApi } from "../explorer/api";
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

const SEITEN = ["Quellen", "Seiten", "Stil", "Start"] as const;
/** The page with the summary and Los. */
const START = SEITEN.length - 1;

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
/** Dev proposal (8. 12.): each choice with a sign in front, as in the window of the exercise. */
const mitZeichen = <T,>(werte: [T, string][], zeichen: string[]): [T, string][] => werte.map(([w, text], i) => [w, `${zeichen[i]} ${text}`]);
const GENAU: [Genauigkeit, string][] = [
  ["kurz", "Kurz"],
  ["normal", "Normal"],
  ["streng", "Streng"],
];

/** One line of what he does while preparing: it runs, then it has its tick and stays (4. 12.). */
export function Schritt({ fertig = false, children }: { fertig?: boolean; children: ReactNode }) {
  return (
    <li className={fertig ? "lektion-schritt" : "lektion-schritt laeuft"} data-fertig={fertig || undefined}>
      <span className="lektion-schritt-zeichen" aria-hidden="true">
        {fertig ? <Haken zieht /> : <span className="dreht" />}
      </span>
      <span>{children}</span>
    </li>
  );
}

const schritteText = (n: number) => (n === 1 ? "1 Schritt" : `${n} Schritte`);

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
    .map((d) => ({ datei: d.kennung, pfad: d.pfad, gewaehlt: false }));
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
  /** Dev proposal (8. 12.): what the choices mean, behind a sign beside the title. */
  hilfe?: string;
  titel: string;
  werte: [T, string][];
  wert: T;
  onWahl: (w: T) => void;
  name?: string;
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
  if (was === "Lektion" && /context_length_exceeded|prompt is too long/i.test(text)) {
    return "Der gewählte Text ist für das Modell zu lang. Wähle weniger Seiten oder ein anderes Modell.";
  }
  const fehler = was === "Lektion" && text.startsWith("Rückfrage des Tutors: ")
    ? "Der Tutor konnte keinen Lernweg vorbereiten."
    : text;
  return `${fehler} Drück noch einmal Los.`;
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

/** What the window starts with when the header brings a run back (VH1). */
function laufVon(w: Vorbereitung | undefined): Lauf | null {
  if (w?.art === "bereit" && w.ergebnis) return { art: "bereit", v: w.ergebnis as LektionVorbereitet };
  if (w?.art !== "laeuft") return null;
  const jetzt = Date.now();
  return { art: "liest", text: "", gelesen: [], aktion: null, letzteAktivitaet: jetzt, seit: jetzt, schreibt: 0, aktionen: [] };
}

/**
 * Los and Go of a window in `lektionFenster`, the same for lesson and exercise: Los prepares in a
 * chat of its own, Go makes the new board and asks for its first dot; closing without Go goes back.
 */
export function useVorbereiten<W>(api: Vorbereiter<W>, was: "Lektion" | "Übung" = "Lektion", wieder?: Vorbereitung, schluessel?: string) {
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
  const klein = useSyncExternalStore(lektionFenster.abonniere, () => lektionFenster.klein(schluessel));
  // Put away and no run any more: it ended in an error or a question, so the header says it waits.
  const stand = lauf?.art === "bereit" ? "bereit" : lauf ? "laeuft" : klein ? "wartet" : null;
  // VH2: the header lists every run with its ID and how far its steps are.
  const fertig = zeilen.filter((z) => z.stand === "fertig").length;
  useEffect(
    () => lektionFenster.melde(stand && { was, art: stand }, schluessel, { vid: id.current, fertig, gesamt: zeilen.length }),
    [stand, was, schluessel, fertig, zeilen.length, lauf],
  );
  const [fehler, setFehler] = useState<string | null>(() =>
    wieder?.fehler ? vorbereitungFehler(wieder.fehler, was) : null,
  );
  const begonnen = useRef(false);
  const gelaufen = useRef(false);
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
        if (st.art === "bereit" && st.ergebnis) setLauf({ art: "bereit", v: st.ergebnis as LektionVorbereitet });
        else {
          setLauf(null);
          setFehler(vorbereitungFehler(st.fehler ?? "Die Vorbereitung ist abgebrochen.", was));
        }
      }, () => {});
    }, ZEILEN_MS);
    return () => clearInterval(t);
  }, [laeuft]);
  // Cleanup on unmount, not only on the close button: switching the view (Ctrl+2) unmounts the page Tutor mid-Los.
  useEffect(() => {
    offen.current = true;
    return () => {
      offen.current = false;
      // Closed without Go: the header does not bring the run back.
      if (id.current && !begonnen.current) void vorbereitungApi.weg(id.current).catch(() => {});
      if (!gelaufen.current) return;
      // Otherwise the window would open again later on the page Tutor, empty, with the preparation lost.
      lektionFenster.schliesse(schluessel);
      // VH2: the run has a chat of its own and `weg` ended it; the chat and the board he has open are not touched.
    };
  }, []);

  // Closing unmounts the window; its cleanup above aborts and goes back.
  const zu = () => lektionFenster.schliesse(schluessel);
  // The cross, Esc and a click beside the window: while a preparation runs or is ready they only put
  // the window away, he gets it back from the header; "Abbrechen" is the way to stop it.
  const ablegen = () => {
    if (!lauf) return zu();
    (document.activeElement as HTMLElement | null)?.blur();
    lektionFenster.setzeKlein(true, schluessel);
  };

  function abbrechen() {
    abgebrochen.current = true;
    if (id.current) void vorbereitungApi.weg(id.current).catch(() => {});
    id.current = null;
    setZeilen([]);
    setLauf(null);
  }

  async function los(wunsch: W) {
    setFehler(null);
    // Dev walk-through (dev/spiel): his buttons work, but nothing real is prepared; the window shows
    // its reading state for a moment, then the walk-through goes on.
    if (import.meta.env.DEV && spiel.zustand()) {
      setGemerkt(wunsch);
      setLauf({ art: "liest", text: "", gelesen: [], aktion: null, letzteAktivitaet: Date.now(), seit: Date.now(), schreibt: 0, aktionen: [] });
      // Only from the step it began on: he may have gone on himself in the meantime.
      const hier = spiel.zustand();
      // Its steps tick off one after the other, as the core would report them.
      const TEXTE = ["Quellen lesen", "Cortex fragen: was kann er schon", "Fragen an dich vorbereiten", "Kacheln bauen"];
      const spiele = (n: number) => {
        if (spiel.zustand() !== hier) return;
        if (n > TEXTE.length) return spiel.weiter();
        setZeilen(TEXTE.map((text, i) => ({ schritt: "lesen", text, stand: i < n ? "fertig" : i === n ? "laeuft" : "offen" }) as unknown as VorbereitungZeile));
        setTimeout(() => spiele(n + 1), 1500);
      };
      spiele(0);
      return;
    }
    // A previous failed run is done; this Los starts a new one.
    if (id.current) void vorbereitungApi.weg(id.current).catch(() => {});
    const neu = neueId();
    id.current = neu;
    // A run replaced by "Neu versuchen" or stopped may still answer: only this run's own news count (T6j).
    const aktuell = () => id.current === neu;
    setZeilen([]);
    setGemerkt(wunsch);
    abgebrochen.current = false;
    gelaufen.current = true;
    setLauf({
      art: "liest",
      text: "",
      gelesen: [],
      aktion: null,
      letzteAktivitaet: Date.now(),
      seit: Date.now(),
      schreibt: 0,
      aktionen: [],
    });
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
          setLauf((l) =>
            l?.art === "liest"
              ? {
                  ...l,
                  aktion: a,
                  letzteAktivitaet: Date.now(),
                  pause: pauseNach(l, Date.now()),
                  aktionen: l.aktionen.at(-1) === a ? l.aktionen : [...l.aktionen, a],
                  schreibt: Math.max(
                    l.schreibt,
                    Number(/^Schritt (\d+) schreiben$/.exec(a)?.[1] ?? 0),
                  ),
                }
              : l,
          ),
        neu,
      ));
      if (!aktuell()) return;
      liesZeilen();
      if (offen.current && !abgebrochen.current) setLauf({ art: "bereit", v });
    } catch (e) {
      if (!offen.current || abgebrochen.current || !aktuell()) return;
      setLauf(null);
      setFehler(vorbereitungFehler(String(e), was));
    }
    void freiSteuerung.lade();
  }

  async function go(wunsch: W, v: LektionVorbereitet) {
    setFehler(null);
    setLauf({ art: "go" });
    try {
      const b = await (runde.current = api.go(wunsch, v.plan, v.chat, id.current ?? undefined));
      begonnen.current = true;
      tutorBrett.setze({ art: "brett", brett: b.kopf.id, titel: b.kopf.titel });
      await freiSteuerung.frisch();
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
      // BG1: after Go the first dot is a bigger preparation; once it takes long, it waits for „Start“.
      if (!(z?.zettelart === "vorwissen" && z.offen)) await tutorWartet.starte(b.kopf.id, () => (halten.gross(b.kopf.id), planWeiter(b.kopf.id)));
    } catch (e) {
      if (!offen.current) return;
      setLauf({ art: "bereit", v });
      setFehler(String(e));
    }
  }

  return { lauf, setLauf, fehler, setFehler, zu, ablegen, klein, abbrechen, los, go, zeilen, gemerkt, setGemerkt };
}

/**
 * The window "Lektion erstellen" (0.7, A5; entwuerfe/v0.7/ablaeufe, "Lektion" and "Aus dem
 * Cortex starten"): pages Quellen, Stil, Start, one main button at the bottom right that is
 * Weiter, then Los, then Go. Los prepares in the window until "Bereit"; Go makes the new
 * whiteboard, opens it and starts step one. Everything it decides comes from the core (K4).
 */
export function LektionFenster({ wo, schluessel }: { wo: LektionWo; schluessel?: string }) {
  const [seite, setSeite] = useState(wo.seite === "start" ? START : 0);
  const [cortex, setCortex] = useState<string | null>(wo.cortex ?? null);
  const [liste, setListe] = useState<LektionQuelle[] | null>(null);
  const [gewaehlt, setGewaehlt] = useState<Set<string>>(new Set());
  const [suche, setSuche] = useState("");
  const [was, setWas] = useState(wo.was ?? "");
  // #1337: ticked chapters or pages per chosen PDF; none means the whole file.
  // Held here, not in the picker: it is unmounted on Weiter, in the search and on unticking.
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
  const { lauf, setLauf, fehler, setFehler, zu, ablegen, klein, abbrechen, los, go, zeilen: kernZeilen, gemerkt, setGemerkt } =
    useVorbereiten<LektionWunsch>(
      { ...lektionApi, vorbereiten: (w, k, s, g, a, v) => lektionApi.vorbereiten(w, k, s, g, a, v, modell) },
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

  const anfrage = suche.trim().toLowerCase();
  const sichtbar = useMemo(
    () =>
      (liste ?? []).filter(
        (q) => !anfrage || dateiname(q.pfad).toLowerCase().includes(anfrage),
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
  const ohneTeil = useVariante("teil", 2, ["wie bisher", "ohne bei PDF"]) === 1;
  const pdfs = (liste ?? []).filter((q) => gewaehlt.has(q.datei) && /\.pdf$/i.test(q.pfad));
  const gewaehltNamen = (liste ?? [])
    .filter((q) => gewaehlt.has(q.datei))
    .map((q) => name(q.pfad));

  const v = lauf?.art === "bereit" ? lauf.v : null;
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
  }, [idDerAbschnitte, zahlGeplant]);
  // Sections built under this preparation: the bar counts the ready ones, Go waits for all.
  // Also with none built yet: „0 von 7“, not a full bar.
  // Only the count of this plan: a run that brings another plan must not show the old one's count.
  const abschnitte = vorbereitung?.plan === idDerAbschnitte && vorbereitung?.geplant === zahlGeplant ? vorbereitung : null;
  const unfertig = !!v && !!abschnitte && abschnitte.bereit < abschnitte.geplant;
  // T6f: the header says „fertig“ only once every section is ready, else „3 von 4 bereit“. With a
  // section plan whose count has not come yet (or could not be read) none counts as ready.
  useEffect(() => {
    const kopf = idDerAbschnitte && zahlGeplant ? {
      geplant: zahlGeplant,
      bereitePunkte: abschnitte?.abschnitte.filter((abschnitt) => abschnitt.bereit).map((abschnitt) => abschnitt.punkt) ?? [],
    } : null;
    lektionFenster.meldeAbschnitte(kopf, schluessel);
  }, [abschnitte, idDerAbschnitte, zahlGeplant, schluessel]);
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
    abschnitte,
    seitMs: lauf?.art === "liest" ? jetzt - lauf.seit : 0,
  });
  // A step's script can grow the plan and so lower a share: the bar never goes back within a run.
  const hoechst = useRef(0);
  if (!lauf) hoechst.current = 0;
  else hoechst.current = f.fertig ? 1 : Math.max(hoechst.current, f.gesamt);
  const prozent = Math.floor(100 * hoechst.current);
  // What happened stays after the run, too (Nachtrag 4. 12.): Bereit and Go keep the last list.
  const aktionen = useRef<string[]>([]);
  if (!lauf) aktionen.current = [];
  else if (lauf.art === "liest") aktionen.current = lauf.aktionen;
  // VH1: the core's fixed steps; the guessed lines only where the core has none (no vault log).
  const geraten = verlaufZeilen({
    gelesen,
    aktionen: aktionen.current,
    geplant: zahlGeplant,
    planFertig: !!v,
    // The sections have their own line with its bar below (UI 4. 12.).
    abschnitte: null,
  });
  const zeilen = kernZeilen.length
    ? kernZeilen.filter((z) => z.stand !== "offen").map((z) => ({ text: z.stand === "laeuft" ? `${z.text} …` : z.text, fertig: z.stand === "fertig" }))
    : geraten;
  // Never quietly: an error, his question or a hang bring the window back at once. A run that
  // came back interrupted after a start waits in the header instead (VH1): it is not new.
  const ersterFehler = useRef(fehler);
  useEffect(() => {
    if ((fehler && fehler !== ersterFehler.current) || haengt) lektionFenster.setzeKlein(false, schluessel);
  }, [fehler, haengt, schluessel]);
  // A plan prepared for other pages is not the one Go may take: back on them, Los comes again.
  const gehe = (i: number) => {
    setSeite(i);
    if (i < START) {
      setLauf(null);
      setGemerkt(undefined);
    }
  };
  // A run brought back keeps his wish of then (VH1); the pages may not show all of it.
  const wunschLos = gemerkt ?? wunsch;
  const ohneZiel = !wunsch.was && gewaehlt.size === 0;
  const haupt =
    seite < START
      ? {
          text: "Weiter",
          aus: seite === 0 && ohneZiel,
          tu: () => gehe(seite + 1),
        }
      : lauf?.art === "bereit"
        ? {
            text: unfertig ? `Mit ${abschnitte!.bereit} von ${abschnitte!.geplant} starten` : "Go",
            aus: false,
            tu: () =>
              void go(
                wunschLos,
                weg
                  ? {
                      ...lauf.v,
                      plan: {
                        ...lauf.v.plan,
                        fragen: lauf.v.plan.fragen?.map(
                          ({ gewaehlt: _, weiss_nicht: __, ...f }) => f,
                        ),
                      },
                    }
                  : lauf.v,
              ),
          }
        : lauf?.art === "liest"
          ? // MN1: while it runs, the button says it may go into the background, so he finds out by himself.
            { text: "Minimieren", aus: false, tu: ablegen }
          : {
              text: "Los",
              aus: liest || ohneZiel,
              tu: () => {
                setWeg(false);
                void los(wunschLos);
              },
            };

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
  const fragen = v?.plan.fragen ?? [];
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
      {/* Outside the window, so putting it away never stops a probe (0.8.9, H5). */}
      {lauf?.art === "liest" && <ProbeLaeufer beiPlan={setAbschnittPlan} />}
      <Dialog
      className="lektion-fenster"
      label="Lektion erstellen"
      groesseMerken="lektion"
      onSchliessen={ablegen}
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
        <ol className="lektion-schiene" aria-label="Seiten">
          {SEITEN.map((t, i) => (
            <li key={t} aria-current={i === seite ? "step" : undefined}>
              <button
                type="button"
                disabled={liest || (i > 0 && ohneZiel)}
                onClick={() => gehe(i)}
              >
                {i + 1}&nbsp; {t}
              </button>
            </li>
          ))}
        </ol>
        <div className="lektion-seite">
          {seite === 0 && (
            <>
              <input
                type="search"
                className="lektion-suche"
                placeholder="⌕  Quellen suchen"
                aria-label="Quellen suchen"
                value={suche}
                onChange={(e) => setSuche(e.target.value)}
              />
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
              {/* Played (dev variant only): reading a ticked source in, right below the sources; it counts what it finds. */}
              {ohneTeil && gewaehltNamen.length > 0 && <Einlesen key={gewaehltNamen.join()} name={gewaehltNamen.at(-1)!} />}
              {/* With a PDF ticked the part is chosen on the next page (chapters, pages). */}
              {!ohneTeil && (
                <>
              <label className="lektion-titel" htmlFor="lektion-was">
                Welcher Teil? (leer = alles)
              </label>
              <input
                id="lektion-was"
                type="text"
                autoFocus
                value={was}
                placeholder="Kapitel 2, Gaußsches Gesetz"
                onChange={(e) => setWas(e.target.value)}
              />
                </>
              )}
            </>
          )}
          {seite === 1 && (
            <>
              {/* QE1: each chosen PDF one after the other, its chapters or pages to tick. */}
              {pdfs.length === 0 && (
                <p className="gedaempft">Keine PDF gewählt. Der Tutor nimmt die Quellen ganz.</p>
              )}
              {pdfs.map((q) => (
                <section key={q.datei} className="lektion-pdf" aria-label={name(q.pfad)}>
                  <p className="lektion-titel">{name(q.pfad)}</p>
                  {/* Dev walk-through: the test PDFs have no contents, so a played one stands in. */}
                  {import.meta.env.DEV && spiel.zustand() ? (
                    <SpielInhalt />
                  ) : (
                  <Kapitelwahl
                    datei={q.datei}
                    wahl={wahlen[q.datei]}
                    onWahl={(w) => setWahlen((alt) => ({ ...alt, [q.datei]: w }))}
                  />
                  )}
                </section>
              ))}
            </>
          )}
          {seite === 2 && (
            <>
              <Wahl
                hilfe={ohneTeil ? "Einfach erklärt jedes Fachwort. Normal ist wie im Skriptum. Fachlich ist knapp und in Fachsprache." : undefined}
                titel="Sprache"
                werte={ohneTeil ? mitZeichen(SPRACHE, ["🙂", "📘", "🎓"]) : SPRACHE}
                wert={stil.sprache}
                onWahl={(sprache) => setStil({ ...stil, sprache })}
              />
              <Wahl
                hilfe={ohneTeil ? "„Genau wie dort“ bleibt bei Reihenfolge und Zeichen des Skriptums. „Darüber hinaus“ nimmt Hintergründe und Beispiele dazu. „Übersicht“ zeigt nur den roten Faden." : undefined}
                titel="Nähe zum Skriptum"
                werte={ohneTeil ? mitZeichen(NAEHE, ["📄", "➕", "🗺"]) : NAEHE}
                wert={stil.naehe}
                onWahl={(naehe) => setStil({ ...stil, naehe })}
              />
              <Wahl
                hilfe={ohneTeil ? "Kurz ist das Nötigste. Normal hat die Zwischenschritte. Streng führt jede Herleitung ganz aus." : undefined}
                titel="Wie genau"
                werte={ohneTeil ? mitZeichen(GENAU, ["⚡", "✔", "🔬"]) : GENAU}
                wert={stil.genauigkeit}
                onWahl={(genauigkeit) => setStil({ ...stil, genauigkeit })}
              />
              <fieldset className="lektion-wahl">
                {!ohneTeil && <legend>Modell</legend>}
                <LektionModellwahl wert={modell} onWahl={setModell} />
              </fieldset>
            </>
          )}
          {seite === START && (
            <>
              <p>{zusammen}</p>
              {lauf && (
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
                  {!f.fertig && lauf.art !== "go" && (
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
                  {lauf.art === "liest" && zahlGeplant > 0 && lauf.schreibt === 0 && (
                    <p className="gedaempft">Die Zahl wächst, bis die Gliederung fertig ist.</p>
                  )}
                  {lauf.art === "liest" && <p className="gedaempft lektion-live">{f.zeit}</p>}
                  {v?.plan.skizze?.ziel && (
                    <p className="lektion-ziel">
                      Am Ende kannst du: <b>{v.plan.skizze.ziel}</b>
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
                      // Honest (0.8.9, H5): the tick only once every section passed its probe.
                      <Schritt fertig={abschnitte.bereit >= abschnitte.geplant}>
                        {abschnitte.bereit} von {abschnitte.geplant} Abschnitten bereit
                        <span
                          className={abschnitte.bereit >= abschnitte.geplant ? "lektion-balken voll" : "lektion-balken anteil"}
                          role="progressbar"
                          aria-label="Abschnitte"
                          aria-valuemin={0}
                          aria-valuemax={abschnitte.geplant}
                          aria-valuenow={abschnitte.bereit}
                          style={{ "--anteil": `${(100 * abschnitte.bereit) / abschnitte.geplant}%` } as CSSProperties}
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
                  {lauf.art === "liest" && (
                    <>
                      <p className="lektion-weiter">
                        Läuft weiter, ich sage Bescheid. Mit „Minimieren“ geht das Fenster weg, oben in der Leiste holst du es zurück.
                      </p>
                      <p className="gedaempft lektion-live">
                        {machtGerade({
                          was: lauf.aktion ?? [...zeilen].reverse().find((z) => !z.fertig)?.text.replace(/ …$/, "") ?? "bereitet vor",
                          zeichen: lauf.text.length,
                          stilleS: stilleSek,
                          modell: modellKurz(modellName),
                        })}
                      </p>
                      {haengt && (
                        // Yellow, a warning: nothing broke yet, it may still come (T6j). Errors stay red below.
                        <div className="lektion-haengt" role="alert">
                          <p>
                            {modellKurz(modellName)} antwortet seit {stilleSek} s nicht. Versuch es neu oder nimm ein anderes Modell.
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
                                gehe(SEITEN.indexOf("Stil"));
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
                  {unfertig &&
                    abschnitte!.abschnitte
                      .filter((a) => !a.bereit)
                      .map((a) => (
                        <p key={a.punkt} className="gedaempft">
                          Schritt {a.punkt + 1}:{" "}
                          {a.probe === "befunde" ? (
                            <>
                              Probe mit Befund:{" "}
                              <Text text={befundAnzeige(a.befunde[0]?.text ?? "")} />
                            </>
                          ) : a.drehbuch.length ? (
                            <>
                              Drehbuch passt nicht:{" "}
                              <Text text={befundAnzeige(a.drehbuch[0])} />
                            </>
                          ) : a.fragen === 0 ? (
                            "keine Frage geschrieben"
                          ) : (
                            "Probe läuft noch"
                          )}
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
                            <p className="gedaempft">
                              {f.weiss_nicht ? (
                                <>
                                  Richtig ist:{" "}
                                  <Text text={f.optionen[f.richtig]} />
                                </>
                              ) : f.gewaehlt === f.richtig ? (
                                "✓ Stimmt."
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
              )}
            </>
          )}
          {fehler && (
            <p className="fehler" role="alert">
              {fehler}
            </p>
          )}
        </div>
      </div>
      <footer className="lektion-fuss">
        {/* The cross only puts the window away while he prepares; this stops it. */}
        {lauf && (
          <button
            type="button"
            className="lektion-abbrechen"
            disabled={lauf.art === "go"}
            onClick={lauf.art === "liest" ? abbrechen : zu}
          >
            Abbrechen
          </button>
        )}
        <button
          type="button"
          disabled={seite === 0 || liest}
          onClick={() => gehe(seite - 1)}
        >
          Zurück
        </button>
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

/** Played: a source being read in, with the chapters it finds counting up. */
function Einlesen({ name }: { name: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n >= 4) return;
    const t = setTimeout(() => setN(n + 1), 700);
    return () => clearTimeout(t);
  }, [n]);
  return (
    <p className="lektion-einlesen" role="status">
      {n < 4 ? `Liest ein: ${name} · ${n} Kapitel gefunden` : `✓ ${name} eingelesen · 4 Kapitel`}
      {n < 4 && <i aria-hidden="true" />}
    </p>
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
