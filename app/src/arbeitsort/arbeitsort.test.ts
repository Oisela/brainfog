// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARBEITSORT_KEY,
  ARBEITSORT_RUECKFALL_EVENT,
  ARBEITSORT_SCHEMA,
  SICHERN_TAKT_MS,
  erzeugeArbeitsortSpeicher,
  liesTransform,
  parseArbeitsort,
  schuetzeArbeitsort,
  type Arbeitsort,
} from "./arbeitsort";

function memSpeicher() {
  const map = new Map<string, string>();
  return {
    map,
    lies: (k: string) => map.get(k) ?? null,
    schreib: (k: string, v: string) => void map.set(k, v),
    loesche: (k: string) => void map.delete(k),
  };
}

describe("parseArbeitsort", () => {
  it("accepts a complete valid snapshot", () => {
    const roh = JSON.stringify({
      schema: ARBEITSORT_SCHEMA,
      zeit: 1700000000000,
      vaultRoot: "/vault",
      ansicht: "dateien",
      whiteboard: { id: "wb-1", x: 12.5, y: -40, k: 1.5 },
      datei: { vault: "v1", kennung: "d-1", pfad: "Vorlesung.pdf", scrollTop: 320, seite: 7, zoom: 125 },
      lektion: { id: "wb-2", schritt: 3, modus: "lektion", titel: "Optik" },
      tutor: { offen: true, chatId: "s-42", entwurf: "Was ist..." },
    } satisfies Arbeitsort);

    expect(parseArbeitsort(roh, "/vault")).toEqual({
      schema: ARBEITSORT_SCHEMA,
      zeit: 1700000000000,
      vaultRoot: "/vault",
      ansicht: "dateien",
      whiteboard: { id: "wb-1", x: 12.5, y: -40, k: 1.5 },
      datei: { vault: "v1", kennung: "d-1", pfad: "Vorlesung.pdf", scrollTop: 320, seite: 7, zoom: 125 },
      lektion: { id: "wb-2", schritt: 3, modus: "lektion", titel: "Optik" },
      tutor: { offen: true, chatId: "s-42", entwurf: "Was ist..." },
    });
  });

  it("returns null for empty, corrupt, outdated or unknown-view data", () => {
    expect(parseArbeitsort(null)).toBeNull();
    expect(parseArbeitsort("")).toBeNull();
    expect(parseArbeitsort("{kaputt")).toBeNull();
    expect(parseArbeitsort("[]")).toBeNull();
    expect(parseArbeitsort(JSON.stringify({ schema: 99, zeit: 1, ansicht: "heute" }))).toBeNull();
    expect(parseArbeitsort(JSON.stringify({ schema: 0, zeit: 1, ansicht: "heute" }))).toBeNull();
    expect(parseArbeitsort(JSON.stringify({ schema: ARBEITSORT_SCHEMA, zeit: 1, ansicht: "gibt-es-nicht" }))).toBeNull();
  });

  it("returns null when vaultRoot does not match", () => {
    const roh = JSON.stringify({ schema: ARBEITSORT_SCHEMA, zeit: 1, vaultRoot: "/alt", ansicht: "dateien" });
    expect(parseArbeitsort(roh, "/neu")).toBeNull();
    expect(parseArbeitsort(roh, "/alt")?.ansicht).toBe("dateien");
  });

  it("sanitizes invalid sub-fields without discarding a valid view", () => {
    const roh = JSON.stringify({
      schema: ARBEITSORT_SCHEMA,
      zeit: 1,
      ansicht: "tutor",
      whiteboard: { id: "wb-1", x: NaN, y: 10, k: -1 },
      datei: { vault: "v1", kennung: "d-1", scrollTop: -50, seite: 0, zoom: 9999 },
      lektion: { id: "", schritt: -2 },
      tutor: { offen: "yes", entwurf: "hallo" },
    });
    const parsed = parseArbeitsort(roh);
    expect(parsed?.ansicht).toBe("tutor");
    expect(parsed?.whiteboard).toBeNull();
    expect(parsed?.datei).toEqual({ vault: "v1", kennung: "d-1", scrollTop: 0, seite: undefined, zoom: 300 });
    expect(parsed?.lektion).toBeNull();
    expect(parsed?.tutor).toEqual({ entwurf: "hallo" });
  });
});

describe("liesTransform", () => {
  it("parses translate and scale from .brett-welt inline style", () => {
    const el = document.createElement("div");
    el.style.transform = "translate(120.5px, -48px) scale(0.75)";
    expect(liesTransform(el)).toEqual({ x: 120.5, y: -48, k: 0.75 });
  });

  it("returns null for missing or malformed transforms", () => {
    expect(liesTransform(null)).toBeNull();
    const el = document.createElement("div");
    el.style.transform = "rotate(10deg)";
    expect(liesTransform(el)).toBeNull();
    el.style.transform = "translate(10px, 20px) scale(0)";
    expect(liesTransform(el)).toBeNull();
  });
});

describe("erzeugeArbeitsortSpeicher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("throttles rapid updates and persists the latest state once the interval passes", () => {
    const s = memSpeicher();
    const schreibSpy = vi.spyOn(s, "schreib");
    const ao = erzeugeArbeitsortSpeicher({ speicher: s, jetzt: () => Date.now() });
    ao.setzeVault("/v");

    ao.aktualisiere({ ansicht: "dateien", datei: { vault: "v1", kennung: "d-1", pfad: "Notiz.md" } });
    ao.aktualisiereScroll(100);
    ao.aktualisiereScroll(250);
    ao.aktualisiereScroll(400);
    expect(schreibSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SICHERN_TAKT_MS - 1);
    expect(schreibSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(schreibSpy).toHaveBeenCalledOnce();
    const gespeichert = parseArbeitsort(s.lies(ARBEITSORT_KEY), "/v");
    expect(gespeichert?.ansicht).toBe("dateien");
    expect(gespeichert?.datei?.scrollTop).toBe(400);
  });

  it("sofortSpeichern flushes pending throttled changes and live snapshot immediately (before relaunch)", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({
      speicher: s,
      jetzt: () => 42,
      liveSnapshot: () => ({
        whiteboard: { id: "wb-live", x: 50, y: -20, k: 1.2 },
        lektion: { id: "wb-live", modus: "uebung", schritt: 2, titel: "Blatt 4" },
        tutor: { chatId: "chat-9" },
      }),
    });
    ao.setzeVault("/v");
    ao.aktualisiere({ ansicht: "tutor" });
    ao.setzeTutorEntwurf("Noch nicht gesendet");
    expect(s.lies(ARBEITSORT_KEY)).toBeNull();

    ao.sofortSpeichern();
    const gespeichert = parseArbeitsort(s.lies(ARBEITSORT_KEY), "/v");
    expect(gespeichert).toEqual({
      schema: ARBEITSORT_SCHEMA,
      zeit: 42,
      vaultRoot: "/v",
      ansicht: "tutor",
      whiteboard: { id: "wb-live", x: 50, y: -20, k: 1.2 },
      lektion: { id: "wb-live", modus: "uebung", schritt: 2, titel: "Blatt 4" },
      tutor: { chatId: "chat-9", entwurf: "Noch nicht gesendet" },
    });
  });

  it("preserves PDF page, zoom and scroll for the same file and resets when switching files", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    ao.setzeVault("/v");
    ao.setzeDatei({ vault: "v1", kennung: "pdf-1", pfad: "Skript.pdf" });
    ao.aktualisierePdf({ kennung: "pdf-1", pfad: "Skript.pdf", seite: 14, zoom: 150, scrollTop: 900 });
    ao.sofortSpeichern();

    // Opening the same file again keeps page/zoom/scroll.
    ao.setzeDatei({ vault: "v1", kennung: "pdf-1", pfad: "Skript.pdf" });
    ao.sofortSpeichern();
    expect(ao.dateiOrtFuer("pdf-1", "Skript.pdf")).toEqual({
      vault: "v1",
      kennung: "pdf-1",
      pfad: "Skript.pdf",
      seite: 14,
      zoom: 150,
      scrollTop: 900,
    });

    // Switching to another file clears old page/zoom/scroll.
    ao.setzeDatei({ vault: "v1", kennung: "md-2", pfad: "Notiz.md" });
    ao.sofortSpeichern();
    expect(ao.dateiOrtFuer("pdf-1", "Skript.pdf")).toBeNull();
    expect(ao.dateiOrtFuer("md-2", "Notiz.md")).toEqual({
      vault: "v1",
      kennung: "md-2",
      pfad: "Notiz.md",
    });
  });

  it("falls back safely to heute when storage is corrupt, empty or belongs to another vault", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    ao.setzeVault("/v1");
    expect(ao.startAnsicht("heute")).toBe("heute");

    s.schreib(ARBEITSORT_KEY, "kein-json");
    expect(ao.startAnsicht("heute")).toBe("heute");

    s.schreib(ARBEITSORT_KEY, JSON.stringify({ schema: ARBEITSORT_SCHEMA, zeit: 1, vaultRoot: "/anderer", ansicht: "tutor" }));
    expect(ao.startAnsicht("heute")).toBe("heute");
  });

  it("rueckfallAufHeute clears invalid target and dispatches fallback event", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    const handler = vi.fn();
    window.addEventListener(ARBEITSORT_RUECKFALL_EVENT, handler);
    try {
      ao.setzeVault("/v");
      ao.aktualisiere({ ansicht: "dateien", datei: { vault: "v1", kennung: "geloescht", pfad: "weg.pdf" } });
      ao.sofortSpeichern();
      ao.verwerfeDatei();
      ao.rueckfallAufHeute();

      expect(handler).toHaveBeenCalledOnce();
      const gespeichert = parseArbeitsort(s.lies(ARBEITSORT_KEY), "/v");
      expect(gespeichert?.ansicht).toBe("heute");
      expect(gespeichert?.datei).toBeNull();
    } finally {
      window.removeEventListener(ARBEITSORT_RUECKFALL_EVENT, handler);
    }
  });

  it("tracks one-shot restore flags per area and clears everything on loesche()", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    ao.setzeVault("/v");
    ao.aktualisiere({ ansicht: "tutor", whiteboard: { id: "wb-1", x: 0, y: 0, k: 1 } });
    ao.sofortSpeichern();

    expect(ao.sollWiederherstellen("tutor")).toBe(true);
    ao.markiereWiederhergestellt("tutor");
    expect(ao.sollWiederherstellen("tutor")).toBe(false);

    ao.loesche();
    expect(s.lies(ARBEITSORT_KEY)).toBeNull();
    expect(ao.lese()).toBeNull();
  });

  it("reads fresh storage after external localStorage clear (no stale cache)", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    ao.setzeVault("/v");
    ao.aktualisiere({ ansicht: "gehirn" });
    ao.sofortSpeichern();
    expect(ao.startAnsicht("heute")).toBe("gehirn");

    s.loesche(ARBEITSORT_KEY);
    expect(ao.startAnsicht("heute")).toBe("heute");
    expect(ao.tutorEntwurf()).toBe("");
  });

  it("distinguishes startup restore from later manual view switches", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    ao.setzeVault("/v");
    s.schreib(ARBEITSORT_KEY, JSON.stringify({ schema: ARBEITSORT_SCHEMA, zeit: 1, vaultRoot: "/v", ansicht: "heute" }));
    expect(ao.startAnsicht("heute")).toBe("heute");
    expect(ao.istStartWiederherstellung("datei")).toBe(false);
    expect(ao.istStartWiederherstellung("tutor")).toBe(false);

    s.schreib(ARBEITSORT_KEY, JSON.stringify({ schema: ARBEITSORT_SCHEMA, zeit: 2, vaultRoot: "/v", ansicht: "tutor" }));
    expect(ao.startAnsicht("heute")).toBe("tutor");
    expect(ao.istStartWiederherstellung("tutor")).toBe(true);
    expect(ao.istStartWiederherstellung("datei")).toBe(false);
  });

  it("sofortSpeichern skips writing an empty snapshot and clears stale lektion when live snapshot reports null", () => {
    const s = memSpeicher();
    let live: { whiteboard: { id: string; x: number; y: number; k: number } | null; lektion: { id: string; modus: string; schritt: number } | null } = {
      whiteboard: null,
      lektion: null,
    };
    const ao = erzeugeArbeitsortSpeicher({ speicher: s, liveSnapshot: () => live });
    ao.setzeVault("/v");

    ao.sofortSpeichern();
    expect(s.lies(ARBEITSORT_KEY)).toBeNull();

    live = {
      whiteboard: { id: "wb-1", x: 0, y: 0, k: 1 },
      lektion: { id: "wb-1", modus: "lektion", schritt: 2 },
    };
    ao.aktualisiere({ ansicht: "tutor" });
    ao.sofortSpeichern();
    expect(parseArbeitsort(s.lies(ARBEITSORT_KEY), "/v")?.lektion?.id).toBe("wb-1");

    // Switching to a free board closes strukturBus (lektion: null).
    live = { whiteboard: { id: "wb-2", x: 0, y: 0, k: 1 }, lektion: null };
    ao.sofortSpeichern();
    const nachWechsel = parseArbeitsort(s.lies(ARBEITSORT_KEY), "/v");
    expect(nachWechsel?.whiteboard?.id).toBe("wb-2");
    expect(nachWechsel?.lektion).toBeNull();
  });

  it("clears tutor.entwurf even when other tutor fields like chatId or offen exist", () => {
    const s = memSpeicher();
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    ao.setzeVault("/v");
    ao.aktualisiere({ ansicht: "dateien", tutor: { offen: true, chatId: "s-1", entwurf: "/" } });
    ao.sofortSpeichern();
    expect(ao.tutorEntwurf()).toBe("/");

    ao.setzeTutorEntwurf("");
    ao.sofortSpeichern();
    expect(ao.tutorEntwurf()).toBe("");
    expect(parseArbeitsort(s.lies(ARBEITSORT_KEY), "/v")?.tutor).toEqual({ offen: true, chatId: "s-1" });
  });

  it("cancels pending throttle timers on vonVorn() and loesche()", () => {
    const s = memSpeicher();
    const schreibSpy = vi.spyOn(s, "schreib");
    const ao = erzeugeArbeitsortSpeicher({ speicher: s });
    ao.setzeVault("/v");

    ao.aktualisiere({ ansicht: "tutor" });
    ao.vonVorn();
    vi.advanceTimersByTime(SICHERN_TAKT_MS * 2);
    expect(schreibSpy).not.toHaveBeenCalled();

    ao.aktualisiere({ ansicht: "dateien" });
    ao.loesche();
    vi.advanceTimersByTime(SICHERN_TAKT_MS * 2);
    expect(schreibSpy).not.toHaveBeenCalled();
  });
});

describe("schuetzeArbeitsort", () => {
  it("flushes on pagehide and hidden visibilitychange and removes listeners on cleanup", () => {
    const sofortSpeichern = vi.fn();
    const cleanup = schuetzeArbeitsort({ sofortSpeichern });

    window.dispatchEvent(new Event("pagehide"));
    expect(sofortSpeichern).toHaveBeenCalledTimes(1);

    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sofortSpeichern).toHaveBeenCalledTimes(2);

    cleanup();
    cleanup(); // idempotent

    window.dispatchEvent(new Event("pagehide"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(sofortSpeichern).toHaveBeenCalledTimes(2);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  });
});
