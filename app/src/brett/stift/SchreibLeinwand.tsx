import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MutableRefObject,
  type PointerEvent,
} from "react";
import { freigebenCanvas } from "../../bild/speicher";
import { SymbolBild } from "../../design/SymbolBild";
import { pl, uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import {
  AUSWAHL_PADDING,
  auswahlBounds,
  dupliziereStriche,
  formatiereStriche,
  normalisiereBox,
  punktInBox,
  stricheInBox,
  verschiebeStriche,
  type StrichBox,
} from "./auswahl";
import {
  abonniereHandballen,
  coalescedEvents,
  extractWorldPoints,
  handballenStand,
  isStylusEraser,
  meldeStiftEnde,
  meldeStiftErkannt,
  meldeStiftKontakt,
  nurStiftTooltip,
  setzeNurStift,
  shouldIgnoreDrawingPointer,
  type StiftPunkt,
} from "./eingabe";
import { FORM_WERKZEUGE, erstelleFormPunkte, istFormWerkzeug, type FormWerkzeug } from "./formen";
import {
  WINKEL_SNAP_GRAD,
  glaetteStiftPunkt,
  hitTestStrokes,
  radierePunkteAusStrich,
  rasteGeradeAufWinkel,
} from "./glaettung";
import {
  EXPORT_RAND,
  EXPORT_SKALA,
  SEITE_BREITE,
  SEITE_HOEHE,
  exportiereSeiteAlsDataUrl,
  ladeExportHerunter,
  leereLiveEbene,
  zeichneAuswahlEbene,
  zeichneBasisEbene,
  zeichneLiveEbene,
} from "./leinwand";
import { SEITEN_RASTER, type SeitenRaster } from "./raster";
import {
  AUTOSAVE_DEBOUNCE_MS,
  entferneStriche,
  erstelleAutosave,
  fuegeSeiteHinzu,
  fuegeStrichHinzu,
  fuehreSchreibblaetterZusammen,
  hatTauriSchreibblatt,
  ladeSchreibblatt,
  ladeSchreibblattAusVault,
  planeMergeSpeichernNachLaden,
  registriereSchreibblattFlush,
  setzeAktiveSeitenStriche,
  setzeBlattRaster,
  speichereSchreibblatt,
  speichereSchreibblattImVault,
  wechsleSeite,
  type AutosavePuffer,
  type SchreibStrich,
  type SchreibblattDaten,
} from "./seiten";
import {
  RADIER_MODI,
  STIFT_FARBEN,
  STIFT_STAERKEN,
  abonniereStiftWerkzeug,
  leseStiftWerkzeug,
  setzeStiftWerkzeug,
  staerkeZuBreite,
  type StiftFarbPalette,
  type StiftWerkzeugStand,
} from "./werkzeug";
import {
  STANDARD_VERLAUF_GRENZE,
  istDuplizierTaste,
  istLoeschTaste,
  pfeilRichtung,
  stiftFarbKuerzel,
  stiftWerkzeugKuerzel,
  verlaufKuerzel,
} from "./verlauf";
import { istTextfeld } from "../../layout/tastatur";
import { uebungLiveBlick } from "../../liveblick/uebungBruecke";
import { tutorBrett } from "../seite";
import "./schreib-leinwand.css";

const RADIER_TOLERANZ = 14;
const AUSWAHL_KLICK_SCHWELLE = 3;
const DUPLIKAT_VERSATZ = 16;
const NUDGE_FEIN = 1;
const NUDGE_GROB = 10;
const TEMP_RADIERER_KONTEXT_MS = 500;
export const LIVEBLICK_PAUSE_MS = 2000;
export const LIVEBLICK_EXPORT_SKALA = 1;

let strichZaehler = 0;

function neueStrichId(): string {
  strichZaehler += 1;
  return `st-${Date.now().toString(36)}-${strichZaehler}`;
}

function dateinameFuerExport(titel: string | undefined, seiteNr: number): string {
  const basis = (titel ?? "schreibblatt")
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/gi, "-")
    .replace(/^-+|-+$/g, "") || "schreibblatt";
  return `${basis}-seite-${seiteNr}.png`;
}

function fangeZeiger(el: Element | null | undefined, pointerId: number): void {
  try {
    el?.setPointerCapture?.(pointerId);
  } catch {
    // Synthetic or cancelled pointers carry no active OS capture.
  }
}

interface ThemaFarben {
  hintergrund: string;
  rasterFarbe: string;
  punktFarbe: string;
  akzentFarbe: string;
  farbPalette: StiftFarbPalette;
}

function leseThemaFarben(el: HTMLElement | null): ThemaFarben {
  const stil = el && typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  const lies = (varName: string, fallback: string) => stil?.getPropertyValue(varName).trim() || fallback;
  const farbPalette: StiftFarbPalette = {};
  for (const opt of STIFT_FARBEN) {
    farbPalette[opt.id] = lies(opt.cssVar, opt.exportHex);
    if (opt.id === "ink" && opt.markerCssVar) {
      farbPalette.markerInk = lies(opt.markerCssVar, opt.markerExportHex);
    }
  }
  return {
    hintergrund: lies("--sheet", "#fbfcfc"),
    rasterFarbe: lies("--rule", "#cdd1d5"),
    punktFarbe: lies("--muted", "#5c636e"),
    akzentFarbe: lies("--accent", "#4a5d4e"),
    farbPalette,
  };
}

function punktAusBox(box: DOMRect | undefined, clientX: number, clientY: number): [number, number] {
  if (!box || box.width <= 0 || box.height <= 0) return [0, 0];
  const x = ((clientX - box.left) / box.width) * SEITE_BREITE;
  const y = ((clientY - box.top) / box.height) * SEITE_HOEHE;
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

export interface SchreibLeinwandProps {
  blattId: string;
  titel?: string;
  /** Optional board ID for coupling Tutor Live-Blick context (`uebung_liveblick`). */
  brettId?: string | null;
  /** Optional task number passed to `uebung_liveblick` (e.g. "2"). */
  aufgabe?: string | null;
  /** Viewport/camera zoom scale for HiDPI-sharp canvas backing store. */
  zoom?: number;
  /** Optional ref populated with an imperative autosave flush callback (e.g. before PDF export). */
  flushRef?: MutableRefObject<(() => void) | null>;
  /** Diagnostic hook called whenever the static base canvas redraws. */
  onBasisRedraw?: () => void;
  /** Diagnostic hook called whenever the live overlay canvas redraws. */
  onLiveRedraw?: () => void;
  /** Custom export handler; defaults to triggering a browser PNG download. */
  onExportPng?: (dataUrl: string, seiteNr: number, dateiname: string) => void;
  /** Autosave debounce interval in milliseconds. */
  autosaveMs?: number;
  /** Writing-pause debounce in milliseconds before pushing a new Live-Blick snapshot. */
  liveBlickPauseMs?: number;
}

/**
 * 2-layer HiDPI multi-page writing sheet:
 * - Static base canvas (`data-layer="basis"`): paper grid + all committed strokes (redrawn only on
 *   commit, undo, redo, erase, grid switch, page switch, or resize/zoom).
 * - Live overlay canvas (`data-layer="live"`): transparent overlay rendering ONLY the active stroke
 *   during pointer movement for 60–120 fps stylus responsiveness.
 */
export function SchreibLeinwand({
  blattId,
  titel,
  brettId,
  aufgabe,
  zoom = 1,
  flushRef,
  onBasisRedraw,
  onLiveRedraw,
  onExportPng,
  autosaveMs = AUTOSAVE_DEBOUNCE_MS,
  liveBlickPauseMs = LIVEBLICK_PAUSE_MS,
}: SchreibLeinwandProps) {
  const [sprache] = useAppSprache();
  const [daten, setDaten] = useState<SchreibblattDaten>(() => ladeSchreibblatt(blattId));
  const [tempRadiererAktiv, setTempRadiererAktiv] = useState(false);
  const [geradeModus, setGeradeModus] = useState(false);
  const [winkelSnap, setWinkelSnap] = useState(true);
  const [groesse, setGroesse] = useState<{ b: number; h: number }>({ b: 400, h: 566 });
  const [exportFehler, setExportFehler] = useState<string | null>(null);
  const [verlaufStand, setVerlaufStand] = useState<{ undo: number; redo: number }>({ undo: 0, redo: 0 });
  const [speicherStand, setSpeicherStand] = useState<"bereit" | "offen" | "gespeichert" | "fehler">("bereit");
  const [auswahlIds, setAuswahlIds] = useState<ReadonlySet<string>>(() => new Set());
  const [auswahlZieht, setAuswahlZieht] = useState(false);
  const [themaTakt, setThemaTakt] = useState(0);
  const [liveStartet, setLiveStartet] = useState(false);
  const [liveHinweis, setLiveHinweis] = useState<string | null>(null);

  // Subscribe to shared SW1 palm-rejection state and persistent per-user tool selection (SW4).
  const handballen = useSyncExternalStore(abonniereHandballen, handballenStand, handballenStand);
  const werkzeugStand = useSyncExternalStore(abonniereStiftWerkzeug, leseStiftWerkzeug, leseStiftWerkzeug);
  const werkzeugRef = useRef(werkzeugStand);
  werkzeugRef.current = werkzeugStand;
  const geradeModusRef = useRef(geradeModus);
  geradeModusRef.current = geradeModus;
  const winkelSnapRef = useRef(winkelSnap);
  winkelSnapRef.current = winkelSnap;
  const tempRadiererRef = useRef(false);
  const setzeTempRadierer = useCallback((an: boolean) => {
    if (tempRadiererRef.current === an) return;
    tempRadiererRef.current = an;
    setTempRadiererAktiv(an);
  }, []);
  const canvasStiftKontaktRef = useRef(false);
  const beendeCanvasStiftKontakt = useCallback(() => {
    if (!canvasStiftKontaktRef.current) return;
    canvasStiftKontaktRef.current = false;
    meldeStiftEnde();
  }, []);
  const liveBlattAktiv = useSyncExternalStore(
    uebungLiveBlick.abonniere,
    () => uebungLiveBlick.aktivesBlatt() === blattId,
    () => uebungLiveBlick.aktivesBlatt() === blattId,
  );

  const wurzelRef = useRef<HTMLDivElement>(null);
  const flaecheRef = useRef<HTMLDivElement>(null);
  const basisRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const radiererVorschauRef = useRef<HTMLDivElement>(null);
  const liveTimerRef = useRef<number | null>(null);
  const liveStartetRef = useRef(false);
  const themaFarbenRef = useRef<ThemaFarben | null>(null);
  const holeThemaFarben = useCallback((): ThemaFarben => {
    if (!themaFarbenRef.current) {
      themaFarbenRef.current = leseThemaFarben(wurzelRef.current);
    }
    return themaFarbenRef.current;
  }, []);
  const liveRafRef = useRef<number | null>(null);
  const liveRafArtRef = useRef<"strich" | "auswahl" | null>(null);
  const brecheLiveRafAb = useCallback(() => {
    if (liveRafRef.current !== null) {
      cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
    liveRafArtRef.current = null;
  }, []);

  // Release HiDPI canvas GPU backing stores and any pending live rAF on actual unmount only.
  useEffect(() => {
    const basis = basisRef.current;
    const live = liveRef.current;
    return () => {
      brecheLiveRafAb();
      freigebenCanvas(basis);
      freigebenCanvas(live);
    };
  }, [brecheLiveRafAb]);

  const datenRef = useRef(daten);
  datenRef.current = daten;
  const groesseRef = useRef(groesse);
  groesseRef.current = groesse;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onBasisRedrawRef = useRef(onBasisRedraw);
  onBasisRedrawRef.current = onBasisRedraw;
  const onLiveRedrawRef = useRef(onLiveRedraw);
  onLiveRedrawRef.current = onLiveRedraw;

  const loescheLiveTimer = useCallback(() => {
    if (liveTimerRef.current !== null) {
      window.clearTimeout(liveTimerRef.current);
      liveTimerRef.current = null;
    }
  }, []);

  const erstelleLiveSnapshot = useCallback((stand: SchreibblattDaten): string | null => {
    const seite = stand.seiten[stand.aktiveSeite];
    if (!seite) return null;
    return exportiereSeiteAlsDataUrl(seite, stand.raster, {
      format: "png",
      skala: LIVEBLICK_EXPORT_SKALA,
      // Whole page: the core diffs consecutive frames, which needs a constant image size.
    });
  }, []);

  const sendeLiveSnapshotJetzt = useCallback(
    (stand = datenRef.current) => {
      loescheLiveTimer();
      if (uebungLiveBlick.aktivesBlatt() !== blattId) return;
      try {
        const pngUrl = erstelleLiveSnapshot(stand);
        if (!pngUrl) return;
        setLiveHinweis(null);
        void uebungLiveBlick.sendeBlattFrame(blattId, pngUrl);
      } catch (err) {
        setLiveHinweis(err instanceof Error ? err.message : "Live-Snapshot fehlgeschlagen.");
      }
    },
    [blattId, erstelleLiveSnapshot, loescheLiveTimer],
  );

  const planeLiveSnapshot = useCallback(() => {
    loescheLiveTimer();
    if (uebungLiveBlick.aktivesBlatt() !== blattId) return;
    liveTimerRef.current = window.setTimeout(() => {
      liveTimerRef.current = null;
      sendeLiveSnapshotJetzt(datenRef.current);
    }, Math.max(0, liveBlickPauseMs));
  }, [blattId, liveBlickPauseMs, loescheLiveTimer, sendeLiveSnapshotJetzt]);

  // Clear pending writing-pause timer whenever Live-Blick turns off externally.
  useEffect(() => {
    if (!liveBlattAktiv) loescheLiveTimer();
  }, [liveBlattAktiv, loescheLiveTimer]);

  // Keep Tutor context aligned if task number or title updates while Live-Blick is active.
  useEffect(() => {
    if (!liveBlattAktiv) return;
    uebungLiveBlick.aktualisiereBlattSeite(
      blattId,
      datenRef.current.aktiveSeite + 1,
      aufgabe ?? null,
      titel ?? null,
    );
  }, [liveBlattAktiv, blattId, aufgabe, titel]);

  // Clean up timer and detach Live-Blick cleanly when closing or switching sheets.
  useEffect(() => {
    return () => {
      loescheLiveTimer();
      if (uebungLiveBlick.aktivesBlatt() === blattId) {
        void uebungLiveBlick.beendeBlatt(blattId);
      }
    };
  }, [blattId, loescheLiveTimer]);

  // Active stroke lives strictly in refs so pointermove causes zero React re-renders and zero base redraws.
  const aktivStrichRef = useRef<{
    zeiger: number;
    strich: SchreibStrich;
    start: StiftPunkt;
    gerade: boolean;
    form?: FormWerkzeug;
  } | null>(null);
  const radierZugRef = useRef<{
    zeiger: number;
    temporaer: boolean;
    letzter: [number, number];
    vorher: SchreibStrich[];
    hatGeloescht: boolean;
    /** Undo/redo ended the erasing; the drag stays until lift so the temporary eraser is still cleaned up. */
    beendet?: boolean;
  } | null>(null);
  const tempRadiererBisRef = useRef(0);
  const auswahlIdsRef = useRef<ReadonlySet<string>>(auswahlIds);
  auswahlIdsRef.current = auswahlIds;
  const auswahlZugRef = useRef<
    | {
        art: "rahmen";
        zeiger: number;
        zeigerArt: string;
        start: [number, number];
        aktuell: [number, number];
      }
    | {
        art: "bewegen";
        zeiger: number;
        zeigerArt: string;
        start: [number, number];
        vorher: SchreibStrich[];
        ids: ReadonlySet<string>;
        box: StrichBox;
        vorschau: SchreibStrich[];
        dx: number;
        dy: number;
        verschoben: boolean;
      }
    | null
  >(null);

  // Per-page bounded Undo/Redo stacks.
  const undoMapRef = useRef(new Map<string, SchreibStrich[][]>());
  const redoMapRef = useRef(new Map<string, SchreibStrich[][]>());

  /** Strokes left by the latest nudge: while they are still current, key repeat extends that undo step. */
  const nudgeStandRef = useRef<SchreibStrich[] | null>(null);

  const syncVerlauf = useCallback((seiteId: string) => {
    const undo = undoMapRef.current.get(seiteId)?.length ?? 0;
    const redo = redoMapRef.current.get(seiteId)?.length ?? 0;
    setVerlaufStand((alt) => (alt.undo === undo && alt.redo === redo ? alt : { undo, redo }));
  }, []);

  // Lossless debounced autosave buffer with synchronous flush on page switch, blattId change, and unmount.
  const montiertRef = useRef(true);
  const lokalGeaendertRef = useRef(false);
  const vaultLadenRef = useRef<{
    blattId: string;
    promise: Promise<SchreibblattDaten>;
    ausgangsStrichIds: ReadonlySet<string>;
  } | null>(null);
  const ausstehendWaehrendLadenRef = useRef<{ daten: SchreibblattDaten; sofort: boolean } | null>(null);
  const geflushtWaehrendLadenRef = useRef<SchreibblattDaten | null>(null);
  const speicherGenRef = useRef(0);
  const speichereMitStatus = (wert: SchreibblattDaten) => {
    if (!hatTauriSchreibblatt()) {
      const ok = speichereSchreibblatt(wert);
      if (montiertRef.current) setSpeicherStand(ok ? "gespeichert" : "fehler");
      return;
    }
    const gen = ++speicherGenRef.current;
    void speichereSchreibblattImVault(wert).then((ok) => {
      if (montiertRef.current && speicherGenRef.current === gen) {
        setSpeicherStand(ok ? "gespeichert" : "fehler");
      }
    });
  };
  const autosaveRef = useRef<AutosavePuffer<SchreibblattDaten> | null>(null);
  if (!autosaveRef.current) {
    autosaveRef.current = erstelleAutosave<SchreibblattDaten>(speichereMitStatus, autosaveMs);
  }

  // Recreate autosave buffer if debounce delay changes, flushing pending edits first.
  const autosaveMsRef = useRef(autosaveMs);
  useEffect(() => {
    if (autosaveMsRef.current === autosaveMs) return;
    autosaveMsRef.current = autosaveMs;
    autosaveRef.current?.beende();
    autosaveRef.current = erstelleAutosave<SchreibblattDaten>(speichereMitStatus, autosaveMs);
  }, [autosaveMs]);

  const flusheAlles = useCallback(() => {
    const laden = vaultLadenRef.current;
    if (laden) {
      const wartend = ausstehendWaehrendLadenRef.current;
      if (!wartend) return;
      ausstehendWaehrendLadenRef.current = null;
      geflushtWaehrendLadenRef.current = wartend.daten;
      const gen = ++speicherGenRef.current;
      void planeMergeSpeichernNachLaden(
        laden.blattId,
        laden.promise,
        wartend.daten,
        laden.ausgangsStrichIds,
      ).then((ok) => {
        if (montiertRef.current && speicherGenRef.current === gen) {
          setSpeicherStand(ok ? "gespeichert" : "fehler");
        }
      });
      return;
    }
    const wartend = ausstehendWaehrendLadenRef.current;
    if (wartend) {
      ausstehendWaehrendLadenRef.current = null;
      autosaveRef.current?.plane(wartend.daten);
    }
    autosaveRef.current?.flush();
  }, []);

  const planeSpeichern = useCallback((neu: SchreibblattDaten, sofort = false) => {
    lokalGeaendertRef.current = true;
    if (vaultLadenRef.current) {
      // Hold both debounced and immediate Vault writes until initial load merges disk strokes.
      const vorherSofort = ausstehendWaehrendLadenRef.current?.sofort ?? false;
      ausstehendWaehrendLadenRef.current = { daten: neu, sofort: vorherSofort || sofort };
      setSpeicherStand("offen");
      return;
    }
    ausstehendWaehrendLadenRef.current = null;
    const puffer = autosaveRef.current;
    if (!puffer) return;
    puffer.plane(neu);
    if (sofort) {
      puffer.flush();
    } else {
      setSpeicherStand("offen");
    }
  }, []);

  // Expose imperative flush for parent PDF export and flush on pagehide / beforeunload / unmount.
  useEffect(() => {
    montiertRef.current = true;
    if (flushRef) flushRef.current = flusheAlles;
    window.addEventListener("pagehide", flusheAlles);
    window.addEventListener("beforeunload", flusheAlles);
    return () => {
      montiertRef.current = false;
      window.removeEventListener("pagehide", flusheAlles);
      window.removeEventListener("beforeunload", flusheAlles);
      if (flushRef && flushRef.current === flusheAlles) flushRef.current = null;
      flusheAlles();
    };
  }, [flushRef, flusheAlles]);

  // Register this sheet's flush callback so multi-task PDF export flushes sibling task sheets too.
  useEffect(() => registriereSchreibblattFlush(blattId, flusheAlles), [blattId, flusheAlles]);

  // Redraw static base layer when theme or background surface attributes change live (e.g. OS dark-mode switch).
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return;
    const beobachter = new MutationObserver(() => setThemaTakt((n) => n + 1));
    beobachter.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-grund-hell", "data-grund-dunkel"],
    });
    return () => beobachter.disconnect();
  }, []);

  // Release active canvas pen contact if focus is lost, pen lifts outside without capture, or sheet unmounts.
  useEffect(() => {
    const beendeBeiZeiger = (e: globalThis.PointerEvent) => {
      if (e.pointerType !== "pen") return;
      beendeCanvasStiftKontakt();
    };
    const beendeBeiBlur = () => {
      beendeCanvasStiftKontakt();
      setzeTempRadierer(false);
    };
    window.addEventListener("pointerup", beendeBeiZeiger);
    window.addEventListener("pointercancel", beendeBeiZeiger);
    window.addEventListener("blur", beendeBeiBlur);
    return () => {
      window.removeEventListener("pointerup", beendeBeiZeiger);
      window.removeEventListener("pointercancel", beendeBeiZeiger);
      window.removeEventListener("blur", beendeBeiBlur);
      beendeCanvasStiftKontakt();
    };
  }, [beendeCanvasStiftKontakt, setzeTempRadierer]);

  // Flush departing sheet before loading a different `blattId`.
  const vorherBlattIdRef = useRef(blattId);
  useEffect(() => {
    if (vorherBlattIdRef.current === blattId) return;
    flusheAlles();
    vaultLadenRef.current = null;
    ausstehendWaehrendLadenRef.current = null;
    geflushtWaehrendLadenRef.current = null;
    beendeCanvasStiftKontakt();
    setzeTempRadierer(false);
    vorherBlattIdRef.current = blattId;
    brecheLiveRafAb();
    aktivStrichRef.current = null;
    radierZugRef.current = null;
    auswahlZugRef.current = null;
    setAuswahlZieht(false);
    setAuswahlIds((alt) => (alt.size === 0 ? alt : new Set()));
    if (liveRef.current) {
      const { b, h } = groesseRef.current;
      leereLiveEbene(liveRef.current, b, h, undefined, zoomRef.current);
    }
    undoMapRef.current.clear();
    redoMapRef.current.clear();
    lokalGeaendertRef.current = false;
    const geladen = ladeSchreibblatt(blattId);
    datenRef.current = geladen;
    setDaten(geladen);
    speicherGenRef.current += 1;
    setSpeicherStand("bereit");
    syncVerlauf(geladen.seiten[geladen.aktiveSeite].id);
  }, [blattId, flusheAlles, beendeCanvasStiftKontakt, brecheLiveRafAb, setzeTempRadierer, syncVerlauf]);

  // Load persisted sheet data from the Vault (with one-time legacy localStorage migration) in Tauri mode.
  useEffect(() => {
    if (!hatTauriSchreibblatt() || !blattId) return;
    let abgebrochen = false;
    const ausgangsStrichIds = new Set<string>();
    for (const seite of datenRef.current.seiten) {
      for (const strich of seite.striche) ausgangsStrichIds.add(strich.id);
    }
    const ladenPromise = ladeSchreibblattAusVault(blattId);
    vaultLadenRef.current = { blattId, promise: ladenPromise, ausgangsStrichIds };
    geflushtWaehrendLadenRef.current = null;
    void ladenPromise.then((geladen) => {
      if (abgebrochen) return;
      if (vaultLadenRef.current?.promise === ladenPromise) {
        vaultLadenRef.current = null;
      }
      const wartend = ausstehendWaehrendLadenRef.current;
      ausstehendWaehrendLadenRef.current = null;
      const bereitsGeflusht = geflushtWaehrendLadenRef.current;
      geflushtWaehrendLadenRef.current = null;
      const interaktionAktiv = Boolean(
        aktivStrichRef.current || radierZugRef.current || auswahlZugRef.current,
      );
      if (!lokalGeaendertRef.current && !interaktionAktiv) {
        datenRef.current = geladen;
        setDaten(geladen);
        syncVerlauf(geladen.seiten[geladen.aktiveSeite]?.id ?? geladen.seiten[0].id);
        return;
      }
      const aktuell = datenRef.current;
      if (aktuell.blattId !== blattId) return;
      const vereint = fuehreSchreibblaetterZusammen(geladen, aktuell, ausgangsStrichIds);
      const neuSeiten = vereint.seiten.length !== aktuell.seiten.length;
      const neuStriche = vereint.seiten.some(
        (s, i) => s.striche.length !== (aktuell.seiten[i]?.striche.length ?? 0),
      );
      const ziel =
        !lokalGeaendertRef.current && geladen.raster !== vereint.raster
          ? { ...vereint, raster: geladen.raster }
          : vereint;
      if (neuSeiten || neuStriche || ziel.raster !== aktuell.raster) {
        datenRef.current = ziel;
        setDaten(ziel);
      }
      const schonGesichert = wartend === null && bereitsGeflusht === aktuell;
      if (lokalGeaendertRef.current && !schonGesichert && (neuSeiten || neuStriche || wartend !== null)) {
        planeSpeichern(datenRef.current, wartend?.sofort ?? false);
      }
    });
    return () => {
      abgebrochen = true;
      if (vaultLadenRef.current?.promise === ladenPromise) {
        // Flush pending edits via merge-after-load before clearing vaultLadenRef (e.g. on blattId switch).
        flusheAlles();
        vaultLadenRef.current = null;
      }
    };
  }, [blattId, flusheAlles, planeSpeichern, syncVerlauf]);

  // Track untransformed CSS layout dimensions so ancestor `transform: scale(kam.k)` never double-scales HiDPI backing stores.
  useLayoutEffect(() => {
    const box = flaecheRef.current;
    if (!box) return;
    const miss = () => {
      let rohB = box.clientWidth;
      let rohH = box.clientHeight;
      if (rohB <= 0) {
        const r = box.getBoundingClientRect();
        rohB = r.width;
        rohH = r.height;
      }
      if (rohB <= 0) return;
      const b = Math.max(1, Math.round(rohB));
      const h = Math.max(1, Math.round(rohH > 0 ? rohH : (b * SEITE_HOEHE) / SEITE_BREITE));
      setGroesse((alt) => (alt.b === b && alt.h === h ? alt : { b, h }));
    };
    miss();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(miss);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  const aktiveSeiteObj = daten.seiten[daten.aktiveSeite] ?? daten.seiten[0];
  const effektivesWerkzeug = tempRadiererAktiv ? "radierer" : werkzeugStand.werkzeug;

  // Keep Undo/Redo badge synced when active page changes.
  useEffect(() => {
    syncVerlauf(aktiveSeiteObj.id);
  }, [aktiveSeiteObj.id, syncVerlauf]);

  // Cache theme CSS variables once on mount and theme changes so pointermove triggers zero getComputedStyle calls.
  useLayoutEffect(() => {
    themaFarbenRef.current = leseThemaFarben(wurzelRef.current);
  }, [themaTakt]);

  // Layer 1 (static base canvas): redrawn ONLY on commit, undo, redo, erase, grid switch, page switch, or resize/zoom.
  useLayoutEffect(() => {
    const basis = basisRef.current;
    if (!basis) return;
    const { hintergrund, rasterFarbe, punktFarbe, farbPalette } = holeThemaFarben();
    const sichtbareStriche =
      auswahlZieht && auswahlIds.size > 0
        ? aktiveSeiteObj.striche.filter((s) => !auswahlIds.has(s.id))
        : aktiveSeiteObj.striche;
    zeichneBasisEbene(basis, {
      cssBreite: groesse.b,
      cssHoehe: groesse.h,
      raster: daten.raster,
      striche: sichtbareStriche,
      zoom,
      hintergrund,
      rasterFarbe,
      punktFarbe,
      tinteFarbe: farbPalette.ink,
      farbPalette,
    });
    onBasisRedrawRef.current?.();
  }, [aktiveSeiteObj.striche, auswahlIds, auswahlZieht, daten.raster, daten.aktiveSeite, groesse.b, groesse.h, zoom, themaTakt, holeThemaFarben]);

  const zeichneAuswahlOverlay = useCallback(
    (
      striche: readonly SchreibStrich[] = datenRef.current.seiten[datenRef.current.aktiveSeite]?.striche ?? [],
      ids: ReadonlySet<string> = auswahlIdsRef.current,
      meldeRedraw = false,
    ) => {
      const live = liveRef.current;
      if (!live) return;
      const { b, h } = groesseRef.current;
      const z = zoomRef.current;
      const az = auswahlZugRef.current;
      const { akzentFarbe, farbPalette } = holeThemaFarben();
      if (az) {
        if (az.art === "rahmen") {
          zeichneAuswahlEbene(
            live,
            { rahmen: normalisiereBox(az.start, az.aktuell), akzentFarbe },
            b,
            h,
            undefined,
            z,
          );
        } else {
          zeichneAuswahlEbene(
            live,
            {
              auswahlBox: az.box,
              vorschauStriche: az.verschoben ? az.vorschau : undefined,
              dx: az.dx,
              dy: az.dy,
              tinteFarbe: farbPalette.ink,
              farbPalette,
              akzentFarbe,
            },
            b,
            h,
            undefined,
            z,
          );
        }
        if (meldeRedraw) onLiveRedrawRef.current?.();
        return;
      }
      const box = auswahlBounds(striche, ids);
      if (box) {
        zeichneAuswahlEbene(live, { auswahlBox: box, akzentFarbe }, b, h, undefined, z);
      } else {
        leereLiveEbene(live, b, h, undefined, z);
      }
      if (meldeRedraw) onLiveRedrawRef.current?.();
    },
    [holeThemaFarben],
  );

  const leereLive = useCallback(() => {
    const live = liveRef.current;
    if (!live) return;
    const { b, h } = groesseRef.current;
    leereLiveEbene(live, b, h, undefined, zoomRef.current);
  }, []);

  const fuehreLiveRedrawAus = useCallback(
    (art: "strich" | "auswahl") => {
      if (art === "auswahl") {
        zeichneAuswahlOverlay(undefined, undefined, true);
        return;
      }
      const aktiv = aktivStrichRef.current;
      const live = liveRef.current;
      if (!aktiv || !live) return;
      if (aktiv.form && aktiv.strich.punkte.length < 2) {
        leereLive();
        return;
      }
      const { b, h } = groesseRef.current;
      const { farbPalette } = holeThemaFarben();
      zeichneLiveEbene(live, aktiv.strich, b, h, undefined, zoomRef.current, farbPalette.ink, farbPalette);
      onLiveRedrawRef.current?.();
    },
    [holeThemaFarben, leereLive, zeichneAuswahlOverlay],
  );

  const planeLiveRedraw = useCallback(
    (art: "strich" | "auswahl") => {
      liveRafArtRef.current = art;
      if (liveRafRef.current !== null) return;
      liveRafRef.current = requestAnimationFrame(() => {
        liveRafRef.current = null;
        const f = liveRafArtRef.current;
        liveRafArtRef.current = null;
        if (f) fuehreLiveRedrawAus(f);
      });
    },
    [fuehreLiveRedrawAus],
  );

  const leereAuswahl = useCallback(() => {
    brecheLiveRafAb();
    auswahlZugRef.current = null;
    setAuswahlZieht(false);
    setAuswahlIds((alt) => (alt.size === 0 ? alt : new Set()));
    if (!aktivStrichRef.current) zeichneAuswahlOverlay(undefined, new Set());
  }, [brecheLiveRafAb, zeichneAuswahlOverlay]);

  // Keep Layer 2 backing store aligned on resize/zoom and selection changes.
  useLayoutEffect(() => {
    const live = liveRef.current;
    if (!live) return;
    const aktiv = aktivStrichRef.current?.strich ?? null;
    if (aktiv) {
      const { farbPalette } = holeThemaFarben();
      zeichneLiveEbene(live, aktiv, groesse.b, groesse.h, undefined, zoom, farbPalette.ink, farbPalette);
      return;
    }
    zeichneAuswahlOverlay(aktiveSeiteObj.striche, auswahlIds);
  }, [aktiveSeiteObj.striche, auswahlIds, groesse.b, groesse.h, zoom, themaTakt, holeThemaFarben, zeichneAuswahlOverlay]);

  // Clear selection whenever the learner leaves the Auswahl tool (including temporary stylus eraser).
  useEffect(() => {
    if (effektivesWerkzeug === "auswahl") return;
    if (auswahlZugRef.current || auswahlIdsRef.current.size > 0) leereAuswahl();
  }, [effektivesWerkzeug, leereAuswahl]);

  const inSeite = useCallback((clientX: number, clientY: number): [number, number] => {
    return punktAusBox(flaecheRef.current?.getBoundingClientRect(), clientX, clientY);
  }, []);

  // Compositor-only transform keeps pointermove free of layout invalidation; caller passes a pre-read rect.
  const zeigeRadiererVorschau = (e: PointerEvent<HTMLCanvasElement>, box: DOMRect | undefined) => {
    const kreis = radiererVorschauRef.current;
    if (!kreis || !box || box.width <= 0 || box.height <= 0) return;
    const { b, h } = groesseRef.current;
    const px = Math.round(((e.clientX - box.left) / box.width) * b * 10) / 10;
    const py = Math.round(((e.clientY - box.top) / box.height) * h * 10) / 10;
    kreis.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -50%)`;
    kreis.hidden = false;
  };

  const merkeUndo = useCallback(
    (seiteId: string, vorher: SchreibStrich[]) => {
      const alt = undoMapRef.current.get(seiteId) ?? [];
      undoMapRef.current.set(seiteId, [...alt, vorher].slice(-STANDARD_VERLAUF_GRENZE));
      redoMapRef.current.set(seiteId, []);
      nudgeStandRef.current = null;
      syncVerlauf(seiteId);
    },
    [syncVerlauf],
  );

  const bereinigeAuswahlFuerStriche = useCallback((striche: readonly SchreibStrich[]) => {
    const alt = auswahlIdsRef.current;
    if (alt.size === 0) return;
    const vorhanden = new Set(striche.map((s) => s.id));
    const neu = new Set<string>();
    for (const id of alt) {
      if (vorhanden.has(id)) neu.add(id);
    }
    if (neu.size !== alt.size) setAuswahlIds(neu);
  }, []);

  const rueckgaengig = useCallback(() => {
    if (auswahlZugRef.current) return;
    const aktuell = datenRef.current;
    const seite = aktuell.seiten[aktuell.aktiveSeite];
    if (!seite) return;
    const stapel = undoMapRef.current.get(seite.id);
    if (!stapel || stapel.length === 0) return;
    // End a running eraser drag: its undo step is used up, so further erasing could not be undone.
    if (radierZugRef.current) radierZugRef.current.beendet = true;
    const vorher = stapel[stapel.length - 1];
    undoMapRef.current.set(seite.id, stapel.slice(0, -1));
    const redo = redoMapRef.current.get(seite.id) ?? [];
    redoMapRef.current.set(seite.id, [...redo, seite.striche].slice(-STANDARD_VERLAUF_GRENZE));
    const neu = setzeAktiveSeitenStriche(aktuell, vorher);
    datenRef.current = neu;
    setDaten(neu);
    bereinigeAuswahlFuerStriche(vorher);
    planeSpeichern(neu);
    syncVerlauf(seite.id);
    planeLiveSnapshot();
  }, [bereinigeAuswahlFuerStriche, planeLiveSnapshot, planeSpeichern, syncVerlauf]);

  const wiederherstellen = useCallback(() => {
    if (auswahlZugRef.current) return;
    const aktuell = datenRef.current;
    const seite = aktuell.seiten[aktuell.aktiveSeite];
    if (!seite) return;
    const stapel = redoMapRef.current.get(seite.id);
    if (!stapel || stapel.length === 0) return;
    // End a running eraser drag: its undo step is used up, so further erasing could not be undone.
    if (radierZugRef.current) radierZugRef.current.beendet = true;
    const naechster = stapel[stapel.length - 1];
    redoMapRef.current.set(seite.id, stapel.slice(0, -1));
    const undo = undoMapRef.current.get(seite.id) ?? [];
    undoMapRef.current.set(seite.id, [...undo, seite.striche].slice(-STANDARD_VERLAUF_GRENZE));
    const neu = setzeAktiveSeitenStriche(aktuell, naechster);
    datenRef.current = neu;
    setDaten(neu);
    bereinigeAuswahlFuerStriche(naechster);
    planeSpeichern(neu);
    syncVerlauf(seite.id);
    planeLiveSnapshot();
  }, [bereinigeAuswahlFuerStriche, planeLiveSnapshot, planeSpeichern, syncVerlauf]);

  const loescheAuswahl = useCallback(() => {
    const ids = auswahlIdsRef.current;
    if (ids.size === 0) return;
    const aktuell = datenRef.current;
    const seite = aktuell.seiten[aktuell.aktiveSeite];
    if (!seite) return;
    const neu = entferneStriche(aktuell, ids);
    if (neu === aktuell) {
      leereAuswahl();
      wurzelRef.current?.focus({ preventScroll: true });
      return;
    }
    merkeUndo(seite.id, seite.striche);
    datenRef.current = neu;
    setDaten(neu);
    leereAuswahl();
    planeSpeichern(neu);
    planeLiveSnapshot();
    wurzelRef.current?.focus({ preventScroll: true });
  }, [leereAuswahl, merkeUndo, planeLiveSnapshot, planeSpeichern]);

  const dupliziereAuswahl = useCallback(() => {
    if (auswahlZugRef.current) return;
    const aktuell = datenRef.current;
    const seite = aktuell.seiten[aktuell.aktiveSeite];
    const box = seite && auswahlBounds(seite.striche, auswahlIdsRef.current);
    if (!box) return;
    // Shift back inwards at the right/bottom edge so the copy never leaves the page.
    const dx = box.maxX + DUPLIKAT_VERSATZ > SEITE_BREITE ? -DUPLIKAT_VERSATZ : DUPLIKAT_VERSATZ;
    const dy = box.maxY + DUPLIKAT_VERSATZ > SEITE_HOEHE ? -DUPLIKAT_VERSATZ : DUPLIKAT_VERSATZ;
    const kopien = dupliziereStriche(seite.striche, auswahlIdsRef.current, dx, dy, neueStrichId);
    merkeUndo(seite.id, seite.striche);
    const neu = setzeAktiveSeitenStriche(aktuell, [...seite.striche, ...kopien]);
    datenRef.current = neu;
    setDaten(neu);
    setAuswahlIds(new Set(kopien.map((s) => s.id)));
    planeSpeichern(neu);
    planeLiveSnapshot();
    wurzelRef.current?.focus({ preventScroll: true });
  }, [merkeUndo, planeLiveSnapshot, planeSpeichern]);

  /** Sets the pen color/width and applies it to selected strokes as one undo step. */
  const waehleStil = useCallback(
    (stil: Partial<Pick<StiftWerkzeugStand, "farbe" | "staerke">>) => {
      setzeStiftWerkzeug(stil);
      // A running drag commits from its own snapshot and would drop the change.
      if (auswahlZugRef.current) return;
      const aktuell = datenRef.current;
      const seite = aktuell.seiten[aktuell.aktiveSeite];
      if (!seite) return;
      const striche = formatiereStriche(seite.striche, auswahlIdsRef.current, stil);
      if (striche === seite.striche) return;
      merkeUndo(seite.id, seite.striche);
      const neu = setzeAktiveSeitenStriche(aktuell, striche);
      datenRef.current = neu;
      setDaten(neu);
      planeSpeichern(neu);
      planeLiveSnapshot();
    },
    [merkeUndo, planeLiveSnapshot, planeSpeichern],
  );

  const schiebeAuswahl = useCallback(
    ([rx, ry]: readonly [number, number], schritt: number, wiederholt: boolean) => {
      if (auswahlZugRef.current) return;
      const aktuell = datenRef.current;
      const seite = aktuell.seiten[aktuell.aktiveSeite];
      const box = seite && auswahlBounds(seite.striche, auswahlIdsRef.current);
      if (!box) return;
      // Stop at the page edge: a held key must not push strokes out of reach.
      const platz = rx < 0 ? box.minX : rx > 0 ? SEITE_BREITE - box.maxX : ry < 0 ? box.minY : SEITE_HOEHE - box.maxY;
      const weite = Math.min(schritt, Math.floor(platz * 10) / 10);
      if (weite <= 0) return;
      if (!wiederholt || nudgeStandRef.current !== seite.striche) merkeUndo(seite.id, seite.striche);
      const striche = verschiebeStriche(seite.striche, auswahlIdsRef.current, rx * weite, ry * weite);
      nudgeStandRef.current = striche;
      const neu = setzeAktiveSeitenStriche(aktuell, striche);
      datenRef.current = neu;
      setDaten(neu);
      planeSpeichern(neu);
      planeLiveSnapshot();
    },
    [merkeUndo, planeLiveSnapshot, planeSpeichern],
  );

  const leereSeite = useCallback(() => {
    const aktuell = datenRef.current;
    const seite = aktuell.seiten[aktuell.aktiveSeite];
    if (!seite || seite.striche.length === 0) return;
    merkeUndo(seite.id, seite.striche);
    const neu = setzeAktiveSeitenStriche(aktuell, []);
    datenRef.current = neu;
    setDaten(neu);
    leereAuswahl();
    planeSpeichern(neu);
    planeLiveSnapshot();
    // The button disables itself; keep focus on the sheet so Ctrl+Z works right away.
    wurzelRef.current?.focus({ preventScroll: true });
  }, [leereAuswahl, merkeUndo, planeLiveSnapshot, planeSpeichern]);

  const radiereStrecken = useCallback(
    (segmente: ReadonlyArray<readonly [[number, number], [number, number]]>) => {
      if (segmente.length === 0) return;
      const aktuell = datenRef.current;
      const seite = aktuell.seiten[aktuell.aktiveSeite];
      if (!seite || seite.striche.length === 0) return;
      const rz = radierZugRef.current;

      if (werkzeugRef.current.radierModus === "punkt") {
        let striche = seite.striche;
        let geaendert = false;
        for (const [von, bis] of segmente) {
          if (striche.length === 0) break;
          const naechste: SchreibStrich[] = [];
          for (const s of striche) {
            const erg = radierePunkteAusStrich(s, von, bis, RADIER_TOLERANZ, neueStrichId);
            if (erg.geaendert) geaendert = true;
            naechste.push(...erg.teile);
          }
          striche = naechste;
        }
        if (!geaendert) return;
        if (rz && !rz.hatGeloescht) {
          rz.hatGeloescht = true;
          merkeUndo(seite.id, rz.vorher);
        }
        const neu = setzeAktiveSeitenStriche(aktuell, striche);
        datenRef.current = neu;
        setDaten(neu);
        planeSpeichern(neu);
        return;
      }

      const kandidaten = seite.striche.map((s) => ({
        id: s.id,
        punkte: s.punkte.map((p): [number, number] => [p.x, p.y]),
        breite: s.basisBreite,
      }));
      const geloescht = new Set<string>();
      for (const [von, bis] of segmente) {
        const rest = geloescht.size > 0 ? kandidaten.filter((k) => !geloescht.has(k.id)) : kandidaten;
        if (rest.length === 0) break;
        for (const t of hitTestStrokes(von, bis, rest, RADIER_TOLERANZ, 1)) {
          geloescht.add(t.id);
        }
      }
      if (geloescht.size === 0) return;
      if (rz && !rz.hatGeloescht) {
        rz.hatGeloescht = true;
        merkeUndo(seite.id, rz.vorher);
      }
      const neu = entferneStriche(aktuell, geloescht);
      datenRef.current = neu;
      setDaten(neu);
      planeSpeichern(neu);
    },
    [merkeUndo, planeSpeichern],
  );

  const schliesseAktivStrichAb = useCallback(
    (strich: SchreibStrich) => {
      const aktuell = datenRef.current;
      const seite = aktuell.seiten[aktuell.aktiveSeite];
      if (!seite) return;
      merkeUndo(seite.id, seite.striche);
      const neu = fuegeStrichHinzu(aktuell, strich);
      datenRef.current = neu;
      setDaten(neu);
      planeSpeichern(neu);
      planeLiveSnapshot();
    },
    [merkeUndo, planeLiveSnapshot, planeSpeichern],
  );

  const beimRunter = (e: PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.pointerType === "pen") {
      canvasStiftKontaktRef.current = true;
      meldeStiftKontakt();
      // A palm often lands before the pen: drop its stroke so it neither blocks the pen nor gets committed.
      if (aktivStrichRef.current?.strich.zeigerArt === "touch") {
        brecheLiveRafAb();
        aktivStrichRef.current = null;
        leereLive();
      }
    }
    if (shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) {
      e.preventDefault();
      return;
    }
    const tempRadier = isStylusEraser(e);
    const wz = werkzeugRef.current;
    const istRadierer = tempRadier || wz.werkzeug === "radierer";
    const box = istRadierer || e.button === 0 ? flaecheRef.current?.getBoundingClientRect() : undefined;
    const inBox = (cx: number, cy: number): [number, number] => punktAusBox(box, cx, cy);
    if (istRadierer) zeigeRadiererVorschau(e, box);
    if (!tempRadier && e.button !== 0) return;

    e.preventDefault();
    // Cancel any pending pause-snapshot timer as soon as the learner writes again.
    loescheLiveTimer();
    wurzelRef.current?.focus({ preventScroll: true });
    fangeZeiger(liveRef.current, e.pointerId);

    const aktuell = datenRef.current;
    const seite = aktuell.seiten[aktuell.aktiveSeite];
    if (!seite) return;

    if (istRadierer) {
      if (tempRadier) {
        leereAuswahl();
        setzeTempRadierer(true);
      }
      const p = inBox(e.clientX, e.clientY);
      radierZugRef.current = {
        zeiger: e.pointerId,
        temporaer: tempRadier,
        letzter: p,
        vorher: seite.striche,
        hatGeloescht: false,
      };
      radiereStrecken([[p, p]]);
      return;
    }

    if (wz.werkzeug === "auswahl") {
      const laufend = auswahlZugRef.current;
      if (laufend) {
        // A pen may take over an orphaned touch drag because palm rejection ignores its touch pointerup.
        if (e.pointerType !== "pen" || laufend.zeigerArt !== "touch") return;
        brecheLiveRafAb();
        auswahlZugRef.current = null;
        setAuswahlZieht(false);
        zeichneAuswahlOverlay();
      }
      const p = inBox(e.clientX, e.clientY);
      const ids = auswahlIdsRef.current;
      const auswahlBox = auswahlBounds(seite.striche, ids);
      if (auswahlBox && punktInBox(p, auswahlBox, AUSWAHL_PADDING)) {
        const vorschau = seite.striche.filter((s) => ids.has(s.id));
        auswahlZugRef.current = {
          art: "bewegen",
          zeiger: e.pointerId,
          zeigerArt: e.pointerType,
          start: p,
          vorher: seite.striche,
          ids,
          box: auswahlBox,
          vorschau,
          dx: 0,
          dy: 0,
          verschoben: false,
        };
      } else {
        auswahlZugRef.current = {
          art: "rahmen",
          zeiger: e.pointerId,
          zeigerArt: e.pointerType,
          start: p,
          aktuell: p,
        };
        zeichneAuswahlOverlay(seite.striche, ids, true);
      }
      return;
    }

    if (aktivStrichRef.current) return;
    const form = istFormWerkzeug(wz.werkzeug) ? wz.werkzeug : undefined;
    if (form) {
      const p = inBox(e.clientX, e.clientY);
      const start: StiftPunkt = { x: p[0], y: p[1], pressure: 0.5 };
      const strich: SchreibStrich = {
        id: neueStrichId(),
        punkte: [start],
        zeigerArt: e.pointerType,
        eckig: true,
        farbe: wz.farbe,
        basisBreite: staerkeZuBreite(wz.staerke, "stift"),
      };
      aktivStrichRef.current = { zeiger: e.pointerId, strich, start, gerade: false, form };
      return;
    }
    const art = wz.werkzeug === "marker" ? "marker" : "stift";
    const punkte: StiftPunkt[] = extractWorldPoints(e.nativeEvent ?? e, inBox);
    const strich: SchreibStrich = {
      id: neueStrichId(),
      punkte,
      zeigerArt: e.pointerType,
      ...(art === "marker" ? { art: "marker" as const } : {}),
      farbe: wz.farbe,
      basisBreite: staerkeZuBreite(wz.staerke, art),
    };
    const start = punkte[0];
    aktivStrichRef.current = {
      zeiger: e.pointerId,
      strich,
      start,
      gerade: e.shiftKey || geradeModusRef.current,
    };
    const live = liveRef.current;
    if (live) {
      const { b, h } = groesseRef.current;
      const { farbPalette } = holeThemaFarben();
      zeichneLiveEbene(live, strich, b, h, undefined, zoomRef.current, farbPalette.ink, farbPalette);
      onLiveRedrawRef.current?.();
    }
  };

  const beimZiehen = (e: PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.pointerType === "pen") {
      if ((e.buttons ?? 0) !== 0) {
        canvasStiftKontaktRef.current = true;
        meldeStiftKontakt();
      } else {
        beendeCanvasStiftKontakt();
        meldeStiftErkannt();
      }
    }
    if (shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) {
      e.preventDefault();
      return;
    }

    const rz = radierZugRef.current;
    const az = auswahlZugRef.current;
    const aktiv = aktivStrichRef.current;
    const istRadierer = werkzeugRef.current.werkzeug === "radierer" || tempRadiererRef.current || isStylusEraser(e);
    const brauchtBox =
      istRadierer || rz?.zeiger === e.pointerId || az?.zeiger === e.pointerId || aktiv?.zeiger === e.pointerId;
    // Read layout geometry at most once per pointermove and strictly before any DOM writes.
    const box = brauchtBox ? flaecheRef.current?.getBoundingClientRect() : undefined;
    const inBox = (cx: number, cy: number): [number, number] => punktAusBox(box, cx, cy);
    if (istRadierer) zeigeRadiererVorschau(e, box);

    if (rz?.zeiger === e.pointerId) {
      if (rz.temporaer ? !isStylusEraser(e) : !(e.buttons & 1)) {
        radierZugRef.current = null;
        if (rz.temporaer) {
          setzeTempRadierer(false);
          tempRadiererBisRef.current = Date.now() + TEMP_RADIERER_KONTEXT_MS;
        }
        if (rz.hatGeloescht) planeLiveSnapshot();
        return;
      }
      if (rz.beendet) return;
      let prev = rz.letzter;
      const segmente: Array<readonly [[number, number], [number, number]]> = [];
      for (const sample of coalescedEvents(e.nativeEvent ?? e)) {
        const next = inBox(sample.clientX, sample.clientY);
        segmente.push([prev, next]);
        prev = next;
      }
      rz.letzter = prev;
      radiereStrecken(segmente);
      return;
    }

    if (az && az.zeiger === e.pointerId) {
      if (!(e.buttons & 1)) {
        beimLos(e);
        return;
      }
      const p = inBox(e.clientX, e.clientY);
      if (az.art === "rahmen") {
        az.aktuell = p;
        planeLiveRedraw("auswahl");
      } else {
        const dx = Math.round((p[0] - az.start[0]) * 10) / 10;
        const dy = Math.round((p[1] - az.start[1]) * 10) / 10;
        if (dx === az.dx && dy === az.dy) return;
        az.dx = dx;
        az.dy = dy;
        if (!az.verschoben && Math.hypot(dx, dy) > 0) {
          az.verschoben = true;
          setAuswahlZieht(true);
        }
        planeLiveRedraw("auswahl");
      }
      return;
    }

    if (aktiv && aktiv.zeiger === e.pointerId) {
      // Pressing the pen barrel/eraser button mid-stroke commits the stroke and switches temporarily to eraser.
      if (e.pointerType === "pen" && isStylusEraser(e)) {
        brecheLiveRafAb();
        aktivStrichRef.current = null;
        leereLive();
        if (!aktiv.form || aktiv.strich.punkte.length >= 2) {
          schliesseAktivStrichAb(aktiv.strich);
        }
        setzeTempRadierer(true);
        const seite = datenRef.current.seiten[datenRef.current.aktiveSeite];
        if (seite) {
          const p = inBox(e.clientX, e.clientY);
          radierZugRef.current = {
            zeiger: e.pointerId,
            temporaer: true,
            letzter: p,
            vorher: seite.striche,
            hatGeloescht: false,
          };
          radiereStrecken([[p, p]]);
        }
        return;
      }
      if (!(e.buttons & 1)) {
        beimLos(e);
        return;
      }
      if (aktiv.form) {
        const rohEnde = inBox(e.clientX, e.clientY);
        const punkte = erstelleFormPunkte(
          aktiv.form,
          aktiv.start,
          { x: rohEnde[0], y: rohEnde[1] },
          {
            shift: e.shiftKey,
            snapGrad: winkelSnapRef.current ? WINKEL_SNAP_GRAD : 0,
            basisBreite: aktiv.strich.basisBreite,
          },
        );
        aktiv.strich.punkte = punkte;
        planeLiveRedraw("strich");
        return;
      }
      const samples = extractWorldPoints(e.nativeEvent ?? e, inBox);
      let geaendert = false;
      // Latch straight-line mode once activated so releasing Shift mid-drag or before lift never adds a hook.
      if (e.shiftKey || geradeModusRef.current) aktiv.gerade = true;
      if (aktiv.gerade) {
        const rohEnde = samples.at(-1);
        if (rohEnde) {
          const gerastet = winkelSnapRef.current ? rasteGeradeAufWinkel(aktiv.start, rohEnde, WINKEL_SNAP_GRAD) : rohEnde;
          const ziel: StiftPunkt = { x: gerastet.x, y: gerastet.y, pressure: aktiv.start.pressure };
          const vor = aktiv.strich.punkte.at(-1);
          if (aktiv.strich.punkte.length !== 2 || !vor || vor.x !== ziel.x || vor.y !== ziel.y) {
            aktiv.strich.punkte = [aktiv.start, ziel];
            geaendert = true;
          }
        }
      } else {
        for (const pt of samples) {
          const vor = aktiv.strich.punkte.at(-1);
          if (vor && Math.hypot(pt.x - vor.x, pt.y - vor.y) < 1) continue;
          aktiv.strich.punkte.push(vor ? glaetteStiftPunkt(vor, pt) : pt);
          geaendert = true;
        }
      }
      if (geaendert && liveRef.current) {
        planeLiveRedraw("strich");
      }
      return;
    }

    // Hovering with pen: mirror barrel/tail eraser button in toolbar and auto-restore on release.
    if (e.pointerType === "pen") {
      setzeTempRadierer(isStylusEraser(e));
    }
  };

  const beimLos = (e: PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.pointerType === "pen") {
      canvasStiftKontaktRef.current = false;
      meldeStiftEnde();
    }
    if (shouldIgnoreDrawingPointer(e.pointerType, handballenStand())) {
      e.preventDefault();
      // Touch became ignored mid-stroke (pen hover or toggle): without this the stroke would block all later ones.
      if (aktivStrichRef.current?.zeiger === e.pointerId) {
        brecheLiveRafAb();
        aktivStrichRef.current = null;
        leereLive();
      }
      return;
    }
    const rz = radierZugRef.current;
    if (rz?.zeiger === e.pointerId) {
      if (rz.temporaer) {
        setzeTempRadierer(false);
        tempRadiererBisRef.current = Date.now() + TEMP_RADIERER_KONTEXT_MS;
      }
      radierZugRef.current = null;
      if (rz.hatGeloescht) planeLiveSnapshot();
      return;
    }

    const az = auswahlZugRef.current;
    if (az && az.zeiger === e.pointerId) {
      brecheLiveRafAb();
      auswahlZugRef.current = null;
      if (az.art === "bewegen") {
        setAuswahlZieht(false);
        if (e.type !== "pointercancel" && az.verschoben && (az.dx !== 0 || az.dy !== 0)) {
          const aktuell = datenRef.current;
          const seite = aktuell.seiten[aktuell.aktiveSeite];
          if (seite) {
            merkeUndo(seite.id, az.vorher);
            const verschoben = verschiebeStriche(az.vorher, az.ids, az.dx, az.dy);
            const neu = setzeAktiveSeitenStriche(aktuell, verschoben);
            datenRef.current = neu;
            setDaten(neu);
            planeSpeichern(neu);
            planeLiveSnapshot();
          }
        }
        zeichneAuswahlOverlay();
        return;
      }
      if (e.type === "pointercancel") {
        leereAuswahl();
        return;
      }
      const seite = datenRef.current.seiten[datenRef.current.aktiveSeite];
      if (!seite) {
        leereAuswahl();
        return;
      }
      const p = inSeite(e.clientX, e.clientY);
      const box = normalisiereBox(az.start, p);
      let treffer: Set<string>;
      if (box.maxX - box.minX < AUSWAHL_KLICK_SCHWELLE && box.maxY - box.minY < AUSWAHL_KLICK_SCHWELLE) {
        const kandidaten = seite.striche.map((s) => ({
          id: s.id,
          punkte: s.punkte.map((pt): [number, number] => [pt.x, pt.y]),
          breite: s.basisBreite,
        }));
        const klickTreffer = hitTestStrokes(p, p, kandidaten, 8, 1);
        const oberster = klickTreffer.at(-1);
        treffer = oberster ? new Set([oberster.id]) : new Set();
      } else {
        treffer = stricheInBox(seite.striche, box);
      }
      setAuswahlIds(treffer);
      zeichneAuswahlOverlay(seite.striche, treffer);
      return;
    }

    const aktiv = aktivStrichRef.current;
    if (!aktiv || aktiv.zeiger !== e.pointerId) return;
    brecheLiveRafAb();
    aktivStrichRef.current = null;
    leereLive();

    if (e.type === "pointercancel") return;
    const box = flaecheRef.current?.getBoundingClientRect();
    const inBox = (cx: number, cy: number): [number, number] => punktAusBox(box, cx, cy);
    const ende = inBox(e.clientX, e.clientY);
    if (aktiv.form) {
      const punkte = erstelleFormPunkte(
        aktiv.form,
        aktiv.start,
        { x: ende[0], y: ende[1] },
        {
          shift: e.shiftKey,
          snapGrad: winkelSnapRef.current ? WINKEL_SNAP_GRAD : 0,
          basisBreite: aktiv.strich.basisBreite,
        },
      );
      if (punkte.length < 2) return;
      aktiv.strich.punkte = punkte;
      schliesseAktivStrichAb(aktiv.strich);
      return;
    }
    const letzter = aktiv.strich.punkte.at(-1);
    // Inherit last sampled pen pressure on Windows Ink lift (pressure === 0) to prevent width spikes.
    const druck =
      e.pointerType === "pen" && e.pressure === 0 && letzter
        ? letzter.pressure
        : extractWorldPoints(e.nativeEvent ?? e, inBox).at(-1)?.pressure ?? 0.5;
    if (aktiv.gerade) {
      const rohEnde: StiftPunkt = { x: ende[0], y: ende[1], pressure: aktiv.start.pressure };
      const gerastet = winkelSnapRef.current ? rasteGeradeAufWinkel(aktiv.start, rohEnde, WINKEL_SNAP_GRAD) : rohEnde;
      const ziel: StiftPunkt = { x: gerastet.x, y: gerastet.y, pressure: aktiv.start.pressure };
      aktiv.strich.punkte =
        Math.hypot(ziel.x - aktiv.start.x, ziel.y - aktiv.start.y) >= 0.5
          ? [aktiv.start, ziel]
          : [aktiv.start];
    } else if (!letzter || Math.hypot(ende[0] - letzter.x, ende[1] - letzter.y) >= 0.5) {
      aktiv.strich.punkte.push({ x: ende[0], y: ende[1], pressure: druck });
    }
    schliesseAktivStrichAb(aktiv.strich);
  };

  const waehleRaster = (raster: SeitenRaster) => {
    const neu = setzeBlattRaster(datenRef.current, raster);
    if (neu === datenRef.current) return;
    datenRef.current = neu;
    setDaten(neu);
    planeSpeichern(neu, true);
    planeLiveSnapshot();
  };

  const wechsleAufSeite = (zielIndex: number) => {
    brecheLiveRafAb();
    aktivStrichRef.current = null;
    radierZugRef.current = null;
    leereAuswahl();
    leereLive();
    loescheLiveTimer();
    // Flush departing page synchronously so no buffered strokes are ever lost on page switch.
    autosaveRef.current?.flush();
    const neu = wechsleSeite(datenRef.current, zielIndex);
    datenRef.current = neu;
    setDaten(neu);
    planeSpeichern(neu, true);
    if (uebungLiveBlick.aktivesBlatt() === blattId) {
      uebungLiveBlick.aktualisiereBlattSeite(blattId, neu.aktiveSeite + 1, aufgabe ?? null, titel ?? null);
      sendeLiveSnapshotJetzt(neu);
    }
  };

  const neueSeiteAnfuegen = () => {
    brecheLiveRafAb();
    aktivStrichRef.current = null;
    radierZugRef.current = null;
    leereAuswahl();
    leereLive();
    loescheLiveTimer();
    autosaveRef.current?.flush();
    const neu = fuegeSeiteHinzu(datenRef.current);
    datenRef.current = neu;
    setDaten(neu);
    planeSpeichern(neu, true);
    if (uebungLiveBlick.aktivesBlatt() === blattId) {
      uebungLiveBlick.aktualisiereBlattSeite(blattId, neu.aktiveSeite + 1, aufgabe ?? null, titel ?? null);
      sendeLiveSnapshotJetzt(neu);
    }
  };

  const toggleLiveBlick = async () => {
    if (liveStartetRef.current) return;
    setLiveHinweis(null);
    if (liveBlattAktiv) {
      loescheLiveTimer();
      await uebungLiveBlick.beendeBlatt(blattId);
      return;
    }
    let pngUrl: string | null = null;
    try {
      pngUrl = erstelleLiveSnapshot(datenRef.current);
    } catch (err) {
      setLiveHinweis(err instanceof Error ? err.message : uebersetze(sprache, "Live-Snapshot fehlgeschlagen.", "Live snapshot failed."));
      return;
    }
    if (!pngUrl) return;
    const zielBrett = brettId ?? tutorBrett.zustand()?.brett ?? "";
    const zielBlattId = blattId;
    liveStartetRef.current = true;
    setLiveStartet(true);
    try {
      const ok = await uebungLiveBlick.starteBlatt(
        zielBlattId,
        {
          brett: zielBrett,
          aufgabe: aufgabe ?? null,
          titel: titel ?? null,
          seite: datenRef.current.aktiveSeite + 1,
        },
        pngUrl,
      );
      if (!montiertRef.current || vorherBlattIdRef.current !== zielBlattId) {
        if (ok) void uebungLiveBlick.beendeBlatt(zielBlattId);
        return;
      }
      if (!ok) {
        setLiveHinweis(uebersetze(sprache, "Live-Blick ist hier gerade nicht verfügbar.", "Live view is currently unavailable here."));
      }
    } finally {
      liveStartetRef.current = false;
      if (montiertRef.current) setLiveStartet(false);
    }
  };

  const exportierePng = () => {
    setExportFehler(null);
    autosaveRef.current?.flush();
    const aktuell = datenRef.current;
    const seite = aktuell.seiten[aktuell.aktiveSeite];
    if (!seite) return;
    try {
      const dataUrl = exportiereSeiteAlsDataUrl(seite, aktuell.raster, {
        format: "png",
        skala: EXPORT_SKALA,
        zuschnittRand: EXPORT_RAND,
      });
      const seiteNr = aktuell.aktiveSeite + 1;
      const dateiname = dateinameFuerExport(titel, seiteNr);
      if (onExportPng) onExportPng(dataUrl, seiteNr, dateiname);
      else ladeExportHerunter(dataUrl, dateiname);
    } catch (err) {
      setExportFehler(err instanceof Error ? err.message : uebersetze(sprache, "PNG-Export fehlgeschlagen.", "PNG export failed."));
    }
  };

  const beimTaste = (e: KeyboardEvent<HTMLDivElement>) => {
    const verlaufAktion = verlaufKuerzel(e.nativeEvent);
    if (verlaufAktion) {
      e.preventDefault();
      e.stopPropagation();
      if (verlaufAktion === "undo") rueckgaengig();
      else wiederherstellen();
      return;
    }
    if (auswahlIdsRef.current.size > 0) {
      if (istLoeschTaste(e.nativeEvent)) {
        e.preventDefault();
        e.stopPropagation();
        loescheAuswahl();
        return;
      }
      if (istDuplizierTaste(e.nativeEvent)) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) dupliziereAuswahl();
        return;
      }
      const richtung = pfeilRichtung(e.nativeEvent);
      if (richtung) {
        e.preventDefault();
        e.stopPropagation();
        schiebeAuswahl(richtung, e.shiftKey ? NUDGE_GROB : NUDGE_FEIN, e.repeat);
        return;
      }
      if (
        e.key === "Escape" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.nativeEvent.isComposing &&
        !istTextfeld(e.target)
      ) {
        e.preventDefault();
        e.stopPropagation();
        leereAuswahl();
        return;
      }
    }
    const farbe = stiftFarbKuerzel(e.nativeEvent);
    if (farbe) {
      e.preventDefault();
      e.stopPropagation();
      waehleStil({ farbe });
      return;
    }
    const kuerzel = stiftWerkzeugKuerzel(e.nativeEvent);
    if (!kuerzel) return;
    e.preventDefault();
    e.stopPropagation();
    if (kuerzel === "gerade") {
      setGeradeModus((an) => !an);
      return;
    }
    setzeTempRadierer(false);
    setzeStiftWerkzeug({ werkzeug: kuerzel });
  };

  const seitenZahl = daten.seiten.length;
  const seiteNr = daten.aktiveSeite + 1;
  const strichZahl = aktiveSeiteObj.striche.length;

  return (
    <section
      ref={wurzelRef}
      className="sb-wurzel"
      aria-label={uebersetze(sprache, "Schreibblatt", "Writing sheet")}
      tabIndex={0}
      onKeyDown={beimTaste}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="sb-leiste" role="toolbar" aria-label={uebersetze(sprache, "Schreibblatt-Werkzeuge", "Writing sheet tools")}>
        <div className="auswahl sb-werkzeugwahl" role="group" aria-label={uebersetze(sprache, "Zeichenwerkzeug", "Drawing tool")}>
          <button
            type="button"
            aria-pressed={effektivesWerkzeug === "stift"}
            aria-keyshortcuts="S"
            title={uebersetze(sprache, "Stift zum Schreiben (S)", "Pen for writing (S)")}
            onClick={() => {
              setzeTempRadierer(false);
              setzeStiftWerkzeug({ werkzeug: "stift" });
            }}
          >
            {uebersetze(sprache, "Stift", "Pen")}
          </button>
          <button
            type="button"
            aria-pressed={effektivesWerkzeug === "marker"}
            aria-keyshortcuts="M"
            title={uebersetze(sprache, "Halbtransparenter Textmarker (M)", "Semi-transparent highlighter (M)")}
            onClick={() => {
              setzeTempRadierer(false);
              setzeStiftWerkzeug({ werkzeug: "marker" });
            }}
          >
            {uebersetze(sprache, "Marker", "Highlighter")}
          </button>
          <button
            type="button"
            aria-pressed={effektivesWerkzeug === "radierer"}
            aria-keyshortcuts="R"
            title={uebersetze(sprache, "Radierer (R, auch per Stift-Taste)", "Eraser (R, or stylus button)")}
            onClick={() => {
              setzeTempRadierer(false);
              setzeStiftWerkzeug({ werkzeug: "radierer" });
            }}
          >
            {uebersetze(sprache, "Radierer", "Eraser")}
          </button>
          <button
            type="button"
            data-testid="sb-auswahl-toggle"
            aria-pressed={effektivesWerkzeug === "auswahl"}
            aria-keyshortcuts="V"
            title={uebersetze(
              sprache,
              "Striche per Rahmen auswählen, verschieben (auch mit Pfeiltasten, Umschalt = weiter), umfärben oder löschen (V)",
              "Select strokes by box, move (also with arrow keys, Shift = farther), recolor, or delete (V)",
            )}
            onClick={() => {
              setzeTempRadierer(false);
              setzeStiftWerkzeug({ werkzeug: "auswahl" });
            }}
          >
            {uebersetze(sprache, "Auswahl", "Select")}
          </button>
        </div>
        {auswahlIds.size > 0 && (
          <button
            type="button"
            className="sb-knopf"
            data-testid="sb-auswahl-duplizieren"
            aria-label={uebersetze(sprache, `Auswahl duplizieren (${auswahlIds.size})`, `Duplicate selection (${auswahlIds.size})`)}
            aria-keyshortcuts="Control+D"
            title={uebersetze(sprache, "Ausgewählte Striche duplizieren (Strg+D)", "Duplicate selected strokes (Ctrl+D)")}
            onClick={dupliziereAuswahl}
          >
            {uebersetze(sprache, "Duplizieren", "Duplicate")}
          </button>
        )}
        {auswahlIds.size > 0 && (
          <button
            type="button"
            className="sb-knopf sb-auswahl-loeschen"
            data-testid="sb-auswahl-loeschen"
            aria-label={uebersetze(sprache, `Auswahl löschen (${auswahlIds.size})`, `Delete selection (${auswahlIds.size})`)}
            title={uebersetze(sprache, "Ausgewählte Striche löschen (Entf / Backspace)", "Delete selected strokes (Del / Backspace)")}
            onClick={loescheAuswahl}
          >
            {uebersetze(sprache, `Löschen (${auswahlIds.size})`, `Delete (${auswahlIds.size})`)}
          </button>
        )}
        <div className="auswahl sb-linienwahl" role="group" aria-label={uebersetze(sprache, "Linienhilfe", "Line guide")}>
          <button
            type="button"
            data-testid="sb-gerade-toggle"
            aria-pressed={geradeModus}
            aria-keyshortcuts="L"
            title={uebersetze(sprache, "Gerade Linie ziehen (L oder Shift halten beim Ziehen)", "Draw straight line (L or hold Shift while dragging)")}
            onClick={() => setGeradeModus((an) => !an)}
          >
            {uebersetze(sprache, "Gerade", "Line")} <kbd>L</kbd>
          </button>
          <button
            type="button"
            data-testid="sb-snap-toggle"
            aria-pressed={winkelSnap}
            title={uebersetze(
              sprache,
              "Winkel in 15°-Schritten einrasten (für Achsen, Kräftepfeile, Strahlen)",
              "Snap angles in 15° steps (for axes, force arrows, rays)",
            )}
            onClick={() => setWinkelSnap((an) => !an)}
          >
            {WINKEL_SNAP_GRAD}°
          </button>
        </div>
        <div className="auswahl" role="group" aria-label={uebersetze(sprache, "Handballenschutz", "Palm rejection")}>
          <button
            type="button"
            data-testid="sb-nur-stift"
            aria-pressed={handballen.nurStift}
            title={nurStiftTooltip(handballen, sprache)}
            onClick={() => setzeNurStift(!handballen.nurStift)}
          >
            {uebersetze(sprache, "Nur Stift zeichnet", "Stylus only")}
          </button>
        </div>
        <div className="auswahl sb-formenwahl" role="group" aria-label={uebersetze(sprache, "Formen", "Shapes")}>
          {FORM_WERKZEUGE.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`sb-form-${opt.id}`}
              aria-pressed={effektivesWerkzeug === opt.id}
              title={uebersetze(sprache, opt.titel, opt.titelEn)}
              onClick={() => {
                setzeTempRadierer(false);
                setzeStiftWerkzeug({ werkzeug: opt.id });
              }}
            >
              {uebersetze(sprache, opt.label, opt.labelEn)}
            </button>
          ))}
        </div>
        <div
          className="sb-farbwahl"
          role="group"
          aria-label={uebersetze(sprache, "Stiftfarbe", "Pen color")}
          data-marker={werkzeugStand.werkzeug === "marker" ? "true" : undefined}
        >
          {STIFT_FARBEN.map((opt, i) => {
            const farbeLabel =
              werkzeugStand.werkzeug === "marker" && opt.id === "ink"
                ? uebersetze(sprache, "Gelb", "Yellow")
                : uebersetze(sprache, opt.label, opt.labelEn);
            return (
              <button
                key={opt.id}
                type="button"
                className="sb-farbe-knopf"
                data-farbe={opt.id}
                aria-label={uebersetze(sprache, `Stiftfarbe: ${farbeLabel}`, `Pen color: ${farbeLabel}`)}
                aria-pressed={werkzeugStand.farbe === opt.id}
                aria-keyshortcuts={String(i + 1)}
                title={uebersetze(sprache, `Farbe: ${farbeLabel} (${i + 1})`, `Color: ${farbeLabel} (${i + 1})`)}
                onClick={() => waehleStil({ farbe: opt.id })}
              >
                <span className="sb-farbe-punkt" aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <div className="auswahl sb-staerkewahl" role="group" aria-label={uebersetze(sprache, "Strichstärke", "Stroke width")}>
          {STIFT_STAERKEN.map((opt) => {
            const label = uebersetze(sprache, opt.label, opt.labelEn);
            return (
              <button
                key={opt.id}
                type="button"
                data-staerke={opt.id}
                aria-pressed={werkzeugStand.staerke === opt.id}
                title={uebersetze(sprache, `Strichstärke: ${label}`, `Stroke width: ${label}`)}
                onClick={() => waehleStil({ staerke: opt.id })}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="auswahl sb-radierwahl" role="group" aria-label={uebersetze(sprache, "Radiermodus", "Eraser mode")}>
          {RADIER_MODI.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-radier-modus={opt.id}
              aria-label={
                opt.id === "strich"
                  ? uebersetze(sprache, "Strich-Radierer", "Stroke eraser")
                  : uebersetze(sprache, "Bereichs-Radierer", "Area eraser")
              }
              aria-pressed={werkzeugStand.radierModus === opt.id}
              title={
                opt.id === "strich"
                  ? uebersetze(sprache, "Strich-Radierer: ganzen Strich entfernen", "Stroke eraser: remove entire stroke")
                  : uebersetze(sprache, "Bereichs-Radierer: nur berührte Stelle entfernen", "Area eraser: remove touched spot only")
              }
              onClick={() => setzeStiftWerkzeug({ radierModus: opt.id })}
            >
              {uebersetze(sprache, opt.label, opt.labelEn)}
            </button>
          ))}
        </div>
        <div className="auswahl sb-rasterwahl" role="group" aria-label={uebersetze(sprache, "Seitenraster", "Page grid")}>
          {SEITEN_RASTER.map((opt) => {
            const label = uebersetze(sprache, opt.label, opt.labelEn);
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={daten.raster === opt.id}
                title={uebersetze(sprache, `Raster: ${label}`, `Grid: ${label}`)}
                onClick={() => waehleRaster(opt.id)}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="sb-aktionen">
          <button
            type="button"
            className="sb-knopf"
            aria-label={uebersetze(sprache, "Rückgängig", "Undo")}
            title={uebersetze(sprache, "Rückgängig (Strg+Z)", "Undo (Ctrl+Z)")}
            disabled={verlaufStand.undo === 0}
            onClick={rueckgaengig}
          >
            <SymbolBild name="zurueck" />
          </button>
          <button
            type="button"
            className="sb-knopf"
            aria-label={uebersetze(sprache, "Wiederherstellen", "Redo")}
            title={uebersetze(sprache, "Wiederherstellen (Strg+Y / Strg+Umschalt+Z)", "Redo (Ctrl+Y / Ctrl+Shift+Z)")}
            disabled={verlaufStand.redo === 0}
            onClick={wiederherstellen}
          >
            <span className="sb-symbol-vorwaerts">
              <SymbolBild name="zurueck" />
            </span>
          </button>
          <button
            type="button"
            className="sb-knopf sb-liveblick-knopf"
            data-testid="sb-liveblick-toggle"
            aria-pressed={liveBlattAktiv}
            disabled={liveStartet}
            title={
              liveBlattAktiv
                ? uebersetze(sprache, "Live-Blick für dieses Schreibblatt beenden", "Stop live view for this writing sheet")
                : uebersetze(sprache, "Tutor schaut auf diesem Schreibblatt live mit", "Let tutor watch this writing sheet live")
            }
            onClick={() => void toggleLiveBlick()}
          >
            {uebersetze(sprache, "Tutor schaut mit", "Tutor live view")}
          </button>
          <button
            type="button"
            className="sb-knopf sb-export-png"
            title={uebersetze(
              sprache,
              "Beschriebene Fläche dieser Seite inkl. Raster als HiDPI-PNG exportieren",
              "Export written area of this page including grid as HiDPI PNG",
            )}
            onClick={exportierePng}
          >
            ↓ PNG
          </button>
        </div>
      </div>

      <div
        ref={flaecheRef}
        className="sb-flaeche"
        data-raster={daten.raster}
        data-seite={seiteNr}
        data-werkzeug={effektivesWerkzeug}
        data-gerade={geradeModus ? "true" : undefined}
        data-auswahl-ziehen={auswahlZieht ? "true" : undefined}
        data-temp-radierer={tempRadiererAktiv ? "true" : undefined}
        data-radier-modus={werkzeugStand.radierModus}
      >
        <canvas ref={basisRef} className="sb-canvas sb-canvas-basis" data-layer="basis" aria-hidden="true" />
        <canvas
          ref={liveRef}
          className="sb-canvas sb-canvas-live"
          data-layer="live"
          aria-label={uebersetze(sprache, `Schreibfläche Seite ${seiteNr} von ${seitenZahl}`, `Writing canvas page ${seiteNr} of ${seitenZahl}`)}
          onPointerDown={beimRunter}
          onPointerMove={beimZiehen}
          onPointerUp={beimLos}
          onPointerCancel={beimLos}
          onPointerLeave={(e) => {
            if (radiererVorschauRef.current) radiererVorschauRef.current.hidden = true;
            if (!radierZugRef.current && !aktivStrichRef.current && !auswahlZugRef.current) {
              setzeTempRadierer(false);
              if (e.pointerType === "pen") beendeCanvasStiftKontakt();
            }
          }}
          onContextMenu={(e) => {
            if (radierZugRef.current?.temporaer || Date.now() <= tempRadiererBisRef.current) {
              e.preventDefault();
            }
          }}
        />
        <div
          ref={radiererVorschauRef}
          className="sb-radierer-vorschau"
          style={{ width: `${((2 * RADIER_TOLERANZ) / SEITE_BREITE) * 100}%` }}
          aria-hidden="true"
          hidden
        />
      </div>

      <div className="sb-seitenleiste" role="navigation" aria-label={uebersetze(sprache, "Seiten des Schreibblatts", "Writing sheet pages")}>
        <button
          type="button"
          className="sb-knopf"
          aria-label={uebersetze(sprache, "Vorherige Seite", "Previous page")}
          title={uebersetze(sprache, "Vorherige Seite", "Previous page")}
          disabled={daten.aktiveSeite <= 0}
          onClick={() => wechsleAufSeite(daten.aktiveSeite - 1)}
        >
          ←
        </button>
        <span className="sb-seite-anzeige">
          {uebersetze(sprache, `Seite ${seiteNr} / ${seitenZahl}`, `Page ${seiteNr} / ${seitenZahl}`)}
        </span>
        <button
          type="button"
          className="sb-knopf"
          aria-label={uebersetze(sprache, "Nächste Seite", "Next page")}
          title={uebersetze(sprache, "Nächste Seite", "Next page")}
          disabled={daten.aktiveSeite >= seitenZahl - 1}
          onClick={() => wechsleAufSeite(daten.aktiveSeite + 1)}
        >
          →
        </button>
        <button
          type="button"
          className="sb-knopf sb-neue-seite"
          title={uebersetze(sprache, "Neue Schreibseite anfügen", "Append a new writing page")}
          onClick={neueSeiteAnfuegen}
        >
          {uebersetze(sprache, "+ Neue Seite", "+ New page")}
        </button>
        <button
          type="button"
          className="sb-knopf"
          data-testid="sb-seite-leeren"
          title={uebersetze(
            sprache,
            "Alle Striche dieser Seite entfernen (Strg+Z holt sie zurück)",
            "Remove all strokes on this page (Ctrl+Z restores them)",
          )}
          disabled={aktiveSeiteObj.striche.length === 0}
          onClick={leereSeite}
        >
          {uebersetze(sprache, "Seite leeren", "Clear page")}
        </button>
        <span className="sb-seite-anzeige sb-strich-info" data-testid="sb-strich-info">
          {auswahlIds.size > 0
            ? uebersetze(sprache, `${auswahlIds.size} von ${strichZahl} ausgewählt`, `${auswahlIds.size} of ${strichZahl} selected`)
            : `${strichZahl} ${pl(sprache, strichZahl, "Strich", "Striche", "stroke", "strokes")}`}
        </span>
        {liveBlattAktiv && (
          <span className="sb-live-gruppe">
            <span className="sb-live-status" role="status" data-testid="sb-liveblick-status">
              {uebersetze(sprache, `Tutor sieht Seite ${seiteNr} mit`, `Tutor sees page ${seiteNr}`)}
            </span>
            <button
              type="button"
              className="sb-knopf sb-live-aktualisieren"
              data-testid="sb-liveblick-aktualisieren"
              aria-label={uebersetze(sprache, "Aktuelle Seite jetzt an Tutor senden", "Send current page to tutor now")}
              title={uebersetze(sprache, "Aktuelle Seite sofort an den Tutor senden", "Send current page to tutor immediately")}
              onClick={() => sendeLiveSnapshotJetzt()}
            >
              {uebersetze(sprache, "Aktualisieren", "Refresh")}
            </button>
          </span>
        )}
        {speicherStand !== "bereit" && (
          <span
            className={
              speicherStand === "fehler" ? "sb-speicherstand sb-speicherstand-fehler" : "sb-speicherstand"
            }
            role={speicherStand === "fehler" ? "alert" : "status"}
          >
            {speicherStand === "offen"
              ? uebersetze(sprache, "Speichert …", "Saving …")
              : speicherStand === "fehler"
                ? hatTauriSchreibblatt()
                  ? uebersetze(sprache, "Speichern im Vault fehlgeschlagen", "Saving to vault failed")
                  : uebersetze(sprache, "Speichern fehlgeschlagen (Speicher voll)", "Saving failed (storage full)")
                : uebersetze(sprache, "Gespeichert", "Saved")}
          </span>
        )}
      </div>
      {liveHinweis && (
        <p className="sb-live-hinweis" role="status" data-testid="sb-liveblick-hinweis">
          {liveHinweis}
        </p>
      )}
      {exportFehler && (
        <p className="fehler sb-fehler" role="alert">
          {exportFehler}
        </p>
      )}
    </section>
  );
}
