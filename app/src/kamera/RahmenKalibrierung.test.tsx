// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RahmenKalibrierung } from "./RahmenKalibrierung";
import { STANDARD_ECKEN, type Ecken } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("RahmenKalibrierung", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("renders four accessible corner handles and saves keyboard-adjusted corners", async () => {
    const onSpeichern = vi.fn();
    const start: Ecken = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
    ];

    await act(async () => {
      root.render(<RahmenKalibrierung ecken={start} onSpeichern={onSpeichern} />);
    });

    const griffe = [...ziel.querySelectorAll<HTMLButtonElement>("button[data-ecke]")];
    expect(griffe).toHaveLength(4);
    expect(griffe[0].getAttribute("aria-label")).toContain("Oben links");

    // Move top-left corner right by 1 % and down by 5 % (Shift).
    await act(async () => {
      griffe[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      griffe[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true }),
      );
    });

    const speichernKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Ecken speichern"),
    );
    expect(speichernKnopf).toBeDefined();
    expect(speichernKnopf!.disabled).toBe(false);

    await act(async () => {
      speichernKnopf!.click();
    });

    expect(onSpeichern).toHaveBeenCalledTimes(1);
    const gespeichert = onSpeichern.mock.calls[0][0] as Ecken;
    expect(gespeichert[0][0]).toBeCloseTo(0.11, 3);
    expect(gespeichert[0][1]).toBeCloseTo(0.15, 3);
  });

  it("supports mouse/pointer dragging on a corner handle and clamps to 0..1", async () => {
    const onSpeichern = vi.fn();
    const onAendern = vi.fn();

    await act(async () => {
      root.render(
        <RahmenKalibrierung
          ecken={STANDARD_ECKEN}
          onAendern={onAendern}
          onSpeichern={onSpeichern}
        />,
      );
    });

    const buehne = ziel.querySelector<HTMLDivElement>('[data-testid="kamera-rahmen-buehne"]')!;
    vi.spyOn(buehne, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 50,
      width: 200,
      height: 100,
      right: 300,
      bottom: 150,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });

    const griffTR = ziel.querySelector<HTMLButtonElement>('button[data-ecke="1"]')!;
    await act(async () => {
      griffTR.dispatchEvent(
        new PointerEvent("pointerdown", { clientX: 284, clientY: 58, pointerId: 1, bubbles: true }),
      );
      griffTR.dispatchEvent(
        new PointerEvent("pointermove", { clientX: 260, clientY: 65, pointerId: 1, bubbles: true }),
      );
      griffTR.dispatchEvent(
        new PointerEvent("pointerup", { clientX: 260, clientY: 65, pointerId: 1, bubbles: true }),
      );
    });

    expect(onAendern).toHaveBeenCalled();
    const letzte = onAendern.mock.calls.at(-1)![0] as Ecken;
    expect(letzte[1][0]).toBeCloseTo(0.8, 3);
    expect(letzte[1][1]).toBeCloseTo(0.15, 3);
  });

  it("blocks saving crossed/invalid corners and resets cleanly", async () => {
    const onSpeichern = vi.fn();
    const onAbbrechen = vi.fn();
    const gekreuzt: Ecken = [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.1, 0.9],
      [0.9, 0.9],
    ];

    await act(async () => {
      root.render(
        <RahmenKalibrierung
          ecken={gekreuzt}
          onSpeichern={onSpeichern}
          onAbbrechen={onAbbrechen}
        />,
      );
    });

    expect(ziel.textContent).toContain("konvexes Viereck");
    const speichernKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Ecken speichern"),
    )!;
    expect(speichernKnopf.disabled).toBe(true);

    const resetKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Zurücksetzen"),
    )!;
    await act(async () => {
      resetKnopf.click();
    });
    expect(speichernKnopf.disabled).toBe(false);

    await act(async () => {
      ziel.firstElementChild!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(onAbbrechen).toHaveBeenCalledTimes(1);
  });

  it("adapts the stage aspect ratio to the real image or video dimensions", async () => {
    const onSpeichern = vi.fn();

    await act(async () => {
      root.render(
        <RahmenKalibrierung
          ecken={STANDARD_ECKEN}
          bildUrl="data:image/png;base64,iVBORw0KGgo="
          onSpeichern={onSpeichern}
        />,
      );
    });

    const img = ziel.querySelector<HTMLImageElement>("img")!;
    Object.defineProperty(img, "naturalWidth", { value: 640, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 480, configurable: true });
    await act(async () => {
      img.dispatchEvent(new Event("load", { bubbles: true }));
    });

    const buehne = ziel.querySelector<HTMLDivElement>('[data-testid="kamera-rahmen-buehne"]')!;
    expect(buehne.style.aspectRatio).toBe("640 / 480");
    expect(Number(buehne.style.getPropertyValue("--kamera-verhaeltnis"))).toBeCloseTo(4 / 3, 4);

    // Switch to a portrait 9:16 live video stream and ensure metadata/resize updates the stage.
    const fakeStream = new MediaStream();
    await act(async () => {
      root.render(
        <RahmenKalibrierung
          ecken={STANDARD_ECKEN}
          videoStream={fakeStream}
          onSpeichern={onSpeichern}
        />,
      );
    });

    const video = ziel.querySelector<HTMLVideoElement>("video")!;
    Object.defineProperty(video, "videoWidth", { value: 720, configurable: true });
    Object.defineProperty(video, "videoHeight", { value: 1280, configurable: true });
    await act(async () => {
      video.dispatchEvent(new Event("loadedmetadata", { bubbles: true }));
    });

    expect(buehne.style.aspectRatio).toBe("720 / 1280");
    expect(Number(buehne.style.getPropertyValue("--kamera-verhaeltnis"))).toBeCloseTo(9 / 16, 4);
  });
});
