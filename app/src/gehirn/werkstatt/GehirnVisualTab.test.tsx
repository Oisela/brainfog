// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GehirnVisualTab } from "./GehirnVisualTab";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function erstelleCanvas2dStub(): CanvasRenderingContext2D {
  const noop = () => {};
  const grad = { addColorStop: noop };
  return {
    arc: noop,
    arcTo: noop,
    beginPath: noop,
    clearRect: noop,
    closePath: noop,
    createRadialGradient: () => grad,
    drawImage: noop,
    fill: noop,
    fillRect: noop,
    fillText: noop,
    lineTo: noop,
    measureText: (t: string) => ({ width: t.length * 6 }),
    moveTo: noop,
    restore: noop,
    rotate: noop,
    save: noop,
    scale: noop,
    setLineDash: noop,
    setTransform: noop,
    stroke: noop,
    strokeText: noop,
    translate: noop,
    fillStyle: "",
    font: "",
    globalAlpha: 1,
    globalCompositeOperation: "source-over",
    lineJoin: "miter",
    lineWidth: 1,
    strokeStyle: "",
    textAlign: "left",
    textBaseline: "alphabetic",
  } as unknown as CanvasRenderingContext2D;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => erstelleCanvas2dStub());
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("GehirnVisualTab Render-Loop (#2093)", () => {
  it("löst im Leerlauf nach dem Initial-Frame keine weiteren requestAnimationFrame-Calls aus", async () => {
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");

    await act(async () => {
      root.render(<GehirnVisualTab />);
    });

    // Initial-Frame abarbeiten
    await act(async () => {
      vi.advanceTimersByTime(50);
    });
    const nachInitial = rafSpy.mock.calls.length;
    expect(nachInitial).toBeGreaterThanOrEqual(1);

    // 2 Sekunden Leerlauf: kein 16-FPS-Interval, keine weiteren rAF-Calls
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(rafSpy.mock.calls.length).toBe(nachInitial);

    // Interaktion (Region-Fokus) löst Kamera-Animation per rAF aus und ruht danach wieder
    const g2Btn = Array.from(host.querySelectorAll("button")).find((b) =>
      /G2 Vorlagen/.test(b.textContent ?? ""),
    );
    expect(g2Btn).toBeTruthy();
    await act(async () => {
      g2Btn!.click();
    });
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    const nachKamera = rafSpy.mock.calls.length;
    expect(nachKamera).toBeGreaterThan(nachInitial);

    // Nach abgeschlossener Kamera-Animation bleibt es im Leerlauf ruhig
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(rafSpy.mock.calls.length).toBe(nachKamera);
  });
});
