// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tauriMock = vi.hoisted(() => ({
  invoke: vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriMock.invoke,
}));

function setzeTauriModus(an: boolean): void {
  const g = globalThis as { isTauri?: boolean };
  if (an) g.isTauri = true;
  else delete g.isTauri;
}
import {
  RASTER_ABSTAND_PX,
  RASTER_KEY_PREFIX,
  SEITEN_RASTER,
  STANDARD_RASTER,
  berechneCanvasDpr,
  istSeitenRaster,
  leseSeitenRaster,
  schreibeSeitenRaster,
  skaliereCanvasHiDpi,
  zeichneSeitenRaster,
  type SeitenRaster,
} from "./raster";
import {
  AUTOSAVE_DEBOUNCE_MS,
  SCHREIBBLATT_KEY_PREFIX,
  entferneStriche,
  erstelleAutosave,
  erstelleSchreibblatt,
  flusheSchreibblaetterFuerBlatt,
  fuegeSeiteHinzu,
  fuegeStrichHinzu,
  fuehreSchreibblaetterZusammen,
  hatSchreibblattInhalt,
  hatTauriSchreibblatt,
  istGueltigeBlattId,
  ladeSchreibblatt,
  ladeSchreibblattAusVault,
  leereSchreibblattCacheFuerTest,
  loescheSchreibblatt,
  planeMergeSpeichernNachLaden,
  registriereSchreibblattFlush,
  schreibblattSpeicherSchluessel,
  setzeBlattRaster,
  setzeSchreibblattVaultScope,
  speichereSchreibblatt,
  speichereSchreibblattImVault,
  wechsleSeite,
  type SchreibStrich,
} from "./seiten";
import {
  EXPORT_SKALA,
  SEITE_BREITE,
  SEITE_HOEHE,
  exportiereSeiteAlsCanvas,
  exportiereSeiteAlsDataUrl,
  exportiereSeitenAlsBilder,
  leereLiveEbene,
  zeichneBasisEbene,
  zeichneLiveEbene,
} from "./leinwand";

interface MockCtx {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  setTransform: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  moveTo: ReturnType<typeof vi.fn>;
  lineTo: ReturnType<typeof vi.fn>;
  quadraticCurveTo: ReturnType<typeof vi.fn>;
  arc: ReturnType<typeof vi.fn>;
  stroke: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
}

function makeMockCtx(): MockCtx {
  return {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    setTransform: vi.fn(),
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
  };
}

function makeStroke(id: string, pressureVaried = false): SchreibStrich {
  return {
    id,
    zeigerArt: pressureVaried ? "pen" : "mouse",
    farbe: "#111827",
    basisBreite: 2,
    punkte: [
      { x: 40, y: 50, pressure: pressureVaried ? 0.2 : 0.5 },
      { x: 80, y: 90, pressure: pressureVaried ? 0.8 : 0.5 },
      { x: 120, y: 60, pressure: pressureVaried ? 0.9 : 0.5 },
      { x: 160, y: 110, pressure: pressureVaried ? 0.3 : 0.5 },
    ],
  };
}

describe("Seiten-Raster (HiDPI-scharf & pro Blatt persistent)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("supports kariert, liniert, punktiert, and blanko with per-sheet persistence and safe fallback", () => {
    expect(SEITEN_RASTER.map((r) => r.id)).toEqual(["kariert", "liniert", "punktiert", "blanko"]);
    expect(istSeitenRaster("kariert")).toBe(true);
    expect(istSeitenRaster("liniert")).toBe(true);
    expect(istSeitenRaster("punktiert")).toBe(true);
    expect(istSeitenRaster("blanko")).toBe(true);
    expect(istSeitenRaster("isometrisch")).toBe(false);

    // Default for unknown sheet.
    expect(leseSeitenRaster("BLATT_A")).toBe(STANDARD_RASTER);

    // Persisted independently per sheet.
    schreibeSeitenRaster("BLATT_A", "liniert");
    schreibeSeitenRaster("BLATT_B", "punktiert");
    expect(localStorage.getItem(`${RASTER_KEY_PREFIX}BLATT_A`)).toBe("liniert");
    expect(leseSeitenRaster("BLATT_A")).toBe("liniert");
    expect(leseSeitenRaster("BLATT_B")).toBe("punktiert");
    expect(leseSeitenRaster("BLATT_C")).toBe(STANDARD_RASTER);

    // Invalid stored value falls back safely.
    localStorage.setItem(`${RASTER_KEY_PREFIX}BLATT_A`, "kaputt");
    expect(leseSeitenRaster("BLATT_A")).toBe(STANDARD_RASTER);
  });

  it("computes clamped HiDPI backing-store DPR and scales canvas without blurring at zoom/HiDPI", () => {
    expect(berechneCanvasDpr(1, 1)).toBe(1);
    expect(berechneCanvasDpr(2, 1)).toBe(2);
    expect(berechneCanvasDpr(1.5, 2)).toBe(3);
    expect(berechneCanvasDpr(3, 2)).toBe(4); // clamped to 4x GPU limit
    expect(berechneCanvasDpr(0.5, 0.5)).toBe(1); // never below 1x
    expect(berechneCanvasDpr(Number.NaN, 1)).toBe(1);

    const canvas = document.createElement("canvas");
    const ctx = makeMockCtx();
    vi.spyOn(canvas, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);

    const scale = skaliereCanvasHiDpi(canvas, 400, 566, 2, 1.5);
    expect(scale).toBe(3);
    expect(canvas.width).toBe(1200);
    expect(canvas.height).toBe(1698);
    expect(ctx.setTransform).toHaveBeenCalledWith(3, 0, 0, 3, 0, 0);
  });

  it("renders crisp pixel-aligned geometry for kariert, liniert, punktiert, and nothing extra for blanko", () => {
    const draw = (raster: SeitenRaster) => {
      const ctx = makeMockCtx();
      zeichneSeitenRaster(ctx as unknown as CanvasRenderingContext2D, 120, 96, raster, {
        abstand: RASTER_ABSTAND_PX,
        dpr: 2,
      });
      return ctx;
    };

    // Blanko: fills paper background only, no grid lines or dots.
    const blanko = draw("blanko");
    expect(blanko.fillRect).toHaveBeenCalledTimes(1);
    expect(blanko.stroke).not.toHaveBeenCalled();
    expect(blanko.arc).not.toHaveBeenCalled();

    // Liniert: horizontal lines only (at y = 24, 48, 72 -> 3 lines).
    const liniert = draw("liniert");
    expect(liniert.stroke).toHaveBeenCalledTimes(1);
    expect(liniert.moveTo).toHaveBeenCalledTimes(3);
    expect(liniert.lineWidth).toBeCloseTo(0.5, 5); // 1 physical pixel at dpr=2
    // Verify all lines are horizontal (start x === 0, end x === 120) and half-pixel aligned at dpr=2 (x.25).
    for (let i = 0; i < liniert.moveTo.mock.calls.length; i++) {
      expect(liniert.moveTo.mock.calls[i][0]).toBe(0);
      expect(liniert.lineTo.mock.calls[i][0]).toBe(120);
      expect(liniert.moveTo.mock.calls[i][1]).toBeCloseTo(liniert.lineTo.mock.calls[i][1], 5);
      expect((liniert.moveTo.mock.calls[i][1] * 2) % 1).toBeCloseTo(0.5, 5);
    }

    // Kariert: both vertical (x = 24, 48, 72, 96 -> 4) and horizontal (y = 24, 48, 72 -> 3) = 7 lines.
    const kariert = draw("kariert");
    expect(kariert.stroke).toHaveBeenCalledTimes(1);
    expect(kariert.moveTo).toHaveBeenCalledTimes(7);

    // Punktiert: crisp dot grid at intersections (4 * 3 = 12 dots), no stroke lines.
    const punktiert = draw("punktiert");
    expect(punktiert.stroke).not.toHaveBeenCalled();
    expect(punktiert.fillRect.mock.calls.length + punktiert.arc.mock.calls.length).toBeGreaterThanOrEqual(13); // 1 bg + 12 dots
  });
});

describe("Mehrseiten-Persistenz & Autosave-Flush", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  it("persists multiple pages, active page index, grid choice, and strokes per sheet and handles corrupt storage", () => {
    let daten = erstelleSchreibblatt("LB_1");
    expect(daten.seiten).toHaveLength(1);
    expect(daten.aktiveSeite).toBe(0);
    expect(hatSchreibblattInhalt(daten)).toBe(false);

    daten = setzeBlattRaster(daten, "punktiert");
    daten = fuegeStrichHinzu(daten, makeStroke("S1"));
    expect(hatSchreibblattInhalt(daten)).toBe(true);

    // Add page 2 and switch to it automatically.
    daten = fuegeSeiteHinzu(daten);
    expect(daten.seiten).toHaveLength(2);
    expect(daten.aktiveSeite).toBe(1);
    daten = fuegeStrichHinzu(daten, makeStroke("S2", true));

    // Switch back to page 1 and clamp out-of-bounds indices.
    daten = wechsleSeite(daten, -5);
    expect(daten.aktiveSeite).toBe(0);
    daten = wechsleSeite(daten, 99);
    expect(daten.aktiveSeite).toBe(1);

    // Erase stroke on page 2 only.
    const ohneS2 = entferneStriche(daten, new Set(["S2"]));
    expect(ohneS2.seiten[1].striche).toHaveLength(0);
    expect(ohneS2.seiten[0].striche).toHaveLength(1);

    expect(speichereSchreibblatt(daten)).toBe(true);
    const geladen = ladeSchreibblatt("LB_1");
    expect(geladen.raster).toBe("punktiert");
    expect(geladen.seiten).toHaveLength(2);
    expect(geladen.aktiveSeite).toBe(1);
    expect(geladen.seiten[0].striche.map((s) => s.id)).toEqual(["S1"]);
    expect(geladen.seiten[1].striche.map((s) => s.id)).toEqual(["S2"]);

    // Corrupt storage falls back cleanly without throwing.
    localStorage.setItem(`${SCHREIBBLATT_KEY_PREFIX}LB_CORRUPT`, "{not-valid-json");
    const fallback = ladeSchreibblatt("LB_CORRUPT");
    expect(fallback.seiten).toHaveLength(1);
    expect(fallback.aktiveSeite).toBe(0);

    loescheSchreibblatt("LB_1");
    expect(localStorage.getItem(`${SCHREIBBLATT_KEY_PREFIX}LB_1`)).toBeNull();
  });

  it("debounces autosave writes and flushes immediately on explicit flush or unmount (beende)", () => {
    const gespeichert: number[] = [];
    const autosave = erstelleAutosave<number>((v) => gespeichert.push(v), AUTOSAVE_DEBOUNCE_MS);

    expect(autosave.istOffen()).toBe(false);
    expect(autosave.flush()).toBe(false);

    // Rapid edits coalesce into one debounced save.
    autosave.plane(1);
    autosave.plane(2);
    autosave.plane(3);
    expect(autosave.istOffen()).toBe(true);
    expect(gespeichert).toEqual([]);

    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS - 10);
    expect(gespeichert).toEqual([]);

    vi.advanceTimersByTime(10);
    expect(gespeichert).toEqual([3]);
    expect(autosave.istOffen()).toBe(false);

    // Explicit flush (e.g. page switch) saves synchronously and cancels pending timer.
    autosave.plane(4);
    expect(autosave.flush()).toBe(true);
    expect(gespeichert).toEqual([3, 4]);
    expect(autosave.istOffen()).toBe(false);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(gespeichert).toEqual([3, 4]);

    // Unmount (beende) flushes pending buffered edits synchronously.
    autosave.plane(5);
    expect(autosave.beende()).toBe(true);
    expect(gespeichert).toEqual([3, 4, 5]);
    expect(autosave.beende()).toBe(false);
  });

  it("reports false on storage write failure (e.g. QuotaExceededError) and flushes sibling task sheets via registry", () => {
    const daten = erstelleSchreibblatt("LB_QUOTA");
    const setSpy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    try {
      expect(speichereSchreibblatt(daten)).toBe(false);
    } finally {
      setSpy.mockRestore();
    }

    const geflusht: string[] = [];
    const ausBasis = registriereSchreibblattFlush("LB_MULTI", () => geflusht.push("basis"));
    const aus1 = registriereSchreibblattFlush("LB_MULTI::1", () => geflusht.push("1"));
    const aus2 = registriereSchreibblattFlush("LB_MULTI::2", () => geflusht.push("2"));
    const ausFremd = registriereSchreibblattFlush("LB_ANDERS::1", () => geflusht.push("fremd"));
    try {
      flusheSchreibblaetterFuerBlatt("LB_MULTI");
      expect(geflusht).toEqual(["basis", "1", "2"]);

      geflusht.length = 0;
      aus1();
      flusheSchreibblaetterFuerBlatt("LB_MULTI");
      expect(geflusht).toEqual(["basis", "2"]);
    } finally {
      ausBasis();
      aus1();
      aus2();
      ausFremd();
    }
  });
});

describe("2-Layer Canvas Engine & HiDPI Export", () => {
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;

  afterEach(() => {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
  });

  it("draws grid + all committed strokes on static base canvas and only active stroke on live overlay canvas", () => {
    const basisCanvas = document.createElement("canvas");
    const liveCanvas = document.createElement("canvas");
    const basisCtx = makeMockCtx();
    const liveCtx = makeMockCtx();
    vi.spyOn(basisCanvas, "getContext").mockReturnValue(basisCtx as unknown as CanvasRenderingContext2D);
    vi.spyOn(liveCanvas, "getContext").mockReturnValue(liveCtx as unknown as CanvasRenderingContext2D);

    const s1 = makeStroke("S1", false);
    const s2 = makeStroke("S2", true);
    const dpr = zeichneBasisEbene(basisCanvas, {
      cssBreite: 400,
      cssHoehe: 566,
      raster: "kariert",
      striche: [s1, s2],
      dpr: 2,
      zoom: 1,
    });
    expect(dpr).toBe(2);
    expect(basisCanvas.width).toBe(800);
    expect(basisCanvas.height).toBe(1132);
    // Base canvas drew background, grid, uniform stroke s1, and pressure-varied segments of s2.
    expect(basisCtx.fillRect).toHaveBeenCalledTimes(1);
    expect(basisCtx.quadraticCurveTo.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(basisCtx.stroke.mock.calls.length).toBeGreaterThanOrEqual(4);

    // Live overlay draws ONLY the active stroke, clears first, never fills an opaque paper background.
    const aktiv = makeStroke("AKTIV", true);
    zeichneLiveEbene(liveCanvas, aktiv, 400, 566, 2, 1);
    expect(liveCtx.clearRect).toHaveBeenCalledTimes(1);
    expect(liveCtx.fillRect).not.toHaveBeenCalled();
    expect(liveCtx.quadraticCurveTo.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(liveCtx.stroke.mock.calls.length).toBeGreaterThanOrEqual(2);

    // Clearing live overlay wipes without drawing anything.
    liveCtx.stroke.mockClear();
    liveCtx.clearRect.mockClear();
    leereLiveEbene(liveCanvas, 400, 566, 2, 1);
    expect(liveCtx.clearRect).toHaveBeenCalledTimes(1);
    expect(liveCtx.stroke).not.toHaveBeenCalled();
  });

  it("exports HiDPI A4 PNG/JPEG including selected grid and all strokes, and throws cleanly when 2D context is unavailable", () => {
    const ctxs: MockCtx[] = [];
    HTMLCanvasElement.prototype.getContext = vi.fn(() => {
      const c = makeMockCtx();
      ctxs.push(c);
      return c as unknown as CanvasRenderingContext2D;
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(
      (mime?: string) => `data:${mime ?? "image/png"};base64,HIDPI_OK`,
    );

    let daten = erstelleSchreibblatt("EXPORT_1", "liniert");
    daten = fuegeStrichHinzu(daten, makeStroke("E1", false));
    daten = fuegeSeiteHinzu(daten);
    daten = fuegeStrichHinzu(daten, makeStroke("E2", true));

    const canvas = exportiereSeiteAlsCanvas(daten.seiten[0], daten.raster);
    expect(canvas.width).toBe(SEITE_BREITE * EXPORT_SKALA);
    expect(canvas.height).toBe(SEITE_HOEHE * EXPORT_SKALA);
    // Export canvas drew background, ruled grid lines, and committed stroke E1.
    expect(ctxs[0].fillRect).toHaveBeenCalledTimes(1);
    expect(ctxs[0].stroke.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(ctxs[0].quadraticCurveTo.mock.calls.length).toBeGreaterThanOrEqual(2);

    const pngUrl = exportiereSeiteAlsDataUrl(daten.seiten[0], "kariert", { format: "png", skala: 2 });
    expect(pngUrl).toBe("data:image/png;base64,HIDPI_OK");

    const alleJpegs = exportiereSeitenAlsBilder(daten, { format: "jpeg", ohnePrefix: true });
    expect(alleJpegs).toEqual(["HIDPI_OK", "HIDPI_OK"]);

    // Blanko export draws no grid lines, only background + strokes.
    ctxs.length = 0;
    exportiereSeiteAlsCanvas({ id: "leer", striche: [] }, "blanko");
    expect(ctxs[0].fillRect).toHaveBeenCalledTimes(1);
    expect(ctxs[0].stroke).not.toHaveBeenCalled();

    // Unavailable 2D context fails with a readable error.
    HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    expect(() => exportiereSeiteAlsCanvas(daten.seiten[0], "kariert")).toThrow(/Canvas-Kontext/i);
  });

  it("releases offscreen export canvas backing store on success, toDataURL error, and unavailable 2D context (VF-22)", () => {
    const created: HTMLCanvasElement[] = [];
    const origCreateElement = document.createElement.bind(document);
    const createSpy = vi.spyOn(document, "createElement").mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tagName, options);
      if (tagName.toLowerCase() === "canvas") created.push(el as HTMLCanvasElement);
      return el;
    }) as typeof document.createElement);

    try {
      let daten = erstelleSchreibblatt("VF22", "kariert");
      daten = fuegeStrichHinzu(daten, makeStroke("VF22_S1", false));

      HTMLCanvasElement.prototype.getContext = vi.fn(() =>
        makeMockCtx() as unknown as CanvasRenderingContext2D,
      ) as unknown as typeof HTMLCanvasElement.prototype.getContext;

      // Success path: dimensions are populated during toDataURL and cleared immediately afterward.
      let sizeDuringExport: [number, number] | null = null;
      HTMLCanvasElement.prototype.toDataURL = vi.fn(function (this: HTMLCanvasElement, mime?: string) {
        sizeDuringExport = [this.width, this.height];
        return `data:${mime ?? "image/png"};base64,OK`;
      });
      expect(exportiereSeiteAlsDataUrl(daten.seiten[0], "kariert", { format: "png", skala: 2 })).toBe(
        "data:image/png;base64,OK",
      );
      expect(sizeDuringExport).toEqual([SEITE_BREITE * 2, SEITE_HOEHE * 2]);
      expect(created).toHaveLength(1);
      expect(created[0].width).toBe(0);
      expect(created[0].height).toBe(0);

      // Error path 1: toDataURL throws -> backing store is still released.
      HTMLCanvasElement.prototype.toDataURL = vi.fn(() => {
        throw new Error("tainted canvas");
      });
      expect(() => exportiereSeiteAlsDataUrl(daten.seiten[0], "kariert")).toThrow(/tainted canvas/);
      expect(created).toHaveLength(2);
      expect(created[1].width).toBe(0);
      expect(created[1].height).toBe(0);

      // Error path 2: getContext returns null -> backing store is still released.
      HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      expect(() => exportiereSeiteAlsDataUrl(daten.seiten[0], "kariert")).toThrow(/Canvas-Kontext/i);
      expect(created).toHaveLength(3);
      expect(created[2].width).toBe(0);
      expect(created[2].height).toBe(0);
    } finally {
      createSpy.mockRestore();
    }
  });
});

describe("Vault-Persistenz, Pfad-Schutz, Migration & Vault-gescopeter Fallback (VF-23)", () => {
  beforeEach(() => {
    localStorage.clear();
    setzeTauriModus(false);
    tauriMock.invoke.mockReset().mockResolvedValue(null);
    setzeSchreibblattVaultScope(null);
    leereSchreibblattCacheFuerTest();
  });

  afterEach(() => {
    setzeTauriModus(false);
    setzeSchreibblattVaultScope(null);
    leereSchreibblattCacheFuerTest();
    localStorage.clear();
  });

  it("validates blattId strictly against traversal and invalid characters while accepting sheet and task IDs", () => {
    for (const ok of [
      "01M75B3838V37E3S3E28JT97KB",
      "01M75B3838V37E3S3E28JT97KB::1",
      "01M75B3838V37E3S3E28JT97KB::5.1a",
      "LB_MULTI::2",
      "sw3-1",
    ]) {
      expect(istGueltigeBlattId(ok), ok).toBe(true);
    }

    for (const schlecht of [
      "",
      ".",
      "..",
      "../secret",
      "..\\secret",
      "a/../b",
      "a/b",
      "a\\b",
      "a\0b",
      ".hidden",
      "foo.",
      "foo..bar",
      "C:foo",
      "::1",
      "a::",
      "a:::b",
      "a:b",
      "a b",
      "a".repeat(129),
      "_".repeat(100),
    ]) {
      expect(istGueltigeBlattId(schlecht), schlecht).toBe(false);
    }
  });

  it("scopes browser/test localStorage fallback per vault so two vaults never overwrite each other", () => {
    setzeSchreibblattVaultScope("vault-A");
    let a = erstelleSchreibblatt("LB_SHARED");
    a = fuegeStrichHinzu(a, makeStroke("SA"));
    expect(speichereSchreibblatt(a)).toBe(true);
    expect(schreibblattSpeicherSchluessel("LB_SHARED")).toBe(`${SCHREIBBLATT_KEY_PREFIX}vault-A::LB_SHARED`);

    setzeSchreibblattVaultScope("vault-B");
    expect(ladeSchreibblatt("LB_SHARED").seiten[0].striche).toHaveLength(0);
    let b = erstelleSchreibblatt("LB_SHARED");
    b = fuegeStrichHinzu(b, makeStroke("SB"));
    expect(speichereSchreibblatt(b)).toBe(true);

    expect(ladeSchreibblatt("LB_SHARED").seiten[0].striche.map((s) => s.id)).toEqual(["SB"]);
    setzeSchreibblattVaultScope("vault-A");
    expect(ladeSchreibblatt("LB_SHARED").seiten[0].striche.map((s) => s.id)).toEqual(["SA"]);

    loescheSchreibblatt("LB_SHARED");
    expect(ladeSchreibblatt("LB_SHARED").seiten[0].striche).toHaveLength(0);
    setzeSchreibblattVaultScope("vault-B");
    expect(ladeSchreibblatt("LB_SHARED").seiten[0].striche.map((s) => s.id)).toEqual(["SB"]);
  });

  it("persists to Vault via Tauri IPC without touching localStorage (survives QuotaExceededError) and preserves write order", async () => {
    setzeTauriModus(true);
    const gesichert: Array<{ blattId: string; anzahl: number }> = [];
    let loeseErsten!: () => void;
    const ersterBlocker = new Promise<void>((r) => {
      loeseErsten = r;
    });
    let aufrufe = 0;
    tauriMock.invoke.mockImplementation(async (cmd, args) => {
      if (cmd === "schreibblatt_speichern") {
        aufrufe += 1;
        const { blattId, daten } = args as { blattId: string; daten: { seiten: Array<{ striche: unknown[] }> } };
        if (aufrufe === 1) await ersterBlocker;
        gesichert.push({ blattId, anzahl: daten.seiten[0].striche.length });
        return null;
      }
      return null;
    });

    const setSpy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Storage full", "QuotaExceededError");
    });
    try {
      let v1 = erstelleSchreibblatt("LB_VAULT::1", "kariert");
      v1 = fuegeStrichHinzu(v1, makeStroke("S1"));
      const v2 = fuegeStrichHinzu(v1, makeStroke("S2"));

      const p1 = speichereSchreibblattImVault(v1);
      const p2 = speichereSchreibblattImVault(v2);
      loeseErsten();
      expect(await Promise.all([p1, p2])).toEqual([true, true]);
      expect(gesichert).toEqual([
        { blattId: "LB_VAULT::1", anzahl: 1 },
        { blattId: "LB_VAULT::1", anzahl: 2 },
      ]);
      // No stroke payload was written to localStorage.
      expect(
        setSpy.mock.calls.filter(([k]) => String(k).startsWith(SCHREIBBLATT_KEY_PREFIX)),
      ).toHaveLength(0);
      // Synchronous cache immediately reflects the latest saved sheet.
      expect(ladeSchreibblatt("LB_VAULT::1").seiten[0].striche.map((s) => s.id)).toEqual(["S1", "S2"]);
    } finally {
      setSpy.mockRestore();
    }

    // Traversal IDs are rejected before IPC is even invoked.
    tauriMock.invoke.mockClear();
    expect(await speichereSchreibblattImVault(erstelleSchreibblatt("../evil"))).toBe(false);
    expect(tauriMock.invoke).not.toHaveBeenCalled();
  });

  it("migrates legacy localStorage entries once into the Vault and removes localStorage only after successful save", async () => {
    // Seed legacy localStorage entry as written before VF-23.
    let alt = erstelleSchreibblatt("LB_MIG::2", "punktiert");
    alt = fuegeStrichHinzu(alt, makeStroke("OLD_1"));
    localStorage.setItem(`${SCHREIBBLATT_KEY_PREFIX}LB_MIG::2`, JSON.stringify(alt));

    setzeTauriModus(true);

    // 1) If Vault save fails during migration, legacy localStorage entry MUST stay intact (zero data loss).
    tauriMock.invoke.mockImplementation(async (cmd) => {
      if (cmd === "schreibblatt_lesen") return null;
      if (cmd === "schreibblatt_speichern") throw new Error("Disk full");
      return null;
    });
    const beiFehler = await ladeSchreibblattAusVault("LB_MIG::2");
    expect(beiFehler.seiten[0].striche.map((s) => s.id)).toEqual(["OLD_1"]);
    expect(localStorage.getItem(`${SCHREIBBLATT_KEY_PREFIX}LB_MIG::2`)).not.toBeNull();

    // 2) On retry with working Vault, data is migrated once and legacy localStorage key is removed.
    leereSchreibblattCacheFuerTest();
    const vaultStore = new Map<string, unknown>();
    tauriMock.invoke.mockImplementation(async (cmd, args) => {
      const a = args as { blattId: string; daten?: unknown };
      if (cmd === "schreibblatt_lesen") return vaultStore.get(a.blattId) ?? null;
      if (cmd === "schreibblatt_speichern") {
        vaultStore.set(a.blattId, a.daten);
        return null;
      }
      return null;
    });

    const migriert = await ladeSchreibblattAusVault("LB_MIG::2");
    expect(migriert.raster).toBe("punktiert");
    expect(migriert.seiten[0].striche.map((s) => s.id)).toEqual(["OLD_1"]);
    expect(vaultStore.has("LB_MIG::2")).toBe(true);
    expect(localStorage.getItem(`${SCHREIBBLATT_KEY_PREFIX}LB_MIG::2`)).toBeNull();

    // 3) Second load reads from Vault directly without re-saving.
    leereSchreibblattCacheFuerTest();
    tauriMock.invoke.mockClear();
    const nochmal = await ladeSchreibblattAusVault("LB_MIG::2");
    expect(nochmal.seiten[0].striche.map((s) => s.id)).toEqual(["OLD_1"]);
    expect(tauriMock.invoke).toHaveBeenCalledTimes(1);
    expect(tauriMock.invoke).toHaveBeenCalledWith("schreibblatt_lesen", { blattId: "LB_MIG::2" });
  });

  it("never clobbers unsaved cache after a failed Vault write or a concurrent write during schreibblatt_lesen", async () => {
    setzeTauriModus(true);
    let v1 = erstelleSchreibblatt("LB_RACE_CACHE", "kariert");
    v1 = fuegeStrichHinzu(v1, makeStroke("S1"));
    const v2 = fuegeStrichHinzu(v1, makeStroke("S2"));
    const v3 = fuegeStrichHinzu(v2, makeStroke("S3"));

    // Scenario A: Vault still has v1; saving v2 fails -> subsequent ladeSchreibblattAusVault keeps v2.
    let diskStand: unknown = v1;
    let speichernKaputt = true;
    tauriMock.invoke.mockImplementation(async (cmd, args) => {
      if (cmd === "schreibblatt_lesen") return diskStand;
      if (cmd === "schreibblatt_speichern") {
        if (speichernKaputt) throw new Error("Disk full");
        diskStand = (args as { daten: unknown }).daten;
        return null;
      }
      return null;
    });

    expect(await speichereSchreibblattImVault(v2)).toBe(false);
    const nachFehlerLesen = await ladeSchreibblattAusVault("LB_RACE_CACHE");
    expect(nachFehlerLesen.seiten[0].striche.map((s) => s.id)).toEqual(["S1", "S2"]);
    expect(ladeSchreibblatt("LB_RACE_CACHE").seiten[0].striche.map((s) => s.id)).toEqual(["S1", "S2"]);

    // Once a write succeeds, ungespeichert clears and newer disk reads take effect again.
    speichernKaputt = false;
    expect(await speichereSchreibblattImVault(v2)).toBe(true);
    diskStand = v3;
    const nachErfolgLesen = await ladeSchreibblattAusVault("LB_RACE_CACHE");
    expect(nachErfolgLesen.seiten[0].striche.map((s) => s.id)).toEqual(["S1", "S2", "S3"]);

    // Scenario B: concurrent write finishes while an older schreibblatt_lesen (returning v1) is in flight.
    let loeseLesen!: (wert: unknown) => void;
    tauriMock.invoke.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        return new Promise((resolve) => {
          loeseLesen = resolve;
        });
      }
      if (cmd === "schreibblatt_speichern") {
        diskStand = (args as { daten: unknown }).daten;
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    const pLesen = ladeSchreibblattAusVault("LB_RACE_CACHE");
    const vNeu = fuegeStrichHinzu(erstelleSchreibblatt("LB_RACE_CACHE", "kariert"), makeStroke("NEU"));
    expect(await speichereSchreibblattImVault(vNeu)).toBe(true);
    loeseLesen(v1);
    const ergebnis = await pLesen;
    expect(ergebnis.seiten[0].striche.map((s) => s.id)).toEqual(["NEU"]);
    expect(ladeSchreibblatt("LB_RACE_CACHE").seiten[0].striche.map((s) => s.id)).toEqual(["NEU"]);
  });

  it("merges unseen disk strokes without resurrecting erased strokes and treats undefined __TAURI_INTERNALS__ as non-Tauri", () => {
    const s1 = makeStroke("DISK_1");
    const s2 = makeStroke("SYNC_2");
    const sLocal = makeStroke("LOCAL_1");
    const basis = fuegeStrichHinzu(fuegeStrichHinzu(erstelleSchreibblatt("LB_M"), s1), s2);
    const lokal = fuegeStrichHinzu(erstelleSchreibblatt("LB_M"), sLocal);

    // DISK_1 was in the initial cached state and erased locally; SYNC_2 is new from disk.
    const vereint = fuehreSchreibblaetterZusammen(basis, lokal, new Set(["DISK_1"]));
    expect(vereint.seiten[0].striche.map((s) => s.id)).toEqual(["SYNC_2", "LOCAL_1"]);

    // Explicit undefined __TAURI_INTERNALS__ does not falsely enable Tauri mode.
    const g = globalThis as { __TAURI_INTERNALS__?: unknown };
    g.__TAURI_INTERNALS__ = undefined;
    try {
      expect(hatTauriSchreibblatt()).toBe(false);
    } finally {
      delete g.__TAURI_INTERNALS__;
    }
  });

  it("drains a second queued write (W2 behind W1) before schreibblatt_lesen so cache is never clobbered with v1", async () => {
    setzeTauriModus(true);
    let v1 = erstelleSchreibblatt("LB_W1_W2", "kariert");
    v1 = fuegeStrichHinzu(v1, makeStroke("S1"));
    const v2 = fuegeStrichHinzu(v1, makeStroke("S2"));

    let diskStand: unknown = null;
    let loeseW1: (() => void) | undefined;
    let loeseW2: (() => void) | undefined;
    let schreibAufrufe = 0;
    let leseAufrufe = 0;
    tauriMock.invoke.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_speichern") {
        schreibAufrufe += 1;
        const daten = (args as { daten: unknown }).daten;
        const nummer = schreibAufrufe;
        return new Promise<null>((resolve) => {
          const beende = () => {
            diskStand = daten;
            resolve(null);
          };
          if (nummer === 1) loeseW1 = beende;
          else loeseW2 = beende;
        });
      }
      if (cmd === "schreibblatt_lesen") {
        leseAufrufe += 1;
        return Promise.resolve(diskStand);
      }
      return Promise.resolve(null);
    });

    // W1 starts, then ladeSchreibblattAusVault starts waiting on W1, then W2 queues behind W1.
    const pW1 = speichereSchreibblattImVault(v1);
    const pLesen = ladeSchreibblattAusVault("LB_W1_W2");
    const pW2 = speichereSchreibblattImVault(v2);

    await vi.waitFor(() => expect(loeseW1).toBeDefined());

    // W1 completes (disk holds v1 while W2 is still in flight): read MUST still wait for W2.
    loeseW1!();
    await pW1;
    await vi.waitFor(() => expect(loeseW2).toBeDefined());
    expect(leseAufrufe).toBe(0);

    // Once W2 completes (disk holds v2), read finishes with v2 and keeps v2 in cache.
    loeseW2!();
    expect(await pW2).toBe(true);
    const geladen = await pLesen;
    expect(geladen.seiten[0].striche.map((s) => s.id)).toEqual(["S1", "S2"]);
    expect(ladeSchreibblatt("LB_W1_W2").seiten[0].striche.map((s) => s.id)).toEqual(["S1", "S2"]);
  });

  it("does not delete the new vault's legacy localStorage when an in-flight write from the old vault completes after a vault switch", async () => {
    setzeTauriModus(true);
    setzeSchreibblattVaultScope("vault-A");
    const vA1 = fuegeStrichHinzu(erstelleSchreibblatt("LB_SWITCH"), makeStroke("A1"));
    const vA2 = fuegeStrichHinzu(vA1, makeStroke("A2"));
    const vB = fuegeStrichHinzu(erstelleSchreibblatt("LB_SWITCH"), makeStroke("B_LEGACY"));

    // Seed unmigrated localStorage entry for vault-B under its scoped key.
    const keyB = schreibblattSpeicherSchluessel("LB_SWITCH", "vault-B");
    localStorage.setItem(keyB, JSON.stringify(vB));

    let loeseA1: (() => void) | undefined;
    let speichernZaehler = 0;
    tauriMock.invoke.mockImplementation((cmd) => {
      if (cmd === "schreibblatt_speichern") {
        speichernZaehler += 1;
        return new Promise<null>((resolve) => {
          loeseA1 = () => resolve(null);
        });
      }
      return Promise.resolve(null);
    });

    const pA1 = speichereSchreibblattImVault(vA1);
    const pA2 = speichereSchreibblattImVault(vA2);
    await vi.waitFor(() => expect(loeseA1).toBeDefined());

    // User switches to vault-B while A1 is still in flight and A2 is queued behind it.
    setzeSchreibblattVaultScope("vault-B");
    loeseA1!();
    await Promise.all([pA1, pA2]);

    // Vault-B's legacy localStorage must stay intact and queued A2 must not write into vault-B.
    expect(localStorage.getItem(keyB)).not.toBeNull();
    expect(speichernZaehler).toBe(1);
    expect(ladeSchreibblatt("LB_SWITCH").seiten[0].striche.map((s) => s.id)).toEqual(["B_LEGACY"]);
  });

  it("serializes planeMergeSpeichernNachLaden ahead of a newer immediate save without clobbering Vault, cache, or grid", async () => {
    setzeTauriModus(true);
    const disk = fuegeStrichHinzu(erstelleSchreibblatt("LB_MERGE_ORDER", "kariert"), makeStroke("DISK_1"));
    const lokalM1 = fuegeStrichHinzu(erstelleSchreibblatt("LB_MERGE_ORDER", "kariert"), makeStroke("L1"));
    const neuerStand = setzeBlattRaster(fuegeSeiteHinzu(fuegeStrichHinzu(disk, makeStroke("L1"))), "liniert");

    let loeseLesen!: (wert: unknown) => void;
    const gespeichert: Array<{ raster: string; seiten: number }> = [];
    tauriMock.invoke.mockImplementation((cmd, args) => {
      if (cmd === "schreibblatt_lesen") {
        return new Promise((resolve) => {
          loeseLesen = resolve;
        });
      }
      if (cmd === "schreibblatt_speichern") {
        const d = (args as { daten: { raster: string; seiten: unknown[] } }).daten;
        gespeichert.push({ raster: d.raster, seiten: d.seiten.length });
        return Promise.resolve(null);
      }
      return Promise.resolve(null);
    });

    const pLesen = ladeSchreibblattAusVault("LB_MERGE_ORDER");
    const pMerge = planeMergeSpeichernNachLaden("LB_MERGE_ORDER", pLesen, lokalM1, new Set());
    const pNeu = speichereSchreibblattImVault(neuerStand);

    loeseLesen(disk);
    expect(await Promise.all([pMerge, pNeu])).toEqual([true, true]);

    expect(gespeichert).toEqual([
      { raster: "kariert", seiten: 2 },
      { raster: "liniert", seiten: 2 },
    ]);
    expect(ladeSchreibblatt("LB_MERGE_ORDER").raster).toBe("liniert");
    expect(ladeSchreibblatt("LB_MERGE_ORDER").seiten).toHaveLength(2);
    expect(leseSeitenRaster("LB_MERGE_ORDER")).toBe("liniert");
  });
});
