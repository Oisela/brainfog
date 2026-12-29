import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import type { Bereich } from "../../../typen/PdfBereich";
import type { Markierung } from "../../../typen/PdfMarkierung";
import type { Notiz as PdfNotiz } from "../../../typen/PdfNotiz";
import * as apiMod from "../api";
import { pdfLesen, pdfNotizBearbeiten, pdfNotizLoeschen, pdfNotizSetzen, pdfSchreiben, pdfVersion, type PdfDateiMeta } from "../api";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import { freigebenCanvas } from "../bild/speicher";
import { protokolliere } from "../brett/api";
import { meldePdf } from "../buehne/zustand";
import { obersterDialog } from "../design/Dialog";
import { SymbolBild, type SymbolName } from "../design/SymbolBild";
import { schreib } from "../einstellungen/speicher";
import { MARKER_FARBE_KEY, registriereAuswahlAktionen, zuletztMarkerFarbe } from "../feedback/auswahl-aktionen";
import type { Rahmen } from "../feedback/markierung";
import { schreibeMessung } from "../layout/messung";
import { istTextfeld } from "../layout/tastatur";
import { notizOeffnen, offenesSchreiben } from "./notiz-offen";
import * as pdfLadenMod from "./pdf-laden";
import { ladePdf, pdfCacheUngueltig, type Gliederung, type PdfDokument, type PdfLink, type PdfWerkzeug } from "./pdf-laden";

/** Safe lookup for optional exports so partial `vi.mock` modules in unrelated tests do not throw. */
function optionalExport<T>(mod: object, name: string): T | undefined {
  try {
    const val = (mod as Record<string, unknown>)[name];
    return typeof val === "function" ? (val as T) : undefined;
  } catch {
    return undefined;
  }
}

/** Highlight colors configured in pdf.js's AnnotationEditorUIManager (`pdf-laden.ts`). */
const PDF_MARKER_FARBEN = [
  { name: "Gelb", hex: "#FFFF98" },
  { name: "Grün", hex: "#53FFBC" },
  { name: "Blau", hex: "#80EBFF" },
  { name: "Rosa", hex: "#FFCBE6" },
  { name: "Rot", hex: "#FF4F5F" },
] as const;
import { finde } from "./pdf-markierung";
import { PdfNotizen, useNotizen } from "./PdfNotizen";
import {
  berechnePinBereich,
  PdfPinHinweis,
  PdfPinStreifen,
  pinBereichAusAuswahl,
  type PdfPinDaten,
} from "../pdf/PdfPin";
import "./probepruefung.css";

/** A jump to a page; `nr` makes the same page twice a new jump. `markiere` points at a place on it (BUEHNE-9). */
export interface PdfSprung {
  seite: number;
  nr: number;
  markiere?: Markierung;
}

/** A place he framed on a page, to lay beside the PDF (0.6, A8). */
export interface PdfAusschnitt {
  seite: number;
  bereich: Bereich;
  /** The text that stands in the frame, empty on a scan. */
  text: string;
  /** Height of the page per width. */
  format: number;
}

/** A place he asks the tutor about (WBB3); without a text layer as a picture of the cut-out. */
export type PdfFrageStelle = PdfAusschnitt & { bild?: { medientyp: string; daten: string } };

/** Width of the picture of a cut-out: small print in a scan stays readable, a page stays under 2 MB. */
const BILD_BREITE = 1200;

/** Whether the picture is one colour all over: an empty place, or a drawing that was cut off. */
function istLeer(leinwand: HTMLCanvasElement): boolean {
  const { width, height } = leinwand;
  const daten = width && height ? leinwand.getContext("2d")?.getImageData(0, 0, width, height).data : undefined;
  if (!daten) return true;
  // Every 25th pixel is enough to meet a line of print.
  for (let i = 0; i < daten.length; i += 100) {
    if (Math.abs(daten[i] - daten[0]) + Math.abs(daten[i + 1] - daten[1]) + Math.abs(daten[i + 2] - daten[2]) > 60) return false;
  }
  return true;
}

/** A mark found on its page: the boxes of the text and the frame. */
interface Marke {
  nr: number;
  seite: number;
  markierung: Markierung;
  treffer: Bereich[];
}

const lage = (r: Bereich): CSSProperties => ({
  left: `${r.x * 100}%`,
  top: `${r.y * 100}%`,
  width: `${r.b * 100}%`,
  height: `${r.h * 100}%`,
});

/**
 * The frame around the lines a text was found on (0.7, A5: "die Stelle ist eingerahmt"), a little
 * wider than they are, within the page; `null` without lines.
 */
export function umrahme(treffer: Bereich[], rand = 0.01): Bereich | null {
  if (!treffer.length) return null;
  const x = Math.max(0, Math.min(...treffer.map((r) => r.x)) - rand);
  const y = Math.max(0, Math.min(...treffer.map((r) => r.y)) - rand);
  const x1 = Math.min(1, Math.max(...treffer.map((r) => r.x + r.b)) + rand);
  const y1 = Math.min(1, Math.max(...treffer.map((r) => r.y + r.h)) + rand);
  return { x, y, b: x1 - x, h: y1 - y };
}

/** A frame smaller than this share of the page was a slip of the hand. */
const AUSSCHNITT_MIN = 0.02;
/** Moved less than this many pixels, the pointer clicked and did not drag. */
const ZIEH_MIN = 4;

/**
 * A non-empty text selection inside a page's text layer of `flaeche`, turned into a `PdfAusschnitt`
 * in shares of that page (0.7, I5). Returns `null` when nothing is selected or it lies outside.
 */
function auswahlImBlatt(flaeche: HTMLElement | null, sel: Selection | null, form: (seite: number) => number): PdfAusschnitt | null {
  if (!flaeche || !sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().replace(/\s+/g, " ").trim();
  if (!text) return null;
  const range = sel.getRangeAt(0);
  const elVon = (n: Node) => (n instanceof Element ? n : n.parentElement);
  const start = elVon(range.startContainer);
  const blatt = elVon(range.commonAncestorContainer)?.closest<HTMLElement>(".pdf-blatt") ?? start?.closest<HTMLElement>(".pdf-blatt");
  if (!blatt || !flaeche.contains(blatt) || !start?.closest(".textLayer")) return null;
  const seite = Number(blatt.dataset.seite);
  if (!Number.isInteger(seite) || seite <= 0) return null;
  const br = blatt.getBoundingClientRect();
  if (!(br.width > 0 && br.height > 0)) return null;
  const liste = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  const boxen = liste.length ? liste : [range.getBoundingClientRect()].filter((r) => r.width > 0 && r.height > 0);
  if (!boxen.length) return null;
  const in01 = (n: number) => Math.min(1, Math.max(0, n));
  const x1 = in01((Math.min(...boxen.map((r) => r.left)) - br.left) / br.width);
  const y1 = in01((Math.min(...boxen.map((r) => r.top)) - br.top) / br.height);
  const x2 = in01((Math.max(...boxen.map((r) => r.right)) - br.left) / br.width);
  const y2 = in01((Math.max(...boxen.map((r) => r.bottom)) - br.top) / br.height);
  if (!(x2 > x1 && y2 > y1)) return null;
  return { seite, bereich: { x: x1, y: y1, b: x2 - x1, h: y2 - y1 }, text, format: form(seite) };
}

/** Fallback when the DOM selection collapsed right before a toolbar tap (e.g. touch). */
function auswahlAusRahmen(
  flaeche: HTMLElement | null,
  rahmen: Rahmen | undefined,
  ziel: Element | null | undefined,
  form: (seite: number) => number,
): PdfAusschnitt | null {
  if (!flaeche || !rahmen || !ziel || ziel.closest(".pdf-auflage")) return null;
  const blatt = ziel.closest<HTMLElement>(".pdf-blatt");
  if (!blatt || !flaeche.contains(blatt)) return null;
  if (!ziel.closest(".textLayer") && ziel !== blatt) return null;
  const seite = Number(blatt.dataset.seite);
  if (!Number.isInteger(seite) || seite <= 0) return null;
  const br = blatt.getBoundingClientRect();
  if (!(br.width > 0 && br.height > 0)) return null;
  const in01 = (n: number) => Math.min(1, Math.max(0, n));
  const x1 = in01((rahmen.x - br.left) / br.width);
  const y1 = in01((rahmen.y - br.top) / br.height);
  const x2 = in01((rahmen.x + rahmen.b - br.left) / br.width);
  const y2 = in01((rahmen.y + rahmen.h - br.top) / br.height);
  if (!(x2 > x1 && y2 > y1)) return null;
  return { seite, bereich: { x: x1, y: y1, b: x2 - x1, h: y2 - y1 }, text: "", format: form(seite) };
}

const ZOOM_SCHRITT = 25;
const ZOOM_MIN = 50;
const ZOOM_MAX = 300;
/** Max exponential zoom factor per wheel event (1.25×, matches a button step from 100 %). */
const RAD_MAX_FAKTOR = Math.log(1.25);
/** Pixel sensitivity for pinch/wheel deltas (matches BrettFlaeche). */
const RAD_EMPFINDLICHKEIT = 0.01;

/**
 * Smooth proportional zoom for touchpad pinch (small `deltaY` with `ctrlKey`) and Ctrl/Cmd+wheel
 * (large `deltaY`, capped per event), clamped to `[ZOOM_MIN, ZOOM_MAX]`.
 */
export function radZoom(zoom: number, deltaY: number, deltaMode = 0): number {
  if (!deltaY) return zoom;
  // Lines and pages instead of pixels: a notch is about three lines.
  const px = deltaY * (deltaMode === 1 ? 33 : deltaMode === 2 ? 300 : 1);
  const schritt = Math.max(-RAD_MAX_FAKTOR, Math.min(RAD_MAX_FAKTOR, -px * RAD_EMPFINDLICHKEIT));
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom * Math.exp(schritt)));
}

/** A page at 100 % is at most this wide: on a wide screen it would show only a strip. */
const BLATT_MAX = 900;
/** Debounce delay before persisting freehand pen / highlight strokes after drawing stops. */
const AUTO_SPEICHER_MS = 600;
/** Debounce delay before re-rendering canvases sharply after a zoom/resize settles. */
const ZOOM_RUHE_MS = 150;
/** Hard cap on simultaneously allocated DOM page canvases around the viewport (#2638). */
const MAX_SEITEN_CANVASES = 14;

function innerhalb(seite: number, seiten: number): number {
  return Math.min(Math.max(1, seite), Math.max(1, seiten));
}

function meldeSynctex(
  target: EventTarget | null,
  clientX: number,
  clientY: number,
  onSynctexKlick: (stelle: { seite: number; x: number; y: number }) => void,
) {
  const blatt = target instanceof Element ? target.closest<HTMLElement>(".pdf-blatt") : null;
  if (!blatt) return;
  const r = blatt.getBoundingClientRect();
  const s = Number(blatt.style.getPropertyValue("--scale-factor")) || r.width / 595.28 || 1;
  onSynctexKlick({ seite: Number(blatt.dataset.seite), x: (clientX - r.left) / s, y: (clientY - r.top) / s });
}

/** Where he was in a PDF when its viewer closed; `formate` lays the pages out as they were before they are drawn. */
interface GemerkterOrt {
  seite: number;
  zoom: number;
  anker: { seite: number; anteil: number };
  formate: Record<number, number>;
  /** The jump (`PdfSprung.nr`) already made: coming back must not make it again. */
  sprung?: number;
}
/** Per session and viewer (`merkeOrt`), so a change of page brings each PDF back as it was left (3051). */
const orte = new Map<string, GemerkterOrt>();

/** One switch of the bar: a symbol, its name as tooltip and for the screen reader. */
function Schalter({
  name,
  symbol,
  an,
  onPointerDown,
  onPointerCancel,
  onBlur,
  onClick,
}: {
  name: string;
  symbol: SymbolName;
  an?: boolean;
  onPointerDown?: (e: PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: () => void;
  onBlur?: () => void;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      aria-pressed={an}
      onPointerDown={onPointerDown}
      onPointerCancel={onPointerCancel}
      onBlur={onBlur}
      onClick={onClick}
    >
      <SymbolBild name={symbol} />
    </button>
  );
}

/** The outline, a level at a time; an entry with children folds open (F45). */
function Inhalt({ eintraege, gehe }: { eintraege: Gliederung[]; gehe: (seite: number) => void }) {
  return (
    <ul>
      {eintraege.map((e, i) => {
        const titel =
          e.seite === null ? (
            <span className="gedaempft">{e.titel}</span>
          ) : (
            <button type="button" className="verweis" onClick={() => gehe(e.seite!)}>
              {e.titel}
            </button>
          );
        return (
          <li key={i}>
            {e.unter.length ? (
              <details>
                <summary>{titel}</summary>
                <Inhalt eintraege={e.unter} gehe={gehe} />
              </details>
            ) : (
              titel
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Renders a page canvas and releases its backing store only on actual unmount (never on re-renders). */
function SeitenCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    return () => freigebenCanvas(canvas);
  }, []);
  return <canvas ref={ref} />;
}

/**
 * A PDF, every page below the other as in a PDF viewer (0.6, T2), as wide as the panel; only the
 * pages near the view are drawn. Comes up at `seite` and never moves by itself: only a new jump
 * (`sprung.nr`) or his own scrolling, paging and zoom do. An error goes to `onFehler`: an exam
 * then runs on its task text, the clock does not depend on this.
 */
export function PdfFenster({
  datei,
  seite: start,
  sprung,
  onFehler,
  imFenster = false,
  lesen,
  meta,
  cacheSchluessel,
  schreiben,
  notizenLesen,
  notizSetzen,
  notizBearbeiten,
  notizLoeschen,
  kennung,
  cortex,
  brett,
  onAusschnitt,
  onStelle,
  behalten,
  onSynctexKlick,
  kopf,
  melden = true,
  arbeitsortMerken = false,
  merkeOrt,
  aussenSkala = 1,
  neuladen = 0,
}: {
  datei: string;
  seite: number;
  sprung?: PdfSprung | null;
  onFehler: (meldung: string) => void;
  /** Shown in the tutor window (`"links"`: on its left side), not in a view: reported apart, since several can be on screen (BUEHNE-10). */
  imFenster?: boolean | "links";
  /** Where the bytes come from: by default the PDF folders; the Explorer reads its own files. */
  lesen?: (datei: string) => Promise<ArrayBuffer>;
  /** Lightweight mtime/size probe for the in-memory PDF document cache (#2579). */
  meta?: () => Promise<PdfDateiMeta>;
  /** Stable cache key for this PDF file (defaults to `pdf:${datei}` when using default `pdfLesen`). */
  cacheSchluessel?: string;
  /**
   * Writes annotated PDF bytes back, made from the version `stand` (`pdfVersion`); custom `lesen`
   * without `schreiben` hides editing so nothing lands in the wrong place.
   */
  schreiben?: (datei: string, daten: Uint8Array, stand: string) => Promise<void>;
  /** Custom sticky-note loaders/writers (for Datei-Vault PDFs in the Explorer). */
  notizenLesen?: (datei: string) => Promise<PdfNotiz[]>;
  notizSetzen?: (datei: string, seite: number, x: number, y: number, text: string) => Promise<[PdfNotiz, string | null]>;
  notizBearbeiten?: (datei: string, notiz: string, text: string) => Promise<[PdfNotiz, string | null]>;
  notizLoeschen?: (datei: string, notiz: string) => Promise<void>;
  /** The file's fixed ID and its cortex, for the log; without one the log names `datei` as `quelle`. */
  kennung?: string;
  cortex?: string;
  /** The whiteboard this PDF is open beside, for the log. */
  brett?: string;
  /**
   * Offers "Ausschnitt": he frames a place and drags it out. `punkt` is where he let go, in client
   * pixels; `null` when he clicked the frame or took the keyboard.
   */
  onAusschnitt?: (stelle: PdfAusschnitt, punkt: { x: number; y: number } | null) => void;
  /** Offers "Frag zu dieser Stelle" and "Daraus richtige Lektion machen" at marked text and at a frame (WBB3). */
  onStelle?: (was: "frage" | "lektion", stelle: PdfFrageStelle, zusatz?: string) => void;
  /**
   * Offers "Ausschnitt" to keep a frame instead of dragging it out (FX3, the cut-out of an exam
   * task): a click on the frame, which reads `name`, hands over its page and place.
   */
  behalten?: { name: string; onRahmen: (seite: number, bereich: Bereich) => void };
  /** Inverse SyncTeX callback on double click or Ctrl/Cmd+click inside a PDF page (coordinates in PDF points). */
  onSynctexKlick?: (stelle: { seite: number; x: number; y: number }) => void;
  /** More switches at the end of the bar, so it stays one row (the sidebar's, F46). */
  kopf?: ReactNode;
  /** False when embedded in a whiteboard tile so it does not overwrite `wo_bin_ich`. */
  melden?: boolean;
  /** True only for the main Explorer viewer so embedded PDFs do not overwrite `arbeitsort.datei`. */
  arbeitsortMerken?: boolean;
  /** Under this name the viewer keeps page, place and zoom until the app closes, and comes back there. */
  merkeOrt?: string;
  /** External CSS transform scale (e.g. whiteboard camera zoom), so canvases stay sharp when zoomed in (#2600). */
  aussenSkala?: number;
  /** Counts up when the bytes behind `datei` changed: reads them again and keeps page, place and zoom. */
  neuladen?: number;
}) {
  const effektivLesen = lesen ?? pdfLesen;
  const pdfMetaFn = optionalExport<typeof apiMod.pdfMeta>(apiMod, "pdfMeta");
  const effektivMeta = meta ?? (lesen || !pdfMetaFn ? undefined : () => pdfMetaFn(datei));
  const effektivCacheSchluessel = cacheSchluessel ?? (lesen ? undefined : `pdf:${datei}`);
  const effektivSchreiben = schreiben ?? (lesen ? undefined : pdfSchreiben);
  const kannSchreiben = effektivSchreiben !== undefined;
  const [dokument, setDokument] = useState<PdfDokument | null>(null);
  // Counts up to open the file again, after a write while it stays open.
  const [ladung, setLadung] = useState(0);
  const [gliederung, setGliederung] = useState<Gliederung[]>([]);
  const [inhaltOffen, setInhaltOffen] = useState(false);
  const [ort] = useState(() => {
    const o = merkeOrt ? orte.get(merkeOrt) : undefined;
    return o && o.sprung === sprung?.nr ? o : null;
  });
  const gemerktOrtRef = useRef(
    !ort && arbeitsortMerken && !sprung && start <= 1 ? arbeitsort.dateiOrtFuer(kennung, datei) : null,
  );
  const startSeite = ort?.seite ?? gemerktOrtRef.current?.seite ?? start;
  const startZoom =
    ort?.zoom ??
    (gemerktOrtRef.current?.zoom ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, gemerktOrtRef.current.zoom)) : 100);
  const scrollWiederhergestelltRef = useRef(!arbeitsortMerken || !!sprung || !gemerktOrtRef.current);
  const [seite, setSeite] = useState(startSeite);
  // For the scroll handler: which page he went to last, before the render that shows it.
  const seiteRef = useRef(seite);
  seiteRef.current = seite;
  const [eingabe, setEingabe] = useState(String(startSeite));
  const [zoom, setZoom] = useState(startZoom);
  const [werkzeug, setWerkzeug] = useState<PdfWerkzeug>("aus");
  const [breite, setBreite] = useState(0);
  const w = (Math.min(breite, BLATT_MAX) * zoom) / 100;
  // Quantize external whiteboard camera zoom to 0.25 steps in [1, 3] so tiny wheel deltas never thrash the bitmap cache (#2600).
  const renderSkala = Number.isFinite(aussenSkala) && aussenSkala > 1 ? Math.min(3, Math.round(aussenSkala * 4) / 4) : 1;
  const renderSchluessel = `${w}@${renderSkala}`;
  const [marke, setMarke] = useState<Marke | null>(null);
  // The page last drawn: a mark scrolls into view only once its page has its size.
  const [gezeichnet, setGezeichnet] = useState(0);
  const gescrollt = useRef(ort?.sprung ?? 0);
  const flaeche = useRef<HTMLDivElement>(null);
  const fensterRef = useRef<HTMLElement>(null);
  const fehlerMelden = useRef(onFehler);
  fehlerMelden.current = onFehler;
  const dokKontextRef = useRef<{ wert: object } | null>(null);
  const pausiertRef = useRef<{ wert: boolean } | null>(null);
  const blaetterRef = useRef<(HTMLElement | null)[]>([]);
  const scrollRafRef = useRef<number | null>(null);
  const messungRef = useRef<{ start: number; oeffnenMs: number; cacheHit: boolean; gemeldet: boolean } | null>(null);
  // Read when the file is written, not when it was opened: the whiteboard beside it can come later.
  const brettRef = useRef({});
  brettRef.current = { ...(cortex ? { cortex } : {}), ...(brett ? { brett } : {}) };
  useEffect(() => {
    if (dokKontextRef.current) dokKontextRef.current.wert = brettRef.current;
  }, [cortex, brett]);
  const scrollMetaRef = useRef({ arbeitsortMerken, datei, kennung, zoom, seiten: 0 });
  scrollMetaRef.current = { arbeitsortMerken, datei, kennung, zoom, seiten: dokument?.seiten ?? 0 };
  const werkzeugRef = useRef(werkzeug);
  werkzeugRef.current = werkzeug;
  const sofortSichernRef = useRef<(() => Promise<void>) | null>(null);
  const planeSpeichernRef = useRef<(() => void) | null>(null);
  // The pages near the view, the shape (height per width) of those drawn, and the width+scale each canvas was drawn at.
  const [nahe, setNahe] = useState<ReadonlySet<number>>(new Set());
  const [formate, setFormate] = useState<Record<number, number>>(ort?.formate ?? {});
  const [seitenLinks, setSeitenLinks] = useState<Record<number, PdfLink[]>>({});
  const linksGeladen = useRef(new Set<number>());
  const gemalt = useRef(new Map<number, string>());
  // Where he reads: the page at the top of the view and how far down it. When a zoom or a page
  // drawn in its real shape moves the pages, the view stays there (WebKit has no scroll anchoring).
  const anker = useRef(ort?.anker ?? { seite: startSeite, anteil: 0 });
  // shortcut: a page not drawn yet takes the shape of the first one drawn; a PDF of mixed formats moves a little as it draws.
  let erstesForm: number | undefined;
  for (const k in formate) {
    erstesForm = formate[k];
    break;
  }
  const defaultFormat = erstesForm ?? Math.SQRT2;
  const form = (n: number) => formate[n] ?? defaultFormat;

  /** Saves his annotations; returns `"aufgelegt"` when a newer file on disk was merged and must be reloaded. */
  async function speichereDokument(
    d: PdfDokument,
    ziel: string,
    wo: object,
    stand: { wert: Promise<string> },
    gebunden: {
      schreiber: typeof effektivSchreiben;
      leser: typeof effektivLesen;
      cacheSchluessel: typeof effektivCacheSchluessel;
      kontext: { wert: object };
      pausiert: { wert: boolean };
    },
  ): Promise<"nichts" | "gespeichert" | "aufgelegt"> {
    const schreiber = gebunden.schreiber;
    if (!schreiber) return "nichts";
    const gespeichert = await d.speichere?.();
    if (!gespeichert) return "nichts";
    let daten = gespeichert.daten;
    let neuerStand: string;
    let aufgelegt = false;
    let pausiert = false;
    // Only a final failure gives the strokes back; a retry that lands must not log them twice.
    try {
      neuerStand = await pdfVersion(daten);
      try {
        await schreiber(ziel, daten, await stand.wert);
      } catch (e) {
        // Someone else saved the file since it was read (0.7, C2): his strokes go onto that version.
        if (!String(e).includes("inzwischen geändert") || !d.legeAuf) throw e;
        // Rest the pen until reload so no stroke or highlight slips into the old document with the new version tag.
        pausiert = true;
        gebunden.pausiert.wert = true;
        d.werkzeug?.("aus");
        const frisch = await gebunden.leser(ziel);
        // pdf.js takes the buffer over, so the version is named before.
        const frischerStand = await pdfVersion(frisch);
        daten = await d.legeAuf(frisch);
        neuerStand = await pdfVersion(daten);
        await schreiber(ziel, daten, frischerStand);
        aufgelegt = true;
      }
    } catch (e) {
      // Not on disk: the strokes stay to be saved, the next save tries again.
      gespeichert.gescheitert();
      if (pausiert) {
        gebunden.pausiert.wert = false;
        d.werkzeug?.(werkzeugRef.current);
      }
      throw e;
    }
    stand.wert = Promise.resolve(neuerStand);
    optionalExport<typeof pdfLadenMod.pdfCacheUngueltig>(pdfLadenMod, "pdfCacheUngueltig")?.(gebunden.cacheSchluessel);
    try {
      for (const { seite, werkzeug } of gespeichert.gezeichnet) {
        await protokolliere({
          art: "wb_pdf_gezeichnet",
          seite,
          werkzeug: werkzeug === "marker" ? "textmarker" : werkzeug,
          ...wo,
          ...gebunden.kontext.wert,
        });
      }
    } catch (e) {
      // Save already landed; still reload on conflict so the pen never stays muted.
      fehlerMelden.current(String(e));
    }
    return aufgelegt ? "aufgelegt" : "gespeichert";
  }

  useEffect(() => {
    let aktuell = true;
    // Bind target path, IO handlers, cache key and context to this opening so switching PDFs never writes cross-target.
    const ziel = datei;
    const schreiber = effektivSchreiben;
    const leser = effektivLesen;
    const metaFn = effektivMeta;
    const cacheSchluessel = effektivCacheSchluessel;
    const dokKontext = { wert: brettRef.current };
    dokKontextRef.current = dokKontext;
    const dokPausiert = { wert: false };
    pausiertRef.current = dokPausiert;
    const gebunden = { schreiber, leser, cacheSchluessel, kontext: dokKontext, pausiert: dokPausiert };
    let offen: PdfDokument | null = null;
    // One save after the other: closing the window and closing the view can ask at once.
    let speichern = Promise.resolve();
    let speicherUhr: number | undefined;
    // Taken when the file opens: on a switch of `datei` the save runs after the new render and must still name the old PDF.
    const wo = kennung ? { datei: kennung } : { quelle: ziel };
    const stand = { wert: Promise.resolve("") };
    // Only reload after a conflict merge so normal autosaves do not close the open document mid-edit.
    const sichern = (d: PdfDokument) =>
      (speichern = speichern
        .then(async () => {
          if ((await speichereDokument(d, ziel, wo, stand, gebunden)) === "aufgelegt" && aktuell) {
            setLadung((n) => n + 1);
          }
        })
        .catch((e) => fehlerMelden.current(String(e))));
    const sofortSichern = (d: PdfDokument) => {
      if (speicherUhr !== undefined) {
        window.clearTimeout(speicherUhr);
        speicherUhr = undefined;
      }
      return sichern(d);
    };
    const planeSpeichern = (d: PdfDokument) => {
      if (!schreiber) return;
      if (speicherUhr !== undefined) window.clearTimeout(speicherUhr);
      speicherUhr = window.setTimeout(() => {
        speicherUhr = undefined;
        if (aktuell) void sichern(d);
      }, AUTO_SPEICHER_MS);
    };
    let zu: (() => void) | null = null;
    let abAenderung: (() => void) | null = null;
    let vorEntladen: (() => void) | null = null;
    const oeffnenStart = performance.now();
    messungRef.current = null;
    // Without a new mount (Sitzung) a new file must not keep the pictures and shapes of the old one.
    setDokument(null);
    gemalt.current.clear();
    pinGemaltRef.current = null;
    linksGeladen.current.clear();
    setSeitenLinks({});
    setFormate(ort?.formate ?? {});
    // Coming back, the page he was at is drawn with the first picture, not only once the observer has answered.
    setNahe(new Set(ort ? [seiteRef.current] : []));
    const lade = async (): Promise<{ dokument: PdfDokument; cacheHit: boolean; frisch?: Promise<boolean> }> => {
      const oeffneGecacht = optionalExport<typeof pdfLadenMod.oeffnePdfGecacht>(pdfLadenMod, "oeffnePdfGecacht");
      if (cacheSchluessel && metaFn && oeffneGecacht) {
        const sofort = optionalExport<typeof pdfLadenMod.pdfSofort>(pdfLadenMod, "pdfSofort")?.(cacheSchluessel, metaFn);
        if (sofort) {
          stand.wert = Promise.resolve(sofort.stand);
          return sofort;
        }
        let metaOk = false;
        let gelesen = false;
        try {
          const res = await oeffneGecacht({
            schluessel: cacheSchluessel,
            meta: async () => {
              const m = await metaFn();
              metaOk = true;
              return m;
            },
            lesen: () => {
              gelesen = true;
              return leser(ziel);
            },
            version: pdfVersion,
          });
          stand.wert = Promise.resolve(res.stand);
          return { dokument: res.dokument, cacheHit: res.cacheHit };
        } catch (e) {
          // Only fall back when meta/cache itself is unavailable; never re-read/re-parse after a real read or parse error.
          if (metaOk || gelesen) throw e;
        }
      }
      const daten = await leser(ziel);
      // Hashed beside the opening, which need not wait; WebCrypto copies the bytes before pdf.js takes them.
      stand.wert = pdfVersion(daten);
      return { dokument: await ladePdf(daten), cacheHit: false };
    };
    // The file changed while the PDF was closed: read the new one while the old one stays on screen, then swap.
    const frischeAuf = async (d: PdfDokument) => {
      await sofortSichern(d);
      if (!aktuell) return;
      const neu = await pdfLadenMod
        .oeffnePdfGecacht({ schluessel: cacheSchluessel!, meta: metaFn!, lesen: () => leser(ziel), version: pdfVersion })
        .catch(() => null);
      neu?.dokument.schliesse();
      // Gone or unreadable: the old version must not come up again, the new opening says why.
      if (!neu) pdfCacheUngueltig(cacheSchluessel);
      if (!aktuell) return;
      // What he drew while it was read is saved first, or the new version comes up without it. The pen rests
      // meanwhile, so no further stroke slips in; the new version takes it up again.
      dokPausiert.wert = true;
      d.werkzeug?.("aus");
      await sofortSichern(d);
      if (aktuell) setLadung((n) => n + 1);
    };
    lade()
      .then(({ dokument: d, cacheHit, frisch }) => {
        if (!aktuell) {
          d.schliesse();
          return;
        }
        messungRef.current = {
          start: oeffnenStart,
          oeffnenMs: Math.round(performance.now() - oeffnenStart),
          cacheHit,
          gemeldet: false,
        };
        offen = d;
        // Registered like an open note, so closing the app waits for the write (`onCloseRequested`).
        if (schreiber) {
          zu = notizOeffnen(`pdf:${ziel}`, { sofort: () => sofortSichern(d) });
          sofortSichernRef.current = () => sofortSichern(d);
          planeSpeichernRef.current = () => {
            if (speicherUhr !== undefined) planeSpeichern(d);
          };
          abAenderung = d.beiAenderung?.(() => planeSpeichern(d)) ?? null;
          vorEntladen = () => void sofortSichern(d);
          window.addEventListener("beforeunload", vorEntladen);
        }
        d.markerFarbe?.(zuletztMarkerFarbe(PDF_MARKER_FARBEN).hex);
        d.werkzeug?.(schreiber ? werkzeugRef.current : "aus");
        setDokument(d);
        void frisch?.then((ok) => {
          if (!ok && aktuell) void frischeAuf(d);
        });
        setSeite((s) => innerhalb(s, d.seiten));
        // Fewer pages than before: his place is gone, the last page is nearest.
        if (anker.current.seite > d.seiten) anker.current = { seite: d.seiten, anteil: 0 };
        setAngepinnt((p) => (p && p.seite > d.seiten ? null : p));
        // Without an outline the PDF just has no list; that is no error.
        d.gliederung?.().then((g) => aktuell && setGliederung(g), () => {});
      })
      .catch((e) => aktuell && fehlerMelden.current(String(e)));
    return () => {
      aktuell = false;
      if (dokKontextRef.current === dokKontext) dokKontextRef.current = null;
      if (pausiertRef.current === dokPausiert) pausiertRef.current = null;
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      if (speicherUhr !== undefined) {
        window.clearTimeout(speicherUhr);
        speicherUhr = undefined;
      }
      abAenderung?.();
      if (vorEntladen) window.removeEventListener("beforeunload", vorEntladen);
      sofortSichernRef.current = null;
      planeSpeichernRef.current = null;
      const zuSchliessen = offen;
      if (!zuSchliessen) return;
      // `zu` queues the final save under `pdf:${ziel}` (possibly after a prior close write).
      zu?.();
      void Promise.all([speichern, offenesSchreiben(`pdf:${ziel}`)]).finally(() => zuSchliessen.schliesse());
    };
  }, [datei, ladung, neuladen]);

  // Esc puts the pen or marker down, like the whiteboard's tools (F30), unless a field takes the key.
  useEffect(() => {
    const taste = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || istTextfeld(e.target)) return;
      setWerkzeug("aus");
      dokument?.werkzeug?.("aus");
      void sofortSichernRef.current?.();
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [dokument]);

  function waehleWerkzeug(ziel: "marker" | "stift") {
    const neu: PdfWerkzeug = werkzeug === ziel ? "aus" : ziel;
    setWerkzeug(neu);
    if (!pausiertRef.current?.wert) {
      if (neu === "marker") dokument?.markerFarbe?.(zuletztMarkerFarbe(PDF_MARKER_FARBEN).hex);
      dokument?.werkzeug?.(neu);
      void sofortSichernRef.current?.();
    }
    if (neu !== "aus") {
      setSchneiden(false);
      setNotieren(false);
      beendePinModus();
    }
  }

  // Notes (P2) go through the core by the PDF's `quelle`, or through custom Datei-Vault handlers.
  const mitNotizen = !lesen || Boolean(notizenLesen && notizSetzen);
  const effektivNotizSetzen = notizSetzen ?? (lesen ? undefined : pdfNotizSetzen);
  const effektivNotizBearbeiten = notizBearbeiten ?? (lesen ? undefined : pdfNotizBearbeiten);
  const effektivNotizLoeschen = notizLoeschen ?? (lesen ? undefined : pdfNotizLoeschen);
  const mitSichern =
    <A extends unknown[], R>(fn: ((...args: A) => Promise<R>) | undefined) =>
    fn
      ? async (...args: A): Promise<R> => {
          await sofortSichernRef.current?.();
          return fn(...args);
        }
      : undefined;
  const [notieren, setNotieren] = useState(false);
  // The page of a note begun: it stays while he scrolls away, so what he typed is not lost.
  const [entwurfSeite, setEntwurfSeite] = useState<number | null>(null);
  const [notizStart, setNotizStart] = useState<{ seite: number; x: number; y: number; nr: number } | null>(null);
  const notizNr = useRef(0);
  const [notizen, neueNotiz, aktualisiereNotiz, loescheNotiz] = useNotizen(mitNotizen ? datei : null, `${sprung?.nr}:${neuladen}`, notizenLesen);

  const mitBrett = Boolean(onAusschnitt);
  const onStelleRef = useRef(onStelle);
  onStelleRef.current = onStelle;
  const mitStelle = Boolean(onStelle);
  const letzteAuswahl = useRef<PdfAusschnitt | null>(null);
  useEffect(() => {
    if (!mitStelle) return;
    const merke = () => {
      letzteAuswahl.current = auswahlImBlatt(flaeche.current, document.getSelection(), formRef.current) ?? letzteAuswahl.current;
    };
    document.addEventListener("selectionchange", merke);
    return () => document.removeEventListener("selectionchange", merke);
  }, [mitStelle]);
  const frageZurAuswahl = (was: "frage" | "lektion", zusatz?: string) => {
    // Typing the question into the strip took the selection away; the last one is what he means.
    const stelle = auswahlImBlatt(flaeche.current, document.getSelection(), formRef.current) ?? letzteAuswahl.current;
    if (!stelle) return;
    letzteAuswahl.current = null;
    document.getSelection()?.removeAllRanges();
    onStelleRef.current?.(was, stelle, zusatz);
  };
  const frageZurAuswahlRef = useRef(frageZurAuswahl);
  frageZurAuswahlRef.current = frageZurAuswahl;
  // Register highlight (color), note, whiteboard, pin, and tutor actions for the floating text-selection toolbar.
  useEffect(() => {
    const el = flaeche.current;
    if (!el) return;
    const tutor = mitStelle
      ? {
          name: "Frag zu dieser Stelle",
          frage: (zusatz?: string) => frageZurAuswahlRef.current("frage", zusatz),
          lektion: () => frageZurAuswahlRef.current("lektion"),
        }
      : undefined;
    const anpinnenAktion = (rahmen?: Rahmen, ziel?: Element | null) => pinneAuswahlRef.current(rahmen, ziel);
    if (!kannSchreiben) return registriereAuswahlAktionen(el, { tutor, anpinnen: anpinnenAktion });
    return registriereAuswahlAktionen(el, {
      tutor,
      farben: PDF_MARKER_FARBEN,
      markiere: (farbe) => {
        if (!farbe || pausiertRef.current?.wert) return;
        schreib(MARKER_FARBE_KEY, farbe);
        void (async () => {
          await dokument?.markiereAuswahl?.(farbe);
          await sofortSichernRef.current?.();
        })();
      },
      notiz: mitNotizen
        ? (rahmen, ziel) => {
            const blattEl = ziel?.closest<HTMLElement>(".pdf-blatt") ?? blatt(seiteRef.current);
            const s = Number(blattEl?.dataset.seite) || seiteRef.current;
            const br = blattEl?.getBoundingClientRect();
            const in01 = (v: number) => Math.min(1, Math.max(0, v));
            const x = br && br.width > 0 ? in01((rahmen.x + rahmen.b - br.left) / br.width) : 0.5;
            const y = br && br.height > 0 ? in01((rahmen.y - br.top) / br.height) : 0.5;
            if (werkzeugRef.current !== "aus") {
              setWerkzeug("aus");
              dokument?.werkzeug?.("aus");
              void sofortSichernRef.current?.();
            }
            setSchneiden(false);
            setNotieren(false);
            beendePinModus();
            setEntwurfSeite(s);
            setNotizStart({ seite: s, x, y, nr: ++notizNr.current });
          }
        : undefined,
      // Without a drag the text lands in the middle of the board.
      whiteboard: mitBrett ? () => gibTextAbRef.current(null) : undefined,
      anpinnen: anpinnenAktion,
    });
  }, [dokument, kannSchreiben, mitNotizen, mitBrett, mitStelle]);

  // Pinned formula/line strip above the scrollable PDF area (0.8.89, #3122).
  const [anpinnen, setAnpinnen] = useState(false);
  const [pinEntwurf, setPinEntwurf] = useState<{ seite: number; bereich: Bereich } | null>(null);
  const [angepinnt, setAngepinnt] = useState<PdfPinDaten | null>(null);
  const pinAnfang = useRef<{ seite: number; punkt: [number, number] } | null>(null);
  const pinIdRef = useRef(0);
  const pinCanvasRef = useRef<HTMLCanvasElement>(null);
  const pinGemaltRef = useRef<string | null>(null);
  const pinKlickAuswahlRef = useRef<PdfAusschnitt | null>(null);
  function beendePinModus() {
    setAnpinnen(false);
    setPinEntwurf(null);
    pinAnfang.current = null;
    pinKlickAuswahlRef.current = null;
  }
  function pinneStelle(stelle: PdfAusschnitt) {
    document.getSelection()?.removeAllRanges();
    if (werkzeugRef.current !== "aus") {
      setWerkzeug("aus");
      if (!pausiertRef.current?.wert) {
        dokument?.werkzeug?.("aus");
        void sofortSichernRef.current?.();
      }
    }
    setSchneiden(false);
    setNotieren(false);
    pinGemaltRef.current = null;
    setAngepinnt({
      id: ++pinIdRef.current,
      seite: stelle.seite,
      bereich: pinBereichAusAuswahl(stelle.bereich),
      format: stelle.format,
    });
    beendePinModus();
  }
  const pinneAuswahlRef = useRef<(rahmen?: Rahmen, ziel?: Element | null) => void>(() => {});
  pinneAuswahlRef.current = (rahmen, ziel) => {
    const stelle =
      auswahlImBlatt(flaeche.current, document.getSelection(), formRef.current) ??
      auswahlAusRahmen(flaeche.current, rahmen, ziel, formRef.current);
    if (stelle) pinneStelle(stelle);
  };
  useEffect(() => {
    setAngepinnt(null);
    beendePinModus();
    pinGemaltRef.current = null;
  }, [datei]);
  // While pin selection mode is active, Esc cancels only pin mode before parent capture listeners (e.g. PdfLeiste) act.
  useEffect(() => {
    if (!anpinnen) return;
    const taste = (e: globalThis.KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        document.fullscreenElement ||
        istTextfeld(e.target)
      ) {
        return;
      }
      const fenster = fensterRef.current;
      if (!fenster || fenster.closest("[hidden]")) return;
      const oben = obersterDialog();
      if (oben && !oben.contains(fenster)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      beendePinModus();
    };
    window.addEventListener("keydown", taste, true);
    return () => window.removeEventListener("keydown", taste, true);
  }, [anpinnen]);

  // "Ausschnitt" (A8): the frame he draws on the page, in shares of it, and the frame in his hand.
  const [schneiden, setSchneiden] = useState(false);
  const [auswahl, setAuswahl] = useState<{ seite: number; bereich: Bereich } | null>(null);
  const [getragen, setGetragen] = useState<{ x: number; y: number } | null>(null);
  const anfang = useRef<{ seite: number; punkt: [number, number] } | null>(null);
  const griff = useRef<{ x: number; y: number; gezogen: boolean } | null>(null);
  // A frame goes over once: the click that follows a drag may come while its text is still read.
  const abgegeben = useRef(false);
  const gewaehlt = schneiden ? auswahl : null;
  // FX3: a part picked to frame turns the tool on, so he draws right away; done, it goes off again.
  const behaltenName = behalten?.name;
  useEffect(() => {
    setSchneiden(behaltenName !== undefined);
    setAuswahl(null);
    if (behaltenName !== undefined) beendePinModus();
  }, [behaltenName]);
  // In shares of the page the plane lies on, which is the page under the pointer.
  const anteil = (e: PointerEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const in01 = (n: number) => Math.min(1, Math.max(0, n));
    return [in01((e.clientX - r.left) / (r.width || 1)), in01((e.clientY - r.top) / (r.height || 1))];
  };
  function rahme(e: PointerEvent) {
    const a = anfang.current;
    if (!a) return;
    const [x, y] = anteil(e);
    const [ax, ay] = a.punkt;
    setAuswahl({ seite: a.seite, bereich: { x: Math.min(ax, x), y: Math.min(ay, y), b: Math.abs(x - ax), h: Math.abs(y - ay) } });
  }
  function rahmePin(e: PointerEvent) {
    const a = pinAnfang.current;
    if (!a) return;
    const [x, y] = anteil(e);
    const bereich = berechnePinBereich(a.punkt[0], a.punkt[1], x, y);
    setPinEntwurf(bereich ? { seite: a.seite, bereich } : null);
  }
  async function ausschnittVon({ seite: auf, bereich }: { seite: number; bereich: Bereich }): Promise<PdfAusschnitt> {
    const { x, y, b, h } = bereich;
    // A scan or a failed read has no text; the place still goes over.
    const stuecke = (await dokument?.stuecke(auf).catch(() => [])) ?? [];
    const drin = stuecke.filter((s) => s.x + s.b / 2 >= x && s.x + s.b / 2 <= x + b && s.y + s.h / 2 >= y && s.y + s.h / 2 <= y + h);
    return { seite: auf, bereich, text: drin.map((s) => s.str).join(" "), format: form(auf) };
  }
  async function gibAb(punkt: { x: number; y: number } | null) {
    if (abgegeben.current || !gewaehlt || !dokument || !onAusschnitt) return;
    abgegeben.current = true;
    onAusschnitt(await ausschnittVon(gewaehlt), punkt);
    setAuswahl(null);
    setSchneiden(false);
  }
  /** Asks about the frame. Without a text layer the tutor gets it as a picture (a scan, a drawing). */
  async function frageZumRahmen(was: "frage" | "lektion") {
    if (abgegeben.current || !gewaehlt || !dokument || !onStelle) return;
    abgegeben.current = true;
    const stelle: PdfFrageStelle = await ausschnittVon(gewaehlt);
    if (!stelle.text.trim() && was === "frage") {
      const leinwand = document.createElement("canvas");
      try {
        // `breite` is that of the whole page: the cut-out itself gets `BILD_BREITE`.
        const zielBreite = Math.min(BILD_BREITE / stelle.bereich.b, BILD_BREITE * 3);
        if (dokument.zeichneAusschnitt) {
          await dokument.zeichneAusschnitt(stelle.seite, leinwand, zielBreite, stelle.bereich, 1);
        } else {
          await dokument.zeichne(stelle.seite, leinwand, zielBreite, stelle.bereich, 1);
        }
        if (istLeer(leinwand)) throw new Error("leer");
        stelle.bild = { medientyp: "image/jpeg", daten: leinwand.toDataURL("image/jpeg", 0.8) };
      } catch {
        abgegeben.current = false;
        fehlerMelden.current("Die Stelle hat keinen Text und ließ sich nicht als Bild lesen. Zieh einen größeren Rahmen auf.");
        return;
      } finally {
        freigebenCanvas(leinwand);
      }
    }
    onStelle(was, stelle);
    setAuswahl(null);
    setSchneiden(false);
  }

  // Dragging a selected text paragraph from the PDF's text layer onto the whiteboard (0.7, I5).
  const [textAuswahl, setTextAuswahl] = useState<PdfAusschnitt | null>(null);
  // Ctrl held: the selected text can be dragged onto the whiteboard.
  useEffect(() => {
    const setze = (e: globalThis.KeyboardEvent) => void document.documentElement.classList.toggle("strg-gedrueckt", e.ctrlKey);
    const los = () => document.documentElement.classList.remove("strg-gedrueckt");
    window.addEventListener("keydown", setze);
    window.addEventListener("keyup", setze);
    window.addEventListener("blur", los);
    return () => {
      window.removeEventListener("keydown", setze);
      window.removeEventListener("keyup", setze);
      window.removeEventListener("blur", los);
    };
  }, []);
  const formRef = useRef(form);
  formRef.current = form;
  const textZiehbar = Boolean(onAusschnitt) && !schneiden && !notieren && !anpinnen && werkzeug === "aus";

  useEffect(() => {
    if (!textZiehbar) {
      setTextAuswahl(null);
      return;
    }
    const pruefe = () => setTextAuswahl(auswahlImBlatt(flaeche.current, document.getSelection(), formRef.current));
    pruefe();
    document.addEventListener("selectionchange", pruefe);
    return () => document.removeEventListener("selectionchange", pruefe);
  }, [textZiehbar, datei]);

  function gibTextAb(punkt: { x: number; y: number } | null) {
    if (!textAuswahl || !onAusschnitt) return;
    const stelle = textAuswahl;
    setTextAuswahl(null);
    document.getSelection()?.removeAllRanges();
    onAusschnitt(stelle, punkt);
  }

  const gibTextAbRef = useRef(gibTextAb);
  gibTextAbRef.current = gibTextAb;

  function ziehGriff(abgeben: (punkt: { x: number; y: number } | null) => void) {
    return {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        griff.current = { x: e.clientX, y: e.clientY, gezogen: false };
      },
      onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
        const g = griff.current;
        if (!g || (!g.gezogen && Math.hypot(e.clientX - g.x, e.clientY - g.y) < ZIEH_MIN)) return;
        g.gezogen = true;
        setGetragen({ x: e.clientX, y: e.clientY });
      },
      onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
        setGetragen(null);
        if (griff.current?.gezogen) abgeben({ x: e.clientX, y: e.clientY });
      },
      onPointerCancel: () => {
        griff.current = null;
        setGetragen(null);
      },
      // The click after a drag is the drag's own; a click alone (or Enter) lays it without a place.
      onClick: () => {
        const gezogen = griff.current?.gezogen;
        griff.current = null;
        if (!gezogen) abgeben(null);
      },
    };
  }

  // Ctrl/Cmd+wheel and touchpad pinch zoom the page smoothly, plain wheel scrolls. A listener of
  // its own: React's wheel handlers are passive and could not keep the window from zooming itself.
  useEffect(() => {
    const el = flaeche.current;
    if (!el) return;
    const beimRad = (e: WheelEvent) => {
      if ((!e.ctrlKey && !e.metaKey) || el.closest(".brett-pdf:not(.aktiv)")) return;
      e.preventDefault();
      setZoom((z) => radZoom(z, e.deltaY, e.deltaMode));
    };
    el.addEventListener("wheel", beimRad, { passive: false });
    return () => el.removeEventListener("wheel", beimRad);
  }, []);

  useEffect(() => {
    const el = flaeche.current;
    if (!el) return;
    const messen = () => setBreite(el.clientWidth);
    messen();
    if (typeof ResizeObserver === "undefined") return;
    const beobachter = new ResizeObserver(messen);
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);

  const blatt = (n: number) => blaetterRef.current[n - 1] ?? null;
  const gehe = (s: number) => {
    if (!dokument) return;
    const ziel = innerhalb(s, dokument.seiten);
    anker.current = { seite: ziel, anteil: 0 };
    seiteRef.current = ziel;
    setSeite(ziel);
    setEingabe(String(ziel));
    const b = blatt(ziel);
    if (b) flaeche.current?.scrollTo?.({ top: b.offsetTop });
  };
  const springeZuPin = (pin: PdfPinDaten) => {
    if (!dokument) return;
    const ziel = innerhalb(pin.seite, dokument.seiten);
    const anteilY = Math.max(0, Math.min(1, pin.bereich.y));
    anker.current = { seite: ziel, anteil: anteilY };
    seiteRef.current = ziel;
    setSeite(ziel);
    setEingabe(String(ziel));
    const b = blatt(ziel);
    if (b) {
      const zielTop = Math.max(0, b.offsetTop + anteilY * b.offsetHeight - 16);
      flaeche.current?.scrollTo?.({ top: zielTop });
    }
  };

  // Keyed on `nr`: the caller renders the jump anew with every render of its own, and an equal
  // jump must not pull him back to its page (F36, F44).
  const gesprungen = useRef(ort && sprung ? `${sprung.nr}:${datei}` : "");
  useEffect(() => {
    if (!sprung || !dokument) return;
    // The same file read again must not repeat a jump already made.
    const dieser = `${sprung.nr}:${datei}`;
    if (gesprungen.current === dieser) return;
    gesprungen.current = dieser;
    gehe(sprung.seite);
  }, [sprung?.nr, dokument]);

  const merkeRef = useRef(() => {});
  merkeRef.current = () => {
    if (!merkeOrt || !dokument || (sprung && gesprungen.current !== `${sprung.nr}:${datei}`)) return;
    orte.set(merkeOrt, { seite: seiteRef.current, zoom, anker: anker.current, formate, sprung: sprung?.nr });
  };
  useEffect(() => () => merkeRef.current(), []);

  // Keyed on `nr` as well: the search runs once per command.
  useEffect(() => {
    // The mark of the last command goes at once, not only when the new search is done.
    setMarke(null);
    const m = sprung?.markiere;
    if (!m || !sprung || !dokument) return;
    const auf = innerhalb(sprung.seite, dokument.seiten);
    let aktuell = true;
    (m.text ? dokument.stuecke(auf).then((s) => finde(s, m.text!)) : Promise.resolve(null))
      .then((treffer) => {
        if (aktuell) setMarke({ nr: sprung.nr, seite: auf, markierung: { ...m, gefunden: !m.text || treffer !== null }, treffer: treffer ?? [] });
      })
      .catch((e) => aktuell && fehlerMelden.current(String(e)));
    return () => {
      aktuell = false;
    };
  }, [sprung?.nr, dokument]);
  const sichtbar = marke && marke.seite === seite ? marke : null;
  useEffect(() => setEingabe(String(seite)), [seite]);

  // Where the learner reads, for a tutor outside the app (`wo_bin_ich`), with the mark while it is on screen.
  useEffect(() => {
    if (!melden) return;
    meldePdf(sichtbar ? { datei, seite, markierung: sichtbar.markierung } : { datei, seite }, imFenster);
    return () => meldePdf(null, imFenster);
  }, [datei, seite, sichtbar, imFenster, melden]);

  // Internal link annotations for pages in or near view (0.8.9, A3, point 17).
  useEffect(() => {
    if (!dokument?.links) return;
    let aktuell = true;
    for (const n of new Set([seite, ...nahe])) {
      if (n < 1 || n > dokument.seiten || linksGeladen.current.has(n)) continue;
      linksGeladen.current.add(n);
      dokument.links(n).then(
        (ls) => aktuell && ls.length > 0 && setSeitenLinks((alt) => ({ ...alt, [n]: ls })),
        () => {},
      );
    }
    return () => {
      aktuell = false;
    };
  }, [dokument, seite, nahe]);

  useLayoutEffect(() => {
    const el = flaeche.current;
    // Back to where he read, after the pages changed size.
    const a = blatt(anker.current.seite);
    if (el && a) el.scrollTop = a.offsetTop + anker.current.anteil * a.offsetHeight;
  }, [w, formate, dokument]);

  useEffect(() => {
    const el = flaeche.current;
    const ziel = sichtbar && blatt(sichtbar.seite)?.querySelector(".pdf-marke");
    if (!sichtbar || !el || !ziel || gezeichnet !== sichtbar.seite || gescrollt.current === sichtbar.nr) return;
    gescrollt.current = sichtbar.nr;
    const r = ziel.getBoundingClientRect();
    const f = el.getBoundingClientRect();
    el.scrollTo?.({
      top: el.scrollTop + r.top - f.top - (el.clientHeight - r.height) / 2,
      left: el.scrollLeft + r.left - f.left - (el.clientWidth - r.width) / 2,
    });
  }, [sichtbar, gezeichnet]);

  useEffect(() => {
    const el = flaeche.current;
    if (!el || !dokument || typeof IntersectionObserver === "undefined") return;
    const beobachter = new IntersectionObserver(
      (eintraege) =>
        setNahe((alt) => {
          const n = new Set(alt);
          for (const e of eintraege) {
            const s = Number((e.target as HTMLElement).dataset.seite);
            if (e.isIntersecting) n.add(s);
            else n.delete(s);
          }
          return n;
        }),
      // A screen ahead and behind, so a page is drawn before it scrolls in.
      { root: el, rootMargin: "100% 0px" },
    );
    el.querySelectorAll(".pdf-blatt").forEach((b) => beobachter.observe(b));
    return () => beobachter.disconnect();
  }, [dokument]);

  useEffect(() => {
    const el = flaeche.current;
    if (!dokument || !el || w <= 0) return;
    const fertig = gemalt.current;
    const aktuellSeite = seiteRef.current;
    const reihenfolge = [...nahe]
      .sort((a, b) => {
        const da = Math.abs(a - aktuellSeite);
        const db = Math.abs(b - aktuellSeite);
        return da !== db ? da - db : b - a;
      })
      .slice(0, MAX_SEITEN_CANVASES);
    const zielSeiten = new Set(reihenfolge);
    const geschuetzt = new Set(zielSeiten);
    if (aktuellSeite >= 1 && aktuellSeite <= dokument.seiten) geschuetzt.add(aktuellSeite);
    dokument.schuetzeSeiten?.(geschuetzt);
    // A drawn page holds megabytes: outside the viewport cap it gives them back and keeps its box (#2638).
    for (const s of [...fertig.keys()].filter((s) => !zielSeiten.has(s))) {
      dokument.seiteEntfernen?.(s);
      const c = el.querySelector<HTMLCanvasElement>(`[data-seite="${s}"] canvas`);
      if (c) {
        c.width = 0;
        c.height = 0;
      }
      fertig.delete(s);
    }
    // Keep textLayer / annotationEditorLayer scale synced immediately during live zoom/resize (#2409).
    for (const b of el.querySelectorAll<HTMLElement>(".pdf-blatt[data-basis-breite]")) {
      const basis = Number(b.dataset.basisBreite);
      if (basis > 0) b.style.setProperty("--scale-factor", String(w / basis));
    }
    let aktuell = true;
    // Strip fits inside `min(100%, groesse.breite)`, so skip over-rendering wider than the container width.
    const pinBreite =
      angepinnt && breite > 0 ? Math.min(w, Math.round(breite / Math.max(0.01, angepinnt.bereich.b))) : w;
    const pinSchluessel = angepinnt ? `${angepinnt.id}@${pinBreite}@${renderSkala}` : null;
    const pinZoomt =
      angepinnt !== null &&
      pinGemaltRef.current !== null &&
      pinGemaltRef.current.startsWith(`${angepinnt.id}@`) &&
      pinGemaltRef.current !== pinSchluessel;
    // While zooming/resizing, keep already-drawn canvases scaled via CSS and re-render sharply once input settles.
    const warten = [...fertig.values()].some((alt) => alt !== renderSchluessel) || pinZoomt;
    const male = () => {
      // One after the other: a document draws one page at a time (`zeichne` cancels the running one).
      (async () => {
        if (angepinnt && angepinnt.seite <= dokument.seiten && pinSchluessel && pinGemaltRef.current !== pinSchluessel) {
          const pinCanvas = pinCanvasRef.current;
          if (pinCanvas) {
            await dokument.zeichne(angepinnt.seite, pinCanvas, pinBreite, angepinnt.bereich, renderSkala);
            if (!aktuell) return;
            pinGemaltRef.current = pinSchluessel;
          }
        }
        for (const s of reihenfolge) {
          const c = el.querySelector<HTMLCanvasElement>(`[data-seite="${s}"] canvas`);
          if (!c || fertig.get(s) === renderSchluessel) continue;
          await (renderSkala > 1 ? dokument.zeichne(s, c, w, undefined, renderSkala) : dokument.zeichne(s, c, w));
          if (!aktuell) return;
          fertig.delete(s);
          fertig.set(s, renderSchluessel);
          setGezeichnet(s);
          const m = messungRef.current;
          if (m && !m.gemeldet) {
            m.gemeldet = true;
            const seite1Ms = Math.round(performance.now() - m.start);
            void schreibeMessung(
              "PDF",
              `pdf_oeffnen_ms=${m.oeffnenMs} pdf_seite1_ms=${seite1Ms} pdf_cache_hit=${m.cacheHit}`,
            );
          }
          if (c.width > 0 && c.height > 0) {
            const f = c.height / c.width;
            // Only a shape other than the one assumed changes the boxes (and puts him back at his place).
            if (f > 0) setFormate((alt) => ((alt[s] ?? Object.values(alt)[0]) === f ? alt : { ...alt, [s]: f }));
          }
        }
        // Pre-render immediate neighbors (n+1, n-1) offscreen into the bitmap cache for instant paging (#2579).
        if (dokument.vorrendern) {
          for (const nachbar of [aktuellSeite + 1, aktuellSeite - 1]) {
            if (!aktuell) return;
            if (nachbar < 1 || nachbar > dokument.seiten || fertig.get(nachbar) === renderSchluessel) continue;
            await (renderSkala > 1 ? dokument.vorrendern(nachbar, w, renderSkala) : dokument.vorrendern(nachbar, w));
          }
        }
      })().catch((e) => {
        const istAbbruch =
          optionalExport<typeof pdfLadenMod.istAbbruchFehler>(pdfLadenMod, "istAbbruchFehler")?.(e) ??
          (typeof e === "object" &&
            e !== null &&
            ((e as { name?: unknown }).name === "RenderingCancelledException" ||
              (e as { name?: unknown }).name === "AbortException" ||
              (e as { name?: unknown }).name === "AbortError"));
        if (aktuell && !istAbbruch) fehlerMelden.current(String(e));
      });
    };
    const uhr = warten ? window.setTimeout(male, ZOOM_RUHE_MS) : undefined;
    if (!warten) male();
    return () => {
      aktuell = false;
      if (uhr !== undefined) window.clearTimeout(uhr);
      dokument.abbrechen?.();
    };
  }, [dokument, nahe, w, breite, renderSkala, renderSchluessel, angepinnt]);

  /**
   * The page being read is the one most of which is in view, as in pdf.js's viewer; of pages in view
   * alike (small ones, the end of the file) the one he went to stays, else the upper one.
   */
  useEffect(() => {
    if (!arbeitsortMerken || !dokument || scrollWiederhergestelltRef.current) return;
    const el = flaeche.current;
    if (!el) return;
    const scrollTop = gemerktOrtRef.current?.scrollTop;
    if (scrollTop && scrollTop > 0) {
      el.scrollTop = scrollTop;
      const b = blatt(startSeite);
      if (b && b.offsetHeight > 0) {
        anker.current = { seite: startSeite, anteil: Math.max(0, (scrollTop - b.offsetTop) / b.offsetHeight) };
      }
    }
    scrollWiederhergestelltRef.current = true;
  }, [arbeitsortMerken, dokument, startSeite]);

  useEffect(() => {
    if (!arbeitsortMerken || !dokument || !scrollWiederhergestelltRef.current) return;
    arbeitsort.aktualisierePdf({
      kennung,
      pfad: datei,
      seite: innerhalb(seite, dokument.seiten),
      zoom,
      scrollTop: flaeche.current?.scrollTop ?? 0,
    });
  }, [arbeitsortMerken, dokument, kennung, datei, seite, zoom]);

  function berechneScroll() {
    const el = flaeche.current;
    const blaetter = blaetterRef.current;
    const meta = scrollMetaRef.current;
    const anzahl = Math.min(blaetter.length, meta.seiten);
    if (!el || !anzahl) return;
    const oben = el.scrollTop;
    const unten = oben + el.clientHeight;
    // Binary search for the first page whose bottom is below `oben`.
    let links = 0;
    let rechts = anzahl;
    while (links < rechts) {
      const mitte = (links + rechts) >> 1;
      const b = blaetter[mitte];
      if (b && b.offsetTop + b.offsetHeight <= oben) links = mitte + 1;
      else rechts = mitte;
    }
    const zuSehen = (b: HTMLElement) => {
      const top = b.offsetTop;
      return Math.min(unten, top + b.offsetHeight) - Math.max(oben, top);
    };
    // Starting from the page he went to: another takes over only with more of it in view.
    let s = seiteRef.current;
    const jetzt = blaetter[s - 1];
    let meist = jetzt ? zuSehen(jetzt) : -1;
    let anker1: HTMLElement | undefined =
      links < anzahl && blaetter[links] && blaetter[links]!.offsetTop <= oben
        ? blaetter[links]!
        : links > 0
          ? (blaetter[links - 1] ?? undefined)
          : undefined;
    for (let i = links; i < anzahl; i++) {
      const b = blaetter[i];
      if (!b) continue;
      const top = b.offsetTop;
      if (top >= unten) break;
      const sicht = Math.min(unten, top + b.offsetHeight) - Math.max(oben, top);
      if (sicht > meist) {
        meist = sicht;
        s = i + 1;
      }
      if (top <= oben) anker1 = b;
    }
    if (anker1) {
      const top = anker1.offsetTop;
      anker.current = { seite: Number(anker1.dataset.seite), anteil: (oben - top) / (anker1.offsetHeight || 1) };
    }
    setSeite(s);
    if (meta.arbeitsortMerken && scrollWiederhergestelltRef.current) {
      arbeitsort.aktualisierePdf({ kennung: meta.kennung, pfad: meta.datei, seite: s, zoom: meta.zoom, scrollTop: oben });
    }
  }

  function folgeScroll() {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      berechneScroll();
    });
  }

  const seiten = dokument?.seiten ?? 0;

  function onTaste(e: KeyboardEvent<HTMLDivElement>) {
    if ((e.target as Element).closest("input, textarea")) return;
    if (e.key === "PageDown") gehe(seite + 1);
    else if (e.key === "PageUp") gehe(seite - 1);
    else return;
    e.preventDefault();
  }

  function uebernimm() {
    const n = Number(eingabe);
    if (dokument && Number.isInteger(n) && n > 0) gehe(n);
    else setEingabe(String(seite));
  }

  const rahmen = marke && (marke.markierung.bereich ?? umrahme(marke.treffer));

  return (
    <section className="pdf-fenster" ref={fensterRef} aria-label={`PDF ${datei}`} onKeyDown={onTaste}>
      <div className="pdf-leiste">
        <button aria-label="Vorherige Seite" title="Vorherige Seite" disabled={seite <= 1} onClick={() => gehe(seite - 1)}>
          ‹
        </button>
        <input
          inputMode="numeric"
          value={eingabe}
          aria-label="Seite"
          onChange={(e) => setEingabe(e.target.value)}
          onBlur={uebernimm}
          onKeyDown={(e) => {
            if (e.key === "Enter") uebernimm();
          }}
        />
        <span className="gedaempft">/ {seiten || "…"}</span>
        <button aria-label="Nächste Seite" title="Nächste Seite" disabled={seite >= seiten} onClick={() => gehe(seite + 1)}>
          ›
        </button>
        {gliederung.length > 0 && <Schalter name="Inhaltsverzeichnis" symbol="inhalt" an={inhaltOffen} onClick={() => setInhaltOffen(!inhaltOffen)} />}
        {(kannSchreiben || onAusschnitt) && (
          <Schalter
            name="Auswählen: klicken, Text markieren, scrollen"
            symbol="zeiger"
            an={werkzeug === "aus" && !schneiden && !notieren && !anpinnen}
            onClick={() => {
              // Puts every tool down: the pointer is his again.
              if (werkzeug !== "aus") waehleWerkzeug(werkzeug);
              setSchneiden(false);
              setNotieren(false);
              beendePinModus();
            }}
          />
        )}
        {kannSchreiben && (
          <>
            <Schalter name="Textmarker" symbol="textmarker" an={werkzeug === "marker"} onClick={() => waehleWerkzeug("marker")} />
            <Schalter name="Stift" symbol="stift" an={werkzeug === "stift"} onClick={() => waehleWerkzeug("stift")} />
          </>
        )}
        {(onAusschnitt || onStelle || behalten) && (
          <Schalter
            name={behalten ? "Ausschnitt: die Aufgabe einrahmen, dann auf den Rahmen klicken" : "Ausschnitt: eine Stelle einrahmen und aufs Whiteboard ziehen"}
            symbol="ausschnitt"
            an={schneiden}
            onClick={() => {
              // The pen of the PDF and the frame both take the pointer on the page: one at a time.
              if (!schneiden && werkzeug !== "aus") waehleWerkzeug(werkzeug);
              setAuswahl(null);
              setSchneiden(!schneiden);
              setNotieren(false);
              beendePinModus();
            }}
          />
        )}
        {mitNotizen && kannSchreiben && (
          <Schalter
            name="Notiz: an eine Stelle setzen, mit @Tutor fragst du den Tutor"
            symbol="notizen"
            an={notieren}
            onClick={() => {
              // One thing at a time takes the pointer on the page.
              if (!notieren && werkzeug !== "aus") waehleWerkzeug(werkzeug);
              setSchneiden(false);
              setNotieren(!notieren);
              beendePinModus();
            }}
          />
        )}
        <Schalter
          name="Anpinnen: Zeile oder Formel oben fixieren"
          symbol="pin"
          an={anpinnen}
          onPointerDown={(e) => {
            pinKlickAuswahlRef.current =
              !anpinnen && e.button === 0 ? auswahlImBlatt(flaeche.current, document.getSelection(), formRef.current) : null;
          }}
          onPointerCancel={() => {
            pinKlickAuswahlRef.current = null;
          }}
          onBlur={() => {
            pinKlickAuswahlRef.current = null;
          }}
          onClick={(e) => {
            const gespeicherteAuswahl = e.detail > 0 ? pinKlickAuswahlRef.current : null;
            pinKlickAuswahlRef.current = null;
            const auswahlJetzt =
              gespeicherteAuswahl ??
              (!anpinnen ? auswahlImBlatt(flaeche.current, document.getSelection(), formRef.current) : null);
            if (auswahlJetzt) {
              pinneStelle(auswahlJetzt);
              return;
            }
            if (!anpinnen && werkzeug !== "aus") waehleWerkzeug(werkzeug);
            setSchneiden(false);
            setNotieren(false);
            setPinEntwurf(null);
            pinAnfang.current = null;
            setAnpinnen(!anpinnen);
          }}
        />
        <span className="pdf-zoom">
          <button aria-label="Kleiner" title="Kleiner" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom((z) => Math.max(ZOOM_MIN, Math.round(z) - ZOOM_SCHRITT))}>
            −
          </button>
          {/* The quick way back: a click on the number sets 100 %, the whole page width. */}
          <button className="pdf-zoom-wert" aria-label="Zurück auf 100 %" title="Auf 100 % zurücksetzen" onClick={() => setZoom(100)}>
            {Math.round(zoom)} %
          </button>
          <button aria-label="Größer" title="Größer" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom((z) => Math.min(ZOOM_MAX, Math.round(z) + ZOOM_SCHRITT))}>
            +
          </button>
        </span>
        {kopf}
      </div>
      {inhaltOffen && (
        <nav className="pdf-inhalt" aria-label="Inhaltsverzeichnis">
          <Inhalt eintraege={gliederung} gehe={gehe} />
        </nav>
      )}
      {anpinnen && <PdfPinHinweis onAbbrechen={beendePinModus} />}
      {angepinnt && (
        <PdfPinStreifen
          pin={angepinnt}
          blattBreite={w}
          canvasRef={pinCanvasRef}
          onSpringe={() => springeZuPin(angepinnt)}
          onLoesen={() => {
            pinGemaltRef.current = null;
            setAngepinnt(null);
          }}
        />
      )}
      <div
        className="pdf-flaeche"
        ref={flaeche}
        tabIndex={0}
        aria-label="Seiten des PDF"
        onScroll={folgeScroll}
        onPointerUp={() => {
          if (werkzeug !== "aus") planeSpeichernRef.current?.();
        }}
        onDoubleClick={(e) => {
          if (onSynctexKlick) meldeSynctex(e.target, e.clientX, e.clientY, onSynctexKlick);
        }}
        onClick={(e) => {
          if (onSynctexKlick && (e.ctrlKey || e.metaKey)) meldeSynctex(e.target, e.clientX, e.clientY, onSynctexKlick);
        }}
      >
        {!dokument && <p className="gedaempft klein">Das PDF wird geladen …</p>}
        {Array.from({ length: seiten }, (_, i) => {
          const n = i + 1;
          // What lies on a page (marks, notes, the frame) is drawn on every page in view, over its canvas.
          const auf = dokument && (n === seite || nahe.has(n) || ((notieren || notizStart?.seite === n) && n === entwurfSeite));
          return (
            <div
              key={i}
              ref={(el) => {
                blaetterRef.current[i] = el;
              }}
              className="pdf-blatt"
              data-seite={n}
              style={{ width: w, height: w * form(n) }}
            >
              {auf && <SeitenCanvas />}
              {auf && (
                <div className="pdf-auflage">
                  {marke?.seite === n && marke.treffer.map((r, j) => <div key={j} className="pdf-marke" style={lage(r)} aria-hidden />)}
                  {marke?.seite === n && rahmen && <div className="pdf-marke pdf-rahmen" style={lage(rahmen)} aria-hidden />}
                  {(seitenLinks[n] ?? []).map((l, j) => (
                    <button
                      key={`l-${j}`}
                      type="button"
                      className="pdf-link"
                      style={lage(l.bereich)}
                      aria-label={`Zu Seite ${l.seite}`}
                      onClick={() => gehe(l.seite)}
                    />
                  ))}
                  {mitNotizen && (
                    <PdfNotizen
                      datei={datei}
                      seite={n}
                      notizen={notizen}
                      onNeu={neueNotiz}
                      onAktualisiert={aktualisiereNotiz}
                      onGeloescht={loescheNotiz}
                      setzen={notieren}
                      start={notizStart?.seite === n ? notizStart : null}
                      notizSetzen={mitSichern(effektivNotizSetzen)}
                      notizBearbeiten={mitSichern(effektivNotizBearbeiten) ?? null}
                      notizLoeschen={mitSichern(effektivNotizLoeschen) ?? null}
                      wo={{ ...(kennung ? { datei: kennung } : { quelle: datei }), ...brettRef.current }}
                      onEntwurf={() => setEntwurfSeite(n)}
                      onGesetzt={() => {
                        setNotieren(false);
                        setNotizStart(null);
                      }}
                      onFehler={(m) => fehlerMelden.current(m)}
                    />
                  )}
                  {anpinnen && (
                    <div
                      className="pdf-pin-ebene"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.currentTarget.setPointerCapture?.(e.pointerId);
                        pinAnfang.current = { seite: n, punkt: anteil(e) };
                        setPinEntwurf(null);
                      }}
                      onPointerMove={rahmePin}
                      onPointerUp={(e) => {
                        const a = pinAnfang.current;
                        pinAnfang.current = null;
                        if (!a) return;
                        const [x, y] = anteil(e);
                        const bereich = berechnePinBereich(a.punkt[0], a.punkt[1], x, y);
                        setPinEntwurf(null);
                        if (bereich) {
                          pinGemaltRef.current = null;
                          setAngepinnt({ id: ++pinIdRef.current, seite: a.seite, bereich, format: form(a.seite) });
                          setAnpinnen(false);
                        }
                      }}
                      onPointerCancel={() => {
                        pinAnfang.current = null;
                        setPinEntwurf(null);
                      }}
                    />
                  )}
                  {anpinnen && pinEntwurf?.seite === n && (
                    <div className="pdf-pin-auswahl" style={lage(pinEntwurf.bereich)} aria-hidden />
                  )}
                  {schneiden && (
                    <div
                      className="pdf-schnitt"
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.currentTarget.setPointerCapture?.(e.pointerId);
                        anfang.current = { seite: n, punkt: anteil(e) };
                        abgegeben.current = false;
                        setAuswahl(null);
                      }}
                      onPointerMove={rahme}
                      onPointerUp={(e) => {
                        rahme(e);
                        anfang.current = null;
                        setAuswahl((a) => (a && a.bereich.b >= AUSSCHNITT_MIN && a.bereich.h >= AUSSCHNITT_MIN ? a : null));
                      }}
                      onPointerCancel={() => {
                        anfang.current = null;
                        setAuswahl(null);
                      }}
                    />
                  )}
                  {gewaehlt?.seite === n && behalten && (
                    <button
                      type="button"
                      className="pdf-auswahl"
                      style={{ ...lage(gewaehlt.bereich), cursor: "pointer" }}
                      onClick={() => {
                        behalten.onRahmen(n, gewaehlt.bereich);
                        setAuswahl(null);
                      }}
                    >
                      {behalten.name}
                    </button>
                  )}
                  {gewaehlt?.seite === n && !behalten && onStelle && (
                    <div
                      className="pdf-stelle-aktionen"
                      // Under the frame, above it where the page ends.
                      style={gewaehlt.bereich.y + gewaehlt.bereich.h > 0.88 ? { bottom: `${(1 - gewaehlt.bereich.y) * 100}%` } : { top: `${(gewaehlt.bereich.y + gewaehlt.bereich.h) * 100}%` }}
                    >
                      <button type="button" onClick={() => void frageZumRahmen("frage")}>
                        <SymbolBild name="tutor" groesse={16} /> Frag zu dieser Stelle
                      </button>
                      <button type="button" aria-label="Daraus richtige Lektion machen" title="Daraus richtige Lektion machen" onClick={() => void frageZumRahmen("lektion")}>
                        <SymbolBild name="buch" groesse={16} />
                      </button>
                    </div>
                  )}
                  {gewaehlt?.seite === n && !behalten && onAusschnitt && (
                    <button
                      type="button"
                      className="pdf-auswahl"
                      style={lage(gewaehlt.bereich)}
                      aria-label="Ausschnitt aufs Whiteboard legen"
                      {...ziehGriff((p) => void gibAb(p))}
                    >
                      aufs Whiteboard ziehen
                    </button>
                  )}
                  {textAuswahl?.seite === n && (
                    <button
                      type="button"
                      className="pdf-text-griff"
                      // Lies over the selected text, unseen: with Ctrl held the text itself is grabbed (3. 12.).
                      style={{
                        left: `${textAuswahl.bereich.x * 100}%`,
                        top: `${textAuswahl.bereich.y * 100}%`,
                        width: `${textAuswahl.bereich.b * 100}%`,
                        height: `${textAuswahl.bereich.h * 100}%`,
                      }}
                      aria-label="Textabsatz aufs Whiteboard ziehen (Strg gedrückt halten)"
                      // Keep the text selection intact while grabbing or clicking the handle.
                      onMouseDown={(e) => e.preventDefault()}
                      {...ziehGriff(gibTextAb)}
                    >
                      aufs Whiteboard ziehen
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {getragen && <div className="pdf-getragen" style={{ left: getragen.x, top: getragen.y }} aria-hidden />}
    </section>
  );
}
