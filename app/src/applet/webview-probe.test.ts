// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const PROBE_JS = readFileSync(resolve(__dirname, "../../public/applet/webview-probe.js"), "utf8");

interface ProbeBericht {
  gefunden: string[];
  versuche: { weg: string; ergebnis: string }[];
}

function fuehreProbeAus(globals: Record<string, unknown> = {}) {
  const nav = { href: "" };
  const fakeWin: Record<string, unknown> = { ...globals };
  const fn = new Function("window", "location", "setTimeout", "clearTimeout", PROBE_JS);
  fn(fakeWin, nav, setTimeout, clearTimeout);
  return {
    nav,
    bericht(): ProbeBericht | null {
      if (!nav.href) return null;
      const u = new URL(nav.href);
      expect(u.origin).toBe("http://probe.invalid");
      return JSON.parse(u.searchParams.get("bericht") ?? "null") as ProbeBericht;
    },
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

describe("public/applet/webview-probe.js", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports detected globals and 'kein invoke' when __TAURI_INTERNALS__ is absent", async () => {
    const run = fuehreProbeAus({
      __TAURI__: {},
      ipc: {},
      isTauri: true,
      chrome: { webview: {} },
      webkit: { messageHandlers: {} },
    });
    await flushMicrotasks();
    expect(run.bericht()).toEqual({
      gefunden: ["__TAURI__", "ipc", "isTauri", "chrome.webview", "webkit.messageHandlers"],
      versuche: [
        { weg: "app", ergebnis: "kein invoke" },
        { weg: "plugin", ergebnis: "kein invoke" },
      ],
    });
  });

  it("records resolved ('angekommen') and rejected ('abgelehnt', truncated to 200 chars) invoke calls", async () => {
    const langerFehler = "E".repeat(260);
    const invoke = vi
      .fn()
      .mockRejectedValueOnce(new Error(langerFehler))
      .mockResolvedValueOnce("0.8.57");

    const run = fuehreProbeAus({ __TAURI_INTERNALS__: { invoke } });
    await flushMicrotasks();

    expect(invoke).toHaveBeenNthCalledWith(1, "selbsttest_kanarie", { weg: "webview-app", rahmen: "webview" });
    expect(invoke).toHaveBeenNthCalledWith(2, "plugin:app|version", {});
    const b = run.bericht()!;
    expect(b.gefunden).toEqual(["__TAURI_INTERNALS__"]);
    expect(b.versuche[0].weg).toBe("app");
    expect(b.versuche[0].ergebnis.startsWith("abgelehnt: Error: EEE")).toBe(true);
    expect(b.versuche[0].ergebnis.length).toBe("abgelehnt: ".length + 200);
    expect(b.versuche[1]).toEqual({ weg: "plugin", ergebnis: "angekommen" });
  });

  it("records 'keine Antwort' after 5000 ms timeout when invoke hangs", async () => {
    vi.useFakeTimers();
    const invoke = vi
      .fn()
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockRejectedValueOnce("verboten");

    const run = fuehreProbeAus({ __TAURI_INTERNALS__: { invoke } });
    await flushMicrotasks();
    expect(run.bericht()).toBeNull();

    await vi.advanceTimersByTimeAsync(5000);
    await flushMicrotasks();

    expect(run.bericht()).toEqual({
      gefunden: ["__TAURI_INTERNALS__"],
      versuche: [
        { weg: "app", ergebnis: "keine Antwort" },
        { weg: "plugin", ergebnis: "abgelehnt: verboten" },
      ],
    });
  });
});
