import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import type { FeedbackArt } from "../../../typen/FeedbackArt";
import { beiAutoSync, feedbackSenden, hoereBildAbwurf, type FeedbackAnhang } from "../api";
import { hoereFeedbackAnfragen, setzeFeedbackOffen, type FeedbackAnfrage } from "./anfrage";
import {
  beobachteAntworten,
  brauchtDich,
  hakeAlleAntwortenAb,
  hakeAntwortAb,
  ladeFeedbackAntworten,
  nachhakenText,
  ungeleseneAntwortenStand,
} from "./antworten";
import { ANHAENGE_MAX, bildAusZwischenablage, bilderAusAblage, holeAnhaenge, tauriBildLesen, type Anhang, type Quelle } from "./bilder";
import { mitDebug, sammleDebug, type DebugInfo } from "./debug";
import { feedbackTaste, kannSenden } from "./eingabe";
import { leseFehler, mitKonsolenfehlern, vergissFehler } from "./konsole";
import { baueKontextAbschnitt, mitKontext } from "./ringpuffer";
import { sprachFeedback } from "./sprachFeedback";
import { version as APP_VERSION } from "../../package.json";
import { linkOeffnen } from "../link/oeffnen";
import { baueOeffentlichenGithubLink, ermittleOs, feedbackTeilenAn } from "./teilen";
import { entwurfKontext, leseKontext, type FeedbackKontext } from "./kontext";
import { MarkierEbene } from "./MarkierEbene";
import { FEEDBACK_UI, MARKIERUNGEN_MAX, entferne, fuegeHinzu, setzeText, type Markierung } from "./markierung";
import { lageSchluessel, markiertesBild, nimmBildschirm, ohnePrefix, type Bildschirm } from "./screenshot";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { MeldungsPlatz } from "../sprache/meldung";
import { istEntwicklerModusAn, useEntwicklerModus } from "../einstellungen/entwickler";
import { leseAppSprache, pl, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { aktionFuer } from "../layout/tastatur";
import { FeedbackThreadAnsicht } from "./FeedbackThreadAnsicht";
import {
  FEEDBACK_STANDARD_BREITE,
  FEEDBACK_STANDARD_HOEHE,
  FEEDBACK_THREADS_STANDARD_BREITE,
  FEEDBACK_THREADS_STANDARD_HOEHE,
  FEEDBACK_VIEWPORT_RAND,
  klemmeFeedbackLage,
  liesFeedbackLage,
  schreibFeedbackLage,
  viewportGrenzen,
  type FeedbackAnsicht,
  type FeedbackFensterLage,
  type Viewport,
} from "./fensterLage";
import {
  badgeZeigtHinweis,
  beobachteDevBadge,
  devBadgeStand,
  feedbackQueueFlushen,
  ladeDevBadge,
  type FeedbackThreadApi,
} from "./threadBefehle";

export const ARTEN: { wert: FeedbackArt; name: string }[] = [
  { wert: "fehler", name: "Fehler" },
  { wert: "wunsch", name: "Wunsch" },
  { wert: "aussehen", name: "Aussehen" },
  { wert: "inhalt", name: "Inhalt" },
];

const ART_EN: Record<FeedbackArt, string> = {
  fehler: "Bug",
  wunsch: "Feature request",
  aussehen: "Look & feel",
  inhalt: "Content",
};

function artName(wert: FeedbackArt, deName: string, sprache: AppSprache): string {
  return sprache === "en" ? ART_EN[wert] : deName;
}

interface Props {
  offen: boolean;
  onSchliesse: () => void;
  /** Opens the dialog (the round button and text selections ask for it). */
  onOeffne?: () => void;
  /** Where focus goes on close if the element that had it is gone (e.g. a removed button). */
  fallbackFokus?: () => HTMLElement | null;
  /** For tests: replaces the real capture. */
  aufnahme?: () => Promise<Bildschirm>;
  /** For tests: replaces the 2-way feedback thread API. */
  threadApi?: FeedbackThreadApi;
  /** Optional initial tab when developer mode is active. */
  startAnsicht?: "neu" | "threads";
}

/**
 * Result of the capture: the picture or why there is none, and the scene it shows (`lage`,
 * see `lageSchluessel`). Only marks made in the same scene are drawn into it.
 */
export type Aufnahme = ({ bild: Bildschirm; fehler: null } | { bild: null; fehler: string }) & { lage?: string };

/** The label says what the picture is, and that the marked places are drawn into it. */
export function bildText(mitStellen: boolean, sprache: AppSprache = leseAppSprache()): string {
  return mitStellen
    ? uebersetze(sprache, "Screenshot mit den Stellen mitschicken", "Include screenshot with marked spots")
    : uebersetze(sprache, "Screenshot dieser Ansicht mitschicken", "Include screenshot of this view");
}

/** The text as stored: sentence (or the mark comments), console errors, debug details, then context. */
export function feedbackText(
  text: string,
  markierungen: readonly Markierung[],
  fehler: readonly string[],
  debug: Pick<DebugInfo, "zeilen"> | null,
  kontextAbschnitt?: string | null,
): string {
  const kopf =
    text.trim() ||
    markierungen
      .filter((m) => m.text.trim())
      .map((m) => `${m.nr}. ${m.text.trim()}`)
      .join("\n");
  const mitFehlern = mitKonsolenfehlern(kopf, fehler);
  const mitInfos = debug ? mitDebug(mitFehlern, debug) : mitFehlern;
  return kontextAbschnitt ? mitKontext(mitInfos, kontextAbschnitt) : mitInfos;
}

/** A sentence, at least one mark with a comment, a picture (attached or screenshot; #1807), or an attached diagnosis. */
export function kannFeedbackSenden(
  text: string,
  markierungen: readonly Markierung[],
  sendet: boolean,
  hatBild = false,
  hatDiagnose = false,
): boolean {
  return (
    kannSenden(text, sendet) ||
    (!sendet && (hatBild || hatDiagnose || markierungen.some((m) => m.text.trim() !== "")))
  );
}

/** Kind, screenshot and marks for the Tauri command (field names as in `FeedbackAnhang`). */
export async function baueAnhang(
  art: FeedbackArt | null,
  mitBild: boolean,
  aufnahme: Aufnahme | null,
  markierungen: readonly Markierung[],
  markiere: typeof markiertesBild = markiertesBild,
  sprache: AppSprache = leseAppSprache(),
): Promise<FeedbackAnhang> {
  // `lage` is the app's own bookkeeping, not part of the file format.
  const anhang: FeedbackAnhang = { markierungen: markierungen.map(({ lage: _lage, ...m }) => m) };
  if (art) anhang.art = art;
  if (!mitBild) return anhang;
  if (!aufnahme?.bild) {
    anhang.screenshot_hinweis = uebersetze(
      sprache,
      `Kein Screenshot: ${aufnahme?.fehler ?? "nicht aufgenommen"}.`,
      `No screenshot: ${aufnahme?.fehler ?? "not captured"}.`,
    );
    return anhang;
  }
  const { bild } = aufnahme;
  const hinweise = bild.hinweis ? [bild.hinweis] : [];
  // A mark from another view or scroll position would land on the wrong spot of this picture.
  const passend = markierungen.filter((m) => !m.lage || !aufnahme.lage || m.lage === aufnahme.lage);
  const fremd = markierungen.filter((m) => !passend.includes(m)).map((m) => m.nr);
  if (fremd.length > 0) {
    hinweise.push(
      `${fremd.length === 1 ? "Markierung" : "Markierungen"} ${fremd.join(", ")} ${fremd.length === 1 ? "stammt" : "stammen"} aus einer anderen Ansicht und ${fremd.length === 1 ? "ist" : "sind"} nicht eingezeichnet.`,
    );
  }
  if (hinweise.length > 0) anhang.screenshot_hinweis = hinweise.join(" ");
  if (passend.length > 0) {
    const markiert = await markiere(bild, passend).catch(() => null);
    if (markiert) {
      anhang.screenshot = ohnePrefix(markiert);
      anhang.screenshot_roh = ohnePrefix(bild.dataUrl);
      return anhang;
    }
  }
  anhang.screenshot = ohnePrefix(bild.dataUrl);
  return anhang;
}

function leseViewport(): Viewport {
  if (typeof window === "undefined") return { breite: 1280, hoehe: 720 };
  return { breite: window.innerWidth, hoehe: window.innerHeight };
}

/**
 * The feedback dialog: kind, one text field, marks, screenshot, own pictures. The component stays
 * mounted while closed so a draft survives an accidental Esc; it is only emptied after a
 * successful send. The screenshot is taken on sending: the capture blocks the page for a while
 * (html-to-image clones the whole DOM), so at opening it made typing wait, and a kept picture went
 * out with a draft sent later.
 */
export function FeedbackOverlay({
  offen,
  onSchliesse,
  onOeffne,
  fallbackFokus,
  aufnahme,
  threadApi,
  startAnsicht = "neu",
}: Props) {
  const [sprache] = useAppSprache();
  const [text, setText] = useState("");
  const [art, setArt] = useState<FeedbackArt | null>(null);
  const [sperrt, setSperrt] = useState(false);
  const [teilenErlaubt, setTeilenErlaubt] = useState(feedbackTeilenAn);
  const [istExtern, setIstExtern] = useState(false);
  const [githubBestaetigung, setGithubBestaetigung] = useState<{ url: string; fehler?: string } | null>(null);
  const [mitBild, setMitBild] = useState(true);
  const [mitLog, setMitLog] = useState(false);
  const [rueckmeldung, setRueckmeldung] = useState(false);
  const [markierungen, setMarkierungen] = useState<Markierung[]>([]);
  const [markieren, setMarkieren] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [anhaenge, setAnhaenge] = useState<Anhang[]>([]);
  const [bildFehler, setBildFehler] = useState<string | null>(null);
  const [zieht, setZieht] = useState(false);
  const [bildBestaetigt, setBildBestaetigt] = useState(false);
  const [meldungsPlatz, setMeldungsPlatz] = useState<HTMLDivElement | null>(null);
  const [entwicklerAn] = useEntwicklerModus();
  const devBadge = useSyncExternalStore(beobachteDevBadge, devBadgeStand);
  const [ansicht, setAnsicht] = useState<FeedbackAnsicht>(startAnsicht);
  const [fensterLage, setFensterLage] = useState<FeedbackFensterLage>(liesFeedbackLage);
  const [viewport, setViewport] = useState<Viewport>(leseViewport);
  const [gemessen, setGemessen] = useState<{ breite: number; hoehe: number; ansicht: FeedbackAnsicht } | undefined>(
    undefined,
  );
  const [bewegt, setBewegt] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const fensterLageRef = useRef(fensterLage);
  fensterLageRef.current = fensterLage;
  const ziehAbbruchRef = useRef<(() => void) | null>(null);
  const zeigeThreads = entwicklerAn && ansicht === "threads";
  const aktiveAnsicht: FeedbackAnsicht = zeigeThreads ? "threads" : "neu";
  const geklemmt = klemmeFeedbackLage(
    fensterLage,
    viewport,
    gemessen?.ansicht === aktiveAnsicht ? gemessen : undefined,
    aktiveAnsicht,
  );
  const seite = geklemmt.seite;
  const ungelesen = useSyncExternalStore(beobachteAntworten, ungeleseneAntwortenStand);
  // Questions to the learner first; routine notes below (FB2497).
  const rueckfragen = ungelesen.filter(brauchtDich);
  const sortiert = [...rueckfragen, ...ungelesen.filter((e) => !brauchtDich(e))];
  const feld = useRef<HTMLTextAreaElement>(null);
  const sendeKnopf = useRef<HTMLButtonElement>(null);
  const dateiwahl = useRef<HTMLInputElement>(null);
  // Pictures are prepared one batch after the other, so the free places are always counted right.
  const bildKette = useRef<Promise<void>>(Promise.resolve());
  const bilderLaufen = useRef(0);
  const wartet = useRef(false);
  const sendeKette = useRef<Promise<void>>(Promise.resolve());
  // Context of the place where the draft was started, not where it is sent.
  const kontext = useRef<FeedbackKontext | null>(null);
  // The novelty the draft is about, if it was opened from "Feedback dazu".
  const neuerung = useRef<string | null>(null);
  // Pre-formatted redacted crash diagnosis and post-send callback when opened from AbsturzHinweis (CR2632).
  // State, not a ref: the tick's label says what is attached, so it must follow at once (GB-03).
  const [absturzDiagnose, setAbsturzDiagnose] = useState<string | null>(null);
  const onGesendetRef = useRef<(() => void) | null>(null);
  const debug = useRef<DebugInfo | null>(null);
  const zustand = useRef({ text, art, sperrt, istExtern, mitBild, mitLog, absturzDiagnose, rueckmeldung, markierungen, offen, anhaenge, nimmtBilder: true });
  zustand.current = { text, art, sperrt, istExtern, mitBild, mitLog, absturzDiagnose, rueckmeldung, markierungen, offen, anhaenge, nimmtBilder: !markieren };
  const oeffne = useRef(onOeffne);
  oeffne.current = onOeffne;
  const nimm = useRef(aufnahme ?? nimmBildschirm);
  nimm.current = aufnahme ?? nimmBildschirm;

  /** Which scene is on screen now (view, lesson step, window size, scroll positions). */
  const lage = () => lageSchluessel(leseKontext());

  function nimmAuf(): Promise<Aufnahme> {
    const l = lage();
    return nimm.current().then(
      (b): Aufnahme => ({ bild: b, fehler: null, lage: l }),
      (e: unknown): Aufnahme => ({
        bild: null,
        fehler: e instanceof Error ? e.message : uebersetze(sprache, "Bild ließ sich nicht aufnehmen", "Could not capture image"),
        lage: l,
      }),
    );
  }

  /** A new draft: context and debug details of this moment. */
  function neuerEntwurf() {
    kontext.current = leseKontext();
    debug.current = sammleDebug();
  }

  const leer = () =>
    zustand.current.text.trim() === "" && zustand.current.markierungen.length === 0 && zustand.current.anhaenge.length === 0;

  /** Diagnosis and its receipt change together: a crash counts as reported only with its own text. */
  function setzeDiagnose(diagnose: string | null, beiGesendet: (() => void) | null = null) {
    zustand.current.absturzDiagnose = diagnose;
    onGesendetRef.current = beiGesendet;
    setAbsturzDiagnose(diagnose);
  }

  function setzeAnhaenge(liste: Anhang[]) {
    // At once, not on the next render: the next batch in the chain counts from here.
    zustand.current.anhaenge = liste;
    setAnhaenge(liste);
  }

  function haengeAn(quellen: readonly Quelle[]) {
    if (quellen.length === 0) return;
    setBildFehler(null);
    bilderLaufen.current += 1;
    bildKette.current = bildKette.current.then(async () => {
      try {
        const frei = ANHAENGE_MAX - zustand.current.anhaenge.length;
        const { bilder, fehler: grund } = await holeAnhaenge(quellen, frei);
        if (bilder.length > 0) setzeAnhaenge([...zustand.current.anhaenge, ...bilder]);
        setBildFehler(grund);
      } finally {
        bilderLaufen.current -= 1;
      }
    });
  }

  useEffect(() => {
    setzeFeedbackOffen(offen);
    setBildBestaetigt(false);
    const erlaubt = feedbackTeilenAn();
    setTeilenErlaubt(erlaubt);
    if (!erlaubt) setIstExtern(false);
    if (!offen) {
      ziehAbbruchRef.current?.();
      setAnsicht("neu");
      setGithubBestaetigung(null);
      if (leer()) {
        setzeDiagnose(null);
        zustand.current.mitLog = false;
        zustand.current.mitBild = true;
        zustand.current.rueckmeldung = false;
        setMitLog(false);
        setMitBild(true);
        setRueckmeldung(false);
      }
      return;
    }
    setViewport(leseViewport());
    const geladen = liesFeedbackLage();
    fensterLageRef.current = geladen;
    setFensterLage(geladen);
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void ladeFeedbackAntworten();
      if (istEntwicklerModusAn()) void ladeDevBadge();
    }
    if (leer() || !kontext.current) neuerEntwurf();
    else kontext.current = entwurfKontext(kontext.current, zustand.current.text, leseKontext());
    // Only opening matters; typing must not renew the snapshot.
  }, [offen]);

  useEffect(() => {
    if (!entwicklerAn) setAnsicht("neu");
  }, [entwicklerAn]);

  useEffect(() => {
    // Ctrl/Cmd+Shift+M must always land in "Neu" with immediate focus in the text field,
    // even if the dialog was left on "Threads" or is currently open on "Threads".
    const beiKuerzel = (e: KeyboardEvent) => {
      if (e.repeat || aktionFuer(e)?.art !== "feedback") return;
      setAnsicht("neu");
      if (zustand.current.offen) {
        e.preventDefault();
        e.stopPropagation();
        window.setTimeout(() => feld.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", beiKuerzel, { capture: true });
    return () => window.removeEventListener("keydown", beiKuerzel, { capture: true });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    void ladeFeedbackAntworten();
    if (istEntwicklerModusAn()) void ladeDevBadge();
    let aus = false;
    let abbestellen: (() => void) | undefined;
    try {
      Promise.resolve(
        beiAutoSync((s) => {
          if (!aus && s.art === "synchron") {
            void ladeFeedbackAntworten();
            if (istEntwicklerModusAn()) {
              void feedbackQueueFlushen()
                .catch(() => null)
                .then(() => ladeDevBadge());
            }
          }
        }),
      )
        .then((fn) => {
          if (aus) fn();
          else abbestellen = fn;
        })
        .catch(() => {});
    } catch {
      // No Tauri event runtime (e.g. unit tests).
    }
    return () => {
      aus = true;
      abbestellen?.();
    };
  }, []);

  useEffect(() => {
    if (!offen) return;
    // On the document: after "Entfernen" or a click on the backdrop the focus may be outside.
    const beimEinfuegen = (e: ClipboardEvent) => {
      if (!zustand.current.nimmtBilder) return;
      const sofort = bilderAusAblage(e.clipboardData);
      if (sofort.length > 0) {
        e.preventDefault();
        haengeAn(sofort);
        return;
      }
      if (e.clipboardData && e.clipboardData.getData("text/plain").trim() !== "") return;
      void bildAusZwischenablage()
        .then((datei) => datei ?? tauriBildLesen())
        .then((datei) => {
          if (datei && zustand.current.nimmtBilder) haengeAn([datei]);
        });
    };
    document.addEventListener("paste", beimEinfuegen);
    const stopp = hoereBildAbwurf((a) => {
      setZieht(a.art === "kommt" && zustand.current.nimmtBilder);
      if (a.art === "da" && zustand.current.nimmtBilder) haengeAn(a.pfade);
    });
    return () => {
      document.removeEventListener("paste", beimEinfuegen);
      stopp();
      setZieht(false);
    };
  }, [offen]);

  useEffect(
    () =>
      hoereFeedbackAnfragen((a: FeedbackAnfrage) => {
        const { markierungen: alt, offen: istOffen } = zustand.current;
        // An empty draft starts over on opening: context of this moment.
        if (!istOffen && leer()) {
          kontext.current = null;
          neuerung.current = null;
          setzeDiagnose(null);
          zustand.current.mitLog = false;
          zustand.current.mitBild = true;
          zustand.current.rueckmeldung = false;
          setMitLog(false);
          setMitBild(true);
          setRueckmeldung(false);
        }
        setAnsicht("neu");
        setGithubBestaetigung(null);
        if (a.neuerung) neuerung.current = a.neuerung;
        if (a.art) setArt(a.art);
        if (a.text !== undefined && zustand.current.text.trim() === "") setText(a.text);
        if (a.mitLog !== undefined) setMitLog(a.mitLog);
        if (a.absturzDiagnose) {
          setzeDiagnose(a.absturzDiagnose, a.onGesendet);
          setMitBild(false);
        }
        if (a.markierung) setMarkierungen(fuegeHinzu(alt, { ...a.markierung, lage: lage() }));
        if (a.markieren) setMarkieren(true);
        oeffne.current?.();
      }),
    [],
  );

  useEffect(() => {
    if (!offen) return;
    const beiGroesse = () => setViewport(leseViewport());
    window.addEventListener("resize", beiGroesse);
    return () => window.removeEventListener("resize", beiGroesse);
  }, [offen]);

  useLayoutEffect(() => {
    if (!offen || markieren) return;
    const el = dialogRef.current;
    if (!el) return;
    const b = el.offsetWidth;
    const h = el.offsetHeight;
    if (b > 0 && h > 0) {
      setGemessen((alt) =>
        alt && alt.breite === b && alt.hoehe === h && alt.ansicht === aktiveAnsicht
          ? alt
          : { breite: b, hoehe: h, ansicht: aktiveAnsicht },
      );
    }
  }, [
    offen,
    markieren,
    aktiveAnsicht,
    geklemmt.y,
    ungelesen.length,
    markierungen.length,
    anhaenge.length,
    istExtern,
    githubBestaetigung,
    fehler,
    bildFehler,
  ]);

  useEffect(
    () => () => {
      ziehAbbruchRef.current?.();
      setzeFeedbackOffen(false);
    },
    [],
  );

  useEffect(() => {
    setBildBestaetigt(false);
  }, [text, mitBild, anhaenge, markierungen, markieren]);

  useEffect(() => {
    if (offen && !markieren && ansicht === "neu") feld.current?.focus();
  }, [offen, markieren, ansicht]);

  if (!offen) return null;

  function starteMarkieren() {
    setMarkieren(true);
  }

  /** Marks get the scene they were made in; the picture is taken again after marking (below). */
  function aendereMarkierungen(neu: Markierung[]) {
    const l = lage();
    setMarkierungen(neu.map((m) => (m.lage ? m : { ...m, lage: l })));
  }

  function beendeMarkieren() {
    if (zustand.current.markierungen.length > 0) debug.current = sammleDebug();
    setMarkieren(false);
  }

  if (markieren) {
    return (
      <MarkierEbene markierungen={markierungen} onAendere={aendereMarkierungen} onFertig={beendeMarkieren} />
    );
  }

  const fehlerZahl = leseFehler().length;
  const hatText = kannFeedbackSenden(text, markierungen, false, false);
  const hatBild = anhaenge.length > 0 || mitBild;
  const hatDiagnose = !istExtern && mitLog && !!absturzDiagnose;
  const bildOhneText = !hatText && !hatDiagnose && hatBild;
  const senden = kannFeedbackSenden(text, markierungen, false, hatBild, hatDiagnose);

  /**
   * The dialog closes at once; picture and saving run in the background (0.8.12 L5). Everything
   * the send needs is taken from the dialog first. The picture is started before the dialog is
   * gone from the screen, so it still shows the moment of sending (the dialog is left out of it
   * either way). Sends are saved one after the other, in the order they were pressed. If saving
   * fails, the draft comes back with the reason and the dialog opens again; nothing is lost.
   */
  async function sende() {
    if (!kannFeedbackSenden(text, markierungen, false, hatBild, hatDiagnose)) return;
    setBildBestaetigt(false);
    // Only if a picture is still being prepared: it belongs to this feedback, not to the next.
    if (bilderLaufen.current > 0) {
      if (wartet.current) return;
      wartet.current = true;
      await bildKette.current;
      wartet.current = false;
    }
    const aktuell = zustand.current;
    const istOeffentlich = feedbackTeilenAn() && aktuell.istExtern;
    const entwurf = {
      text: aktuell.text,
      art: aktuell.art,
      sperrt: aktuell.sperrt,
      istExtern: istOeffentlich,
      mitBild: aktuell.mitBild,
      mitLog: istOeffentlich ? false : aktuell.mitLog,
      rueckmeldung: aktuell.rueckmeldung,
      absturzDiagnose: istOeffentlich ? null : aktuell.absturzDiagnose,
      onGesendet: onGesendetRef.current,
      markierungen: aktuell.markierungen,
      anhaenge: aktuell.anhaenge,
    };
    const fehlerListe = istOeffentlich ? [] : leseFehler();
    const info = istOeffentlich ? null : (debug.current ?? sammleDebug());
    // Errors already go into ## Konsolenfehler above; omit them here to keep ## Kontext compact.
    const kontextAbschnitt = istOeffentlich ? null : baueKontextAbschnitt({ fehler: [] });
    const ort = istOeffentlich
      ? {
          ansicht: "",
          lektion: null,
          schritt: null,
          stufe: null,
          letzte_eingabe: null,
          fenster: null,
          darstellung: null,
          neuerung: null,
        }
      : {
          ...(kontext.current ?? leseKontext()),
          fenster: info!.fenster,
          darstellung: info!.darstellung || null,
          neuerung: neuerung.current,
        };
    const vorOrt = {
      kontext: kontext.current,
      neuerung: neuerung.current,
      debug: debug.current,
      absturzDiagnose: aktuell.absturzDiagnose,
      onGesendet: onGesendetRef.current,
    };
    const oeffentlicheAnsicht = istOeffentlich ? (kontext.current ?? leseKontext()).ansicht : "";
    const bildWunsch = aktuell.mitBild;
    kontext.current = null;
    neuerung.current = null;
    setzeDiagnose(null);
    debug.current = null;
    zustand.current = {
      ...zustand.current,
      text: "",
      art: null,
      sperrt: false,
      istExtern: false,
      mitBild: true,
      mitLog: false,
      rueckmeldung: false,
      markierungen: [],
    };
    setFehler(null);
    setText("");
    setArt(null);
    setSperrt(false);
    setIstExtern(false);
    setMitBild(true);
    setMitLog(false);
    setRueckmeldung(false);
    setMarkierungen([]);
    setzeAnhaenge([]);
    setBildFehler(null);
    if (!istOeffentlich) onSchliesse();
    const bildP = new Promise<void>((r) => window.setTimeout(r, 0)).then(() => (bildWunsch ? nimmAuf() : null));
    sendeKette.current = sendeKette.current.then(async () => {
      try {
        const jetzt = await bildP;
        const anhang = await baueAnhang(entwurf.art, bildWunsch, jetzt, entwurf.markierungen, markiertesBild, sprache);
        if (entwurf.istExtern) {
          anhang.extern = true;
          anhang.markierungen = anhang.markierungen.map(({ zitat: _zitat, beschriftung: _beschriftung, ...m }) => m);
        }
        if (entwurf.rueckmeldung) anhang.rueckmeldung_gewuenscht = true;
        if (entwurf.anhaenge.length > 0) anhang.anhaenge = entwurf.anhaenge.map((a) => ohnePrefix(a.dataUrl));
        const mitBilddaten = !!anhang.screenshot || !!anhang.anhaenge?.some(Boolean);
        const diagnoseAngehaengt = !entwurf.istExtern && entwurf.mitLog;
        const mitDiagnose = diagnoseAngehaengt && !!entwurf.absturzDiagnose;
        if (!kannFeedbackSenden(entwurf.text, entwurf.markierungen, false, mitBilddaten, mitDiagnose)) {
          throw new Error(anhang.screenshot_hinweis || uebersetze(sprache, "Das Bild fehlt.", "Image is missing."));
        }
        let volltext = feedbackText(entwurf.text, entwurf.markierungen, fehlerListe, info, kontextAbschnitt);
        if (diagnoseAngehaengt) {
          if (entwurf.absturzDiagnose) {
            volltext = volltext ? `${volltext.trimEnd()}\n\n${entwurf.absturzDiagnose}` : entwurf.absturzDiagnose;
          } else {
            anhang.mit_log = true;
          }
        }
        await feedbackSenden(volltext, entwurf.sperrt, ort, anhang);
        if (diagnoseAngehaengt && entwurf.absturzDiagnose) entwurf.onGesendet?.();
        if (fehlerListe.length > 0) vergissFehler(fehlerListe);
        if (entwurf.istExtern) {
          const url = baueOeffentlichenGithubLink({
            art: entwurf.art,
            text: volltext,
            ansicht: oeffentlicheAnsicht,
            version: APP_VERSION,
            os: ermittleOs(),
            sprache,
          });
          if (zustand.current.offen) setGithubBestaetigung({ url });
        }
      } catch (e) {
        bringZurueck(entwurf, vorOrt, String(e));
      }
    });
  }

  /** Saving failed: the draft is back in the dialog (before a newer one, if there is one). */
  function bringZurueck(
    entwurf: {
      text: string;
      art: FeedbackArt | null;
      sperrt: boolean;
      istExtern: boolean;
      mitBild: boolean;
      mitLog: boolean;
      rueckmeldung: boolean;
      markierungen: Markierung[];
      anhaenge: Anhang[];
    },
    vor: {
      kontext: FeedbackKontext | null;
      neuerung: string | null;
      debug: DebugInfo | null;
      absturzDiagnose: string | null;
      onGesendet: (() => void) | null;
    },
    grund: string,
  ) {
    const neuerLeer = leer();
    const jetzt = zustand.current;
    const neuerText = !entwurf.text ? jetzt.text : !jetzt.text ? entwurf.text : `${entwurf.text}\n\n${jetzt.text}`;
    const neueMarkierungen = [...entwurf.markierungen, ...jetzt.markierungen]
      .slice(0, MARKIERUNGEN_MAX)
      .map((m, i) => ({ ...m, nr: i + 1 }));
    const externBleibt = feedbackTeilenAn() && (jetzt.istExtern || entwurf.istExtern);
    const bildBleibt = neuerLeer ? entwurf.mitBild : jetzt.mitBild;
    // Only one diagnosis fits. The tick counts for the one it was set for, never for the other draft's.
    const vomEntwurf = !jetzt.absturzDiagnose && !!vor.absturzDiagnose;
    const logGewollt = jetzt.absturzDiagnose
      ? jetzt.mitLog
      : vomEntwurf
        ? entwurf.mitLog
        : jetzt.mitLog || entwurf.mitLog;
    const logBleibt = !externBleibt && logGewollt;
    zustand.current = {
      ...jetzt,
      text: neuerText,
      art: neuerLeer ? entwurf.art : jetzt.art,
      sperrt: jetzt.sperrt || entwurf.sperrt,
      istExtern: externBleibt,
      mitBild: bildBleibt,
      mitLog: logBleibt,
      rueckmeldung: jetzt.rueckmeldung || entwurf.rueckmeldung,
      markierungen: neueMarkierungen,
    };
    setText(neuerText);
    if (neuerLeer) setArt(entwurf.art);
    setSperrt((s) => s || entwurf.sperrt);
    setIstExtern(externBleibt);
    setMitBild(bildBleibt);
    setMitLog(logBleibt);
    setRueckmeldung((r) => r || entwurf.rueckmeldung);
    setMarkierungen(neueMarkierungen);
    setzeAnhaenge([...entwurf.anhaenge, ...jetzt.anhaenge].slice(0, ANHAENGE_MAX));
    kontext.current ??= vor.kontext;
    neuerung.current ??= vor.neuerung;
    if (vomEntwurf) setzeDiagnose(vor.absturzDiagnose, vor.onGesendet);
    debug.current ??= vor.debug;
    setFehler(grund);
    oeffne.current?.();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if ((entwicklerAn && ansicht === "threads") || githubBestaetigung) return;
    const strg = e.ctrlKey || e.metaKey;
    const einfachesEnter = e.key === "Enter" && !strg && !e.altKey && !e.shiftKey && (e.target === feld.current || e.target === sendeKnopf.current);
    const aktion = feedbackTaste(e);
    if (bildOhneText && (aktion === "senden" || einfachesEnter)) {
      e.preventDefault();
      if (e.repeat) return;
      if (!bildBestaetigt) {
        setBildBestaetigt(true);
        return;
      }
      setBildBestaetigt(false);
      void sende();
      return;
    }
    if (!aktion || aktion === "schliessen") return;
    e.preventDefault();
    if (aktion === "senden") void sende();
    else if (aktion === "markieren") starteMarkieren();
  }

  function entferneAnhang(a: Anhang) {
    setzeAnhaenge(zustand.current.anhaenge.filter((x) => x !== a));
    setBildFehler(null);
    // The button is gone with its picture; Esc and Strg+Enter only work from inside the dialog.
    feld.current?.focus();
  }

  function nachhakenBei(eintrag: (typeof ungelesen)[number]) {
    const neu = nachhakenText(eintrag, zustand.current.text);
    setText(neu);
    const ziel = feld.current;
    if (ziel) {
      ziel.focus();
      ziel.setSelectionRange(neu.length, neu.length);
    }
  }

  function wechselSeite() {
    const neu: FeedbackFensterLage = {
      seite: fensterLageRef.current.seite === "rechts" ? "links" : "rechts",
    };
    if (fensterLageRef.current.width !== undefined) neu.width = fensterLageRef.current.width;
    if (fensterLageRef.current.height !== undefined) neu.height = fensterLageRef.current.height;
    if (fensterLageRef.current.threadsWidth !== undefined) neu.threadsWidth = fensterLageRef.current.threadsWidth;
    if (fensterLageRef.current.threadsHeight !== undefined) neu.threadsHeight = fensterLageRef.current.threadsHeight;
    fensterLageRef.current = neu;
    setFensterLage(neu);
    schreibFeedbackLage(neu);
  }

  function aktuelleStartBox(el: HTMLDivElement, basis: FeedbackFensterLage, vp: Viewport) {
    const rect = el.getBoundingClientRect();
    const basisBreite = zeigeThreads ? basis.threadsWidth : basis.width;
    const basisHoehe = zeigeThreads ? basis.threadsHeight : basis.height;
    const standardBreite = zeigeThreads ? FEEDBACK_THREADS_STANDARD_BREITE : FEEDBACK_STANDARD_BREITE;
    const standardHoehe = zeigeThreads ? FEEDBACK_THREADS_STANDARD_HOEHE : FEEDBACK_STANDARD_HOEHE;
    const breite = rect.width || basisBreite || standardBreite;
    const hoehe = rect.height || basisHoehe || standardHoehe;
    const left =
      rect.width > 0
        ? rect.left
        : (basis.x ??
          (zeigeThreads
            ? Math.max(FEEDBACK_VIEWPORT_RAND, Math.round((vp.breite - breite) / 2))
            : basis.seite === "links"
              ? FEEDBACK_VIEWPORT_RAND
              : Math.max(FEEDBACK_VIEWPORT_RAND, vp.breite - breite - FEEDBACK_VIEWPORT_RAND)));
    const top =
      rect.height > 0
        ? rect.top
        : (basis.y ??
          (zeigeThreads
            ? Math.max(FEEDBACK_VIEWPORT_RAND, Math.round((vp.hoehe - hoehe) / 2))
            : Math.max(FEEDBACK_VIEWPORT_RAND, vp.hoehe - hoehe - FEEDBACK_VIEWPORT_RAND)));
    return { left, top, breite, hoehe };
  }

  function starteZiehen(
    rootKlasse: "feedback-zieht" | "feedback-groesse-zieht",
    pointerId: number,
    startX: number,
    startY: number,
    berechne: (dx: number, dy: number, vp: Viewport) => FeedbackFensterLage,
  ) {
    ziehAbbruchRef.current?.();
    const ausgangsLage = fensterLageRef.current;
    let geaendert = false;
    let letzteLage = ausgangsLage;

    document.documentElement.classList.add(rootKlasse);
    setBewegt(true);

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!geaendert && Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      geaendert = true;
      const naechste = berechne(dx, dy, leseViewport());
      letzteLage = naechste;
      fensterLageRef.current = naechste;
      setFensterLage(naechste);
    };

    const beende = (speichern: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onBlur);
      document.documentElement.classList.remove(rootKlasse);
      setBewegt(false);
      ziehAbbruchRef.current = null;
      if (speichern && geaendert) {
        schreibFeedbackLage(letzteLage);
      } else if (!speichern && geaendert) {
        fensterLageRef.current = ausgangsLage;
        setFensterLage(ausgangsLage);
      }
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      beende(true);
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      beende(false);
    };
    const onBlur = () => beende(false);

    ziehAbbruchRef.current = () => beende(false);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onBlur);
  }

  function starteVerschieben(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest("button, [role='tab'], input, a")) return;
    const el = dialogRef.current;
    if (!el) return;
    e.preventDefault();
    const { left: startLeft, top: startTop, breite: startB, hoehe: startH } = aktuelleStartBox(el, geklemmt, leseViewport());
    starteZiehen("feedback-zieht", e.pointerId, e.clientX, e.clientY, (dx, dy, aktuellVp) =>
      klemmeFeedbackLage(
        { ...fensterLageRef.current, x: startLeft + dx, y: startTop + dy },
        aktuellVp,
        { breite: startB, hoehe: startH },
        aktiveAnsicht,
      ),
    );
  }

  function starteGroesse(e: ReactPointerEvent<HTMLDivElement>, ecke: "se" | "nw") {
    if (e.button !== 0) return;
    const el = dialogRef.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const vp = leseViewport();
    const rect = el.getBoundingClientRect();
    const ausgang = fensterLageRef.current;
    const basis = klemmeFeedbackLage(
      ausgang,
      vp,
      { breite: rect.width || undefined, hoehe: rect.height || undefined },
      aktiveAnsicht,
    );
    const { left: startLeft, top: startTop, breite: startW, hoehe: startH } = aktuelleStartBox(el, basis, vp);
    const startRight = startLeft + startW;
    const startBottom = startTop + startH;

    starteZiehen("feedback-groesse-zieht", e.pointerId, e.clientX, e.clientY, (dx, dy, aktuellVp) => {
      const { randX, randY, maxBreite, maxHoehe, minBreite, minHoehe } = viewportGrenzen(aktuellVp);
      if (ecke === "se") {
        const grenzeB = Math.max(minBreite, Math.min(maxBreite, Math.floor(aktuellVp.breite - randX - startLeft)));
        const grenzeH = Math.max(minHoehe, Math.min(maxHoehe, Math.floor(aktuellVp.hoehe - randY - startTop)));
        const w = Math.round(Math.min(Math.max(startW + dx, minBreite), grenzeB));
        const h = Math.round(Math.min(Math.max(startH + dy, minHoehe), grenzeH));
        const groesse = zeigeThreads ? { threadsWidth: w, threadsHeight: h } : { width: w, height: h };
        return klemmeFeedbackLage(
          { ...ausgang, seite: basis.seite, x: startLeft, y: startTop, ...groesse },
          aktuellVp,
          undefined,
          aktiveAnsicht,
        );
      }
      const grenzeB = Math.max(minBreite, Math.min(maxBreite, Math.floor(startRight - randX)));
      const grenzeH = Math.max(minHoehe, Math.min(maxHoehe, Math.floor(startBottom - randY)));
      const w = Math.round(Math.min(Math.max(startW - dx, minBreite), grenzeB));
      const h = Math.round(Math.min(Math.max(startH - dy, minHoehe), grenzeH));
      const groesse = zeigeThreads ? { threadsWidth: w, threadsHeight: h } : { width: w, height: h };
      return klemmeFeedbackLage(
        { ...ausgang, seite: basis.seite, x: startRight - w, y: startBottom - h, ...groesse },
        aktuellVp,
        undefined,
        aktiveAnsicht,
      );
    });
  }

  const voll = anhaenge.length >= ANHAENGE_MAX;
  const zeigeDevBadge = entwicklerAn && badgeZeigtHinweis(devBadge);
  const aktiveBreite = zeigeThreads ? geklemmt.threadsWidth : geklemmt.width;
  const aktiveHoehe = zeigeThreads ? geklemmt.threadsHeight : geklemmt.height;
  const hatFreiePos = geklemmt.x !== undefined && geklemmt.y !== undefined;
  const randY = viewportGrenzen(viewport).randY;
  const fensterStil: (CSSProperties & { "--feedback-max-breite"?: string }) | undefined =
    hatFreiePos || aktiveBreite !== undefined || aktiveHoehe !== undefined
      ? {
          ...(hatFreiePos
            ? {
                left: `${geklemmt.x}px`,
                top: `${geklemmt.y}px`,
                right: "auto",
                bottom: "auto",
                maxHeight: `calc(100vh - ${geklemmt.y! + randY}px)`,
              }
            : {}),
          ...(aktiveBreite !== undefined
            ? hatFreiePos
              ? { width: `${aktiveBreite}px` }
              : { "--feedback-max-breite": `${aktiveBreite}px` }
            : {}),
          ...(aktiveHoehe !== undefined ? { height: `${aktiveHoehe}px` } : {}),
        }
      : undefined;

  return (
    <>
      {zeigeThreads &&
        createPortal(
          <div
            className="dialog-schleier feedback-dev-schleier"
            data-testid="feedback-dev-schleier"
            aria-hidden="true"
            onMouseDown={onSchliesse}
          />,
          document.body,
        )}
      <Dialog
        ref={dialogRef}
        portal
        schleier={false}
        className={zeigeThreads ? "feedback feedback-dev-weit" : "feedback"}
      style={fensterStil}
      label="Feedback"
      onSchliessen={onSchliesse}
      // Esc in the filled thread search only clears it; the dialog would take the key first (capture phase).
      schliessenBeiEsc={(e) => !(e.target instanceof HTMLInputElement && e.target.type === "search" && e.target.value)}
      fokusAuf={zeigeThreads ? undefined : feld}
      fallbackFokus={fallbackFokus}
      data-zieht={zieht ? "" : undefined}
      data-bewegt={bewegt ? "" : undefined}
      data-groesse={aktiveHoehe !== undefined ? "" : undefined}
      data-frei-pos={hatFreiePos ? "" : undefined}
      data-seite={seite}
      onKeyDown={onKeyDown}
      {...{ [FEEDBACK_UI]: "" }}
    >
      <div
        className="feedback-groesse-griff-oben"
        data-testid="feedback-groesse-griff-nw"
        aria-hidden="true"
        onPointerDown={(e) => starteGroesse(e, "nw")}
      />
      <div className="feedback-kopf" onPointerDown={starteVerschieben}>
        <span className="feedback-titel">Feedback</span>
        {entwicklerAn && (
          <div
            className="feedback-dev-reiter"
            role="tablist"
            aria-label={uebersetze(sprache, "Feedback-Ansicht", "Feedback view")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={!zeigeThreads}
              data-testid="feedback-tab-neu"
              aria-label={uebersetze(sprache, "Neues Feedback", "New feedback")}
              title={uebersetze(sprache, "Neues Feedback erfassen", "Write new feedback")}
              onClick={() => setAnsicht("neu")}
            >
              {uebersetze(sprache, "Neu", "New")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={zeigeThreads}
              data-testid="feedback-tab-threads"
              aria-label={
                zeigeDevBadge
                  ? uebersetze(
                      sprache,
                      `2-Wege-Threads (${devBadge.gesamt} offen)`,
                      `2-way threads (${devBadge.gesamt} open)`,
                    )
                  : uebersetze(sprache, "2-Wege-Threads", "2-way threads")
              }
              title={uebersetze(
                sprache,
                "2-Wege-Feedback-Threads und A/B/C-Vorschauen öffnen",
                "Open 2-way feedback threads and A/B/C previews",
              )}
              onClick={() => setAnsicht("threads")}
            >
              Threads
              {zeigeDevBadge && (
                <span className="feedback-dev-tab-badge" data-testid="feedback-tab-badge">
                  {devBadge.gesamt}
                </span>
              )}
            </button>
          </div>
        )}
        <div className="feedback-kopf-aktionen">
          {!zeigeThreads && (
            <button
              type="button"
              className="feedback-kopf-aktion"
              data-testid="feedback-seite-wechseln"
              aria-label={
                seite === "rechts"
                  ? uebersetze(sprache, "Nach links versetzen", "Move to left")
                  : uebersetze(sprache, "Nach rechts versetzen", "Move to right")
              }
              onClick={wechselSeite}
            >
              <SymbolBild name="seitenwechsel" groesse={16} />
            </button>
          )}
          <button
            type="button"
            className="feedback-kopf-zu"
            aria-label={uebersetze(sprache, "Feedback schließen", "Close feedback")}
            title={uebersetze(sprache, "Schließen (Esc)", "Close (Esc)")}
            onClick={onSchliesse}
          >
            ×
          </button>
        </div>
      </div>

      {zeigeThreads ? (
        <FeedbackThreadAnsicht api={threadApi} />
      ) : githubBestaetigung ? (
        <>
          <div className="feedback-inhalt feedback-github-bestaetigung" data-testid="feedback-github-bestaetigung">
            <p className="feedback-github-titel">
              {uebersetze(
                sprache,
                "Lokal gespeichert — bereit für GitHub",
                "Saved locally — ready for GitHub",
              )}
            </p>
            <p className="feedback-oeffentlich-hinweis" role="note">
              {uebersetze(
                sprache,
                "Du siehst und prüfst den Text vor dem Absenden auf GitHub. Keine privaten Pfade, Notizen, Screenshots oder Logs werden übernommen.",
                "You review and edit the text on GitHub before submitting. No private paths, notes, screenshots, or logs are included.",
              )}
            </p>
            {githubBestaetigung.fehler && (
              <p className="feedback-status fehler" role="alert">
                {githubBestaetigung.fehler}
              </p>
            )}
          </div>
          <div className="feedback-fuss">
            <p className="feedback-status gedaempft" data-testid="feedback-status" role="status">
              {uebersetze(sprache, "Öffnet GitHub im Browser.", "Opens GitHub in your browser.")}
            </p>
            <span className="feedback-knoepfe">
              <button
                type="button"
                className="feedback-schliessen"
                onClick={() => {
                  setGithubBestaetigung(null);
                  onSchliesse();
                }}
              >
                {uebersetze(sprache, "Schließen", "Close")}
              </button>
              <button
                type="button"
                className="primaer"
                data-testid="feedback-github-oeffnen"
                onClick={() => {
                  void linkOeffnen(githubBestaetigung.url).then(
                    () => {
                      setGithubBestaetigung(null);
                      onSchliesse();
                    },
                    (e: unknown) => {
                      const msg = e instanceof Error ? e.message : String(e);
                      setGithubBestaetigung((alt) => (alt ? { ...alt, fehler: msg } : alt));
                    },
                  );
                }}
              >
                {uebersetze(sprache, "Auf GitHub veröffentlichen", "Publish on GitHub")}
              </button>
            </span>
          </div>
        </>
      ) : (
        <>
          <div className="feedback-inhalt" data-testid="feedback-inhalt">
      {ungelesen.length > 0 && (
        <section
          className="feedback-antworten"
          data-testid="feedback-antworten"
          aria-label={uebersetze(sprache, "Neue Antworten", "New replies")}
        >
          <div className="feedback-antworten-zeile">
            <p className="feedback-antworten-kopf">
              {pl(
                sprache,
                ungelesen.length,
                "Neue Antwort",
                `${ungelesen.length} neue Antworten`,
                "New reply",
                `${ungelesen.length} new replies`,
              )}
              {rueckfragen.length > 0 &&
                uebersetze(sprache, ` · ${rueckfragen.length} braucht dich`, ` · ${rueckfragen.length} needs you`)}
            </p>
            <button
              type="button"
              data-aktion="alle-abhaken"
              title={uebersetze(sprache, "Alle Antworten als gelesen abhaken", "Mark all replies as read")}
              onClick={() => {
                hakeAlleAntwortenAb();
                feld.current?.focus();
              }}
            >
              {uebersetze(sprache, "Alle passt", "Dismiss all")}
            </button>
          </div>
          <ul className="feedback-antworten-liste">
            {sortiert.map((e) => (
              <li key={e.id} className="feedback-antwort-eintrag" data-rueckfrage={brauchtDich(e) ? "" : undefined}>
                <p className="feedback-antwort-titel">
                  {brauchtDich(e) && (
                    <span className="feedback-antwort-marke">{uebersetze(sprache, "Rückfrage", "Question")}</span>
                  )}
                  {brauchtDich(e) && " "}
                  {e.titel}
                </p>
                <p className="feedback-antwort-text">{e.antwort}</p>
                <div className="feedback-antwort-aktionen">
                  <button
                    type="button"
                    data-aktion="abhaken"
                    onClick={() => {
                      hakeAntwortAb(e);
                      feld.current?.focus();
                    }}
                  >
                    {uebersetze(sprache, "Passt (abhaken)", "Got it (dismiss)")}
                  </button>
                  <button type="button" data-aktion="nachhaken" onClick={() => nachhakenBei(e)}>
                    {uebersetze(sprache, "Direkt nachhaken", "Follow up")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div
        className="feedback-art"
        role="group"
        aria-label={uebersetze(sprache, "Art des Feedbacks", "Feedback type")}
      >
        {ARTEN.map((a) => (
          <button
            key={a.wert}
            type="button"
            aria-pressed={art === a.wert}
            // A second click takes the choice back: no kind is a valid answer too.
            onClick={() => setArt((jetzt) => (jetzt === a.wert ? null : a.wert))}
          >
            {artName(a.wert, a.name, sprache)}
          </button>
        ))}
      </div>

      {/* Above the field: the dialog stands on its lower edge, so field and microphone stay where they are. */}
      <div className="feedback-meldung" ref={setMeldungsPlatz} />
      <div className="feedback-feld-box">
        <textarea
          ref={feld}
          value={text}
          rows={4}
          placeholder={uebersetze(
            sprache,
            "Was ist dir aufgefallen? Ein Satz genügt.",
            "What did you notice? One sentence is enough.",
          )}
          aria-label="Feedback"
          onChange={(e) => setText(e.target.value)}
        />
        <div className="feedback-feld-mikro">
          <MeldungsPlatz value={meldungsPlatz}>
            <FeldDiktat feld={feld} wert={text} onWert={setText} />
          </MeldungsPlatz>
        </div>
      </div>

      {markierungen.length > 0 && (
        <ol className="feedback-markierungen" aria-label={uebersetze(sprache, "Markierungen", "Markers")}>
          {markierungen.map((m) => (
            <li key={m.nr}>
              <span className="feedback-nadel" aria-hidden="true">
                {uebersetze(sprache, `Stelle ${m.nr}`, `Spot ${m.nr}`)}
              </span>
              <input
                value={m.text}
                placeholder={
                  m.zitat
                    ? uebersetze(sprache, `„${m.zitat}“`, `"${m.zitat}"`)
                    : (m.beschriftung ?? uebersetze(sprache, "Markierter Bereich", "Marked area"))
                }
                aria-label={uebersetze(sprache, `Kommentar zu Markierung ${m.nr}`, `Comment for marker ${m.nr}`)}
                onChange={(e) => setMarkierungen((l) => setzeText(l, m.nr, e.target.value))}
              />
              <button
                type="button"
                className="feedback-weg"
                aria-label={uebersetze(sprache, `Markierung ${m.nr} löschen`, `Delete marker ${m.nr}`)}
                title={uebersetze(sprache, "Löschen", "Delete")}
                onClick={() => setMarkierungen((l) => entferne(l, m.nr))}
              >
                ×
              </button>
            </li>
          ))}
        </ol>
      )}

      {anhaenge.length > 0 && (
        <ul className="feedback-anhaenge" aria-label={uebersetze(sprache, "Eigene Bilder", "Your images")}>
          {anhaenge.map((a) => (
            <li key={a.schluessel}>
              <img
                src={a.dataUrl}
                alt={uebersetze(sprache, `Vorschau von ${a.name}`, `Preview of ${a.name}`)}
                title={a.name}
              />
              <button
                type="button"
                className="feedback-anhang-weg"
                aria-label={uebersetze(sprache, `${a.name} entfernen`, `Remove ${a.name}`)}
                title={uebersetze(sprache, "Entfernen", "Remove")}
                onClick={() => entferneAnhang(a)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <input
        ref={dateiwahl}
        type="file"
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp"
        aria-label={uebersetze(sprache, "Bilder auswählen", "Choose images")}
        data-testid="feedback-dateiwahl"
        onChange={(e) => {
          const dateien = Array.from(e.target.files ?? []);
          // Otherwise picking the same file again after removing it fires no change.
          e.target.value = "";
          haengeAn(dateien);
        }}
      />

      <div className="feedback-werkzeuge">
        <button type="button" onClick={starteMarkieren}>
          {uebersetze(sprache, "Stelle markieren", "Mark spot")} <kbd>Alt+M</kbd>
        </button>
        <button
          type="button"
          className="feedback-bild-knopf"
          disabled={voll}
          title={
            voll
              ? uebersetze(sprache, `Höchstens ${ANHAENGE_MAX} Bilder`, `Up to ${ANHAENGE_MAX} images`)
              : uebersetze(
                  sprache,
                  "PNG, JPG oder WebP, auch per Strg+V oder Ziehen ins Fenster",
                  "PNG, JPG, or WebP — also via Ctrl+V or drag & drop",
                )
          }
          onClick={() => dateiwahl.current?.click()}
        >
          {uebersetze(sprache, "Bild anhängen", "Attach image")} <kbd>{uebersetze(sprache, "Strg+V", "Ctrl+V")}</kbd>
        </button>
        <button
          type="button"
          data-testid="sprach-feedback-start"
          title={uebersetze(
            sprache,
            "Bis zu 30 Minuten frei reden, während du die App benutzt. Nur dein Mikrofon, Klicks und Ansichten werden mit Zeit notiert.",
            "Talk freely for up to 30 minutes while using the app. Only your microphone, clicks, and views are logged with timestamps.",
          )}
          onClick={() => {
            onSchliesse();
            void sprachFeedback.starte();
          }}
        >
          {uebersetze(sprache, "Sprach-Feedback", "Voice feedback")}
        </button>
      </div>

      <div className="feedback-optionen">
        <label className="feedback-bild">
          <input type="checkbox" checked={mitBild} onChange={(e) => setMitBild(e.target.checked)} />
          <span>{bildText(markierungen.length > 0, sprache)}</span>
        </label>
        <label className="feedback-bild" data-testid="feedback-mit-log">
          <input
            type="checkbox"
            checked={!istExtern && mitLog}
            disabled={istExtern}
            onChange={(e) => setMitLog(e.target.checked)}
          />
          <span>
            {absturzDiagnose?.startsWith("## Glasbox")
              ? uebersetze(
                  sprache,
                  "Glasbox-Ausschnitt anhängen (bereinigt, kann Text aus dem Zug enthalten)",
                  "Attach Glassbox excerpt (sanitized, may contain turn text)",
                )
              : uebersetze(
                  sprache,
                  "Technische Log-Zeilen anhängen (ohne Lerndaten)",
                  "Attach technical log lines (no learning data)",
                )}
          </span>
        </label>
        {/* #3118: without the tick the lead decides whether to answer or show variants. */}
        <label className="feedback-bild" data-testid="feedback-rueckmeldung">
          <input type="checkbox" checked={rueckmeldung} onChange={(e) => setRueckmeldung(e.target.checked)} />
          <span>
            {uebersetze(
              sprache,
              "Antwort / A/B/C-Vorschau von Main gewünscht",
              "Request reply / A/B/C preview from Main",
            )}
          </span>
        </label>
        <div className="feedback-sperrt">
          <Schalter an={sperrt} onWechsel={setSperrt}>
            {uebersetze(sprache, "Sperrt das Lernen", "Blocks learning")}
          </Schalter>
        </div>
        {teilenErlaubt && (
          <div className="feedback-sperrt" data-testid="feedback-extern-schalter">
            <Schalter
              an={istExtern}
              onWechsel={(an) => {
                setIstExtern(an);
                if (an) {
                  setMitBild(false);
                  setMitLog(false);
                }
              }}
            >
              {uebersetze(sprache, "Öffentlich auf GitHub teilen", "Share publicly on GitHub")}
            </Schalter>
          </div>
        )}
        {teilenErlaubt && istExtern && (
          <p className="feedback-oeffentlich-hinweis" data-testid="feedback-oeffentlich-hinweis" role="note">
            {uebersetze(
              sprache,
              "Öffentlich auf GitHub: Der Text wird öffentlich auf GitHub gepostet. Bitte bleib anonym und hänge keine privaten Daten oder Notizen an.",
              "Public on GitHub: This text will be posted publicly on GitHub. Please stay anonymous and do not attach private data or notes.",
            )}
          </p>
        )}
      </div>
          </div>

      <div className="feedback-fuss">
        <p className="feedback-status gedaempft" data-testid="feedback-status" role="status">
          {fehler
            ? uebersetze(sprache, `Nicht gespeichert: ${fehler}`, `Not saved: ${fehler}`)
            : zieht
              ? uebersetze(sprache, "Loslassen hängt das Bild an.", "Drop to attach image.")
              : bildFehler
                ? bildFehler
                : bildBestaetigt
                  ? uebersetze(
                      sprache,
                      "Nochmal Enter zum Absenden ohne Text",
                      "Press Enter again to send without text",
                    )
                  : !istExtern && fehlerZahl > 0
                    ? pl(
                        sprache,
                        fehlerZahl,
                        "1 Konsolenfehler wird angehängt.",
                        `${fehlerZahl} Konsolenfehler werden angehängt.`,
                        "1 console error will be attached.",
                        `${fehlerZahl} console errors will be attached.`,
                      )
                    : uebersetze(sprache, "Esc schließt, Entwurf bleibt.", "Esc closes, draft is kept.")}
        </p>
        <span className="feedback-knoepfe">
          <button type="button" className="feedback-schliessen" onClick={onSchliesse}>
            {uebersetze(sprache, "Schließen", "Close")}
          </button>
          <button type="button" ref={sendeKnopf} className="primaer" disabled={!senden} onClick={() => void sende()}>
            {uebersetze(sprache, "Senden", "Send")} <kbd>{uebersetze(sprache, "Strg+↵", "Ctrl+↵")}</kbd>
          </button>
        </span>
      </div>
        </>
      )}
      <div
        className="feedback-groesse-griff"
        data-testid="feedback-groesse-griff"
        aria-hidden="true"
        onPointerDown={(e) => starteGroesse(e, "se")}
      />
    </Dialog>
    </>
  );
}
