// pdf.js behind a small interface. It is loaded on first use, because it is large and most
// sessions never open a PDF. The legacy build also runs on the older WebKitGTK of Linux.
import "pdfjs-dist/web/pdf_viewer.css";
import type { Bereich } from "../../../typen/PdfBereich";
import { enden, stueckeAus, type TextStueck } from "./pdf-markierung";

export type PdfWerkzeug = "aus" | "marker" | "stift";

export interface PdfGezeichnet {
  seite: number;
  werkzeug: "marker" | "stift";
}

export interface PdfDokument {
  seiten: number;
  /**
   * Draws a page into the canvas, `breite` CSS pixels wide. With `bereich` (shares of the page) the
   * canvas holds only that cut-out of the page at this scale. A new call replaces the running one.
   */
  zeichne(seite: number, canvas: HTMLCanvasElement, breite: number, bereich?: Bereich): Promise<void>;
  /** The text runs of a page with their boxes, for pointing at a text (BUEHNE-9). */
  stuecke(seite: number): Promise<TextStueck[]>;
  /** Switches the annotation tool (highlight, ink, or off). */
  werkzeug?(w: PdfWerkzeug): void;
  /** Highlights the current DOM text selection in `farbe` (hex) and returns to the previous tool. */
  markiereAuswahl?(farbe: string): Promise<void>;
  /**
   * Returns updated PDF bytes only if annotations changed; otherwise null. `gezeichnet` names each
   * page and tool with annotations not reported by an earlier call, for the log. Whoever could not
   * write the bytes calls `gescheitert`: the next call then returns and reports them again.
   */
  speichere?(): Promise<{ daten: Uint8Array; gezeichnet: PdfGezeichnet[]; gescheitert: () => void } | null>;
  /** Tears down editing layers of a page whose canvas was cleared. */
  seiteEntfernen?(seite: number): void;
  /** The PDF's own table of contents (its outline), empty without one. */
  gliederung?(): Promise<Gliederung[]>;
  /** Internal link annotations of a page (0.8.9, A3, point 17), in shares of the page. */
  links?(seite: number): Promise<PdfLink[]>;
  /**
   * His annotations of this opening laid onto `daten`, a newer version of the file someone else
   * saved meanwhile (0.7, C2): the bytes to save instead.
   */
  legeAuf?(daten: ArrayBuffer): Promise<Uint8Array>;
  /** Fires when annotations become modified (stroke/highlight added or changed). */
  beiAenderung?(fn: () => void): () => void;
  schliesse(): void;
}

/** An entry of the outline; `seite` is `null` where it leads nowhere in the file (a web link, a broken destination). */
export interface Gliederung {
  titel: string;
  seite: number | null;
  unter: Gliederung[];
}

/** An internal link on a PDF page: its box in shares of the page and the 1-based page it jumps to. */
export interface PdfLink {
  bereich: Bereich;
  seite: number;
}

type Umriss = { title: string; dest: string | unknown[] | null; items: Umriss[] };

/** What resolving a PDF destination needs of a pdf.js document. */
interface MitZiel {
  getDestination(name: string): Promise<unknown[] | null>;
  getPageIndex(ref: never): Promise<number>;
}

/** What `gliederungAus` needs of a pdf.js document. */
interface MitGliederung extends MitZiel {
  getOutline(): Promise<Umriss[] | null>;
}

interface LinkAnnot {
  subtype?: string;
  dest?: string | unknown[] | null;
  rect?: number[];
}

interface MitLinks {
  getAnnotations(): Promise<LinkAnnot[]>;
  getViewport(opts: { scale: number }): {
    width: number;
    height: number;
    convertToViewportRectangle(rect: number[]): number[];
  };
}

async function zielSeite(dok: MitZiel, dest: string | unknown[] | null | undefined): Promise<number | null> {
  if (!dest) return null;
  const ziel = typeof dest === "string" ? await dok.getDestination(dest) : dest;
  const ref = ziel?.[0];
  if (ref === undefined || ref === null) return null;
  // A destination names its page by reference, rarely by index.
  return (typeof ref === "number" ? ref : await dok.getPageIndex(ref as never)) + 1;
}

/** The outline of a document with the page of each entry (0.6, T2, F45). */
export async function gliederungAus(dok: MitGliederung): Promise<Gliederung[]> {
  const baue = (eintraege: Umriss[]): Promise<Gliederung[]> =>
    Promise.all(eintraege.map(async (e) => ({ titel: e.title, seite: await zielSeite(dok, e.dest).catch(() => null), unter: await baue(e.items) })));
  return baue((await dok.getOutline()) ?? []);
}

/** Internal link annotations of a page, skipping external URLs and broken destinations (0.8.9, A3). */
export async function linksAus(dok: MitZiel & { numPages: number }, page: MitLinks): Promise<PdfLink[]> {
  const annots = await page.getAnnotations();
  const basis = page.getViewport({ scale: 1 });
  if (!(basis.width > 0 && basis.height > 0)) return [];
  const in01 = (n: number) => Math.min(1, Math.max(0, n));
  const out: PdfLink[] = [];
  for (const a of annots) {
    if (a.subtype !== "Link" || !a.dest || !a.rect || a.rect.length < 4) continue;
    const seite = await zielSeite(dok, a.dest).catch(() => null);
    if (seite === null || seite < 1 || seite > dok.numPages) continue;
    const [x1, y1, x2, y2] = basis.convertToViewportRectangle(a.rect);
    const x = in01(Math.min(x1, x2) / basis.width);
    const y = in01(Math.min(y1, y2) / basis.height);
    const b = Math.min(1 - x, Math.abs(x2 - x1) / basis.width);
    const h = Math.min(1 - y, Math.abs(y2 - y1) / basis.height);
    if (b > 0 && h > 0) out.push({ seite, bereich: { x, y, b, h } });
  }
  return out;
}

/** Sharper on HiDPI screens, but no huge canvases for a page that fills the window. */
const MAX_DICHTE = 2;
/** Cut-outs only allocate pixels for `bereich`, so supersample for HiDPI screens & board zoom. */
const AUSSCHNITT_MIN_DICHTE = 2;
const AUSSCHNITT_MAX_DICHTE = 3;
const MAX_AUSSCHNITT_KANTE = 4096;

/** Pixel density for `zeichne`: cut-outs render sharper on HiDPI displays and zoomed boards. */
export function pdfRenderDichte(dpr: number, ausschnitt: boolean): number {
  const basis = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  if (!ausschnitt) return Math.min(basis, MAX_DICHTE);
  return Math.min(Math.max(basis * 1.5, AUSSCHNITT_MIN_DICHTE), AUSSCHNITT_MAX_DICHTE);
}

type PdfJs = Awaited<ReturnType<typeof ladePdfJs>>;

function ladePdfJs() {
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

function ereignisBus() {
  const hoerer = new Map<string, Set<(daten: unknown) => void>>();
  return {
    on(name: string, fn: (daten: unknown) => void, opts?: { signal?: AbortSignal }) {
      let menge = hoerer.get(name);
      if (!menge) hoerer.set(name, (menge = new Set()));
      menge.add(fn);
      opts?.signal?.addEventListener("abort", () => menge.delete(fn), { once: true });
    },
    off(name: string, fn: (daten: unknown) => void) {
      hoerer.get(name)?.delete(fn);
    },
    dispatch(name: string, daten?: unknown) {
      for (const fn of [...(hoerer.get(name) ?? [])]) fn(daten);
    },
  };
}

async function oeffne(daten: ArrayBuffer) {
  const [pdfjs, worker] = await Promise.all([
    ladePdfJs(),
    import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const pfad = import.meta.env.DEV ? "/node_modules/pdfjs-dist/wasm/" : "/pdfjs-wasm/";
  const aufgabe = pdfjs.getDocument({
    data: new Uint8Array(daten),
    // The worker fetches the image decoders itself; see `pdfWasm` in vite.config.ts.
    useWorkerFetch: true,
    wasmUrl: new URL(pfad, window.location.href).href,
  });
  return { pdfjs, aufgabe };
}

/** The text of every page. A scan has none: its pages come back empty. `label`: the printed page (`/PageLabels`, LZ1). */
export async function pdfTexte(daten: ArrayBuffer): Promise<{ seite: number; text: string; label?: string }[]> {
  const { aufgabe } = await oeffne(daten);
  try {
    const dokument = await aufgabe.promise;
    const labels = await dokument.getPageLabels().catch(() => null);
    const seiten: { seite: number; text: string; label?: string }[] = [];
    for (let seite = 1; seite <= dokument.numPages; seite++) {
      const page = await dokument.getPage(seite);
      const inhalt = await page.getTextContent();
      const text = inhalt.items.map((t) => ("str" in t ? t.str + (t.hasEOL ? "\n" : " ") : "")).join("");
      const label = labels?.[seite - 1];
      seiten.push(label ? { seite, text, label } : { seite, text });
    }
    return seiten;
  } finally {
    void aufgabe.destroy();
  }
}

export async function ladePdf(daten: ArrayBuffer): Promise<PdfDokument> {
  const { pdfjs, aufgabe } = await oeffne(daten);
  const dokument = await aufgabe.promise;

  // A canvas takes one render at a time: the running one is cancelled and awaited first.
  let laufend: { abbrechen: () => void; fertig: Promise<void> } | null = null;
  let aktuellesWerkzeug: PdfWerkzeug = "aus";
  let geaendert = false;
  // "seite:werkzeug" already reported: each is logged once per opening, not with every save.
  const gemeldet = new Set<string>();
  const aenderungHoerer = new Set<() => void>();
  // pdf.js types initialize these hooks as `null` instead of `(() => void) | null`.
  const ablage = dokument.annotationStorage as unknown as {
    onSetModified: (() => void) | null;
    onResetModified: (() => void) | null;
  };
  ablage.onSetModified = () => {
    geaendert = true;
    for (const fn of [...aenderungHoerer]) fn();
  };
  ablage.onResetModified = () => {
    geaendert = false;
  };

  type SeiteEbenen = {
    blatt: HTMLElement;
    textDiv: HTMLDivElement;
    malDiv: HTMLDivElement;
    editorDiv: HTMLDivElement;
    textLayer: InstanceType<PdfJs["TextLayer"]>;
    drawLayer: InstanceType<PdfJs["DrawLayer"]>;
    editorLayer: InstanceType<PdfJs["AnnotationEditorLayer"]>;
    auswahlAbbruch: AbortController;
  };
  const bus = ereignisBus();
  const ebenen = new Map<number, SeiteEbenen>();
  let manager: InstanceType<PdfJs["AnnotationEditorUIManager"]> | null = null;
  let letzterMassstab = 0;

  function istFirefoxOderModernesChromium(): boolean {
    if (typeof navigator === "undefined") return false;
    if (/\bFirefox\//.test(navigator.userAgent)) return true;
    const uaDaten = (navigator as Navigator & { userAgentData?: { brands?: readonly { brand: string; version: string }[] } }).userAgentData;
    const version =
      uaDaten?.brands?.find(({ brand }) => brand === "Chromium")?.version ??
      /\bChrome\/(\d+)\b/.exec(navigator.userAgent)?.[1];
    return !!version && Number.parseInt(version, 10) >= 148;
  }

  /**
   * Mirrors pdf.js's TextLayerBuilder selection handling so dragging across whitespace between
   * absolute-positioned text spans never snaps the selection to the start/end of the page (#2409).
   */
  function bindeTextAuswahl(textDiv: HTMLDivElement, ende: HTMLDivElement): AbortController {
    const abbruch = new AbortController();
    const { signal } = abbruch;
    let zeigerUnten = false;
    let vorherRange: Range | null = null;
    const ueberspringeEndeVerschiebung = istFirefoxOderModernesChromium();

    const zurueck = () => {
      if (ende.parentNode !== textDiv || textDiv.lastChild !== ende) textDiv.append(ende);
      ende.style.width = "";
      ende.style.height = "";
      ende.style.userSelect = "";
      textDiv.classList.remove("selecting");
      vorherRange = null;
    };

    textDiv.addEventListener("mousedown", () => textDiv.classList.add("selecting"), { signal });
    document.addEventListener("pointerdown", () => { zeigerUnten = true; }, { signal });
    document.addEventListener("pointerup", () => {
      zeigerUnten = false;
      zurueck();
    }, { signal });
    window.addEventListener("blur", () => {
      zeigerUnten = false;
      zurueck();
    }, { signal });
    document.addEventListener("keyup", () => {
      if (!zeigerUnten) zurueck();
    }, { signal });
    document.addEventListener("selectionchange", () => {
      const sel = document.getSelection();
      if (!sel || sel.rangeCount === 0) {
        zurueck();
        return;
      }
      let aktiv = false;
      for (let i = 0; i < sel.rangeCount; i++) {
        const r = sel.getRangeAt(i);
        if (typeof r.intersectsNode === "function" ? r.intersectsNode(textDiv) : textDiv.contains(r.commonAncestorContainer)) {
          aktiv = true;
          break;
        }
      }
      if (!aktiv) {
        zurueck();
        return;
      }
      textDiv.classList.add("selecting");
      if (ueberspringeEndeVerschiebung) return;
      const range = sel.getRangeAt(0);
      let startGeaendert = false;
      if (vorherRange !== null) {
        try {
          startGeaendert =
            range.compareBoundaryPoints(Range.END_TO_END, vorherRange) === 0 ||
            range.compareBoundaryPoints(Range.START_TO_END, vorherRange) === 0;
        } catch {
          startGeaendert = false;
        }
      }
      let anker: Node | null = startGeaendert ? range.startContainer : range.endContainer;
      if (anker.nodeType === Node.TEXT_NODE) anker = anker.parentNode;
      if (anker instanceof Element && anker.classList.contains("highlight")) anker = anker.parentNode;
      if (anker instanceof Element && anker !== ende && anker.parentElement?.closest(".textLayer") === textDiv) {
        ende.style.width = textDiv.style.width;
        ende.style.height = textDiv.style.height;
        ende.style.userSelect = "text";
        anker.parentElement.insertBefore(ende, startGeaendert ? anker : anker.nextSibling);
      }
      vorherRange = range.cloneRange();
    }, { signal });

    return abbruch;
  }

  function editorModus(w: PdfWerkzeug) {
    return w === "marker"
      ? pdfjs.AnnotationEditorType.HIGHLIGHT
      : w === "stift"
        ? pdfjs.AnnotationEditorType.INK
        : pdfjs.AnnotationEditorType.NONE;
  }

  function seiteEntfernen(seite: number) {
    const ebene = ebenen.get(seite);
    if (!ebene) return;
    ebenen.delete(seite);
    manager?.commitOrRemove();
    ebene.auswahlAbbruch.abort();
    ebene.textLayer.cancel();
    ebene.editorLayer.destroy();
    ebene.drawLayer.destroy();
    ebene.textDiv.remove();
    ebene.malDiv.remove();
    ebene.editorDiv.remove();
    const rest = ebenen.keys().next().value;
    if (rest !== undefined) bus.dispatch("pagechanging", { pageNumber: rest });
  }

  async function baueEbenen(
    seite: number,
    blatt: HTMLElement,
    page: Awaited<ReturnType<typeof dokument.getPage>>,
    viewport: ReturnType<typeof page.getViewport>,
    basisBreite: number,
    istAbgebrochen: () => boolean,
  ) {
    for (const [s, eb] of [...ebenen]) {
      if (s === seite || eb.blatt === blatt) seiteEntfernen(s);
    }

    const userUnit = viewport.userUnit || 1;
    blatt.dataset.basisBreite = String(basisBreite);
    blatt.style.setProperty("--user-unit", String(userUnit));
    blatt.style.setProperty("--total-scale-factor", "calc(var(--scale-factor, 1) * var(--user-unit))");
    blatt.style.setProperty("--scale-round-x", "1px");
    blatt.style.setProperty("--scale-round-y", "1px");
    blatt.style.setProperty("--scale-factor", String(viewport.scale));

    if (!manager) {
      const behaelter = blatt.closest<HTMLElement>(".pdf-flaeche") ?? blatt;
      manager = new pdfjs.AnnotationEditorUIManager(
        behaelter,
        behaelter,
        null,
        null,
        null,
        null,
        bus,
        dokument,
        null,
        // pdf.js throws in getNonHCMColorName when creating a highlight unless highlightColors is set.
        "yellow=#FFFF98,green=#53FFBC,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F,yellow_HCM=#FFFFCC,green_HCM=#53FFBC,blue_HCM=#80EBFF,pink_HCM=#F6B8FF,red_HCM=#C50043",
        false,
        false,
        false,
        null,
        null,
        false,
      );
      if (aktuellesWerkzeug !== "aus") {
        void manager.updateMode(editorModus(aktuellesWerkzeug), null, true);
      }
    }
    const massstab = viewport.scale / pdfjs.PixelsPerInch.PDF_TO_CSS_UNITS;
    if (massstab !== letzterMassstab) {
      letzterMassstab = massstab;
      bus.dispatch("scalechanging", { scale: massstab });
    }

    const textDiv = document.createElement("div");
    textDiv.className = "textLayer";
    const textLayer = new pdfjs.TextLayer({
      // As a stream the text comes in small pieces: all of a dense page (1300 runs) at once blocks the app for half a second (0.8, F8).
      textContentSource: page.streamTextContent({ includeMarkedContent: true }),
      container: textDiv,
      viewport,
    });
    await textLayer.render();
    if (istAbgebrochen()) {
      textLayer.cancel();
      return;
    }
    // Keep textLayer dimensions 1:1 with .pdf-blatt / <canvas> without round(down, ...) subpixel drift at DPR 1.5 / zoom (#2409).
    const drehung = ((viewport.rotation ?? 0) % 360 + 360) % 360;
    if (drehung % 180 === 0) {
      textDiv.style.width = "100%";
      textDiv.style.height = "100%";
      if (drehung !== 0) textDiv.setAttribute("data-main-rotation", String(drehung));
    } else {
      textDiv.setAttribute("data-main-rotation", String(drehung));
      const raw = viewport.rawDims as { pageWidth?: number; pageHeight?: number } | undefined;
      if (raw?.pageWidth && raw?.pageHeight) {
        textDiv.style.width = `calc(var(--total-scale-factor) * ${raw.pageWidth}px)`;
        textDiv.style.height = `calc(var(--total-scale-factor) * ${raw.pageHeight}px)`;
      }
    }
    const ende = document.createElement("div");
    ende.className = "endOfContent";
    textDiv.append(ende);
    const auswahlAbbruch = bindeTextAuswahl(textDiv, ende);
    // Only the finished layer goes onto the page: while it grows there, every piece lays out and paints all of it again (F8).
    blatt.append(textDiv);

    // The strokes and highlights lie under text and editor layer, as in pdf.js's viewer: on top they
    // would catch the pointer, and the pen gets no move after the first point (0.6, T2, F32).
    // pdf_viewer.css positions DrawLayer SVGs (.highlight, .draw) only inside .canvasWrapper.
    const malDiv = document.createElement("div");
    malDiv.className = "canvasWrapper pdf-mal";
    textDiv.before(malDiv);
    const drawLayer = new pdfjs.DrawLayer({ pageIndex: seite - 1, textLayer: textDiv });
    drawLayer.setParent(malDiv);

    const editorDiv = document.createElement("div");
    editorDiv.className = "annotationEditorLayer";
    // pdf.js focuses a stroke it has just made; WebKitGTK then scrolls the pages by a screen
    // although it is in view (0.6, T2, F44). Once pdf.js is done, the view goes back.
    editorDiv.addEventListener("focusin", () => {
      const f = blatt.closest(".pdf-flaeche");
      if (!f) return;
      const { scrollTop, scrollLeft } = f;
      queueMicrotask(() => f.scrollTo({ top: scrollTop, left: scrollLeft }));
    });
    blatt.append(editorDiv);
    const editorLayer = new pdfjs.AnnotationEditorLayer({
      uiManager: manager,
      div: editorDiv,
      pageIndex: seite - 1,
      structTreeLayer: null as never,
      accessibilityManager: undefined,
      annotationLayer: undefined,
      drawLayer,
      // AnnotationEditorLayer expects `{ div }`; DrawLayer above expects the element directly.
      textLayer: { div: textDiv } as never,
      viewport: viewport.clone({ dontFlip: true }),
      l10n: { get: async (id: string) => id, translate: async () => {}, pause() {}, resume() {} } as never,
      mode: { value: editorModus(aktuellesWerkzeug) } as never,
      enabled: aktuellesWerkzeug !== "aus",
    });
    await editorLayer.render({ viewport });
    if (istAbgebrochen()) {
      auswahlAbbruch.abort();
      editorLayer.destroy();
      drawLayer.destroy();
      textLayer.cancel();
      textDiv.remove();
      malDiv.remove();
      editorDiv.remove();
      return;
    }
    ebenen.set(seite, { blatt, textDiv, malDiv, editorDiv, textLayer, drawLayer, editorLayer, auswahlAbbruch });
    bus.dispatch("pagechanging", { pageNumber: seite });
  }

  return {
    seiten: dokument.numPages,
    werkzeug(w) {
      aktuellesWerkzeug = w;
      if (manager) void manager.updateMode(editorModus(w), null, true);
    },
    async markiereAuswahl(farbe) {
      if (!manager) return;
      const vorher = aktuellesWerkzeug;
      if (vorher !== "marker") {
        await manager.updateMode(pdfjs.AnnotationEditorType.HIGHLIGHT, null, true);
      }
      manager.updateParams(pdfjs.AnnotationEditorParamsType.HIGHLIGHT_COLOR, farbe);
      manager.highlightSelection("floating_button");
      if (vorher !== "marker") {
        await manager.updateMode(editorModus(vorher), null, true);
      }
    },
    async speichere() {
      manager?.endCurrentEditing();
      if (!geaendert) return null;
      const werte = (dokument.annotationStorage.serializable.map?.values() ?? []) as Iterable<{
        annotationType?: number;
        pageIndex?: number;
      }>;
      const neu = new Map<string, PdfGezeichnet>();
      for (const { annotationType: typ, pageIndex } of werte) {
        const werkzeug =
          typ === pdfjs.AnnotationEditorType.HIGHLIGHT ? "marker" : typ === pdfjs.AnnotationEditorType.INK ? "stift" : null;
        const schluessel = `${pageIndex}:${werkzeug}`;
        if (werkzeug && pageIndex !== undefined && !gemeldet.has(schluessel)) {
          neu.set(schluessel, { seite: pageIndex + 1, werkzeug });
        }
      }
      const daten = await dokument.saveDocument();
      geaendert = false;
      for (const k of neu.keys()) gemeldet.add(k);
      return {
        daten,
        gezeichnet: [...neu.values()],
        gescheitert() {
          geaendert = true;
          for (const k of neu.keys()) gemeldet.delete(k);
        },
      };
    },
    seiteEntfernen,
    gliederung: () => gliederungAus(dokument as unknown as MitGliederung),
    links: async (seite) => linksAus(dokument as unknown as MitZiel & { numPages: number }, (await dokument.getPage(seite)) as unknown as MitLinks),
    beiAenderung(fn) {
      aenderungHoerer.add(fn);
      return () => void aenderungHoerer.delete(fn);
    },
    schliesse() {
      aenderungHoerer.clear();
      for (const s of [...ebenen.keys()]) seiteEntfernen(s);
      manager?.destroy();
      manager = null;
      void aufgabe.destroy();
    },
    async legeAuf(daten) {
      manager?.endCurrentEditing();
      const { aufgabe: andere } = await oeffne(daten);
      try {
        const frisch = await andere.promise;
        // Serialized editors are plain values: the other document saves them as its own new annotations.
        for (const [k, v] of dokument.annotationStorage.serializable.map ?? []) frisch.annotationStorage.setValue(k, v);
        return await frisch.saveDocument();
      } finally {
        void andere.destroy();
      }
    },
    async stuecke(seite) {
      const page = await dokument.getPage(seite);
      const inhalt = await page.getTextContent();
      const items = inhalt.items.flatMap((t) => ("str" in t ? [t] : []));
      // shortcut: measured in the generic family pdf.js names, not the PDF's own font; close enough to cut a word out of a run.
      const g = document.createElement("canvas").getContext("2d");
      return stueckeAus(items, page.getViewport({ scale: 1 })).map((s, i) => ({
        ...s,
        enden: g ? enden(g, s.str, inhalt.styles[items[i].fontName]?.fontFamily ?? "sans-serif") : undefined,
      }));
    },
    zeichne(seite, canvas, breite, bereich) {
      laufend?.abbrechen();
      const vorher = laufend?.fertig ?? Promise.resolve();
      let abgebrochen = false;
      let render: { cancel: () => void } | null = null;
      const fertig = vorher
        .catch(() => {})
        .then(async () => {
          if (abgebrochen) return;
          const page = await dokument.getPage(seite);
          if (abgebrochen) return;
          const basis = page.getViewport({ scale: 1 });
          const cssSkala = breite / basis.width;
          const { x, y, b, h } = bereich ?? { x: 0, y: 0, b: 1, h: 1 };
          let dichte = pdfRenderDichte(window.devicePixelRatio || 1, !!bereich);
          const cssBreite = basis.width * cssSkala * b;
          const cssHoehe = basis.height * cssSkala * h;
          if (bereich) {
            // Keep cut-out backing canvases within GPU texture limits on WebKitGTK/Chromium.
            const maxKante = Math.max(cssBreite, cssHoehe) * dichte;
            if (maxKante > MAX_AUSSCHNITT_KANTE) {
              dichte = (dichte * MAX_AUSSCHNITT_KANTE) / maxKante;
            }
          }
          const cssViewport = page.getViewport({ scale: cssSkala });
          const viewport = bereich ? page.getViewport({ scale: cssSkala * dichte }) : cssViewport;
          // Only the cut-out gets pixels: a narrow one would otherwise hold a whole page at its zoom (audit 0.6, finding 11).
          // round, not ceil: ceil can push a capped cut-out past MAX_AUSSCHNITT_KANTE; CSS width rounds up so nothing is cut (#1904).
          canvas.width = Math.max(1, Math.round(cssBreite * dichte));
          canvas.height = Math.max(1, Math.round(cssHoehe * dichte));
          canvas.style.width = `${Math.ceil(cssBreite)}px`;
          // For full pages, map CSS viewport exactly onto integer backing pixels so canvas and textLayer align at DPR 1.5 / zoom (#2409).
          const transform = bereich
            ? [1, 0, 0, 1, -x * viewport.width, -y * viewport.height]
            : [canvas.width / cssBreite, 0, 0, canvas.height / cssHoehe, 0, 0];
          const task = page.render({
            canvas,
            viewport,
            transform,
          });
          render = task;
          await task.promise;
          if (abgebrochen) return;
          const blatt = canvas.parentElement;
          if (blatt?.classList.contains("pdf-blatt")) {
            await baueEbenen(seite, blatt, page, cssViewport, basis.width, () => abgebrochen);
          }
        })
        .catch((e: unknown) => {
          if ((e as { name?: string } | null)?.name !== "RenderingCancelledException") throw e;
        });
      laufend = {
        fertig,
        abbrechen: () => {
          abgebrochen = true;
          render?.cancel();
        },
      };
      return fertig;
    },
  };
}
