// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { DATEIEN_GEAENDERT } from "../explorer/api";
import { leereDateienCache } from "./flaeche";
import { BrettFlaeche } from "./BrettFlaeche";
import { freierStreifen, menuePlatz } from "./FlaechenMenue";
import { werkzeug } from "./werkzeug";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

// The right-click menu and groups (0.8.9, A6; docs/nachbau/obsidian-canvas.md, Teile 6 und 7).

const befehl = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: befehl, isTauri: () => false }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ readText: async () => "Aus der Ablage", readImage: async () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const A: BrettLiegend = { art: "text", id: "A", text: "eins", wer: "ich", x: 10, y: 10 };
const B: BrettLiegend = { art: "text", id: "B", text: "zwei", wer: "ich", x: 100, y: 10 };
const G = { art: "gruppe", id: "G", titel: "Optik", x: 0, y: 0, b: 60, h: 40, wer: "ich" } as unknown as BrettLiegend;
const STAND: BrettStand = { ...BEISPIEL, cortex: "T3", elemente: [A, B], verbindungen: [], schritte: [], fremde: [] };

// The test DOM has no layout: a tile measures its style's size (300 × 200 px without one) at its style's place.
const zahl = (n: HTMLElement, k: "left" | "top" | "width" | "height") => parseFloat(n.style[k]) || 0;
const masse = {
  offsetLeft: (n: HTMLElement) => zahl(n, "left"),
  offsetTop: (n: HTMLElement) => zahl(n, "top"),
  offsetWidth: (n: HTMLElement) => zahl(n, "width") || 300,
  offsetHeight: (n: HTMLElement) => zahl(n, "height") || 200,
};
const alt = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);

describe("Rechtsklick auf die Fläche und Gruppen", () => {
  let box: HTMLDivElement;
  let root: Root;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);
  const zeige = (stand: BrettStand) => act(async () => root.render(<BrettFlaeche stand={stand} aendern={aendern} />));
  beforeEach(async () => {
    for (const [k, f] of Object.entries(masse)) Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    aendern.mockClear();
    befehl.mockReset();
    befehl.mockImplementation(async () => null);
    leereDateienCache();
    werkzeug.leere();
    werkzeug.setze("schieben");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await zeige(STAND);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    for (const [k, d] of alt) {
      if (d) Object.defineProperty(HTMLElement.prototype, k, d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    }
  });
  const raum = () => box.querySelector<HTMLElement>(".brett-raum")!;
  const stueck = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const zoom = () => Number(/scale\(([^)]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)![1]);
  const rechts = (ziel: Element) => act(async () => void ziel.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 60 })));
  const klick = (ziel: Element, typ = "click") => act(async () => void ziel.dispatchEvent(new MouseEvent(typ, { bubbles: true })));
  const zeile = (name: string) => [...box.querySelectorAll<HTMLButtonElement>(".flaechen-menue [role^='menuitem']")].find((z) => z.textContent === name)!;
  const taste = (key: string) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
  const zeiger = async (ziel: Element, typ: string, x: number, y = 0, shiftKey = false) => {
    const treffer = vi.spyOn(document, "elementFromPoint").mockReturnValue(ziel);
    try {
      await act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y, shiftKey })));
    } finally {
      treffer.mockRestore();
    }
  };

  it("opens three groups split by lines at the pointer, each row with a symbol, keys and Esc", async () => {
    await rechts(raum());
    const menue = box.querySelector<HTMLElement>(".flaechen-menue")!;
    expect(menue.style.left).toBe("50px");
    expect([...menue.querySelectorAll("[role=group]")].map((g) => g.getAttribute("aria-label"))).toEqual(["Hinzufügen", "Starten", "Bearbeiten", "Ansicht"]);
    expect(menue.querySelectorAll("[role=separator]")).toHaveLength(3);
    const zeilen = [...menue.querySelectorAll("[role^='menuitem']")];
    expect(zeilen.map((z) => z.textContent)).toEqual([
      "Text einfügen", "Formel einfügen", "Karte hinzufügen", "Datei einfügen", "Bild / Whiteboard hinzufügen", "Webseite / Link", "Gruppe erstellen",
      "Lektion erstellen", "Übung erstellen",
      "Rückgängig", "Einfügen", "Am Raster ausrichten", "An Objekten ausrichten", "Überlappen erlauben", "Schreib-Coach", "Nur Leseansicht",
    ]);
    expect(zeilen.every((z) => z.querySelector("svg"))).toBe(true);
    expect(box.textContent).toContain("Webseite / Link");
    // Nothing to take back yet: "Rückgängig" is skipped by the arrow keys.
    expect(zeile("Rückgängig").disabled).toBe(true);
    expect(document.activeElement).toBe(zeile("Text einfügen"));
    await taste("ArrowUp");
    expect(document.activeElement).toBe(zeile("Nur Leseansicht"));
    await taste("ArrowDown");
    expect(document.activeElement).toBe(zeile("Text einfügen"));
    await taste("Escape");
    expect(box.querySelector(".flaechen-menue")).toBeNull();
    await rechts(raum());
    await act(async () => void raum().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    expect(box.querySelector(".flaechen-menue")).toBeNull();
  });

  it("lays a new card from the menu, and a double click on the plane lays none (test point 6, KD1)", async () => {
    befehl.mockImplementation(async (b) => (b === "brett_karte_anlegen" ? { kachel: "NEU", datei: "DATEI" } : null));
    const geaendert = vi.fn();
    window.addEventListener(DATEIEN_GEAENDERT, geaendert);
    try {
      await rechts(raum());
      await klick(zeile("Karte hinzufügen"));
      expect(befehl).toHaveBeenCalledWith("brett_karte_anlegen", { id: STAND.id, x: expect.any(Number), y: expect.any(Number), kachel: expect.any(String), von: undefined });
      await vi.waitFor(() => expect(geaendert).toHaveBeenCalledTimes(1));
      const kachel = (befehl.mock.calls.find(([b]) => b === "brett_karte_anlegen")![1] as { kachel: string }).kachel;
      await act(async () => werkzeug.zurueck(STAND.id, aendern));
      expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: kachel });
      befehl.mockClear();
      await klick(raum(), "dblclick");
      expect(befehl.mock.calls.map(([b]) => b)).not.toContain("brett_karte_anlegen");
      expect(box.querySelector(".brett-eigen")).toBeNull();
    } finally {
      window.removeEventListener(DATEIEN_GEAENDERT, geaendert);
    }
  });

  it("draws a new card before the core answered, and takes it back with the error when saving fails (#2439)", async () => {
    let antwort!: { ok: (k: unknown) => void; nein: (f: unknown) => void };
    befehl.mockImplementation((b) =>
      b === "brett_karte_anlegen" ? new Promise((ok, nein) => (antwort = { ok, nein })) : Promise.resolve(null));
    await rechts(raum());
    await klick(zeile("Karte hinzufügen"));
    const { kachel } = befehl.mock.calls.find(([b]) => b === "brett_karte_anlegen")![1] as { kachel: string };
    // Visible in the same frame, before the core laid it (placeholder while the lazy tile chunk loads, then .brett-notiz).
    expect(stueck(kachel)?.matches(".brett-notiz, .brett-kachel-notiz")).toBe(true);
    await act(async () => antwort.nein("Die Platte ist voll."));
    expect(box.querySelector(`[data-id="${kachel}"]`)).toBeNull();
    expect(box.querySelector("[role=alert]")?.textContent).toContain("Die Platte ist voll.");
    expect(werkzeug.tiefe(STAND.id)).toBe(0);
  });

  it("draws a tile laid via brett_lege immediately and rolls it back with the error when saving fails (#2439)", async () => {
    let antwort!: { ok: (s: BrettStand) => void; nein: (f: unknown) => void };
    aendern.mockImplementationOnce(() => new Promise<BrettStand>((ok, nein) => (antwort = { ok, nein })));
    await rechts(raum());
    await klick(zeile("Gruppe erstellen"));
    const ev = aendern.mock.calls[0][0] as { element: { id: string } };
    expect(stueck(ev.element.id)).not.toBeNull();
    await act(async () => antwort.nein("Speichern fehlgeschlagen."));
    expect(box.querySelector(`[data-id="${ev.element.id}"]`)).toBeNull();
    expect(box.querySelector("[role=alert]")?.textContent).toContain("Speichern fehlgeschlagen.");
    expect(werkzeug.tiefe(STAND.id)).toBe(0);
  });

  it("keeps the drawn card until the state the core sends has it (#2439)", async () => {
    let antwort!: (k: unknown) => void;
    befehl.mockImplementation((b) => (b === "brett_karte_anlegen" ? new Promise((ok) => (antwort = ok)) : Promise.resolve(null)));
    await rechts(raum());
    await klick(zeile("Karte hinzufügen"));
    const { kachel, x, y } = befehl.mock.calls.find(([b]) => b === "brett_karte_anlegen")![1] as { kachel: string; x: number; y: number };
    await act(async () => antwort({ kachel, datei: "DATEI" }));
    expect(stueck(kachel)).not.toBeNull();
    const gelegt = { art: "notiz", id: kachel, ziel: "DATEI", x, y, b: 26, h: 14, wer: "ich" } as BrettLiegend;
    await zeige({ ...STAND, elemente: [A, B, gelegt] });
    expect(box.querySelectorAll(`[data-id="${kachel}"]`)).toHaveLength(1);
  });

  it("removes an optimistic card on undo (menu and Ctrl+Z) before a new BrettStand arrives (#2439)", async () => {
    befehl.mockImplementation(async (b, a) =>
      b === "brett_karte_anlegen" ? { kachel: (a as { kachel: string }).kachel, datei: "DATEI" } : null);

    // 1) Undo via right-click menu ("Rückgängig") before any updated BrettStand arrives.
    await rechts(raum());
    await klick(zeile("Karte hinzufügen"));
    const kachel1 = (befehl.mock.calls.find(([b]) => b === "brett_karte_anlegen")![1] as { kachel: string }).kachel;
    expect(stueck(kachel1)).not.toBeNull();
    await rechts(raum());
    await klick(zeile("Rückgängig"));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_weg", wer: "ich", id: kachel1 });
    expect(box.querySelector(`[data-id="${kachel1}"]`)).toBeNull();
    // Subsequent watcher BrettStand without the deleted card must not resurrect it.
    await zeige({ ...STAND, elemente: [A, B] });
    expect(box.querySelector(`[data-id="${kachel1}"]`)).toBeNull();

    // 2) Undo via Ctrl+Z before any updated BrettStand arrives.
    befehl.mockClear();
    await rechts(raum());
    await klick(zeile("Karte hinzufügen"));
    const kachel2 = (befehl.mock.calls.find(([b]) => b === "brett_karte_anlegen")![1] as { kachel: string }).kachel;
    expect(stueck(kachel2)).not.toBeNull();
    await act(async () => void raum().dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_weg", wer: "ich", id: kachel2 });
    expect(box.querySelector(`[data-id="${kachel2}"]`)).toBeNull();

    // 3) Rejected undo keeps the optimistic card visible and shows the error.
    befehl.mockClear();
    await rechts(raum());
    await klick(zeile("Karte hinzufügen"));
    const kachel3 = (befehl.mock.calls.find(([b]) => b === "brett_karte_anlegen")![1] as { kachel: string }).kachel;
    aendern.mockRejectedValueOnce("gesperrt");
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })));
    expect(box.querySelector(`[data-id="${kachel3}"]`)).not.toBeNull();
    expect(box.querySelector(".brett-hinweis.fehler[role=alert]")?.textContent).toContain("gesperrt");
  });

  it("lays a note or a PDF from the same folder tree as in the sidebar and caches until DATEIEN_GEAENDERT (#2415, WBB3)", async () => {
    const datei = (kennung: string, pfad: string, cortex: string | null = "T3") => ({ kennung, pfad, art: null, cortex, herkunft: null, da: true });
    befehl.mockImplementation(async (b) =>
      b === "brett_dateien"
        ? [["V", datei("N2", "T3/Optik.md")], ["V", datei("P1", "T3/Blatt.pdf")], ["V", datei("B1", "T3/Foto.png")], ["V", datei("N3", "QM/Spin.md", "QM")]]
        : null);
    const treffer = () => [...box.querySelectorAll<HTMLButtonElement>(".flaechen-menue .wb-pdf-datei")];
    const oeffne = async () => {
      await rechts(raum());
      await klick(zeile("Datei einfügen"));
    };
    await oeffne();
    await vi.waitFor(() => expect(treffer().map((t) => t.textContent)).toEqual(["T3/Blatt.pdf", "T3/Optik.md"]));
    expect(befehl).not.toHaveBeenCalledWith("dateien_baum", expect.anything());
    await klick([...box.querySelectorAll(".flaechen-menue .wb-pdf-umfang button")][1]);
    expect(treffer()).toHaveLength(3);
    const feld = box.querySelector<HTMLInputElement>(".flaechen-menue input[type=search]")!;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, "opt");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(treffer().map((t) => t.textContent)).toEqual(["T3/Optik.md"]);
    await klick(treffer()[0]);
    expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "notiz", ziel: "N2", b: 60, h: 85 }) });

    // Reopening the picker hits the in-memory cache (no second brett_dateien call).
    const gelesen = () => befehl.mock.calls.filter(([b]) => b === "brett_dateien").length;
    const vorher = gelesen();
    await oeffne();
    await vi.waitFor(() => expect(treffer()).toHaveLength(2));
    expect(gelesen()).toBe(vorher);
    await klick(treffer()[0]);
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "pdf", ziel: "P1" }) });

    // Dispatching DATEIEN_GEAENDERT invalidates the cache.
    window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
    await oeffne();
    await vi.waitFor(() => expect(gelesen()).toBe(vorher + 1));
  });

  it("stays in the part of the board the PDF leaves free in a narrow window (WBB3)", () => {
    const r = (left: number, right: number) => ({ left, right, width: right - left });
    expect(freierStreifen(r(0, 520), r(260, 520))).toEqual({ von: 0, bis: 260 });
    expect(freierStreifen(r(0, 520), r(0, 260))).toEqual({ von: 260, bis: 520 });
    // Beside the board, closed, or over nearly all of it.
    for (const leiste of [r(520, 900), undefined, r(0, 0), r(100, 520)]) expect(freierStreifen(r(0, 520), leiste)).toEqual({ von: 0, bis: 520 });
  });

  it("offers pictures and other whiteboards as media, never this one", async () => {
    befehl.mockImplementation(async (b) =>
      b === "brett_dateien" ? [["V", { kennung: "B1", pfad: "T3/feld.png", art: null, cortex: "T3", herkunft: null, da: true }]]
      : b === "whiteboards_liste" ? [{ id: "W2", titel: "Optik Übersicht", cortex: "T3", zuletzt: "" }, { id: STAND.id, titel: "Dieses", cortex: "T3", zuletzt: "" }]
      : null);
    await rechts(raum());
    await klick(zeile("Bild / Whiteboard hinzufügen"));
    const treffer = () => [...box.querySelectorAll<HTMLElement>("[role=option]")];
    await vi.waitFor(() => expect(treffer().map((t) => t.textContent)).toEqual(["feld.png", "Optik Übersicht"]));
    await klick(treffer()[1]);
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "brett", ziel: "W2" }) });
  });

  it("finds umlauts and ß in pictures and whiteboards typed plain or spelled out, and still what it found before", async () => {
    befehl.mockImplementation(async (b) =>
      b === "brett_dateien" ? ["Größe und Einheit.png", "Übung 1.png"].map((n, i) => ["V", { kennung: `B${i}`, pfad: `T3/${n}`, art: null, cortex: "T3", herkunft: null, da: true }])
      : b === "whiteboards_liste" ? ["Wärmelehre", "Aktuelles"].map((titel, i) => ({ id: `W${i}`, titel, cortex: "T3", zuletzt: "" }))
      : null);
    await rechts(raum());
    await klick(zeile("Bild / Whiteboard hinzufügen"));
    const treffer = () => [...box.querySelectorAll("[role=option]")].map((t) => t.textContent);
    const alle = ["Größe und Einheit.png", "Übung 1.png", "Wärmelehre", "Aktuelles"];
    await vi.waitFor(() => expect(treffer()).toEqual(alle));
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Bild / Whiteboard"]')!;
    const finde = async (suche: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, suche);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return treffer();
    };
    for (const s of ["Übung", "ubung", " UEBUNG 1"]) expect(await finde(s), s).toEqual([alle[1]]);
    for (const s of ["größe", "grosse", "groesse", "einheit groesse"]) expect(await finde(s), s).toEqual([alle[0]]);
    for (const s of ["warme", "waerme"]) expect(await finde(s), s).toEqual([alle[2]]);
    expect(await finde("ell")).toEqual([alle[3]]);
    expect(await finde("uebung groesse")).toEqual([]);
    expect(await finde(" ")).toEqual(alle);
    // Enter takes the first hit.
    await finde("waerme");
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "brett", ziel: "W0" }) });
  });

  it("clears the picture/whiteboard search on first Escape without closing the menu or firing window listeners, and closes on second Escape (#2887)", async () => {
    befehl.mockImplementation(async (b) =>
      b === "brett_dateien" ? [["V", { kennung: "B1", pfad: "T3/feld.png", art: null, cortex: "T3", herkunft: null, da: true }]]
      : b === "whiteboards_liste" ? [{ id: "W2", titel: "Optik Übersicht", cortex: "T3", zuletzt: "" }]
      : null);
    await rechts(raum());
    await klick(zeile("Bild / Whiteboard hinzufügen"));
    await vi.waitFor(() => expect(box.querySelectorAll("[role=option]")).toHaveLength(2));
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Bild / Whiteboard"]')!;
    const fensterEsc = vi.fn();
    window.addEventListener("keydown", fensterEsc);
    try {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "feld");
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(feld.value).toBe("feld");
      expect(box.querySelectorAll("[role=option]")).toHaveLength(1);

      // Escape during IME composition must neither clear the search nor close the menu.
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...ime })));
        expect(feld.value).toBe("feld");
        expect(box.querySelector(".flaechen-menue")).not.toBeNull();
        expect(fensterEsc).not.toHaveBeenCalled();
      }

      // 1st Escape with non-empty search clears it, keeps the menu open, and blocks window listeners.
      await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(feld.value).toBe("");
      expect(box.querySelector(".flaechen-menue")).not.toBeNull();
      expect(box.querySelectorAll("[role=option]")).toHaveLength(2);
      expect(fensterEsc).not.toHaveBeenCalled();

      // 2nd Escape with empty search closes the menu via taste().
      await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(box.querySelector(".flaechen-menue")).toBeNull();
    } finally {
      window.removeEventListener("keydown", fensterEsc);
    }
  });

  it("pastes the clipboard's text at the pointer", async () => {
    await rechts(raum());
    await klick(zeile("Einfügen"));
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "text", text: "Aus der Ablage" }) }));
  });

  it("lays an empty group from the plane, and one around two chosen tiles from their menu (test point 8)", async () => {
    await rechts(raum());
    await klick(zeile("Gruppe erstellen"));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "gruppe", titel: "Gruppe", b: 40, h: 30 }) });
    await zeiger(stueck("A"), "pointerdown", 10);
    await zeiger(stueck("A"), "pointerup", 10);
    await zeiger(stueck("B"), "pointerdown", 10, 0, true);
    await zeiger(stueck("B"), "pointerup", 10, 0, true);
    expect(box.querySelectorAll(".kachel-rahmen.gewaehlt")).toHaveLength(2);
    await rechts(stueck("B"));
    await klick(zeile("Gruppe erstellen"));
    // A at 100/100 and B at 1000/100, both 300 × 200 px: the frame holds both with room for its title.
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "gruppe", x: 8, y: 6, b: 124, h: 26 }) });
  });

  it("chooses every tile a Shift rectangle touches, takes them along when one is dragged and removes them with Delete (BR2)", async () => {
    await zeiger(raum(), "pointerdown", -5000, -5000, true);
    await zeiger(raum(), "pointermove", 50000, 50000, true);
    expect(box.querySelector("[data-testid=brett-auswahl]")).not.toBeNull();
    await zeiger(raum(), "pointerup", 50000, 50000, true);
    expect(box.querySelector("[data-testid=brett-auswahl]")).toBeNull();
    expect(box.querySelectorAll(".kachel-rahmen.gewaehlt")).toHaveLength(2);
    // Dragged by one of them, both move.
    const k = zoom();
    await zeiger(stueck("A"), "pointerdown", 0);
    await zeiger(raum(), "pointermove", 100 * k);
    await zeiger(raum(), "pointerup", 100 * k);
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(2));
    expect(aendern.mock.calls.map((c) => (c[0] as { id: string }).id).sort()).toEqual(["A", "B"]);
    aendern.mockClear();
    await act(async () => void raum().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true })));
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(2));
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([
      { art: "brett_weg", wer: "ich", id: "A" },
      { art: "brett_weg", wer: "ich", id: "B" },
    ]);
  });

  it("a Shift rectangle in empty space chooses nothing and does not move the plane (BR2)", async () => {
    const vorher = box.querySelector<HTMLElement>(".brett-welt")!.style.transform;
    await zeiger(raum(), "pointerdown", -5000, -5000, true);
    await zeiger(raum(), "pointermove", -4900, -4900, true);
    await zeiger(raum(), "pointerup", -4900, -4900, true);
    expect(box.querySelectorAll(".kachel-rahmen.gewaehlt")).toHaveLength(0);
    expect(box.querySelector<HTMLElement>(".brett-welt")!.style.transform).toBe(vorher);
  });

  it("moves a group by its title with the tiles in it, and one Rückgängig takes all back (test point 8)", async () => {
    await zeige({ ...STAND, elemente: [G, A, B] });
    const k = zoom();
    const titel = stueck("G").querySelector(".brett-gruppe-titel")!;
    expect(titel.textContent).toBe("Optik");
    await zeiger(titel, "pointerdown", 0);
    await zeiger(raum(), "pointermove", 100 * k);
    await zeiger(raum(), "pointerup", 100 * k);
    await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(2));
    expect(aendern.mock.calls.map((c) => c[0])).toEqual([
      { art: "brett_aendere", wer: "ich", id: "G", felder: { x: 10, y: 0 } },
      { art: "brett_aendere", wer: "ich", id: "A", felder: { x: 20, y: 10 } },
    ]);
    aendern.mockClear();
    await act(async () => werkzeug.zurueck(STAND.id, aendern));
    expect(aendern.mock.calls.map((c) => (c[0] as { felder: unknown }).felder)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  });

  it("renames a group by a double click on its title, colors it and removes it without its tiles", async () => {
    await zeige({ ...STAND, elemente: [G, A] });
    await klick(stueck("G").querySelector(".brett-gruppe-titel")!, "dblclick");
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Titel der Gruppe"]')!;
    expect(feld.value).toBe("Optik");
    feld.value = "Wellenoptik";
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "G", felder: { titel: "Wellenoptik" } });
    const titel = stueck("G").querySelector(".brett-gruppe-titel")!;
    await zeiger(titel, "pointerdown", 0);
    await zeiger(titel, "pointerup", 0);
    await klick(box.querySelector('[aria-label="Kachel"] [aria-label="Farbe"]')!);
    await klick(box.querySelector('[aria-label="Farbe der Kachel"] [aria-label="Grün"]')!);
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "G", felder: { farbe: "gruen" } });
    await zeige({ ...STAND, elemente: [{ ...G, farbe: "gruen" } as BrettLiegend, A] });
    expect(stueck("G").classList.contains("gefaerbt")).toBe(true);
    await klick(box.querySelector('[aria-label="Kachel"] [aria-label="Entfernen"]')!);
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_weg", wer: "ich", id: "G" });
  });

  it("snaps a moved tile to the grid when he switches it on", async () => {
    await rechts(raum());
    await klick(zeile("Am Raster ausrichten"));
    await rechts(raum());
    expect(zeile("Am Raster ausrichten").getAttribute("aria-checked")).toBe("true");
    await taste("Escape");
    const k = zoom();
    await zeiger(stueck("A"), "pointerdown", 0);
    await zeiger(raum(), "pointermove", 53 * k);
    await zeiger(raum(), "pointerup", 53 * k);
    // A lies at 100/100 px; 153 snaps to the dot at 160, 100 to 120.
    expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "A", felder: { x: 16, y: 12 } });
  });

  it("neither moves nor writes in the read-only view", async () => {
    await rechts(raum());
    await klick(zeile("Nur Leseansicht"));
    expect(box.textContent).toContain("Nur Leseansicht");
    await zeiger(stueck("A"), "pointerdown", 0);
    await zeiger(raum(), "pointermove", 200);
    await zeiger(raum(), "pointerup", 200);
    await klick(raum(), "dblclick");
    expect(aendern).not.toHaveBeenCalled();
    expect(befehl.mock.calls.map(([b]) => b)).not.toContain("brett_karte_anlegen");
    await rechts(raum());
    expect(zeile("Karte hinzufügen").disabled).toBe(true);
    await klick(zeile("Nur Leseansicht"));
    expect(box.textContent).not.toContain("Nur Leseansicht");
  });

  it("lays a web tile from 'Webseite / Link' and rejects non-http URLs", async () => {
    await rechts(raum());
    await klick(zeile("Webseite / Link"));
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    expect(feld).not.toBeNull();

    feld.value = "javascript:alert(1)";
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(aendern).not.toHaveBeenCalled();

    feld.value = "https://arxiv.org/abs/2301.07041";
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(aendern).toHaveBeenCalledExactlyOnceWith({
      art: "brett_lege",
      wer: "ich",
      element: expect.objectContaining({
        art: "web",
        url: "https://arxiv.org/abs/2301.07041",
        b: 40,
        h: 30,
      }),
    });
  });

  it("closes FlaechenMenue on wheel pan/zoom and tile drag start (#2601)", async () => {
    await rechts(raum());
    expect(box.querySelector(".flaechen-menue")).not.toBeNull();
    await act(async () => void raum().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 80 })));
    expect(box.querySelector(".flaechen-menue")).toBeNull();

    await rechts(raum());
    expect(box.querySelector(".flaechen-menue")).not.toBeNull();
    // Simulate starting a drag on tile A directly (without relying on outside pointerdown closing the menu).
    await zeiger(stueck("A"), "pointerdown", 10, 10);
    await zeiger(raum(), "pointermove", 60, 10);
    expect(box.querySelector(".flaechen-menue")).toBeNull();
  });

  it("keeps FlaechenMenue open when follow mode moves the camera for a new tutor tile (#2601)", async () => {
    const t1: BrettLiegend = { art: "text", id: "T1", text: "Erster Schritt", wer: "tutor", x: 10, y: 10 };
    const t2: BrettLiegend = { art: "text", id: "T2", text: "Neuer Schritt", wer: "tutor", x: 200, y: 120 };
    await act(async () =>
      root.render(
        <BrettFlaeche stand={{ ...STAND, elemente: [t1] }} aendern={aendern} blick={{ id: "T1", schritt: "b1:1" }} />,
      ),
    );
    await rechts(raum());
    const transformVorher = box.querySelector<HTMLElement>(".brett-welt")!.style.transform;
    expect(box.querySelector(".flaechen-menue")).not.toBeNull();
    // Tutor adds a new tile while follow mode is active -> `setze` moves the camera without closing the menu.
    await act(async () =>
      root.render(
        <BrettFlaeche stand={{ ...STAND, elemente: [t1, t2] }} aendern={aendern} blick={{ id: "T2", schritt: "b1:2" }} />,
      ),
    );
    expect(box.querySelector<HTMLElement>(".brett-welt")!.style.transform).not.toBe(transformVorher);
    expect(box.querySelector(".flaechen-menue")).not.toBeNull();
  });

  it("moves KachelLeiste live during wheel/drag pan before React state sync (#2601)", async () => {
    await zeiger(stueck("A"), "pointerdown", 10, 10);
    await zeiger(stueck("A"), "pointerup", 10, 10);
    const leiste = () => box.querySelector<HTMLElement>(".kachel-leiste")!;
    const linksVorher = parseFloat(leiste().style.left);
    const obenVorher = parseFloat(leiste().style.top);
    // Pan with middle mouse button without releasing (no React state sync yet).
    await act(async () => void raum().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 1, buttons: 4, pointerId: 2, clientX: 100, clientY: 100 })));
    await act(async () => void raum().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, button: 1, buttons: 4, pointerId: 2, clientX: 180, clientY: 140 })));
    expect(parseFloat(leiste().style.left)).toBeCloseTo(linksVorher + 80, 1);
    expect(parseFloat(leiste().style.top)).toBeCloseTo(obenVorher + 40, 1);
    await act(async () => void raum().dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 1, buttons: 0, pointerId: 2, clientX: 180, clientY: 140 })));
  });

  it("menuePlatz keeps the menu outside .brett-pdf rects when space exists (#2602)", () => {
    const pdf = { links: 250, oben: 100, breite: 500, hoehe: 400 };
    // Right-click left of PDF whose width would jut into the PDF: shifts left cleanly.
    expect(menuePlatz({ links: 150, oben: 120, breite: 240, hoehe: 300, flaecheB: 1000, flaecheH: 700, sperren: [pdf] })).toEqual({ links: 8, oben: 120 });
    // Right-click inside the PDF itself stays at the pointer instead of jumping away (#2602).
    expect(menuePlatz({ links: 300, oben: 120, breite: 240, hoehe: 300, flaecheB: 1200, flaecheH: 800, sperren: [pdf] })).toEqual({ links: 300, oben: 120 });
    expect(menuePlatz({ links: 600, oben: 120, breite: 240, hoehe: 300, flaecheB: 1200, flaecheH: 800, sperren: [pdf] })).toEqual({ links: 600, oben: 120 });
    // Already clear of PDF: unchanged.
    expect(menuePlatz({ links: 780, oben: 120, breite: 200, hoehe: 300, flaecheB: 1200, flaecheH: 800, sperren: [pdf] })).toEqual({ links: 780, oben: 120 });
    // Click inside PDF A still avoids an adjacent PDF B when the menu would overlap PDF B.
    const pdfB = { links: 800, oben: 100, breite: 300, hoehe: 400 };
    expect(menuePlatz({ links: 650, oben: 120, breite: 240, hoehe: 300, flaecheB: 1200, flaecheH: 800, sperren: [pdf, pdfB] })).toEqual({ links: 552, oben: 120 });
    // Clicking outside a PDF covering the entire viewport falls back cleanly to clamped position.
    expect(menuePlatz({ links: 100, oben: 100, breite: 240, hoehe: 300, flaecheB: 400, flaecheH: 400, sperren: [{ links: 0, oben: 0, breite: 90, hoehe: 400 }, { links: 110, oben: 0, breite: 290, hoehe: 400 }] })).toEqual({ links: 100, oben: 92 });
  });

  it("shifts FlaechenMenue outside a .brett-pdf tile on the whiteboard (#2602)", async () => {
    const pdfEl = document.createElement("div");
    pdfEl.className = "brett-pdf";
    raum().append(pdfEl);
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const origH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const origOffW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
    const origOffH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    const origOffP = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
    Object.defineProperty(HTMLElement.prototype, "offsetParent", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("flaechen-menue") ? this.parentElement : origOffP?.get?.call(this) ?? null; } });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 1200 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("brett-raum") ? 800 : 0; } });
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("flaechen-menue") ? 240 : masse.offsetWidth(this); } });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get(this: HTMLElement) { return this.classList?.contains("flaechen-menue") ? 300 : masse.offsetHeight(this); } });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      if (this.classList?.contains("brett-raum")) return { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      if (this.classList?.contains("brett-pdf")) return { left: 260, top: 100, right: 760, bottom: 500, width: 500, height: 400, x: 260, y: 100, toJSON: () => ({}) } as DOMRect;
      return origRect.call(this);
    };
    try {
      await act(async () => void raum().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 160, clientY: 120 })));
      const menue = box.querySelector<HTMLElement>(".flaechen-menue")!;
      const left = parseFloat(menue.style.left);
      // Either strictly left of PDF (left + 240 <= 260) or strictly right of PDF (left >= 760).
      expect(left + 240 <= 260 || left >= 760).toBe(true);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      if (origOffP) Object.defineProperty(HTMLElement.prototype, "offsetParent", origOffP);
      if (origW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origW);
      if (origH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origH);
      if (origOffW) Object.defineProperty(HTMLElement.prototype, "offsetWidth", origOffW);
      if (origOffH) Object.defineProperty(HTMLElement.prototype, "offsetHeight", origOffH);
      pdfEl.remove();
    }
  });
});
