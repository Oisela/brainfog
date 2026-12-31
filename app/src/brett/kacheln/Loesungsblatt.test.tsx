// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Window as HappyWindow } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettStand } from "../../../../typen/BrettStand";
import { fuelle } from "../../design/steckplatz";
import { BrettFlaeche } from "../BrettFlaeche";
import { KACHEL_RAND } from "../geometrie";
import { BrettKontext } from "../karten";
import { bereinigeAngabeText, BlattInhalt, LoesungsblattKachel, LOESUNG_STIL_KEY, passeFormelnAn, type Loesungsblatt, type LoesungsblattEl } from "./Loesungsblatt";
import { beispiel, id } from "./loesungsblatt.beispiel";
import { readFileSync } from "node:fs";

// Read from disk: the test run leaves out CSS, also as `?raw`.
// `URL` is happy-dom's here, so the path goes by the directory.
const css = readFileSync(`${import.meta.dirname}/loesungsblatt.css`, "utf8");

const aufrufe: { befehl: string; args: Record<string, unknown> }[] = [];
let blatt: Loesungsblatt;
let naechsteImTeil = false;
let verlauf: (() => void) | undefined;
const gezeigt: unknown[][] = [];

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string, args: Record<string, unknown>) => {
    aufrufe.push({ befehl, args });
    if (befehl === "loesungsblatt_lesen") {
      if (!blatt) throw "Dieses Lösungsblatt gibt es auf diesem Gerät nicht.";
      return structuredClone(blatt);
    }
    if (befehl === "brett_ausschnitt_pdf") return "Optik/Skript.pdf";
    if (befehl === "loesungsblatt_pdf_speichern") return "Optik/Übungen/Problem 1a Lösung.pdf";
    // As the core's `kern::notiz` / `notiz_aendern` for the user, without its checks.
    if (befehl === "loesungsblatt_notiz") {
      blatt.notizen = [...(blatt.notizen ?? []), { id: "N-neu", anker: { zeile: args.zeile as string }, text: args.text as string }];
      return structuredClone(blatt);
    }
    // As the core's `uebung::aufdecken`: the next covered run of one layer opens.
    // As the core's `uebung::aufdecken_vorschau`, with the part the exercise is at: here its last line.
    if (befehl === "loesungsblatt_naechste_stufe") {
      const zeilen = blatt.abschnitte.flatMap((a) => a.zeilen).filter((z) => z.verdeckt);
      return naechsteImTeil ? zeilen.slice(-1).map((z) => z.id) : zeilen.slice(0, 1).map((z) => z.id);
    }
    if (befehl === "loesungsblatt_aufdecken") {
      const zeilen = blatt.abschnitte.flatMap((a) => a.zeilen);
      const i = zeilen.findIndex((z) => z.verdeckt);
      for (const z of zeilen.slice(i)) {
        if (!z.verdeckt || z.schicht !== zeilen[i].schicht) break;
        z.verdeckt = false;
      }
      return structuredClone(blatt);
    }
    if (befehl === "loesungsblatt_notiz_aendern") {
      const n = blatt.notizen!.find((x) => x.id === args.notiz)!;
      blatt.notizen = args.text === null ? blatt.notizen!.filter((x) => x !== n) : blatt.notizen!.map((x) => (x === n ? { ...x, text: args.text as string } : x));
      return structuredClone(blatt);
    }
    throw new Error(befehl);
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (_: string, bei: () => void) => {
    verlauf = bei;
    return () => (verlauf = undefined);
  },
}));
vi.mock("../pdf-leiste", async (echt) => ({
  ...(await echt<object>()),
  pdfLeiste: { da: () => true, zeige: (...a: unknown[]) => gezeigt.push(a), zustand: () => ({ pdf: { kennung: "BLATT8" } }) },
}));
// Laying out pages needs a real browser (Loesungsblatt.browser.test.tsx); here only what is sent.
vi.mock("./loesungsblatt-pdf", async (echt) => ({ ...(await echt<object>()), seitenAlsJpeg: async () => ["SEITE1", "SEITE2"] }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const el: LoesungsblattEl = { art: "loesungsblatt", id: "k1", ziel: id(0), x: 0, y: 0, b: 60, h: 40 };

describe("Kachel loesungsblatt", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    aufrufe.length = 0;
    gezeigt.length = 0;
    blatt = beispiel();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  const zeige = () => act(async () => root.render(<LoesungsblattKachel el={el} style={{ width: 600 }} />));

  it.each([false, true])("AT1673: a prepared sheet loads at fixed size (camera moved: %s)", async (moved) => {
    blatt.abschnitte[2].zeilen[0].verdeckt = true;
    const stand = { id: "AT1673", titel: "Übung", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(849);
    const cameraY = () => Number(/translate\([^,]+,\s*([^p]+)px\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)![1]);
    try {
      act(() => root.render(<BrettFlaeche stand={stand} />));
      expect(box.querySelector(".brett-loesungsblatt")?.getAttribute("aria-busy")).toBe("true");
      expect(cameraY()).toBeLessThan(0);
      if (moved) {
        act(() => {
          box.querySelector(".brett-loesungsblatt")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 }));
        });
        await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));
      }
      const beforeLoad = cameraY();
      await act(async () => {});
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      expect(box.querySelector(".lb-verdeckt")).not.toBeNull();
      expect(cameraY()).toBeCloseTo(moved ? beforeLoad : KACHEL_RAND, 1);
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it.each([false, true])("AT1673: a prepared sheet aligns to the top after a transient read error and reload (camera moved: %s)", async (moved) => {
    const bereit = blatt;
    bereit.abschnitte[2].zeilen[0].verdeckt = true;
    blatt = undefined as unknown as Loesungsblatt;
    const stand = { id: "AT1673-RETRY", titel: "Übung", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(849);
    const cameraY = () => Number(/translate\([^,]+,\s*([^p]+)px\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)![1]);
    try {
      act(() => root.render(<BrettFlaeche stand={stand} />));
      await act(async () => {});
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      expect(box.querySelector(".brett-loesungsblatt")?.getAttribute("aria-busy")).toBeNull();
      expect(box.querySelector(".brett-loesungsblatt")?.textContent).toContain("gibt es auf diesem Gerät nicht");
      expect(cameraY()).toBeLessThan(0);
      if (moved) {
        act(() => {
          box.querySelector(".brett-loesungsblatt")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 40 }));
        });
        await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));
      }
      const beforeReload = cameraY();
      blatt = bereit;
      await act(async () => verlauf!());
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      expect(box.querySelector(".lb-verdeckt")).not.toBeNull();
      expect(cameraY()).toBeCloseTo(moved ? beforeReload : KACHEL_RAND, 1);
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it("AT1673: a tall growing sheet with aufgabe and only ordinary lines opens bottom-aligned", async () => {
    blatt.abschnitte[0].aufgabe = "1";
    const aufgabeEl: LoesungsblattEl = { ...el, aufgabe: "1", titel: "Aufgabe 1", angabe: "a) Frequenz bestimmen", b: 60, h: 85 };
    const stand = { id: "AT1673-AUFGABE-UNVORB", titel: "Übung", elemente: [aufgabeEl], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1600);
    const kam = () => {
      const m = /translate\(([^,]+),\s*([^p]+)px\)\s*scale\(([^)]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
      return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
    };
    try {
      act(() => root.render(<BrettFlaeche stand={stand} />));
      await act(async () => {});
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      expect(box.querySelector(".lb-titel")).not.toBeNull();
      expect(box.querySelector("[data-schicht], .lb-verdeckt")).toBeNull();
      const { y, k } = kam();
      expect(y).toBeLessThan(0);
      expect(y + 1600 * k).toBeCloseTo(600 - KACHEL_RAND, 1);
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it("AT1673: a prepared sheet whose schicht lines are all uncovered still opens top-aligned", async () => {
    blatt.abschnitte[0].aufgabe = "1";
    blatt.abschnitte.forEach((a) => a.zeilen.forEach((z) => { z.schicht = "ansatz"; }));
    const aufgabeEl: LoesungsblattEl = { ...el, aufgabe: "1", titel: "Aufgabe 1", angabe: "a) Frequenz bestimmen", b: 60, h: 85 };
    const stand = { id: "AT1673-AUFGEDECKT", titel: "Übung", elemente: [aufgabeEl], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const width = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1600);
    const cameraY = () => Number(/translate\([^,]+,\s*([^p]+)px\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)![1]);
    try {
      act(() => root.render(<BrettFlaeche stand={stand} />));
      await act(async () => {});
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      expect(box.querySelector(".lb-verdeckt")).toBeNull();
      expect(box.querySelector("[data-schicht]")).not.toBeNull();
      expect(cameraY()).toBeCloseTo(KACHEL_RAND, 1);
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it.each([
    [1280, 860, 36],
    [800, 720, 36],
    [800, 720, 72],
  ])("AT2515: zooming onto a solution sheet at %ix%i keeps .lb-kopf (%i world px) below .wb-kopf and style switching intact", async (vw, vh, kopfWeltH) => {
    const wb = document.createElement("div");
    wb.className = "tutor-whiteboard";
    const wbKopf = document.createElement("div");
    wbKopf.className = "wb-kopf";
    const wbKopfBottom = 165;
    wbKopf.getBoundingClientRect = () =>
      ({ top: 0, bottom: wbKopfBottom, left: 0, right: vw, width: vw, height: wbKopfBottom, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const host = document.createElement("div");
    wb.append(wbKopf, host);
    document.body.append(wb);
    const wbRoot = createRoot(host);

    const tileW = 600;
    const tileH = 849;
    const stand = {
      id: `AT2515-${vw}-${vh}-${kopfWeltH}`,
      titel: "Übung",
      elemente: [{ ...el, b: 60, h: 85, wer: "tutor" }],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    } as unknown as BrettStand;

    const kam = () => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(
        wb.querySelector<HTMLElement>(".brett-welt")!.style.transform,
      )!;
      return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
    };
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const origH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const offW = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList?.contains("brett-loesungsblatt") ? tileW : 0;
    });
    const offH = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList?.contains("brett-loesungsblatt") ? tileH : 0;
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains("brett-raum") ? vw : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains("brett-raum") ? vh : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      if (this.classList?.contains("brett-raum")) {
        return { top: 0, bottom: vh, left: 0, right: vw, width: vw, height: vh, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      if (this.classList?.contains("brett-loesungsblatt")) {
        const { x, y, k } = kam();
        return { top: y, bottom: y + tileH * k, left: x, right: x + tileW * k, width: tileW * k, height: tileH * k, x, y, toJSON: () => ({}) } as DOMRect;
      }
      if (this.classList?.contains("lb-kopf")) {
        const { x, y, k } = kam();
        const top = y - kopfWeltH * k;
        return { top, bottom: y, left: x, right: x + tileW * k, width: tileW * k, height: kopfWeltH * k, x, y: top, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    };

    try {
      act(() => wbRoot.render(<BrettFlaeche stand={stand} aendern={async () => stand} />));
      await act(async () => {});
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });

      const kachelEl = wb.querySelector<HTMLElement>(".brett-loesungsblatt")!;
      expect(kachelEl.querySelector(".lb-kopf")).not.toBeNull();

      await act(async () => {
        kachelEl.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10 }));
        kachelEl.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10 }));
      });
      const rahmen = wb.querySelector<HTMLElement>(".kachel-rahmen.gewaehlt")!;
      expect(parseFloat(rahmen.style.top)).toBe(0);
      expect(parseFloat(rahmen.style.height)).toBe(tileH);

      const zoomBtn = wb.querySelector<HTMLButtonElement>('button[aria-label="Auf die Kachel zoomen"]')!;
      await act(async () => zoomBtn.click());

      const { y, k } = kam();
      const kopfTop = y - kopfWeltH * k;
      expect(kopfTop).toBeCloseTo(wbKopfBottom + KACHEL_RAND, 1);
      expect(kopfTop).toBeGreaterThanOrEqual(wbKopfBottom + KACHEL_RAND - 0.5);

      const stilKnoepfe = [...wb.querySelectorAll<HTMLButtonElement>(".lb-stilwahl button")];
      expect(stilKnoepfe.map((b) => b.textContent)).toEqual(["Standard", "Kompakt", "Ausführlich"]);
      expect(wb.querySelector(".lb-pdf")?.textContent).toBe("↓ PDF");
      await act(async () => stilKnoepfe[1].click());
      expect(kachelEl.dataset.loesungStil).toBe("kompakt");
      expect(localStorage.getItem(LOESUNG_STIL_KEY)).toBe("kompakt");
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      offW.mockRestore();
      offH.mockRestore();
      if (origW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origW);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (origH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origH);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      await act(async () => wbRoot.unmount());
      wb.remove();
    }
  });

  it.each([
    [1280, 860, 36],
    [800, 720, 36],
    [800, 720, 72],
  ])("AT2520: after zooming onto a solution sheet at %ix%i, .kachel-leiste clears .wb-werkzeuge and .lb-kopf (%i world px)", async (vw, vh, kopfWeltH) => {
    const wb = document.createElement("div");
    wb.className = "tutor-whiteboard";
    const wbKopf = document.createElement("div");
    wbKopf.className = "wb-kopf";
    const wbWerkzeuge = document.createElement("div");
    wbWerkzeuge.className = "wb-werkzeuge";
    const wbKopfBottom = 127;
    wbKopf.append(wbWerkzeuge);
    const host = document.createElement("div");
    wb.append(wbKopf, host);
    document.body.append(wb);
    const wbRoot = createRoot(host);

    const tileW = 600;
    const tileH = 849;
    const stand = {
      id: `AT2520-${vw}-${vh}-${kopfWeltH}`,
      titel: "Übung",
      elemente: [{ ...el, b: 60, h: 85, wer: "tutor" }],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    } as unknown as BrettStand;

    const kam = () => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(
        wb.querySelector<HTMLElement>(".brett-welt")!.style.transform,
      )!;
      return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
    };
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const origH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const offW = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList?.contains("brett-loesungsblatt") ? tileW : 0;
    });
    const offH = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList?.contains("brett-loesungsblatt") ? tileH : 0;
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains("brett-raum") ? vw : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains("brett-raum") ? vh : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      if (this.classList?.contains("wb-kopf")) {
        return { top: 0, bottom: wbKopfBottom, left: 0, right: vw, width: vw, height: wbKopfBottom, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      if (this.classList?.contains("wb-werkzeuge")) {
        return { top: 93, bottom: wbKopfBottom, left: 357, right: 643, width: 286, height: 34, x: 357, y: 93, toJSON: () => ({}) } as DOMRect;
      }
      if (this.classList?.contains("brett-raum")) {
        return { top: 0, bottom: vh, left: 0, right: vw, width: vw, height: vh, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      if (this.classList?.contains("brett-loesungsblatt")) {
        const { x, y, k } = kam();
        return { top: y, bottom: y + tileH * k, left: x, right: x + tileW * k, width: tileW * k, height: tileH * k, x, y, toJSON: () => ({}) } as DOMRect;
      }
      if (this.classList?.contains("lb-kopf")) {
        const { x, y, k } = kam();
        const top = y - kopfWeltH * k;
        return { top, bottom: y, left: x, right: x + tileW * k, width: tileW * k, height: kopfWeltH * k, x, y: top, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    };

    try {
      act(() => wbRoot.render(<BrettFlaeche stand={stand} aendern={async () => stand} />));
      await act(async () => {});
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });

      const kachelEl = wb.querySelector<HTMLElement>(".brett-loesungsblatt")!;
      await act(async () => {
        kachelEl.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10 }));
        kachelEl.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10 }));
      });
      await act(async () => wb.querySelector<HTMLButtonElement>('button[aria-label="Auf die Kachel zoomen"]')!.click());

      const { x, y, k } = kam();
      const kopfTop = y - kopfWeltH * k;
      // #2515 stays intact: .lb-kopf sits KACHEL_RAND below .wb-kopf/.wb-werkzeuge.
      expect(kopfTop).toBeCloseTo(wbKopfBottom + KACHEL_RAND, 1);

      const bar = wb.querySelector<HTMLElement>(".kachel-leiste")!;
      const seite = bar.dataset.seite ?? (bar.classList.contains("unterhalb") ? "unten" : "oben");
      const links = parseFloat(bar.style.left);
      const oben = parseFloat(bar.style.top);
      const visTop = seite === "oben" ? oben - 8 - 30 : oben;
      const visBottom = visTop + (seite === "rechts" || seite === "links" ? 114 : 30);
      // Clears .wb-werkzeuge (bottom 127) and the top fade mask (127 + 12 = 139).
      expect(visTop).toBeGreaterThanOrEqual(wbKopfBottom + 12);
      // Strictly outside the solution sheet tile and .lb-kopf (FB3398: never over tile content).
      const kachelRechts = x + tileW * k;
      const kachelUnten = y + tileH * k;
      const aussen =
        (seite === "oben" && visBottom <= kopfTop) ||
        (seite === "unten" && visTop >= kachelUnten + 8) ||
        (seite === "rechts" && links >= kachelRechts + 8) ||
        (seite === "links" && links <= x - 8);
      expect(aussen).toBe(true);
      expect(visBottom).toBeLessThanOrEqual(vh);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      offW.mockRestore();
      offH.mockRestore();
      if (origW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origW);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (origH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origH);
      else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      await act(async () => wbRoot.unmount());
      wb.remove();
    }
  });
  const q = <T extends Element = HTMLElement>(s: string) => box.querySelector<T>(s)!;
  const alle = (s: string) => [...box.querySelectorAll<HTMLElement>(s)];

  const schreibe = async (t: HTMLTextAreaElement, wert: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(t, wert);
      t.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const taste = (t: HTMLElement, key: string) => act(async () => void t.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

  it("LZ1: covered lines are bars without their content; the button opens the next stage until all are open", async () => {
    const zeilen = blatt.abschnitte.flatMap((a) => a.zeilen);
    zeilen.forEach((z, i) => Object.assign(z, { verdeckt: true, schicht: i < 2 ? "ansatz" : "zwischen" }));
    await zeige();
    expect(alle(".lb-verdeckt")).toHaveLength(zeilen.length);
    expect(box.querySelector(".lb-zeile .katex")).toBeNull();
    expect(q(".lb-aufdecken").textContent).toContain("Ansatz");
    await act(async () => q<HTMLButtonElement>(".lb-aufdecken").click());
    expect(aufrufe).toContainEqual({ befehl: "loesungsblatt_aufdecken", args: { id: blatt.id } });
    expect(alle(".lb-verdeckt")).toHaveLength(zeilen.length - 2);
    expect(q(".lb-aufdecken").textContent).toContain("Zwischenschritt");
    await act(async () => q<HTMLButtonElement>(".lb-aufdecken").click());
    expect(alle(".lb-verdeckt")).toHaveLength(0);
    expect(box.querySelector(".lb-aufdecken")).toBeNull();
  });

  it("LZ1: the button names the stage of the part the exercise is at, not the first covered line of the sheet", async () => {
    const zeilen = blatt.abschnitte.flatMap((a) => a.zeilen);
    zeilen.forEach((z, i) => Object.assign(z, { verdeckt: true, schicht: i < zeilen.length - 1 ? "ansatz" : "ergebnis" }));
    naechsteImTeil = true;
    try {
      await zeige();
      expect(q(".lb-aufdecken").textContent).toContain("Ergebnis");
    } finally {
      naechsteImTeil = false;
    }
  });

  it("UK1: the foot of the solution tile carries the buttons of the exercise, for the board it lies on", async () => {
    const weg = fuelle("loesung", ({ brett, verdeckt }) => <button type="button" data-brett={brett}>{verdeckt ? "Decke" : "Hilfe"}</button>);
    try {
      const stand = { id: "B7", elemente: [], verbindungen: [] } as unknown as BrettStand;
      await act(async () =>
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={el} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        ),
      );
      const knopf = q(".brett-loesungsblatt .lb-uebung button");
      expect(knopf.textContent).toBe("Hilfe");
      expect(knopf.dataset.brett).toBe("B7");
    } finally {
      weg();
    }
  });

  it("0.8.21, A2b, test point 10: he writes a note with LaTeX at a line; it is the core's, set while he types", async () => {
    await zeige();
    const zeile = alle(".lb-zeile")[0];
    await act(async () => zeile.querySelector<HTMLButtonElement>(".lb-notiz-neu")!.click());
    // While he writes, no other line offers a note.
    expect(alle(".lb-notiz-neu")).toHaveLength(0);
    const feld = q<HTMLTextAreaElement>(".lb-notiz-feld textarea");
    await schreibe(feld, "hier gilt $v = c/n$");
    expect(q(".lb-notiz-feld .lb-notiz .katex")).not.toBeNull();
    await taste(feld, "Enter");
    expect(aufrufe.at(-1)).toEqual({ befehl: "loesungsblatt_notiz", args: { id: blatt.id, zeile: zeile.dataset.zeile, text: "hier gilt $v = c/n$" } });
    expect(box.querySelector(".lb-notiz-feld")).toBeNull();
    expect(zeile.querySelector(".lb-notiz-knopf .katex")).not.toBeNull();
  });

  it("his own note he changes or takes away, Escape leaves it; a hint of the tutor's is no button", async () => {
    await zeige();
    expect(alle(".lb-hinweis").every((h) => h.tagName === "P")).toBe(true);
    await act(async () => q<HTMLButtonElement>(".lb-notiz-knopf").click());
    const feld = q<HTMLTextAreaElement>(".lb-notiz-feld textarea");
    expect(feld.value).toBe("konstant: $\\frac{dv}{df}$");
    await taste(feld, "Escape");
    expect(aufrufe.some((a) => a.befehl.startsWith("loesungsblatt_notiz"))).toBe(false);
    await act(async () => q<HTMLButtonElement>(".lb-notiz-knopf").click());
    await schreibe(q<HTMLTextAreaElement>(".lb-notiz-feld textarea"), "  ");
    await taste(q(".lb-notiz-feld textarea"), "Enter");
    expect(aufrufe.at(-1)).toEqual({ befehl: "loesungsblatt_notiz_aendern", args: { id: blatt.id, notiz: id(11), text: null } });
    expect(box.querySelector(".lb-notiz-knopf")).toBeNull();
  });

  it("ignores Enter and Escape during IME composition in NotizFeld and stops Escape propagation", async () => {
    await zeige();
    await act(async () => q<HTMLButtonElement>(".lb-notiz-knopf").click());
    const feld = q<HTMLTextAreaElement>(".lb-notiz-feld textarea");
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
      expect(box.querySelector(".lb-notiz-feld")).not.toBeNull();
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
      expect(box.querySelector(".lb-notiz-feld")).not.toBeNull();
      expect(ime229Esc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }));
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true }));
      });
      expect(box.querySelector(".lb-notiz-feld")).not.toBeNull();
      expect(aufrufe.some((a) => a.befehl.startsWith("loesungsblatt_notiz"))).toBe(false);

      windowEsc.mockClear();
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        feld.dispatchEvent(esc);
      });
      expect(box.querySelector(".lb-notiz-feld")).toBeNull();
      expect(esc.defaultPrevented).toBe(true);
      expect(windowEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
  });

  it("lays out the sheet in one column with headings, colours, chains and results", async () => {
    await zeige();
    expect(aufrufe[0]).toEqual({ befehl: "loesungsblatt_lesen", args: { id: id(0) } });
    // Headings in the sheet's language; a step has its own.
    expect(alle(".lb-ueberschrift").map((h) => h.textContent)).toEqual(["Given", "Wanted", expect.stringContaining("Solve for")]);
    expect(alle(".lb-satz")).toHaveLength(3);
    // Every formula through KaTeX, never as source.
    expect(box.textContent).not.toContain("$");
    expect(alle(".lb-formel .katex").length).toBeGreaterThanOrEqual(6);
    // A chain: the arrow before each link but the first.
    expect(alle(".lb-kette .lb-glied")).toHaveLength(2);
    expect(alle(".lb-kette .lb-glied").map((g) => g.querySelector(".lb-pfeil")?.textContent ?? "")).toEqual(["", "⇒"]);
    // The bracket under an expression is LaTeX in the formula.
    expect(q(`[data-zeile="${id(8)}"] .katex`).innerHTML).toContain("brace");
    expect(q(".lb-schluss").textContent).toContain("GHz");
    expect(alle(".lb-zwischen")).toHaveLength(1);
    expect(q(".lb-nr").textContent).toBe("(1)");
    // Only the replaced line carries the mark.
    expect(alle(".lb-geaendert").map((g) => g.closest("[data-zeile]")!.getAttribute("data-zeile"))).toEqual([id(8)]);
    expect(q(".lb-geaendert").textContent).toBe("changed");
    expect(q(`[data-zeile="${id(7)}"] .lb-notiz .katex`)).toBeTruthy();
    expect(q(`[data-zeile="${id(8)}"] .lb-hinweis`).textContent).toContain("hier fehlt ein Quadrat");
  });

  it("colours headings green, sentences blue, formulas black, results red, notes and hints orange", () => {
    // Every rule that names the selector alone on its line.
    const regel = (sel: string) => [...css.matchAll(new RegExp(`^${sel.replace(/[.]/g, "\\.")}\\s*\\{[^}]*`, "gm"))].join("\n");
    expect(regel(".lb-ueberschrift")).toContain("color: var(--accent)");
    expect(regel(".lb-satz")).toContain("color: var(--x1)");
    expect(regel(".lb-formel")).toContain("color: var(--ink)");
    expect(regel(".lb-schluss")).toContain("double var(--bad)");
    expect(regel(".lb-zwischen")).toContain("solid var(--bad)");
    expect(regel(".lb-notiz")).toContain("color: var(--x3)");
    expect(regel(".lb-hinweis")).toContain("color: var(--x3)");
  });

  it("German headings for a German sheet", async () => {
    blatt.sprache = "de";
    await zeige();
    expect(alle(".lb-ueberschrift").slice(0, 2).map((h) => h.textContent)).toEqual(["Gegeben", "Gesucht"]);
    expect(q(".lb-geaendert").textContent).toBe("geändert");
  });

  it("shows calm verification seals for checked lines and hides unchecked or missing ones (#2784)", async () => {
    blatt.sprache = "de";
    blatt.abschnitte = [
      {
        id: id(20),
        art: "schritt",
        titel: "Prüfung",
        zeilen: [
          {
            id: id(21),
            art: "formel",
            formel: "$2x = 6$",
            herkunft: "angesagt",
            pruef_siegel: { status: "geprueft_richtig" },
          },
          {
            id: id(22),
            art: "formel",
            formel: "$x = 12$",
            herkunft: "angesagt",
            pruef_siegel: { status: "geprueft_falsch", grund: "Faktor weicht ab." },
          },
          {
            id: id(23),
            art: "satz",
            text: "Freitext ohne Rechnung.",
            herkunft: "angesagt",
            pruef_siegel: { status: "ungeprueft", grund: "Kein prüfbarer Rechenschritt erkannt." },
          },
          {
            id: id(24),
            art: "formel",
            formel: "$y = 1$",
            herkunft: "angesagt",
          },
        ],
      },
    ];
    await zeige();

    const ok = q(`[data-zeile="${id(21)}"] .lb-pruef-siegel`);
    expect(ok.classList.contains("richtig")).toBe(true);
    expect(ok.textContent).toContain("geprüft");
    expect(ok.getAttribute("title")).toBeTruthy();
    expect(ok.getAttribute("aria-label")).toBe(ok.getAttribute("title"));

    const falsch = q(`[data-zeile="${id(22)}"] .lb-pruef-siegel`);
    expect(falsch.classList.contains("falsch")).toBe(true);
    expect(falsch.textContent).toContain("Widerspruch");
    expect(falsch.getAttribute("title")).toContain("Faktor weicht ab.");
    expect(falsch.getAttribute("aria-label")).toContain("Faktor weicht ab.");

    expect(box.querySelector(`[data-zeile="${id(23)}"] .lb-pruef-siegel`)).toBeNull();
    expect(box.querySelector(`[data-zeile="${id(24)}"] .lb-pruef-siegel`)).toBeNull();
    expect(alle(".lb-pruef-siegel")).toHaveLength(2);
    expect(css).toContain(".lb-pruef-siegel.richtig");
    expect(css).toContain("var(--status-geloest)");
    expect(css).toContain(".lb-pruef-siegel.falsch");
    expect(css).toContain("var(--status-fehler)");
    expect(css).toContain(".lb-druck .lb-pruef-siegel");
  });

  it("localises verification seal labels for English sheets (#2784)", async () => {
    blatt.sprache = "en";
    blatt.abschnitte = [
      {
        id: id(30),
        art: "schritt",
        titel: "Check",
        zeilen: [
          {
            id: id(31),
            art: "formel",
            formel: "$x = 3$",
            herkunft: "angesagt",
            pruef_siegel: { status: "geprueft_richtig" },
          },
          {
            id: id(32),
            art: "formel",
            formel: "$x = 9$",
            herkunft: "angesagt",
            pruef_siegel: { status: "geprueft_falsch", grund: "Sign mismatch" },
          },
        ],
      },
    ];
    await zeige();

    expect(q(`[data-zeile="${id(31)}"] .lb-pruef-siegel`).textContent).toContain("checked");
    expect(q(`[data-zeile="${id(32)}"] .lb-pruef-siegel`).textContent).toContain("mismatch");
    expect(q(`[data-zeile="${id(32)}"] .lb-pruef-siegel`).getAttribute("title")).toContain("Sign mismatch");
  });

  it("opens the script at its page from the dot alone without duplicate margin text (#1984)", async () => {
    await zeige();
    const punkte = alle(".lb-punkt");
    expect(punkte).toHaveLength(1);
    expect(punkte[0].closest("[data-zeile]")!.getAttribute("data-zeile")).toBe(id(3));
    expect(punkte[0].title).toBe("Optik/Skript.pdf, S. 87");
    expect(alle(".lb-skript-quelle")).toHaveLength(0);
    await act(async () => punkte[0].click());
    expect(aufrufe.at(-1)).toEqual({ befehl: "brett_ausschnitt_pdf", args: { quelle: "Optik/Skript.pdf" } });
    expect(gezeigt).toEqual([["Optik/Skript.pdf", 87, "ich"]]);
  });

  it("clicking a covered bar uncovers directly (#2009)", async () => {
    const zeilen = blatt.abschnitte.flatMap((a) => a.zeilen);
    zeilen.forEach((z, i) => Object.assign(z, { verdeckt: true, schicht: i < 2 ? "ansatz" : "zwischen" }));
    await zeige();
    const balken = alle(".lb-verdeckt");
    expect(balken).toHaveLength(zeilen.length);
    expect(balken[0].tagName).toBe("BUTTON");
    expect(balken[0].title).toBe("Click to uncover");
    await act(async () => balken[0].click());
    expect(aufrufe).toContainEqual({ befehl: "loesungsblatt_aufdecken", args: { id: blatt.id } });
    expect(alle(".lb-verdeckt")).toHaveLength(zeilen.length - 2);
  });

  it("covered Gegeben line with script keeps its clickable script dot without uncovering (#2000)", async () => {
    blatt.abschnitte[0].zeilen[1].verdeckt = true;
    blatt.abschnitte[0].zeilen[1].schicht = "ansatz";
    await zeige();
    const punkte = alle(".lb-punkt");
    expect(punkte).toHaveLength(1);
    expect(punkte[0].closest("[data-zeile]")!.getAttribute("data-zeile")).toBe(id(3));
    expect(punkte[0].title).toBe("Optik/Skript.pdf, S. 87");
    expect(alle(".lb-verdeckt")).toHaveLength(1);
    await act(async () => punkte[0].click());
    expect(aufrufe.some((a) => a.befehl === "loesungsblatt_aufdecken")).toBe(false);
    expect(gezeigt).toEqual([["Optik/Skript.pdf", 87, "ich"]]);
    expect(alle(".lb-verdeckt")).toHaveLength(1);
    await act(async () => q<HTMLButtonElement>(".lb-verdeckt").click());
    expect(aufrufe).toContainEqual({ befehl: "loesungsblatt_aufdecken", args: { id: blatt.id } });
    expect(alle(".lb-verdeckt")).toHaveLength(0);
  });

  it("explains a symbol on hover with its meaning and unit", async () => {
    await zeige();
    const sym = alle(".katex-html [data-symbol]");
    expect(sym.length).toBeGreaterThan(0);
    expect(sym.every((s) => s.textContent === "v")).toBe(true);
    expect(sym[0].title).toBe("speed of the atom [m/s]");
  });

  it("puts new lines at the bottom and moves nothing above", async () => {
    await zeige();
    const vorher = alle("[data-zeile]");
    blatt.abschnitte[2].zeilen.push({ id: id(13), art: "satz", text: "Done.", herkunft: "angesagt" });
    blatt.fassung++;
    await act(async () => verlauf!());
    const nachher = alle("[data-zeile]");
    expect(nachher.slice(0, vorher.length)).toEqual(vorher);
    expect(nachher.every((z, i) => i >= vorher.length || z.isSameNode(vorher[i]))).toBe(true);
    expect(nachher.at(-1)!.dataset.zeile).toBe(id(13));
  });

  it("narrow: text wraps and no formula scrolls (the board takes wheel and drag), nothing is cut", async () => {
    await zeige();
    const sheet = /\.brett-el\.brett-loesungsblatt\s*\{[^}]*/.exec(css)![0];
    expect(sheet).toContain("white-space: normal");
    expect(sheet).toContain("overflow-wrap: anywhere");
    expect(sheet).not.toMatch(/overflow:\s*hidden/);
    expect(/\.lb-scroll\s*\{[^}]*/.exec(css)![0]).not.toMatch(/overflow/);
    // Every set formula sits in its own line, which `passeFormelnAn` shrinks to fit.
    for (const k of alle(".lb-formel .katex")) expect(k.closest(".lb-scroll")).toBeTruthy();
  });

  it("on the board, the wheel over a line too wide even at half size scrolls that line, not the board", async () => {
    const stand = { id: "b1", titel: "Probe", elemente: [{ ...el, wer: "tutor" }], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    await act(async () => root.render(<BrettFlaeche stand={stand as unknown as BrettStand} />));
    const welt = q(".brett-welt");
    const vorher = welt.style.transform;
    const zeile = q(`[data-zeile="${id(14)}"] .lb-scroll`);
    zeile.classList.add("lb-zu-breit");
    await act(async () => zeile.firstElementChild!.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true })));
    expect(zeile.scrollLeft).toBe(40);
    expect(welt.style.transform).toBe(vorher);
    // Elsewhere on the sheet the wheel still moves the board.
    await act(async () => q(".lb-titel").dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true })));
    expect(welt.style.transform).not.toBe(vorher);
  });

  it("„↓ PDF“ sends the laid-out pages and the sheet beside the board, and says where it went (A1b)", async () => {
    await zeige();
    await act(async () => q<HTMLButtonElement>(".lb-pdf").click());
    await vi.waitFor(() => expect(document.querySelector(".lb-gespeichert, .fehler")).not.toBeNull());
    expect(document.querySelector(".fehler")?.textContent ?? "").toBe("");
    expect(aufrufe.find((a) => a.befehl === "loesungsblatt_pdf_speichern")).toEqual({ befehl: "loesungsblatt_pdf_speichern", args: { id: id(0), seiten: ["SEITE1", "SEITE2"], blatt: "BLATT8" } });
    expect(q(".lb-gespeichert").textContent).toContain("Problem 1a Lösung.pdf");
    // The button is no part of the sheet, so it is in no PDF.
    expect(q(".lb-pdf").closest(".lb-abschnitt")).toBeNull();
  });

  it("0.8.21, A2a, test point 7: a refused line changes nothing, and a failed read keeps the sheet it showed", async () => {
    await zeige();
    const vorher = box.innerHTML;
    // The core refused the tutor's line: the log moved, the sheet did not.
    await act(async () => verlauf!());
    expect(box.innerHTML).toBe(vorher);
    // A read that fails meanwhile (sync, lock) shows nothing wrong: the sheet stays.
    blatt = undefined as unknown as Loesungsblatt;
    await act(async () => verlauf!());
    expect(box.innerHTML).toBe(vorher);
    expect(box.textContent).not.toContain("gibt es auf diesem Gerät nicht");
  });

  it("the dot to the script stays a small dot: base.css gives every button a button's height", () => {
    expect(/^\.lb-punkt\s*\{[^}]*/m.exec(css)![0]).toMatch(/min-height:\s*0/);
  });

  it("says so when the sheet is not there", async () => {
    blatt = undefined as unknown as Loesungsblatt;
    await zeige();
    expect(q('[data-id="k1"]').textContent).toContain("gibt es auf diesem Gerät nicht");
  });

  it("prevents duplicate notes on rapid double Enter", async () => {
    await zeige();
    const zeile = alle(".lb-zeile")[0];
    await act(async () => zeile.querySelector<HTMLButtonElement>(".lb-notiz-neu")!.click());
    const feld = q<HTMLTextAreaElement>(".lb-notiz-feld textarea");
    await schreibe(feld, "einmal");
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(aufrufe.filter((a) => a.befehl === "loesungsblatt_notiz")).toHaveLength(1);
  });

  it("LB1987: defaults to standard, switches data-loesung-stil, persists in localStorage and syncs sibling tiles", async () => {
    await zeige();
    const kachel = () => q(".brett-loesungsblatt");
    const stilKnopf = (label: string) => alle(".lb-stilwahl button").find((b) => b.textContent === label)!;

    expect(kachel().dataset.loesungStil).toBe("standard");
    expect(stilKnopf("Standard").getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(LOESUNG_STIL_KEY)).toBeNull();

    await act(async () => stilKnopf("Kompakt").click());
    expect(kachel().dataset.loesungStil).toBe("kompakt");
    expect(stilKnopf("Kompakt").getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(LOESUNG_STIL_KEY)).toBe("kompakt");

    await act(async () => stilKnopf("Ausführlich").click());
    expect(kachel().dataset.loesungStil).toBe("ausfuehrlich");
    expect(stilKnopf("Ausführlich").getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(LOESUNG_STIL_KEY)).toBe("ausfuehrlich");

    // Two tiles on the same board stay in sync.
    await act(async () => {
      root.render(
        <>
          <LoesungsblattKachel el={{ ...el, id: "k1" }} style={{ width: 600 }} />
          <LoesungsblattKachel el={{ ...el, id: "k2" }} style={{ width: 600 }} />
        </>,
      );
    });
    const kacheln = alle(".brett-loesungsblatt");
    expect(kacheln.map((k) => k.dataset.loesungStil)).toEqual(["ausfuehrlich", "ausfuehrlich"]);
    await act(async () => kacheln[0].querySelectorAll<HTMLButtonElement>(".lb-stilwahl button")[1].click());
    expect(kacheln.map((k) => k.dataset.loesungStil)).toEqual(["kompakt", "kompakt"]);
  });

  it("LB1987: falls back to standard for invalid stored style and keeps the controls above the sheet so standard stays unchanged and nothing is covered", async () => {
    localStorage.setItem(LOESUNG_STIL_KEY, "ungueltig");
    const stilEl = document.createElement("style");
    stilEl.textContent = css;
    document.head.appendChild(stilEl);
    try {
      await zeige();
      expect(q(".brett-loesungsblatt").dataset.loesungStil).toBe("standard");
      expect(alle(".lb-stilwahl button").find((b) => b.textContent === "Standard")!.getAttribute("aria-pressed")).toBe("true");

      const kopfStil = getComputedStyle(q(".lb-kopf"));
      expect(kopfStil.position).toBe("absolute");
      expect(kopfStil.bottom).toBe("100%");
      expect(kopfStil.top).toBe("auto");
      expect(kopfStil.right).toMatch(/^0(?:px)?$/);
      expect(kopfStil.marginBottom).toMatch(/^(?:0px)?$/);
      const kopfRegel = /^\.lb-kopf\s*\{[^}]*/m.exec(css)?.[0] ?? "";
      expect(kopfRegel).not.toMatch(/margin-bottom/);
      expect(kopfRegel).toContain("bottom: 100%");
      expect(kopfRegel).toContain("top: auto");
      expect(kopfRegel).toContain("right: 0");
      expect(kopfRegel).toContain("padding-bottom: var(--s1)");
      expect(css).not.toMatch(/data-loesung-stil="standard"/);
    } finally {
      stilEl.remove();
    }
  });

  it("darkens embedded PDF task cut-outs only in dark mode so white canvases do not glare", () => {
    const hellRegel = /^\.lb-angabe-bild canvas:not\(\[hidden\]\)\s*\{[^}]*\}/m.exec(css)?.[0] ?? "";
    const dunkelRegel = /^:root\[data-theme="dunkel"\]\s+\.lb-angabe-bild canvas:not\(\[hidden\]\)\s*\{[^}]*\}/m.exec(css)?.[0] ?? "";
    expect(hellRegel).not.toMatch(/filter\s*:/);
    expect(dunkelRegel).toMatch(/filter\s*:\s*invert\([^)]+\)\s+hue-rotate\(180deg\)/);
  });

  it("BF-P14: 10 tiles sharing el.ziel share one beiVerlauf/loesungsblattLesen IPC, skip unchanged re-renders, sync mutations, and clean up on unmount (Karte 3291)", async () => {
    const zeilen = blatt.abschnitte.flatMap((a) => a.zeilen);
    zeilen.forEach((z, i) => Object.assign(z, { verdeckt: true, schicht: i < 2 ? "ansatz" : "zwischen" }));

    await act(async () => {
      root.render(
        <>
          {Array.from({ length: 10 }, (_, i) => (
            <LoesungsblattKachel key={i} el={{ ...el, id: `k-${i}` }} style={{ width: 600 }} />
          ))}
        </>,
      );
    });
    expect(alle(".brett-loesungsblatt")).toHaveLength(10);
    expect(aufrufe.filter((a) => a.befehl === "loesungsblatt_lesen")).toHaveLength(1);
    expect(verlauf).toBeTypeOf("function");

    // One beiVerlauf event with unchanged sheet: exactly 1 read IPC and 0 naechste_stufe IPCs.
    aufrufe.length = 0;
    await act(async () => verlauf!());
    expect(aufrufe.filter((a) => a.befehl === "loesungsblatt_lesen")).toHaveLength(1);
    expect(aufrufe.filter((a) => a.befehl === "loesungsblatt_naechste_stufe")).toHaveLength(0);

    // Same fassung with changed content still propagates to all 10 tiles.
    aufrufe.length = 0;
    blatt.notizen = [...(blatt.notizen ?? []), { id: "N-same-fassung", anker: { zeile: zeilen[0].id }, text: "neu" }];
    await act(async () => verlauf!());
    expect(aufrufe.filter((a) => a.befehl === "loesungsblatt_lesen")).toHaveLength(1);

    // Direct mutation on tile 0 updates all 10 sibling tiles consistently.
    const kacheln = alle(".brett-loesungsblatt");
    expect(kacheln.every((k) => k.querySelectorAll(".lb-verdeckt").length === zeilen.length)).toBe(true);
    await act(async () => kacheln[0].querySelector<HTMLButtonElement>(".lb-aufdecken")!.click());
    expect(kacheln.every((k) => k.querySelectorAll(".lb-verdeckt").length === zeilen.length - 2)).toBe(true);

    // Unmounting all tiles unsubscribes beiVerlauf cleanly.
    await act(async () => root.render(null));
    expect(verlauf).toBeUndefined();
  });

  it("BF-P14: passeFormelnAn batches resets, reads, and writes into 3 strict phases without read-after-write reflows (Karte 3291)", () => {
    const wurzel = document.createElement("div");
    const zeilenBreiten = [
      { frei: 200, formel: 120 },
      { frei: 200, formel: 300 },
      { frei: 200, formel: 500 },
      { frei: 200, formel: 180 },
    ];
    const phasen: ("reset" | "read" | "write")[] = [];
    const zeilen: HTMLElement[] = [];
    const formeln: HTMLElement[] = [];

    for (const { frei, formel: fBreit } of zeilenBreiten) {
      const zeile = document.createElement("div");
      zeile.className = "lb-scroll";
      const formel = document.createElement("span");
      zeile.appendChild(formel);
      wurzel.appendChild(zeile);
      zeilen.push(zeile);
      formeln.push(formel);

      const origRemove = zeile.classList.remove.bind(zeile.classList);
      zeile.classList.remove = (...tokens: string[]) => {
        phasen.push("reset");
        return origRemove(...tokens);
      };
      const origAdd = zeile.classList.add.bind(zeile.classList);
      zeile.classList.add = (...tokens: string[]) => {
        phasen.push("write");
        return origAdd(...tokens);
      };
      const origStyle = formel.style;
      origStyle.fontSize = "0.7em";
      const styleProxy = new Proxy(origStyle, {
        set(target, prop, value, receiver) {
          if (prop === "fontSize") phasen.push(value === "" ? "reset" : "write");
          return Reflect.set(target, prop, value, receiver);
        },
      });
      Object.defineProperty(formel, "style", { configurable: true, get: () => styleProxy });
      Object.defineProperty(zeile, "clientWidth", {
        configurable: true,
        get: () => {
          phasen.push("read");
          return frei;
        },
      });
      zeile.getBoundingClientRect = () => {
        phasen.push("read");
        return { width: frei, height: 20, top: 0, left: 0, right: frei, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      };
      formel.getBoundingClientRect = () => {
        phasen.push("read");
        return { width: fBreit, height: 20, top: 0, left: 0, right: fBreit, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      };
    }

    passeFormelnAn(wurzel);

    const ersteRead = phasen.indexOf("read");
    const letzteRead = phasen.lastIndexOf("read");
    const ersteWrite = phasen.indexOf("write");
    const letzteReset = phasen.lastIndexOf("reset");
    expect(ersteRead).toBeGreaterThan(-1);
    expect(ersteWrite).toBeGreaterThan(-1);
    expect(letzteReset).toBeLessThan(ersteRead);
    expect(letzteRead).toBeLessThan(ersteWrite);

    expect(formeln[0].style.fontSize).toBe("");
    expect(zeilen[0].classList.contains("lb-zu-breit")).toBe(false);
    expect(formeln[1].style.fontSize).toBe("0.65em");
    expect(zeilen[1].classList.contains("lb-zu-breit")).toBe(false);
    expect(formeln[2].style.fontSize).toBe("0.5em");
    expect(zeilen[2].classList.contains("lb-zu-breit")).toBe(true);
    expect(formeln[3].style.fontSize).toBe("");
    expect(zeilen[3].classList.contains("lb-zu-breit")).toBe(false);
  });
});

describe("Lösungsblatt als PDF (A1b)", () => {
  it("breaks pages between blocks, as late as the page allows, and cuts only a block taller than a page", async () => {
    const { seitenUmbrueche } = await import("./loesungsblatt-pdf");
    const b = (oben: number, unten: number) => ({ oben, unten });
    expect(seitenUmbrueche([b(0, 50)], 80, 100)).toEqual([80]);
    // The line 90–130 does not fit on page 1: the page ends after the line before it.
    expect(seitenUmbrueche([b(0, 40), b(40, 90), b(90, 130), b(130, 170)], 170, 100)).toEqual([90, 170]);
    // Pages after the first keep room at the top.
    expect(seitenUmbrueche([b(0, 90), b(90, 170), b(170, 190)], 190, 100, 20)).toEqual([90, 170, 190]);
    // One block taller than a page is cut where the page ends.
    expect(seitenUmbrueche([b(0, 250)], 250, 100)).toEqual([100, 200, 250]);
  });
});

describe("Backward Fading im Lösungsblatt (#2123)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  it("zeigt die Stufen-Anzeige nur für aktives Fading außerhalb des Drucks und übernimmt `verdeckt` unverändert vom Kern", async () => {
    const basis = beispiel();
    const blatt: Loesungsblatt = {
      ...basis,
      sprache: "de",
      abschnitte: basis.abschnitte.map((a, ai) =>
        a.art === "schritt" && ai === 2
          ? { ...a, zeilen: a.zeilen.map((z, zi) => (zi === a.zeilen.length - 1 ? { ...z, verdeckt: true, schicht: "ergebnis" } : z)) }
          : a,
      ),
    };
    const onAufdecken = vi.fn();

    await act(async () => {
      root.render(<BlattInhalt blatt={blatt} oeffne={() => {}} onAufdecken={onAufdecken} ausblendStufe="letzter_schritt_fehlt" />);
    });
    expect(box.querySelector(".lb-ausblend-stufe")?.textContent).toBe("Letzter Schritt verdeckt");
    const balken = [...box.querySelectorAll<HTMLButtonElement>("button.lb-verdeckt")];
    expect(balken).toHaveLength(1);
    await act(async () => balken[0].click());
    expect(onAufdecken).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<BlattInhalt blatt={blatt} oeffne={() => {}} ausblendStufe="freie_aufgabe" />);
    });
    expect(box.querySelector(".lb-ausblend-stufe")).toBeNull();

    await act(async () => {
      root.render(<BlattInhalt blatt={blatt} oeffne={() => {}} ausblendStufe="letzte_zwei_fehlen" druck />);
    });
    expect(box.querySelector(".lb-ausblend-stufe")).toBeNull();
  });
});

describe("Schreibort & Korrigieren im Lösungsblatt (WBB1)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    aufrufe.length = 0;
    blatt = beispiel();
  });

  afterEach(async () => {
    const { plan } = await import("../lektion");
    plan.leere();
    await act(async () => root.unmount());
    box.remove();
  });

  it("opens SchreibLeinwand by default when uebung.schreibort is unset and respects planStand.schreibort='papier'", async () => {
    const { plan } = await import("../lektion");
    const stand = { id: "B-SCHREIB", titel: "Übung", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;

    await act(async () => {
      root.render(
        <BrettKontext.Provider value={stand}>
          <LoesungsblattKachel el={el} style={{ width: 600 }} />
        </BrettKontext.Provider>,
      );
    });
    await act(async () => {
      await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
    });
    expect(box.querySelector(".lb-schreibblatt-knopf")?.getAttribute("aria-pressed")).toBe("true");

    // Global storage set to "app" must NOT override an exercise started on paper.
    localStorage.setItem("uebung.schreibort", "app");
    const papierStand = {
      id: "B-PAPIER",
      titel: "Übung Papier",
      elemente: [el],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    } as unknown as BrettStand;
    const origInvoke = (await import("@tauri-apps/api/core")).invoke;
    vi.mocked(origInvoke);
    const spy = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P-PAP",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schreibort: "papier",
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    });
    try {
      await act(async () => {
        root.render(
          <BrettKontext.Provider value={papierStand}>
            <LoesungsblattKachel el={{ ...el, id: "k2" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      expect(box.querySelector(".lb-schreibblatt-knopf")?.getAttribute("aria-pressed")).toBe("false");
    } finally {
      spy.mockRestore();
    }
  });

  it("Korrigieren sends RECHENWEG_VERGLEICHEN via sendeAnTutor instead of hijacking hilfe and reports when no tutor listens", async () => {
    const { plan } = await import("../lektion");
    const { hoereTutorAnfragen } = await import("../../tutor/anfrage");
    const { RECHENWEG_VERGLEICHEN } = await import("../uebung");
    const stand = { id: "B-KORR", titel: "Übung Korrektur", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const spy = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P-KORR",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schreibort: "app",
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    });
    try {
      await act(async () => {
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={{ ...el, id: "k-korr" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      const knopf = box.querySelector<HTMLButtonElement>('[data-testid="lb-korrigieren"]');
      expect(knopf).not.toBeNull();

      // Without a listening tutor: shows honest status message.
      await act(async () => knopf!.click());
      await act(async () => {
        await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
      });
      expect(box.textContent).toContain("Der Tutor ist hier gerade nicht da.");

      // With a listening tutor: receives RECHENWEG_VERGLEICHEN.
      const empfangen: { aktion: string; text: string }[] = [];
      const abmelden = hoereTutorAnfragen((a) => empfangen.push(a));
      try {
        await act(async () => knopf!.click());
        await act(async () => {
          await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete();
        });
        expect(empfangen).toEqual([{ aktion: "weiter", text: RECHENWEG_VERGLEICHEN }]);
      } finally {
        abmelden();
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("Korrigieren shows a hint when Live-Blick starteBlatt returns false while a tutor listens", async () => {
    const { plan } = await import("../lektion");
    const { hoereTutorAnfragen } = await import("../../tutor/anfrage");
    const { uebungLiveBlick } = await import("../../liveblick/uebungBruecke");
    const { erstelleSchreibblatt, speichereSchreibblatt } = await import("../stift");
    const stand = { id: "B-FAIL", titel: "Übung Fehler", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const spy = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P-FAIL",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schreibort: "app",
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    });
    const daten = erstelleSchreibblatt(blatt.id);
    daten.seiten[0].striche = [{ id: "s1", werkzeug: "stift", farbe: "#111111", breite: 2, punkte: [{ x: 10, y: 10, druck: 0.5 }, { x: 40, y: 10, druck: 0.5 }] }] as never;
    speichereSchreibblatt(daten);
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(new Proxy({}, { get: (o, k) => (o as Record<PropertyKey, unknown>)[k] ?? (() => {}) }) as never);
    const urlSpy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
    const abHost = uebungLiveBlick.registriereHost(() => {}, {
      starten: async () => false,
      frame: async () => {},
      stoppen: async () => {},
    });
    const abTutor = hoereTutorAnfragen(() => {});
    try {
      await act(async () => {
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={{ ...el, id: "k-fail" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="lb-korrigieren"]')!.click());
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
      expect(box.textContent).toContain("Das Schreibblatt konnte nicht an den Live-Blick übergeben werden.");
    } finally {
      abTutor();
      abHost();
      spy.mockRestore();
      ctxSpy.mockRestore();
      urlSpy.mockRestore();
      localStorage.clear();
    }
  });

  it("Korrigieren sends the active page to the Live-Blick, on the first click and again while it runs", async () => {
    const { plan } = await import("../lektion");
    const { hoereTutorAnfragen } = await import("../../tutor/anfrage");
    const { uebungLiveBlick } = await import("../../liveblick/uebungBruecke");
    const { erstelleSchreibblatt, fuegeSeiteHinzu, speichereSchreibblatt } = await import("../stift");
    const stand = { id: "B-SEITE", titel: "Übung Seiten", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const spy = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P-SEITE",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schreibort: "app",
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    });
    // Every canvas "image" lists the numbers drawn on it, so a page is known by its stroke's coordinates.
    const gemalt = new WeakMap<object, number[]>();
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      const zahlen: number[] = [];
      gemalt.set(this, zahlen);
      return new Proxy({} as Record<string | symbol, unknown>, {
        get: (o, k) => o[k] ?? ((...a: unknown[]) => void zahlen.push(...a.filter((x): x is number => typeof x === "number"))),
      }) as never;
    });
    const urlSpy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
      return `data:image/png;zahlen,${(gemalt.get(this) ?? []).join(",")}`;
    });
    const strich = (sid: string, x: number) => ({
      id: sid,
      werkzeug: "stift" as const,
      farbe: "#111111",
      breite: 2,
      punkte: [
        { x, y: x, druck: 0.5 },
        { x: x + 40, y: x, druck: 0.5 },
      ],
    });
    const blattId = blatt.id;
    const zwei = fuegeSeiteHinzu(erstelleSchreibblatt(blattId));
    zwei.seiten[0].striche = [strich("s1", 211)] as never;
    zwei.seiten[1].striche = [strich("s2", 433)] as never;
    expect(zwei.aktiveSeite).toBe(1);
    speichereSchreibblatt(zwei);

    const ablauf: string[] = [];
    const starten = vi.fn(async (_w: { seite?: number | null }, bild: string) => (ablauf.push(`start ${bild}`), true));
    const abHost = uebungLiveBlick.registriereHost(() => {}, {
      starten: starten as never,
      frame: async (bild) => {
        await Promise.resolve();
        ablauf.push(`frame ${bild}`);
      },
      stoppen: async () => {},
    });
    const abTutor = hoereTutorAnfragen(() => ablauf.push("tutor"));
    const fertig = () => act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
    try {
      await act(async () => {
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={{ ...el, id: "k-seite" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await fertig();
      const knopf = box.querySelector<HTMLButtonElement>('[data-testid="lb-korrigieren"]')!;
      await act(async () => knopf.click());
      await fertig();
      expect(ablauf.map((a) => a.split(" ")[0])).toEqual(["start", "tutor"]);
      expect(starten.mock.calls[0][0].seite).toBe(2);
      ablauf.push("--");
      await act(async () => knopf.click());
      await fertig();
      const danach = ablauf.slice(ablauf.indexOf("--") + 1);
      expect(danach.map((a) => a.split(" ")[0])).toEqual(["frame", "tutor"]);
      for (const bild of [ablauf[0], danach[0]]) {
        expect(bild).toContain("433");
        expect(bild).not.toContain("211");
      }
    } finally {
      abTutor();
      abHost();
      spy.mockRestore();
      ctxSpy.mockRestore();
      urlSpy.mockRestore();
      localStorage.clear();
    }
  });

  it("Korrigieren falls back to the last written page when the active page is blank (VF-14, Karte 3169)", async () => {
    const { plan } = await import("../lektion");
    const { hoereTutorAnfragen } = await import("../../tutor/anfrage");
    const { uebungLiveBlick } = await import("../../liveblick/uebungBruecke");
    const { erstelleSchreibblatt, fuegeSeiteHinzu, speichereSchreibblatt } = await import("../stift");
    const stand = { id: "B-FALLBACK", titel: "Übung Fallback", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const spy = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P-FALLBACK",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schreibort: "app",
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    });
    const gemalt = new WeakMap<object, number[]>();
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      const zahlen: number[] = [];
      gemalt.set(this, zahlen);
      return new Proxy({} as Record<string | symbol, unknown>, {
        get: (o, k) => o[k] ?? ((...a: unknown[]) => void zahlen.push(...a.filter((x): x is number => typeof x === "number"))),
      }) as never;
    });
    const urlSpy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockImplementation(function (this: HTMLCanvasElement) {
      return `data:image/png;zahlen,${(gemalt.get(this) ?? []).join(",")}`;
    });
    const strich = (sid: string, x: number) => ({
      id: sid,
      werkzeug: "stift" as const,
      farbe: "#111111",
      breite: 2,
      punkte: [
        { x, y: x, druck: 0.5 },
        { x: x + 40, y: x, druck: 0.5 },
      ],
    });
    // Pages 1 and 2 have strokes, active page 3 is blank -> must export page 2 (1-based: 2).
    const drei = fuegeSeiteHinzu(fuegeSeiteHinzu(erstelleSchreibblatt(blatt.id)));
    drei.seiten[0].striche = [strich("s1", 211)] as never;
    drei.seiten[1].striche = [strich("s2", 433)] as never;
    expect(drei.aktiveSeite).toBe(2);
    expect(drei.seiten[2].striche).toHaveLength(0);
    speichereSchreibblatt(drei);

    const ablauf: string[] = [];
    const starten = vi.fn(async (_w: { seite?: number | null }, bild: string) => (ablauf.push(`start ${bild}`), true));
    const abHost = uebungLiveBlick.registriereHost(() => {}, {
      starten: starten as never,
      frame: async (bild) => {
        await Promise.resolve();
        ablauf.push(`frame ${bild}`);
      },
      stoppen: async () => {},
    });
    const abTutor = hoereTutorAnfragen(() => ablauf.push("tutor"));
    const fertig = () => act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
    try {
      await act(async () => {
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={{ ...el, id: "k-fallback" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await fertig();
      const knopf = box.querySelector<HTMLButtonElement>('[data-testid="lb-korrigieren"]')!;
      await act(async () => knopf.click());
      await fertig();
      expect(ablauf.map((a) => a.split(" ")[0])).toEqual(["start", "tutor"]);
      expect(starten.mock.calls[0][0].seite).toBe(2);
      ablauf.push("--");
      await act(async () => knopf.click());
      await fertig();
      const danach = ablauf.slice(ablauf.indexOf("--") + 1);
      expect(danach.map((a) => a.split(" ")[0])).toEqual(["frame", "tutor"]);
      for (const bild of [ablauf[0], danach[0]]) {
        expect(bild).toContain("433");
        expect(bild).not.toContain("211");
      }
    } finally {
      abTutor();
      abHost();
      spy.mockRestore();
      ctxSpy.mockRestore();
      urlSpy.mockRestore();
      localStorage.clear();
    }
  });

  it("Korrigieren does not send to tutor and shows a calm hint when both writing sheet and own notes are empty (#2915)", async () => {
    const { plan } = await import("../lektion");
    const { hoereTutorAnfragen } = await import("../../tutor/anfrage");
    const { uebungLiveBlick } = await import("../../liveblick/uebungBruecke");
    const { erstelleSchreibblatt, fuegeSeiteHinzu, speichereSchreibblatt } = await import("../stift");
    blatt.notizen = [];
    // Even an extra blank page without strokes has no calculation yet.
    speichereSchreibblatt(fuegeSeiteHinzu(erstelleSchreibblatt(blatt.id)));
    const stand = { id: "B-LEER", titel: "Übung Leer", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const spy = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P-LEER",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schreibort: "app",
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    });
    const starten = vi.fn(async () => true);
    const frame = vi.fn(async () => {});
    const abHost = uebungLiveBlick.registriereHost(() => {}, {
      starten,
      frame,
      stoppen: async () => {},
    });
    const empfangen: { aktion: string; text: string }[] = [];
    const abTutor = hoereTutorAnfragen((a) => empfangen.push(a));
    try {
      await act(async () => {
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={{ ...el, id: "k-leer" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="lb-korrigieren"]')!.click());
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));

      expect(empfangen).toEqual([]);
      expect(starten).not.toHaveBeenCalled();
      expect(frame).not.toHaveBeenCalled();
      expect(box.querySelector('p.gedaempft[role="status"]')?.textContent).toBe(
        "Schreib oder skizziere erst deinen Rechenweg aufs Blatt, bevor du korrigieren lässt.",
      );
    } finally {
      abTutor();
      abHost();
      spy.mockRestore();
      localStorage.clear();
    }
  });

  it("Korrigieren sends normally when the learner has strokes without notes or a text note without strokes (#2915)", async () => {
    const { plan } = await import("../lektion");
    const { hoereTutorAnfragen } = await import("../../tutor/anfrage");
    const { RECHENWEG_VERGLEICHEN } = await import("../uebung");
    const { uebungLiveBlick } = await import("../../liveblick/uebungBruecke");
    const { erstelleSchreibblatt, speichereSchreibblatt } = await import("../stift");
    const stand = { id: "B-INHALT", titel: "Übung Inhalt", elemente: [el], fremde: [], verbindungen: [], schritte: [], gemeldet: [] } as unknown as BrettStand;
    const spy = vi.spyOn(plan, "stand").mockReturnValue({
      plan: "P-INHALT",
      ablauf: "uebung",
      fertig: false,
      selbst: true,
      schreibort: "app",
      schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
    });
    const ctxSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(new Proxy({}, { get: (o, k) => (o as Record<PropertyKey, unknown>)[k] ?? (() => {}) }) as never);
    const urlSpy = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,");
    const abHost = uebungLiveBlick.registriereHost(() => {}, {
      starten: async () => true,
      frame: async () => {},
      stoppen: async () => {},
    });
    const empfangen: { aktion: string; text: string }[] = [];
    const abTutor = hoereTutorAnfragen((a) => empfangen.push(a));
    try {
      // Case 1: strokes on the writing sheet, no notes on the solution sheet.
      blatt.notizen = [];
      const daten = erstelleSchreibblatt(blatt.id);
      daten.seiten[0].striche = [{ id: "s1", werkzeug: "stift", farbe: "#111111", breite: 2, punkte: [{ x: 10, y: 10, druck: 0.5 }, { x: 40, y: 10, druck: 0.5 }] }] as never;
      speichereSchreibblatt(daten);

      await act(async () => {
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={{ ...el, id: "k-striche" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="lb-korrigieren"]')!.click());
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
      expect(empfangen).toEqual([{ aktion: "weiter", text: RECHENWEG_VERGLEICHEN }]);
      expect(box.querySelector('p.gedaempft[role="status"]')).toBeNull();

      // Case 2: empty writing sheet, but learner wrote a text note on a visible line.
      empfangen.length = 0;
      localStorage.clear();
      blatt = beispiel();
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => {
        root.render(
          <BrettKontext.Provider value={stand}>
            <LoesungsblattKachel el={{ ...el, id: "k-notiz" }} style={{ width: 600 }} />
          </BrettKontext.Provider>,
        );
      });
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
      await act(async () => box.querySelector<HTMLButtonElement>('[data-testid="lb-korrigieren"]')!.click());
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
      expect(empfangen).toEqual([{ aktion: "weiter", text: RECHENWEG_VERGLEICHEN }]);
      expect(box.querySelector('p.gedaempft[role="status"]')).toBeNull();
    } finally {
      abTutor();
      abHost();
      spy.mockRestore();
      ctxSpy.mockRestore();
      urlSpy.mockRestore();
      localStorage.clear();
    }
  });

  it("strips stored ASCII control characters from task text and fallback (#2945)", async () => {
    expect(bereinigeAngabeText("a\u0000b\u0008c\td\ne\u000bf\u000cg\rh\u0012i\u0013j\u001fk")).toBe("abc\td\nefg\rhijk");
    const mitSteuerzeichen = "Bestimme \u0012x\u0013 und \u0000y\u001f.\nZweite\tZeile";
    await act(async () => {
      root.render(<LoesungsblattKachel el={{ ...el, angabe: mitSteuerzeichen }} style={{ width: 600 }} />);
    });
    await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
    const text = box.querySelector(".lb-angabe-text")?.textContent ?? "";
    expect(text).toContain("Bestimme x und y.");
    expect(text).toContain("Zweite\tZeile");
    expect(text).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  });

  it("strips stored ASCII control characters from PDF cut-out fallback text (#2945)", async () => {
    const mitSteuerzeichen = "Aufgabe \u00121\u0013: \u0002Loesung";
    await act(async () => {
      root.render(
        <LoesungsblattKachel
          el={{
            ...el,
            angabe: mitSteuerzeichen,
            ausschnitte: [{ quelle: "Optik/Fehlt.pdf", seite: 1, bereich: { x: 0, y: 0, b: 1, h: 1 } }],
          }}
          style={{ width: 600 }}
        />,
      );
    });
    await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));
    const text = box.querySelector(".lb-angabe-text")?.textContent ?? "";
    expect(text).toContain("Aufgabe 1: Loesung");
    expect(text).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  });

  it("FB3461: explains Handschrift-Blatt and Handballenschutz buttons clearly in DE and EN without label wrapping", async () => {
    const { setzeAppSprache } = await import("../../einstellungen/appSprache");
    const { leereHandballenFuerTest } = await import("../stift");
    leereHandballenFuerTest();
    try {
      setzeAppSprache("de");
      await act(async () => {
        root.render(<LoesungsblattKachel el={{ ...el, b: 80, h: 113 }} style={{ width: 800 }} />);
      });
      await act(async () => void (await (window as unknown as HappyWindow).happyDOM.whenAsyncComplete()));

      const stiftKnopf = () => box.querySelector<HTMLButtonElement>(".lb-nur-stift");
      const blattKnopf = box.querySelector<HTMLButtonElement>(".lb-schreibblatt-knopf")!;
      expect(stiftKnopf()!.textContent).toBe("Handballenschutz");
      expect(stiftKnopf()!.title).toContain("Handballen-Schutz");
      expect(stiftKnopf()!.title).toContain("Nur der Stift zeichnet");
      expect(blattKnopf.textContent).toBe("Handschrift-Blatt");
      expect(blattKnopf.title).toContain("Handschrift-Blatt ausblenden");

      await act(async () => stiftKnopf()!.click());
      expect(stiftKnopf()!.title).toContain("Handballen-Schutz aktiv");

      await act(async () => setzeAppSprache("en"));
      expect(stiftKnopf()!.textContent).toBe("Palm rejection");
      expect(stiftKnopf()!.title).toContain("Palm rejection active");
      expect(blattKnopf.textContent).toBe("Handwriting pad");
      expect(blattKnopf.title).toContain("Hide handwriting pad");

      // Karte 3505: closing the handwriting pad hides "Nur Stift" / Handballenschutz.
      await act(async () => blattKnopf.click());
      expect(blattKnopf.title).toContain("Show handwriting pad");
      expect(stiftKnopf()).toBeNull();

      const kopfKnoepfe = /\.lb-pdf,\s*\.lb-nur-stift,\s*\.lb-schreibblatt-knopf\s*\{[^}]*\}/.exec(css)?.[0] ?? "";
      expect(kopfKnoepfe).toContain("white-space: nowrap");
    } finally {
      setzeAppSprache("de");
      leereHandballenFuerTest();
    }
  });
});
