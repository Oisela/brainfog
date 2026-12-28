// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "./BrettFlaeche";
import { LEISTE_ABSTAND, leistePlatz, ueberDemNamen } from "./KachelLeiste";
import { leereWebCache } from "./kacheln/Web";
import { werkzeug } from "./werkzeug";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { WebInhalt } from "../../../typen/WebInhalt";

const befehl = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: befehl, isTauri: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WEB_INHALT: WebInhalt = {
  url: "https://example.org/artikel",
  domain: "example.org",
  titel: "Beispielartikel",
  absaetze: [{ art: "absatz", text: "Ein Absatz zum Lesen und Markieren." }],
  lesetext: "Ein Absatz zum Lesen und Markieren.",
};

const WEB: BrettLiegend = {
  art: "web",
  id: "W1",
  url: WEB_INHALT.url,
  x: 10,
  y: 10,
  b: 40,
  h: 30,
  wer: "ich",
};

const TEXT: BrettLiegend = {
  art: "text",
  id: "T1",
  text: "Notiztext",
  x: 70,
  y: 10,
  wer: "ich",
};

const ANWENDUNG: BrettLiegend = {
  art: "anwendung",
  id: "ANW1",
  titel: "Praxisbezug",
  text: "Beispiel aus dem Labor",
  x: 10,
  y: 50,
  b: 30,
  h: 20,
  wer: "ich",
};

const TUTOR_TEXT: BrettLiegend = {
  art: "text",
  id: "TUT1",
  text: "Vom Tutor",
  x: 70,
  y: 50,
  wer: "tutor",
};

const STAND: BrettStand = {
  id: "WB-WEB-TEST",
  titel: "Testbrett",
  cortex: "T3",
  schritte: [],
  elemente: [WEB, TEXT, ANWENDUNG, TUTOR_TEXT],
  verbindungen: [],
  fremde: [],
  gemeldet: [],
};

describe("Whiteboard Web-Kachel & Bedienung (3006, 3007, 3008, 3011)", () => {
  let box: HTMLDivElement;
  let root: Root;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);
  let vorherMasse: Array<readonly [string, PropertyDescriptor | undefined]>;

  beforeEach(async () => {
    befehl.mockReset();
    leereWebCache();
    befehl.mockImplementation(async (cmd) => (cmd === "web_kachel_laden" ? WEB_INHALT : null));
    werkzeug.leere();
    werkzeug.setze("schieben");

    // happy-dom has no layout engine: mirror inline left/top/width/height onto offset* so kisten measures exact boxes.
    const zahl = (n: HTMLElement, k: "left" | "top" | "width" | "height") => parseFloat(n.style[k]) || 0;
    const masse = {
      offsetLeft: (n: HTMLElement) => zahl(n, "left"),
      offsetTop: (n: HTMLElement) => zahl(n, "top"),
      offsetWidth: (n: HTMLElement) => zahl(n, "width") || 240,
      offsetHeight: (n: HTMLElement) => zahl(n, "height") || 120,
    };
    vorherMasse = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, {
        configurable: true,
        get(this: HTMLElement) {
          return f(this);
        },
      });
    }

    aendern.mockClear();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await act(async () => root.render(<BrettFlaeche stand={STAND} aendern={aendern} />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    for (const [k, d] of vorherMasse) {
      if (d) Object.defineProperty(HTMLElement.prototype, k, d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    }
  });

  const raum = () => box.querySelector<HTMLElement>(".brett-raum")!;
  const stueck = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const zoom = () => Number(/scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)?.[1] ?? 1);
  const zeiger = (ziel: Element, typ: string, x: number, y = 0, shiftKey = false) =>
    act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: typ === "pointerup" ? 0 : 1, pointerId: 1, clientX: x, clientY: y, shiftKey })));
  const tippe = async (ziel: Element, shiftKey = false) => {
    await zeiger(ziel, "pointerdown", 20, 20, shiftKey);
    await zeiger(ziel, "pointerup", 20, 20, shiftKey);
  };
  const rechts = (ziel: Element) =>
    act(async () => void ziel.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 40 })));
  const menueZeile = (name: string) =>
    [...box.querySelectorAll<HTMLButtonElement>(".flaechen-menue [role^=menuitem]")].find((b) => b.textContent?.trim() === name);

  it("3006: selects web tile on click inside reader body and removes it via Delete/Backspace even when focus is on body, but never while typing in URL input", async () => {
    const inhalt = stueck("W1").querySelector(".brett-web-inhalt p")!;
    await tippe(inhalt);
    expect(box.querySelector('.kachel-rahmen.gewaehlt[data-fuer="W1"]')).not.toBeNull();

    // Even when focus moved to document.body, Delete removes the selected web tile.
    (document.activeElement as HTMLElement | null)?.blur?.();
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })));
    expect(aendern).toHaveBeenCalledWith({ art: "brett_weg", wer: "ich", id: "W1" });

    // Backspace also removes a selected web tile.
    aendern.mockClear();
    await tippe(inhalt);
    await act(async () => void raum().dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })));
    expect(aendern).toHaveBeenCalledWith({ art: "brett_weg", wer: "ich", id: "W1" });

    // While typing in the URL input, Backspace and Delete must NOT remove a selected tile.
    aendern.mockClear();
    await tippe(inhalt);
    await rechts(raum());
    const webEintrag = menueZeile("Webseite / Link")!;
    await act(async () => webEintrag.click());
    const urlFeld = box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    urlFeld.focus();
    await act(async () => void urlFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })));
    await act(async () => void urlFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })));
    expect(aendern).not.toHaveBeenCalled();
  });

  it("3006: dragging inside .brett-web-inhalt does not pan the board or move the tile so reader text selection still works", async () => {
    const vorher = box.querySelector<HTMLElement>(".brett-welt")!.style.transform;
    const inhalt = stueck("W1").querySelector(".brett-web-inhalt p")!;
    await zeiger(inhalt, "pointerdown", 20, 20);
    await zeiger(raum(), "pointermove", 120, 20);
    await zeiger(raum(), "pointerup", 120, 20);
    expect(aendern).not.toHaveBeenCalled();
    expect(box.querySelector<HTMLElement>(".brett-welt")!.style.transform).toBe(vorher);
  });

  it("3007: Shift+Click selects web tile and KachelRahmen tile together and toggles primary selection without dropping others", async () => {
    const webInhalt = stueck("W1").querySelector(".brett-web-inhalt p")!;
    await tippe(stueck("T1"));
    await tippe(webInhalt, true);
    await tippe(stueck("ANW1"), true);
    expect([...box.querySelectorAll<HTMLElement>(".kachel-rahmen.gewaehlt")].map((n) => n.dataset.fuer).sort()).toEqual(["ANW1", "T1", "W1"]);

    // Shift+Click on primary tile (T1) deselects only T1 and keeps W1 + ANW1 selected.
    await tippe(stueck("T1"), true);
    expect([...box.querySelectorAll<HTMLElement>(".kachel-rahmen.gewaehlt")].map((n) => n.dataset.fuer).sort()).toEqual(["ANW1", "W1"]);
  });

  it("3007: Shift marquee selects web tile along with other tiles on the whiteboard", async () => {
    await zeiger(raum(), "pointerdown", -5000, -5000, true);
    await zeiger(raum(), "pointermove", 50000, 50000, true);
    expect(box.querySelector("[data-testid=brett-auswahl]")).not.toBeNull();
    await zeiger(raum(), "pointerup", 50000, 50000, true);
    const gewaehlt = [...box.querySelectorAll<HTMLElement>(".kachel-rahmen.gewaehlt")].map((n) => n.dataset.fuer).sort();
    expect(gewaehlt).toEqual(["ANW1", "T1", "TUT1", "W1"]);
  });

  it("3011: web tile shows all 8 resize handles when selected and resizes larger and smaller via SE handle", async () => {
    const webInhalt = stueck("W1").querySelector(".brett-web-inhalt p")!;
    await tippe(webInhalt);
    expect([...box.querySelectorAll<HTMLElement>("[data-ziehe]")].map((g) => g.dataset.ziehe).sort()).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);

    const k = zoom();
    const se = box.querySelector<HTMLElement>('[data-ziehe="se"]')!;
    // Drag larger by +100x, +60y world px -> +10b, +6h units (40->50, 30->36).
    await zeiger(se, "pointerdown", 0, 0);
    await zeiger(raum(), "pointermove", 100 * k, 60 * k);
    await zeiger(raum(), "pointerup", 100 * k, 60 * k);
    expect(aendern).toHaveBeenLastCalledWith({
      art: "brett_aendere",
      wer: "ich",
      id: "W1",
      felder: { b: 50, h: 36 },
    });

    // Drag smaller by -80x, -50y world px -> -8b, -5h units (40->32, 30->25).
    aendern.mockClear();
    await zeiger(se, "pointerdown", 0, 0);
    await zeiger(raum(), "pointermove", -80 * k, -50 * k);
    await zeiger(raum(), "pointerup", -80 * k, -50 * k);
    expect(aendern).toHaveBeenLastCalledWith({
      art: "brett_aendere",
      wer: "ich",
      id: "W1",
      felder: { b: 32, h: 25 },
    });
  });

  it("3008: keeps KachelLeiste close to tiles (8 px) while still clearing file names, and offers unified Delete in context menu across tile types", async () => {
    expect(LEISTE_ABSTAND).toBe(8);
    const NOTIZ: BrettLiegend = { art: "notiz", id: "N", ziel: "N1", x: 0, y: 0, b: 26, h: 14, wer: "ich" };
    for (const k of [0.5, 1, 1.5]) {
      expect(LEISTE_ABSTAND + ueberDemNamen(NOTIZ, k)).toBeGreaterThanOrEqual(36 * k + 8);
      expect(ueberDemNamen(WEB, k)).toBe(0);
    }
    expect(leistePlatz({ oben: 200, kachelOben: 200, kachelUnten: 400, minOben: 140, maxUnten: 720 })).toEqual({ oben: 200, unterhalb: false });

    // Right-click on web tile offers Löschen and deletes it.
    await rechts(stueck("W1").querySelector(".brett-web-inhalt p")!);
    const loeschenWeb = menueZeile("Löschen");
    expect(loeschenWeb).toBeDefined();
    expect(loeschenWeb!.disabled).toBe(false);
    await act(async () => loeschenWeb!.click());
    expect(aendern).toHaveBeenCalledWith({ art: "brett_weg", wer: "ich", id: "W1" });

    // Right-click on KachelRahmen tile (anwendung) also offers Löschen and deletes it.
    aendern.mockClear();
    await rechts(stueck("ANW1"));
    const loeschenAnw = menueZeile("Löschen");
    expect(loeschenAnw).toBeDefined();
    await act(async () => loeschenAnw!.click());
    expect(aendern).toHaveBeenCalledWith({ art: "brett_weg", wer: "ich", id: "ANW1" });

    // Right-click on tutor tile disables Löschen (cannot delete tutor tiles).
    aendern.mockClear();
    await rechts(stueck("TUT1"));
    const loeschenTutor = menueZeile("Löschen");
    expect(loeschenTutor).toBeDefined();
    expect(loeschenTutor!.disabled).toBe(true);

    // Selecting KachelRahmen tile (anwendung) shows KachelLeiste with Entfernen button.
    await tippe(stueck("ANW1"));
    expect(box.querySelector('.kachel-leiste button[aria-label="Entfernen"]')).not.toBeNull();
  });

  it("FB3005 / FB3120: search creates a web tile on the whiteboard instead of leaving to the system browser, and nav input keeps keys isolated", async () => {
    localStorage.clear();
    const oeffneWebEingabe = async () => {
      await rechts(raum());
      await act(async () => menueZeile("Webseite / Link")!.click());
      return box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    };
    const tippeWert = async (feld: HTMLInputElement, wert: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    let feld = await oeffneWebEingabe();
    await tippeWert(feld, "Optik");
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(befehl).not.toHaveBeenCalledWith("buehne_link_oeffnen", expect.anything());
    expect(aendern).toHaveBeenCalledWith(
      expect.objectContaining({
        art: "brett_lege",
        wer: "ich",
        element: expect.objectContaining({ art: "web", url: "https://duckduckgo.com/?q=Optik" }),
      }),
    );

    aendern.mockClear();
    feld = await oeffneWebEingabe();
    await tippeWert(feld, "Definition: Energie");
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(befehl).not.toHaveBeenCalledWith("buehne_link_oeffnen", expect.anything());
    expect(aendern).toHaveBeenCalledWith(
      expect.objectContaining({
        art: "brett_lege",
        wer: "ich",
        element: expect.objectContaining({ art: "web", url: "https://duckduckgo.com/?q=Definition%3A%20Energie" }),
      }),
    );

    aendern.mockClear();
    befehl.mockClear();
    feld = await oeffneWebEingabe();
    await tippeWert(feld, "https://example.org/neu");
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(befehl).not.toHaveBeenCalledWith("buehne_link_oeffnen", expect.anything());
    expect(aendern).toHaveBeenCalledWith(
      expect.objectContaining({
        art: "brett_lege",
        wer: "ich",
        element: expect.objectContaining({ art: "web", url: "https://example.org/neu" }),
      }),
    );

    // Backspace/Delete inside the web tile's mini-browser address bar must not delete the selected tile.
    aendern.mockClear();
    await tippe(stueck("W1").querySelector(".brett-web-inhalt p")!);
    const navFeld = stueck("W1").querySelector<HTMLInputElement>('.brett-web-nav input[aria-label="Adresse oder Suchbegriff"]')!;
    navFeld.focus();
    await act(async () => void navFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })));
    await act(async () => void navFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })));
    expect(aendern).not.toHaveBeenCalled();
  });
});
