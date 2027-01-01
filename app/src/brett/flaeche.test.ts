import { describe, expect, it, vi } from "vitest";
import {
  dateiKachel,
  einrasten,
  gruppeLegen,
  istVorbereitetesBlatt,
  kachelDatei,
  kachelDateiBekannt,
  leereDateienCache,
  mitglieder,
  titelNeu,
  vaultDateien,
  vaultDateienBekannt,
  webAusschnitt,
  webKachel,
  type GruppeEl,
} from "./flaeche";
import { EINHEIT } from "./geometrie";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

describe("Gruppen und Einrasten (0.8.9, A6)", () => {
  it("counts a tile wholly inside the frame as part of the group, never the group itself", () => {
    const kisten = new Map([
      ["G", { x: 0, y: 0, b: 400, h: 300 }],
      ["DRIN", { x: 20, y: 40, b: 100, h: 50 }],
      ["HALB", { x: 350, y: 40, b: 100, h: 50 }],
      ["WEG", { x: 500, y: 0, b: 10, h: 10 }],
    ]);
    expect(mitglieder("G", kisten)).toEqual(["DRIN"]);
    expect(mitglieder("FEHLT", kisten)).toEqual([]);
  });

  it("lays a frame with room for the title around the chosen tiles, or an empty one at the pointer", () => {
    expect(gruppeLegen("G", [{ x: 100, y: 100, b: 200, h: 100 }, { x: 400, y: 150, b: 105, h: 100 }])).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "gruppe", id: "G", titel: "Gruppe", x: 8, y: 6, b: 45, h: 21 },
    });
    expect(gruppeLegen("G", [], 123, 456)).toMatchObject({ element: { x: 12, y: 46, b: 40, h: 30 } });
  });

  it("renames a group in one line of at most 60 characters, nothing for blank or the same", () => {
    const g: GruppeEl = { art: "gruppe", id: "G", x: 0, y: 0, b: 1, h: 1 };
    expect(titelNeu(g, "  Optik \n Wellen ")).toEqual({ art: "brett_aendere", wer: "ich", id: "G", felder: { titel: "Optik Wellen" } });
    expect((titelNeu(g, "ä".repeat(80))!.felder as { titel: string }).titel).toHaveLength(60);
    expect(titelNeu(g, "  ")).toBeNull();
    expect(titelNeu(g, "Gruppe")).toBeNull();
    expect(titelNeu({ ...g, titel: "A" }, "A")).toBeNull();
  });

  it("lays notes, PDFs, whiteboards and web tiles at the pointer in whole units with harmonized sizes (#2451)", () => {
    expect(dateiKachel("pdf", "KENNUNG", 105, 49, "P")).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "pdf", id: "P", ziel: "KENNUNG", x: 11, y: 5, b: 56, h: 76 },
    });
    expect(dateiKachel("notiz", "K", 0, 0, "N")).toMatchObject({ element: { art: "notiz", b: 60, h: 85 } });
    const notizEl = dateiKachel("notiz", "K", 0, 0, "N").element as { b: number; h: number };
    expect(Math.abs(notizEl.h / notizEl.b - 297 / 210)).toBeLessThan(0.01);
    expect(dateiKachel("brett", "B", 0, 0, "W")).toMatchObject({ element: { art: "brett", b: 40, h: 28 } });
    expect(webKachel("https://example.org", 0, 0, "U")).toMatchObject({ element: { art: "web", b: 40, h: 30 } });
    // A video has its notes below it (#1873).
    expect(webKachel("https://youtu.be/aB3_-xyz012", 0, 0, "U")).toMatchObject({ element: { art: "web", url: "https://youtu.be/aB3_-xyz012", b: 64, h: 52 } });
  });

  it("webKachel accepts only public http(s) URLs without credentials or local/private hosts", () => {
    for (const ok of [
      "https://example.org/artikel?id=1#top",
      "http://123.example.org:8080/seite",
      "http://93.184.216.34/",
      "http://172.15.255.255/",
      "http://172.32.0.1/",
      "http://100.63.255.255/",
      "http://100.128.0.1/",
      "https://[2606:2800:220:1:248:1893:25c8:1946]/",
    ]) {
      expect(webKachel(ok, 0, 0, "U"), ok).not.toBeNull();
    }
    for (const bad of [
      "",
      "   ",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,hi",
      "ftp://example.org/a",
      "https://user:pass@example.org/",
      "https://user@example.org/",
      "https://@example.org/",
      "https://example.org\\@127.0.0.1/",
      "http://localhost/",
      "http://sub.localhost:1420/",
      "http://router.local/",
      "http://svc.internal/",
      "http://127.0.0.1/admin",
      "http://127.1/",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://[::1]/",
      "http://[0:0:0:0:0:0:0:1]/",
      "http://[::]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fc00::1]/",
      "http://[fd12::1]/",
      "http://[fe80::1]/",
      "http://10.0.0.1/",
      "http://172.16.0.1/",
      "http://172.31.255.255/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data",
      "http://100.64.0.1/",
      "http://0.0.0.0/",
      "http://192.0.2.1/",
      "http://224.0.0.1/",
    ]) {
      expect(webKachel(bad, 0, 0, "U"), bad).toBeNull();
    }
  });

  it("snaps to the grid, to the edges of other tiles first, or not at all", () => {
    const k = { x: 0, y: 0, b: 100, h: 50 };
    const aus = { raster: false, objekte: false };
    expect(einrasten(k, 53, 17, [], aus)).toEqual([53, 17]);
    expect(einrasten(k, 53, 17, [], { ...aus, raster: true })).toEqual([40, 0]);
    // The right edge lands 4 px before the left edge of the other: it snaps there, y stays on the grid.
    const andere = [{ x: 157, y: 300, b: 50, h: 50 }];
    expect(einrasten(k, 53, 17, andere, { raster: true, objekte: true })).toEqual([57, 0]);
    expect(einrasten(k, 53, 17, andere, { raster: false, objekte: true })).toEqual([57, 17]);
  });

  it("AT1673: distinguishes prepared solution sheets from unprepared growing ones", () => {
    expect(istVorbereitetesBlatt({})).toBe(false);
    expect(istVorbereitetesBlatt({ ausschnitte: [] })).toBe(false);
    expect(istVorbereitetesBlatt({ aufgabe: "1" })).toBe(true);
    expect(istVorbereitetesBlatt({ angabe: "a) Berechne …" })).toBe(true);
    expect(istVorbereitetesBlatt({ ausschnitte: [{}] })).toBe(true);
    const verdeckt = { querySelector: (s: string) => (s === ".lb-verdeckt" ? ({} as Element) : null) } as unknown as ParentNode;
    const offen = { querySelector: () => null } as unknown as ParentNode;
    expect(istVorbereitetesBlatt({}, verdeckt)).toBe(true);
    expect(istVorbereitetesBlatt({}, offen)).toBe(false);
  });

  it("AT1673: once loaded, only lines with schicht or covered bars count as prepared", () => {
    const knoten = (...treffer: string[]) => ({ querySelector: (s: string) => (treffer.includes(s) ? ({} as Element) : null) }) as unknown as ParentNode;
    expect(istVorbereitetesBlatt({ aufgabe: "1", angabe: "a) Berechne …" }, knoten(".lb-titel"))).toBe(false);
    expect(istVorbereitetesBlatt({ aufgabe: "1" }, knoten(".lb-titel", "[data-schicht]"))).toBe(true);
    expect(istVorbereitetesBlatt({}, knoten(".lb-titel", "[data-schicht]"))).toBe(true);
  });
});

describe("webAusschnitt (0.9, RW2)", () => {
  const quelle = { x: 0, y: 0, b: 40 * EINHEIT, h: 30 * EINHEIT };
  const d = { von: "W1", url: "https://physik.example.org/welle", titel: "Wellen".repeat(20), auszug: "Energie \\(E=mc^2\\)", stelle: 3 };

  it("lays a web cut-out with its source right beside the source tile", () => {
    const ev = webAusschnitt(d, quelle, [quelle], "A", "2026-12-19");
    expect(ev).toEqual({
      art: "brett_lege",
      wer: "ich",
      element: { art: "web", id: "A", url: d.url, titel: "Wellen".repeat(10), auszug: d.auszug, stelle: 3, von: "W1", abgerufen: "2026-12-19", x: 42, y: 0, b: 24, h: 10 },
    });
  });

  it("gives way to a tile already beside the source and keeps a picture's path", () => {
    const daneben = { x: 42 * EINHEIT, y: 0, b: 24 * EINHEIT, h: 10 * EINHEIT };
    const ev = webAusschnitt({ von: "W1", url: d.url, bild: "anhang/wb/b.png", stelle: 0 }, quelle, [quelle, daneben], "B", "2026-12-19");
    const el = ev.element as { x: number; y: number; b: number; h: number; bild?: string; auszug?: string };
    expect(el.bild).toBe("anhang/wb/b.png");
    expect(el.auszug).toBeUndefined();
    const k = { x: el.x * EINHEIT, y: el.y * EINHEIT, b: el.b * EINHEIT, h: el.h * EINHEIT };
    for (const a of [quelle, daneben]) {
      expect(k.x + k.b <= a.x || a.x + a.b <= k.x || k.y + k.h <= a.y || a.y + a.h <= k.y).toBe(true);
    }
    // The source line above the lower one of the two stays free (#1873).
    if (k.x === daneben.x) expect(Math.max(k.y, daneben.y) - Math.min(k.y + k.h, daneben.y + daneben.h)).toBeGreaterThanOrEqual(36);
  });
});

describe("kachelDatei and vaultDateien cache (#3023)", () => {
  it("deduplicates concurrent lookups, serves sync snapshots, and ignores stale in-flight results after invalidation", async () => {
    invoke.mockReset();
    leereDateienCache();
    const d1 = { kennung: "N1", pfad: "T3/Alt.md", art: null, cortex: "T3", herkunft: null, da: true };
    const d2 = { kennung: "N1", pfad: "T3/Neu.md", art: null, cortex: "T3", herkunft: null, da: true };

    let loeseAlt!: (v: [string, typeof d1]) => void;
    let loeseListe!: (v: [string, typeof d1][]) => void;
    invoke.mockImplementation((befehl: string) => {
      if (befehl === "brett_kachel_datei") return new Promise((r) => { loeseAlt = r; });
      if (befehl === "brett_dateien") return new Promise((r) => { loeseListe = r; });
      return Promise.resolve(null);
    });

    const p1 = kachelDatei("N1");
    const p2 = kachelDatei("N1");
    expect(p1).toBe(p2);
    expect(invoke.mock.calls.filter(([b]) => b === "brett_kachel_datei")).toHaveLength(1);
    expect(kachelDateiBekannt("N1")).toBeUndefined();

    const l1 = vaultDateien("V");
    const l2 = vaultDateien("V");
    expect(invoke.mock.calls.filter(([b]) => b === "brett_dateien")).toHaveLength(1);

    // Invalidating while requests are in flight must prevent stale responses from repopulating the cache.
    leereDateienCache();
    loeseAlt(["V", d1]);
    loeseListe([["V", d1]]);
    await Promise.all([p1, l1, l2]);
    expect(kachelDateiBekannt("N1")).toBeUndefined();
    expect(vaultDateienBekannt("V")).toBeUndefined();

    // Fresh requests populate both async and sync caches.
    invoke.mockImplementation(async (befehl: string) =>
      befehl === "brett_kachel_datei" ? ["V", d2] : [["V", d2]],
    );
    expect(await kachelDatei("N1")).toEqual(["V", d2]);
    expect(kachelDateiBekannt("N1")).toEqual(["V", d2]);
    expect(await vaultDateien("V")).toEqual([d2]);
    expect(vaultDateienBekannt("V")).toEqual([d2]);

    // Subsequent calls hit the cache without extra IPC.
    const vor = invoke.mock.calls.length;
    expect(await kachelDatei("N1")).toEqual(["V", d2]);
    expect(await vaultDateien("V")).toEqual([d2]);
    expect(invoke.mock.calls.length).toBe(vor);

    leereDateienCache();
  });

  it("drops failed kachelDatei promises so a retry runs again", async () => {
    invoke.mockReset();
    leereDateienCache();
    const d = { kennung: "N2", pfad: "T3/Retry.md", art: null, cortex: "T3", herkunft: null, da: true };
    invoke
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(["V", d]);

    await expect(kachelDatei("N2")).rejects.toThrow("boom");
    expect(kachelDateiBekannt("N2")).toBeUndefined();
    expect(await kachelDatei("N2")).toEqual(["V", d]);
    expect(invoke).toHaveBeenCalledTimes(2);

    leereDateienCache();
  });

  it("does not cache null or da: false results so externally synced files appear on retry (#3023)", async () => {
    invoke.mockReset();
    leereDateienCache();
    const weg = { kennung: "N3", pfad: "T3/Extern.md", art: null, cortex: "T3", herkunft: null, da: false };
    const da = { ...weg, da: true };
    invoke
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(["V", weg])
      .mockResolvedValueOnce(["V", da]);

    expect(await kachelDatei("N3")).toBeNull();
    expect(kachelDateiBekannt("N3")).toBeUndefined();

    expect(await kachelDatei("N3")).toEqual(["V", weg]);
    expect(kachelDateiBekannt("N3")).toBeUndefined();

    expect(await kachelDatei("N3")).toEqual(["V", da]);
    expect(kachelDateiBekannt("N3")).toEqual(["V", da]);
    expect(await kachelDatei("N3")).toEqual(["V", da]);
    expect(invoke).toHaveBeenCalledTimes(3);

    leereDateienCache();
  });
});
