// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveStand, Quelle, QuelleInfo } from "./api";
import { speichereLiveBlickEinstellungen } from "./einstellungen";
import { LiveBlickAnschluss, type LiveBlickApi } from "./LiveBlickAnschluss";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeApi(mehr: Partial<LiveBlickApi> = {}): LiveBlickApi {
  return {
    quellen: vi.fn<() => Promise<QuelleInfo[]>>(async () => [
      { quelle: "fenster", verfuegbar: false, hinweis: "Fremde Fenster noch nicht." },
      { quelle: "bereich", verfuegbar: false, hinweis: "Ausschnitte noch nicht." },
      { quelle: "blatt", verfuegbar: true, hinweis: null },
      { quelle: "boox", verfuegbar: true, hinweis: null },
    ]),
    starten: vi.fn<(quelle: Quelle) => Promise<LiveStand>>(async (quelle) => ({
      quelle,
      status: "still",
      pausiert: false,
    })),
    stoppen: vi.fn(async () => {}),
    status: vi.fn<() => Promise<LiveStand>>(async () => ({
      quelle: "boox",
      status: "still",
      pausiert: false,
    })),
    pause: vi.fn<(pausiert: boolean) => Promise<LiveStand>>(async (pausiert) => ({
      quelle: "boox",
      status: pausiert ? "pause" : "still",
      pausiert,
    })),
    frame: vi.fn<(pngBase64: string, vertikalDrehen?: boolean) => Promise<LiveStand>>(async () => ({
      quelle: "blatt",
      status: "schreibt",
      pausiert: false,
    })),
    schauen: vi.fn(async () => ({ png_base64: "AAAA", zeile: "unterer Bereich" })),
    fensterOeffnen: vi.fn(async () => {}),
    ...mehr,
  };
}

const knopf = (wurzel: ParentNode, text: string) =>
  [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim().includes(text) || b.getAttribute("aria-label") === text,
  )!;

describe("LiveBlickAnschluss", () => {
  let el: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
  });

  afterEach(() => {
    act(() => root.unmount());
    el.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps liveblick and schreibblatt windows least-privileged in capabilities/liveblick.json", () => {
    const cap = JSON.parse(readFileSync("src-tauri/capabilities/liveblick.json", "utf-8")) as {
      windows: string[];
      permissions: string[];
    };
    expect(cap.windows).toEqual(["liveblick", "schreibblatt"]);
    expect(cap.permissions).toEqual(["core:default", "core:window:allow-destroy"]);
  });

  it("polls Boox status at the configured interval and cleans up on pause and unmount", async () => {
    vi.useFakeTimers();
    speichereLiveBlickEinstellungen({ standardQuelle: "boox", pauseSekunden: 2 });
    const api = fakeApi({
      status: vi
        .fn()
        .mockResolvedValueOnce({ quelle: "boox", status: "still", pausiert: false })
        .mockResolvedValue({ quelle: "boox", status: "neu_bereit", pausiert: false }),
    });
    const onBlick = vi.fn();
    const onQuelleWechsel = vi.fn();

    await act(async () => {
      root.render(
        <LiveBlickAnschluss
          api={api}
          wahlOffen
          streifenOffen
          onWahlSchliessen={() => {}}
          onQuelleWechsel={onQuelleWechsel}
          onBlick={onBlick}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.body.textContent).toContain("Boox-Ordner");
    expect(document.body.textContent).toContain("Standard");

    await act(async () => {
      knopf(document.body, "Boox-Ordner").click();
      await Promise.resolve();
    });
    expect(api.starten).toHaveBeenCalledWith("boox");
    expect(onQuelleWechsel).toHaveBeenCalledWith("boox");

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(api.status).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain("Neu bereit");

    // Switching to "Aufmerksam" automatically looks once on neu_bereit.
    await act(async () => {
      knopf(el, "Aufmerksam").click();
      await Promise.resolve();
    });
    expect(api.schauen).toHaveBeenCalledTimes(1);
    expect(onBlick).toHaveBeenCalledWith({
      pngBase64: "AAAA",
      zeile: "unterer Bereich",
      erzwungen: false,
      quelleTitel: "Boox-Ordner",
    });

    // Pause stops polling.
    const callsBeforePause = vi.mocked(api.status).mock.calls.length;
    await act(async () => {
      knopf(el, "Pause").click();
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(6000);
      await Promise.resolve();
    });
    expect(api.status).toHaveBeenCalledTimes(callsBeforePause);

    // Resume restarts polling; unmount clears the interval completely.
    await act(async () => {
      knopf(el, "Fortsetzen").click();
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });
    const callsBeforeUnmount = vi.mocked(api.status).mock.calls.length;
    expect(callsBeforeUnmount).toBeGreaterThan(callsBeforePause);

    await act(async () => {
      root.unmount();
    });
    root = createRoot(el);
    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    expect(api.status).toHaveBeenCalledTimes(callsBeforeUnmount);
  });

  it("falls back to inline Schreibblatt when opening the detached window fails and sends stability ticks until neu_bereit", async () => {
    vi.useFakeTimers();
    speichereLiveBlickEinstellungen({ standardQuelle: "blatt", pauseSekunden: 2 });
    const api = fakeApi({
      fensterOeffnen: vi.fn(async () => {
        throw new Error("Kein Display");
      }),
      frame: vi
        .fn()
        .mockResolvedValueOnce({ quelle: "blatt", status: "schreibt", pausiert: false })
        .mockResolvedValueOnce({ quelle: "blatt", status: "schreibt", pausiert: false })
        .mockResolvedValueOnce({ quelle: "blatt", status: "neu_bereit", pausiert: false }),
    });

    await act(async () => {
      root.render(
        <LiveBlickAnschluss
          api={api}
          wahlOffen
          streifenOffen
          onWahlSchliessen={() => {}}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      knopf(document.body, "Brainfog-Schreibblatt").click();
      await Promise.resolve();
    });
    expect(api.fensterOeffnen).toHaveBeenCalledWith("schreibblatt");
    const canvas = el.querySelector("canvas")!;
    expect(canvas).not.toBeNull();

    // Draw one stroke: backend returns schreibt, then stability ticks send the same frame twice more.
    await act(async () => {
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 10, clientY: 10, pointerId: 1 }));
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 20, clientY: 20, pointerId: 1 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 20, clientY: 20, pointerId: 1 }));
      await Promise.resolve();
    });
    expect(api.frame).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain("Schreibt");

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(api.frame).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(api.frame).toHaveBeenCalledTimes(3);
    expect(el.textContent).toContain("Neu bereit");

    // Unmount clears any pending timers without extra calls.
    await act(async () => root.unmount());
    root = createRoot(el);
    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(api.frame).toHaveBeenCalledTimes(3);
  });

  it("detaches BegleitStreifen to its own window on success and surfaces errors inline on failure", async () => {
    const onAbgeloest = vi.fn();
    const api = fakeApi({
      fensterOeffnen: vi
        .fn()
        .mockRejectedValueOnce("Display nicht erreichbar.")
        .mockResolvedValueOnce(undefined),
    });

    await act(async () => {
      root.render(
        <LiveBlickAnschluss
          api={api}
          wahlOffen
          streifenOffen
          onWahlSchliessen={() => {}}
          onAbgeloest={onAbgeloest}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      knopf(document.body, "Boox-Ordner").click();
      await Promise.resolve();
    });

    await act(async () => {
      knopf(el, "Eigenes Fenster").click();
      await Promise.resolve();
    });
    expect(onAbgeloest).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Display nicht erreichbar");

    await act(async () => {
      knopf(el, "Erneut prüfen").click();
      await Promise.resolve();
    });
    await act(async () => {
      knopf(el, "Eigenes Fenster").click();
      await Promise.resolve();
    });
    expect(api.fensterOeffnen).toHaveBeenLastCalledWith("liveblick");
    expect(onAbgeloest).toHaveBeenCalledTimes(1);
  });
});
