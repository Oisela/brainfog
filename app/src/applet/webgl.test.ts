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

it("holds back frames while the tile is out of sight and runs them when it shows again (AP1)", () => {
  const events = new EventTarget();
  let id = 0;
  const native: (() => void)[] = [];
  const caf = vi.fn();
  const parent = {};
  const window = {
    __LERN_HAERTUNG__: { nicht_entfernbar: [] },
    parent,
    addEventListener: events.addEventListener.bind(events),
    requestAnimationFrame: (cb: () => void) => (native.push(cb), ++id),
    cancelAnimationFrame: caf,
  } as Record<string, unknown>;
  runInNewContext(readFileSync("public/applet/frame.js", "utf8"), {
    window,
    location: { hash: `#${encodeURIComponent(JSON.stringify({}))}` },
    HTMLCanvasElement: class {},
    Map,
  });
  const raf = window.requestAnimationFrame as (cb: () => void) => number;
  const cancel = window.cancelAnimationFrame as (id: number) => void;
  const sende = (data: unknown, source: unknown = parent) =>
    events.dispatchEvent(Object.assign(new Event("message"), { data, source }));

  expect(raf(() => {})).toBe(1);
  sende({ protokoll: 1, typ: "sichtbar", aktiv: false }, {});
  expect(raf(() => {})).toBe(2);
  sende({ protokoll: 1, typ: "sichtbar", aktiv: false });
  const a = vi.fn();
  const weg = raf(() => {});
  raf(a);
  expect(weg).toBeLessThan(0);
  cancel(weg);
  expect(caf).not.toHaveBeenCalled();
  expect(native).toHaveLength(2);
  sende({ protokoll: 1, typ: "sichtbar", aktiv: true });
  expect(native).toHaveLength(3);
  native[2]();
  expect(a).toHaveBeenCalledOnce();
  cancel(7);
  expect(caf).toHaveBeenCalledWith(7);

  // Cancel a negative id after visibility resumed but before the browser RAF ran.
  sende({ protokoll: 1, typ: "sichtbar", aktiv: false });
  const spaet = vi.fn();
  const neg = raf(spaet);
  expect(neg).toBeLessThan(0);
  sende({ protokoll: 1, typ: "sichtbar", aktiv: true });
  cancel(neg);
  expect(caf).toHaveBeenCalledWith(id);
});

it("ignores duplicate release() calls without exceeding WEBGL_LIMIT", () => {
  const first = acquireWebglSlot();
  expect(first).not.toBeNull();
  first!();
  first!();
  const slots = Array.from({ length: WEBGL_LIMIT + 2 }, acquireWebglSlot);
  expect(slots.filter(Boolean)).toHaveLength(WEBGL_LIMIT);
  for (const r of slots) r?.();
});
