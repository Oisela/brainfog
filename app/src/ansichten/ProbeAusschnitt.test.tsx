// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Teilaufgabe } from "../api";

const mocks = vi.hoisted(() => ({
  pdfLesen: vi.fn<(datei: string) => Promise<Uint8Array>>(),
  ladePdf: vi.fn(),
}));

vi.mock("../api", async (orig) => {
  const real = await orig<typeof import("../api")>();
  return { ...real, pdfLesen: mocks.pdfLesen };
});

vi.mock("./pdf-laden", () => ({
  ladePdf: mocks.ladePdf,
}));

import { AusschnittBild, mitAusschnitt, ProbeAusschnitte } from "./ProbeAusschnitt";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}

describe("ProbeAusschnitt", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.pdfLesen.mockReset();
    mocks.ladePdf.mockReset();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });

  const teil = (nr: string, punkte: number, ausschnitt: Teilaufgabe["ausschnitt"]): Teilaufgabe => ({
    nr,
    punkte,
    typ: null,
    familie: null,
    hauptknoten: null,
    themen: [],
    ausschnitt,
  });

  it("mitAusschnitt is true only when at least one part has both ausschnitt and a known file location", () => {
    const orte = new Map([["1a", { datei: "blatt.pdf", seite: 1 }]]);
    const ohneAusschnitt = teil("1a", 2, null);
    const mit = teil("1a", 2, { x: 0, y: 0, b: 0.5, h: 0.2 });
    const fremd = teil("2b", 2, { x: 0, y: 0, b: 0.5, h: 0.2 });

    expect(mitAusschnitt(null, orte)).toBe(false);
    expect(mitAusschnitt([], orte)).toBe(false);
    expect(mitAusschnitt([ohneAusschnitt, fremd], orte)).toBe(false);
    expect(mitAusschnitt([ohneAusschnitt, mit], orte)).toBe(true);
  });

  it("shares one loaded PDF across concurrent cut-outs, serializes drawing, and closes only after the last finishes", async () => {
    const d1 = deferred<void>();
    const d2 = deferred<void>();
    const reihenfolge: string[] = [];
    const schliesse = vi.fn();
    const zeichne = vi.fn((seite: number, _canvas: HTMLCanvasElement, breite: number) => {
      reihenfolge.push(`start-${seite}@${breite}`);
      return (seite === 1 ? d1.promise : d2.promise).then(() => {
        reihenfolge.push(`ende-${seite}`);
      });
    });

    mocks.pdfLesen.mockResolvedValue(new Uint8Array([1, 2, 3]));
    mocks.ladePdf.mockResolvedValue({ seiten: 4, zeichne, schliesse });

    await act(async () => {
      root.render(
        <>
          <AusschnittBild ort={{ datei: "shared.pdf", seite: 1 }} bereich={{ x: 0, y: 0, b: 0.5, h: 0.3 }} nr="1a" />
          <AusschnittBild ort={{ datei: "shared.pdf", seite: 2 }} bereich={{ x: 0, y: 0.4, b: 0.05, h: 0.3 }} nr="1b" />
        </>,
      );
      await flush();
    });

    // Only one load for both cut-outs; second draw waits for the first in the chain.
    expect(mocks.pdfLesen).toHaveBeenCalledTimes(1);
    expect(mocks.ladePdf).toHaveBeenCalledTimes(1);
    expect(reihenfolge).toEqual(["start-1@1440"]);
    expect(schliesse).not.toHaveBeenCalled();

    // Finish first draw: doc must stay open for the second cut-out.
    await act(async () => {
      d1.resolve();
      await flush();
    });
    expect(schliesse).not.toHaveBeenCalled();
    // Tiny cut-out width (0.05 -> 720 / 0.05 = 14400) is clamped to HOECHSTENS_PX (2400).
    expect(reihenfolge).toEqual(["start-1@1440", "ende-1", "start-2@2400"]);

    // Finish second draw: ref-count reaches 0 and PDF is closed once.
    await act(async () => {
      d2.resolve();
      await flush();
    });
    expect(schliesse).toHaveBeenCalledTimes(1);
  });

  it("evicts a failed PDF load from cache so a subsequent mount retries", async () => {
    mocks.pdfLesen
      .mockRejectedValueOnce(new Error("Datei fehlt"))
      .mockResolvedValueOnce(new Uint8Array([9]));
    const schliesse = vi.fn();
    const zeichne = vi.fn(async () => {});
    mocks.ladePdf.mockResolvedValue({ seiten: 2, zeichne, schliesse });

    await act(async () => {
      root.render(<AusschnittBild ort={{ datei: "kaputt.pdf", seite: 1 }} bereich={{ x: 0, y: 0, b: 1, h: 0.5 }} nr="1" />);
      await flush();
    });
    expect(box.textContent).toContain("Datei fehlt");

    // Remounting with a fresh key must trigger a new pdfLesen instead of reusing the rejected promise.
    await act(async () => {
      root.render(<AusschnittBild key="retry" ort={{ datei: "kaputt.pdf", seite: 1 }} bereich={{ x: 0, y: 0, b: 1, h: 0.5 }} nr="1" />);
      await flush();
    });
    expect(mocks.pdfLesen).toHaveBeenCalledTimes(2);
    expect(zeichne).toHaveBeenCalledTimes(1);
    expect(schliesse).toHaveBeenCalledTimes(1);
  });

  it("shows a page-bound error when ort.seite exceeds the PDF page count and still closes the PDF", async () => {
    const schliesse = vi.fn();
    const zeichne = vi.fn(async () => {});
    mocks.pdfLesen.mockResolvedValue(new Uint8Array([1]));
    mocks.ladePdf.mockResolvedValue({ seiten: 3, zeichne, schliesse });

    await act(async () => {
      root.render(<AusschnittBild ort={{ datei: "kurz.pdf", seite: 5 }} bereich={{ x: 0, y: 0, b: 0.5, h: 0.5 }} nr="3a" />);
      await flush();
    });

    expect(box.querySelector("canvas")).toBeNull();
    expect(box.textContent).toContain("Das PDF hat nur 3 Seiten, nicht 5.");
    expect(zeichne).not.toHaveBeenCalled();
    expect(schliesse).toHaveBeenCalledTimes(1);
  });

  it("ProbeAusschnitte renders canvas for cut-out parts and a page jump button for parts without cut-out", async () => {
    const schliesse = vi.fn();
    mocks.pdfLesen.mockResolvedValue(new Uint8Array([1]));
    mocks.ladePdf.mockResolvedValue({ seiten: 5, zeichne: vi.fn(async () => {}), schliesse });
    const onSeite = vi.fn();

    const teile: Teilaufgabe[] = [
      teil("1a", 3, { x: 0, y: 0, b: 0.8, h: 0.2 }),
      teil("1b", 2, null),
    ];
    const orte = new Map([
      ["1a", { datei: "liste.pdf", seite: 1 }],
      ["1b", { datei: "liste.pdf", seite: 4 }],
    ]);

    await act(async () => {
      root.render(<ProbeAusschnitte teile={teile} orte={orte} kopf={(t) => <span>Teil {t.nr}</span>} onSeite={onSeite} />);
      await flush();
    });

    expect(box.querySelectorAll("canvas")).toHaveLength(1);
    const knopf = box.querySelector<HTMLButtonElement>("button")!;
    expect(knopf.textContent).toBe("Seite 4");
    act(() => knopf.click());
    expect(onSeite).toHaveBeenCalledWith(4);
  });
});
