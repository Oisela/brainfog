// @vitest-environment happy-dom
import { act } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import { type BrettApi } from "./api";
import { chat } from "./chat";
import { istBrettGestoppt, starteBrett } from "./lektion";
import { tutorBrett } from "./seite";
import { letztesFach, ordne, vorschau, vorschauDaten, WhiteboardKopf, zuletzt } from "./Uebersicht";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { BrettKopf } from "../../../typen/BrettKopf";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Whiteboard } from "../../../typen/Whiteboard";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage?: (m: unknown) => void;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const leerStand = (id: string, titel = "Whiteboard", elemente: BrettStand["elemente"] = []): BrettStand => ({
  id,
  titel,
  elemente,
  fremde: [],
  verbindungen: [],
  schritte: [],
  gemeldet: [],
});

describe("vorschau (0.6, A6)", () => {
  it("puts whiteboards without a Cortex in a group of their own at the end (F16) and leaves out empty groups (issue 1172)", () => {
    const w = (id: string, cortex: string): Whiteboard => ({ id, titel: id, cortex, zuletzt: "" });
    expect(ordne([w("a", ""), w("b", "Optik"), w("c", ""), w("d", "Mechanik"), w("e", "Optik")])).toEqual([
      { cortex: "Optik", whiteboards: [w("b", "Optik"), w("e", "Optik")] },
      { cortex: "Mechanik", whiteboards: [w("d", "Mechanik")] },
      { cortex: "", whiteboards: [w("a", ""), w("c", "")] },
    ]);
    expect(ordne([w("b", "Optik")])).toEqual([{ cortex: "Optik", whiteboards: [w("b", "Optik")] }]);
    expect(ordne([])).toEqual([]);
  });

  it("takes the last three opened whiteboards over all Cortices for „Zuletzt geöffnet“ (issue 1172)", () => {
    const w = (id: string, zuletzt: string): Whiteboard => ({ id, titel: id, cortex: id < "c" ? "Optik" : "T3", zuletzt });
    // The core lists the last used first; never opened ones have no time and are left out.
    expect(zuletzt([w("a", "2026-12-02T10:00:00+01:00"), w("c", "2026-12-01T10:00:00+01:00"), w("b", "2026-11-30T10:00:00+01:00"), w("d", "2026-11-29T10:00:00+01:00"), w("e", "")]).map((x) => x.id)).toEqual(["a", "c", "b"]);
    expect(zuletzt([w("e", "")])).toEqual([]);
  });

  it("finds the Cortex of the last used sorted whiteboard for „Leeres Whiteboard“ (#1370)", () => {
    const w = (id: string, cortex: string, zuletzt: string): Whiteboard => ({ id, titel: id, cortex, zuletzt });
    expect(letztesFach([w("a", "", "2026-12-04T10:00:00+01:00"), w("b", "Optik", "2026-12-03T10:00:00+01:00"), w("c", "T3", "2026-12-02T10:00:00+01:00")])).toBe("Optik");
    // Never used boards do not count, nor does an empty list.
    expect(letztesFach([w("d", "T3", "")])).toBeNull();
    expect(letztesFach([])).toBeNull();
  });

  it("computes boxes for sized tiles, text/formula/zeile/rechnung without size, strokes, arrows and empty boards", () => {
    expect(vorschau(leerStand("E"))).toEqual([]);

    const kisten = vorschau(
      leerStand("B", "Test", [
        { art: "kasten", id: "k1", x: 1, y: 2, b: 30, h: 20, wer: "tutor" },
        { art: "graph", id: "g1", x: 40, y: 5, b: 25, h: 15, funktionen: [], x_achse: { von: 0, bis: 1 }, y_achse: { von: 0, bis: 1 }, wer: "tutor" },
        { art: "text", id: "t1", x: 3, y: 4, text: "Hallo", wer: "tutor" },
        { art: "text", id: "t2", x: 3, y: 10, text: "Breit", b: 12, wer: "tutor" },
        { art: "formel", id: "f1", x: 5, y: 15, formel: "$E=mc^2$", wer: "tutor" },
        { art: "zeile", id: "z1", x: 5, y: 20, rechnung: "r1", formel: "$a=b$", wer: "tutor" },
        { art: "rechnung", id: "r1", x: 6, y: 25, zeilen: [{ links: "a", zeichen: "=", rechts: "b" }, { links: "c", zeichen: "=", rechts: "d" }], wer: "tutor" },
        { art: "rechnung", id: "r2", x: 6, y: 40, b: 50, zeilen: [{ links: "x", zeichen: "=", rechts: "y" }], wer: "tutor" },
        { art: "strich", id: "s1", punkte: [[10, 20], [18, 25], [14, 30]], wer: "ich" },
        { art: "pfeil", id: "p1", von: [30, 10], nach: [12, 22], wer: "tutor" },
      ]),
    );

    expect(kisten).toEqual([
      { x: 1, y: 2, b: 30, h: 20 },
      { x: 40, y: 5, b: 25, h: 15 },
      { x: 3, y: 4, b: 20, h: 4 },
      { x: 3, y: 10, b: 12, h: 4 },
      { x: 5, y: 15, b: 20, h: 4 },
      { x: 5, y: 20, b: 20, h: 4 },
      { x: 6, y: 25, b: 40, h: 11 },
      { x: 6, y: 40, b: 50, h: 7 },
      { x: 10, y: 20, b: 8, h: 10 },
      { x: 12, y: 10, b: 18, h: 12 },
    ]);
  });

  it("handles a 100,000-point stroke without RangeError and produces compact { box, kisten } preview data", () => {
    const punkte: [number, number][] = Array.from({ length: 100_000 }, (_, i) => [i * 0.1, (i % 500) - 250]);
    const stand = leerStand("GROSS", "Riesiger Strich", [{ art: "strich", id: "s1", punkte, wer: "ich" }]);
    const kisten = vorschau(stand);
    expect(kisten).toHaveLength(1);
    expect(kisten[0].x).toBe(0);
    expect(kisten[0].y).toBe(-250);
    expect(kisten[0].b).toBeCloseTo(9999.9, 5);
    expect(kisten[0].h).toBe(499);

    const kompakt = vorschauDaten(stand);
    expect(Object.keys(kompakt).sort()).toEqual(["box", "kisten"]);
    expect(kompakt.kisten).toEqual(kisten);
    expect(kompakt.box).toEqual(kisten[0]);
    expect(vorschauDaten(leerStand("LEER"))).toEqual({ box: null, kisten: [] });
  });
});

describe("WhiteboardKopf und Übersicht (0.6, A6)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  let liste: Whiteboard[];
  let staende: Record<string, BrettStand>;
  let vaults: { id: string; name: string; pfad: string | null }[];
  let baeume: Record<string, { cortex: string[] } | Error>;
  let beiLauscher: ((s: BrettStand) => void)[];
  let wacheSpy: ReturnType<typeof vi.fn>;
  let lesenSpy: ReturnType<typeof vi.fn>;
  let api: BrettApi;
  let frischSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    tutorBrett.setze(null);
    vi.mocked(invoke).mockReset();
    frischSpy = vi.spyOn(freiSteuerung, "frisch").mockResolvedValue();
    beiLauscher = [];
    wacheSpy = vi.fn(async () => {});

    liste = [
      { id: "B1", titel: "Gauß Gesetz", cortex: "T3", zuletzt: "2026-11-14T23:59:00-05:00" },
      { id: "B2", titel: "Lorentz", cortex: "Mechanik", zuletzt: "2026-11-12T08:00:00+01:00" },
      { id: "B3", titel: "Maxwell", cortex: "T3", zuletzt: "" },
    ];
    staende = {
      B1: leerStand("B1", "Gauß Gesetz", [{ art: "kasten", id: "k1", x: 0, y: 0, b: 20, h: 10, wer: "tutor" }]),
      B2: leerStand("B2", "Lorentz", []),
      B3: leerStand("B3", "Maxwell", [{ art: "text", id: "t1", x: 2, y: 3, text: "div B = 0", wer: "tutor" }]),
    };
    vaults = [
      { id: "V1", name: "Uni", pfad: "/uni" },
      { id: "V2", name: "Fremd", pfad: null },
    ];
    baeume = {
      V1: { cortex: ["Optik", "T3", "Elektrodynamik", "Mechanik"] },
      V2: new Error("nicht auf diesem Gerät"),
    };

    lesenSpy = vi.fn(async (id: string) => {
      if (id in staende) return staende[id];
      throw new Error(`fehlt ${id}`);
    });
    api = {
      liste: vi.fn(async () => []),
      lesen: lesenSpy as unknown as BrettApi["lesen"],
      anlegen: vi.fn(),
      anhaengen: vi.fn(),
      wache: wacheSpy as unknown as BrettApi["wache"],
      bei: vi.fn(async (cb) => {
        beiLauscher.push(cb);
        return () => {
          beiLauscher = beiLauscher.filter((x) => x !== cb);
        };
      }),
      verlauf: vi.fn(async () => []),
      beiVerlauf: vi.fn(async () => () => {}),
    };

    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = (args ?? {}) as Record<string, string>;
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "dateien_cortexe") return Object.values(baeume).flatMap((b) => (b instanceof Error ? [] : b.cortex));
      if (befehl === "dateien_vaults") return vaults;
      if (befehl === "dateien_baum") {
        const b = baeume[a.vault];
        if (b instanceof Error) throw b.message;
        return b;
      }
      if (befehl === "whiteboard_oeffnen") return staende[a.id];
      if (befehl === "whiteboard_anlegen") {
        const kopf: BrettKopf = { id: "B_NEU", titel: "Whiteboard vom 14. 11. 2026", cortex: a.cortex, ordner: `bretter/B_NEU` };
        return kopf;
      }
      if (befehl === "whiteboard_umbenennen") {
        const kopf: BrettKopf = { id: a.id, titel: a.titel, cortex: "T3", ordner: `bretter/${a.id}` };
        // As the core: the list has the new name from now on.
        liste = liste.map((w) => (w.id === a.id ? { ...w, titel: a.titel } : w));
        return kopf;
      }
      if (befehl === "whiteboard_loeschen") {
        if (a.id === "B2") throw "Das Whiteboard ist gerade gesperrt.";
        liste = liste.filter((w) => w.id !== a.id);
        return null;
      }
      if (befehl === "whiteboard_einsortieren") {
        const eintrag = liste.find((w) => w.id === a.id);
        const kopf: BrettKopf = { id: a.id, titel: eintrag?.titel ?? "Whiteboard", cortex: a.cortex, ordner: `bretter/${a.id}` };
        liste = liste.map((w) => (w.id === a.id ? { ...w, cortex: a.cortex } : w));
        return kopf;
      }
      throw `unbekannter Befehl ${befehl}`;
    });

    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
    await act(async () => root.render(<WhiteboardKopf api={api} />));
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    tutorBrett.setze(null);
    frischSpy.mockRestore();
  });

  const knopf = (label: string) => ziel.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const dialog = () => ziel.querySelector<HTMLElement>('[role="dialog"]');
  // One way in since 3. 12.: the plus opens a menu with „Meine Whiteboards“ and „Leeres Whiteboard“.
  const menueKnopf = () => knopf("Neu oder öffnen");
  const waehleImMenue = async (name: string) => {
    await act(async () => menueKnopf().click());
    const punkt = [...ziel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) => b.textContent === name)!;
    await act(async () => punkt.click());
  };
  const oeffneUebersicht = () => waehleImMenue("Meine Whiteboards");
  // The rows fold: only the Cortex of the open board is open (3. 12.). Name of a row without arrow and count.
  const reiheName = (r: Element) =>
    [...r.querySelector(".wb-reihe-name")!.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join("");
  // Rows fold, one at a time: the one of the open board is open, the others open on a click.
  const klappeAuf = async (name: string) => {
    const k = [...dialog()!.querySelectorAll<HTMLButtonElement>(".wb-reihe-name")].find((e) => reiheName(e.closest(".wb-reihe")!) === name)!;
    if (k.getAttribute("aria-expanded") === "false") await act(async () => k.click());
  };
  const ladeUebersicht = async (offen: string | null, n: number) => {
    await act(() => vi.waitFor(() => expect(dialog()?.querySelectorAll(".wb-reihe").length).toBeGreaterThan(0)));
    if (offen !== null) await klappeAuf(offen);
    await act(() => vi.waitFor(() => expect(dialog()?.querySelectorAll(".wb-kachel").length).toBe(n)));
  };
  const neuesBrett = () => waehleImMenue("Leeres Whiteboard");
  const waehleNeu = (wert: string) => {
    const wahl = dialog()!.querySelector<HTMLSelectElement>('select[aria-label="Neues Whiteboard: Fach wählen"]')!;
    wahl.value = [...wahl.options].find((o) => o.textContent === wert)!.value;
    wahl.dispatchEvent(new Event("change", { bubbles: true }));
  };

  it("shows 'Kein Whiteboard offen' unclickable without open board and updates Cortex / Name when open", async () => {
    const kopf = ziel.querySelector(".wb-kopf")!;
    expect(kopf.textContent).toContain("Kein Whiteboard offen");
    expect(kopf.querySelector('.wb-kopf-name')).toBeNull();
    expect(wacheSpy).not.toHaveBeenCalled();

    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    await act(() => vi.waitFor(() => expect(kopf.textContent).toContain("T3")));
    expect(kopf.textContent).toContain("/");
    expect(kopf.querySelector('.wb-kopf-name')?.textContent).toBe("Gauß Gesetz");

    // Old board without cortex: only the name, no slash.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "ALT", titel: "Altes Brett" }));
    await act(() => vi.waitFor(() => expect(kopf.querySelector('.wb-kopf-name')?.textContent).toBe("Altes Brett")));
    expect(kopf.textContent).not.toContain("/");
    expect(wacheSpy).not.toHaveBeenCalled();
  });

  it("orders cortices and whiteboards, formats dates without timezone shift, skips failing previews, filters, marks active, and closes on Esc", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    staende.B2 = undefined as unknown as BrettStand; // force read error on B2 only

    expect(menueKnopf().getAttribute("aria-expanded")).toBe("false");
    await act(async () => menueKnopf().click());
    expect(menueKnopf().getAttribute("aria-expanded")).toBe("true");
    await act(async () => menueKnopf().click());
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()).not.toBeNull()));

    const reihen = [...dialog()!.querySelectorAll(".wb-reihe")];
    // Order: T3 (youngest B1), Mechanik (B2); empty cortices and an empty "Ohne Cortex" are left out (issue 1172).
    expect(reihen.map((r) => reiheName(r))).toEqual(["T3", "Mechanik"]);

    // „Zuletzt geöffnet“ on top: B1, then B2; B3 was never opened.
    const zuletztKnoepfe = [...dialog()!.querySelectorAll<HTMLButtonElement>(".wb-zuletzt-eintrag")];
    expect(zuletztKnoepfe.map((k) => k.querySelector(".wb-kachel-titel")?.textContent)).toEqual(["Gauß Gesetz", "Lorentz"]);
    expect(zuletztKnoepfe[0].textContent).toContain("T3 · 14. 11. 2026");
    expect(zuletztKnoepfe[0].getAttribute("aria-current")).toBe("true");
    expect(dialog()!.querySelector(".wb-zuletzt")!.compareDocumentPosition(reihen[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Rows fold: only the Cortex of the open board (T3) is open, Mechanik is shut until he opens it.
    expect(reihen.map((r) => r.querySelector(".wb-reihe-name")!.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    expect(reihen.map((r) => r.querySelector(".wb-reihe-zahl")!.textContent)).toEqual(["2", "1"]);
    expect(reihen[1].querySelectorAll(".wb-kachel")).toHaveLength(0);

    // One choice for a new whiteboard, with every Cortex of the device and "Ohne Cortex".
    const neuWahl = dialog()!.querySelector<HTMLSelectElement>('select[aria-label="Neues Whiteboard: Fach wählen"]')!;
    expect([...neuWahl.options].map((o) => o.textContent)).toEqual(["Neues Whiteboard …", "Elektrodynamik", "Mechanik", "Optik", "T3", "Ohne Cortex"]);

    // T3 boards: B1 (14. 11. 2026, active) then B3 (no date).
    const t3Kacheln = [...reihen[0].querySelectorAll<HTMLButtonElement>(".wb-kachel")];
    expect(t3Kacheln.map((k) => k.querySelector(".wb-kachel-titel")?.textContent)).toEqual(["Gauß Gesetz", "Maxwell"]);
    expect(t3Kacheln[0].querySelector(".wb-kachel-datum")?.textContent).toBe("14. 11. 2026");
    expect(t3Kacheln[1].querySelector(".wb-kachel-datum")?.textContent ?? "").toBe("");
    expect(t3Kacheln[0].getAttribute("aria-current")).toBe("true");
    expect(t3Kacheln[1].getAttribute("aria-current")).toBeNull();

    // Preview SVGs: B1 has a rect, B2 (failed read) has an empty SVG, B3 has a rect.
    expect(t3Kacheln[0].querySelectorAll("svg.wb-vorschau rect")).toHaveLength(1);
    expect(reihen[1].querySelectorAll("svg.wb-vorschau rect")).toHaveLength(0);
    expect(t3Kacheln[1].querySelectorAll("svg.wb-vorschau rect")).toHaveLength(1);

    // Rows with whiteboards keep their "Neu".
    expect(reihen[1].querySelector(".wb-reihe-kopf > button")?.textContent).toBe("Neu");

    // Opening Mechanik folds T3 shut: one row at a time.
    await klappeAuf("Mechanik");
    expect(reihen[1].querySelectorAll(".wb-kachel")).toHaveLength(1);
    expect(reihen[0].querySelectorAll(".wb-kachel")).toHaveLength(0);

    // Search filters case-insensitively by title substring.
    const suche = dialog()!.querySelector<HTMLInputElement>('input[placeholder="Suchen"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(suche, "max");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect([...dialog()!.querySelectorAll(".wb-kachel-titel")].map((e) => e.textContent)).toEqual(["Maxwell"]);
    // While searching, „Zuletzt geöffnet“ steps aside.
    expect(dialog()!.querySelector(".wb-zuletzt")).toBeNull();

    // Escape closes the dialog.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(dialog()).toBeNull();
    expect(menueKnopf().getAttribute("aria-expanded")).toBe("false");
  });

  it("shows whiteboards without a Cortex as a row 'Ohne Cortex', where Neu makes one without (F16, B5)", async () => {
    liste = [...liste, { id: "B9", titel: "Kurze Frage", cortex: "", zuletzt: "" }];
    await oeffneUebersicht();
    await ladeUebersicht("Ohne Cortex", 1);
    const reihe = [...dialog()!.querySelectorAll(".wb-reihe")].at(-1)!;
    expect(reiheName(reihe)).toBe("Ohne Cortex");
    expect(reihe.textContent).toContain("Kurze Frage");
    // Feedback 1. 12.: „just draw or ask something“, without a Cortex.
    const neu = [...reihe.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Neu")!;
    await act(async () => neu.click());
    expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "" });
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B_NEU", titel: "Whiteboard vom 14. 11. 2026" });
    expect(dialog()).toBeNull();
    // The one choice below makes one without a Cortex too.
    vi.mocked(invoke).mockClear();
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelector(".wb-neu-wahl")).not.toBeNull()));
    await act(async () => waehleNeu("Ohne Cortex"));
    expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "" });
  });

  it("deletes a whiteboard only after asking, and closes it when it was open (feedback 1. 12., B5)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    await oeffneUebersicht();
    await ladeUebersicht(null, 2);
    // Asked first; „Behalten“ keeps it.
    await act(async () => knopf("Whiteboard „Maxwell“ löschen").click());
    expect(dialog()!.textContent).toContain("Whiteboard „Maxwell“ löschen?");
    await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Behalten")!.click());
    expect(invoke).not.toHaveBeenCalledWith("whiteboard_loeschen", expect.anything());
    // The open one: gone from the list and from the page.
    await act(async () => knopf("Whiteboard „Gauß Gesetz“ löschen").click());
    await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Löschen")!.click());
    expect(invoke).toHaveBeenCalledWith("whiteboard_loeschen", { id: "B1" });
    await act(() => vi.waitFor(() => expect(dialog()!.textContent).not.toContain("Gauß Gesetz")));
    expect(tutorBrett.zustand()).toBeNull();
    expect(frischSpy).toHaveBeenCalled();
    // Refused: said, and nothing else changes.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B3", titel: "Maxwell" }));
    await klappeAuf("Mechanik");
    await act(async () => knopf("Whiteboard „Lorentz“ löschen").click());
    await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Löschen")!.click());
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain("gesperrt");
    expect(tutorBrett.zustand()?.brett).toBe("B3");
  });

  it("files a whiteboard from 'Ohne Cortex' into a chosen Cortex, updates the head if open, and shows errors (0.7, I6)", async () => {
    liste = [...liste, { id: "B9", titel: "Polarisation durch Reflexion", cortex: "", zuletzt: "" }];
    staende.B9 = leerStand("B9", "Polarisation durch Reflexion", []);
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B9", titel: "Polarisation durch Reflexion" }));
    await oeffneUebersicht();
    await ladeUebersicht(null, 1);

    const reihen = [...dialog()!.querySelectorAll(".wb-reihe")];
    // Other groups have no filing select; "Ohne Cortex" has one outside the tile button.
    for (const r of reihen.slice(0, -1)) {
      expect(r.querySelector("select")).toBeNull();
    }
    const ohne = reihen.at(-1)!;
    const wahl = ohne.querySelector<HTMLSelectElement>('select[aria-label="Polarisation durch Reflexion einsortieren"]')!;
    expect(wahl).not.toBeNull();
    expect(wahl.closest("button")).toBeNull();
    expect([...wahl.options].map((o) => o.textContent)).toEqual([
      "Einsortieren …",
      "Elektrodynamik",
      "Mechanik",
      "Optik",
      "T3",
    ]);

    // Selecting a Cortex invokes whiteboard_einsortieren, reloads the list, removes "Ohne Cortex",
    // and updates the open board's Cortex in the header.
    await act(async () => {
      wahl.value = "T3";
      wahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(invoke).toHaveBeenCalledWith("whiteboard_einsortieren", { id: "B9", cortex: "T3" });
    await act(() =>
      vi.waitFor(() =>
        expect([...dialog()!.querySelectorAll(".wb-reihe")].map(reiheName)).not.toContain("Ohne Cortex"),
      ),
    );
    const t3 = [...dialog()!.querySelectorAll(".wb-reihe")].find((r) => reiheName(r) === "T3")!;
    expect(t3.textContent).toContain("Polarisation durch Reflexion");
    expect(ziel.querySelector(".wb-kopf")?.textContent).toContain("T3");

    // Rejection shows the error as a sentence.
    liste = [...liste, { id: "B10", titel: "Kurz", cortex: "", zuletzt: "" }];
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = (args ?? {}) as Record<string, string>;
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "dateien_cortexe") return Object.values(baeume).flatMap((b) => (b instanceof Error ? [] : b.cortex));
      if (befehl === "dateien_vaults") return vaults;
      if (befehl === "dateien_baum") {
        const b = baeume[a.vault];
        if (b instanceof Error) throw b.message;
        return b;
      }
      if (befehl === "whiteboard_einsortieren") throw "Einen Cortex „Optik“ gibt es auf diesem Gerät nicht.";
      throw `unbekannter Befehl ${befehl}`;
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelectorAll(".wb-reihe").length).toBeGreaterThan(0)));
    await klappeAuf("Ohne Cortex");
    await act(() =>
      vi.waitFor(() => expect(dialog()?.querySelector('select[aria-label="Kurz einsortieren"]')).not.toBeNull()),
    );
    const kurzWahl = dialog()!.querySelector<HTMLSelectElement>('select[aria-label="Kurz einsortieren"]')!;
    await act(async () => {
      kurzWahl.value = "Optik";
      kurzWahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain(
      "Einen Cortex „Optik“ gibt es auf diesem Gerät nicht.",
    );
  });

  it("shows empty cortex hint when there are no cortices", async () => {
    liste = [];
    baeume = { V1: { cortex: [] }, V2: { cortex: [] } };
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()).not.toBeNull()));
    await act(() => vi.waitFor(() => expect(dialog()!.textContent).toContain("Noch kein Cortex. Schalte einen unter Einstellungen › Dateien ein.")));
  });

  it("opens a whiteboard from the pop-up, reloads chat, and handles rejection", async () => {
    await oeffneUebersicht();
    await ladeUebersicht("Mechanik", 1);

    const lorentz = [...dialog()!.querySelectorAll<HTMLButtonElement>(".wb-kachel")].find((k) => k.textContent?.includes("Lorentz"))!;
    await act(async () => lorentz.click());

    expect(invoke).toHaveBeenCalledWith("whiteboard_oeffnen", { id: "B2" });
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B2", titel: "Lorentz" });
    expect(frischSpy).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();

    // Rejection ("belegt"): message stays, tutorBrett unchanged.
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "dateien_cortexe") return Object.values(baeume).flatMap((b) => (b instanceof Error ? [] : b.cortex));
      if (befehl === "dateien_vaults") return vaults;
      if (befehl === "dateien_baum") return baeume[(args as { vault: string }).vault];
      if (befehl === "whiteboard_oeffnen") throw "belegt";
      throw `unbekannter Befehl ${befehl}`;
    });
    await oeffneUebersicht();
    await ladeUebersicht("T3", 2);
    const maxwell = [...dialog()!.querySelectorAll<HTMLButtonElement>(".wb-kachel")].find((k) => k.textContent?.includes("Maxwell"))!;
    await act(async () => maxwell.click());

    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain("belegt");
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B2", titel: "Lorentz" });
  });

  it("creates a new whiteboard from a cortex row and via the header '+' button, never opening the list (#1370)", async () => {
    // Without open board: „Leeres Whiteboard“ makes one at once in the last used Cortex (B1, T3), no list.
    await neuesBrett();
    await act(() => vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "T3" })));
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B_NEU", titel: "Whiteboard vom 14. 11. 2026" });
    expect(frischSpy).toHaveBeenCalledTimes(1);
    expect(dialog()).toBeNull();
    expect(ziel.querySelector('[role="menu"]')).toBeNull();

    // „Neues Whiteboard …“ in the list with "Optik" chosen creates in Optik, a Cortex without whiteboards (issue 1172).
    await act(async () => tutorBrett.setze(null));
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelector(".wb-neu-wahl")).not.toBeNull()));
    vi.mocked(invoke).mockClear();
    await act(async () => waehleNeu("Optik"));
    expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "Optik" });
    expect(dialog()).toBeNull();

    // With open board in T3: '+' creates directly in T3 without opening pop-up.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-kopf")?.textContent).toContain("T3")));
    vi.mocked(invoke).mockClear();
    await neuesBrett();

    expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "T3" });
    expect(dialog()).toBeNull();

    // Rejection from '+' button shows alert and keeps current board.
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "whiteboard_anlegen") throw "belegt";
      throw `unbekannter Befehl ${befehl}`;
    });
    const vorher = tutorBrett.zustand();
    await neuesBrett();
    expect(ziel.querySelector('.brett-hinweis.fehler[role="alert"]')?.textContent).toContain("belegt");
    expect(tutorBrett.zustand()).toEqual(vorher);
  });

  it("asks for a Cortex right in the menu when no board is open and none was used (#1370)", async () => {
    liste = liste.map((w) => ({ ...w, zuletzt: "" }));
    await neuesBrett();
    const wahl = () => ziel.querySelector<HTMLSelectElement>('[role="menu"] select[aria-label="Leeres Whiteboard: Fach wählen"]');
    await act(() => vi.waitFor(() => expect(wahl()).not.toBeNull()));
    expect(dialog()).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("whiteboard_anlegen", expect.anything());
    expect([...wahl()!.options].map((o) => o.textContent)).toEqual(["Fach wählen …", "Elektrodynamik", "Mechanik", "Optik", "T3", "Ohne Cortex"]);
    await act(async () => {
      wahl()!.value = "Mechanik";
      wahl()!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "Mechanik" });
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B_NEU", titel: "Whiteboard vom 14. 11. 2026" });
    expect(ziel.querySelector('[role="menu"]')).toBeNull();
    expect(dialog()).toBeNull();
  });

  it("renames on Enter, skips empty/unchanged/Esc, handles rejection, and updates name from api.bei", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    const kopf = ziel.querySelector(".wb-kopf")!;
    const nameKnopf = () => kopf.querySelector<HTMLButtonElement>('.wb-kopf-name')!;

    // Click -> input with selected name; Escape or blur without change -> no invoke, old name remains.
    await act(async () => nameKnopf().click());
    let feld = kopf.querySelector<HTMLInputElement>("input")!;
    expect(feld.value).toBe("Gauß Gesetz");
    expect(feld.selectionStart).toBe(0);
    expect(feld.selectionEnd).toBe("Gauß Gesetz".length);
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(invoke).not.toHaveBeenCalledWith("whiteboard_umbenennen", expect.anything());
    expect(nameKnopf().textContent).toBe("Gauß Gesetz");

    await act(async () => nameKnopf().click());
    feld = kopf.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      feld.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    expect(invoke).not.toHaveBeenCalledWith("whiteboard_umbenennen", expect.anything());
    expect(nameKnopf().textContent).toBe("Gauß Gesetz");

    // Empty or unchanged on Enter -> no invoke.
    for (const wert of ["Gauß Gesetz", "   "]) {
      await act(async () => nameKnopf().click());
      feld = kopf.querySelector<HTMLInputElement>("input")!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(feld, wert);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(invoke).not.toHaveBeenCalledWith("whiteboard_umbenennen", expect.anything());
      expect(nameKnopf().textContent).toBe("Gauß Gesetz");
    }

    // Valid new name on Enter -> calls whiteboard_umbenennen once, updates head and tutorBrett.
    await act(async () => nameKnopf().click());
    feld = kopf.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, "Elektrostatik");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const umbenennAufrufe = vi.mocked(invoke).mock.calls.filter(([c]) => c === "whiteboard_umbenennen");
    expect(umbenennAufrufe).toEqual([["whiteboard_umbenennen", { id: "B1", titel: "Elektrostatik" }]]);
    expect(nameKnopf().textContent).toBe("Elektrostatik");
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B1", titel: "Elektrostatik" });

    // Rejection -> .brett-hinweis.fehler, old name stays.
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "whiteboard_umbenennen") throw "Titel ungültig";
      throw `unbekannter Befehl ${befehl}`;
    });
    await act(async () => nameKnopf().click());
    feld = kopf.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, "Kaputt");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(ziel.querySelector('.brett-hinweis.fehler[role="alert"]')?.textContent).toContain("Titel ungültig");
    expect(nameKnopf().textContent).toBe("Elektrostatik");

    // Live update from api.bei (e.g. tutor renamed it to "Gauß"): head updates, other board ignored.
    await act(async () => {
      for (const l of beiLauscher) l(leerStand("ANDERES", "Fremd"));
    });
    expect(nameKnopf().textContent).toBe("Elektrostatik");
    liste = liste.map((w) => (w.id === "B1" ? { ...w, titel: "Gauß" } : w));
    await act(async () => {
      for (const l of beiLauscher) l(leerStand("B1", "Gauß"));
    });
    expect(nameKnopf().textContent).toBe("Gauß");
    // The page finds that name again after another view (test finding 14).
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B1", titel: "Gauß" });
  });

  it("shows the name the whiteboard has now when he comes back from another page (test finding 14)", async () => {
    const name = () => ziel.querySelector<HTMLButtonElement>(".wb-kopf-name")?.textContent;
    // The stage handed the board over under its first name; the tutor named it after the topic since.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Whiteboard vom 15. 11. 2026" }));
    await act(() => vi.waitFor(() => expect(name()).toBe("Gauß Gesetz")));
    // Renamed while he looks, then to Einstellungen and back: the page is built anew.
    liste = liste.map((w) => (w.id === "B1" ? { ...w, titel: "Gauß" } : w));
    await act(async () => {
      for (const l of beiLauscher) l(leerStand("B1", "Gauß"));
    });
    act(() => root.unmount());
    root = createRoot(ziel);
    // Right away, before the list has answered.
    vi.mocked(invoke).mockImplementation(() => new Promise(() => {}));
    await act(async () => root.render(<WhiteboardKopf api={api} />));
    expect(name()).toBe("Gauß");
  });

  it("clears cards and proposals of the old talk when switching or creating a whiteboard", async () => {
    frischSpy.mockRestore();
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = (args ?? {}) as Record<string, string>;
      if (befehl === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      if (befehl === "tutor_frei_frage")
        return {
          text: "Vorschlag",
          abgelehnt: false,
          kosten_usd: 0,
          warnungen: [],
          karten: [{ ziel: { art: "karten" }, warum: null, stufe: null }],
          vorhaben: [{ id: "V1", titel: "Idee", art: "eingang", vorschau: "x" }],
        };
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "dateien_cortexe") return Object.values(baeume).flatMap((b) => (b instanceof Error ? [] : b.cortex));
      if (befehl === "dateien_vaults") return vaults;
      if (befehl === "dateien_baum") {
        const b = baeume[a.vault];
        if (b instanceof Error) throw b.message;
        return b;
      }
      if (befehl === "whiteboard_oeffnen") return staende[a.id];
      if (befehl === "whiteboard_anlegen")
        return { id: "B_NEU", titel: "Whiteboard vom 14. 11. 2026", cortex: a.cortex, ordner: "bretter/B_NEU" };
      throw `unbekannter Befehl ${befehl}`;
    });

    const fuelleVorhaben = async () => {
      await freiSteuerung.lade();
      await freiSteuerung.frage("Hilf mir", { ansicht: "tutor", fach: null, blatt: null });
      expect(freiSteuerung.zustand().vorhaben).toHaveLength(1);
      expect(freiSteuerung.zustand().karten).toHaveLength(1);
    };

    // 1. Header '+' button creates in active cortex and clears old proposals/cards.
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-kopf")?.textContent).toContain("T3")));
    await fuelleVorhaben();
    await neuesBrett();
    expect(freiSteuerung.zustand().vorhaben).toEqual([]);
    expect(freiSteuerung.zustand().karten).toEqual([]);
    expect(freiSteuerung.zustand().blatt).toBeNull();
    expect(freiSteuerung.zustand().stand?.bereit).toBe(true);

    // 2. Opening a whiteboard from the pop-up clears old proposals/cards.
    await fuelleVorhaben();
    await oeffneUebersicht();
    await ladeUebersicht("Mechanik", 1);
    const lorentz = [...dialog()!.querySelectorAll<HTMLButtonElement>(".wb-kachel")].find((k) => k.textContent?.includes("Lorentz"))!;
    await act(async () => lorentz.click());
    expect(freiSteuerung.zustand().vorhaben).toEqual([]);
    expect(freiSteuerung.zustand().karten).toEqual([]);

    // 3. A new whiteboard from the overview clears old proposals/cards.
    await fuelleVorhaben();
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelectorAll(".wb-reihe").length).toBe(2)));
    await act(async () => waehleNeu("Optik"));
    expect(freiSteuerung.zustand().vorhaben).toEqual([]);
    expect(freiSteuerung.zustand().karten).toEqual([]);
  });

  it("keeps an open wb_frage for the board opened from Übersicht when freiSteuerung.frisch() runs (#3079)", async () => {
    frischSpy.mockRestore();
    const offeneFrage = {
      brett: "B2",
      frage: "F2",
      form: "kontrollfrage",
      text: "Was ist die Lorentzkraft?",
      optionen: [{ text: "q(v×B)" }, { text: "qE" }],
    };
    const alteFrage = { ...offeneFrage, brett: "B1", frage: "F1" };
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = (args ?? {}) as Record<string, string>;
      if (befehl === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "whiteboard_oeffnen") return staende[a.id];
      throw `unbekannter Befehl ${befehl}`;
    });

    try {
      // Simulate BrettFenster resolving B2's open question synchronously as soon as tutorBrett switches to B2.
      const abmelden = tutorBrett.abonniere(() => {
        if (tutorBrett.zustand()?.brett === "B2") chat.setze({ frage: offeneFrage });
      });
      try {
        await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
        chat.setze({ frage: alteFrage });
        await oeffneUebersicht();
        await ladeUebersicht("Mechanik", 1);
        const lorentz = [...dialog()!.querySelectorAll<HTMLButtonElement>(".wb-kachel")].find((k) => k.textContent?.includes("Lorentz"))!;
        await act(async () => lorentz.click());
        expect(tutorBrett.zustand()?.brett).toBe("B2");
        expect(chat.zustand().frage).toEqual(offeneFrage);
      } finally {
        abmelden();
      }
    } finally {
      chat.setze({ frage: null });
    }
  });

  it("wraps cortex and title in .wb-kopf-titelgruppe without clipping the '+' menu (#1711, #1723)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-kopf-cortex")?.textContent).toBe("T3")));

    const gruppe = ziel.querySelector(".wb-kopf-titelgruppe")!;
    expect(gruppe).not.toBeNull();
    expect(gruppe.querySelector(".wb-kopf-cortex")?.getAttribute("title")).toBe("T3");
    expect(gruppe.querySelector(".wb-kopf-name")?.getAttribute("title")).toBe("Gauß Gesetz: umbenennen");

    await act(async () => knopf("Neu oder öffnen").click());
    const menue = ziel.querySelector(".wb-kopf-menue")!;
    expect(menue).not.toBeNull();
    expect(gruppe.contains(menue)).toBe(false);
  });

  it("wraps inline delete confirmation onto its own full row without squishing board title or date (#1735)", async () => {
    const css = readFileSync(resolve(__dirname, "einsortieren.css"), "utf8");
    expect(css).toMatch(/\.wb-uebersicht\s+\.wb-kachel-gruppe:has\(\.wb-loeschen\)\s+\.wb-kachel\s*\{[^}]*flex:\s*1\s+1\s+auto;/s);
    expect(css).toMatch(/\.wb-loeschen\s*\{[^}]*flex:\s*1\s+0\s+100%;/s);

    await oeffneUebersicht();
    await ladeUebersicht("T3", 2);
    await act(async () => knopf("Whiteboard „Gauß Gesetz“ löschen").click());
    const gruppe = dialog()!.querySelector(".wb-kachel-gruppe:has(.wb-loeschen)")!;
    expect(gruppe.querySelector(".wb-kachel-titel")?.textContent).toBe("Gauß Gesetz");
    expect(gruppe.querySelector(".wb-kachel-datum")?.textContent).toBe("14. 11. 2026");
    expect(gruppe.querySelector(".wb-loeschen")?.textContent).toContain("Whiteboard „Gauß Gesetz“ löschen?");
  });

  it("reloads whiteboard previews when an earlier in-flight read was canceled by switching Cortex", async () => {
    let loeseB1!: (s: BrettStand) => void;
    let ersterB1 = true;
    lesenSpy.mockImplementation((id: string) => {
      if (id === "B1" && ersterB1) {
        ersterB1 = false;
        return new Promise<BrettStand>((r) => {
          loeseB1 = r;
        });
      }
      return Promise.resolve(staende[id]);
    });

    await oeffneUebersicht();
    await klappeAuf("T3");
    // Switch away before the first B1 read settles, triggering effect cleanup (`aus = true`).
    await klappeAuf("Mechanik");
    await act(async () => loeseB1(staende.B1));

    // Returning to T3 must retry B1 and render its SVG preview.
    await klappeAuf("T3");
    await act(() =>
      vi.waitFor(() => {
        const b1 = [...dialog()!.querySelectorAll(".wb-kachel")].find((k) => k.textContent?.includes("Gauß Gesetz"));
        expect(b1?.querySelectorAll(".wb-vorschau rect").length).toBe(1);
      }),
    );
  });

  it("opens Meine Whiteboards via dateien_cortexe without scanning dateien_baum and renders list before cortices settle (#2382)", async () => {
    let loeseCortexe!: (c: string[]) => void;
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "whiteboards_liste") return liste;
      if (befehl === "dateien_cortexe")
        return new Promise<string[]>((r) => {
          loeseCortexe = r;
        });
      throw `unerwarteter Befehl ${befehl}`;
    });

    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelectorAll(".wb-reihe").length).toBeGreaterThan(0)));
    expect(invoke).toHaveBeenCalledWith("dateien_cortexe");
    expect(invoke).not.toHaveBeenCalledWith("dateien_baum", expect.anything());
    expect(dialog()!.textContent).not.toContain("Noch kein Cortex.");

    await act(async () => loeseCortexe(["Optik", "T3"]));
    const wahl = dialog()!.querySelector<HTMLSelectElement>('select[aria-label="Neues Whiteboard: Fach wählen"]')!;
    expect([...wahl.options].map((o) => o.textContent)).toContain("Optik");
  });

  it("offers Ohne Cortex without NUL-byte value and a direct button to create one even without existing Ohne Cortex boards (#2413)", async () => {
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelector(".wb-neu-wahl")).not.toBeNull()));

    const wahl = dialog()!.querySelector<HTMLSelectElement>('select.wb-neu-wahl')!;
    const ohneOpt = [...wahl.options].find((o) => o.textContent === "Ohne Cortex")!;
    expect(ohneOpt).toBeDefined();
    expect(ohneOpt.value).not.toBe("");
    expect(ohneOpt.value).not.toContain("\u0000");

    // Direct button works even when no "Ohne Cortex" row exists yet.
    const direkt = dialog()!.querySelector<HTMLButtonElement>(".wb-neu-ohne")!;
    expect(direkt).not.toBeNull();
    expect(direkt.textContent?.trim()).toBe("Leeres Whiteboard ohne Cortex erstellen");
    await act(async () => direkt.click());
    expect(invoke).toHaveBeenCalledWith("whiteboard_anlegen", { cortex: "" });
    expect(dialog()).toBeNull();
  });

  it("shows cortex filter pills with dynamic counts, filters by cortex and live search over title/cortex/date (#2812, #2843)", async () => {
    liste = [...liste, { id: "B9", titel: "Skizze frei", cortex: "", zuletzt: "" }];
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelectorAll('[data-testid="whiteboards-filter"] .auswahl button').length).toBe(4)));

    const pills = () => [...dialog()!.querySelectorAll<HTMLButtonElement>('[data-testid="whiteboards-filter"] .auswahl button')];
    const pillTexte = () => pills().map((b) => [b.textContent?.trim(), b.getAttribute("aria-pressed")]);
    expect(pillTexte()).toEqual([
      ["Alle4", "true"],
      ["T32", "false"],
      ["Mechanik1", "false"],
      ["Ohne Cortex1", "false"],
    ]);

    // Clicking a cortex pill filters rows, expands matching boards, and hides „Zuletzt geöffnet“.
    await act(async () => pills()[2].click());
    expect(pillTexte()).toEqual([
      ["Alle4", "false"],
      ["T32", "false"],
      ["Mechanik1", "true"],
      ["Ohne Cortex1", "false"],
    ]);
    expect([...dialog()!.querySelectorAll(".wb-reihe")].map(reiheName)).toEqual(["Mechanik"]);
    expect([...dialog()!.querySelectorAll(".wb-kachel-titel")].map((e) => e.textContent)).toEqual(["Lorentz"]);
    expect(dialog()!.querySelector(".wb-zuletzt")).toBeNull();

    // Live search combines with active cortex pill and updates pill counts dynamically.
    const suche = dialog()!.querySelector<HTMLInputElement>('[data-testid="whiteboards-suche"]')!;
    const setSuche = async (wert: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(suche, wert);
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await setSuche("max");
    // "max" matches Maxwell (T3), so Mechanik has 0 hits -> FilterLeerZustand with reset button.
    expect(pillTexte()).toEqual([
      ["Alle1", "false"],
      ["T31", "false"],
      ["Mechanik0", "true"],
      ["Ohne Cortex0", "false"],
    ]);
    const leer = dialog()!.querySelector<HTMLElement>('[data-testid="whiteboards-filter-leer"][role="status"]')!;
    expect(leer).not.toBeNull();
    expect(leer.textContent).toContain("Keine Whiteboards für „max“ unter „Mechanik“.");

    // Switching to T3 pill reveals Maxwell immediately.
    await act(async () => pills()[1].click());
    expect([...dialog()!.querySelectorAll(".wb-kachel-titel")].map((e) => e.textContent)).toEqual(["Maxwell"]);

    // Search also matches cortex name and formatted date case-insensitively.
    await act(async () => pills()[0].click());
    await setSuche("14. 11. 2026");
    expect([...dialog()!.querySelectorAll(".wb-kachel-titel")].map((e) => e.textContent)).toEqual(["Gauß Gesetz"]);

    await setSuche("ohne cortex");
    expect([...dialog()!.querySelectorAll(".wb-kachel-titel")].map((e) => e.textContent)).toEqual(["Skizze frei"]);
  });

  it("focuses search on open, clears via × with focus return and Esc only when non-empty, and resets empty state (#2812, #2843)", async () => {
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="whiteboards-suche"]')).not.toBeNull()));

    const suche = dialog()!.querySelector<HTMLInputElement>('[data-testid="whiteboards-suche"]')!;
    // Opening the dialog focuses the search input once the list is ready.
    expect(document.activeElement).toBe(suche);

    const setSuche = async (wert: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(suche, wert);
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    // Empty search: no × button.
    expect(dialog()!.querySelector('[data-testid="whiteboards-suche-leeren"]')).toBeNull();

    // Non-empty search: × button has aria-label, clears input and returns focus.
    await setSuche("Lorentz");
    const leeren = dialog()!.querySelector<HTMLButtonElement>('[data-testid="whiteboards-suche-leeren"]')!;
    expect(leeren).not.toBeNull();
    expect(leeren.getAttribute("aria-label")).toBe("Suche leeren");
    await act(async () => leeren.click());
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(dialog()!.querySelector('[data-testid="whiteboards-suche-leeren"]')).toBeNull();

    // Empty state reset button clears both cortex filter and search and returns focus.
    const mechanikPill = dialog()!.querySelector<HTMLButtonElement>('[data-testid="whiteboards-filter-Mechanik"]')!;
    await act(async () => mechanikPill.click());
    await setSuche("gibt-es-nicht");
    const reset = dialog()!.querySelector<HTMLButtonElement>('[data-testid="whiteboards-filter-reset"]')!;
    expect(reset.textContent?.trim()).toBe("Filter zurücksetzen");
    await act(async () => reset.click());
    expect(suche.value).toBe("");
    expect(dialog()!.querySelector<HTMLButtonElement>('[data-testid="whiteboards-filter-__alle__"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(suche);
    expect(dialog()!.querySelector('[data-testid="whiteboards-filter-leer"]')).toBeNull();

    // Esc on filled search input clears search without closing the dialog.
    await setSuche("max");
    suche.focus();
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(dialog()).not.toBeNull();
    expect(suche.value).toBe("");

    // Second Esc on now-empty search input closes the dialog.
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(dialog()).toBeNull();
  });

  it("hides filter bar and search input when there are no whiteboards at all (#2812, #2843)", async () => {
    liste = [];
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelector(".wb-neu-leiste")).not.toBeNull()));
    expect(dialog()!.querySelector('[data-testid="whiteboards-filter"]')).toBeNull();
    expect(dialog()!.querySelector('[data-testid="whiteboards-suche"]')).toBeNull();
    expect(dialog()!.querySelector(".filter-leiste")).toBeNull();
  });

  it.each([
    ["title ä without dots", "dampfung", "Dämpfung"],
    ["title ä with umlaut", "Dämpfung", "Dämpfung"],
    ["title ä decomposed", "Dämpfung".normalize("NFD"), "Dämpfung"],
    ["title ö without dots", "stromung", "Strömung"],
    ["title ü without dots", "ubung", "Übungsblatt 3"],
    ["title ß as ss", "gauss", "Gauß Gesetz"],
    ["title ß with ß", "Gauß", "Gauß Gesetz"],
    ["cortex ä without dots", "warme", "Übungsblatt 3"],
    ["cortex stored decomposed, typed with umlaut", "Körper", "Strömung"],
    ["cortex ß as ss", "masstheorie", "Dämpfung"],
  ])("finds umlauts and ß in %s: %s (#2852)", async (_wo, wert, erwartet) => {
    liste = [
      { id: "U1", titel: "Dämpfung", cortex: "Maßtheorie", zuletzt: "2026-11-15T10:00:00Z" },
      { id: "U2", titel: "Strömung", cortex: "Körper".normalize("NFD"), zuletzt: "2026-11-14T10:00:00Z" },
      { id: "U3", titel: "Übungsblatt 3", cortex: "Wärmelehre", zuletzt: "2026-11-13T10:00:00Z" },
      { id: "U4", titel: "Gauß Gesetz", cortex: "T3", zuletzt: "2026-11-12T10:00:00Z" },
    ];
    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="whiteboards-suche"]')).not.toBeNull()));

    const suche = dialog()!.querySelector<HTMLInputElement>('[data-testid="whiteboards-suche"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(suche, wert);
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect([...dialog()!.querySelectorAll(".wb-kachel-titel")].map((e) => e.textContent)).toEqual([erwartet]);
  });

  it("ignores Enter and Escape during IME in inline rename and stops Escape propagation (#2898)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-kopf-name")).not.toBeNull()));
    await act(async () => ziel.querySelector<HTMLButtonElement>(".wb-kopf-name")!.click());

    const feld = ziel.querySelector<HTMLInputElement>(".wb-kopf-feld")!;
    expect(feld).not.toBeNull();
    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      const imeEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      await act(async () => {
        feld.dispatchEvent(imeEsc);
      });
      expect(ziel.querySelector(".wb-kopf-feld")).not.toBeNull();
      expect(imeEsc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      const ime229Esc = new KeyboardEvent("keydown", {
        key: "Escape",
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        feld.dispatchEvent(ime229Esc);
      });
      expect(ziel.querySelector(".wb-kopf-feld")).not.toBeNull();
      expect(ime229Esc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
      });
      expect(ziel.querySelector(".wb-kopf-feld")).not.toBeNull();

      windowEsc.mockClear();
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        feld.dispatchEvent(esc);
      });
      expect(ziel.querySelector(".wb-kopf-feld")).toBeNull();
      expect(esc.defaultPrevented).toBe(true);
      expect(windowEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
  });

  it("ignores Escape during IME in '+' menu and prevents propagation on regular Escape (#2898)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }));
    await act(async () => knopf("Neu oder öffnen").click());
    expect(ziel.querySelector(".wb-kopf-menue")).not.toBeNull();

    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      const imeEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      await act(async () => {
        document.dispatchEvent(imeEsc);
      });
      expect(ziel.querySelector(".wb-kopf-menue")).not.toBeNull();
      expect(imeEsc.defaultPrevented).toBe(false);

      const ime229Esc = new KeyboardEvent("keydown", {
        key: "Escape",
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        document.dispatchEvent(ime229Esc);
      });
      expect(ziel.querySelector(".wb-kopf-menue")).not.toBeNull();
      expect(ime229Esc.defaultPrevented).toBe(false);

      windowEsc.mockClear();
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        document.dispatchEvent(esc);
      });
      expect(ziel.querySelector(".wb-kopf-menue")).toBeNull();
      expect(esc.defaultPrevented).toBe(true);
      expect(windowEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
  });

  it("halts playback and clears arbeitsort when deleting the open board in Uebersicht, and keeps active board when deleting another (#3160)", async () => {
    arbeitsort.loesche();
    arbeitsort.aktualisiere({
      ansicht: "tutor",
      whiteboard: { id: "B1", x: 12, y: 24, k: 1.2 },
      lektion: { id: "B1", schritt: 3, modus: "lektion", titel: "Gauß Gesetz" },
    });
    arbeitsort.sofortSpeichern();
    expect(arbeitsort.lese()?.lektion?.id).toBe("B1");
    starteBrett("B1");
    starteBrett("B3");
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }, { ablauf: "lektion", cortex: "T3" }));

    await oeffneUebersicht();
    await ladeUebersicht(null, 2);

    // Deleting a non-open board (B3) halts B3, leaves B1 open and arbeitsort/freiSteuerung untouched.
    await act(async () => knopf("Whiteboard „Maxwell“ löschen").click());
    await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Löschen")!.click());
    await act(() => vi.waitFor(() => expect(dialog()!.textContent).not.toContain("Maxwell")));
    expect(istBrettGestoppt("B3")).toBe(true);
    expect(istBrettGestoppt("B1")).toBe(false);
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B1", titel: "Gauß Gesetz" });
    expect(tutorBrett.meta()).toEqual({ ablauf: "lektion", cortex: "T3" });
    expect(arbeitsort.lese()?.whiteboard?.id).toBe("B1");
    expect(arbeitsort.lese()?.lektion?.id).toBe("B1");
    expect(frischSpy).not.toHaveBeenCalled();

    // Deleting the open board (B1) halts B1 and clears tutorBrett, arbeitsort, and freiSteuerung.
    await act(async () => knopf("Whiteboard „Gauß Gesetz“ löschen").click());
    await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Löschen")!.click());
    await act(() => vi.waitFor(() => expect(dialog()!.textContent).not.toContain("Gauß Gesetz")));
    expect(istBrettGestoppt("B1")).toBe(true);
    expect(tutorBrett.zustand()).toBeNull();
    expect(arbeitsort.lese()?.whiteboard).toBeNull();
    expect(arbeitsort.lese()?.lektion).toBeNull();
    expect(frischSpy).toHaveBeenCalledTimes(1);
    arbeitsort.loesche();
  });

  it("preserves tutorBrett meta when renaming the open board in WhiteboardKopf and on api.bei updates (#3160)", async () => {
    await act(async () => tutorBrett.setze({ art: "brett", brett: "B1", titel: "Gauß Gesetz" }, { ablauf: "lektion", cortex: "T3" }));
    const kopf = ziel.querySelector(".wb-kopf")!;
    const nameKnopf = () => kopf.querySelector<HTMLButtonElement>(".wb-kopf-name")!;

    await act(async () => nameKnopf().click());
    const feld = kopf.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "Elektrostatik");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B1", titel: "Elektrostatik" });
    expect(tutorBrett.meta()).toEqual({ ablauf: "lektion", cortex: "T3" });

    // Live title update via api.bei must also preserve meta.
    liste = liste.map((w) => (w.id === "B1" ? { ...w, titel: "Gauß Neu" } : w));
    await act(async () => {
      for (const l of beiLauscher) l(leerStand("B1", "Gauß Neu"));
    });
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B1", titel: "Gauß Neu" });
    expect(tutorBrett.meta()).toEqual({ ablauf: "lektion", cortex: "T3" });
  });

  it("throttles preview reads to max 4 concurrent calls with 150 ms search debounce and fast input (< 50 ms) for 30 whiteboards", async () => {
    liste = Array.from({ length: 30 }, (_, i) => ({
      id: `W${i + 1}`,
      titel: `Vektor ${i + 1}`,
      cortex: "T3",
      zuletzt: "",
    }));
    staende = Object.fromEntries(
      liste.map((w, i) => [
        w.id,
        leerStand(w.id, w.titel, [{ art: "kasten", id: `k${i}`, x: 0, y: 0, b: 20, h: 10, wer: "tutor" }]),
      ]),
    );

    let aktiv = 0;
    let maxAktiv = 0;
    const wartend: Array<() => void> = [];
    lesenSpy.mockImplementation(
      (id: string) =>
        new Promise<BrettStand>((resolve) => {
          aktiv += 1;
          if (aktiv > maxAktiv) maxAktiv = aktiv;
          wartend.push(() => {
            aktiv -= 1;
            resolve(staende[id]);
          });
        }),
    );

    await oeffneUebersicht();
    await act(() => vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="whiteboards-suche"]')).not.toBeNull()));
    // No open board means T3 starts collapsed, so no preview reads have started yet.
    expect(lesenSpy).not.toHaveBeenCalled();

    const suche = dialog()!.querySelector<HTMLInputElement>('[data-testid="whiteboards-suche"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      for (const eingabe of ["v", "ve", "vek", "vektor"]) {
        const start = performance.now();
        await act(async () => {
          setter.call(suche, eingabe);
          suche.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(performance.now() - start).toBeLessThan(50);
        // Typing faster than 150 ms must not fire preview reads yet.
        await act(async () => {
          vi.advanceTimersByTime(40);
        });
        expect(lesenSpy).not.toHaveBeenCalled();
      }

      // All 30 tiles are already filtered and shown immediately while typing.
      expect(dialog()!.querySelectorAll(".wb-kachel")).toHaveLength(30);

      // After the remaining 110 ms (total 150 ms since last keystroke), at most 4 reads start.
      await act(async () => {
        vi.advanceTimersByTime(110);
      });
      expect(aktiv).toBe(4);
      expect(maxAktiv).toBe(4);
      expect(lesenSpy).toHaveBeenCalledTimes(4);

      // Drain all 30 reads wave by wave and verify concurrency never exceeds 4.
      while (wartend.length > 0) {
        const welle = wartend.splice(0, wartend.length);
        await act(async () => {
          for (const fertig of welle) fertig();
          await Promise.resolve();
        });
        expect(maxAktiv).toBeLessThanOrEqual(4);
      }

      expect(maxAktiv).toBe(4);
      expect(lesenSpy).toHaveBeenCalledTimes(30);
      expect(dialog()!.querySelectorAll(".wb-kachel svg.wb-vorschau rect")).toHaveLength(30);
    } finally {
      vi.useRealTimers();
    }
  });
});
