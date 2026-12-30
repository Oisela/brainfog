// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BildKontext } from "../bild/BildDialog";
import { BrettAbspielen } from "./BrettAbspielen";
import { dateiKachel, webKachel } from "./flaeche";
import { bild, werkzeug } from "./werkzeug";
import { setzeTutorAnfragenZurueck } from "../tutor/anfrage";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

const protokoll = vi.hoisted(() => vi.fn(async (_befehl: string, _a?: unknown) => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: protokoll }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer;

const BILD_EL: BrettLiegend = {
  art: "bild",
  id: "BILD1",
  pfad: "anhang/wb/Strahlengang.png",
  text: "Strahlengang",
  wer: "ich",
  x: 10,
  y: 10,
  b: 30,
  h: 20,
};

const HINDERNIS: BrettLiegend = {
  art: "text",
  id: "TXT1",
  text: "Merksatz",
  wer: "tutor",
  x: 50,
  y: 10,
};

const STAND: BrettStand = {
  id: "01M75B37ZQ8M2XKD3T1F4HVP99",
  titel: "Whiteboard-Paket",
  elemente: [BILD_EL, HINDERNIS],
  verbindungen: [],
  fremde: [],
  schritte: [],
  gemeldet: [],
};

describe("Whiteboard-Paket FB2449 (#2449, #2450, #2451, #2459)", () => {
  let box: HTMLDivElement;
  let root: Root;
  let vorher: (readonly [string, PropertyDescriptor | undefined])[];
  let zeigeLag = false;
  const aendern = vi.fn(async (_e: Record<string, unknown>) => STAND);

  const zeige = (stand: BrettStand) =>
    act(async () =>
      root.render(
        <BildKontext.Provider value={async () => PNG}>
          <BrettAbspielen stand={stand} aendern={aendern} />
        </BildKontext.Provider>,
      ),
    );

  beforeEach(async () => {
    zeigeLag = false;
    const zahl = (n: HTMLElement, k: "left" | "top" | "width" | "height") => parseFloat(n.style[k]) || 0;
    const masse = {
      // Simulate mid-transition offsetLeft/offsetTop lagging behind style.left/style.top when `zeigeLag` is active.
      offsetLeft: (n: HTMLElement) => (zeigeLag && n.dataset.id === "BILD1" ? 100 : zahl(n, "left")),
      offsetTop: (n: HTMLElement) => (zeigeLag && n.dataset.id === "BILD1" ? 100 : zahl(n, "top")),
      offsetWidth: (n: HTMLElement) => zahl(n, "width") || 300,
      offsetHeight: (n: HTMLElement) => zahl(n, "height") || 200,
    };
    vorher = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(masse)) {
      Object.defineProperty(HTMLElement.prototype, k, {
        configurable: true,
        get(this: HTMLElement) {
          return f(this);
        },
      });
    }
    localStorage.clear();
    aendern.mockClear();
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
    setzeTutorAnfragenZurueck();
    for (const [k, d] of vorher) {
      if (d) Object.defineProperty(HTMLElement.prototype, k, d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    }
  });

  const raum = () => box.querySelector<HTMLElement>(".brett-raum")!;
  const stueck = (id: string) => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  const kamera = () =>
    /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/
      .exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!
      .slice(1)
      .map(Number);
  const zeiger = (ziel: Element, typ: string, x: number, y: number) =>
    act(async () =>
      void ziel.dispatchEvent(
        new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y }),
      ),
    );

  it("#2449: moves tile and its .kachel-datei title together on collision evasion even during CSS transition", async () => {
    const [, , k] = kamera();
    // Drag BILD1 (x=10, b=30 -> [100..400]) onto HINDERNIS (x=50, b=30 -> [500..800]) by +450 world px.
    zeigeLag = true;
    await zeiger(stueck("BILD1"), "pointerdown", 100, 100);
    await zeiger(raum(), "pointermove", 100 + 450 * k, 100);
    await zeiger(raum(), "pointerup", 100 + 450 * k, 100);

    expect(aendern).toHaveBeenCalledTimes(1);
    const ev = aendern.mock.calls[0][0] as { art: string; id: string; felder: { x: number; y: number } };
    expect(ev.art).toBe("brett_aendere");
    expect(ev.id).toBe("BILD1");
    // Must not overlap HINDERNIS [50..80, 10..30] with 1-unit gap.
    const { x, y } = ev.felder;
    expect(x + 30 + 1 <= 50 || 80 + 1 <= x || y + 20 + 1 <= 10 || 30 + 1 <= y).toBe(true);

    // Backend returns the updated board while the CSS transition is still in flight (offsetLeft lags at 100).
    await zeige({
      ...STAND,
      elemente: STAND.elemente.map((e) => (e.id === "BILD1" ? { ...e, x, y } : e)),
    });

    const titel = box.querySelector<HTMLElement>('.kachel-datei[data-fuer="BILD1"]')!;
    expect(titel).not.toBeNull();
    expect(titel.style.left).toBe(`${x * 10}px`);
    expect(titel.style.top).toBe(`${y * 10}px`);
  });

  it("#2450: double-clicking an image tile opens the fullscreen lightbox and closes via Esc, button, or backdrop", async () => {
    const kachel = stueck("BILD1");
    expect(document.querySelector(".bild-dialog")).toBeNull();

    await act(async () => {
      kachel.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const dialog = document.querySelector<HTMLElement>(".bild-dialog");
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute("role")).toBe("dialog");
    expect(dialog!.querySelector("img")?.getAttribute("alt")).toBe("Strahlengang");

    // Close with Escape
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector(".bild-dialog")).toBeNull();

    // Re-open and close via close button
    await act(async () => {
      kachel.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    const zu = document.querySelector<HTMLButtonElement>(".bild-dialog-zu")!;
    await act(async () => {
      zu.click();
    });
    expect(document.querySelector(".bild-dialog")).toBeNull();

    // Re-open and close via backdrop click
    await act(async () => {
      kachel.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await act(async () => {
      document.querySelector<HTMLElement>(".bild-dialog")!.click();
    });
    expect(document.querySelector(".bild-dialog")).toBeNull();
  });

  it("#2450: captures pointer on the image tile itself and ignores double-click outside schieben tool", async () => {
    const kachel = stueck("BILD1");
    const kachelFang = vi.fn();
    const raumFang = vi.fn();
    kachel.setPointerCapture = kachelFang;
    raum().setPointerCapture = raumFang;

    await zeiger(kachel, "pointerdown", 120, 120);
    expect(kachelFang).toHaveBeenCalledWith(1);
    expect(raumFang).not.toHaveBeenCalled();

    await act(async () => {
      werkzeug.setze("radierer");
      kachel.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(document.querySelector(".bild-dialog")).toBeNull();
  });

  it("#2451: harmonized, readable default sizes for new PDF, Markdown, whiteboard, web, and image tiles", () => {
    const notiz = dateiKachel("notiz", "N1", 0, 0, "n1").element as { b: number; h: number };
    const pdf = dateiKachel("pdf", "P1", 0, 0, "p1").element as { b: number; h: number };
    const brett = dateiKachel("brett", "B1", 0, 0, "b1").element as { b: number; h: number };
    const web = webKachel("https://example.org", 0, 0, "w1")!.element as { b: number; h: number };
    const querBild = bild("anhang/wb/a.png", 1600, 900, 0, 0, "i1").element as { b: number; h: number };
    const hochBild = bild("anhang/wb/b.png", 600, 1200, 0, 0, "i2").element as { b: number; h: number };

    expect(notiz).toMatchObject({ b: 60, h: 85 });
    expect(Math.abs(notiz.h / notiz.b - 297 / 210)).toBeLessThan(0.01);
    expect(pdf).toMatchObject({ b: 56, h: 76 });
    expect(brett).toMatchObject({ b: 40, h: 28 });
    expect(web).toMatchObject({ b: 40, h: 30 });
    expect(querBild.b).toBeLessThanOrEqual(40);
    expect(hochBild.h).toBeLessThanOrEqual(48);
    expect(pdf.h / pdf.b).toBeGreaterThan(1.25);
  });

  it("#2459: clicking the whiteboard zoom percentage resets zoom directly to 100 %", async () => {
    const zoomKnopf = box.querySelector<HTMLElement>('.brett-zoom[role="button"]');
    expect(zoomKnopf).not.toBeNull();
    expect(zoomKnopf!.title).toBe("Auf 100 % zurücksetzen");

    const plus = box.querySelector<HTMLButtonElement>('button[aria-label="Vergrößern"]')!;
    await act(async () => {
      plus.click();
      plus.click();
    });
    expect(zoomKnopf!.textContent).not.toBe("100 %");

    await act(async () => {
      zoomKnopf!.click();
    });
    expect(zoomKnopf!.textContent).toBe("100 %");
    expect(kamera()[2]).toBeCloseTo(1, 5);
  });
});
