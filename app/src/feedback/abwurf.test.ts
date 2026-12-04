// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hoereBildAbwurf, type BildAbwurf } from "../api";

type Melde = (e: { payload: { type: string; paths?: string[]; position?: { toLogical: (f: number) => { x: number; y: number } } } }) => void;

const webview = vi.hoisted(() => ({ melde: null as Melde | null, stopp: vi.fn(), fehlt: false }));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => {
    if (webview.fehlt) throw new Error("kein Tauri");
    return {
      onDragDropEvent: async (melde: Melde) => {
        webview.melde = melde;
        return webview.stopp;
      },
    };
  },
}));

const ticks = () => new Promise((fertig) => setTimeout(fertig, 0));

describe("hoereBildAbwurf", () => {
  beforeEach(() => {
    webview.melde = null;
    webview.stopp.mockClear();
    webview.fehlt = false;
  });

  it("turns Tauri's events into ours; hovering alone reports nothing", async () => {
    const gehoert: BildAbwurf[] = [];
    hoereBildAbwurf((a) => gehoert.push(a));
    await ticks();
    webview.melde!({ payload: { type: "enter", paths: ["a.png"] } });
    webview.melde!({ payload: { type: "over" } });
    webview.melde!({ payload: { type: "leave" } });
    const position = { toLogical: (f: number) => ({ x: 20 / f, y: 40 / f }) };
    webview.melde!({ payload: { type: "drop", paths: ["a.png"], position } });
    expect(gehoert).toEqual([{ art: "kommt" }, { art: "weg" }, { art: "da", pfade: ["a.png"], x: 20 / devicePixelRatio, y: 40 / devicePixelRatio }]);
  });

  it("stops listening, also when closed before Tauri has answered", async () => {
    hoereBildAbwurf(() => {})();
    await ticks();
    expect(webview.stopp).toHaveBeenCalledTimes(1);

    const stopp = hoereBildAbwurf(() => {});
    await ticks();
    stopp();
    expect(webview.stopp).toHaveBeenCalledTimes(2);
  });

  it("stays quiet outside Tauri", async () => {
    webview.fehlt = true;
    const stopp = hoereBildAbwurf(() => {});
    await ticks();
    expect(() => stopp()).not.toThrow();
  });
});
