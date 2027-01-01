import { memo, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { convertFileSrc } from "@tauri-apps/api/core";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { vorlesungStelle } from "../api";
import { brettBildAblegen, brettKarteAnlegen, brettTonstelle, KARTE, neueId, whiteboardsListe, type BrettEreignis } from "./api";
import { gesetzt } from "./formel/umformung";
import { ZeileAntippen } from "./formel/Rechenzeile";
import { BLATT_ZEIGEN, EINHEIT, SEITEN, andockpunkt, naechsteSeite, KACHEL, KACHEL_FAHREN, KACHEL_RAND, KACHEL_ZEIGEN, KAPITEL_ZEIGEN, beschriftung, entzerre, fahre, flagge, folge as folgeBlick, huelle, istMatrixZelle, mitte, passeKachel, passeKachelUnten, rahme, rahmeGruppe, rahmenRand, rad, spitze, ueberFenster, umSkizze, umweg, zoomUm, type Kamera, type Kiste } from "./geometrie";
import type { Seite } from "../../../typen/Seite";
import { AbgehaktKontext, BrettKontext, farbe, FeldKontext, KachelPlaetze, Karte, RahmenKontext, rahmenTitel, skizzen, skizzeVon, teilEinerSkizze, Text } from "./karten";
import { dateiname, KachelLeiste, leistePlatz, mitRahmen, ueberDemNamen } from "./KachelLeiste";
import { Platzhalter } from "./kacheln/Platzhalter";
import { AM_TITEL, AufklappKontext, bezug, eigenerText, gezogen, griffe, groesseNeu, KamSkalaKontext, kennung, NotizKachelKontext, SCHIEBBAR, sichtbar, verschoben, versetzt, type Box } from "./stand";
import { kistenDerKarte, mindmap, zugeklappt } from "./abschluss";
import { abspiel, aktuelleAufgabeNr, kapitelKacheln, lektionFenster, plan, type KapitelSprung } from "./lektion";
import { aufgedeckte, inTauschReihe } from "./gang";
import { meldeBrettStand } from "./stift-bild";
import { hilfe1Paare, uebungAngaben } from "./uebung";
import { meldeKisten } from "../buehne/zustand";
import { obersterDialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { Steckplatz } from "../design/steckplatz";
import { SymbolBild } from "../design/SymbolBild";
import { useNavigation } from "../layout/navigation";
import { istAltGr, istImeKomposition, istTextfeld } from "../layout/tastatur";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { legeVor } from "../tutor/anfrage";
import { bilderAusAblage, holeAnhaenge, tauriBildLesen } from "../feedback/bilder";
import { ladeBild, ohnePrefix } from "../feedback/screenshot";
import { tempo } from "./tempo";
import { beobachteWeg, istFern, istUeberblick, wegPlaetze } from "./fern";
import { signal } from "./felder";
import { PDF_ABWURF, type PdfAbwurf } from "./pdf-leiste";
import { ausweichen, platzMachen } from "./ausweichen";
import { BILD, cortexDateien, dateiKachel, einrasten, GRUPPE, gruppeLegen, istGruppe, istVorbereitetesBlatt, kachelDatei, lesbareDateien, mitglieder, titelNeu, WEB_ABWURF, webAusschnitt, webKachel, type GruppeEl, type WebAbwurf } from "./flaeche";
import { FlaechenMenue, type Inhalt } from "./FlaechenMenue";
import { WebEingabe } from "./WebEingabe";
import { sammleVorhandeneLinks } from "./webSuche";
import { linkOeffnen } from "../link/oeffnen";
import { DATEIEN_GEAENDERT, explorerApi } from "../explorer/api";
import { oeffneInDateien } from "../explorer/oeffnen";
import type { Datei } from "../../../typen/Datei";
import { ausschnitt, ausschnittGroesse, bild, eigeneFormel, faerbe, gegenteil, gegenteilAlle, gezeigteStelle, strich, textNeu, verbindungsPfad, verbindungsText, werkzeug, type StrichTon } from "./werkzeug";
import {
  abonniereHandballen,
  coalescedEvents,
  extractWorldPoints,
  handballenStand,
  hasVariablePressure,
  hitTestStrokes,
  isStylusEraser,
  meldeStiftErkannt,
  nurStiftTooltip,
  setzeNurStift,
  shouldIgnoreDrawingPointer,
  smoothPressureSegments,
  smoothSvgPath,
  strokeBoardWidth,
  verlaufKuerzel,
  zeigerWerkzeug,
  type StiftPunkt,
} from "./stift";
import { vorlesungAufnahme } from "../vorlesung/aufnahme";
import { spieleStelle, type Lauf, type SpielerBauer } from "../vorlesung/stelle";
import { BRETT_GELEERT } from "./leeren";
import { AbdeckEbene, AbdeckLeiste, useAbdeckModus } from "./abdecken/AbdeckModus";
import { CoachEinstellungsMenue } from "../schreiben/CoachZeile";
import { STANDARD_OVERSCAN_PX, ermittleSichtbareKacheln, type KachelGeometrie, type ViewportGroesse } from "./steuerung/viewportCulling";
import { pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { splitAnsicht } from "./splitAnsicht";
import { SplitArbeitsSpalte, SplitTheoriePin } from "./SplitArbeitsSpalte";
import { UnterbrettLeiste } from "./UnterbrettLeiste";
import { filtereUnterbrettElemente, unterbrettAnsicht } from "./unterbrettAnsicht";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Stelle } from "../../../typen/Stelle";
import "./brett.css";
import "./ebene.css";
import "./felder.css";
import "./split-ansicht.css";

/** Idle delay before wheel pan/zoom syncs React state (`--kam-k`, `.fern`, overlays; 0.9, WBA1). */
const KAM_SYNC_MS = 120;
/** Suppress delayed `contextmenu` right after pen side-button erasing, without blocking normal pen menus. */
const TEMP_RADIERER_KONTEXT_MS = 500;

/** Dot grid spacing and phase for camera `k`: shared between render and live DOM-ref updates. */
function rasterStil(k: Kamera) {
  let abstand = 40 * k.k;
  while (abstand < 16) abstand *= 4;
  const phase = (v: number) => (((v % abstand) + abstand) % abstand) - abstand;
  return { abstand, x: phase(k.x), y: phase(k.y) };
}

/** What of the tutor window covers the board from above: the open card, the floating bar, a question in the bar. */
const FENSTER = ".hans-unten > .hans-karte, .hans-unten > .hans-leiste, .hans-rechts > .chat-frage, .hans-rechts > .frage-offen";
/** A question in the tutor window: it asks about the block, so the block stays whole above it (test Z1d, E1); Feynman is large on purpose. */
const FRAGE = ".hans-rechts > .chat-frage, .hans-rechts > .frage-offen:not(.frage-feynman)";

/** Content signature of a tutor tile ignoring user-editable geometry/colour so dragging or recolouring never steals camera focus. */
export function tutorInhaltSignatur(el: BrettLiegend): string {
  const { x: _x, y: _y, b: _b, h: _h, farbe: _f, ...rest } = el as Record<string, unknown>;
  return JSON.stringify(rest);
}

/** What he draws right now, in world pixels: a pen stroke, the circle of "Zeigen", the line of "Verbinden". */
// `vonSeite`: the point of the start tile the arrow was drawn from (VA2), kept in the log as `von_seite`.
type Spur = { art: "stift" | "zeigen" | "verbinden"; zeiger: number; punkte: [number, number][]; stiftPunkte?: StiftPunkt[]; zeigerArt?: string; von?: string; vonSeite?: Seite; ziel?: string; rand?: boolean; fertig?: boolean; ton?: StrichTon };
type LiveStiftHandle = { aktualisiere: (s: Spur | null) => void };
const SVG_NS = "http://www.w3.org/2000/svg";

/** Imperative live pen overlay: updates its own `<svg>` paths without re-rendering `BrettFlaeche` on pointermove. */
const LiveStiftSpur = memo(function LiveStiftSpur({
  handleRef,
  spurRef,
}: {
  handleRef: { current: LiveStiftHandle | null };
  spurRef: { current: Spur | null };
}) {
  const [aktiv, setAktiv] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const zeichne = useCallback((s: Spur | null) => {
    const svg = svgRef.current;
    if (!svg) return;
    if (!s || s.art !== "stift") {
      svg.replaceChildren();
      return;
    }
    const segmente =
      s.stiftPunkte && hasVariablePressure(s.stiftPunkte, s.zeigerArt)
        ? smoothPressureSegments(s.stiftPunkte, s.zeigerArt, 2)
        : [{ d: smoothSvgPath(s.punkte), width: 2 }];
    while (svg.childElementCount > segmente.length) {
      svg.lastElementChild?.remove();
    }
    for (let i = 0; i < segmente.length; i++) {
      let path = svg.children[i] as SVGPathElement | undefined;
      if (!path) {
        path = document.createElementNS(SVG_NS, "path");
        svg.appendChild(path);
      }
      path.setAttribute("d", segmente[i].d);
      path.setAttribute("stroke-width", String(segmente[i].width));
    }
  }, []);

  handleRef.current = {
    aktualisiere(s) {
      if (s?.art !== "stift") {
        zeichne(null);
        setAktiv(false);
        return;
      }
      if (svgRef.current) {
        zeichne(s);
      } else {
        setAktiv(true);
      }
    },
  };

  useLayoutEffect(() => {
    if (aktiv) zeichne(spurRef.current);
  }, [aktiv, zeichne, spurRef]);

  if (!aktiv) return null;
  return <svg ref={svgRef} className="brett-spur stift" aria-hidden="true" />;
});
const echterSpieler: SpielerBauer = (url) => new Audio(url);
/** Tap tolerance around a time-linked stroke in world pixels (matches `.brett-strich-griff`). */
const TON_TAP_RADIUS_PX = 14;
const ANSCHLUSS_SEITEN: Seite[] = ["oben", "rechts", "unten", "links"];
/** Screen pixels around a docking point within which letting go docks the arrow there. */
const DOCK_RADIUS = 28;
const VERBINDUNGS_KACHELN = new Set([...KACHEL, "notiz", "brett", "web"]);
const anschluesse = ({ x, y, b, h }: Kiste): [number, number][] =>
  [[x + b / 2, y], [x + b, y + h / 2], [x + b / 2, y + h], [x, y + h / 2]];
/** WebKit throws `NotFoundError` when `setPointerCapture` is called on a synthetic or ended pointer. */
function fangeZeiger(el: Element | null | undefined, pointerId: number): void {
  try {
    el?.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic or cancelled pointers carry no active OS capture.
  }
}

/** Where grip `s` lies on box `k`, `t` world pixels thick: a corner square, or the edge between two corners. */
const griffLage = (s: string, k: Kiste, t: number) => {
  const [left, width] = s.includes("w") ? [k.x - t / 2, t] : s.includes("e") ? [k.x + k.b - t / 2, t] : [k.x + t / 2, k.b - t];
  const [top, height] = s.includes("n") ? [k.y - t / 2, t] : s.includes("s") ? [k.y + k.h - t / 2, t] : [k.y + t / 2, k.h - t];
  return { left, top, width, height, cursor: `${s}-resize` };
};

/**
 * The board surface: elements at their fixed places on a plane, seen through a camera (a CSS
 * transform). Dragging and the wheel pan, Ctrl+wheel and pinch zoom around the pointer, `0` shows everything, `Z` the
 * current step. Only the surface: the state comes computed from the core (B1, B3), nothing here
 * reads a log. `dazu` draws on top of the elements, in world pixels, from their measured boxes: it
 * lies in the layer above the tiles (`.brett-ebene`, 0.7, G3), with the slots `kachel` (top right
 * corner of every tile) and `ebene` (`design/steckplatz.tsx`).
 * On the page "Tutor" the view controls stand in the head top left (`.wb-kopf-ansicht`), not at the bottom.
 * With `aendern` he writes himself (B7): a double click on the empty plane lays a text, dragging
 * an element moves it, one `brett_aendere` on release.
 * `blick` is where the tutor is (A2): the view glides there with each of his steps, until he moves
 * it himself; then it stays his, and "Zum Tutor" goes back.
 * His tools (A4, `werkzeug.ts`): with `aendern` the taken tool decides what the pointer does: pen,
 * text, formula, connect, eraser; "Zeigen" circles a place and hands it to `zeigen`.
 */
/** What may lie over tiles: his handwriting, his own texts and the signs drawn between them. */
const FREI_LIEGEND = new Set(["strich", "pfeil", "pfad"]);
const liegtFrei = (el: BrettLiegend) => FREI_LIEGEND.has(el.art) || (el.art === "text" && el.wer === "ich");

/** Maps a board element to world-px bounds for viewport culling (prefers live DOM box when measured). */
function elementGeometrie(el: BrettLiegend, kiste?: Kiste): KachelGeometrie {
  if (kiste && kiste.b > 0 && kiste.h > 0) {
    return { id: el.id, x: kiste.x, y: kiste.y, breite: kiste.b, hoehe: kiste.h };
  }
  if (el.art === "pfeil") {
    const x0 = Math.min(el.von[0], el.nach[0]) * EINHEIT;
    const y0 = Math.min(el.von[1], el.nach[1]) * EINHEIT;
    const x1 = Math.max(el.von[0], el.nach[0]) * EINHEIT;
    const y1 = Math.max(el.von[1], el.nach[1]) * EINHEIT;
    return { id: el.id, x: x0, y: y0, breite: x1 - x0, hoehe: y1 - y0 };
  }
  if (el.art === "strich") {
    if (el.punkte.length === 0) {
      return { id: el.id, x: Number.NaN, y: Number.NaN, breite: Number.NaN, hoehe: Number.NaN };
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [px, py] of el.punkte) {
      if (px < x0) x0 = px;
      if (py < y0) y0 = py;
      if (px > x1) x1 = px;
      if (py > y1) y1 = py;
    }
    return { id: el.id, x: x0 * EINHEIT, y: y0 * EINHEIT, breite: (x1 - x0) * EINHEIT, hoehe: (y1 - y0) * EINHEIT };
  }
  const b = "b" in el && typeof el.b === "number" ? el.b * EINHEIT : 300;
  const h = "h" in el && typeof el.h === "number" ? el.h * EINHEIT : 100;
  return { id: el.id, x: el.x * EINHEIT, y: el.y * EINHEIT, breite: b, hoehe: h };
}

/** Compares two measured tile-box maps by value so unchanged measurements skip downstream renders (#3116). */
function gleicheKisten(a: Map<string, Kiste>, b: Map<string, Kiste>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, k] of b) {
    const alt = a.get(id);
    if (!alt || alt.x !== k.x || alt.y !== k.y || alt.b !== k.b || alt.h !== k.h) return false;
  }
  return true;
}

/**
 * Frames a solution sheet (`loesungsblatt`) to the visible whiteboard width left of the tutor column (#2780),
 * capping zoom at 100 % for an active A4 writing sheet (#2760) while keeping top/bottom sheet alignment (AT1673).
 */
export function kameraFuerBlatt(el: { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] }, k?: HTMLElement) {
  const maxK = k?.dataset.stiftAktiv === "true" ? 1 : undefined;
  return istVorbereitetesBlatt(el, k)
    ? (kiste: Kiste, b: number, h: number) => passeKachel(kiste, b, h, KACHEL_RAND, maxK)
    : (kiste: Kiste, b: number, h: number) => passeKachelUnten(kiste, b, h, KACHEL_RAND, maxK);
}

export function BrettFlaeche({
  stand,
  schritt,
  dazu,
  aendern: aendernVon,
  leiste,
  blick,
  zeigen,
  ganz,
  teile,
  spieler = echterSpieler,
}: {
  /** The part of its block each tile showed (`teileDerKacheln`): a note's title. */
  teile?: ReadonlyMap<string, string>;
  /** Audio player factory for time-linked strokes (injectable in tests). */
  spieler?: SpielerBauer;
  /** He circled this place with "Zeigen". */
  zeigen?: (stelle: Stelle) => void;
  stand: BrettStand;
  schritt?: number;
  dazu?: (kisten: Map<string, Kiste>) => ReactNode;
  aendern?: (e: BrettEreignis) => Promise<unknown>;
  /** A bar of its own at the bottom, in one row with the view controls. */
  leiste?: ReactNode;
  /** The tile the tutor is at, and a name that changes with each of his steps; `mit` are the
   * tiles its signs point at, `gruppe` the tiles of its block (overall view 0.6, finding 2). */
  blick?: { id: string; schritt: string; mit?: string[]; gruppe?: string[] };
  /** The whole state while a block plays only part of it: a calculation keeps room for all its lines. */
  ganz?: BrettStand;
}) {
  const { geheZu } = useNavigation();
  const oeffneKachelDatei = useCallback(
    (ziel: string) => {
      void kachelDatei(ziel)
        .then((gefunden) => {
          if (!gefunden?.[1].da) return;
          oeffneInDateien(gefunden[0], gefunden[1].kennung);
          geheZu("dateien");
        })
        .catch(() => {});
    },
    [geheZu],
  );
  // Cards and tiles drawn before the core persisted them (#2439): shown at once, gone once the state has them or saving failed.
  const [wartend, setWartend] = useState<BrettLiegend[]>([]);
  const standIdRef = useRef(stand.id);
  standIdRef.current = stand.id;
  const gezeigt = useMemo(() => {
    const offen = wartend.filter((w) => !stand.elemente.some((e) => e.id === w.id));
    return offen.length ? { ...stand, elemente: [...stand.elemente, ...offen] } : stand;
  }, [stand, wartend]);
  const { elemente: rohElemente, verbindungen, fremde } = useMemo(() => sichtbar(gezeigt, schritt), [gezeigt, schritt]);
  // "Nur Leseansicht" (0.8.9, A6, point 33): only the view's; he neither moves nor writes while it is on.
  const [nurLesen, setNurLesen] = useState(false);
  const aendern = nurLesen ? undefined : aendernVon;
  const planStand = useSyncExternalStore(plan.abonniere, () => plan.stand(stand.id));
  const istUebung = !!planStand && planStand.ablauf === "uebung" && !planStand.fertig;
  const gangAufgedeckt = useMemo(
    () => aufgedeckte(planStand?.ablauf === "lektion" ? planStand.schritte : []),
    [planStand],
  );
  // Hilfe 1 laid as separate Gegeben + Gesucht tiles merges into one tile in the help colour (0.8, F5, point 2).
  const hilfe1 = useMemo(() => (istUebung ? hilfe1Paare(rohElemente) : { koepfe: new Map<string, string>(), verschluckt: new Map<string, string>() }), [istUebung, rohElemente]);
  const elemente = useMemo(
    () =>
      hilfe1.verschluckt.size === 0
        ? rohElemente
        : rohElemente
            .filter((e) => !hilfe1.verschluckt.has(e.id))
            .map((e) => (e.art === "text" && hilfe1.koepfe.has(e.id) ? { ...e, text: hilfe1.koepfe.get(e.id)! } : e)),
    [rohElemente, hilfe1],
  );
  const [sprache] = useAppSprache();
  const nurEigenes = uebersetze(
    sprache,
    "Das hat der Tutor gelegt. Radieren kannst du, was du selbst gelegt hast.",
    "The tutor placed this. You can only erase what you placed yourself.",
  );
  const split = useSyncExternalStore(splitAnsicht.abonniere, splitAnsicht.zustand);
  const splitAktiv = split.modus === "split";
  const unterbrett = useSyncExternalStore(unterbrettAnsicht.abonniere, unterbrettAnsicht.zustand);
  const aktivePinId =
    split.angepinnteTheorieId &&
    (!split.angepinnteTheorieBrett || split.angepinnteTheorieBrett === stand.id)
      ? split.angepinnteTheorieId
      : null;
  const aktivAufgabeId =
    unterbrett.brettId === stand.id &&
    unterbrett.aufgabeId &&
    elemente.some((el) => el.id === unterbrett.aufgabeId)
      ? unterbrett.aufgabeId
      : null;
  const hatAufgaben = useMemo(() => elemente.some((el) => el.art === "loesungsblatt"), [elemente]);
  const anzeigeElemente = useMemo(
    () => filtereUnterbrettElemente(elemente, aktivAufgabeId, planStand, aktivePinId),
    [elemente, aktivAufgabeId, planStand, aktivePinId],
  );
  const abdecken = useAbdeckModus(stand.id, elemente);
  // Matrix-Raster `aufdecken: true` tiles stay blurred until tapped (0.9, WBB1).
  const [aufgedecktZellen, setAufgedecktZellen] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => setAufgedecktZellen(new Set()), [stand.id]);
  const raum = useRef<HTMLDivElement>(null);
  const welt = useRef<HTMLDivElement>(null);
  const rasterRef = useRef<HTMLDivElement>(null);
  const zoomTextRef = useRef<HTMLSpanElement>(null);
  const unten = useRef<HTMLDivElement>(null);
  // The head of the page "Tutor" takes the view controls (0.7, G3) and stylus bar (Karte 3073); it is there before any board mounts.
  const [imKopf, setImKopf] = useState<Element | null>(null);
  const [imKopfRechts, setImKopfRechts] = useState<Element | null>(null);
  useLayoutEffect(() => {
    const wb = raum.current?.closest(".tutor-whiteboard");
    setImKopf(wb?.querySelector(".wb-kopf-ansicht") ?? null);
    setImKopfRechts(wb?.querySelector(".wb-kopf-rechts") ?? null);
  }, []);
  // Viewport size of `.brett-raum` for culling (#2674): starts at 0x0 so first render and jsdom tests fail open.
  const [viewport, setViewport] = useState<ViewportGroesse>({ breite: 0, hoehe: 0 });
  const [fokusKachelId, setFokusKachelId] = useState<string | null>(null);
  const raumRectRef = useRef<DOMRect | null>(null);
  type LeisteGrenzen = { minOben: number; maxUnten: number; minLinks: number; maxRechts: number };
  const leisteGrenzenCacheRef = useRef<LeisteGrenzen | null>(null);
  const leisteElRef = useRef<HTMLElement | null>(null);
  const letzterZoomTextRef = useRef<string | null>(null);
  const kamRafRef = useRef<number | null>(null);
  useLayoutEffect(() => {
    const r = raum.current;
    if (!r) return;
    const aktualisiere = (breite: number, hoehe: number) => {
      setViewport((alt) => (alt.breite === breite && alt.hoehe === hoehe ? alt : { breite, hoehe }));
    };
    const aktualisiereGeometrie = () => {
      raumRectRef.current = r.getBoundingClientRect();
      leisteGrenzenCacheRef.current = leisteGrenzenRef.current();
    };
    aktualisiere(r.clientWidth, r.clientHeight);
    aktualisiereGeometrie();
    const beiResize = () => {
      aktualisiere(r.clientWidth, r.clientHeight);
      aktualisiereGeometrie();
    };
    window.addEventListener("resize", beiResize);
    if (typeof ResizeObserver === "undefined") {
      return () => window.removeEventListener("resize", beiResize);
    }
    const beobachter = new ResizeObserver((eintraege) => {
      const eintrag = eintraege[eintraege.length - 1];
      const breite = r.clientWidth || eintrag?.contentRect.width || 0;
      const hoehe = r.clientHeight || eintrag?.contentRect.height || 0;
      aktualisiere(breite, hoehe);
      aktualisiereGeometrie();
    });
    beobachter.observe(r);
    return () => {
      window.removeEventListener("resize", beiResize);
      beobachter.disconnect();
    };
  }, []);
  const [kam, setKam] = useState<Kamera>({ x: 0, y: 0, k: 1 });
  const kamRef = useRef<Kamera>(kam);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menueRef = useRef<{ links: number; oben: number; welt: [number, number]; inhalt: Inhalt } | null>(null);
  type LeisteInfo =
    | { art: "kachel"; el: BrettLiegend; x: number; linksWelt: number; rechtsWelt: number; obenWelt: number; untenWelt: number; kopfWeltH: number }
    | { art: "verbindung"; x: number; obenWelt: number };
  const leisteInfoRef = useRef<LeisteInfo | null>(null);
  const leisteGrenzenRef = useRef<() => LeisteGrenzen>(() => ({ minOben: 0, maxUnten: 600, minLinks: 0, maxRechts: 800 }));
  const berechneLeisteStil = (info: LeisteInfo, k: Kamera, grenzen: LeisteGrenzen) => {
    const links = info.x * k.k + k.x;
    if (info.art === "verbindung") {
      const oben = info.obenWelt * k.k + k.y;
      return { links, ...leistePlatz({ links, oben, kachelOben: oben, kachelUnten: oben, ...grenzen }) };
    }
    const kachelLinks = info.linksWelt * k.k + k.x;
    const kachelRechts = info.rechtsWelt * k.k + k.x;
    const kachelOben = info.obenWelt * k.k + k.y;
    const kachelUnten = info.untenWelt * k.k + k.y;
    const lift = Math.max(ueberDemNamen(info.el, k.k), info.kopfWeltH > 0 ? info.kopfWeltH * k.k : 0);
    const lage = leistePlatz({
      links,
      oben: kachelOben - lift,
      kachelLinks,
      kachelRechts,
      kachelOben,
      kachelUnten,
      ...grenzen,
    });
    return { ...lage, links: lage.links ?? links };
  };
  const [gleitet, setGleitet] = useState(false);
  const [kisten, setKisten] = useState<Map<string, Kiste>>(new Map());
  const gerahmt = useRef<string | null>(null);
  const wartetBlatt = useRef<string | null>(null);
  const gefahren = useRef(schritt);
  const geblickt = useRef<string | null>(null);
  const letzterBlock = useRef<string | null>(null);
  // A ref for the measuring below, a state for the button.
  const folgt = useRef(true);
  const [folgend, setFolgend] = useState(true);
  const folgendJetzt = useRef(true);
  // Parked on the solution sheet by „Zurück zum Blatt“, not by him: the tutor's next block takes the view again.
  const amBlatt = useRef(false);
  // The chapter the lesson jumped to: the tutor is there until his next block or tile, so „Zum Tutor“ leads there.
  const kapitel = useRef<string[]>([]);
  // A jump to a chapter whose tile is only being laid: the view goes there once it is measured.
  const sprungOffen = useRef<KapitelSprung | null>(null);
  const folge = (an: boolean) => {
    sprungOffen.current = null;
    folgt.current = an;
    // Not on every wheel event: a pan must not render.
    if (folgendJetzt.current !== an) setFolgend((folgendJetzt.current = an));
    amBlatt.current = false;
  };

  // Update only the composited transforms and zoom label via DOM refs while panning/zooming (0.9, WBA1):
  // skips React re-renders and avoids recalculating `--kam-k` / `.fern` across 4000+ DOM nodes per frame.
  const wendeKamAn = useCallback((k: Kamera, gleitend = false) => {
    const w = welt.current;
    if (w) {
      w.classList.toggle("gleitet", gleitend);
      w.style.transform = `translate(${k.x}px, ${k.y}px) scale(${k.k})`;
    }
    const r = rasterRef.current;
    if (r) {
      const { abstand, x, y } = rasterStil(k);
      r.style.backgroundSize = `${abstand}px ${abstand}px`;
      r.style.transform = `translate(${x}px, ${y}px)`;
    }
    const z = zoomTextRef.current;
    if (z) {
      const text = `${Math.round(k.k * 100)} %`;
      if (letzterZoomTextRef.current !== text) {
        letzterZoomTextRef.current = text;
        if (z.textContent !== text) z.textContent = text;
      }
    }
    // Keep the floating tile bar glued to its tile during ref-only pan/zoom frames (#2601) without DOM/layout reads.
    const info = leisteInfoRef.current;
    const bar = info ? leisteElRef.current : null;
    if (info && bar) {
      const grenzen = leisteGrenzenCacheRef.current ?? (leisteGrenzenCacheRef.current = leisteGrenzenRef.current());
      const lage = berechneLeisteStil(info, k, grenzen);
      bar.style.left = `${lage.links}px`;
      bar.style.top = `${lage.oben}px`;
      bar.classList.toggle("unterhalb", lage.seite === "unten");
      bar.classList.toggle("rechts", lage.seite === "rechts");
      bar.classList.toggle("links", lage.seite === "links");
      bar.dataset.seite = lage.seite;
    }
  }, []);

  const planeKamAn = useCallback(() => {
    if (kamRafRef.current !== null) return;
    kamRafRef.current = requestAnimationFrame(() => {
      kamRafRef.current = null;
      wendeKamAn(kamRef.current);
    });
  }, [wendeKamAn]);

  const syncKam = useCallback(() => {
    if (syncTimer.current !== null) {
      clearTimeout(syncTimer.current);
      syncTimer.current = null;
    }
    if (kamRafRef.current !== null) {
      cancelAnimationFrame(kamRafRef.current);
      kamRafRef.current = null;
      wendeKamAn(kamRef.current);
    }
    const k = kamRef.current;
    setGleitet(false);
    setKam((alt) => (alt.x === k.x && alt.y === k.y && alt.k === k.k ? alt : k));
  }, [wendeKamAn]);

  const bewegeKam = useCallback(
    (neu: Kamera | ((k: Kamera) => Kamera), verzoegert = false) => {
      if (syncTimer.current !== null) {
        clearTimeout(syncTimer.current);
        syncTimer.current = null;
      }
      if (menueRef.current) setMenue(null);
      const naechste = typeof neu === "function" ? neu(kamRef.current) : neu;
      kamRef.current = naechste;
      planeKamAn();
      if (verzoegert) syncTimer.current = setTimeout(syncKam, KAM_SYNC_MS);
    },
    [planeKamAn, syncKam],
  );

  useEffect(
    () => () => {
      if (syncTimer.current !== null) clearTimeout(syncTimer.current);
      if (kamRafRef.current !== null) {
        cancelAnimationFrame(kamRafRef.current);
        kamRafRef.current = null;
      }
    },
    [],
  );

  // No `will-change` toggling while moving (audit 0.6, finding 1): each switch repainted the whole
  // board (about 240 ms in WebKitGTK), and without it panning was just as fast.
  const setze = useCallback(
    (neu: Kamera | ((k: Kamera) => Kamera), gleitend = false) => {
      if (syncTimer.current !== null) {
        clearTimeout(syncTimer.current);
        syncTimer.current = null;
      }
      if (kamRafRef.current !== null) {
        cancelAnimationFrame(kamRafRef.current);
        kamRafRef.current = null;
      }
      const naechste = typeof neu === "function" ? neu(kamRef.current) : neu;
      kamRef.current = naechste;
      // Sync DOM immediately too so returning to the previous React `kam` after a ref-pan still updates the DOM.
      wendeKamAn(naechste, gleitend);
      setGleitet(gleitend);
      setKam(naechste);
    },
    [wendeKamAn],
  );

  // The bars at the bottom lie over the board, so the camera frames only the part above them (TESTWEG-4);
  // on the page "Tutor" the floating head and the tool bar cover its top and left (overall view 0.6, finding 2).
  // Overlays inside a side-docked tutor column (.hans-seite beside the board) never cover the board surface (#1722).
  const verdecktBrett = (el: Element, r?: DOMRect): boolean => {
    const er = el.getBoundingClientRect();
    if (r && r.width > 0 && er.width > 0) return er.height > 0 && er.right > r.left + 1 && er.left < r.right - 1 && getComputedStyle(el).display !== "none";
    return !el.closest(".hans-seite");
  };
  const frageOffen = () => {
    const r = raum.current?.getBoundingClientRect();
    return !!raum.current?.closest(".tutor-whiteboard") && [...document.querySelectorAll(FRAGE)].some((e) => verdecktBrett(e, r));
  };
  const groesse = (): Kiste => {
    const r = raum.current?.getBoundingClientRect();
    const ueber = (sel: string) => raum.current?.closest(".tutor-whiteboard")?.querySelector(sel)?.getBoundingClientRect();
    const ur = unten.current?.getBoundingClientRect();
    const bedeckt = r && ur && unten.current!.childElementCount > 0 && ur.height > 0 ? r.bottom - ur.top : 0;
    // `.wb-werkzeuge` sits inside `.wb-kopf` at the top since 3. 12.; only subtract it when docked vertically on the left.
    const wb = raum.current?.closest(".tutor-whiteboard");
    const werkzeuge = ueber(".wb-werkzeuge");
    const linksWerkzeug = werkzeuge && !wb?.querySelector(".wb-kopf .wb-werkzeuge");
    let x = r && linksWerkzeug ? Math.max(0, werkzeuge.right - r.left) : 0;
    // The pinned „Angaben & Hinweis“ floats under the head: what is shown starts below it (F5, point 4).
    const y = r ? Math.max(0, Math.max(ueber(".wb-kopf")?.bottom ?? r.top, ueber(".uebung-angaben")?.bottom ?? 0) - r.top) : 0;
    const randEl = wb?.querySelector(".wb-rand");
    const rand = randEl && !randEl.querySelector(":scope > .zettel-zu") ? randEl.getBoundingClientRect() : undefined;
    let rechts = r && rand && rand.width > 0 ? Math.max(0, r.right - rand.left) : 0;
    // If an open side-docked tutor column overlaps `.brett-raum` horizontally, subtract its overlap (#2780).
    const hansSeite = r && wb ? document.querySelector<HTMLElement>(".hans-unten.hans-seite:not(.hans-spalte-zu)") : null;
    if (r && hansSeite) {
      const hr = hansSeite.getBoundingClientRect();
      if (hr.width > 0 && hr.height > 0 && hr.right > r.left + 1 && hr.left < r.right - 1) {
        if (hansSeite.classList.contains("hans-links")) x = Math.max(x, hr.right - r.left);
        else rechts = Math.max(rechts, r.right - hr.left);
      }
    }
    const raumB = r && r.width > 0 ? r.width : (raum.current?.clientWidth || 800);
    const raumH = r && r.height > 0 ? r.height : (raum.current?.clientHeight || 600);
    const frei = { x, y, b: Math.max(1, raumB - x - rechts), h: Math.max(1, raumH - Math.max(0, bedeckt) - y) };
    // The open tutor window floats over the page "Tutor" (0.7, G2): what he shows stays above it,
    // also above a question opening in it (A5; design "Fragen im Tutor-Fenster", 3.2).
    const fenster = r && raum.current?.closest(".tutor-whiteboard")
      ? [...document.querySelectorAll(FENSTER)].filter((e) => verdecktBrett(e, r)).map((e) => e.getBoundingClientRect().top)
      : [];
    return ueberFenster(frei, fenster.length && r ? Math.min(...fenster) - r.top : undefined, frageOffen());
  };

  // The „Verdeckt“ cover sits in the overlay layer: include its box in camera framing so it is never cut off by the PDF or hidden at 1000 px (0.8, F5, point 1).
  const verdecktKiste = (): Kiste | null => {
    const n = welt.current?.querySelector<HTMLElement>(".uebung-verdeckt");
    return n && n.offsetWidth > 0 ? { x: n.offsetLeft, y: n.offsetTop, b: n.offsetWidth, h: n.offsetHeight } : null;
  };

  // World-px height of `.lb-kopf` above a solution sheet (shared by camera framing and `.kachel-leiste` clearance).
  const lbKopfHoehe = (kopf: HTMLElement | undefined, box: Kiste): number => {
    const kr = kopf?.getBoundingClientRect();
    const r = kr && kopf?.parentElement?.getBoundingClientRect();
    if (!kr || !r || !(r.width > 0) || !(kr.height > 0)) return 0;
    return Math.max(0, (r.top - kr.top) * (box.b / r.width));
  };
  const lbKopfVon = (id: string): HTMLElement | undefined => {
    for (const kopf of welt.current?.querySelectorAll<HTMLElement>(":scope > .brett-loesungsblatt > .lb-kopf") ?? []) {
      if (kopf.parentElement?.dataset.id === id) return kopf;
    }
    return undefined;
  };
  const leisteGrenzen = () => {
    const frei = groesse();
    const r = raum.current?.getBoundingClientRect();
    const wz = raum.current?.closest(".tutor-whiteboard")?.querySelector(".wb-kopf .wb-werkzeuge")?.getBoundingClientRect();
    const kopfUnten = Math.max(frei.y, r && wz ? wz.bottom - r.top : 0);
    // Clear `.tutor-whiteboard .brett-raum`'s top fade mask (--s3 = 12 px) with 4 px air.
    return {
      minOben: kopfUnten > 0 ? kopfUnten + 16 : 0,
      maxUnten: frei.y + frei.h,
      minLinks: frei.x,
      maxRechts: frei.x + frei.b,
    };
  };
  leisteGrenzenRef.current = leisteGrenzen;

  const kamFuer = useCallback(
    (ids: Iterable<string> | null, k = kisten, kamera = rahme): Kamera | null => {
      const liste = ids ? [...ids] : null;
      // Include `.lb-kopf` (style picker + PDF button above the sheet) only when framing, not in tile bounds.
      const koepfe = new Map<string, HTMLElement>();
      for (const kopf of welt.current?.querySelectorAll<HTMLElement>(":scope > .brett-loesungsblatt > .lb-kopf") ?? []) {
        const id = kopf.parentElement?.dataset.id;
        if (id) koepfe.set(id, kopf);
      }
      const mitKopf = (id: string, box: Kiste): Kiste => {
        const ueber = lbKopfHoehe(koepfe.get(id), box);
        return ueber > 0 ? { ...box, y: box.y - ueber, h: box.h + ueber } : box;
      };
      const auswahl = liste
        ? liste.flatMap((id) => {
            const box = k.get(id) ?? (k === kisten ? gemessen.current.get(id) : undefined);
            return box ? [mitKopf(id, box)] : [];
          })
        : [...[...k].map(([id, box]) => mitKopf(id, box)), ...(verdecktKiste() ? [verdecktKiste()!] : []), ...wegPlaetze(welt.current)];
      // Never fall back to the whole board when specific tile IDs were requested (WB2: avoids jumping far out on step change).
      const ziel = liste ? huelle(auswahl) : (huelle(auswahl) ?? huelle(k.values()));
      const frei = groesse();
      const neu = ziel && kamera(ziel, frei.b, frei.h);
      return neu ? { ...neu, x: neu.x + frei.x, y: neu.y + frei.y } : null;
    },
    [kisten],
  );
  const zeige = useCallback(
    (ids: Iterable<string> | null, gleitend = true, k = kisten, kamera = rahme) => {
      const neu = kamFuer(ids, k, kamera);
      if (neu) setze(neu, gleitend);
    },
    [kamFuer, setze],
  );

  // Where the tutor is: the middle of his block's tiles shown so far (F10), measured in `m`.
  // A sketch includes its frame and all labels laid at it (0.7, Z4-A: top frame slid under head, right label clipped).
  // `nurSchritt` („Zum Schritt“): his tile itself in the middle; the block's middle lay between two tiles (ZS1).
  // Kept until his next step, so following after „Zum Schritt“ frames the same tile, not the block (#3107).
  const nurSchrittRef = useRef(false);
  const zumBlick = (kam: Kamera, m: Map<string, Kiste>, nurSchritt = nurSchrittRef.current) => {
    if (!blick || !m.has(blick.id)) return kam;
    const teil = skizzeVon(elemente);
    const rahmen = new Map(skizzen(elemente, m).map(({ id, kiste }) => [id, umSkizze(kiste)]));
    const kisteVon = (id: string) => rahmen.get(teil.get(id) ?? id) ?? m.get(id);
    const kisten = (ids: string[], extra: Kiste[] = []) => huelle([...ids.flatMap((id) => kisteVon(id) ?? []), ...extra])!;
    const kern = [blick.id, ...(blick.mit ?? [])];
    // While the cover stands (a question is open), step and cover lie whole in view, smaller if they must (F5, point 1 at 1000 px).
    const v = verdecktKiste();
    if (v) return folgeBlick(kam, kisten(kern, [v]), kisten(kern, [v]), groesse(), 32, true);
    const frei = groesse();
    const gruppeIds = nurSchritt ? kern : [...kern, ...(blick.gruppe ?? [])];
    const gruppe = kisten(gruppeIds);
    const offen = frageOffen();
    const einzeln = new Set(gruppeIds.filter((id) => kisteVon(id)).map((id) => teil.get(id) ?? id));
    // A solution sheet targeted by `blick` must fit the visible width left of the tutor column instead of clamping to 100 % (#2780).
    const blickEl = elemente.find((e) => e.id === blick.id);
    if (einzeln.size === 1 && (blickEl?.art as string) === "loesungsblatt") {
      const box = m.get(blick.id);
      if (box) {
        const kopfH = lbKopfHoehe(lbKopfVon(blick.id), box);
        const ziel = kopfH > 0 ? { ...box, y: box.y - kopfH, h: box.h + kopfH } : box;
        const knoten = [...(welt.current?.children ?? [])].find((n) => (n as HTMLElement).dataset?.id === blick.id) as HTMLElement | undefined;
        const neu = kameraFuerBlatt(blickEl as { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] }, knoten)(ziel, frei.b, frei.h);
        const x = neu.x + frei.x, y = neu.y + frei.y;
        return neu.k === kam.k && Math.abs(x - kam.x) < 1 && Math.abs(y - kam.y) < 1 ? kam : { x, y, k: neu.k };
      }
    }
    const r = rahmenRand(frei.b, frei.h, 32);
    // Multiple tutor tiles wider than the free viewport zoom out down to 40 % instead of clipping left/right (#2475).
    if (!nurSchritt && !offen && einzeln.size > 1 && (gruppe.b + 2 * r > frei.b || gruppe.h + 2 * r > frei.h)) {
      const neu = rahmeGruppe(gruppe, frei.b, frei.h, 32, 1);
      const x = neu.x + frei.x, y = neu.y + frei.y;
      return neu.k === kam.k && Math.abs(x - kam.x) < 1 && Math.abs(y - kam.y) < 1 ? kam : { x, y, k: neu.k };
    }
    return folgeBlick(kam, kisten(kern), gruppe, frei, 32, offen);
  };

  // Remember the last tile(s) targeted by KACHEL_FAHREN or new tutor tiles so "Zum Tutor" and resize reframing keep them in view.
  const letztesFahrZiel = useRef<string[] | null>(null);
  const offenesFahrZielRef = useRef<string[] | null>(null);
  const [fahrZiel, setFahrZiel] = useState<string | null>(null);
  const fahrKisten = (ids: string[]) => (ids.every((id) => gemessen.current.has(id)) ? gemessen.current : kisten);

  // Not following: the old block still counts as where he is, and a resize would pull the view back to it.
  const zeigeKapitelJetzt = useRef(() => {});
  zeigeKapitelJetzt.current = () => {
    folge(true);
    folgt.current = false;
    amBlatt.current = true;
    letztesFahrZiel.current = [kapitel.current[0]];
    setFahrZiel(kapitel.current[0]);
    const blatt = elemente.find((e) => e.id === kapitel.current[0] && (e.art as string) === "loesungsblatt");
    const k = blatt && ([...(welt.current?.children ?? [])].find((n) => (n as HTMLElement).dataset?.id === blatt.id) as HTMLElement | undefined);
    zeige(kapitel.current, true, kisten, blatt ? kameraFuerBlatt(blatt as { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] }, k) : passeKachel);
  };

  // A tap on the slip at the edge (0.8, I1), or on a step in the lesson's bar with its tiles
  // (issue 1173): the view goes there and stays there.
  useEffect(() => {
    const hin = (e: Event) => {
      const ziel = (e as CustomEvent<string | string[]>).detail;
      const ids = typeof ziel === "string" ? [ziel] : ziel;
      folge(false);
      if (ids.length > 0 && !kamFuer(ids, fahrKisten(ids), passeKachel)) {
        offenesFahrZielRef.current = [...ids];
        return;
      }
      offenesFahrZielRef.current = null;
      zeige(ids, true, fahrKisten(ids), passeKachel);
    };
    const springe = (sprung: KapitelSprung) => {
      kapitel.current = kapitelKacheln(sprung, elemente).filter((id) => kisten.has(id));
      if (kapitel.current.length > 0) return zeigeKapitelJetzt.current();
      // Nothing there yet: the view stays until the chapter's tile or the tutor's next block comes.
      folgt.current = false;
      amBlatt.current = true;
      sprungOffen.current = sprung;
    };
    if (sprungOffen.current) springe(sprungOffen.current);
    const zumKapitel = (e: Event) => {
      const sprung = (e as CustomEvent<KapitelSprung>).detail;
      if (sprung.brett === stand.id) springe(sprung);
    };
    // NO8b / AB1: the walk of fixed tiles or „Weiter“ moves the view to the active tile(s) and keeps following the tutor.
    const fahre = (e: Event) => {
      const detail = (e as CustomEvent<string | string[] | null>).detail;
      folge(true);
      kapitel.current = [];
      if (Array.isArray(detail) && detail.length > 0) {
        letztesFahrZiel.current = [...detail];
        setFahrZiel(detail[0]);
        const k = fahrKisten(detail);
        if (!kamFuer(detail, k, passeKachel)) {
          offenesFahrZielRef.current = [...detail];
          return;
        }
        offenesFahrZielRef.current = null;
        return zeige(detail, true, k, passeKachel);
      }
      if (typeof detail === "string" && detail) {
        letztesFahrZiel.current = [detail];
        setFahrZiel(detail);
        const k = fahrKisten([detail]);
        if (!kamFuer([detail], k, passeKachel)) {
          offenesFahrZielRef.current = [detail];
          return;
        }
        offenesFahrZielRef.current = null;
        return zeige([detail], true, k, passeKachel);
      }
      if (blick?.id && (kisten.has(blick.id) || gemessen.current.has(blick.id))) {
        const m = gemessen.current.has(blick.id) ? gemessen.current : kisten;
        nurSchrittRef.current = true;
        return setze((kam) => zumBlickJetzt.current(kam, m), true);
      }
      const gespielt = abspiel.tafel(stand.id);
      const kachel = gespielt ? elemente.find((x) => x.art === "tafel" && x.ziel === gespielt) : undefined;
      if (kachel) {
        letztesFahrZiel.current = [kachel.id];
        setFahrZiel(kachel.id);
        zeige([kachel.id], true, fahrKisten([kachel.id]), passeKachel);
      }
    };
    document.addEventListener(KACHEL_ZEIGEN, hin);
    document.addEventListener(KACHEL_FAHREN, fahre);
    document.addEventListener(KAPITEL_ZEIGEN, zumKapitel);
    return () => {
      document.removeEventListener(KACHEL_ZEIGEN, hin);
      document.removeEventListener(KACHEL_FAHREN, fahre);
      document.removeEventListener(KAPITEL_ZEIGEN, zumKapitel);
    };
  }, [zeige, kamFuer, kisten, blick?.id, elemente, stand.id, setze]);

  // Back from an explanation beside the sheet (0.8.21, A2b, test point 11) or when lines uncover (#1715): frame that sheet.
  useEffect(() => {
    const zurueck = (e: Event) => {
      const ziel = (e as CustomEvent<string | null | undefined>).detail;
      const nr = aktuelleAufgabeNr(plan.stand(stand.id));
      const blaetter = elemente.filter((x) => (x.art as string) === "loesungsblatt");
      const blatt =
        (typeof ziel === "string" ? blaetter.find((x) => x.id === ziel) : undefined) ??
        (nr ? blaetter.find((x) => (x as { aufgabe?: string }).aufgabe === nr) : undefined) ??
        blaetter[0];
      if (!blatt) return;
      folge(false);
      amBlatt.current = true;
      const k = [...(welt.current?.children ?? [])].find((n) => (n as HTMLElement).dataset?.id === blatt.id) as HTMLElement | undefined;
      zeige([blatt.id], true, kisten, kameraFuerBlatt(blatt as { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] }, k));
    };
    document.addEventListener(BLATT_ZEIGEN, zurueck);
    return () => document.removeEventListener(BLATT_ZEIGEN, zurueck);
  }, [zeige, elemente, kisten, stand.id]);

  // The tutor window opens, closes or grows: the view moves where he is out from under it, unless
  // the learner looks elsewhere himself. Refs, as the observers live as long as the board.
  const gemessen = useRef<Map<string, Kiste>>(new Map());
  const gemeldet = useRef<Record<string, [number, number, number, number]>>({});
  const zumBlickJetzt = useRef(zumBlick);
  zumBlickJetzt.current = zumBlick;
  const rahmeBlattBeiResize = () => {
    const m = gemessen.current;
    if (!m.size || mindmap.zustand()?.brett === stand.id) return;
    if (blick && m.has(blick.id)) return;
    const nr = aktuelleAufgabeNr(plan.stand(stand.id));
    const blaetter = elemente.filter((e) => (e.art as string) === "loesungsblatt" && m.has(e.id));
    const blatt = (nr ? blaetter.find((e) => (e as { aufgabe?: string }).aufgabe === nr) : undefined) ?? blaetter[0];
    if (!blatt) return;
    const box = m.get(blatt.id)!;
    const kopfH = lbKopfHoehe(lbKopfVon(blatt.id), box);
    const ziel = kopfH > 0 ? { ...box, y: box.y - kopfH, h: box.h + kopfH } : box;
    const frei = groesse();
    const knoten = [...(welt.current?.children ?? [])].find((n) => (n as HTMLElement).dataset?.id === blatt.id) as HTMLElement | undefined;
    const neu = kameraFuerBlatt(blatt as { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] }, knoten)(ziel, frei.b, frei.h);
    const x = neu.x + frei.x, y = neu.y + frei.y;
    const alt = kamRef.current;
    if (Math.abs(x - alt.x) < 0.5 && Math.abs(y - alt.y) < 0.5 && Math.abs(neu.k - alt.k) < 0.001) return;
    setze({ x, y, k: neu.k }, false);
  };
  const rahmeBlattJetzt = useRef(rahmeBlattBeiResize);
  rahmeBlattJetzt.current = rahmeBlattBeiResize;
  // Following a tile he went to without a block (exercise or direct brett_lege): a resize keeps that tile, not the sheet (#3107).
  const fahrZielJetzt = useRef((): boolean => false);
  fahrZielJetzt.current = () => {
    const ids = letztesFahrZiel.current;
    if (!ids || !ids.every((id) => gemessen.current.has(id))) return false;
    const neu = kamFuer(ids, gemessen.current, passeKachel);
    if (!neu) return false;
    const alt = kamRef.current;
    if (Math.abs(neu.x - alt.x) < 0.5 && Math.abs(neu.y - alt.y) < 0.5 && Math.abs(neu.k - alt.k) < 0.001) return true;
    setze(neu, false);
    return true;
  };
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const wb = raum.current?.closest(".tutor-whiteboard");
    const leiste = wb ? document.querySelector(".hans-unten") : null;
    const nach = () => {
      if (folgt.current && fahrZielJetzt.current()) return;
      if (folgt.current) setze((k) => zumBlickJetzt.current(k, gemessen.current), true);
      if (folgt.current || amBlatt.current) rahmeBlattJetzt.current();
    };
    const groesseBeobachter = leiste ? new ResizeObserver(nach) : null;
    const fenster = () => {
      if (!leiste || !groesseBeobachter) return;
      groesseBeobachter.disconnect();
      const karte = leiste.querySelector(":scope > .hans-karte");
      if (karte) groesseBeobachter.observe(karte);
      else nach();
      // A question opens in the bar itself and makes it taller.
      const bar = leiste.querySelector(":scope > .hans-leiste");
      if (bar) groesseBeobachter.observe(bar);
    };
    const kinder = leiste ? new MutationObserver(fenster) : null;
    if (leiste && kinder) {
      kinder.observe(leiste, { childList: true });
      fenster();
    }
    // The window itself got smaller or larger (test Z1b, 800 × 600) or `.wb-kopf` wrapped (#2780).
    const flaeche = new ResizeObserver(nach);
    if (raum.current) flaeche.observe(raum.current);
    const kopf = wb?.querySelector(":scope > .wb-kopf");
    if (kopf) flaeche.observe(kopf);
    return () => {
      kinder?.disconnect();
      groesseBeobachter?.disconnect();
      flaeche.disconnect();
    };
  }, [setze]);

  // The shown step alone, at reading size (BRETT-ZOOM); "Ganzes Brett" still shows all. With a
  // block it is where the tutor is, and the view follows him again (F20: it did nothing there).
  const zumSchritt = (gleitend = true, k = kisten) => {
    if (blick?.id && k.has(blick.id)) {
      folge(true);
      nurSchrittRef.current = true;
      // The same boxes the following measures with, so nothing reframes afterwards (#3107).
      const m = k === kisten && gemessen.current.has(blick.id) ? gemessen.current : k;
      return setze((kam) => zumBlick(kam, m, true), gleitend);
    }
    // A played lesson lays tafel tiles without a step: the tile Hans speaks about now, not the
    // whole board between two tiles (TA1).
    const gespielt = abspiel.tafel(stand.id);
    const kachel = gespielt ? elemente.find((e) => e.art === "tafel" && e.ziel === gespielt) : undefined;
    if (kachel && k.has(kachel.id)) return zeige([kachel.id], gleitend, k, passeKachel);
    const nr = schritt ?? Math.max(0, ...elemente.map((e) => e.schritt ?? 0));
    const imSchritt = elemente.filter((e) => e.schritt === nr).map((e) => e.id);
    if (imSchritt.length > 0) {
      const teil = skizzeVon(elemente);
      const kachelnImSchritt = new Set(
        elemente
          .filter((e) => e.schritt === nr && k.has(e.id) && (KACHEL.has(e.art) || e.art === "pfad"))
          .map((e) => teil.get(e.id) ?? e.id),
      );
      return zeige(imSchritt, gleitend, k, kachelnImSchritt.size > 1 ? rahmeGruppe : fahre);
    }
    // Custom boards without step numbers fit all visible elements into the viewport (#1761).
    if (schritt === undefined) zeige(null, gleitend, k);
  };

  // How far a tile is pushed right or down so it lies on none before it (test finding 3, `entzerre`):
  // only shown, the log keeps the tutor's place until he moves the tile himself.
  const [schub, setSchub] = useState<Map<string, [number, number]>>(new Map());
  // What the DOM shows right now; set before the measuring below runs.
  const geschoben = useRef(schub);
  useLayoutEffect(() => {
    geschoben.current = schub;
  }, [schub]);
  // Tiles with an editor unfolded on their left; their neighbours give way as long as it is open.
  const [aufgeklappt, setAufgeklappt] = useState<string[]>([]);
  const klappe = useCallback((id: string, offen: boolean) => {
    setAufgeklappt((alt) => [...alt.filter((x) => x !== id), ...(offen ? [id] : [])]);
    gleite();
  }, []);
  const amPlatz = (el: BrettLiegend) => {
    const d = schub.get(el.id);
    return d ? versetzt(el, d[0] / EINHEIT, d[1] / EINHEIT) : el;
  };

  // KaTeX fonts arrive after the first layout and change the widths: measure again then, always
  // with the current elements (a late promise per change measured an old state, audit finding 15).
  const [schriften, setSchriften] = useState(0);
  useEffect(() => {
    const f = document.fonts;
    const neu = () => setSchriften((n) => n + 1);
    f?.addEventListener?.("loadingdone", neu);
    return () => f?.removeEventListener?.("loadingdone", neu);
  }, []);
  // A tile that grows by itself (a line written out widens its calculation, test Z1b abo-13: the
  // side calculation lay on it until the next answer) is measured again too; its first report
  // after `observe` only counts when its size is not the one measured.
  const gesehen = useRef(new Map<string, [number, number]>());
  const waechstKnotenRef = useRef(new Set<HTMLElement>());
  const waechst = useMemo(
    () =>
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver((eintraege) => {
            const anders = eintraege.some(({ target: n }) => {
              const g = gesehen.current.get((n as HTMLElement).dataset.id ?? "");
              return !g || g[0] !== (n as HTMLElement).offsetWidth || g[1] !== (n as HTMLElement).offsetHeight;
            });
            if (anders) setSchriften((n) => n + 1);
          }),
    [],
  );
  useEffect(
    () => () => {
      waechst?.disconnect();
      waechstKnotenRef.current.clear();
    },
    [waechst],
  );
  // Per-element value signature so culled tiles modified by Undo/stand updates invalidate their cached box (#2674).
  const elementSignatur = useMemo(() => new Map(elemente.map((e) => [e.id, JSON.stringify(e)])), [elemente]);
  // Last pre-entzerre DOM boxes per tile so culled off-screen tiles keep their measured bounds.
  const rohKistenRef = useRef<Map<string, { k: Kiste; p: Kiste; sig: string }>>(new Map());
  const letzterMessStandRef = useRef<string | null>(null);
  const bekannteTutorRef = useRef<Map<string, string> | null>(null);
  // Sizes come from the DOM (text and formulas have no size in the contract), in world pixels.
  useLayoutEffect(() => {
    let blattLaedt: MutationObserver | undefined;
    const messen = () => {
      if (letzterMessStandRef.current !== stand.id) {
        letzterMessStandRef.current = stand.id;
        rohKistenRef.current.clear();
        bekannteTutorRef.current = null;
        offenesFahrZielRef.current = null;
      }
      const m = new Map<string, Kiste>();
      // A calculation or table still playing takes the room of all its lines, each as high as its
      // last one shown: pushing apart decides once, nothing jumps while it grows (overall view 0.6, finding 1).
      const voll = new Map(ganz?.elemente.map((e) => [e.id, e]));
      const fehlen = (e: BrettLiegend) => {
        const g = voll.get(e.id);
        return g && "zeilen" in g && "zeilen" in e && g.zeilen && e.zeilen ? Math.max(0, g.zeilen.length - e.zeilen.length) : 0;
      };
      const fehlt = new Map(elemente.map((e) => [e.id, fehlen(e)]));
      const platz = new Map<string, Kiste>();
      const knoten = new Map<string, HTMLElement>();
      for (const n of (welt.current?.children ?? []) as Iterable<HTMLElement>) {
        const id = n.dataset.id;
        if (!id) continue;
        knoten.set(id, n);
        // Where the log has it: without the push it is drawn with.
        const [dx, dy] = geschoben.current.get(id) ?? [0, 0];
        // Nor with what a drag shows: after release the tile stays there until the new state comes,
        // and that state measured with it put the frame off by the drag (test 29. 11., R3).
        const [zx, zy, zb, zh] = imZug.current ? zugDelta(imZug.current, elemente.find((e) => e.id === id)) : [0, 0, 0, 0];
        // During a `.weicht` CSS transition, offsetLeft/offsetTop report mid-flight pixels; use target inline left/top so kisten/titles never stick at the old spot (#2449).
        const links = weichtRef.current ? parseFloat(n.style.left) : Number.NaN;
        const oben = weichtRef.current ? parseFloat(n.style.top) : Number.NaN;
        let k = {
          x: (Number.isNaN(links) ? n.offsetLeft : links) - dx - zx,
          y: (Number.isNaN(oben) ? n.offsetTop : oben) - dy - zy,
          b: n.offsetWidth - zb,
          h: n.offsetHeight - zh,
        };
        // An arrow's label stands outside its box: the frame of its sketch has to hold it (test Z1b, api-14).
        const marke = n.querySelector(":scope > .brett-pfeil-text")?.getBoundingClientRect();
        const r = marke && n.getBoundingClientRect();
        if (marke && r && r.width > 0 && marke.width > 0) {
          const s = n.offsetWidth / r.width;
          k = huelle([k, { x: k.x + (marke.left - r.left) * s, y: k.y + (marke.top - r.top) * s, b: marke.width * s, h: marke.height * s }])!;
        }
        m.set(id, k);
        gesehen.current.set(id, [n.offsetWidth, n.offsetHeight]);
        if (waechst && !waechstKnotenRef.current.has(n)) {
          waechst.observe(n);
          waechstKnotenRef.current.add(n);
        }
        const zeilen = n.querySelectorAll<HTMLElement>("[data-zeile], tbody tr");
        const p = { ...k, h: k.h + (fehlt.get(id) ?? 0) * (zeilen[zeilen.length - 1]?.offsetHeight ?? 0) };
        platz.set(id, p);
        rohKistenRef.current.set(id, { k, p, sig: elementSignatur.get(id) ?? "" });
      }
      for (const [id, gespeichert] of rohKistenRef.current) {
        const sig = elementSignatur.get(id);
        if (sig === undefined || sig !== gespeichert.sig) {
          rohKistenRef.current.delete(id);
        } else if (!m.has(id)) {
          m.set(id, gespeichert.k);
          platz.set(id, gespeichert.p);
        }
      }
      const an = skizzeVon(elemente);
      const neu = entzerre(inTauschReihe(elemente, plan.stand(stand.id)?.schritte).flatMap((e) => (platz.has(e.id) ? [{ id: e.id, art: e.art, wer: e.wer, an: e.wer === "ich" ? undefined : an.get(e.id), fest: istMatrixZelle(e), kiste: platz.get(e.id)! }] : [])));
      for (const [id, [dx, dy]] of neu) {
        m.set(id, { ...m.get(id)!, x: m.get(id)!.x + dx, y: m.get(id)!.y + dy });
        platz.set(id, { ...platz.get(id)!, x: platz.get(id)!.x + dx, y: platz.get(id)!.y + dy });
      }
      // An unfolded editor takes the room left of its tile; a drawing gives way with what lies at it.
      for (const offenId of aufgeklappt) {
        const breit = (id: string, k: Kiste) => (aufgeklappt.includes(id) ? { ...k, x: k.x - k.b, b: 2 * k.b } : k);
        const offen = platz.get(offenId);
        if (!offen) continue;
        const einheiten = new Map<string, string[]>();
        for (const e of elemente) {
          const kopf = elemente.find((x) => x.id === an.get(e.id)) ?? e;
          if (!platz.has(e.id) || kopf.id === offenId || istGruppe(kopf) || (liegtFrei(kopf) && (kopf.art !== "pfad" || kopf.wer === "ich"))) continue;
          einheiten.set(kopf.id, [...(einheiten.get(kopf.id) ?? []), e.id]);
        }
        const boxen = new Map([...einheiten].map(([kopf, ids]) => [kopf, huelle(ids.map((id) => breit(id, platz.get(id)!)))!]));
        for (const [kopf, [dx, dy]] of platzMachen(breit(offenId, offen), boxen, EINHEIT)) {
          for (const id of einheiten.get(kopf)!) {
            const [x, y] = neu.get(id) ?? [0, 0];
            neu.set(id, [x + dx, y + dy]);
            for (const karte of [m, platz]) karte.set(id, { ...karte.get(id)!, x: karte.get(id)!.x + dx, y: karte.get(id)!.y + dy });
          }
        }
      }
      // Merged Gesucht tile aliases its Gegeben tile so blick / Zeichen pointing at it still find a box.
      for (const [altId, kopfId] of hilfe1.verschluckt) {
        if (m.has(kopfId)) m.set(altId, m.get(kopfId)!);
        if (platz.has(kopfId)) platz.set(altId, platz.get(kopfId)!);
      }
      // The tutor places by what is shown, not by his guesses (R4): whole units, sizes rounded up.
      // As a mind map (0.7, A6) a branch is shown moved by its `verschiebung`: reported is where it lies in the log.
      const karte = mindmap.zustand();
      const alsKarte = karte?.brett === stand.id ? karte : null;
      const schubDerKarte = new Map(alsKarte?.karte.aeste.flatMap((a) => a.ids.map((id) => [id, a.verschiebung] as const)));
      const imLog = (id: string, k: Kiste): [number, number, number, number] => [Math.round(k.x / EINHEIT) - (schubDerKarte.get(id)?.[0] ?? 0), Math.round(k.y / EINHEIT) - (schubDerKarte.get(id)?.[1] ?? 0), Math.ceil(k.b / EINHEIT), Math.ceil(k.h / EINHEIT)];
      // What only the map hides keeps the box measured last: the core would guess its size otherwise.
      const versteckt = alsKarte ? [...alsKarte.karte.ausgeblendet, ...zugeklappt(alsKarte.karte, alsKarte.auf).flatMap((a) => a.ids)] : [];
      const meldung = { ...Object.fromEntries(versteckt.flatMap((id) => (gemeldet.current[id] ? [[id, gemeldet.current[id]]] : []))), ...Object.fromEntries([...platz].map(([id, k]) => [id, imLog(id, k)])) };
      gemeldet.current = meldung;
      meldeKisten(stand.id, meldung);
      const alt = geschoben.current;
      if (neu.size !== alt.size || [...neu].some(([id, d]) => alt.get(id)?.join() !== d.join())) setSchub(neu);
      setKisten((vor) => (gleicheKisten(vor, m) ? vor : m));
      gemessen.current = platz;
      // The map, a branch opened in it, and the board again after it, are framed whole like a board just opened.
      const bild = alsKarte ? `${stand.id}:mindmap:${alsKarte.auf.length}` : stand.id;
      let geradeGerahmt = false;
      if (gerahmt.current !== bild && m.size > 0) {
        geradeGerahmt = true;
        gerahmt.current = bild;
        gefahren.current = schritt;
        // An exercise opens at its active (or first) solution sheet fitted to the viewport width (UI4, NO9c, WB2).
        // Prepared sheets already hold all tasks top-to-bottom (covered) and align at the top below the toolbar (AT1673);
        // unprepared growing sheets align at the bottom where the last line was written.
        const p = !alsKarte ? plan.stand(stand.id) : null;
        const nr = aktuelleAufgabeNr(p);
        const blaetter = !alsKarte ? elemente.filter((e) => (e.art as string) === "loesungsblatt" && m.has(e.id)) : [];
        const blatt = (nr ? blaetter.find((e) => (e as { aufgabe?: string }).aufgabe === nr) : undefined) ?? blaetter[0];
        if (blatt) {
          const k = knoten.get(blatt.id);
          wartetBlatt.current = k && !k.querySelector(".lb-titel") ? blatt.id : null;
          zeige([blatt.id], false, m, kameraFuerBlatt(blatt as { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] }, k));
        } else {
          wartetBlatt.current = null;
          // A lesson opens directly on its active explanation tile/step instead of zooming out to all future placeholders (WB2).
          const gespielt = !alsKarte ? abspiel.tafel(stand.id) : null;
          const aktiveTafel = gespielt ? elemente.find((e) => e.art === "tafel" && e.ziel === gespielt && m.has(e.id)) : undefined;
          const punkt = p?.schritte.find((s) => s.stand === "aktuell");
          const punktIds = punkt
            ? punkt.weg?.hauptkachel && m.has(punkt.weg.hauptkachel)
              ? [punkt.weg.hauptkachel]
              : (punkt.kacheln ?? []).filter((id) => m.has(id))
            : [];
          const ersteTafel = !alsKarte && p?.ablauf === "lektion" ? elemente.find((e) => e.art === "tafel" && m.has(e.id)) : undefined;
          if (aktiveTafel) zeige([aktiveTafel.id], false, m, passeKachel);
          else if (punktIds.length > 0) zeige(punktIds, false, m, passeKachel);
          else if (ersteTafel) zeige([ersteTafel.id], false, m, passeKachel);
          else if (!(!alsKarte && blick && platz.has(blick.id))) zeige(null, false, alsKarte ? new Map([...m, ...kistenDerKarte(alsKarte.karte, schritt === undefined ? undefined : new Set(m.keys()))]) : m);
        }
      } else if (gefahren.current !== schritt) {
        // Another step: the view glides to it, never below 100 % (BRETT-ZOOM). Framing all up to
        // it shrank the text with every step; "Ganzes Brett" (`0`) still shows all.
        gefahren.current = schritt;
        zumSchritt(true, m);
      }
      // Loaded sheet settles final framing from its lines (any line with `schicht` -> top, ordinary lines only -> bottom).
      const wBlatt = wartetBlatt.current ? knoten.get(wartetBlatt.current) : undefined;
      if (wartetBlatt.current && wBlatt?.querySelector(".lb-titel")) {
        const id = wartetBlatt.current;
        const el = elemente.find((e) => e.id === id);
        wartetBlatt.current = null;
        if (folgt.current && m.has(id)) {
          zeige([id], false, m, kameraFuerBlatt((el ?? {}) as { aufgabe?: string; angabe?: string; ausschnitte?: unknown[] }, wBlatt));
        }
      } else if (wBlatt) {
        // The loaded sheet can have the same size as its placeholder, arrive after a failed first read,
        // or replace its Suspense fallback node in `welt.current` when the lazy chunk finishes loading.
        blattLaedt?.disconnect();
        blattLaedt = new MutationObserver(() => {
          blattLaedt?.disconnect();
          messen();
        });
        blattLaedt.observe(wBlatt, { childList: true });
        if (welt.current) blattLaedt.observe(welt.current, { childList: true });
      }
      // Detect newly laid or content-updated tutor tiles (brett_lege / brett_aendere without a block).
      const jetztTutor = new Map<string, string>();
      const neuTutorIds: string[] = [];
      for (const e of elemente) {
        if (e.wer !== "tutor") continue;
        const sig = tutorInhaltSignatur(e);
        jetztTutor.set(e.id, sig);
        if (bekannteTutorRef.current && m.has(e.id) && bekannteTutorRef.current.get(e.id) !== sig) neuTutorIds.push(e.id);
      }
      if (bekannteTutorRef.current !== null || m.size > 0) bekannteTutorRef.current = jetztTutor;
      const offen = offenesFahrZielRef.current?.filter((id) => m.has(id)) ?? [];
      if (offen.length > 0 && !alsKarte) {
        offenesFahrZielRef.current = null;
        zeige(offen, true, m, passeKachel);
      }
      const blickWechselt =
        !!blick &&
        platz.has(blick.id) &&
        (blick.schritt.split(":")[0] !== letzterBlock.current || geblickt.current !== blick.schritt);
      if (offen.length === 0 && !geradeGerahmt && !alsKarte && !blickWechselt && neuTutorIds.length > 0 && folgt.current) {
        letztesFahrZiel.current = neuTutorIds;
        setFahrZiel(neuTutorIds[0]);
        zeige(neuTutorIds, true, m, passeKachel);
      }
      // The tutor's next step: the view goes to his block, unless he looks elsewhere himself. A new
      // block frames afresh (up to 130 %, pushing older tiles out); within one block zoom stays put.
      // Re-measuring (fonts, growing tile) keeps gliding smoothly instead of aborting an active transition.
      if (blick && platz.has(blick.id)) {
        const blockId = blick.schritt.split(":")[0];
        const hatteBlock = letzterBlock.current !== null;
        const neuBlock = blockId !== letzterBlock.current;
        const neuSchritt = geblickt.current !== blick.schritt;
        letzterBlock.current = blockId;
        if (neuSchritt) nurSchrittRef.current = false;
        geblickt.current = blick.schritt;
        if (neuBlock) kapitel.current = [];
        if (neuBlock || neuSchritt || !letztesFahrZiel.current) {
          if (letztesFahrZiel.current !== null) {
            letztesFahrZiel.current = null;
            setFahrZiel(null);
          }
          if (neuBlock && amBlatt.current) folge(true);
          if (folgt.current) setze((k) => zumBlick(neuBlock ? { ...k, k: 0 } : k, platz), hatteBlock);
        }
      }
    };
    messen();
    return () => blattLaedt?.disconnect();
  }, [elemente, schriften, aufgeklappt]);

  // Reframe once when the „Verdeckt“ cover mounts or moves after measuring, so it stays in view beside the PDF and at 1000 px (0.8, F5, point 1).
  const verdecktGerahmt = useRef<string | null>(null);
  useLayoutEffect(() => {
    const v = verdecktKiste();
    const key = v ? `${stand.id}:${v.x},${v.y},${v.b},${v.h}` : null;
    if (!key || key === verdecktGerahmt.current || !folgt.current) {
      if (!key) verdecktGerahmt.current = null;
      return;
    }
    verdecktGerahmt.current = key;
    if (blick && gemessen.current.has(blick.id)) setze((k) => zumBlickJetzt.current({ ...k, k: 0 }, gemessen.current), false);
    else zeige(null, false);
  }, [kisten, stand.id, blick, setze, zeige]);

  // React registers wheel listeners as passive; zooming must keep the page from scrolling.
  useEffect(() => {
    const r = raum.current;
    if (!r) return;
    type GesteEvent = Event & { scale?: number; clientX?: number; clientY?: number };
    const POPOVER_ZIELE = ".flaechen-menue, .brett-web-eingabe";
    const GESTE_SPERRE = `.brett-pdf.aktiv, ${POPOVER_ZIELE}`;
    const SCROLL_SPERRE = ".brett-pdf:not(.aktiv), .brett-notiz-scroll:not([data-gewaehlt])";
    // Restrict scroll inspection to containers that actually scroll inside `.brett-raum`,
    // keeping wheel panning over ordinary tiles free of layout/style reads (BF-P15).
    const SCROLL_ZIELE =
      ".brett-lektion-text, .brett-web-inhalt, .brett-tabelle-inhalt, .lb-satz, .kachel-popup-inhalt, .brett-feld-glossar, .lesetext pre, .lesetext .katex-display, textarea";
    const GESTE_AUSLAUF_MS = 400;
    let gesteSkala: number | null = null;
    let gesteSperre = false;
    let gesteZeit = 0;
    const gesteAbbruch = () => {
      gesteSkala = null;
      gesteSperre = false;
    };
    const zielElement = (t: EventTarget | null) => (t instanceof Element ? t : (t as Node | null)?.parentElement ?? null);
    const kannScrollen = (ziel: Element | null, dx: number, dy: number): boolean => {
      if (!ziel || ziel === r || ziel.closest(SCROLL_SPERRE)) return false;
      const achse = (delta: number, pos: number, client: number, scroll: number, overflow: string) =>
        Boolean(delta) &&
        scroll > client + 1 &&
        (overflow === "auto" || overflow === "scroll" || overflow === "overlay") &&
        (delta > 0 ? pos + client < scroll - 1 : pos > 0);
      for (
        let el = ziel.closest<HTMLElement>(SCROLL_ZIELE);
        el && r.contains(el) && el !== r;
        el = el.parentElement?.closest<HTMLElement>(SCROLL_ZIELE) ?? null
      ) {
        const hatY = dy !== 0 && el.scrollHeight > el.clientHeight + 1;
        const hatX = dx !== 0 && el.scrollWidth > el.clientWidth + 1;
        if (!hatY && !hatX) continue;
        const stil = getComputedStyle(el);
        if (
          (hatY && achse(dy, el.scrollTop, el.clientHeight, el.scrollHeight, stil.overflowY)) ||
          (hatX && achse(dx, el.scrollLeft, el.clientWidth, el.scrollWidth, stil.overflowX))
        ) {
          return true;
        }
      }
      return false;
    };
    const beimRad = (e: WheelEvent) => {
      const istZoom = e.ctrlKey || e.metaKey;
      const zielEl = zielElement(e.target);
      // Popovers keep wheel scrolling to themselves (including momentum at edges) without closing or panning the board.
      if (zielEl?.closest(POPOVER_ZIELE)) {
        if (istZoom) e.preventDefault();
        return;
      }
      if (istZoom) {
        e.preventDefault();
        // WebKit/macOS may dispatch ctrlKey wheel alongside gesturechange; avoid double-zooming,
        // while releasing stale gesture state if gestureend was dropped without blur/visibilitychange.
        if (gesteSkala !== null) {
          if (Date.now() - gesteZeit < GESTE_AUSLAUF_MS) return;
          gesteAbbruch();
        }
        if (!e.deltaY) return;
        folge(false);
        const box = raumRectRef.current ?? (raumRectRef.current = r.getBoundingClientRect());
        bewegeKam((k) => rad(k, e, e.clientX - box.left, e.clientY - box.top), true);
        return;
      }
      if (zielEl?.closest(".brett-notiz-scroll[data-gewaehlt]")) return;
      // A formula of a solution sheet too wide even at half its size scrolls sideways (0.8.21, A1).
      const zeile = zielEl?.closest<HTMLElement>(".lb-zu-breit");
      if (zeile) {
        e.preventDefault();
        zeile.scrollLeft += e.deltaX || e.deltaY;
        return;
      }
      const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
      if (kannScrollen(zielEl, dx, dy)) return;
      e.preventDefault();
      folge(false);
      bewegeKam((k) => rad(k, e, 0, 0), true);
    };
    // WebKit/macOS trackpad pinch emits gesturestart/gesturechange/gestureend instead of (or with) ctrlKey wheel.
    const gesteStart = (ev: Event) => {
      const e = ev as GesteEvent;
      e.preventDefault();
      gesteSkala = null;
      gesteSperre = Boolean(zielElement(e.target)?.closest(GESTE_SPERRE));
      if (gesteSperre) return;
      folge(false);
      gesteSkala = typeof e.scale === "number" && Number.isFinite(e.scale) && e.scale > 0 ? e.scale : 1;
      gesteZeit = Date.now();
    };
    const gesteAendern = (ev: Event) => {
      const e = ev as GesteEvent;
      e.preventDefault();
      if (gesteSperre) return;
      if (gesteSkala === null && zielElement(e.target)?.closest(GESTE_SPERRE)) {
        gesteSperre = true;
        return;
      }
      const skala = typeof e.scale === "number" && Number.isFinite(e.scale) && e.scale > 0 ? e.scale : 1;
      const alt = gesteSkala ?? 1;
      gesteSkala = skala;
      gesteZeit = Date.now();
      const faktor = skala / alt;
      if (!Number.isFinite(faktor) || faktor <= 0 || faktor === 1) return;
      folge(false);
      const box = raumRectRef.current ?? (raumRectRef.current = r.getBoundingClientRect());
      const px = typeof e.clientX === "number" && Number.isFinite(e.clientX) ? e.clientX - box.left : box.width / 2;
      const py = typeof e.clientY === "number" && Number.isFinite(e.clientY) ? e.clientY - box.top : box.height / 2;
      bewegeKam((k) => zoomUm(k, faktor, px, py), true);
    };
    const gesteEnde = (ev: Event) => {
      ev.preventDefault();
      gesteAbbruch();
    };
    r.addEventListener("wheel", beimRad, { passive: false });
    r.addEventListener("gesturestart", gesteStart, { passive: false });
    r.addEventListener("gesturechange", gesteAendern, { passive: false });
    r.addEventListener("gestureend", gesteEnde, { passive: false });
    window.addEventListener("blur", gesteAbbruch);
    document.addEventListener("visibilitychange", gesteAbbruch);
    return () => {
      r.removeEventListener("wheel", beimRad);
      r.removeEventListener("gesturestart", gesteStart);
      r.removeEventListener("gesturechange", gesteAendern);
      r.removeEventListener("gestureend", gesteEnde);
      window.removeEventListener("blur", gesteAbbruch);
      document.removeEventListener("visibilitychange", gesteAbbruch);
    };
  }, [bewegeKam]);

  // Moving an element (B7): where the drag started, and how far it went in world pixels. The offset
  // stays after release until the new state arrives, so the element does not jump back meanwhile.
  // `groesse`: he drags a cut-out by its corner (T2, F38), which makes it wider instead of moving it.
  // `mit`: the tiles in a group he drags by its title (0.8.9, A6), where they are shown.
  // `seite`: he drags an edge or corner of the chosen tile (`griffe`), which sizes it from `box` (0.8.9, R3).
  const zug = useRef<{ el: BrettLiegend; zeiger: number; start: [number, number]; groesse: boolean; seite?: string; box?: Box; mit: BrettLiegend[] } | null>(null);
  const [versatz, setVersatz] = useState<{ id: string; dx: number; dy: number; groesse?: boolean; seite?: string; box?: Box; mit?: string[] } | null>(null);
  const imZug = useRef(versatz);
  imZug.current = versatz;
  const kachelIdRef = useRef<string | null>(null);
  const dragDomRef = useRef<{
    transformiert: HTMLElement[];
    verschoben: { el: HTMLElement; left: string; top: string; basisLeft: number; basisTop: number; skala: number }[];
    verbindungen: {
      v: (typeof verbindungen)[number];
      pfade: { el: SVGPathElement; altD: string }[];
      spitzen: { el: SVGPolygonElement; altPoints: string }[];
    }[];
  } | null>(null);
  const wendeDragZurueck = useCallback(() => {
    const aktiv = dragDomRef.current;
    if (!aktiv) return;
    for (const n of aktiv.transformiert) n.style.transform = "";
    for (const p of aktiv.verschoben) {
      p.el.style.left = p.left;
      p.el.style.top = p.top;
    }
    for (const c of aktiv.verbindungen) {
      for (const p of c.pfade) p.el.setAttribute("d", p.altD);
      for (const s of c.spitzen) s.el.setAttribute("points", s.altPoints);
    }
    dragDomRef.current = null;
  }, []);
  const wendeDragAn = (ids: Set<string>, dx: number, dy: number) => {
    const w = welt.current;
    if (!w) return;
    let aktiv = dragDomRef.current;
    if (!aktiv) {
      const transformiert: HTMLElement[] = [];
      const verschoben: { el: HTMLElement; left: string; top: string; basisLeft: number; basisTop: number; skala: number }[] = [];
      for (const n of w.children as Iterable<HTMLElement>) {
        if (n.dataset.id && ids.has(n.dataset.id)) transformiert.push(n);
      }
      const ebeneEl = w.querySelector<HTMLElement>(":scope > .brett-ebene");
      if (ebeneEl) {
        for (const n of ebeneEl.children as Iterable<HTMLElement>) {
          const fuer = n.dataset.fuer;
          if (fuer && ids.has(fuer)) {
            if (n.classList.contains("brett-kachel-platz")) {
              verschoben.push({ el: n, left: n.style.left, top: n.style.top, basisLeft: parseFloat(n.style.left) || 0, basisTop: parseFloat(n.style.top) || 0, skala: 1 });
            } else {
              transformiert.push(n);
            }
          } else if (n.classList.contains("kachel-griff") && kachelIdRef.current && ids.has(kachelIdRef.current)) {
            transformiert.push(n);
          }
        }
      }
      const leiste = kachelIdRef.current && ids.has(kachelIdRef.current) ? raum.current?.querySelector<HTMLElement>(":scope > .kachel-leiste") : null;
      if (leiste) {
        verschoben.push({ el: leiste, left: leiste.style.left, top: leiste.style.top, basisLeft: parseFloat(leiste.style.left) || 0, basisTop: parseFloat(leiste.style.top) || 0, skala: kamRef.current.k });
      }
      const betroffeneVerbindungen: NonNullable<typeof dragDomRef.current>["verbindungen"] = [];
      for (const v of verbindungen) {
        if (!ids.has(v.von) && !ids.has(v.nach)) continue;
        const g = w.querySelector<SVGGElement>(`[data-verbindung="${v.id}"]`);
        if (!g) continue;
        const pfade = [...g.querySelectorAll<SVGPathElement>("path")].map((el) => ({ el, altD: el.getAttribute("d") ?? "" }));
        const spitzen = [...g.querySelectorAll<SVGPolygonElement>("polygon")].map((el) => ({ el, altPoints: el.getAttribute("points") ?? "" }));
        if (pfade.length || spitzen.length) betroffeneVerbindungen.push({ v, pfade, spitzen });
      }
      aktiv = { transformiert, verschoben, verbindungen: betroffeneVerbindungen };
      dragDomRef.current = aktiv;
    }
    const t = `translate(${dx}px, ${dy}px)`;
    for (const n of aktiv.transformiert) n.style.transform = t;
    for (const p of aktiv.verschoben) {
      p.el.style.left = `${p.basisLeft + dx * p.skala}px`;
      p.el.style.top = `${p.basisTop + dy * p.skala}px`;
    }
    if (aktiv.verbindungen.length) {
      const boxFuer = (id: string) => {
        const k = kisten.get(id);
        return k && ids.has(id) ? { ...k, x: k.x + dx, y: k.y + dy } : k;
      };
      const alleBoxen = elemente.flatMap((e) => {
        if (!VERBINDUNGS_KACHELN.has(e.art)) return [];
        const b = boxFuer(e.id);
        return b ? [b] : [];
      });
      for (const c of aktiv.verbindungen) {
        const a = boxFuer(c.v.von), b = boxFuer(c.v.nach);
        if (!a || !b) continue;
        const weg = umweg(a, b, alleBoxen.filter((k) => k !== a && k !== b), EINHEIT, c.v.seite, c.v.von_seite);
        const kurve = c.v.wer === "ich" ? verbindungsPfad(weg, a, b) : null;
        const d = kurve?.d ?? `M${weg.join("L")}`;
        for (const p of c.pfade) p.el.setAttribute("d", d);
        const anlauf = kurve?.anlauf ?? weg[weg.length - 2];
        if (c.v.richtung !== "ohne" && c.spitzen[0]) c.spitzen[0].el.setAttribute("points", spitze(anlauf, weg[weg.length - 1]));
        if (c.v.richtung === "beide" && c.spitzen[1]) c.spitzen[1].el.setAttribute("points", spitze(kurve?.auslauf ?? weg[1], weg[0]));
      }
    }
  };
  // How far a drag shows tile `el` off its place in the log, in world pixels (x, y, b, h): moved, or sized at a side.
  const zugDelta = (v: NonNullable<typeof versatz>, el: BrettLiegend | undefined): [number, number, number, number] => {
    if (!el || v.groesse || (v.id !== el.id && !v.mit?.includes(el.id))) return [0, 0, 0, 0];
    if (!v.seite || !v.box) return [v.dx, v.dy, 0, 0];
    const a = v.box, g = gezogen(a, v.seite, v.dx, v.dy);
    return [(g.x - a.x) * EINHEIT, (g.y - a.y) * EINHEIT, (g.b - a.b) * EINHEIT, ((g.h ?? 0) - (a.h ?? 0)) * EINHEIT];
  };
  // Drawn relative to where it is (`box` for a text without a width), like a move: the state that
  // comes after release then measures without the drag (review of #941, Muss 1).
  const vergroessert = (da: BrettLiegend, box: Box, [zx, zy, zb, zh]: number[]): BrettLiegend => {
    const k = da as BrettLiegend & Partial<Box>;
    if (k.x === undefined || k.y === undefined) return da;
    const h = box.h === undefined ? {} : { h: (k.h ?? box.h) + zh / EINHEIT };
    return { ...da, x: k.x + zx / EINHEIT, y: k.y + zy / EINHEIT, b: (k.b ?? box.b) + zb / EINHEIT, ...h } as BrettLiegend;
  };
  // `id`: he writes his text anew from the bar (0.8.9, A1).
  const [entwurf, setEntwurf] = useState<{ x: number; y: number; text?: string; formel?: boolean; web?: boolean; id?: string; gruppe?: boolean } | null>(null);
  const abbruchEntwurf = useRef(false);
  useEffect(() => {
    abbruchEntwurf.current = false;
  }, [entwurf]);
  // The tile he clicked (0.8.9, A1): only the view's, nothing of it is in a file.
  const gewaehlt = useSyncExternalStore(werkzeug.abonniere, werkzeug.wahl);
  const undoTiefe = useSyncExternalStore(werkzeug.abonniere, () => werkzeug.tiefe(stand.id));
  const redoTiefe = useSyncExternalStore(werkzeug.abonniere, () => werkzeug.redoTiefe(stand.id));
  const handballen = useSyncExternalStore(abonniereHandballen, handballenStand, handballenStand);
  const [wahl, setWahl] = useState<string | null>(null);
  // More tiles chosen with Shift and a click, for "Gruppe erstellen" around them (point 36).
  const [mehr, setMehr] = useState<string[]>([]);
  useEffect(() => {
    if (!wahl) setMehr([]);
  }, [wahl]);
  const gewaehlte = wahl ? [wahl, ...mehr.filter((id) => id !== wahl)] : [];
  // The rectangle he pulls on the empty plane with Shift (BR2), in world pixels; what it touches is chosen.
  const [auswahl, setAuswahl] = useState<{ zeiger: number; a: [number, number]; b: [number, number] } | null>(null);
  const auswahlRef = useRef(auswahl);
  auswahlRef.current = auswahl;
  // The right-click menu (0.8.9, A6): on screen in the room, `welt` the place under the pointer.
  const [menue, setMenue] = useState<{ links: number; oben: number; welt: [number, number]; inhalt: Inhalt } | null>(null);
  menueRef.current = menue;
  const [ausrichten, setAusrichten] = useState({ raster: false, objekte: false });
  // Per board on this device until the core keeps it (Main): off = nothing overlaps.
  const [ueberlappen, setUeberlappenRoh] = useState(() => localStorage.getItem(`brett.ueberlappen.${stand.id}`) === "an");
  const setUeberlappen = (an: boolean) => {
    localStorage.setItem(`brett.ueberlappen.${stand.id}`, an ? "an" : "aus");
    setUeberlappenRoh(an);
  };
  const [weicht, setWeicht] = useState(false);
  const weichtRef = useRef(false);
  weichtRef.current = weicht;
  const weichtTimer = useRef<number | null>(null);
  /** Tiles that give way glide to their new place instead of jumping. */
  function gleite() {
    setWeicht(true);
    if (weichtTimer.current !== null) window.clearTimeout(weichtTimer.current);
    weichtTimer.current = window.setTimeout(() => {
      weichtTimer.current = null;
      setWeicht(false);
    }, 150);
  }
  useEffect(() => () => {
    if (weichtTimer.current !== null) window.clearTimeout(weichtTimer.current);
  }, []);
  const [randKachel, setRandKachel] = useState<string | null>(null);
  const [verbindungsEntwurf, setVerbindungsEntwurf] = useState<{ id: string; text: string } | null>(null);
  const coachSchluessel = (id: string | null | undefined) => (id?.trim() ? `brett.coach.${id.trim()}` : null);
  const leseCoachAn = (id: string | null | undefined) => {
    const k = coachSchluessel(id);
    return k ? localStorage.getItem(k) === "an" : false;
  };
  const [coachAn, setCoachAnRoh] = useState(() => leseCoachAn(stand.id));
  const [coachMenueOffen, setCoachMenueOffen] = useState(false);
  const coachMenueKnopfRef = useRef<HTMLButtonElement>(null);
  const setCoachAn = (an: boolean) => {
    const k = coachSchluessel(stand.id);
    if (k) localStorage.setItem(k, an ? "an" : "aus");
    setCoachAnRoh(an);
  };
  const [notizEdit, setNotizEdit] = useState<string | null>(null);
  const brettId = stand.id?.trim() || null;
  const kannBearbeiten = Boolean(aendern && gewaehlt === "schieben");
  const notizKacheln = useMemo(() => ({
    brett: brettId,
    wahl: kannBearbeiten ? wahl : null,
    bearbeitet: kannBearbeiten && wahl === notizEdit ? notizEdit : null,
    coach: coachAn,
    bearbeite: kannBearbeiten
      ? (id: string) => {
          setWahl(id);
          setNotizEdit(id);
        }
      : undefined,
    fertig: () => setNotizEdit(null),
  }), [brettId, kannBearbeiten, wahl, notizEdit, coachAn]);
  const [stiftAufBrett, setStiftAufBrett] = useState(false);
  const druck = useRef<{ zeiger: number; x: number; y: number; id: string | null } | null>(null);
  useEffect(() => {
    setEntwurf(null);
    setWahl(null);
    setFokusKachelId(null);
    setNotizEdit(null);
    setRandKachel(null);
    setVerbindungsEntwurf(null);
    setMenue(null);
    setFehler(null);
    setStiftAufBrett(false);
    letztesFahrZiel.current = null;
    setFahrZiel(null);
    nurSchrittRef.current = false;
    setUeberlappenRoh(localStorage.getItem(`brett.ueberlappen.${stand.id}`) === "an");
    setCoachAnRoh(leseCoachAn(stand.id));
    setCoachMenueOffen(false);
  }, [stand.id]);
  const kannAendern = Boolean(aendern);
  useLayoutEffect(() => {
    if (!kannAendern || !brettId) return;
    return () => {
      setzeNurStift(false);
      const aktuell = werkzeug.wahl();
      if (aktuell === "stift" || aktuell === "radierer") {
        werkzeug.setze("schieben");
      }
    };
  }, [kannAendern, brettId]);
  useEffect(() => {
    const geleert = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== stand.id) return;
      setEntwurf(null);
      setVerbindungsEntwurf(null);
      setNotizEdit(null);
      setWahl(null);
      setMehr([]);
      setFertige([]);
      setWartend([]);
      setFehler(null);
      setHinweis(null);
    };
    document.addEventListener(BRETT_GELEERT, geleert);
    return () => document.removeEventListener(BRETT_GELEERT, geleert);
  }, [stand.id]);
  useEffect(() => {
    if (!aendern || gewaehlt !== "schieben") {
      setNotizEdit(null);
      setRandKachel(null);
      setVerbindungsEntwurf(null);
    }
  }, [!!aendern, gewaehlt]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState<string | null>(null);
  // His tools (A4). Without a board to write on there is only moving the view.
  const wz = aendern ? gewaehlt : "schieben";
  useEffect(() => setHinweis(null), [wz]);
  const verbindung = aendern && wz === "schieben" ? verbindungen.find((v) => v.id === wahl) : undefined;
  const loescheVerbindung = () => {
    if (verbindung?.wer !== "ich") return setHinweis(nurEigenes);
    setWahl(null);
    schreibe({ art: "brett_weg", wer: "ich", id: verbindung.id });
  };
  const bearbeiteVerbindung = (id: string) => {
    const v = verbindungen.find((v) => v.id === id);
    if (!v) return;
    if (v.wer !== "ich") return setHinweis(nurEigenes);
    setWahl(id);
    setVerbindungsEntwurf({ id, text: v.text ?? "" });
  };
  // A ref for the pointer handlers, a state to draw it (pen strokes stay in `LiveStiftSpur`).
  const spurJetzt = useRef<Spur | null>(null);
  const liveStiftRef = useRef<LiveStiftHandle | null>(null);
  const [spur, setSpur] = useState<Spur | null>(null);
  const male = (s: Spur | null) => {
    spurJetzt.current = s;
    if (s?.art === "stift") {
      liveStiftRef.current?.aktualisiere(s);
      setSpur((alt) => (alt ? null : alt));
      return;
    }
    liveStiftRef.current?.aktualisiere(null);
    setSpur((alt) => (s === null && alt === null ? alt : s));
  };
  // His finished strokes, until each comes back as an element: the next stroke must not wipe the one before (audit finding 5).
  const [fertige, setFertige] = useState<{ id: string; punkte: [number, number][]; stiftPunkte?: StiftPunkt[]; zeigerArt?: string }[]>([]);
  const verblasst = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(verblasst.current), []);
  // What he already erased, until the new state comes: rubbing over it writes once.
  const radiert = useRef(new Set<string>());
  // Active stylus tail/side-button temporary erase gesture and toolbar eraser sweep.
  const tempRadierer = useRef<{ zeiger: number; letzterPunkt: [number, number] } | null>(null);
  const tempRadiererBis = useRef(0);
  const radierZug = useRef<{ zeiger: number; letzterPunkt: [number, number] } | null>(null);
  useEffect(() => {
    wendeDragZurueck();
    setVersatz(null);
    for (const id of radiert.current) {
      if (!stand.elemente.some((e) => e.id === id) && !stand.verbindungen.some((v) => v.id === id)) {
        radiert.current.delete(id);
      }
    }
    setFertige((f) => {
      const offen = f.filter((x) => !stand.elemente.some((e) => e.id === x.id));
      return offen.length === f.length ? f : offen;
    });
    setWartend((w) => {
      const offen = w.filter((x) => !stand.elemente.some((e) => e.id === x.id));
      return offen.length === w.length ? w : offen;
    });
  }, [stand]);
  useEffect(() => {
    setFertige([]);
    setWartend([]);
  }, [stand.id]);
  useEffect(
    () =>
      werkzeug.abonniereWeg((brettId, id) => {
        if (brettId !== stand.id) return;
        setWartend((w) => (w.some((e) => e.id === id) ? w.filter((e) => e.id !== id) : w));
        setFertige((f) => (f.some((x) => x.id === id) ? f.filter((x) => x.id !== id) : f));
        setWahl((w) => (w === id ? null : w));
        setNotizEdit((n) => (n === id ? null : n));
      }),
    [stand.id],
  );
  useEffect(() => (aendernVon ? meldeBrettStand(stand) : undefined), [stand, aendernVon]);
  // What it reported goes with it, so the tutor never places by a board no longer shown.
  useEffect(() => () => meldeKisten(stand.id, null), [stand.id]);
  const schreibe = (ev: BrettEreignis | null, abgelehnt?: () => void, danach?: () => void) => {
    if (!ev || !aendern) {
      if (imZug.current) setVersatz(null);
      return;
    }
    setFehler(null);
    setHinweis(null);
    const brettId = stand.id;
    // Freehand strokes already render optimistically via `fertige`; all other new tiles use `wartend` (#2439).
    const rohEl = ev.art === "brett_lege" && ev.element && typeof ev.element === "object" && "id" in ev.element ? (ev.element as BrettLiegend) : null;
    const gelegt = rohEl && rohEl.art !== "strich" ? rohEl : null;
    if (gelegt) setWartend((w) => [...w, gelegt]);
    // Against the state before it: "Rückgängig" takes back exactly this.
    const zurueck = gegenteil(ev, stand, neueId);
    Promise.resolve(aendern(ev)).then(
      (s) => {
        if (ev.art === "brett_weg" && typeof ev.id === "string") {
          setWartend((w) => (w.some((e) => e.id === ev.id) ? w.filter((e) => e.id !== ev.id) : w));
        }
        const drin =
          gelegt &&
          s &&
          typeof s === "object" &&
          "elemente" in s &&
          Array.isArray(s.elemente) &&
          s.elemente.some((e: unknown) => typeof e === "object" && e !== null && "id" in e && e.id === gelegt.id);
        if (gelegt && !drin) {
          setWartend((w) => w.filter((e) => e.id !== gelegt.id));
        }
        werkzeug.merke(brettId, zurueck, [ev]);
        danach?.();
      },
      (f) => {
        if (gelegt) setWartend((w) => w.filter((e) => e.id !== gelegt.id));
        if (standIdRef.current === brettId) {
          setVersatz(null);
          setFehler(String(f));
        }
        abgelehnt?.();
      },
    );
  };
  // Several events as one thing he did (a group moved with its tiles): one "Rückgängig" takes all back.
  const schreibeAlle = (evs: BrettEreignis[]) => {
    if (!aendern || !evs.length) return setVersatz(null);
    setFehler(null);
    setHinweis(null);
    const durch: BrettEreignis[] = [];
    (async () => {
      for (const ev of evs) {
        await aendern(ev);
        if (ev.art === "brett_weg" && typeof ev.id === "string") {
          setWartend((w) => (w.some((e) => e.id === ev.id) ? w.filter((e) => e.id !== ev.id) : w));
        }
        durch.push(ev);
      }
    })().then(
      () => werkzeug.merke(stand.id, gegenteilAlle(durch, stand, neueId), durch),
      (f) => {
        if (durch.length) werkzeug.merke(stand.id, gegenteilAlle(durch, stand, neueId), durch);
        setVersatz(null);
        setFehler(String(f));
      },
    );
  };
  const inWelt = (cx: number, cy: number): [number, number] => {
    const box = raum.current!.getBoundingClientRect();
    const k = kamRef.current;
    return [(cx - box.left - k.x) / k.k, (cy - box.top - k.y) / k.k];
  };
  // A place or text paragraph dragged over from the PDF beside the board (A8, I5) becomes a tile
  // where he let go, and puts its reference into the tutor bar so he can ask about it right away.
  // A ref: the listener stays, the camera it reads changes.
  const abwurf = useRef((_: PdfAbwurf) => {});
  abwurf.current = (d) => {
    const id = neueId();
    const ev = ausschnitt(d, ...inWelt(d.x, d.y), id);
    schreibe(ev, undefined, () => {
      d.gelegt(id);
      const el = ev.element as BrettLiegend;
      legeVor(bezug(el), kennung(el));
    });
  };
  const schreibbar = !!aendern;
  useEffect(() => {
    const r = raum.current;
    if (!r || !schreibbar) return;
    const lege = (e: Event) => abwurf.current((e as CustomEvent<PdfAbwurf>).detail);
    r.addEventListener(PDF_ABWURF, lege);
    return () => r.removeEventListener(PDF_ABWURF, lege);
  }, [schreibbar]);
  // A cut-out pulled from a web tile (0.9, RW2) lands beside it, giving way like a dropped tile.
  const webAbwurf = useRef((_: WebAbwurf) => {});
  webAbwurf.current = (d) => {
    const andere = elemente.flatMap((x) => (liegtFrei(x) ? [] : (kisten.get(x.id) ?? [])));
    // Swedish dates are ISO (`YYYY-MM-DD`), in local time like the day he sees.
    schreibe(webAusschnitt(d, kisten.get(d.von), andere, neueId(), new Date().toLocaleDateString("sv-SE")));
  };
  useEffect(() => {
    const r = raum.current;
    if (!r || !schreibbar) return;
    const lege = (e: Event) => webAbwurf.current((e as CustomEvent<WebAbwurf>).detail);
    r.addEventListener(WEB_ABWURF, lege);
    return () => r.removeEventListener(WEB_ABWURF, lege);
  }, [schreibbar]);
  // Strg+V with a picture (0.7, I4): scaled like a feedback picture, stored by the core under
  // `anhang/wb/`, laid in the middle of the view. A ref for the same reason as `abwurf`.
  const einfuegen = useRef((_: File, _wo?: [number, number]) => {});
  einfuegen.current = (datei, wo) => {
    const box = raum.current!.getBoundingClientRect();
    const mitte = wo ?? inWelt(box.left + box.width / 2, box.top + box.height / 2);
    holeAnhaenge([datei], 1)
      .then(async ({ bilder: [b], fehler }) => {
        if (!b) throw fehler ?? "Bild nicht lesbar";
        const { naturalWidth, naturalHeight } = await ladeBild(b.dataUrl);
        return bild(await brettBildAblegen(ohnePrefix(b.dataUrl)), naturalWidth, naturalHeight, ...mitte, neueId());
      })
      .then((ev) => schreibe(ev), (f) => setFehler(String(f)));
  };
  useEffect(() => {
    if (!schreibbar) return;
    const beimEinfuegen = (e: ClipboardEvent) => {
      // A field or an open dialog (feedback) keeps its own paste.
      const ziel = e.target instanceof Element ? e.target : null;
      if (ziel?.closest("input, textarea, [contenteditable]") || document.querySelector('[aria-modal="true"]')) return;
      const [datei] = bilderAusAblage(e.clipboardData);
      if (datei) {
        e.preventDefault();
        einfuegen.current(datei);
      } else if (!e.clipboardData?.getData("text/plain").trim()) {
        // The webview may hand a copied picture to the page without a file (as in the feedback).
        void tauriBildLesen().then((d) => d && einfuegen.current(d));
      }
    };
    document.addEventListener("paste", beimEinfuegen);
    return () => document.removeEventListener("paste", beimEinfuegen);
  }, [schreibbar]);
  // What lies under the pointer: a captured or touch pointer keeps the target it went down on.
  const unter = (e: PointerEvent, clientX = e.clientX, clientY = e.clientY) =>
    document.elementFromPoint ? document.elementFromPoint(clientX, clientY) : (e.target as Element);

  // The eraser takes what he laid himself; what the tutor laid stays his (and would come back as his own).
  // Own strokes are additionally hit-tested geometrically along the swept eraser path so fast sweeps erase whole strokes cleanly.
  const radiere = (
    e: PointerEvent,
    sagen = false,
    vonWelt?: [number, number],
    bisWelt?: [number, number],
    clientX = e.clientX,
    clientY = e.clientY,
    pruefeDom = true,
  ) => {
    const t = pruefeDom ? unter(e, clientX, clientY) : null;
    const id = t?.closest("[data-verbindung]")?.getAttribute("data-verbindung") ?? t?.closest("[data-id]")?.getAttribute("data-id");
    const ding = verbindungen.find((v) => v.id === id) ?? elemente.find((x) => x.id === id);
    let geloescht = false;
    if (ding && !radiert.current.has(ding.id) && ding.wer === "ich") {
      radiert.current.add(ding.id);
      geloescht = true;
      schreibe({ art: "brett_weg", wer: "ich", id: ding.id }, () => radiert.current.delete(ding.id));
    }
    const von = vonWelt ?? inWelt(e.clientX, e.clientY);
    const bis = bisWelt ?? von;
    const eigeneStriche = elemente.filter(
      (x): x is Extract<BrettLiegend, { art: "strich" }> => x.art === "strich" && x.wer === "ich" && !radiert.current.has(x.id),
    );
    if (eigeneStriche.length > 0) {
      const toleranzBrett = Math.max(10 / kamRef.current.k, 6) / EINHEIT;
      const getroffen = hitTestStrokes(
        [von[0] / EINHEIT, von[1] / EINHEIT],
        [bis[0] / EINHEIT, bis[1] / EINHEIT],
        eigeneStriche,
        toleranzBrett,
      );
      for (const s of getroffen) {
        radiert.current.add(s.id);
        geloescht = true;
        schreibe({ art: "brett_weg", wer: "ich", id: s.id }, () => radiert.current.delete(s.id));
      }
    }
    if (!geloescht && sagen && ding && ding.wer !== "ich" && !radiert.current.has(ding.id)) {
      setHinweis(nurEigenes);
    }
  };

  // "Zeigen": the topmost tile under the middle of his circle, and the place on it, from what the tile drew.
  const zeigeAuf = (punkte: [number, number][]) => {
    const kreis = huelle(punkte.map(([x, y]) => ({ x, y, b: 0, h: 0 })));
    if (!kreis || !zeigen) return;
    const [mx, my] = mitte(kreis);
    const unterMitte = elemente.filter((x) => {
      const k = kisten.get(x.id);
      return k && mx >= k.x && mx <= k.x + k.b && my >= k.y && my <= k.y + k.h;
    });
    // A box is only a frame around what he means.
    const el = unterMitte.filter((x) => x.art !== "kasten").at(-1) ?? unterMitte.at(-1);
    const knoten = el && [...(welt.current?.children ?? [])].find((n) => (n as HTMLElement).dataset?.id === el.id);
    if (!el || !knoten) return;
    const box = raum.current!.getBoundingClientRect();
    const k = kamRef.current;
    const schirm = { left: kreis.x * k.k + k.x + box.left, top: kreis.y * k.k + k.y + box.top, width: kreis.b * k.k, height: kreis.h * k.k };
    const teile = [...knoten.querySelectorAll<HTMLElement>("[data-zeile], [class*='t-']")].flatMap((n) => {
      const marke = [...n.classList].find((c) => /^t-[a-z0-9-]+$/.test(c));
      const reihe = n.closest<HTMLElement>("[data-zeile]");
      if (!marke && n !== reihe) return [];
      return [{ r: n.getBoundingClientRect(), marke, zeile: reihe ? Number(reihe.dataset.zeile) : undefined }];
    });
    zeigen(gezeigteStelle(el, knoten.getBoundingClientRect(), schirm, teile));
  };

  const zeiger = useRef(new Map<number, [number, number]>());
  const abstand = useRef(0);
  // A line of a calculation pressed while an exercise runs: let go there without a drag, it is tapped.
  const tippe = useContext(ZeileAntippen);
  const tipp = useRef<{ zeiger: number; x: number; y: number; kachel: string; zeile: number } | null>(null);
  const strichTipp = useRef<{ zeiger: number; x: number; y: number } | null>(null);
  const tonLauf = useRef<Lauf | null>(null);
  const tonNr = useRef(0);
  const aktivTon = useRef(true);
  useEffect(() => {
    aktivTon.current = true;
    return () => {
      aktivTon.current = false;
      tonLauf.current?.stopp();
      tonLauf.current = null;
    };
  }, [stand.id]);
  const hatTonStrich = useMemo(
    () => elemente.some((el) => el.art === "strich" && !!el.tonspur_id && el.audio_ms !== undefined),
    [elemente],
  );
  async function spieleTonstelle(wx: number, wy: number) {
    const nr = ++tonNr.current;
    try {
      const stelle = await brettTonstelle(stand.id, wx / EINHEIT, wy / EINHEIT, TON_TAP_RADIUS_PX / EINHEIT);
      if (!aktivTon.current || tonNr.current !== nr || !stelle?.tonspur_id) return;
      const startSek = stelle.audio_ms / 1000;
      tonLauf.current?.stopp();
      const s = await vorlesungStelle(stelle.tonspur_id, Math.floor(startSek));
      if (!aktivTon.current || tonNr.current !== nr) return;
      if (!s) {
        const laeuft = vorlesungAufnahme.zustand().stand?.id === stelle.tonspur_id;
        setHinweis(
          laeuft
            ? uebersetze(
                sprache,
                "Die Aufnahme läuft noch — Ton ist nach dem Stoppen abspielbar.",
                "Recording is still running — audio can be played after stopping.",
              )
            : uebersetze(
                sprache,
                "Der Ton dieser Vorlesung ist gelöscht.",
                "The audio for this lecture has been deleted.",
              ),
        );
        return;
      }
      setHinweis(null);
      tonLauf.current = spieleStelle(convertFileSrc(s.pfad), startSek, Math.max(startSek, s.bis), spieler);
    } catch (err) {
      if (aktivTon.current && tonNr.current === nr) setFehler(String(err));
    }
  }
  const runter = (e: PointerEvent) => {
    if (e.pointerType === "pen") {
      meldeStiftErkannt();
      if (aendern) setStiftAufBrett(true);
    }
    // Middle mouse button pans the surface and never triggers Linux primary-selection paste (0.7, Z5-A).
    if (e.button === 1) {
      e.preventDefault();
      fangeZeiger(raum.current, e.pointerId);
      zeiger.current.set(e.pointerId, [e.clientX, e.clientY]);
      return;
    }
    // Windows Ink stylus tail eraser (button 5 / buttons & 32) or pen side button (buttons & 2) erases temporarily without changing the selected tool.
    if (aendern && isStylusEraser(e)) {
      meldeStiftErkannt();
      setStiftAufBrett(true);
      e.preventDefault();
      fangeZeiger(raum.current, e.pointerId);
      const p = inWelt(e.clientX, e.clientY);
      tempRadierer.current = { zeiger: e.pointerId, letzterPunkt: p };
      radiere(e, true, p, p);
      return;
    }
    const effWz = zeigerWerkzeug(wz, e.pointerType, Boolean(aendern), handballenStand());
    if (effWz === "schieben" && wz === "stift") werkzeug.setze("schieben");
    // Text and formula are laid by the click; a drag before it must not move the plane under it.
    if (e.button !== 0 || effWz === "text" || effWz === "formel") return;
    // Palm rejection: ignore touch drawing/erasing once a pen was seen or "Nur Stift" is toggled on.
    if ((effWz === "stift" || effWz === "radierer") && shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) return;
    const getroffen = e.target as Element;
    // Its scrollbar belongs to that line, not to the board.
    if (getroffen.closest(".lb-zu-breit")) return;
    const griff = getroffen.closest<SVGCircleElement>("[data-verbinde-von]");
    if (griff && effWz === "schieben" && aendern) {
      if (spurJetzt.current && !spurJetzt.current.fertig) return;
      e.preventDefault();
      fangeZeiger(raum.current, e.pointerId);
      setWahl(null);
      const p: [number, number] = [Number(griff.getAttribute("cx")), Number(griff.getAttribute("cy"))];
      const vonSeite = ANSCHLUSS_SEITEN.find((s) => s === griff.dataset.seite);
      return male({ art: "verbinden", zeiger: e.pointerId, punkte: [p, p], von: griff.dataset.verbindeVon, vonSeite, rand: true });
    }
    const seite = getroffen.closest<HTMLElement>("[data-ziehe]")?.dataset.ziehe;
    const gross = seite && effWz === "schieben" && aendern ? elemente.find((x) => x.id === wahl) : undefined;
    if (seite && gross && griffe(gross).includes(seite)) {
      e.preventDefault();
      fangeZeiger(raum.current, e.pointerId);
      const el = amPlatz(gross);
      const p = el as BrettLiegend & Partial<Box>;
      // A text without a width written is as wide as its content is drawn: `b` is the CSS width, and
      // padding and border come on top of it (review of #941, Muss 1).
      const n = Array.from(welt.current?.children ?? []).find(
        (c): c is HTMLElement => c instanceof HTMLElement && c.dataset.id === el.id,
      );
      const s = n ? getComputedStyle(n) : undefined;
      const rand = s ? [s.paddingLeft, s.paddingRight, s.borderLeftWidth, s.borderRightWidth].reduce((a, w) => a + (parseFloat(w) || 0), 0) : 0;
      const box = { x: p.x!, y: p.y!, b: p.b ?? Math.round(((kisten.get(el.id)?.b ?? 0) - rand) / EINHEIT), h: p.h };
      if (menueRef.current) setMenue(null);
      zug.current = { el, zeiger: e.pointerId, start: [e.clientX, e.clientY], groesse: false, seite, box, mit: [] };
      return;
    }
    if (effWz === "schieben" && aendern && getroffen.closest("[data-verbindung]")) return;
    const reihe = (e.target as Element).closest<HTMLElement>(".brett-rz[data-zeile]");
    const kachel = reihe?.closest<HTMLElement>(".brett-rechnung")?.dataset.id;
    tipp.current = tippe && reihe && kachel ? { zeiger: e.pointerId, x: e.clientX, y: e.clientY, kachel, zeile: Number(reihe.dataset.zeile) } : null;
    if (effWz === "radierer") {
      fangeZeiger(raum.current, e.pointerId);
      const p = inWelt(e.clientX, e.clientY);
      radierZug.current = { zeiger: e.pointerId, letzterPunkt: p };
      return radiere(e, true, p, p);
    }
    const ziel = (e.target as Element).closest<HTMLElement>("[data-id]");
    // Clicking inside a web tile's reader selects it on release, while dragging still selects text without panning or moving the tile (3006, 3007).
    if (effWz === "schieben" && getroffen.closest(".brett-web-inhalt")) {
      druck.current = aendern ? { zeiger: e.pointerId, x: e.clientX, y: e.clientY, id: ziel?.dataset.id ?? null } : null;
      return;
    }
    // Keep a double click on a note, whiteboard, or image tile targeted at its tile, even while the pointer is captured.
    const fang = effWz === "schieben" && ziel?.matches(".brett-notiz, .brett-whiteboard, .brett-bild") ? ziel : raum.current;
    fangeZeiger(fang, e.pointerId);
    druck.current = effWz === "schieben" && aendern ? { zeiger: e.pointerId, x: e.clientX, y: e.clientY, id: ziel?.dataset.id ?? null } : null;
    strichTipp.current =
      effWz === "schieben" && hatTonStrich && (!ziel || ziel.matches(".brett-strich"))
        ? { zeiger: e.pointerId, x: e.clientX, y: e.clientY }
        : null;
    if (effWz === "stift" || effWz === "zeigen" || (effWz === "verbinden" && ziel)) {
      // A second finger does not start a second stroke.
      if (spurJetzt.current && !spurJetzt.current.fertig) return;
      clearTimeout(verblasst.current);
      if (effWz === "stift") {
        if (e.pointerType === "pen") e.preventDefault();
        const stiftPunkte = extractWorldPoints(e.nativeEvent ?? e, inWelt);
        const punkte: [number, number][] = stiftPunkte.map((pt) => [pt.x, pt.y]);
        const aufn = vorlesungAufnahme.zustand().stand;
        const ton =
          aufn && !aufn.pausiert && !aufn.abgebrochen
            ? { tonspur_id: aufn.id, audio_ms: aufn.audio_ms }
            : undefined;
        return male({ art: "stift", zeiger: e.pointerId, punkte, stiftPunkte, zeigerArt: e.pointerType, von: ziel?.dataset.id, ton });
      }
      const p = inWelt(e.clientX, e.clientY);
      return male({ art: effWz, zeiger: e.pointerId, punkte: effWz === "verbinden" ? [p, p] : [p], von: ziel?.dataset.id });
    }
    // Shift and a drag on the empty plane pulls a rectangle instead of moving the plane (BR2).
    if (effWz === "schieben" && aendern && e.shiftKey && !ziel && zeiger.current.size === 0) {
      e.preventDefault();
      const p = inWelt(e.clientX, e.clientY);
      auswahlRef.current = { zeiger: e.pointerId, a: p, b: p };
      return setAuswahl(auswahlRef.current);
    }
    const el = effWz === "schieben" && !e.shiftKey && ziel && aendern && !zug.current && zeiger.current.size === 0 ? elemente.find((x) => x.id === ziel.dataset.id) : undefined;
    if (el && SCHIEBBAR.has(el.art) && !teilEinerSkizze(el, elemente) && (!AM_TITEL.has(el.art) || (e.target as Element).closest(".brett-kasten-titel, .brett-dreid-titel, .brett-gruppe-titel"))) {
      // From where it is shown: once he moved it, the log has the place he saw.
      const groesse = !!(e.target as Element).closest(".brett-ausschnitt-groesse");
      // Dragged out over the PDF beside the board, the corner would select its text on the way.
      if (groesse) e.preventDefault();
      const imGruppe = istGruppe(el) ? mitglieder(el.id, kisten) : [];
      // Several chosen (Shift and click or a rectangle): the dragged one takes the others along (BR2).
      const andere = gewaehlte.includes(el.id) ? gewaehlte.filter((i) => i !== el.id && !imGruppe.includes(i)) : [];
      const mit = [...imGruppe, ...andere].flatMap((id) => elemente.filter((x) => x.id === id && SCHIEBBAR.has(x.art)).map(amPlatz));
      if (menueRef.current) setMenue(null);
      zug.current = { el: amPlatz(el), zeiger: e.pointerId, start: [e.clientX, e.clientY], groesse, mit };
      return;
    }
    zeiger.current.set(e.pointerId, [e.clientX, e.clientY]);
  };
  // How far a drag went in world pixels, snapped as "Ausrichten" in the menu says (point 33).
  const zugWeg = (z: NonNullable<typeof zug.current>, e: PointerEvent): [number, number] => {
    const sk = kamRef.current.k;
    const dx = (e.clientX - z.start[0]) / sk, dy = (e.clientY - z.start[1]) / sk;
    const k = kisten.get(z.el.id);
    if (z.groesse || z.seite || !k || (!ausrichten.raster && !ausrichten.objekte)) return [dx, dy];
    const mit = new Set([z.el.id, ...z.mit.map((m) => m.id)]);
    return einrasten(k, dx, dy, [...kisten].filter(([id]) => !mit.has(id)).map(([, k]) => k), ausrichten, 8 / sk);
  };
  // His stroke as one `strich`, shown until it lies in the state.
  const legeStrich = (punkte: [number, number][], ton?: StrichTon, stiftPunkte?: StiftPunkt[], zeigerArt?: string) => {
    male(null);
    const id = neueId();
    const breite = stiftPunkte ? strokeBoardWidth(stiftPunkte, zeigerArt) : undefined;
    const ev = strich(punkte, id, ton, breite);
    if (ev) setFertige((f) => [...f, { id, punkte, stiftPunkte, zeigerArt }]);
    schreibe(ev, () => setFertige((f) => f.filter((x) => x.id !== id)));
  };
  const ziehen = (e: PointerEvent) => {
    if (e.pointerType === "pen") meldeStiftErkannt();
    const tr = tempRadierer.current;
    if (tr?.zeiger === e.pointerId) {
      if (!isStylusEraser(e) && !(e.buttons & 1)) {
        tempRadierer.current = null;
        tempRadiererBis.current = Date.now() + TEMP_RADIERER_KONTEXT_MS;
        return;
      }
      let prev = tr.letzterPunkt;
      let letzteX = NaN;
      let letzteY = NaN;
      for (const sample of coalescedEvents(e.nativeEvent ?? e)) {
        const next = inWelt(sample.clientX, sample.clientY);
        const neu = sample.clientX !== letzteX || sample.clientY !== letzteY;
        radiere(e, false, prev, next, sample.clientX, sample.clientY, neu);
        if (neu) {
          letzteX = sample.clientX;
          letzteY = sample.clientY;
        }
        prev = next;
      }
      tr.letzterPunkt = prev;
      return;
    }
    const s = spurJetzt.current;
    if (s && !s.fertig && s.zeiger === e.pointerId) {
      // Let go where the surface never heard it (feedback 1. 12., B5): without this the stroke drew on
      // under any tool, until the next release. It ends where it was last seen.
      if (!(e.buttons & 1)) return s.art === "stift" ? legeStrich(s.punkte, s.ton, s.stiftPunkte, s.zeigerArt) : male(null);
      if (s.art === "verbinden") {
        const p = inWelt(e.clientX, e.clientY);
        // The tile under the pointer shows its four docking points (0.8.20).
        const id = unter(e)?.closest("[data-id]")?.getAttribute("data-id");
        const ziel = id && id !== s.von && kistenJetzt.has(id) ? id : undefined;
        return male({ ...s, punkte: [s.punkte[0], p], ziel });
      }
      if (s.art === "stift") {
        const samples = extractWorldPoints(e.nativeEvent ?? e, inWelt);
        let geaendert = false;
        const k = kamRef.current.k;
        for (const pt of samples) {
          const vor = s.punkte.at(-1)!;
          if (Math.hypot(pt.x - vor[0], pt.y - vor[1]) * k < 1.5) continue;
          s.punkte.push([pt.x, pt.y]);
          s.stiftPunkte?.push(pt);
          geaendert = true;
        }
        if (geaendert) liveStiftRef.current?.aktualisiere(s);
        return;
      }
      const p = inWelt(e.clientX, e.clientY);
      const vor = s.punkte.at(-1)!;
      // Closer than two pixels on screen adds nothing to see.
      if (Math.hypot(p[0] - vor[0], p[1] - vor[1]) * kamRef.current.k < 2) return;
      s.punkte.push(p);
      return male({ ...s });
    }
    if (wz === "radierer") {
      if (shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) return;
      if (e.buttons & 1) {
        const rz = radierZug.current;
        let prev = rz?.zeiger === e.pointerId ? rz.letzterPunkt : inWelt(e.clientX, e.clientY);
        let letzteX = NaN;
        let letzteY = NaN;
        for (const sample of coalescedEvents(e.nativeEvent ?? e)) {
          const next = inWelt(sample.clientX, sample.clientY);
          const neu = sample.clientX !== letzteX || sample.clientY !== letzteY;
          radiere(e, false, prev, next, sample.clientX, sample.clientY, neu);
          if (neu) {
            letzteX = sample.clientX;
            letzteY = sample.clientY;
          }
          prev = next;
        }
        radierZug.current = { zeiger: e.pointerId, letzterPunkt: prev };
      }
      return;
    }
    const au = auswahlRef.current;
    if (au?.zeiger === e.pointerId) {
      if (!(e.buttons & 1)) {
        auswahlRef.current = null;
        return setAuswahl(null);
      }
      auswahlRef.current = { ...au, b: inWelt(e.clientX, e.clientY) };
      return setAuswahl(auswahlRef.current);
    }
    const z = zug.current;
    if (z?.zeiger === e.pointerId) {
      if (!(e.buttons & 1)) {
        zug.current = null;
        wendeDragZurueck();
        if (imZug.current) setVersatz(null);
        return;
      }
      const [dx, dy] = zugWeg(z, e);
      if (z.groesse || z.seite) {
        setVersatz({ id: z.el.id, dx, dy, groesse: z.groesse, seite: z.seite, box: z.box, mit: z.mit.map((m) => m.id) });
      } else {
        wendeDragAn(new Set([z.el.id, ...z.mit.map((m) => m.id)]), dx, dy);
      }
      return;
    }
    const alt = zeiger.current.get(e.pointerId);
    if (!alt) return;
    folge(false);
    zeiger.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (zeiger.current.size === 2) {
      // Two fingers: zoom around their middle.
      const [a, b] = [...zeiger.current.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const box = raumRectRef.current ?? (raumRectRef.current = raum.current!.getBoundingClientRect());
      if (abstand.current) bewegeKam((k) => zoomUm(k, d / abstand.current, (a[0] + b[0]) / 2 - box.left, (a[1] + b[1]) / 2 - box.top));
      abstand.current = d;
    } else bewegeKam((k) => ({ ...k, x: k.x + e.clientX - alt[0], y: k.y + e.clientY - alt[1] }));
  };
  const los = (e: PointerEvent) => {
    if (tempRadierer.current?.zeiger === e.pointerId) {
      tempRadierer.current = null;
      tempRadiererBis.current = Date.now() + TEMP_RADIERER_KONTEXT_MS;
      return;
    }
    if (radierZug.current?.zeiger === e.pointerId) {
      radierZug.current = null;
      return;
    }
    const au = auswahlRef.current;
    if (au?.zeiger === e.pointerId) {
      auswahlRef.current = null;
      setAuswahl(null);
      if (e.type !== "pointerup") return;
      const [x0, x1] = [Math.min(au.a[0], au.b[0]), Math.max(au.a[0], au.b[0])];
      const [y0, y1] = [Math.min(au.a[1], au.b[1]), Math.max(au.a[1], au.b[1])];
      // Every tile the rectangle touches, strokes left out (they have no tile bar); none clears the choice.
      const ids = anzeigeElemente.filter((el) => {
        if (el.art === "strich") return false;
        const g = elementGeometrie(el, kisten.get(el.id));
        const k = Number.isFinite(g.x) && Number.isFinite(g.y) && g.breite > 0 && g.hoehe > 0 ? { x: g.x, y: g.y, b: g.breite, h: g.hoehe } : undefined;
        return k && k.x <= x1 && k.x + k.b >= x0 && k.y <= y1 && k.y + k.h >= y0;
      }).map((el) => el.id);
      setWahl(ids[0] ?? null);
      setMehr(ids.slice(1));
      if (ids.length > 0 && !istTextfeld(document.activeElement)) raum.current?.focus({ preventScroll: true });
      return;
    }
    // A click without a drag chooses the tile under it, or none on the plane.
    const d = druck.current;
    if (d?.zeiger === e.pointerId) {
      druck.current = null;
      if (e.type === "pointerup" && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) {
        const id = d.id;
        if (e.shiftKey && id) {
          if (!wahl) {
            setWahl(id);
            setMehr([]);
          } else if (id === wahl) {
            setWahl(mehr[0] ?? null);
            setMehr((m) => m.slice(1));
          } else {
            setMehr((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
          }
        } else {
          setWahl(id);
          setMehr([]);
        }
        if (id && !istTextfeld(document.activeElement)) raum.current?.focus({ preventScroll: true });
      }
    }
    const t = tipp.current;
    if (t?.zeiger === e.pointerId) {
      tipp.current = null;
      // Moved further than a shaky finger, it was a drag of the tile or the plane, no question.
      if (e.type === "pointerup" && Math.hypot(e.clientX - t.x, e.clientY - t.y) < 4) tippe?.(t.kachel, t.zeile);
    }
    const st = strichTipp.current;
    if (st?.zeiger === e.pointerId) {
      strichTipp.current = null;
      if (e.type === "pointerup" && !e.shiftKey && Math.hypot(e.clientX - st.x, e.clientY - st.y) < 4) {
        const [wx, wy] = inWelt(e.clientX, e.clientY);
        void spieleTonstelle(wx, wy);
      }
    }
    const s = spurJetzt.current;
    if (s && !s.fertig && s.zeiger === e.pointerId) {
      if (e.type !== "pointerup") return male(null);
      if (s.art === "verbinden") {
        male(null);
        const ziel = unter(e);
        const nach = ziel?.closest("[data-id]")?.getAttribute("data-id");
        if (!s.von || nach === s.von) return;
        if (nach) {
          const box = kistenJetzt.get(nach);
          const seite = box && naechsteSeite(box, inWelt(e.clientX, e.clientY), DOCK_RADIUS / kamRef.current.k);
          return schreibe({
            art: "brett_verbinde",
            wer: "ich",
            id: neueId(),
            von: s.von,
            nach,
            ...(seite ? { seite } : {}),
            ...(s.vonSeite ? { von_seite: s.vonSeite } : {}),
          });
        }
        if (s.rand && stand.cortex && (ziel === welt.current || ziel === raum.current)) {
          const [x, y] = inWelt(e.clientX, e.clientY);
          if (Math.hypot(x - s.punkte[0][0], y - s.punkte[0][1]) * kamRef.current.k < 4) return;
          neueKarte(x, y, s.von);
        }
        return;
      }
      if (s.art === "stift") {
        const letzter = s.stiftPunkte?.at(-1);
        const ende = inWelt(e.clientX, e.clientY);
        s.punkte.push(ende);
        // On stylus lift Windows Ink reports pressure 0; inherit the last sampled pressure to avoid a width spike.
        const druckWert =
          e.pointerType === "pen" && e.pressure === 0 && letzter
            ? letzter.pressure
            : extractWorldPoints(e.nativeEvent ?? e, inWelt).at(-1)?.pressure ?? 0.5;
        s.stiftPunkte?.push({ x: ende[0], y: ende[1], pressure: druckWert });
        return legeStrich(s.punkte, s.ton, s.stiftPunkte, s.zeigerArt);
      }
      s.punkte.push(inWelt(e.clientX, e.clientY));
      male({ ...s, fertig: true });
      // His circle is fleeting like the tutor's signs: it fades by itself and never lies on the board.
      verblasst.current = setTimeout(() => male(null), 2000 / tempo.wert());
      return zeigeAuf(s.punkte);
    }
    const z = zug.current;
    if (z?.zeiger === e.pointerId) {
      zug.current = null;
      wendeDragZurueck();
      let [dx, dy] = zugWeg(z, e);
      // Nothing overlaps unless he allows it: on release a tile, or a group with its tiles, gives way to the
      // nearest free spot and glides there (while dragging it may pass over).
      const k = kisten.get(z.el.id);
      if (e.type === "pointerup" && (Math.round(dx / EINHEIT) || Math.round(dy / EINHEIT)) && !z.groesse && !z.seite && !ueberlappen && k && !liegtFrei(z.el)) {
        const mit = new Set([z.el.id, ...z.mit.map((m) => m.id)]);
        const gruppe = istGruppe(z.el);
        const andere = elemente.flatMap((x) => (mit.has(x.id) || liegtFrei(x) || (!gruppe && istGruppe(x)) ? [] : (kisten.get(x.id) ?? [])));
        const [ax, ay] = ausweichen({ ...k, x: k.x + dx, y: k.y + dy }, andere, EINHEIT, EINHEIT);
        if (ax || ay) {
          [dx, dy] = [dx + ax, dy + ay];
          gleite();
        }
      }
      const ev = e.type !== "pointerup" ? null
        : z.seite && z.box ? groesseNeu(z.el, z.box, z.seite, dx, dy)
        : z.groesse && z.el.art === "ausschnitt" ? ausschnittGroesse(z.el, dx) : verschoben(z.el, dx, dy);
      // Snapped to whole units, as written, until the new state comes.
      if (ev && !z.groesse) {
        setVersatz({
          id: z.el.id,
          dx: Math.round(dx / EINHEIT) * EINHEIT,
          dy: Math.round(dy / EINHEIT) * EINHEIT,
          groesse: z.groesse,
          seite: z.seite,
          box: z.box,
          mit: z.mit.map((m) => m.id),
        });
      } else if (imZug.current) {
        setVersatz(null);
      }
      // A group takes the tiles in it along (point 38).
      if (ev && z.mit.length) return schreibeAlle([ev, ...z.mit.flatMap((m) => verschoben(m, dx, dy) ?? [])] as BrettEreignis[]);
      return schreibe(ev);
    }
    const warKam = zeiger.current.delete(e.pointerId);
    abstand.current = 0;
    if (warKam && zeiger.current.size === 0) syncKam();
  };

  // Ctrl+Z undoes, Ctrl+Y / Ctrl+Shift+Z redoes, and Delete/Backspace removes the selected tile even when focus is outside `.brett` (#1761, 3006).
  const zurueckRef = useRef({ id: stand.id, aendern });
  zurueckRef.current = { id: stand.id, aendern };
  const loescheRef = useRef<(() => boolean) | null>(null);
  useEffect(() => {
    if (!aendern) return;
    const beimZurueck = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || istImeKomposition(e) || istAltGr(e)) return;
      if (istTextEingabeAktiv(e) || obersterDialog() || !raum.current?.isConnected) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === "Delete" || e.key === "Backspace")) {
        if (e.target instanceof Node && raum.current?.closest(".brett")?.contains(e.target)) return;
        if (loescheRef.current?.()) e.preventDefault();
        return;
      }
      const aktion = verlaufKuerzel(e);
      if (!aktion) return;
      e.preventDefault();
      const { id, aendern: schreibeFn } = zurueckRef.current;
      const lauf = aktion === "undo" ? werkzeug.zurueck(id, schreibeFn!) : werkzeug.vorwaerts(id, schreibeFn!);
      lauf.catch((f) => setFehler(String(f)));
    };
    window.addEventListener("keydown", beimZurueck);
    return () => window.removeEventListener("keydown", beimZurueck);
  }, [!!aendern]);

  const zoomMitte = (f: number) => {
    if (menueRef.current) setMenue(null);
    const { x, y, b, h } = groesse();
    setze((k) => zoomUm(k, f, x + b / 2, y + h / 2));
  };
  const taste = (e: KeyboardEvent) => {
    if (e.defaultPrevented || istImeKomposition(e) || istTextEingabeAktiv(e.nativeEvent)) return;
    if (glossarOffen && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setGlossarOffen(false);
      return;
    }
    if (entwurf && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      abbruchEntwurf.current = true;
      setEntwurf(null);
      setFehler(null);
      return;
    }
    if (abdecken.aktiv && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      abdecken.beenden();
      return;
    }
    if ((kachel || verbindung) && (e.key === "Escape" || e.key === "Delete" || e.key === "Backspace")) {
      e.preventDefault();
      if (e.key === "Escape") return setWahl(null);
      return entferneGewaehlte();
    }
    if (istAltGr(e)) return;
    const verlaufAktion = aendern ? verlaufKuerzel(e) : null;
    if (verlaufAktion && aendern) {
      e.preventDefault();
      const lauf = verlaufAktion === "undo" ? werkzeug.zurueck(stand.id, aendern) : werkzeug.vorwaerts(stand.id, aendern);
      lauf.catch((f) => setFehler(String(f)));
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const schub = e.shiftKey ? 240 : 60;
    const tat: Record<string, () => void> = {
      ArrowLeft: () => setze((k) => ({ ...k, x: k.x + schub })),
      ArrowRight: () => setze((k) => ({ ...k, x: k.x - schub })),
      ArrowUp: () => setze((k) => ({ ...k, y: k.y + schub })),
      ArrowDown: () => setze((k) => ({ ...k, y: k.y - schub })),
      "+": () => zoomMitte(1.25),
      "=": () => zoomMitte(1.25),
      "-": () => zoomMitte(0.8),
      "0": () => zeige(null),
      z: () => zumSchritt(),
      Z: () => zumSchritt(),
    };
    if (!tat[e.key]) return;
    e.preventDefault();
    if (menueRef.current) setMenue(null);
    folge(false);
    tat[e.key]();
  };

  // The chosen tile and its bar (0.8.9, A1). A stroke has no box of its own to stand above.
  const kachel = wz === "schieben" ? anzeigeElemente.find((x) => x.id === wahl && x.art !== "strich") : undefined;
  kachelIdRef.current = kachel?.id ?? null;
  useEffect(() => {
    if (!aktivAufgabeId) return;
    const erlaubte = new Set(anzeigeElemente.map((el) => el.id));
    setWahl((alt) => (alt && !erlaubte.has(alt) ? null : alt));
    setMehr((alt) => (alt.some((id) => !erlaubte.has(id)) ? alt.filter((id) => erlaubte.has(id)) : alt));
  }, [aktivAufgabeId, anzeigeElemente]);
  // The chosen tiles lie in front of the others (feedback 5. 12.). A mark, not a new order:
  // moving their nodes would reload an applet's frame. `.brett-ebene` stays above them.
  const vorn = kachel ? gewaehlte.join(" ") : "";
  useLayoutEffect(() => {
    const welt = raum.current;
    if (!welt || !vorn) return;
    const els = vorn.split(" ").flatMap((id) => [...welt.querySelectorAll(`.brett-el[data-id="${CSS.escape(id)}"]`)]);
    for (const el of els) el.setAttribute("data-vorn", "");
    return () => els.forEach((el) => el.removeAttribute("data-vorn"));
  }, [vorn, anzeigeElemente]);
  // Signalling (0.8.55, D2) and field marks (0.8.56, D2b): the newest piece, Feld B breaking
  // points, and Feld C covered tutor elements. Set again when a lazy tile swaps in.
  const blickMit = blick?.mit?.join(" ");
  // Without a block the tile he went to is where he is: it carries the accent frame (#3107).
  const ortId = blick?.id ?? fahrZiel;
  const aktiv = useMemo(
    () => new Set(signal(elemente, ortId ? { id: ortId, mit: blickMit ? blickMit.split(" ") : undefined } : undefined)),
    // `blick` is a new object each render; its id and `mit` are what count.
    [elemente, ortId, blickMit],
  );
  const analyse = stand.feld_analyse;
  const [glossarOffen, setGlossarOffen] = useState(false);
  const [feldCVerdeckt, setFeldCVerdeckt] = useState(false);
  useEffect(() => {
    setGlossarOffen(false);
    setFeldCVerdeckt(false);
  }, [stand.id]);
  // Keyed on value (like `rahmenSchluessel`) so moving one tile does not re-render every `kasten`.
  const feldA = analyse?.feld_a;
  const feldC = analyse?.feld_c;
  const paare = (s: string) =>
    s
      ? s.split("\n").map((z) => {
          const [begriff, formel] = z.split("\t");
          return { begriff, formel };
        })
      : [];
  const uebersetzungsSchluessel = (analyse?.uebersetzungen ?? []).map((u) => `${u.begriff}\t${u.formel}`).join("\n");
  const uebersetzungen = useMemo(() => paare(uebersetzungsSchluessel), [uebersetzungsSchluessel]);
  const glossarSchluessel = (analyse?.glossar ?? []).map((u) => `${u.begriff}\t${u.formel}`).join("\n");
  const glossar = useMemo(() => paare(glossarSchluessel), [glossarSchluessel]);
  const bruchstellenSchluessel = (analyse?.bruchstellen ?? []).join("\0");
  const bruchstellen = useMemo(
    () => new Set(bruchstellenSchluessel ? bruchstellenSchluessel.split("\0") : []),
    [bruchstellenSchluessel],
  );
  const feldCTutorSchluessel = (analyse?.feld_c_tutor_ids ?? []).join("\0");
  const feldCTutorIds = useMemo(
    () => new Set(feldCTutorSchluessel ? feldCTutorSchluessel.split("\0") : []),
    [feldCTutorSchluessel],
  );
  const feldSteuerung = useMemo(
    () => ({
      feldA,
      uebersetzungen,
      glossar,
      glossarOffen,
      setGlossarOffen,
      feldC,
      feldCVerdeckt,
      setFeldCVerdeckt,
    }),
    [feldA, uebersetzungen, glossar, glossarOffen, feldC, feldCVerdeckt],
  );
  const verdeckt = useMemo(
    () => (feldCVerdeckt ? feldCTutorIds : new Set<string>()),
    [feldCVerdeckt, feldCTutorIds],
  );
  useLayoutEffect(() => {
    const wurzel = welt.current;
    if (!wurzel || (!aktiv.size && !bruchstellen.size && !verdeckt.size)) return;
    const markiere = (el: Element) => {
      if (!(el instanceof HTMLElement)) return;
      const id = el.dataset.id;
      if (!id) return;
      if (aktiv.has(id) && el.dataset.signal !== "aktiv") el.dataset.signal = "aktiv";
      if (bruchstellen.has(id) && el.dataset.bruchstelle !== "ja") el.dataset.bruchstelle = "ja";
      if (verdeckt.has(id) && el.dataset.verdeckt !== "ja") {
        el.dataset.verdeckt = "ja";
        el.setAttribute("aria-hidden", "true");
        el.setAttribute("inert", "");
      }
    };
    const ids = new Set([...aktiv, ...bruchstellen, ...verdeckt]);
    for (const id of ids) {
      for (const el of wurzel.querySelectorAll(`.brett-el[data-id="${CSS.escape(id)}"]`)) markiere(el);
    }
    const beobachter = new MutationObserver((liste) => {
      for (const m of liste) {
        for (const n of m.addedNodes) {
          if (n instanceof Element && n.matches(".brett-el[data-id]")) markiere(n);
        }
      }
    });
    // All `.brett-el[data-id]` nodes are direct children of `.brett-welt`; skip internal tile edits (#3116).
    beobachter.observe(wurzel, { childList: true });
    return () => {
      beobachter.disconnect();
      wurzel.querySelectorAll<HTMLElement>("[data-signal]").forEach((el) => delete el.dataset.signal);
      wurzel.querySelectorAll<HTMLElement>("[data-bruchstelle]").forEach((el) => delete el.dataset.bruchstelle);
      wurzel.querySelectorAll<HTMLElement>("[data-verdeckt]").forEach((el) => {
        delete el.dataset.verdeckt;
        el.removeAttribute("aria-hidden");
        el.removeAttribute("inert");
      });
    };
  }, [aktiv, bruchstellen, verdeckt]);
  const entferne = (el: BrettLiegend) => {
    if (el.wer !== "ich") return setHinweis(nurEigenes);
    setWahl(null);
    schreibe({ art: "brett_weg", wer: "ich", id: el.id });
  };
  const entferneGewaehlte = () => {
    if (kachel) {
      // Several chosen: all of his go in one step, one "Rückgängig" takes them back (BR2).
      if (gewaehlte.length > 1) {
        const eigene = elemente.filter((x) => gewaehlte.includes(x.id) && x.wer === "ich");
        if (eigene.length < gewaehlte.length) setHinweis(nurEigenes);
        setWahl(null);
        if (eigene.length) schreibeAlle(eigene.map((x) => ({ art: "brett_weg", wer: "ich", id: x.id })));
        return;
      }
      entferne(kachel);
      return;
    }
    if (verbindung) loescheVerbindung();
  };
  loescheRef.current = () => {
    if (entwurf || menueRef.current || (!kachel && !verbindung)) return false;
    entferneGewaehlte();
    return true;
  };
  // Use the same live boxes for the frame and the connections during a drag.
  const kistenJetzt = useMemo(() => {
    if (!versatz) return kisten;
    const k = kisten.get(versatz.id);
    if (!k) return kisten;
    const el = elemente.find((e) => e.id === versatz.id);
    if (versatz.groesse && el?.art === "ausschnitt") {
      const f = ausschnittGroesse(el, versatz.dx)?.felder;
      return f ? new Map(kisten).set(el.id, { ...k, b: f.b * EINHEIT, h: f.h * EINHEIT }) : kisten;
    }
    const neu = new Map(kisten);
    for (const id of [versatz.id, ...(versatz.mit ?? [])]) {
      const m = kisten.get(id);
      const [dx, dy, db, dh] = zugDelta(versatz, elemente.find((e) => e.id === id));
      if (m) neu.set(id, { x: m.x + dx, y: m.y + dy, b: m.b + db, h: m.h + dh });
    }
    return neu;
  }, [elemente, kisten, versatz]);
  const kisteJetzt = (id: string) => kistenJetzt.get(id);
  const leisteBei = kachel && kisteJetzt(kachel.id);
  const randBei = aendern && wz === "schieben" && !versatz && (!spur || spur.fertig) && (randKachel ?? kachel?.id);
  const randKiste = randBei ? kisteJetzt(randBei) : undefined;
  const beruehreKachel = (e: PointerEvent) => {
    if (!aendern || zeigerWerkzeug(wz, e.pointerType, true, handballenStand()) !== "schieben" || e.pointerType === "touch") return;
    const ziel = e.target as Element;
    const id = ziel.closest<SVGCircleElement>("[data-verbinde-von]")?.dataset.verbindeVon ?? ziel.closest<HTMLElement>("[data-id]")?.dataset.id;
    setRandKachel(id && elemente.some((el) => el.id === id && VERBINDUNGS_KACHELN.has(el.art)) ? id : null);
  };

  const doppel = (e: MouseEvent) => {
    if (wz !== "schieben" || !aendern) return;
    const ziel = e.target as Element;
    const v = ziel.closest<HTMLElement>("[data-verbindung]")?.dataset.verbindung;
    if (v) return bearbeiteVerbindung(v);
    if (ziel.closest("[data-verbinde-von]")) return;
    const notiz = ziel.closest<HTMLElement>(".brett-notiz");
    if (notiz?.dataset.id && !ziel.closest("button, [role=link], .brett-notiz-name, .brett-notiz-name-feld")) {
      setWahl(notiz.dataset.id);
      setNotizEdit(notiz.dataset.id);
      return;
    }
    const titel = ziel.closest(".brett-gruppe-titel")?.closest<HTMLElement>("[data-id]")?.dataset.id;
    const gruppe = titel ? elemente.find((x) => x.id === titel) : undefined;
    if (gruppe && istGruppe(gruppe)) return benenne(gruppe as unknown as GruppeEl);
    // An empty spot does nothing on a double click (feedback 5. 12., KD1): a note comes from the
    // tool or the menu, never from a slip of the finger.
  };
  const benenne = (g: GruppeEl) => setEntwurf({ x: g.x * EINHEIT, y: g.y * EINHEIT, text: g.titel ?? GRUPPE, id: g.id, gruppe: true });
  // A new card at world pixel (x, y), at once to write in (point 29); its file lies beside the whiteboard.
  const karteHier = (x: number, y: number) => {
    const kachel = neueKarte(x, y);
    setWahl(kachel);
    setNotizEdit(kachel);
  };
  // Drawn at once under its own ID (#2439, under 50 ms instead of waiting for file, log and watch);
  // the core saves it meanwhile. Refused: the card goes again and the reason shows, nothing is lost.
  const neueKarte = (x: number, y: number, von?: string) => {
    const brettId = stand.id;
    const kachel = neueId();
    const [kx, ky] = [Math.round(x / EINHEIT), Math.round(y / EINHEIT)];
    setFehler(null);
    setHinweis(null);
    setWartend((w) => [...w, { art: "notiz", wer: "ich", id: kachel, ziel: "", x: kx, y: ky, b: KARTE[0], h: KARTE[1] }]);
    void brettKarteAnlegen(brettId, kx, ky, kachel, von).then(
      (antwort) => {
        // Also clears the board's own dateienCache via the listener in ./flaeche.
        window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
        werkzeug.merke(brettId, { zurueck: [{ art: "brett_weg", wer: "ich", id: kachel }] });
        if (standIdRef.current === brettId && antwort?.datei) {
          setWartend((w) => w.map((e) => (e.id === kachel && e.art === "notiz" && !e.ziel ? { ...e, ziel: antwort.datei } : e)));
        }
      },
      (f) => {
        setWartend((w) => w.filter((e) => e.id !== kachel));
        if (standIdRef.current === brettId) {
          setWahl((w) => (w === kachel ? null : w));
          setNotizEdit((n) => (n === kachel ? null : n));
          setFehler(String(f));
        }
      },
    );
    return kachel;
  };
  // A file chosen in "… aus Cortex hinzufügen": a note or a PDF as its tile, a picture stored like a pasted one (point 31).
  const legeDatei = (vault: string, d: Datei, x: number, y: number) => {
    const endung = d.pfad.split(".").at(-1)!.toLowerCase();
    if (endung === "md" || endung === "pdf") return schreibe(dateiKachel(endung === "md" ? "notiz" : "pdf", d.kennung, x, y, neueId()));
    explorerApi.lesen(vault, d.kennung).then(
      (daten) => einfuegen.current(new File([daten], d.pfad.split("/").at(-1)!, { type: BILD[endung as keyof typeof BILD] }), [x, y]),
      (f) => setFehler(String(f)),
    );
  };
  const treffer = async (x: number, y: number) => {
    const bilder = (await cortexDateien(stand.cortex, "medien"))
      .filter(({ datei }) => !/\.pdf$/i.test(datei.pfad))
      .map(({ vault, datei }) => ({ name: datei.pfad.split("/").at(-1)!, pfad: datei.pfad, waehle: () => legeDatei(vault, datei, x, y) }));
    // Another whiteboard of the Cortex is a medium too (Teil 4); the core refuses one that would contain itself.
    const bretter = (await whiteboardsListe()).filter((w) => w.id !== stand.id && (!stand.cortex || w.cortex === stand.cortex));
    return [...bilder, ...bretter.map((w) => ({ name: w.titel, pfad: `Whiteboard ${w.titel} ${w.id}`, waehle: () => schreibe(dateiKachel("brett", w.id, x, y, neueId())) }))];
  };
  // "Einfügen" (point 32): a picture from the clipboard, else its text, at the place of the pointer.
  const einfuegenBei = (x: number, y: number) =>
    void tauriBildLesen().then(async (bild) => {
      if (bild) return einfuegen.current(bild, [x, y]);
      const text = [...(await readText().catch(() => ""))].slice(0, 2000).join("");
      const ev = eigenerText(text, x, y, neueId());
      if (ev) schreibe(ev);
      else
        setHinweis(
          uebersetze(
            sprache,
            "In der Zwischenablage liegt nichts zum Einfügen.",
            "Nothing in the clipboard to paste.",
          ),
        );
    });
  const zuMenue = useCallback(() => setMenue(null), []);
  const flaechenMenue = (wo: { links: number; oben: number; welt: [number, number] }): Inhalt => {
    const [x, y] = wo.welt;
    // The same picker as in the sidebar, over the files the board knows (WBB3).
    const datei = () => setMenue({ ...wo, inhalt: { art: "datei", cortex: stand.cortex, laden: lesbareDateien, waehle: ({ vault, datei: d }) => legeDatei(vault, d, x, y) } });
    const bild = () =>
      setMenue({
        ...wo,
        inhalt: {
          art: "suche",
          name: uebersetze(sprache, "Bild / Whiteboard", "Image / Whiteboard"),
          treffer: () => treffer(x, y),
        },
      });
    return {
      art: "zeilen",
      gruppen: [
        {
          name: uebersetze(sprache, "Hinzufügen", "Add"),
          zeilen: [
            { name: uebersetze(sprache, "Text einfügen", "Insert text"), symbol: "text", aus: !aendern, tu: () => setEntwurf({ x, y }) },
            { name: uebersetze(sprache, "Formel einfügen", "Insert formula"), symbol: "formel", aus: !aendern, tu: () => setEntwurf({ x, y, formel: true }) },
            {
              name: uebersetze(sprache, "Karte hinzufügen", "Add card"),
              symbol: "plus",
              aus: !aendern || !stand.cortex,
              titel: stand.cortex ? undefined : uebersetze(sprache, "Nur auf einem Whiteboard mit Cortex", "Only on a whiteboard with a Cortex"),
              tu: () => karteHier(x, y),
            },
            {
              name: uebersetze(sprache, "Datei einfügen", "Insert file"),
              symbol: "ordner",
              aus: !aendern,
              titel: uebersetze(sprache, "PDF oder Notiz als Kachel", "PDF or note as tile"),
              tu: datei,
            },
            { name: uebersetze(sprache, "Bild / Whiteboard hinzufügen", "Add image / whiteboard"), symbol: "anhang", aus: !aendern, tu: bild },
            { name: uebersetze(sprache, "Webseite / Link", "Website / Link"), symbol: "verbindung", aus: !aendern, tu: () => setEntwurf({ x, y, web: true }) },
            { name: uebersetze(sprache, "Gruppe erstellen", "Create group"), symbol: "ordner", aus: !aendern, tu: () => schreibe(gruppeLegen(neueId(), [], x, y)) },
          ],
        },
        {
          name: uebersetze(sprache, "Starten", "Start"),
          zeilen: [
            { name: uebersetze(sprache, "Lektion erstellen", "Create lesson"), symbol: "buch", tu: () => void lektionFenster.oeffne({ cortex: stand.cortex }) },
            { name: uebersetze(sprache, "Übung erstellen", "Create exercise"), symbol: "aufgaben", tu: () => void lektionFenster.oeffne({ uebung: true, cortex: stand.cortex }) },
          ],
        },
        {
          name: uebersetze(sprache, "Bearbeiten", "Edit"),
          zeilen: [
            { name: uebersetze(sprache, "Rückgängig", "Undo"), symbol: "zurueck", aus: !aendern || werkzeug.tiefe(stand.id) === 0, tu: () => void (aendern && werkzeug.zurueck(stand.id, aendern).catch((f) => setFehler(String(f)))) },
            { name: uebersetze(sprache, "Einfügen", "Paste"), symbol: "ausschnitt", aus: !aendern, tu: () => einfuegenBei(x, y) },
          ],
        },
        {
          name: uebersetze(sprache, "Ansicht", "View"),
          zeilen: [
            { name: uebersetze(sprache, "Am Raster ausrichten", "Snap to grid"), symbol: "uebersicht", haken: ausrichten.raster, tu: () => setAusrichten((a) => ({ ...a, raster: !a.raster })) },
            { name: uebersetze(sprache, "An Objekten ausrichten", "Snap to objects"), symbol: "griff", haken: ausrichten.objekte, tu: () => setAusrichten((a) => ({ ...a, objekte: !a.objekte })) },
            { name: uebersetze(sprache, "Überlappen erlauben", "Allow overlap"), symbol: "kopieren", haken: ueberlappen, tu: () => setUeberlappen(!ueberlappen) },
            { name: uebersetze(sprache, "Schreib-Coach", "Writing Coach"), symbol: "haken", haken: coachAn, tu: () => setCoachAn(!coachAn) },
            { name: uebersetze(sprache, "Nur Leseansicht", "Read-only view"), symbol: "buch", haken: nurLesen, tu: () => setNurLesen((n) => !n) },
          ],
        },
      ],
    };
  };
  // Right click (Teil 6): on the plane its menu, on a tile "Gruppe erstellen" around the chosen ones.
  const kontext = (e: MouseEvent) => {
    if (tempRadierer.current || Date.now() <= tempRadiererBis.current) {
      e.preventDefault();
      return;
    }
    const ziel = e.target as Element;
    if (!aendernVon || wz !== "schieben" || ziel.closest("input, textarea, [contenteditable], .kachel-leiste")) return;
    e.preventDefault();
    const box = raum.current!.getBoundingClientRect();
    const wo = { links: e.clientX - box.left, oben: e.clientY - box.top, welt: inWelt(e.clientX, e.clientY) };
    const id = ziel.closest<HTMLElement>("[data-id]")?.dataset.id;
    if (!id) return setMenue({ ...wo, inhalt: flaechenMenue(wo) });
    if (!aendern) return;
    const um = gewaehlte.includes(id) ? gewaehlte : [id];
    if (!gewaehlte.includes(id)) {
      setWahl(id);
      setMehr([]);
    }
    const auswahlKisten = um.flatMap((i) => kisteJetzt(i) ?? []);
    const eigene = elemente.filter((x) => um.includes(x.id) && x.wer === "ich");
    setMenue({
      ...wo,
      inhalt: {
        art: "zeilen",
        gruppen: [
          {
            name: uebersetze(sprache, "Kacheln", "Tiles"),
            zeilen: [
              {
                name:
                  um.length > 1
                    ? uebersetze(sprache, "Auswahl einpassen", "Fit selection")
                    : uebersetze(sprache, "Auf die Kachel zoomen", "Zoom to tile"),
                symbol: "vergroessern",
                tu: () => {
                  folge(false);
                  zeige(um, true, kisten, um.length === 1 ? passeKachel : rahme);
                },
              },
              { name: uebersetze(sprache, "Gruppe erstellen", "Create group"), symbol: "ordner", tu: () => schreibe(gruppeLegen(neueId(), auswahlKisten)) },
              {
                name: uebersetze(sprache, "Löschen", "Delete"),
                symbol: "papierkorb",
                aus: eigene.length === 0,
                titel: eigene.length === 0 ? nurEigenes : undefined,
                tu: () => {
                  if (eigene.length < um.length) setHinweis(nurEigenes);
                  setWahl(null);
                  if (eigene.length === 1) schreibe({ art: "brett_weg", wer: "ich", id: eigene[0].id });
                  else if (eigene.length > 1) schreibeAlle(eigene.map((x) => ({ art: "brett_weg", wer: "ich", id: x.id })));
                },
              },
            ],
          },
        ],
      },
    });
  };
  const klick = (e: MouseEvent) => {
    const v = (e.target as Element).closest<HTMLElement>("[data-verbindung]")?.dataset.verbindung;
    if (aendern && wz === "schieben" && v) {
      raum.current?.focus({ preventScroll: true });
      return setWahl(v);
    }
    if ((wz !== "text" && wz !== "formel") || (e.target as Element).closest("button, input, textarea")) return;
    const [x, y] = inWelt(e.clientX, e.clientY);
    setEntwurf({ x, y, formel: wz === "formel" });
    // One at a time, then back to moving: the click beside the field only lays it.
    werkzeug.setze("schieben");
  };

  // Which tiles get a frame, by value: a new state with the same frames renders no tile again (audit 0.6, finding 2).
  const haken = useContext(AbgehaktKontext);
  const rahmenSchluessel = useMemo(() => JSON.stringify([...rahmenTitel(elemente, teile, haken, hilfe1.koepfe, sprache)]), [elemente, teile, haken, hilfe1, sprache]);
  const rahmen = useMemo(() => new Map<string, string>(JSON.parse(rahmenSchluessel)), [rahmenSchluessel]);
  // Not on every frame of a pan: only when the tiles or their boxes change.
  const skizzenRahmen = useMemo(() => skizzen(anzeigeElemente, kisten), [anzeigeElemente, kisten]);
  const { rasterRahmen, rechenRahmen } = useMemo(() => {
    const rasterMap = new Map<string, Kiste[]>();
    const rechenMap = new Map<string, Kiste[]>();
    for (const el of anzeigeElemente) {
      const k = kistenJetzt.get(el.id);
      if (!k) continue;
      const r = (el as { raster?: string }).raster;
      if (r) {
        const liste = rasterMap.get(r);
        if (liste) liste.push(k);
        else rasterMap.set(r, [k]);
      }
      const rr = (el as { rechenrahmen?: string }).rechenrahmen;
      if (rr) {
        const liste = rechenMap.get(rr);
        if (liste) liste.push(k);
        else rechenMap.set(rr, [k]);
      }
    }
    const zuHuellen = (m: Map<string, Kiste[]>) => {
      const out: { name: string; h: Kiste }[] = [];
      for (const [name, ks] of m) {
        const h = huelle(ks);
        if (h) out.push({ name, h });
      }
      return out;
    };
    return { rasterRahmen: zuHuellen(rasterMap), rechenRahmen: zuHuellen(rechenMap) };
  }, [anzeigeElemente, kistenJetzt]);
  // A label or part of a sketch: its bar stands above the sketch's frame, not over the drawing (test 29. 11., R3).
  const anSkizze = useMemo(() => skizzeVon(elemente), [elemente]);
  const skizzeDerWahl = kachel && skizzenRahmen.find(({ id }) => id === kachel.id || id === anSkizze.get(kachel.id));
  const gerahmtStand = gerahmt.current === stand.id || gerahmt.current?.startsWith(`${stand.id}:`);
  const letzteSichtbarRef = useRef<BrettLiegend[]>([]);
  const sichtbareElemente = useMemo(() => {
    const behalteStabil = (neu: BrettLiegend[]) => {
      const alt = letzteSichtbarRef.current;
      if (alt.length === neu.length && neu.every((el, i) => el === alt[i])) return alt;
      letzteSichtbarRef.current = neu;
      return neu;
    };
    // Fail open before initial board framing or when viewport is 0x0 (first render, jsdom tests).
    if (!gerahmtStand || viewport.breite <= 0 || viewport.hoehe <= 0) return behalteStabil([...anzeigeElemente]);
    const immerSichtbar = new Set<string>();
    if (fokusKachelId) immerSichtbar.add(fokusKachelId);
    for (const id of mehr) immerSichtbar.add(id);
    // Culling the tile would close the editor he is writing in.
    for (const id of aufgeklappt) immerSichtbar.add(id);
    if (versatz) {
      immerSichtbar.add(versatz.id);
      for (const id of versatz.mit ?? []) immerSichtbar.add(id);
    }
    if (notizEdit) immerSichtbar.add(notizEdit);
    if (entwurf?.id) immerSichtbar.add(entwurf.id);
    if (blick?.id) {
      immerSichtbar.add(blick.id);
      if (blickMit) {
        for (const id of blickMit.split(" ")) immerSichtbar.add(id);
      }
    }
    for (const w of wartend) immerSichtbar.add(w.id);

    const kacheln = anzeigeElemente.map((el) => {
      const gespeichert = rohKistenRef.current.get(el.id);
      // Unmeasured or modified elements mount once so messen() records their fresh DOM box before culling.
      const veraendert = !kistenJetzt.has(el.id) || (gespeichert !== undefined && gespeichert.sig !== elementSignatur.get(el.id));
      if (veraendert) immerSichtbar.add(el.id);
      return {
        ...elementGeometrie(amPlatz(el), veraendert ? undefined : kistenJetzt.get(el.id)),
        el,
      };
    });
    return behalteStabil(
      ermittleSichtbareKacheln(kacheln, {
        kamera: { x: kam.x, y: kam.y, zoom: kam.k },
        viewport,
        overscanPx: STANDARD_OVERSCAN_PX,
        fokusId: wahl ?? fokusKachelId,
        immerSichtbarIds: immerSichtbar,
      }).map((k) => k.el),
    );
  }, [
    gerahmtStand,
    anzeigeElemente,
    elementSignatur,
    viewport,
    kam.x,
    kam.y,
    kam.k,
    wahl,
    fokusKachelId,
    mehr,
    aufgeklappt,
    versatz,
    notizEdit,
    entwurf?.id,
    blick?.id,
    blickMit,
    wartend,
    kistenJetzt,
    schub,
  ]);
  const ebene = useMemo(
    () =>
      sichtbareElemente.map((el) => {
        const da = amPlatz(el);
        const v =
          versatz?.id !== el.id && !versatz?.mit?.includes(el.id)
            ? da
            : versatz.id === el.id && versatz.groesse && da.art === "ausschnitt"
              ? { ...da, ...ausschnittGroesse(da, versatz.dx)?.felder }
              : versatz.id === el.id && versatz.seite && versatz.box
                ? vergroessert(da, versatz.box, zugDelta(versatz, el))
                : versetzt(da, versatz.dx / EINHEIT, versatz.dy / EINHEIT);
        if (v.art !== "notiz") return <Karte key={el.id} el={v} />;
        const style = { left: v.x * EINHEIT, top: v.y * EINHEIT, width: v.b * EINHEIT, height: v.h * EINHEIT };
        return (
          <Suspense key={el.id} fallback={<Platzhalter id={el.id} art="notiz" name="Notiz wird geladen …" style={style} />}>
            <Karte key={v.ziel} el={v} />
          </Suspense>
        );
      }),
    [sichtbareElemente, versatz, schub],
  );
  // Tiles out of view become light boxes (#580); watched again whenever the tiles are rendered anew.
  useEffect(() => (welt.current && raum.current ? beobachteWeg(welt.current, raum.current) : undefined), [ebene]);
  // Observe only newly mounted tile DOM nodes and unobserve detached ones so pan/zoom never triggers full-board RO churn (#2674, #3116).
  useEffect(() => {
    if (!waechst || !welt.current) return;
    const aktuell = new Set<HTMLElement>();
    for (const n of welt.current.children as Iterable<HTMLElement>) {
      if (!n.dataset.id) continue;
      aktuell.add(n);
      if (!waechstKnotenRef.current.has(n)) {
        waechst.observe(n);
        waechstKnotenRef.current.add(n);
      }
    }
    for (const n of waechstKnotenRef.current) {
      if (!aktuell.has(n)) {
        waechst.unobserve(n);
        waechstKnotenRef.current.delete(n);
      }
    }
  }, [ebene, waechst]);
  const strecken = useMemo(() => {
    const erlaubteIds = aktivAufgabeId ? new Set(anzeigeElemente.map((e) => e.id)) : null;
    const kacheln = anzeigeElemente.filter((e) => VERBINDUNGS_KACHELN.has(e.art) && kistenJetzt.has(e.id));
    const boxen = kacheln.map((e) => kistenJetzt.get(e.id)!);
    // A label keeps off the tiles, their feedback flags and the labels placed before it (BL1).
    const hindernisse = [...boxen, ...boxen.map(flagge)];
    return verbindungen.flatMap((v) => {
      if (erlaubteIds && (!erlaubteIds.has(v.von) || !erlaubteIds.has(v.nach))) return [];
      const a = kistenJetzt.get(v.von), b = kistenJetzt.get(v.nach);
      if (!a || !b) return [];
      const weg = umweg(a, b, boxen.filter((k) => k !== a && k !== b), EINHEIT, v.seite, v.von_seite);
      const i = Math.floor((weg.length - 2) / 2);
      const [p, q] = [weg[i], weg[i + 1]];
      const kurve = v.wer === "ich" ? verbindungsPfad(weg, a, b) : null;
      const zentrum = kurve?.zentrum ?? { x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2 };
      const zeichen = (v.text ?? "").replace(/\\[a-zA-Z]+|[$\\{}^_]/g, "").length;
      const groesse: [number, number] = [zeichen * 9 + 8, 26];
      const ecke = v.wer === "tutor" ? beschriftung(p, q, groesse, hindernisse) : [zentrum.x, zentrum.y];
      if (v.wer === "tutor" && zeichen) hindernisse.push({ x: ecke[0], y: ecke[1], b: groesse[0], h: groesse[1] });
      return [{ v, weg, kurve, ecke, zentrum }];
    });
  }, [verbindungen, kistenJetzt, anzeigeElemente, aktivAufgabeId]);
  const verbindungsLeisteBei = verbindung && strecken.find(({ v }) => v.id === verbindung.id)?.zentrum;
  const leisteSchluessel = verbindung && verbindungsLeisteBei ? `v:${verbindung.id}` : kachel && leisteBei ? `k:${kachel.id}` : null;
  useLayoutEffect(() => {
    leisteElRef.current = leisteSchluessel ? raum.current?.querySelector<HTMLElement>(":scope > .kachel-leiste") ?? null : null;
    if (leisteSchluessel) {
      leisteGrenzenCacheRef.current = leisteGrenzenRef.current();
      if (raum.current) raumRectRef.current = raum.current.getBoundingClientRect();
    }
  }, [leisteSchluessel]);

  // Exercise data and hint stay pinned in view when their tile leaves the viewport (0.7, Z3-A, test point 31).
  const [angabenZu, setAngabenZu] = useState(false);
  const angaben = useMemo(() => (istUebung ? uebungAngaben(stand) : []), [istUebung, stand]);
  const freiAngaben = istUebung && angaben.length > 0 ? groesse() : null;
  const angabenDraussen = freiAngaben
    ? angaben.filter((el) => {
        const k = kisten.get(el.id);
        if (!k) return false;
        const x0 = k.x * kam.k + kam.x;
        const y0 = k.y * kam.k + kam.y;
        return x0 < freiAngaben.x || y0 < freiAngaben.y || x0 + k.b * kam.k > freiAngaben.x + freiAngaben.b || y0 + k.h * kam.k > freiAngaben.y + freiAngaben.h;
      })
    : [];

  // Dot grid that moves with the camera; spacing grows in steps so it never turns into a grey wash.
  // Its own layer moved by `transform`: changing a background together with the world repainted
  // the whole board each frame (audit 0.6, finding 1: 244 instead of 29 ms).
  const raster = rasterStil(kam);

  const zoomZurueck = () => {
    if (menueRef.current) setMenue(null);
    const { x, y, b, h } = groesse();
    setze((k) => zoomUm(k, 1 / k.k, x + b / 2, y + h / 2));
  };
  const steuerung = (
    // Captured, so "Zum Tutor" below can follow again after it.
    <div className="brett-steuerung" role="toolbar" aria-label={uebersetze(sprache, "Ansicht des Bretts", "Board view")} onClickCapture={() => folge(false)}>
      <button
        type="button"
        aria-label={uebersetze(sprache, "Verkleinern", "Zoom out")}
        title={uebersetze(sprache, "Verkleinern", "Zoom out")}
        onClick={() => zoomMitte(0.8)}
      >
        −
      </button>
      <span
        ref={zoomTextRef}
        className="brett-zoom"
        role="button"
        tabIndex={0}
        title={uebersetze(sprache, "Auf 100 % zurücksetzen", "Reset to 100%")}
        aria-label={uebersetze(sprache, "Auf 100 % zurücksetzen", "Reset to 100%")}
        onClick={zoomZurueck}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            zoomZurueck();
          }
        }}
      >
        {Math.round(kam.k * 100)} %
      </span>
      <button
        type="button"
        aria-label={uebersetze(sprache, "Vergrößern", "Zoom in")}
        title={uebersetze(sprache, "Vergrößern", "Zoom in")}
        onClick={() => zoomMitte(1.25)}
      >
        +
      </button>
      {/* In the head of the page "Tutor" only the symbol shows, elsewhere only the words (tutor-seite.css). */}
      <button type="button" title={uebersetze(sprache, "Ganzes Brett (0)", "Whole board (0)")} onClick={() => zeige(null)}>
        <SymbolBild name="vergroessern" />
        <span className="brett-wort">
          {uebersetze(sprache, "Ganzes Brett", "Whole board")} <kbd>0</kbd>
        </span>
      </button>
      <button type="button" title={uebersetze(sprache, "Zum Schritt (Z)", "To current step (Z)")} onClick={() => zumSchritt()}>
        <SymbolBild name="ziel" />
        <span className="brett-wort">
          {uebersetze(sprache, "Zum Schritt", "To step")} <kbd>Z</kbd>
        </span>
      </button>
      {elemente.some((el) => el.art === "notiz") && (
        <>
          <button
            type="button"
            className="brett-coach-schalter"
            aria-label={uebersetze(sprache, "Schreib-Coach", "Writing Coach")}
            aria-pressed={coachAn}
            title={
              coachAn
                ? uebersetze(sprache, "Schreib-Coach in Markdown-Kacheln ausschalten", "Disable Writing Coach in Markdown tiles")
                : uebersetze(sprache, "Schreib-Coach in Markdown-Kacheln einschalten", "Enable Writing Coach in Markdown tiles")
            }
            data-testid="brett-coach-schalter"
            onClick={() => setCoachAn(!coachAn)}
          >
            <SymbolBild name="haken" />
            <span className="brett-wort">{uebersetze(sprache, "Schreib-Coach", "Writing Coach")}</span>
          </button>
          <span className="coach-menue-anker">
            <button
              ref={coachMenueKnopfRef}
              type="button"
              className="brett-coach-menue-knopf"
              aria-label={uebersetze(sprache, "Schreib-Coach-Einstellungen", "Writing Coach settings")}
              aria-expanded={coachMenueOffen}
              title={uebersetze(
                sprache,
                "Schreib-Coach-Einstellungen: Gründlichkeit und Standard-Stufe",
                "Writing Coach settings: thoroughness and default level",
              )}
              data-coach-menue-ausloeser=""
              data-testid="brett-coach-menue-knopf"
              onClick={() => setCoachMenueOffen((o) => !o)}
            >
              <SymbolBild name="einstellungen" groesse={14} />
            </button>
            {coachMenueOffen && (
              <CoachEinstellungsMenue
                ankerRef={coachMenueKnopfRef}
                lage="auto"
                ausrichtung="rechts"
                brettCoach={{ an: coachAn, onWechsel: setCoachAn }}
                onSchliessen={() => setCoachMenueOffen(false)}
              />
            )}
          </span>
        </>
      )}
      <button
        type="button"
        className="brett-abdecken-schalter"
        aria-label={uebersetze(sprache, "Abdecken", "Cover")}
        aria-pressed={abdecken.aktiv}
        disabled={abdecken.gesamt === 0 && !abdecken.aktiv}
        title={
          abdecken.gesamt === 0 && !abdecken.aktiv
            ? uebersetze(sprache, "Keine abdeckbaren Kacheln auf diesem Brett", "No coverable tiles on this board")
            : abdecken.aktiv
              ? uebersetze(sprache, "Abdeck-Modus beenden (Esc)", "Exit cover mode (Esc)")
              : uebersetze(
                  sprache,
                  "Abdeck-Modus: Kacheln zum Selbstabfragen verdecken, einzeln aufdecken und mit Gewusst/Nochmal bewerten",
                  "Cover mode: hide tiles for self-testing, reveal one by one, and rate as Known/Again",
                )
        }
        data-testid="brett-abdecken-schalter"
        onClick={abdecken.startenOderBeenden}
      >
        <SymbolBild name="liveblick" />
        <span className="brett-wort">{uebersetze(sprache, "Abdecken", "Cover")}</span>
      </button>
      <Hilfe
        name={uebersetze(sprache, "Abdeck-Modus", "Cover mode")}
        text={uebersetze(
          sprache,
          "Deckt Inhalts-Kacheln zum Selbstabfragen ab (Überschriften bleiben sichtbar). Klicke eine Kachel zum Aufdecken, markiere sie mit „Gewusst“ (G) oder „Nochmal“ (N) und wiederhole offene Punkte mit „Nur Nochmal“. Esc beendet den Modus.",
          "Covers content tiles for self-testing (headings stay visible). Click a tile to reveal it, mark it \"Known\" (G) or \"Again\" (N), and review open items with \"Only Again\". Press Esc to exit.",
        )}
      />
      <button
        type="button"
        className="brett-split-schalter"
        aria-label={uebersetze(sprache, "2-Spalten-Ansicht", "Two-column split view")}
        aria-pressed={splitAktiv}
        title={
          splitAktiv
            ? uebersetze(
                sprache,
                "2-Spalten-Ansicht beenden (zurück zum freien Whiteboard)",
                "Exit two-column split view (back to free whiteboard)",
              )
            : uebersetze(
                sprache,
                "2-Spalten-Ansicht: links Aufgabe & angepinnte Theorie, rechts Schreib- oder Lösungsblatt",
                "Two-column split view: task & pinned theory on the left, scratchpad or solution sheet on the right",
              )
        }
        data-testid="brett-split-schalter"
        onClick={() => splitAnsicht.wechsleModus()}
      >
        <SymbolBild name="leiste-auf" />
        <span className="brett-wort">{uebersetze(sprache, "2 Spalten", "Split")}</span>
      </button>
      {/* Last, so appearing moves nothing under the pointer (F9). */}
      {(blick || fahrZiel) && !folgend && (
        <button
          type="button"
          className="brett-zum-tutor"
          title={uebersetze(
            sprache,
            "Ansicht wieder auf den aktuellen Schritt des Tutors ausrichten und automatisch folgen",
            "Refocus view on the tutor's current step and follow automatically",
          )}
          onClick={() => {
            if (kapitel.current.some((id) => kisten.has(id))) return zeigeKapitelJetzt.current();
            folge(true);
            // Same boxes and framing as the following after it, so the view does not move again (#3107).
            if (!blick?.id && letztesFahrZiel.current?.some((id) => gemessen.current.has(id) || kisten.has(id))) {
              const ids = letztesFahrZiel.current;
              zeige(ids, true, fahrKisten(ids), passeKachel);
              return;
            }
            nurSchrittRef.current = false;
            setze((kam) => zumBlick(kam, gemessen.current), true);
          }}
        >
          {uebersetze(sprache, "Zum Tutor", "To tutor")}
        </button>
      )}
    </div>
  );

  return (
    <div
      className={`brett${splitAktiv ? " brett-split-aktiv" : ""}`}
      data-split={splitAktiv ? "1" : undefined}
      data-unterbrett={aktivAufgabeId ?? undefined}
      onKeyDown={taste}
    >
      <div
        ref={raum}
        className={`brett-raum${aendern ? " schreibbar" : ""}`}
        data-werkzeug={wz}
        tabIndex={0}
        role="region"
        aria-label={uebersetze(sprache, `Brett ${stand.titel}`, `Board ${stand.titel}`)}
        aria-roledescription={uebersetze(sprache, "Brett", "Board")}
        onPointerDown={runter}
        onPointerOver={beruehreKachel}
        onPointerLeave={() => setRandKachel(null)}
        onPointerMove={ziehen}
        onPointerUp={los}
        onPointerCancel={los}
        onAuxClick={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onClick={klick}
        onDoubleClick={doppel}
        onContextMenu={kontext}
      >
        <div
          ref={rasterRef}
          className="brett-raster"
          aria-hidden="true"
          style={{ backgroundSize: `${raster.abstand}px ${raster.abstand}px`, transform: `translate(${raster.x}px, ${raster.y}px)` }}
        />
        <div
          ref={welt}
          className={`brett-welt${gleitet ? " gleitet" : ""}${weicht ? " weicht" : ""}${istFern(kam.k) ? " fern" : ""}${istUeberblick(kam.k) ? " ueberblick" : ""}`}
          // --kam-k: labels of the lesson's way grow against the zoom in the overview (weg.css, UI1).
          style={{ transform: `translate(${kam.x}px, ${kam.y}px) scale(${kam.k})`, ["--kam-k" as string]: kam.k }}
          onFocus={(e) => {
            const id = (e.target as Element).closest<HTMLElement>("[data-id]")?.dataset.id ?? null;
            setFokusKachelId((alt) => (alt === id ? alt : id));
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFokusKachelId(null);
          }}
        >
          {/* Under the tiles, measured like the connections: a sketch's frame takes what lies at it. */}
          {skizzenRahmen.map(({ id, kiste }) => {
            const k = umSkizze(kiste);
            return (
              <div
                key={id}
                className="brett-skizze"
                data-titel={uebersetze(sprache, "Skizze", "Sketch")}
                aria-hidden="true"
                style={{ left: k.x, top: k.y, width: k.b, height: k.h }}
              />
            );
          })}
          {/* Matrix-Raster frames (title outside above) and unified calculation frames (0.9, WBB1). */}
          {rasterRahmen.map(({ name, h }) => {
            const rand = 3 * EINHEIT;
            return (
              <div
                key={`raster-${name}`}
                className="brett-raster-rahmen"
                data-raster-titel={name === "Lektion" ? undefined : name}
                aria-hidden="true"
                style={{ left: h.x - rand, top: h.y - rand, width: h.b + 2 * rand, height: h.h + 2 * rand }}
              />
            );
          })}
          {rechenRahmen.map(({ name, h }) => {
            const pad = EINHEIT;
            return (
              <div
                key={`rr-${name}`}
                className="brett-rechenrahmen-box"
                data-rechenrahmen-titel={uebersetze(sprache, "Rechnung", "Calculation")}
                aria-hidden="true"
                style={{ left: h.x - pad, top: h.y - pad, width: h.b + 2 * pad, height: h.h + 2 * pad }}
              />
            );
          })}
          <svg className="brett-verbindungen" aria-hidden={!aendern || wz !== "schieben"}>
            {strecken.map(({ v, weg, kurve }) => {
              const aktiv = v.id === verbindung?.id;
              const d = kurve?.d ?? `M${weg.join("L")}`;
              const anlauf = kurve?.anlauf ?? weg[weg.length - 2];
              return (
                <g key={v.id} data-verbindung={v.id} style={{ color: farbe(v.farbe) ?? (aktiv ? "var(--accent)" : undefined) }}
                  role={aendern && wz === "schieben" ? "button" : undefined}
                  tabIndex={aendern && wz === "schieben" ? 0 : undefined}
                  aria-label={v.text || uebersetze(sprache, "Verbindung", "Connection")}
                  aria-pressed={aendern && wz === "schieben" ? aktiv : undefined}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setWahl(v.id);
                    }
                  }}
                >
                  {kurve
                    ? <path d={d} fill="none" stroke="currentColor" strokeWidth={aktiv ? 4 : 2} />
                    : weg.slice(1).map((q, i) => <line key={i} x1={weg[i][0]} y1={weg[i][1]} x2={q[0]} y2={q[1]} style={aktiv ? { strokeWidth: 4 } : undefined} />)}
                  {v.richtung !== "ohne" && <polygon points={spitze(anlauf, weg[weg.length - 1])} style={{ fill: "currentColor" }} />}
                  {v.richtung === "beide" && <polygon points={spitze(kurve?.auslauf ?? weg[1], weg[0])} style={{ fill: "currentColor" }} />}
                  <path className="brett-verbindung-griff" fill="none" d={d} style={aendern && wz === "schieben" ? { cursor: "pointer" } : undefined} />
                </g>
              );
            })}
          </svg>
          <BrettKontext.Provider value={stand}>
            <KamSkalaKontext.Provider value={kam.k}>
              <NotizKachelKontext.Provider value={notizKacheln}>
                <FeldKontext.Provider value={feldSteuerung}>
                  <RahmenKontext.Provider value={rahmen}>
                    <AufklappKontext.Provider value={klappe}>{ebene}</AufklappKontext.Provider>
                  </RahmenKontext.Provider>
                </FeldKontext.Provider>
              </NotizKachelKontext.Provider>
            </KamSkalaKontext.Provider>
          </BrettKontext.Provider>
          {strecken.map(({ v, ecke, zentrum }) => {
            if (v.id === verbindungsEntwurf?.id && aendern && wz === "schieben") {
              return (
                <input key={v.id} className="brett-eigen" aria-label={uebersetze(sprache, "Beschriftung der Verbindung", "Connection label")}
                  autoFocus defaultValue={verbindungsEntwurf.text}
                  style={{ left: zentrum.x, top: zentrum.y, transform: "translate(-50%, -50%)" }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || (e.key !== "Escape" && e.key !== "Enter")) return;
                    e.stopPropagation();
                    // A composition reported only as keyCode 229 stays in the field too: Esc must not end the focus mode.
                    if (istImeKomposition(e)) return;
                    e.preventDefault();
                    if (e.key === "Escape") e.currentTarget.value = v.text ?? "";
                    raum.current?.focus({ preventScroll: true });
                  }}
                  onBlur={(e) => {
                    const text = e.currentTarget.value;
                    setVerbindungsEntwurf(null);
                    const ev = verbindungsText(v, text);
                    if (ev) schreibe(ev, () => setVerbindungsEntwurf({ id: v.id, text }));
                  }}
                />
              );
            }
            return v.text && (
              <span key={v.id} className="brett-verbindung-text" data-verbindung={v.id}
                style={{ left: ecke[0], top: ecke[1], transform: v.wer === "ich" ? "translate(-50%, -50%)" : undefined, cursor: aendern && wz === "schieben" ? "pointer" : undefined }}>
                <Text text={v.text} />
              </span>
            );
          })}
          {auswahl && (
            <div
              className="brett-auswahl"
              data-testid="brett-auswahl"
              style={{ left: Math.min(auswahl.a[0], auswahl.b[0]), top: Math.min(auswahl.a[1], auswahl.b[1]), width: Math.abs(auswahl.a[0] - auswahl.b[0]), height: Math.abs(auswahl.a[1] - auswahl.b[1]) }}
            />
          )}
          <div className="brett-ebene">
            {dazu?.(kisten)}
            {/* The button at a tile asks whether it has a frame (I1). */}
            <RahmenKontext.Provider value={rahmen}>
              <KachelPlaetze elemente={sichtbareElemente} kisten={kistenJetzt} brett={stand.id} nur={wahl} />
            </RahmenKontext.Provider>
            <Steckplatz platz="ebene" stand={stand} kisten={kisten} />
            {sichtbareElemente.map((el) => {
              const f = mitRahmen(el) ? farbe(el.farbe) : undefined;
              const k = kisteJetzt(el.id);
              const datei = dateiname(el);
              const gewaehlt = el === kachel || mehr.includes(el.id);
              if (!k || (!f && !datei && !gewaehlt)) return null;
              return [
                (f || gewaehlt) && (
                  <div
                    key={el.id}
                    className={`kachel-rahmen${f ? " gefaerbt" : ""}${gewaehlt ? " gewaehlt" : ""}`}
                    data-fuer={el.id}
                    style={{ left: k.x, top: k.y, width: k.b, height: k.h, color: f }}
                  />
                ),
                datei && (
                  <span key={`${el.id}-datei`} className="kachel-datei" data-fuer={el.id} style={{ left: k.x, top: k.y }}>
                    {datei}
                  </span>
                ),
              ];
            })}
            {kachel && leisteBei && aendern && !teilEinerSkizze(kachel, elemente) &&
              griffe(kachel).map((s) => <div key={s} className="kachel-griff" data-ziehe={s} style={griffLage(s, leisteBei, 12 / kam.k)} />)}
            {abdecken.aktiv && (
              <AbdeckEbene
                elemente={abdecken.abdeckbare}
                kisten={kistenJetzt}
                aufgedeckt={abdecken.aufgedeckt}
                onUmschalten={abdecken.umschalten}
              />
            )}
            {/* Matrix-Raster per-tile blur-to-uncover veil and inside bottom-right letter badge (0.9, WBB1). */}
            {sichtbareElemente.map((el) => {
              const mx = el as { buchstabe?: string; aufdecken?: boolean };
              const k = kistenJetzt.get(el.id);
              if (!k || (!mx.buchstabe && !mx.aufdecken)) return null;
              const verdeckt =
                !abdecken.aktiv && mx.aufdecken === true && !aufgedecktZellen.has(el.id) && !gangAufgedeckt.has(el.id);
              return [
                verdeckt && (
                  <button
                    key={`${el.id}-aufdecken`}
                    type="button"
                    className="brett-aufdecken-schleier"
                    aria-label={
                      mx.buchstabe
                        ? uebersetze(sprache, `Kachel ${mx.buchstabe} aufdecken`, `Reveal tile ${mx.buchstabe}`)
                        : uebersetze(sprache, "Kachel aufdecken", "Reveal tile")
                    }
                    title={
                      mx.buchstabe
                        ? uebersetze(sprache, `Kachel ${mx.buchstabe} aufdecken`, `Reveal tile ${mx.buchstabe}`)
                        : uebersetze(sprache, "Kachel aufdecken", "Reveal tile")
                    }
                    style={{ left: k.x, top: k.y, width: k.b, height: k.h }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setAufgedecktZellen((alt) => new Set(alt).add(el.id));
                      // Persist uncovering in the board log when editable so switching boards keeps it open.
                      if (aendern) schreibe({ art: "brett_aendere", id: el.id, felder: { aufdecken: null } });
                    }}
                  >
                    {uebersetze(sprache, "Klick zum Aufdecken", "Click to reveal")}
                  </button>
                ),
                mx.buchstabe && (
                  <span
                    key={`${el.id}-buchstabe`}
                    className="brett-buchstabe"
                    aria-hidden="true"
                    style={{ left: k.x + k.b - 22, top: k.y + k.h - 22, right: "auto", bottom: "auto" }}
                  >
                    {mx.buchstabe}
                  </span>
                ),
              ];
            })}
          </div>
          {fertige.map((f) => (
            <svg key={f.id} className="brett-spur stift" aria-hidden="true">
              {f.stiftPunkte && hasVariablePressure(f.stiftPunkte, f.zeigerArt)
                ? smoothPressureSegments(f.stiftPunkte, f.zeigerArt, 2).map((seg, i) => (
                    <path key={i} d={seg.d} strokeWidth={seg.width} />
                  ))
                : <path d={smoothSvgPath(f.punkte)} strokeWidth={2} />}
            </svg>
          ))}
          <LiveStiftSpur handleRef={liveStiftRef} spurRef={spurJetzt} />
          {spur && spur.art !== "stift" && (
            <svg className={`brett-spur ${spur.art}${spur.fertig && spur.art === "zeigen" ? " verblasst" : ""}`} aria-hidden="true">
              {spur.art === "verbinden"
                ? <path d={verbindungsPfad(spur.punkte).d} stroke="currentColor" strokeWidth={2} fill="none" />
                : <polyline points={spur.punkte.map((p) => p.join(",")).join(" ")} />}
            </svg>
          )}
          {spur?.art === "verbinden" && spur.ziel && kistenJetzt.get(spur.ziel) && (
            <svg className="brett-verbindungen" aria-hidden="true" style={{ pointerEvents: "none" }}>
              {SEITEN.map((seite) => {
                const [cx, cy] = andockpunkt(kistenJetzt.get(spur.ziel!)!, seite, 0)[0];
                const nah = naechsteSeite(kistenJetzt.get(spur.ziel!)!, spur.punkte[1], DOCK_RADIUS / kam.k) === seite;
                return <circle key={seite} data-andockpunkt={seite} cx={cx} cy={cy} r={(nah ? 7 : 5) / kam.k} fill={nah ? "var(--accent)" : "var(--paper)"} stroke="var(--accent)" strokeWidth={2 / kam.k} />;
              })}
            </svg>
          )}
          {randBei && randKiste && (
            <svg className="brett-verbindungen" aria-hidden="true" style={{ pointerEvents: "none" }}>
              {anschluesse(randKiste).map(([cx, cy], i) => (
                <circle key={i} data-verbinde-von={randBei} data-seite={ANSCHLUSS_SEITEN[i]} cx={cx} cy={cy} r={5 / kam.k} fill="var(--accent)"
                  stroke="var(--paper)" strokeWidth={2 / kam.k} style={{ pointerEvents: "all", cursor: "crosshair" }}>
                  <title>
                    {uebersetze(
                      sprache,
                      `Verbindung ${ANSCHLUSS_SEITEN[i]} ziehen`,
                      `Drag connection from ${
                        ANSCHLUSS_SEITEN[i] === "oben"
                          ? "top"
                          : ANSCHLUSS_SEITEN[i] === "rechts"
                            ? "right"
                            : ANSCHLUSS_SEITEN[i] === "unten"
                              ? "bottom"
                              : "left"
                      }`,
                    )}
                  </title>
                </circle>
              ))}
            </svg>
          )}
          {entwurf && !entwurf.web && (() => {
            const mehrzeilig = !entwurf.formel && !entwurf.gruppe;
            const fokusAufBrett = () => {
              abbruchEntwurf.current = true;
              raum.current?.focus({ preventScroll: true });
              abbruchEntwurf.current = false;
            };
            const schliesseEntwurf = (feld: HTMLInputElement | HTMLTextAreaElement, vonEnter: boolean) => {
              const text = feld.value;
              // Refused: the draft comes back next to the message, nothing typed is lost.
              const bleibt = () => setEntwurf({ ...entwurf, text });
              const alt = entwurf.id && elemente.find((x) => x.id === entwurf.id);
              const ev =
                alt && istGruppe(alt)
                  ? titelNeu(alt as unknown as GruppeEl, text)
                  : alt && alt.art === "text"
                    ? textNeu(alt, text)
                    : entwurf.formel
                      ? eigeneFormel(text, entwurf.x, entwurf.y, neueId())
                      : eigenerText(text, entwurf.x, entwurf.y, neueId());
              // Never a LaTeX error on the whiteboard: his formula is checked before it appears, like the tutor's.
              if (!alt && entwurf.formel && ev && gesetzt("\\displaystyle " + (ev.element as { formel: string }).formel.slice(1, -1), "keins") === null) {
                setFehler(
                  uebersetze(
                    sprache,
                    "Diese Formel lässt sich nicht setzen. Sieh das LaTeX noch einmal durch.",
                    "This formula could not be rendered. Please check the LaTeX.",
                  ),
                );
                setEntwurf({ ...entwurf, text });
                if (vonEnter) feld.focus();
                return;
              }
              setEntwurf(null);
              if (vonEnter) fokusAufBrett();
              if (!ev) return setFehler(null);
              schreibe(ev, bleibt);
            };
            const abgeschlossen = (e: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              if (abbruchEntwurf.current) {
                abbruchEntwurf.current = false;
                return;
              }
              schliesseEntwurf(e.currentTarget, false);
            };
            const tasteEntwurf = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
              // Enter and the board's keys belong to the field, Esc drops the draft; Shift+Enter inserts a newline in text (#1761).
              if (e.nativeEvent.isComposing) return;
              e.stopPropagation();
              // A composition reported only as keyCode 229 stays in the field too: Esc must not end the focus mode.
              if (istImeKomposition(e)) return;
              if (e.key === "Escape") {
                e.preventDefault();
                setEntwurf(null);
                setFehler(null);
                fokusAufBrett();
              } else if (e.key === "Enter" && !(mehrzeilig && e.shiftKey)) {
                e.preventDefault();
                schliesseEntwurf(e.currentTarget, true);
              }
            };
            const gemeinsam = {
              className: "brett-eigen",
              "aria-label": entwurf.gruppe
                ? uebersetze(sprache, "Titel der Gruppe", "Group title")
                : entwurf.formel
                  ? uebersetze(sprache, "Eigene Formel in LaTeX", "Custom LaTeX formula")
                  : uebersetze(sprache, "Eigener Text", "Custom text"),
              placeholder: entwurf.formel
                ? uebersetze(sprache, "LaTeX, Enter setzt die Formel", "LaTeX, press Enter to render")
                : entwurf.gruppe
                  ? uebersetze(sprache, "Titel der Gruppe", "Group title")
                  : uebersetze(
                      sprache,
                      "Text, Enter legt ihn, Shift+Enter Zeilenumbruch",
                      "Text, Enter to place, Shift+Enter for new line",
                    ),
              autoFocus: true,
              defaultValue: entwurf.text,
              style: { left: entwurf.x, top: entwurf.y },
              onPointerDown: (e: PointerEvent) => e.stopPropagation(),
              onKeyDown: tasteEntwurf,
              onBlur: abgeschlossen,
            };
            return mehrzeilig ? (
              <textarea
                {...gemeinsam}
                rows={Math.max(1, (entwurf.text ?? "").split("\n").length)}
                onInput={(e) => {
                  e.currentTarget.rows = Math.max(1, e.currentTarget.value.split("\n").length);
                }}
              />
            ) : (
              <input {...gemeinsam} />
            );
          })()}
        </div>
        {(() => {
          leisteInfoRef.current = null;
          if (verbindung && verbindungsLeisteBei) {
            const info: LeisteInfo = { art: "verbindung", x: verbindungsLeisteBei.x, obenWelt: verbindungsLeisteBei.y };
            leisteInfoRef.current = info;
            const grenzen = leisteGrenzen();
            leisteGrenzenCacheRef.current = grenzen;
            const lage = berechneLeisteStil(info, kam, grenzen);
            return (
              <KachelLeiste
                key={verbindung.id}
                el={verbindung}
                art="Verbindung"
                gesperrt={verbindung.wer !== "ich"}
                links={lage.links}
                oben={lage.oben}
                unterhalb={lage.unterhalb}
                seite={lage.seite}
                entferne={loescheVerbindung}
                zoome={() => {
                  folge(false);
                  zeige([verbindung.von, verbindung.nach]);
                }}
                faerbe={(f) => schreibe(faerbe(verbindung, f))}
              >
                <button
                  type="button"
                  aria-label={uebersetze(sprache, "Beschriftung bearbeiten", "Edit label")}
                  title={uebersetze(sprache, "Beschriftung bearbeiten", "Edit label")}
                  onClick={() => bearbeiteVerbindung(verbindung.id)}
                  disabled={verbindung.wer !== "ich"}
                >
                  <SymbolBild name="stift" />
                </button>
                <select
                  aria-label={uebersetze(sprache, "Richtung", "Direction")}
                  value={verbindung.richtung ?? "ziel"}
                  disabled={verbindung.wer !== "ich"}
                  onChange={(e) => schreibe({ art: "brett_aendere", wer: "ich", id: verbindung.id, felder: { richtung: e.currentTarget.value } })}
                >
                  <option value="ohne">{uebersetze(sprache, "Ohne Pfeil", "No arrow")}</option>
                  <option value="ziel">{uebersetze(sprache, "Ein Pfeil", "One arrow")}</option>
                  <option value="beide">{uebersetze(sprache, "Zwei Pfeile", "Two arrows")}</option>
                </select>
                <select
                  aria-label={uebersetze(sprache, "Andockpunkt", "Anchor point")}
                  value={verbindung.seite ?? ""}
                  disabled={verbindung.wer !== "ich"}
                  onChange={(e) => schreibe({ art: "brett_aendere", wer: "ich", id: verbindung.id, felder: { seite: e.currentTarget.value || null } })}
                >
                  <option value="">{uebersetze(sprache, "Automatisch", "Automatic")}</option>
                  <option value="oben">{uebersetze(sprache, "Oben", "Top")}</option>
                  <option value="rechts">{uebersetze(sprache, "Rechts", "Right")}</option>
                  <option value="unten">{uebersetze(sprache, "Unten", "Bottom")}</option>
                  <option value="links">{uebersetze(sprache, "Links", "Left")}</option>
                </select>
              </KachelLeiste>
            );
          }
          if (kachel && leisteBei) {
            const skizzeBox = skizzeDerWahl ? umSkizze(skizzeDerWahl.kiste) : undefined;
            const box = skizzeBox ?? leisteBei;
            const kopfWeltH = kachel.art === "loesungsblatt" ? lbKopfHoehe(lbKopfVon(kachel.id), leisteBei) : 0;
            const info: LeisteInfo = {
              art: "kachel",
              el: kachel,
              x: leisteBei.x + leisteBei.b / 2,
              linksWelt: box.x,
              rechtsWelt: box.x + box.b,
              obenWelt: box.y,
              untenWelt: box.y + box.h,
              kopfWeltH,
            };
            leisteInfoRef.current = info;
            // The file name / `.lb-kopf` above the tile grows with the zoom, the bar does not: it steps above them.
            const grenzen = leisteGrenzen();
            leisteGrenzenCacheRef.current = grenzen;
            const lage = berechneLeisteStil(info, kam, grenzen);
            return (
              <KachelLeiste
                key={kachel.id}
                el={kachel}
                links={lage.links}
                oben={lage.oben}
                unterhalb={lage.unterhalb}
                seite={lage.seite}
                entferne={entferneGewaehlte}
                zoome={() => {
                  folge(false);
                  zeige([kachel.id], true, kisten, passeKachel);
                }}
                faerbe={(f) => schreibe(faerbe(kachel, f))}
                bearbeite={istGruppe(kachel) ? () => benenne(kachel as unknown as GruppeEl)
                  : kachel.art === "notiz" ? () => setNotizEdit(kachel.id)
                  : kachel.art === "text" && kachel.wer === "ich" ? () => setEntwurf({ x: kachel.x * EINHEIT, y: kachel.y * EINHEIT, text: kachel.text, id: kachel.id })
                  : undefined}
                oeffneDatei={
                  (kachel.art === "notiz" || kachel.art === "pdf") && kachel.ziel
                    ? () => oeffneKachelDatei(kachel.ziel)
                    : undefined
                }
              />
            );
          }
          return null;
        })()}
        {entwurf?.web && (
          <WebEingabe
            links={sammleVorhandeneLinks(elemente)}
            posLinks={entwurf.x * kam.k + kam.x}
            posOben={entwurf.y * kam.k + kam.y}
            startText={entwurf.text}
            onWaehleUrl={(url) => {
              const ev = webKachel(url, entwurf.x, entwurf.y, neueId());
              if (!ev) {
                setFehler(
                  uebersetze(
                    sprache,
                    "Bitte eine gültige http- oder https-Adresse eingeben.",
                    "Please enter a valid http or https address.",
                  ),
                );
                return;
              }
              setEntwurf(null);
              abbruchEntwurf.current = true;
              raum.current?.focus({ preventScroll: true });
              abbruchEntwurf.current = false;
              schreibe(ev, () => setEntwurf({ ...entwurf, text: url }));
            }}
            onSuche={(url) => {
              setEntwurf(null);
              abbruchEntwurf.current = true;
              raum.current?.focus({ preventScroll: true });
              abbruchEntwurf.current = false;
              setFehler(null);
              void linkOeffnen(url).catch((e) => setFehler(e instanceof Error ? e.message : String(e)));
            }}
            onAbbrechen={() => {
              setEntwurf(null);
              setFehler(null);
              abbruchEntwurf.current = true;
              raum.current?.focus({ preventScroll: true });
              abbruchEntwurf.current = false;
            }}
          />
        )}
        {menue && <FlaechenMenue links={menue.links} oben={menue.oben} inhalt={menue.inhalt} zu={zuMenue} />}
      </div>
      {abdecken.aktiv && (
        <AbdeckLeiste
          aufgedeckt={abdecken.anzahlAufgedeckt}
          gesamt={abdecken.gesamt}
          onAlleAbdecken={abdecken.alleAbdecken}
          onAlleAufdecken={abdecken.alleAufdecken}
          onBeenden={abdecken.beenden}
        />
      )}
      {angabenDraussen.length > 0 && (
        <aside className="uebung-angaben" aria-label={uebersetze(sprache, "Angaben und Hinweis", "Given values and hint")}>
          <div className="uebung-angaben-kopf">
            <span>{uebersetze(sprache, "Angaben & Hinweis", "Given & Hint")}</span>
            <button
              type="button"
              aria-expanded={!angabenZu}
              title={
                angabenZu
                  ? uebersetze(sprache, "Angaben und Hinweise einblenden", "Show given values and hints")
                  : uebersetze(sprache, "Angaben und Hinweise einklappen", "Collapse given values and hints")
              }
              onClick={() => setAngabenZu((z) => !z)}
            >
              {angabenZu ? uebersetze(sprache, "Zeigen", "Show") : uebersetze(sprache, "Einklappen", "Collapse")}
            </button>
          </div>
          {!angabenZu &&
            angabenDraussen.map((el) => (
              <p key={el.id} className="uebung-angaben-text">
                <Text text={el.text} />
              </p>
            ))}
        </aside>
      )}
      {fehler ? (
        <p className="brett-hinweis fehler" role="alert">
          {fehler}
        </p>
      ) : (
        hinweis && (
          <p className="brett-hinweis gedaempft" role="status">
            {hinweis}
          </p>
        )
      )}
      {nurLesen && (
        <p className="brett-hinweis gedaempft">
          {uebersetze(
            sprache,
            "Nur Leseansicht. Rechtsklick auf die Fläche schaltet sie aus.",
            "Read-only view. Right-click on the board to turn it off.",
          )}
        </p>
      )}
      {fremde > 0 && (
        <p className="brett-hinweis gedaempft">
          {pl(
            sprache,
            fremde,
            `${fremde} Element kennt diese Version nicht`,
            `${fremde} Elemente kennt diese Version nicht`,
            "1 element not supported by this version",
            `${fremde} elements not supported by this version`,
          )}
        </p>
      )}
      {(hatAufgaben || splitAktiv) && (
        <div className="wb-links-stapel">
          <UnterbrettLeiste stand={stand} />
          {splitAktiv && <SplitTheoriePin stand={stand} />}
        </div>
      )}
      {splitAktiv && (
        <BrettKontext.Provider value={stand}>
          <SplitArbeitsSpalte stand={stand} />
        </BrettKontext.Provider>
      )}
      <div className="brett-unten" ref={unten}>
        {leiste}
        {(() => {
          if (!aendern || !(wz === "stift" || wz === "radierer" || handballen.nurStift || stiftAufBrett || redoTiefe > 0)) {
            return null;
          }
          const stiftLeiste = (
            <div className="brett-stift-leiste" role="toolbar" aria-label={uebersetze(sprache, "Stift-Steuerung", "Pen controls")}>
              <button
                type="button"
                className="brett-nur-stift"
                data-testid="brett-nur-stift"
                aria-pressed={handballen.nurStift}
                title={nurStiftTooltip(handballen, sprache)}
                onClick={() => setzeNurStift(!handballen.nurStift)}
              >
                <SymbolBild name="stift" />
                <span>{uebersetze(sprache, "Nur Stift", "Pen only")}</span>
              </button>
              <button
                type="button"
                aria-label={uebersetze(sprache, "Rückgängig", "Undo")}
                title={uebersetze(sprache, "Rückgängig (Strg+Z)", "Undo (Ctrl+Z)")}
                disabled={undoTiefe === 0}
                onClick={() => void werkzeug.zurueck(stand.id, aendern).catch((f) => setFehler(String(f)))}
              >
                <SymbolBild name="zurueck" />
              </button>
              <button
                type="button"
                aria-label={uebersetze(sprache, "Wiederherstellen", "Redo")}
                title={uebersetze(sprache, "Wiederherstellen (Strg+Y / Strg+Umschalt+Z)", "Redo (Ctrl+Y / Ctrl+Shift+Z)")}
                disabled={redoTiefe === 0}
                onClick={() => void werkzeug.vorwaerts(stand.id, aendern).catch((f) => setFehler(String(f)))}
              >
                <span className="brett-symbol-vorwaerts">
                  <SymbolBild name="zurueck" />
                </span>
              </button>
            </div>
          );
          return imKopfRechts ? createPortal(stiftLeiste, imKopfRechts) : stiftLeiste;
        })()}
        {imKopf ? createPortal(steuerung, imKopf) : steuerung}
      </div>
    </div>
  );
}
