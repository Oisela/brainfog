import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { obersterDialog } from "../design/Dialog";
import { NavigationKontext, useNavigation, type LernZiel, type Navigation } from "../layout/navigation";
import { aktionFuer, istAltGr, istDiktatTaste, istGedankeTaste, istMarkeTaste, istTutorTaste, istZeigenTaste, verlaufSchritt, type Taste } from "../layout/tastatur";
import { AppletFlaeche } from "../lernen/AppletBuehne";
import { lies, schreib } from "../einstellungen/speicher";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { useZiehBreite } from "../layout/ziehbreite";
import { useZielOeffnen } from "../steuerung/ziel";

const PdfFenster = lazy(() => import("../ansichten/PdfFenster").then((m) => ({ default: m.PdfFenster })));
const Lernen = lazy(() => import("../lernen/Lernen").then((m) => ({ default: m.Lernen })));
import { tauriBuehnenApi, type BuehnenApi, type BuehnenBefehl, type BuehnenGesendet, type BuehnenSpalte } from "./api";
import { useBildAnfragen } from "./bild";
import { useGeteilt } from "./geteilt";
import { TafelFlaeche } from "./TafelBuehne";
import { tafelReiter, type TafelBefehl } from "./tafelReiter";
import { tauriBrettApi, uebungSkriptumSpalte } from "../brett/api";
import { plan } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { sitzungswahl } from "../tutor/sitzungswahl";
import { planOrt } from "../brett/planOrt";
import { useTutorFensterZeigen } from "../tutor/frei/belegt";
import { nutztInlineTafel } from "../tutor/frei/HansKachelBuehne";
import { verlaufZeilen } from "./verlauf";
import { nimmLokal } from "./lokal";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { istBeschaeftigt, liestNur, merkeTun, verliertText } from "./vorrang";
import { appZustand, meldeBuehne, meldeGeteilt, meldeWartet } from "./zustand";
import "../lernen/lernen.css";
import "./buehne.css";

/** How often the app looks whether its state changed, and how often it says so anyway. */
const TAKT_MS = 2000;
const SPAETESTENS_MS = 60_000;
/** How long the report after a lesson command waits for its player or start page. */
const LEKTION_WARTEN_MS = 10_000;
/** The right side's share of the split in percent (10. 11.: an applet sometimes needs more room). */
export const RECHTS_KEY = "lern.buehneRechtsBreite";
export const RECHTS_STANDARD = 50;
/** Neither side narrower than a quarter, so none disappears. */
export const RECHTS_MIN = 25;
export const RECHTS_MAX = 75;
/** Whether the one history is open; folded by default, so the content has the full width. */
export const VERLAUF_KEY = "lern.buehneVerlauf";

/** Shortcuts of the whole app (views, sidebar, tutor, dictation, voice-feedback mark) keep working above the stage. */
function shellKuerzel(e: Taste & { code?: string; repeat?: boolean; isComposing?: boolean; keyCode?: number }): boolean {
  const a = aktionFuer(e);
  return (
    (a !== null && a.art !== "fokusEnde") ||
    istTutorTaste(e) ||
    istDiktatTaste(e) ||
    istMarkeTaste(e) ||
    istGedankeTaste(e)
  );
}

function istTextfeld(el: EventTarget | null): boolean {
  return el instanceof Element && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || (el instanceof HTMLElement && el.isContentEditable));
}

type Art = BuehnenBefehl["art"];
type Gezeigt<A extends Art = Art> = Extract<BuehnenBefehl, { art: A }> & { nr: number; spalte?: BuehnenSpalte };
/** The two sides of the tutor window (BUEHNE-10); with only one window everything is `rechts`. */
type Seite = BuehnenSpalte;
type Stelle = { pos: number; frisch: boolean };
/** A command held back while the learner was busy, per side. */
type Warte = { pos: number; seit: string };

interface AnzeigeProps<A extends Art> {
  g: Gezeigt<A>;
  /** Shown because the command just came, not recalled from the history. */
  frisch: boolean;
  api: BuehnenApi;
  seite: Seite;
  onFehler: (fehler: string | null) => void;
  onSchliessen: () => void;
}

/** Why a switch is refused: it would unmount a field with unsent text. */
function textZuerst(sprache: AppSprache): string {
  return uebersetze(
    sprache,
    "Erst deinen Text abschicken oder löschen, sonst geht er verloren.",
    "Send or clear your text first, otherwise it will be lost.",
  );
}

/** The command as the state names it, without the window's own fields. */
function befehlVon({ nr: _nr, spalte: _spalte, ...b }: Gezeigt): BuehnenBefehl {
  return b as BuehnenBefehl;
}

/** The tafel for the tab "Tafel", without the window's fields. */
const alsTafel = (g: { tafel: string; titel: string }): TafelBefehl => ({ art: "tafel", tafel: g.tafel, titel: g.titel });

/** The name in the header and in the history. */
function name(g: BuehnenBefehl, sprache: AppSprache): string {
  return g.art === "pdf" ? `${g.datei}, ${uebersetze(sprache, "S.", "p.")} ${g.seite}` : g.titel;
}

/**
 * A lesson in the window is the player of "Lernen" itself, so sessions, logs, levels and tries
 * are the same. Its navigation keeps a lesson opened from here (a recommendation, a jump) in the
 * window; anything else leaves it.
 */
function FensterLektion({ g, frisch }: AnzeigeProps<"lektion">) {
  const nav = useNavigation();
  const [ziel, setZiel] = useState<LernZiel | null>(null);
  // "Lernen" reads the running lesson when it mounts; after a jump it must mount again.
  const [runde, setRunde] = useState(0);
  const fenster: Navigation = useMemo(
    () => ({
      ...nav,
      lernZiel: ziel,
      lernpfad: setZiel,
      alleLektionen: () => setZiel(null),
      geheZu: (a) => {
        if (a !== "lernen") nav.geheZu(a);
      },
    }),
    [nav, ziel],
  );
  return (
    <NavigationKontext.Provider value={fenster}>
      <LektionOeffnen
        g={g}
        frisch={frisch}
        onGesprungen={() => {
          setZiel(null);
          setRunde((r) => r + 1);
        }}
      />
      <Suspense fallback={null}>
        <Lernen key={runde} />
      </Suspense>
    </NavigationKontext.Provider>
  );
}

/** Opens the lesson as a recommendation does, inside the window's navigation. */
function LektionOeffnen({ g, frisch, onGesprungen }: { g: Gezeigt<"lektion">; frisch: boolean; onGesprungen: () => void }) {
  const { oeffne, fehler } = useZielOeffnen();
  useEffect(() => {
    // Recalled from the history it never jumps to the step again: that would open a session unasked.
    const schritt = frisch ? g.schritt : null;
    void oeffne({ art: "lektion", lektion: g.lektion, titel: g.titel, thema: g.thema, schritt, aufgabe: false }).then(
      (gesprungen) => gesprungen && onGesprungen(),
    );
  }, []);
  return fehler ? <p className="fehler">{fehler}</p> : null;
}

function LinkFrage({ g, api, onFehler, onSchliessen }: AnzeigeProps<"link">) {
  const [sprache] = useAppSprache();
  const [offen, setOffen] = useState(false);
  if (offen) return <p className="gedaempft">{uebersetze(sprache, "Im Browser geöffnet.", "Opened in browser.")}</p>;
  return (
    <>
      <p>{uebersetze(sprache, "Der Tutor schlägt einen Link vor. Im Browser öffnen?", "The tutor suggests a link. Open in browser?")}</p>
      <p className="klein gedaempft">{g.url}</p>
      <p className="applet-buehne-knoepfe">
        <button onClick={() => api.linkOeffnen(g.url).then(() => setOffen(true), (e) => onFehler(String(e)))}>
          {uebersetze(sprache, "Im Browser öffnen", "Open in browser")}
        </button>
        <button onClick={onSchliessen}>{uebersetze(sprache, "Nein", "No")}</button>
      </p>
    </>
  );
}

/** What each kind of content looks like in the window. A new `art` adds its own. */
const ANZEIGEN: { [A in Art]: (p: AnzeigeProps<A>) => ReactNode } = {
  pdf: ({ g, seite, onFehler }) => (
    <Suspense fallback={null}>
      <PdfFenster datei={g.datei} seite={g.seite} sprung={{ seite: g.seite, nr: g.nr, markiere: g.markiere }} onFehler={onFehler} imFenster={seite === "links" ? "links" : true} />
    </Suspense>
  ),
  applet: ({ g }) => <AppletFlaeche appletKey={g.key} />,
  tafel: ({ g }) => <TafelFlaeche id={g.tafel} />,
  // Never in the window: a board goes to the page "Tutor" (0.6, see `oeffne`).
  brett: () => null,
  link: LinkFrage,
  lektion: FensterLektion,
};

interface Props {
  ansicht: string;
  children: ReactNode;
  api?: BuehnenApi;
}

/**
 * The stage (BUEHNE-1) with the tutor window (BUEHNE-5): a tutor outside the app shows something
 * through `lern-mcp`. The first command opens the window over the view, every further one only
 * swaps its content; a narrow history brings back what was shown. Only the learner closes it.
 * Beside the view (BUEHNE-10) a command for the left side takes the view's place, so the tutor
 * can show two things at once. In return the app reports where it is, for `wo_bin_ich`.
 */
export function Buehne({ ansicht, children, api = tauriBuehnenApi }: Props) {
  const [sprache] = useAppSprache();
  useBildAnfragen();
  const [verlauf, setVerlauf] = useState<Gezeigt[]>([]);
  // The entry each side shows; `null` while it is closed. The right one is the window itself.
  const [stelle, setStelle] = useState<Stelle | null>(null);
  const [linksStelle, setLinksStelle] = useState<Stelle | null>(null);
  const [fehler, setFehler] = useState<Partial<Record<Seite, string | null>>>({});
  // Counts the commands that came in, for the report right after each.
  const [befehle, setBefehle] = useState(0);
  // The newest command of each side held back while the learner was busy (he comes first), with
  // the note why "Zeigen" did not work yet.
  const [wartet, setWartet] = useState<{ links?: Warte; rechts?: Warte; hinweis?: string } | null>(null);
  const wartetRef = useRef(wartet);
  wartetRef.current = wartet;
  const ansichtRef = useRef(ansicht);
  ansichtRef.current = ansicht;
  const nav = useNavigation();
  const { leistenKlick } = nav;
  const navRef = useRef(nav);
  navRef.current = nav;
  const nr = useRef(0);
  const buehneRef = useRef<HTMLDivElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);
  const verlaufRef = useRef(verlauf);
  verlaufRef.current = verlauf;
  const stelleRef = useRef(stelle);
  stelleRef.current = stelle;
  const linksStelleRef = useRef(linksStelle);
  linksStelleRef.current = linksStelle;
  // Where the focus was before the window opened; it goes back there when the window closes.
  const vorher = useRef<HTMLElement | null>(null);
  const gezeigt = stelle ? (verlauf[stelle.pos] ?? null) : null;
  const [geteilt, setGeteilt] = useGeteilt();
  const [verlaufOffen, setVerlaufOffen] = useState(() => lies(VERLAUF_KEY) === "offen");
  const rahmenRef = useRef<HTMLDivElement>(null);
  const griffRef = useRef<HTMLDivElement>(null);
  const { breite: rechtsBreite, griff } = useZiehBreite({
    key: RECHTS_KEY,
    standard: RECHTS_STANDARD,
    min: RECHTS_MIN,
    max: RECHTS_MAX,
    schritt: 2,
    proPx: () => (rahmenRef.current?.getBoundingClientRect().width || 1000) / 100,
  });
  const geteiltRef = useRef(geteilt);
  geteiltRef.current = geteilt;
  // A lesson in the window unmounts the view (see below), so it never stands beside one, and
  // the left side waits behind it.
  const lektionRechts = gezeigt?.art === "lektion";
  const linksG = linksStelle ? (verlauf[linksStelle.pos] ?? null) : null;
  // PDF links, tafel right always stand side by side, whatever the switch says (0.8.12, L7): derived
  // from the two sides, so his stored choice stays his.
  const paar = gezeigt?.art === "tafel" && linksG?.art === "pdf";
  const zwei = geteilt || paar;
  const links = zwei && !lektionRechts ? linksG : null;
  const zweiRef = useRef(zwei);
  zweiRef.current = zwei;
  const linksSichtbarRef = useRef(links);
  linksSichtbarRef.current = links;
  // A tafel takes the whole area, beside only a left side (PDF links, tafel right; Decided 24. 11.):
  // beside the whiteboard it was out of sight.
  const daneben = zwei && !!gezeigt && !lektionRechts && (gezeigt.art !== "tafel" || !!links);
  const danebenRef = useRef(daneben);
  danebenRef.current = daneben;
  // The view is on screen beside the window: neither covered by it nor by the left side.
  const ansichtDa = daneben && !links;
  const ansichtDaRef = useRef(ansichtDa);
  ansichtDaRef.current = ansichtDa;
  const offen = gezeigt ?? links;
  useEffect(() => meldeGeteilt(daneben), [daneben]);
  // Down to one window (switch off, window narrowed) with only the left side open: it moves into
  // the window instead of vanishing.
  useEffect(() => {
    if (zwei || stelleRef.current || !linksStelleRef.current) return;
    setStelle(linksStelleRef.current);
    setLinksStelle(null);
  }, [zwei]);

  /**
   * Where an entry goes: left only with two sides, and never beside a lesson (it fills the window).
   * Beside a tafel only a PDF keeps two sides without the switch (0.8.12, L7).
   */
  function seiteVon(g: Gezeigt): Seite {
    const rechts = stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
    return (geteiltRef.current || (zweiRef.current && g.art === "pdf")) && g.spalte === "links" && g.art !== "lektion" && rechts?.art !== "lektion" ? "links" : "rechts";
  }

  /**
   * The left side is closing: only a window beside the view may stay. A tafel stands beside it only
   * with a left side (`daneben`), which is still open here, so without it the tafel would fill the view.
   */
  function schliesseVerdeckendes() {
    const rechts = stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
    if (!danebenRef.current || rechts?.art === "tafel" || rechts?.art === "pdf") setStelle(null);
  }

  /** True while a structured lesson is active or starting (even before TutorSeite/PdfLeiste mounts, #2204). */
  function istLektionAktiv(): boolean {
    const brett = tutorBrett.zustand()?.brett ?? null;
    const stand = brett ? plan.stand(brett) : null;
    if (stand?.fertig) return false;
    return planOrt.stand()?.modus === "lektion" || tutorBrett.meta()?.ablauf === "lektion" || stand?.ablauf === "lektion";
  }

  /** Closes any legacy stage PDF panel (Nebeneinander or single), optionally remembering it in PdfLeiste (#2204). */
  function schliesseBuehnePdf(merke: boolean) {
    const rechts = stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
    if (rechts?.art === "pdf") {
      if (merke) pdfLeiste.merke(rechts.datei, rechts.seite, rechts.markiere);
      setStelle(null);
    }
    const linksEintrag = linksStelleRef.current ? verlaufRef.current[linksStelleRef.current.pos] : null;
    if (linksEintrag?.art === "pdf") {
      if (merke) pdfLeiste.merke(linksEintrag.datei, linksEintrag.seite, linksEintrag.markiere);
      setLinksStelle(null);
    }
  }

  /** A PDF he sees on either side of the window, the one beside which a tafel stands (0.8.12, L7). */
  function pdfOffen(): boolean {
    return verlaufRef.current[stelleRef.current?.pos ?? -1]?.art === "pdf" || linksSichtbarRef.current?.art === "pdf";
  }

  /** The entry of the tafel he sees, in the window or on the tab "Tafel" with nothing over it; else `null`. */
  function sichtbareTafel(): number | null {
    const s = stelleRef.current;
    if (s) return verlaufRef.current[s.pos]?.art === "tafel" ? s.pos : null;
    if (ansichtRef.current !== "tafel" || linksSichtbarRef.current) return null;
    const { tafeln, pos } = tafelReiter.stand();
    const t = tafeln[pos ?? tafeln.length - 1];
    const i = t ? verlaufRef.current.map((v) => v.art === "tafel" && v.tafel === t.tafel).lastIndexOf(true) : -1;
    return i >= 0 ? i : null;
  }

  /** Puts entry `pos` (a PDF) on the left side, in the history too, so Alt+↑/↓ keep it there. */
  function nachLinks(pos: number, frisch: boolean) {
    const v = verlaufRef.current.map((x, i) => (i === pos ? { ...x, spalte: "links" as const } : x));
    verlaufRef.current = v;
    setVerlauf(v);
    setFehler((f) => ({ ...f, links: null }));
    setLinksStelle({ pos, frisch });
  }

  /** True while focus sits in an editable field outside the stage, so a tafel update must not steal it. */
  function fokusInEingabeAusserhalb(): boolean {
    const aktiv = document.activeElement;
    if (!aktiv || aktiv === document.body || !istTextEingabeAktiv(aktiv)) return false;
    return !buehneRef.current?.contains(aktiv) && !linksRef.current?.contains(aktiv);
  }

  /**
   * A new command, from the tutor or (`selbst`) from the learner's own "Im Tutor öffnen": his own
   * never waits behind his clicks. Uses only refs and setters, so the first render's copy works too.
   */
  function nimmAuf(b: BuehnenGesendet, selbst = false) {
    // A newer bridge may know kinds this app cannot show yet.
    if (!Object.hasOwn(ANZEIGEN, b.art)) return;
    // Kept in step with the state here, so two commands in one tick each get their place.
    const g = { ...b, nr: ++nr.current } as Gezeigt;
    const v = [...verlaufRef.current, g];
    verlaufRef.current = v;
    setVerlauf(v);
    const pos = v.length - 1;
    const seite = seiteVon(g);
    erzwingen.current = nr.current;
    // On the tab "Tafel" he waits for exactly this: no Vorrang (0.8.11, B3).
    const tafelHier = g.art === "tafel" && ansichtRef.current === "tafel";
    const strukturAktiv = ansichtRef.current === "tutor" && planOrt.stand() !== null;
    if (g.art === "tafel") {
      tafelReiter.nimm(alsTafel(g));
      // Beside a file or an open whiteboard (free, lesson, or exercise) a tafel shows in the inline Tafel (HansLeiste),
      // never as a duplicate floating stage overlay or banner.
      if (nutztInlineTafel(ansichtRef.current)) {
        setBefehle((n) => n + 1);
        return;
      }
      // Shown on the tab itself, no window; beside an open PDF it comes into the window next to it (0.8.12, L7).
      if (tafelHier && !pdfOffen()) {
        setLinksStelle(null);
        schliesseVerdeckendes();
        setBefehle((n) => n + 1);
        return;
      }
    }
    // On "Tutor" a PDF opens in the sidebar beside the board, not a window over the view.
    // A tafel update on an already-open non-lesson side applies directly without a "Zeigen" click,
    // unless focus sits in an active input outside the stage (Karte 2787 / 1884).
    const gezeigtHier = seite === "links" ? linksSichtbarRef.current : stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
    const tipptAusserhalb = fokusInEingabeAusserhalb();
    const tafelNachschub = g.art === "tafel" && !!gezeigtHier && gezeigtHier.art !== "lektion" && !tipptAusserhalb;
    const sofort = selbst || tafelHier || tafelNachschub || (g.art === "pdf" && (istLektionAktiv() || (pdfLeiste.da() && (strukturAktiv || seite !== "links"))));
    const schuetzeFokus = g.art === "tafel" && !selbst && !tafelHier && tipptAusserhalb;
    // Only the newest of a side waits; the others are in the history.
    if ((!sofort && istBeschaeftigt()) || schuetzeFokus || verliert(g)) {
      const w = { ...wartetRef.current, [seite]: { pos, seit: new Date().toISOString() }, hinweis: undefined };
      wartetRef.current = w;
      setWartet(w);
    } else {
      const rest = { ...wartetRef.current, [seite]: undefined, hinweis: undefined };
      const w = rest.links || rest.rechts ? rest : null;
      wartetRef.current = w;
      setWartet(w);
      oeffne(pos, true);
    }
    setBefehle((n) => n + 1);
  }

  useEffect(() => {
    let aus: (() => void) | null = null;
    let aktiv = true;
    // The tab mirrors the tafeln of this history.
    tafelReiter.leere();
    api
      .bei((b) => nimmAuf(b))
      .then(
        (f) => (aktiv ? (aus = f) : f()),
        // Without the shell (tests, browser preview) there is no stage, the app works as before.
        () => {},
      );
    // The history of today, from the file, before whatever came since the app opened.
    // shortcut: a command in the very moment of the start may show twice; harmless, the history is only a list.
    api.heute().then(
      (alt) => {
        if (!aktiv || alt.length === 0) return;
        const frueher = alt.filter((b) => Object.hasOwn(ANZEIGEN, b.art)).map((b) => ({ ...b, nr: ++nr.current }) as Gezeigt);
        tafelReiter.frueher(frueher.flatMap((b) => (b.art === "tafel" ? [alsTafel(b)] : [])));
        const v = [...frueher, ...verlaufRef.current];
        verlaufRef.current = v;
        setVerlauf(v);
        const n = frueher.length;
        const weiter = (s: Stelle | null) => s && { ...s, pos: s.pos + n };
        const weiterW = (w: typeof wartetRef.current) =>
          w && { ...w, links: w.links && { ...w.links, pos: w.links.pos + n }, rechts: w.rechts && { ...w.rechts, pos: w.rechts.pos + n } };
        stelleRef.current = weiter(stelleRef.current);
        linksStelleRef.current = weiter(linksStelleRef.current);
        wartetRef.current = weiterW(wartetRef.current);
        setStelle(weiter);
        setLinksStelle(weiter);
        setWartet(weiterW);
      },
      () => {},
    );
    return () => {
      aktiv = false;
      aus?.();
    };
  }, [api]);

  // Entering a structured lesson must close any legacy stage PDF panel so the lesson keeps full width (#2204).
  useEffect(() => {
    const pruefe = () => {
      if (planOrt.stand()?.modus === "lektion") schliesseBuehnePdf(true);
    };
    pruefe();
    return planOrt.abonniere(pruefe);
  }, []);

  // A click or a key anywhere in the app: he is at work, the next command waits.
  useEffect(() => {
    const tun = (e: Event) => {
      if (!liestNur(e.target)) merkeTun();
    };
    window.addEventListener("pointerdown", tun, true);
    window.addEventListener("keydown", tun, true);
    return () => {
      window.removeEventListener("pointerdown", tun, true);
      window.removeEventListener("keydown", tun, true);
    };
  }, []);

  const wartendRechts = wartet?.rechts ? (verlauf[wartet.rechts.pos] ?? null) : null;
  const wartendLinks = wartet?.links ? (verlauf[wartet.links.pos] ?? null) : null;
  useEffect(() => {
    meldeWartet(wartendRechts && wartet?.rechts ? { befehl: befehlVon(wartendRechts), seit: wartet.rechts.seit } : null);
    meldeWartet(wartendLinks && wartet?.links ? { befehl: befehlVon(wartendLinks), seit: wartet.links.seit } : null, true);
  }, [wartendRechts, wartendLinks, wartet?.rechts?.seit, wartet?.links?.seit]);

  useEffect(() => {
    meldeBuehne(gezeigt && befehlVon(gezeigt));
    return () => meldeBuehne(null);
  }, [gezeigt]);
  useEffect(() => {
    meldeBuehne(links && befehlVon(links), true);
    return () => meldeBuehne(null, true);
  }, [links]);
  useTutorFensterZeigen(!!gezeigt || !!links);
  // Keep the header tab "Tafel" active while a large tafel is open on the stage (AT1669).
  const tafelOffen = gezeigt?.art === "tafel" || links?.art === "tafel";
  useLayoutEffect(() => {
    tafelReiter.setzeOffen(tafelOffen);
    return () => tafelReiter.setzeOffen(false);
  }, [tafelOffen]);

  // Another view or a click in the sidebar closes the window, as leaving any view does; beside the
  // view it stays, so he can turn to his sheet while the window keeps what it shows. The left
  // side covers the view, so it goes: he asked for the view.
  useEffect(() => {
    setLinksStelle(null);
    schliesseVerdeckendes();
    if (ansicht !== "tutor" && pdfLeiste.zustand().offen) pdfLeiste.schliesse();
    // On the tab the newest tafel is on screen already: a waiting one would only show it twice.
    const w = wartetRef.current;
    if (ansicht === "tafel" && w) {
      const istTafel = (x?: Warte) => !!x && verlaufRef.current[x.pos]?.art === "tafel";
      const rest = { ...w, links: istTafel(w.links) ? undefined : w.links, rechts: istTafel(w.rechts) ? undefined : w.rechts };
      wartetRef.current = rest.links || rest.rechts ? rest : null;
      setWartet(wartetRef.current);
    }
    // "Im Tutor öffnen" switched the view to bring this along (`lokal.ts`).
    const selbst = nimmLokal();
    if (selbst) nimmAuf(selbst, true);
  }, [ansicht, leistenKlick]);

  // After every command the state goes out at once with a new `t`, even when it did not change
  // (the same lesson twice): `zeige_*` waits for a `t` at or after its own.
  // A lesson takes a moment to load its player or start page; until then the window would look
  // empty with a fresh `t`, and the tutor would take the lesson for gone. So the report waits
  // for the lesson, at most LEKTION_WARTEN_MS.
  const meldeRef = useRef<() => void>(() => {});
  // The command (`nr`) whose report must go out even when nothing changed; 0 for none.
  const erzwingen = useRef(0);
  const lektionBis = useRef(0);
  useEffect(() => {
    let zuletzt = "";
    let wann = 0;
    let gesendetSeq = 0;
    let bestaetigtSeq = 0;
    let gleich: ReturnType<typeof setTimeout> | undefined;
    const melde = () => {
      const zustand = appZustand();
      if (!zustand.lektion && Date.now() < lektionBis.current) {
        clearTimeout(gleich);
        gleich = setTimeout(melde, 200);
        return;
      }
      lektionBis.current = 0;
      const z = JSON.stringify(zustand);
      if (!erzwingen.current && z === zuletzt && Date.now() - wann < SPAETESTENS_MS) return;
      const fuer = erzwingen.current;
      const seq = ++gesendetSeq;
      // Remembered only once written, so a failed report is tried again on the next tick. A
      // failure only means `wo_bin_ich` guesses from the sessions, as before.
      api.melde(JSON.parse(z)).then(
        () => {
          if (seq < bestaetigtSeq) return;
          bestaetigtSeq = seq;
          zuletzt = z;
          wann = Date.now();
          // An answer to an older report does not settle a command that came since.
          if (erzwingen.current === fuer) erzwingen.current = 0;
        },
        () => {},
      );
    };
    meldeRef.current = melde;
    melde();
    const uhr = setInterval(melde, TAKT_MS);
    return () => {
      clearInterval(uhr);
      clearTimeout(gleich);
    };
  }, [api]);
  useEffect(() => {
    if (befehle > 0) meldeRef.current();
  }, [befehle]);

  function schliessen(seite: Seite) {
    if (seite === "links") setLinksStelle(null);
    else setStelle(null);
  }
  /** The side the focus is in; outside both the window, or the left side when it is alone. */
  function seiteDesFokus(ziel: EventTarget | null): Seite {
    if (ziel instanceof Node && linksRef.current?.contains(ziel)) return "links";
    return buehneRef.current || !linksRef.current ? "rechts" : "links";
  }
  function oeffne(pos: number, frisch: boolean) {
    const g = verlaufRef.current[pos];
    if (!g) return;
    if (g.art === "brett") {
      // #1894: during an active structured Vault lesson/exercise, a tutor scratch board must never
      // take its place. Route any tafel tile to inline Tafel.
      const ort = planOrt.stand();
      if (ort && g.brett !== ort.brettId) {
        void tauriBrettApi
          .lesen(g.brett)
          .then((stand) => {
            const tafel = [...stand.elemente].reverse().find((e) => e.art === "tafel");
            if (tafel && tafel.art === "tafel") {
              tafelReiter.nimm({ art: "tafel", tafel: tafel.ziel, titel: g.titel || stand.titel || uebersetze(sprache, "Skizze", "Sketch") });
            }
          })
          .catch(() => {});
        return;
      }
      // The whiteboard is the page "Tutor" itself (0.6), not a window over a view.
      if (tutorBrett.zustand()?.brett !== g.brett) {
        tutorBrett.setze({ art: "brett", brett: g.brett, titel: g.titel });
      }
      sitzungswahl.setze(null);
      navRef.current.geheZu("tutor");
      // Already on "Tutor" the view does not change, so the window would stay over the board;
      // in an active lesson a legacy Nebeneinander PDF panel must also close and hand over to PdfLeiste (#2204).
      if (istLektionAktiv()) schliesseBuehnePdf(true);
      if (!geteiltRef.current) setStelle(null);
      // shortcut: during a guided session the page "Tutor" is not mounted, so the board is not
      // reported and the core resends it on every brett_lege; decide when the session shows boards.
      return;
    }
    // During an active or starting lesson, never open the legacy stage PDF panel (even before PdfLeiste mounts, #2204).
    if (g.art === "pdf" && istLektionAktiv()) {
      if (pdfLeiste.da() && pdfLeiste.zustand().offen) {
        pdfLeiste.zeige(g.datei, g.seite, "tutor", g.markiere);
      } else {
        pdfLeiste.merke(g.datei, g.seite, g.markiere);
      }
      schliesseBuehnePdf(false);
      if (!geteiltRef.current) setStelle(null);
      return;
    }
    // A new PDF while he sees a tafel: PDF links, tafel right, never the other way (0.8.12, L7).
    const tafel = frisch && g.art === "pdf" ? sichtbareTafel() : null;
    if (tafel !== null) {
      if (!stelleRef.current && !linksRef.current && document.activeElement instanceof HTMLElement) vorher.current = document.activeElement;
      nachLinks(pos, true);
      if (stelleRef.current?.pos !== tafel) setStelle({ pos: tafel, frisch: false });
      lektionBis.current = 0;
      return;
    }
    const seite = seiteVon(g);
    // A PDF for the left side stands beside the window (PDF links, tafel right), not in the sidebar.
    if (g.art === "pdf" && pdfLeiste.da() && seite !== "links") {
      // NO9c: in an exercise the script PDF opens as its own column on the whiteboard, not in the right sidebar.
      const brett = tutorBrett.zustand()?.brett ?? null;
      const stand = brett ? plan.stand(brett) : null;
      const ablauf = stand && !stand.fertig ? stand.ablauf : null;
      if (brett && ablauf === "uebung") {
        void uebungSkriptumSpalte(brett, g.datei, g.seite, g.markiere?.text).then(
          (gelegt) => {
            if (!gelegt) pdfLeiste.zeige(g.datei, g.seite, "tutor", g.markiere);
          },
          () => pdfLeiste.zeige(g.datei, g.seite, "tutor", g.markiere),
        );
        if (!geteiltRef.current) setStelle(null);
        return;
      }
      // In a lesson, never ambush-open a closed PDF sidebar (it squishes the whiteboard); only follow if already open.
      if (ablauf === "lektion" && !pdfLeiste.zustand().offen) {
        pdfLeiste.merke(g.datei, g.seite, g.markiere);
        if (!geteiltRef.current) setStelle(null);
        return;
      }
      // On the page "Tutor" the PDF is its sidebar beside the whiteboard (0.6, A8), not a window over it.
      pdfLeiste.zeige(g.datei, g.seite, "tutor", g.markiere);
      if (!geteiltRef.current) setStelle(null);
      return;
    }
    if (!stelleRef.current && !linksRef.current && document.activeElement instanceof HTMLElement) vorher.current = document.activeElement;
    setFehler((f) => ({ ...f, [seite]: null }));
    if (seite === "links") return setLinksStelle({ pos, frisch });
    // A new tafel beside a PDF in the window: the PDF goes left, both side by side (0.8.12, L7).
    const s = stelleRef.current;
    if (frisch && g.art === "tafel" && s && verlaufRef.current[s.pos]?.art === "pdf") nachLinks(s.pos, s.frisch);
    setStelle({ pos, frisch });
    // A lesson's report waits for its player; anything else is there at once, and an older
    // lesson's wait must not hold it back.
    lektionBis.current = g.art === "lektion" ? Date.now() + LEKTION_WARTEN_MS : 0;
  }
  // What a switch to `g` unmounts: a lesson the view below, and a lesson shown now its player.
  // The left side never holds a lesson and keeps the view mounted, so it unmounts nothing.
  function verliert(g: Gezeigt): boolean {
    if (seiteVon(g) === "links") return false;
    const jetzt = stelleRef.current ? verlaufRef.current[stelleRef.current.pos] : null;
    // A board switches to the page "Tutor", which unmounts the view.
    const teile = [...(g.art === "lektion" || g.art === "brett" ? [".buehne-inhalt"] : []), ...(jetzt?.art === "lektion" ? [".tutor-fenster"] : [])];
    return verliertText(teile);
  }
  const zeige = (pos: number) => {
    const g = verlaufRef.current[pos];
    if (g && verliert(g)) return setFehler((f) => ({ ...f, [seiteVon(g)]: textZuerst(sprache) }));
    oeffne(pos, false);
  };
  function zeigeWartend() {
    const w = wartetRef.current;
    if (!w) return;
    // Oldest first, so with one window the newest is what stays.
    const stellen = [w.links?.pos, w.rechts?.pos].filter((p): p is number => p !== undefined).sort((a, b) => a - b);
    if (stellen.some((p) => verlaufRef.current[p] && verliert(verlaufRef.current[p]))) return setWartet({ ...w, hinweis: textZuerst(sprache) });
    setWartet(null);
    for (const p of stellen) oeffne(p, true);
  }

  // The note of a waiting command: Alt+Z shows it, Esc lets it go (it stays in the history).
  useEffect(() => {
    if (!wartet) return;
    function onKey(e: globalThis.KeyboardEvent) {
      const oben = obersterDialog();
      if (oben && !oben.closest("[hidden]") && !buehneRef.current?.contains(oben) && !linksRef.current?.contains(oben)) return;
      const esc = e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !document.fullscreenElement;
      if (!esc && !istZeigenTaste(e)) return;
      // An earlier capture listener that prevented default keeps it (voice memo, drag, feedback).
      // Capture also runs before a text field handles Esc; let the field keep it too.
      if (e.defaultPrevented || (esc && istTextfeld(e.target))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (esc) setWartet(null);
      else zeigeWartend();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [!!wartet]);

  // The view stays mounted under the window, so nothing typed there is lost. But its keys must
  // not fire unseen: the hidden lesson takes Esc as "skip", the round of cards 1–4 as a grade,
  // and both log it. So while the window is up, Esc closes it wherever the focus is, and other
  // keys reach only the window, a text field outside it (tutor column) or the app's shortcuts.
  // A lesson in the window unmounts the view (it may be "Lernen" itself, a second player would
  // run the core's timers twice), so its player gets the keys as in "Lernen".
  useEffect(() => {
    if (!offen) return;
    const lektion = gezeigt?.art === "lektion";
    const inFenster = (n: EventTarget | null) => n instanceof Node && (!!buehneRef.current?.contains(n) || !!linksRef.current?.contains(n));
    function onKey(e: globalThis.KeyboardEvent) {
      const oben = obersterDialog();
      if (oben && !oben.closest("[hidden]") && !inFenster(oben)) return;
      // The note of a waiting command has these keys first (the same Esc as its own handler).
      const blankesEsc = e.key === "Escape" && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (wartetRef.current && (blankesEsc || istZeigenTaste(e))) return;
      // Beside the window the view is on screen: its keys are its own. The handle between the
      // sides takes its arrow keys itself.
      // Exception (#1898): blank Escape outside text fields still closes a side-by-side PDF panel.
      if (
        blankesEsc &&
        ansichtDaRef.current &&
        gezeigt?.art === "pdf" &&
        !istTextfeld(e.target) &&
        !document.fullscreenElement
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        schliessen("rechts");
        return;
      }
      if ((ansichtDaRef.current && !inFenster(e.target)) || e.target === griffRef.current) return;
      const seite = seiteDesFokus(e.target);

      const schritt = verlaufSchritt(e);
      if (schritt) {
        e.preventDefault();
        e.stopImmediatePropagation();
        // Through the entries of this side only; the other side stays where it is.
        const s = seite === "links" ? linksStelleRef.current : stelleRef.current;
        if (!s) return;
        // Along the lines of the history, so a run of the same entry is one step.
        const eigene = verlaufZeilen(verlaufRef.current, seiteVon, []).flatMap((z) => (seiteVon(verlaufRef.current[z.pos]) === seite ? [z.pos] : []));
        const hier = eigene.findIndex((p) => p >= s.pos);
        const pos = eigene[Math.min(Math.max(hier + schritt, 0), eigene.length - 1)];
        if (pos !== undefined && pos !== s.pos) zeige(pos);
        return;
      }
      if (e.key === "Escape") {
        if (document.fullscreenElement) return;
        if (lektion) {
          // The player (skip, its lines) and its dialogs take Esc first; only an unused one closes.
          setTimeout(() => e.defaultPrevented || schliessen("rechts"));
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        schliessen(seite);
        return;
      }
      if (lektion || shellKuerzel(e)) return;
      const ziel = e.target instanceof Element ? e.target : null;
      if (ziel && (inFenster(ziel) || (istTextfeld(ziel) && (!e.altKey || istAltGr(e))))) return;
      e.stopImmediatePropagation();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [gezeigt, links]);

  // Keys in the window reach its own controls (pages of the PDF), then stop before the window
  // object. Not in a lesson: its player listens there.
  function onTaste(e: KeyboardEvent<HTMLDivElement>) {
    const lektion = gezeigt?.art === "lektion" && !linksRef.current?.contains(e.target as Node);
    if (!lektion && !shellKuerzel(e)) e.stopPropagation();
  }

  // The container, not "Schließen": the next space bar must not close the window.
  useEffect(() => {
    if (gezeigt) buehneRef.current?.focus();
  }, [gezeigt?.nr]);
  useEffect(() => {
    if (links) linksRef.current?.focus();
  }, [links?.nr]);

  useEffect(() => {
    if (offen || !vorher.current) return;
    // A lesson unmounted the view, and with it the element: the main area takes the focus then.
    if (vorher.current.isConnected && vorher.current !== document.body) vorher.current.focus();
    else document.querySelector<HTMLElement>(".hauptbereich")?.focus();
    vorher.current = null;
  }, [offen]);

  // Floating in the bottom right corner (`--ecke-rechts`, D11) while the window is closed, so every
  // view shows it; in the window's header it stands in the flow.
  const wartende = [wartendLinks, wartendRechts].filter((g): g is Gezeigt => !!g);
  const wartendeText = wartende
    .map((g) => (sprache === "en" ? `"${name(g, sprache)}"` : `„${name(g, sprache)}“`))
    .join(uebersetze(sprache, " und ", " and "));
  const hinweisZeile = wartet && wartende.length > 0 && (
    <div className="buehne-hinweis klein" role="status">
      <span>
        {sprache === "en"
          ? `The tutor wants to show you ${wartendeText}.`
          : `Der Tutor will dir ${wartendeText} zeigen.`}
      </span>
      {wartet.hinweis && <span className="gedaempft">{wartet.hinweis}</span>}
      <button onClick={zeigeWartend}>
        {uebersetze(sprache, "Zeigen", "Show")} <kbd>Alt+Z</kbd>
      </button>
      <button className="verweis" onClick={() => setWartet(null)}>
        {uebersetze(sprache, "Später", "Later")} <kbd>Esc</kbd>
      </button>
    </div>
  );

  /** One side of the window: its header, its content and the history of its side. */
  function fenster(seite: Seite, g: Gezeigt, s: Stelle, ref: typeof buehneRef, oben: boolean) {
    const Anzeige = ANZEIGEN[g.art] as (p: AnzeigeProps<Art>) => ReactNode;
    const zu = () => schliessen(seite);
    return (
      // tabIndex: a click anywhere in the window keeps the focus, and with it the keys, there.
      <div className={seite === "links" ? "buehne buehne-links" : "buehne"} ref={ref} tabIndex={-1} onKeyDown={onTaste}>
        <section
          className="applet-buehne tutor-fenster"
          aria-label={
            seite === "links"
              ? uebersetze(sprache, "Tutor-Fenster links", "Tutor window left")
              : uebersetze(sprache, "Tutor-Fenster", "Tutor window")
          }
        >
          <header className="applet-buehne-kopf">
            {/* No "Tutor-Fenster" line above: the tab says it already, the board gets the room (UI-KLEIN V9). */}
            <h2>{name(g, sprache)}</h2>
            {/* The note and the switch once, in the header of the window on the right if there is one. */}
            {oben && hinweisZeile}
            <div className="applet-buehne-knoepfe">
              {oben && (
                <button
                  aria-expanded={verlaufOffen}
                  title={uebersetze(sprache, "Was der Tutor heute gezeigt hat", "What the tutor showed today")}
                  onClick={() => {
                    schreib(VERLAUF_KEY, verlaufOffen ? "zu" : "offen");
                    setVerlaufOffen(!verlaufOffen);
                  }}
                >
                  {uebersetze(sprache, "Verlauf", "History")}
                </button>
              )}
              {/* A tafel alone fills the area, and the pair stands side by side anyway: the switch
                  would change nothing visible, only his stored choice (0.6.4; L9, #1109). */}
              {oben && g.art !== "lektion" && !paar && (g.art !== "tafel" || !!links) && (
                <button
                  aria-pressed={geteilt}
                  title={uebersetze(
                    sprache,
                    "Tutor-Fenster neben der Ansicht statt darüber",
                    "Tutor window beside the view instead of over it",
                  )}
                  onClick={() => setGeteilt(!geteilt)}
                >
                  {uebersetze(sprache, "Nebeneinander", "Side by side")}
                </button>
              )}
              {/* In a lesson Esc belongs to the player first (skip, logged), so no key is promised. */}
              <button onClick={zu}>
                {uebersetze(sprache, "Schließen", "Close")}
                {g.art !== "lektion" && <kbd>Esc</kbd>}
              </button>
            </div>
          </header>
          <div className="tutor-fenster-rumpf">
            {/* Clicks and keys in a PDF or a tafel are reading, not work: they do not hold back the tutor (`vorrang.ts`). */}
            <div className="applet-buehne-flaeche" data-ruhig={g.art === "pdf" || g.art === "tafel" ? "" : undefined}>
              {fehler[seite] && <p className="fehler">{fehler[seite]}</p>}
              <Anzeige key={g.nr} g={g} frisch={s.frisch} api={api} seite={seite} onFehler={(f) => setFehler((alt) => ({ ...alt, [seite]: f }))} onSchliessen={zu} />
            </div>
            {/* One history for both sides, in the window that has the header buttons. */}
            {oben && verlaufOffen && (
              <nav className="tutor-verlauf klein" aria-label={uebersetze(sprache, "Verlauf dieser Stunde", "History of this session")}>
                <ol>
                  {verlaufZeilen(verlauf, seiteVon, [stelle?.pos, linksStelle?.pos]).map(({ pos, aktuell }) => {
                    const v = verlauf[pos];
                    const l = seiteVon(v) === "links";
                    return (
                      <li key={v.nr}>
                        {daneben && (
                          <abbr
                            className="verlauf-seite"
                            title={l ? uebersetze(sprache, "linke Seite", "left side") : uebersetze(sprache, "rechte Seite", "right side")}
                          >
                            {l ? "L" : "R"}
                          </abbr>
                        )}
                        <button className="verweis" aria-current={aktuell ? "true" : undefined} onClick={() => zeige(pos)}>
                          {name(v, sprache)}
                        </button>
                      </li>
                    );
                  })}
                </ol>
                <p className="gedaempft">
                  <kbd>Alt+↑</kbd> <kbd>Alt+↓</kbd>
                </p>
              </nav>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div
      className={daneben ? "buehne-rahmen geteilt" : "buehne-rahmen"}
      ref={rahmenRef}
      style={{ "--buehne-rechts": `${rechtsBreite}%` } as CSSProperties}
    >
      {!offen && hinweisZeile}
      {!lektionRechts && (
        <div className="buehne-inhalt" hidden={(!!gezeigt && !daneben) || !!links}>
          {children}
        </div>
      )}
      {links && linksStelle && fenster("links", links, linksStelle, linksRef, !gezeigt)}
      {daneben && (
        <div
          className="buehne-ziehgriff"
          ref={griffRef}
          aria-label={uebersetze(sprache, "Breite der beiden Seiten anpassen", "Resize both sides")}
          title={uebersetze(sprache, "Ziehen, Doppelklick: halbe-halbe", "Drag, double-click: 50/50")}
          {...griff}
        />
      )}
      {gezeigt && stelle && fenster("rechts", gezeigt, stelle, buehneRef, true)}
    </div>
  );
}
