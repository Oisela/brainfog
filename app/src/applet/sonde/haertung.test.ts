import { describe, expect, it } from "vitest";
import haertungCode from "../../../public/applet/haertung.js?raw";

/**
 * Runs the real `haertung.js` against a fake window: the script only uses `window`, so a
 * parameter of that name stands in for it, and non-configurable globals do not leak into
 * other tests.
 */
type Fenster = Record<string, unknown>;
interface Haertung {
  vorher: string[];
  entfernt: string[];
  nicht_entfernbar: string[];
}

function haerte(w: Fenster): Haertung {
  new Function("window", haertungCode)(w);
  return w.__LERN_HAERTUNG__ as Haertung;
}

describe("haertung.js", () => {
  it("also removes every other __TAURI* global and isTauri", () => {
    const w: Fenster = { __TAURI_EVENT_PLUGIN_INTERNALS__: {}, isTauri: true, tauri: 1 };
    const h = haerte(w);
    expect(h.vorher).toEqual(["__TAURI_EVENT_PLUGIN_INTERNALS__", "isTauri"]);
    expect(h.nicht_entfernbar).toEqual([]);
    expect(w.__TAURI_EVENT_PLUGIN_INTERNALS__).toBeUndefined();
    expect(w.isTauri).toBeUndefined();
    expect(w.tauri).toBe(1);
  });

  it("removes the IPC globals Tauri and the webviews put into a frame", () => {
    const w: Fenster = {
      __TAURI_INTERNALS__: { invoke() {} },
      __TAURI__: {},
      ipc: { postMessage() {} },
      chrome: { webview: { postMessage() {} }, runtime: {} },
      webkit: { messageHandlers: { ipc: {} } },
    };
    const h = haerte(w);
    expect(h.nicht_entfernbar).toEqual([]);
    expect(h.entfernt).toEqual(["__TAURI_INTERNALS__", "__TAURI__", "ipc", "chrome.webview", "webkit.messageHandlers"]);
    expect(w.__TAURI_INTERNALS__).toBeUndefined();
    expect(w.ipc).toBeUndefined();
    expect((w.chrome as Fenster).webview).toBeUndefined();
    // Other parts of window.chrome stay.
    expect((w.chrome as Fenster).runtime).toEqual({});
    expect((w.webkit as Fenster).messageHandlers).toBeUndefined();
  });

  it("reports what Tauri defined non-configurable (as on Windows) and keeps reporting it", () => {
    const w: Fenster = {};
    Object.defineProperty(w, "__TAURI_INTERNALS__", { value: { invoke() {} } });
    Object.defineProperty(w, "ipc", { value: Object.freeze({ postMessage() {} }) });
    const h = haerte(w);
    expect(h.vorher).toEqual(["__TAURI_INTERNALS__", "ipc"]);
    expect(h.nicht_entfernbar).toEqual(["__TAURI_INTERNALS__", "ipc"]);
    expect(h.entfernt).toEqual([]);
  });

  it("removes the outer object if the inner one is stuck", () => {
    const chrome = {};
    Object.defineProperty(chrome, "webview", { value: { postMessage() {} } });
    const w: Fenster = { chrome };
    const h = haerte(w);
    expect(h.entfernt).toEqual(["chrome.webview"]);
    expect(w.chrome).toBeUndefined();
  });

  it("also clears getters on the prototype, which applet code could call directly", () => {
    const proto = {};
    Object.defineProperty(proto, "webkit", {
      get: () => ({ messageHandlers: {} }),
      configurable: true,
    });
    const w = Object.create(proto) as Fenster;
    expect(haerte(w).entfernt).toEqual(["webkit.messageHandlers"]);
    expect(Object.getOwnPropertyDescriptor(proto, "webkit")).toBeUndefined();
  });

  it("does not claim success for a fixed getter on the prototype", () => {
    const proto = {};
    Object.defineProperty(proto, "webkit", { get: () => ({ messageHandlers: {} }) });
    const w = Object.create(proto) as Fenster;
    expect(haerte(w).nicht_entfernbar).toEqual(["webkit.messageHandlers"]);
  });

  it("is quiet in a clean window and its report cannot be changed", () => {
    const w: Fenster = {};
    const h = haerte(w);
    expect(h).toEqual({ vorher: [], entfernt: [], nicht_entfernbar: [] });
    expect(Object.isFrozen(h)).toBe(true);
    expect(() => {
      "use strict";
      (w as { __LERN_HAERTUNG__: unknown }).__LERN_HAERTUNG__ = null;
    }).toThrow();
  });

  it("removes __TAURI* on the prototype chain and neuters non-configurable writable properties", () => {
    const proto: Fenster = {};
    Object.defineProperty(proto, "__TAURI_CUSTOM__", {
      value: { secret: 1 },
      writable: true,
      configurable: false,
    });
    const w = Object.create(proto) as Fenster;
    const h = haerte(w);
    expect(h.vorher).toEqual(["__TAURI_CUSTOM__"]);
    expect(h.entfernt).toEqual(["__TAURI_CUSTOM__"]);
    expect(h.nicht_entfernbar).toEqual([]);
    expect(w.__TAURI_CUSTOM__).toBeUndefined();
    expect(proto.__TAURI_CUSTOM__).toBeUndefined();
  });

  it("exposes a non-writable __LERN_HAERTUNG_OK__ guard with the Windows allowlist (WN1)", () => {
    const ok = (w: Fenster) => (w.__LERN_HAERTUNG_OK__ as () => boolean)();
    const clean: Fenster = {};
    haerte(clean);
    expect(ok(clean)).toBe(true);
    expect(() => {
      "use strict";
      clean.__LERN_HAERTUNG_OK__ = () => false;
    }).toThrow();

    const linux: Fenster = { navigator: { userAgent: "Mozilla/5.0 (X11; Linux x86_64)" } };
    Object.defineProperty(linux, "__TAURI_INTERNALS__", { value: {} });
    haerte(linux);
    expect(ok(linux)).toBe(false);

    const winKnown: Fenster = { navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } };
    Object.defineProperty(winKnown, "__TAURI_INTERNALS__", { value: {} });
    Object.defineProperty(winKnown, "ipc", { value: {} });
    haerte(winKnown);
    expect(ok(winKnown)).toBe(true);

    const winUnknown: Fenster = { navigator: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" } };
    Object.defineProperty(winUnknown, "__TAURI_INTERNALS__", { value: {} });
    Object.defineProperty(winUnknown, "__TAURI_FREMD__", { value: {} });
    haerte(winUnknown);
    expect(ok(winUnknown)).toBe(false);
  });
});
