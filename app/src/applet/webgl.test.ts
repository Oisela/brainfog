import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { acquireWebglSlot, WEBGL_LIMIT } from "./webgl";

it("returns every slot after repeatedly opening and closing many tiles", () => {
  for (let round = 0; round < 40; round++) {
    const slots = Array.from({ length: WEBGL_LIMIT * 3 }, acquireWebglSlot);
    expect(slots.filter(Boolean)).toHaveLength(WEBGL_LIMIT);
    for (const release of slots) release?.();
  }
});

it.each([true, false])("limits both kinds of canvas when the frame has a slot: %s", (webgl) => {
  const loseContext = vi.fn();
  const gl = { getExtension: () => ({ loseContext }) };
  const ctx2d = {};
  class Canvas {
    getContext(type: string) { return type === "2d" ? ctx2d : gl; }
  }
  class OffscreenCanvas {
    getContext(_type: string) { return gl; }
  }
  const events = new EventTarget();
  runInNewContext(readFileSync("public/applet/frame.js", "utf8"), {
    window: { __LERN_HAERTUNG__: { nicht_entfernbar: [] }, addEventListener: events.addEventListener.bind(events) },
    location: { hash: `#${encodeURIComponent(JSON.stringify({ webgl }))}` },
    HTMLCanvasElement: Canvas,
    OffscreenCanvas,
  });
  const canvas = new Canvas();
  expect(new Canvas().getContext("2d")).toBe(ctx2d);
  expect(canvas.getContext("webgl2")).toBe(webgl ? gl : null);
  expect(canvas.getContext("webgl2")).toBe(webgl ? gl : null);
  expect(new OffscreenCanvas().getContext("webgl")).toBeNull();
  events.dispatchEvent(new Event("pagehide"));
  expect(loseContext).toHaveBeenCalledTimes(webgl ? 1 : 0);
});
