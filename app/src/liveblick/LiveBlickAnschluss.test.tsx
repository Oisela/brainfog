// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { leiste } from "../sprache/LeisteKnoepfe";
import { liveModus } from "../sprache/live";
import type { LiveStand, Quelle, QuelleInfo } from "./api";
import { LIVEBLICK_KANAL_NAME, speichereLiveBlickEinstellungen, type LiveBlickNachricht } from "./einstellungen";
import { LiveBlickAnschluss, type LiveBlickApi } from "./LiveBlickAnschluss";
import { LiveBlickFenster } from "./LiveBlickFenster";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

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
          onWahlOeffnen={() => {}}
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
          onWahlOeffnen={() => {}}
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
          onWahlOeffnen={() => {}}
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

  it("opens QuelleWahlDialog in LiveBlickFenster, forwards Schreibblatt requests to main, and handles shortcuts (0.9, W2)", async () => {
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "liveblick_status") {
        return { quelle: null, status: "still", pausiert: false };
      }
      if (cmd === "liveblick_quellen") {
        return [
          { quelle: "blatt", verfuegbar: true, hinweis: null },
          { quelle: "boox", verfuegbar: true, hinweis: null },
        ];
      }
      if (cmd === "liveblick_starten") {
        return { quelle: (args as { quelle: Quelle }).quelle, status: "still", pausiert: false };
      }
      if (cmd === "liveblick_schauen") {
        return { png_base64: "QUJD", zeile: "Mitte" };
      }
      if (cmd === "liveblick_stoppen") return null;
      return null;
    });

    const empfangen: LiveBlickNachricht[] = [];
    const beobachter = new BroadcastChannel(LIVEBLICK_KANAL_NAME);
    beobachter.onmessage = (ev: MessageEvent<LiveBlickNachricht>) => {
      empfangen.push(ev.data);
    };

    try {
      await act(async () => {
        root.render(<LiveBlickFenster />);
      });
      await vi.waitFor(() => {
        expect(el.textContent).toContain("Keine Live-Quelle aktiv");
      });

      await act(async () => {
        knopf(el, "Quelle wählen").click();
      });
      await vi.waitFor(() => {
        expect(document.body.textContent).toContain("Was soll der Tutor sehen?");
        expect(document.body.textContent).toContain("Brainfog-Schreibblatt");
      });

      await act(async () => {
        knopf(document.body, "Brainfog-Schreibblatt").click();
      });
      await vi.waitFor(() => {
        expect(el.textContent).toContain("Sieht: Brainfog-Schreibblatt");
      });
      expect(invokeMock).not.toHaveBeenCalledWith("liveblick_fenster_oeffnen", expect.anything());
      expect(empfangen.some((m) => m.art === "schreibblatt_oeffnen")).toBe(true);
      expect(empfangen.some((m) => m.art === "status" && m.stand.quelle === "blatt")).toBe(true);

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
      });
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("liveblick_schauen");
        expect(empfangen.some((m) => m.art === "blick" && m.pngBase64 === "QUJD")).toBe(true);
      });

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "m", ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
      });
      await vi.waitFor(() => {
        expect(empfangen.some((m) => m.art === "mikro")).toBe(true);
      });

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "b", ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
      });
      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith("liveblick_stoppen");
        expect(empfangen.some((m) => m.art === "beenden")).toBe(true);
      });
    } finally {
      beobachter.close();
      invokeMock.mockReset();
    }
  });

  it("transfers mode and tutor busy state to detached strip, waits until tutor finishes before auto-looking, and returns ownership on pagehide (0.9, W2)", async () => {
    const hauptEl = document.createElement("div");
    const zweitEl = document.createElement("div");
    document.body.append(hauptEl, zweitEl);
    const hauptRoot = createRoot(hauptEl);
    const zweitRoot = createRoot(zweitEl);
    const sender = new BroadcastChannel(LIVEBLICK_KANAL_NAME);

    const hauptApi = fakeApi();
    const zweitApi = fakeApi({
      status: vi.fn(async () => ({ quelle: "boox" as const, status: "neu_bereit" as const, pausiert: false })),
      schauen: vi.fn(async () => ({ png_base64: "WVlZ", zeile: "unten" })),
    });
    const onZurueck = vi.fn();

    try {
      await act(async () => {
        hauptRoot.render(
          <LiveBlickAnschluss
            api={hauptApi}
            wahlOffen
            streifenOffen
            tutorAktiv
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
            onZurueck={onZurueck}
          />,
        );
      });
      await vi.waitFor(() => {
        expect(document.body.textContent).toContain("Boox-Ordner");
      });
      await act(async () => {
        knopf(document.body, "Boox-Ordner").click();
      });
      await vi.waitFor(() => {
        expect(hauptEl.textContent).toContain("Aufmerksam");
      });
      await act(async () => {
        knopf(hauptEl, "Aufmerksam").click();
      });
      await act(async () => {
        hauptRoot.render(
          <LiveBlickAnschluss
            api={hauptApi}
            wahlOffen={false}
            streifenOffen={false}
            abgeloest
            tutorAktiv
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
            onZurueck={onZurueck}
          />,
        );
      });

      await act(async () => {
        zweitRoot.render(
          <LiveBlickAnschluss
            api={zweitApi}
            eigenesFenster
            wahlOffen={false}
            streifenOffen
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
          />,
        );
      });

      // Handshake restores "aufmerksam" mode and keeps auto-look paused while the tutor is busy.
      await vi.waitFor(() => {
        expect(knopf(zweitEl, "Aufmerksam").getAttribute("aria-pressed")).toBe("true");
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(zweitApi.schauen).not.toHaveBeenCalled();

      // Once the tutor finishes answering, the detached strip auto-looks exactly once.
      await act(async () => {
        hauptRoot.render(
          <LiveBlickAnschluss
            api={hauptApi}
            wahlOffen={false}
            streifenOffen={false}
            abgeloest
            tutorAktiv={false}
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
            onZurueck={onZurueck}
          />,
        );
      });
      await vi.waitFor(() => {
        expect(zweitApi.schauen).toHaveBeenCalledTimes(1);
      });

      // Closing the detached window via the system X/pagehide returns ownership to main.
      await act(async () => {
        window.dispatchEvent(new Event("pagehide"));
      });
      await vi.waitFor(() => {
        expect(onZurueck).toHaveBeenCalledTimes(1);
      });
    } finally {
      sender.close();
      act(() => {
        zweitRoot.unmount();
        hauptRoot.unmount();
      });
      zweitEl.remove();
      hauptEl.remove();
    }
  });

  it("discards stale schauen responses after beenden and surfaces failed capture with role=alert", async () => {
    let resolveSchau!: (v: { png_base64: string | null; zeile: string }) => void;
    const pendingSchau = new Promise<{ png_base64: string | null; zeile: string }>((r) => {
      resolveSchau = r;
    });
    const onBlick = vi.fn();
    const api = fakeApi({
      schauen: vi
        .fn()
        .mockRejectedValueOnce(new Error("Aufnahme fehlgeschlagen"))
        .mockReturnValueOnce(pendingSchau),
    });

    await act(async () => {
      root.render(
        <LiveBlickAnschluss
          api={api}
          wahlOffen
          streifenOffen
          onWahlOeffnen={() => {}}
          onWahlSchliessen={() => {}}
          onBlick={onBlick}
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

    // 1. Failed capture renders role="alert".
    await act(async () => {
      knopf(el, "Jetzt schauen").click();
      await Promise.resolve();
    });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("Aufnahme fehlgeschlagen");

    // Recover via Erneut prüfen, then trigger a slow schauen and stop before it resolves.
    await act(async () => {
      knopf(el, "Erneut prüfen").click();
      await Promise.resolve();
    });
    await act(async () => {
      knopf(el, "Jetzt schauen").click();
    });
    await act(async () => {
      knopf(el, "Beenden").click();
      await Promise.resolve();
    });

    await act(async () => {
      resolveSchau({ png_base64: "STALE", zeile: "veraltet" });
      await pendingSchau;
    });
    expect(onBlick).not.toHaveBeenCalled();
    expect(el.textContent).toContain("Keine Live-Quelle aktiv");
  });

  it("ignores stale Schreibblatt frame responses when a newer stroke arrives", async () => {
    vi.useFakeTimers();
    speichereLiveBlickEinstellungen({ standardQuelle: "blatt", pauseSekunden: 2 });
    let resolveAlt!: (v: LiveStand) => void;
    const pendingAlt = new Promise<LiveStand>((r) => {
      resolveAlt = r;
    });
    const api = fakeApi({
      fensterOeffnen: vi.fn(async () => {
        throw new Error("Kein Display");
      }),
      frame: vi
        .fn()
        .mockReturnValueOnce(pendingAlt)
        .mockResolvedValue({ quelle: "blatt", status: "neu_bereit", pausiert: false }),
    });

    await act(async () => {
      root.render(
        <LiveBlickAnschluss
          api={api}
          wahlOffen
          streifenOffen
          onWahlOeffnen={() => {}}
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

    const canvas = el.querySelector("canvas")!;
    const zeichne = (x: number) => {
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: x, clientY: 10, pointerId: 1 }));
      canvas.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: x + 5, clientY: 15, pointerId: 1 }));
    };

    // Stroke 1 stays pending while stroke 2 resolves immediately as neu_bereit.
    await act(async () => {
      zeichne(10);
      await Promise.resolve();
    });
    await act(async () => {
      zeichne(40);
      await Promise.resolve();
    });
    expect(el.textContent).toContain("Neu bereit");

    // Stale stroke 1 resolves late as "schreibt": must NOT overwrite status or schedule stability ticks.
    await act(async () => {
      resolveAlt({ quelle: "blatt", status: "schreibt", pausiert: false });
      await pendingAlt;
    });
    expect(el.textContent).toContain("Neu bereit");

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });
    expect(api.frame).toHaveBeenCalledTimes(2);
  });

  it("clears loading state and unlocks schauen when switching sources directly while schauen is pending", async () => {
    vi.useFakeTimers();
    let resolveAlt!: (v: { png_base64: string | null; zeile: string }) => void;
    const pendingAlt = new Promise<{ png_base64: string | null; zeile: string }>((r) => {
      resolveAlt = r;
    });
    const onBlick = vi.fn();
    const api = fakeApi({
      schauen: vi
        .fn()
        .mockReturnValueOnce(pendingAlt)
        .mockResolvedValueOnce({ png_base64: "NEU", zeile: "neues Blatt" }),
    });

    const renderStand = async (wahlOffen: boolean) => {
      await act(async () => {
        root.render(
          <LiveBlickAnschluss
            api={api}
            wahlOffen={wahlOffen}
            streifenOffen
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
            onBlick={onBlick}
          />,
        );
      });
    };

    await renderStand(true);
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      knopf(document.body, "Boox-Ordner").click();
      await Promise.resolve();
    });
    await renderStand(false);

    // Start slow schauen on Boox; loading indicator becomes visible after 200 ms.
    await act(async () => {
      knopf(el, "Jetzt schauen").click();
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(el.textContent).toContain("Prüft Ausschnitt");

    // Switch directly to Schreibblatt via QuelleWahlDialog without calling beenden().
    await renderStand(true);
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      knopf(document.body, "Brainfog-Schreibblatt").click();
      await Promise.resolve();
    });
    await renderStand(false);
    expect(el.textContent).not.toContain("Prüft Ausschnitt");

    // New schauen on Schreibblatt must not be blocked by the stale Boox schauen.
    await act(async () => {
      knopf(el, "Jetzt schauen").click();
      await Promise.resolve();
    });
    expect(api.schauen).toHaveBeenCalledTimes(2);
    expect(onBlick).toHaveBeenCalledTimes(1);
    expect(onBlick).toHaveBeenCalledWith(
      expect.objectContaining({ pngBase64: "NEU", quelleTitel: "Brainfog-Schreibblatt" }),
    );

    // Late resolution of the stale Boox schauen must be discarded completely.
    await act(async () => {
      resolveAlt({ png_base64: "ALT", zeile: "alt" });
      await pendingAlt;
    });
    expect(onBlick).toHaveBeenCalledTimes(1);
  });

  it("forwards onVorlesen over BroadcastChannel in detached window without calling local leiste/stimme_still and mirrors remote vorlesen/mikro state", async () => {
    const invokeMock = vi.mocked(invoke);
    invokeMock.mockClear();
    const schalteSpy = vi.spyOn(leiste, "schalteVorlesen");
    vi.spyOn(leiste, "zustand").mockReturnValue({
      vorlesen: true,
      fehler: null,
      hinweis: null,
      pausiert: false,
      verarbeitet: false,
    });
    vi.spyOn(liveModus, "zustand").mockReturnValue({
      ...liveModus.zustand(),
      an: true,
    });

    const empfangen: LiveBlickNachricht[] = [];
    const kanal = new BroadcastChannel(LIVEBLICK_KANAL_NAME);
    kanal.onmessage = (ev: MessageEvent<LiveBlickNachricht>) => {
      empfangen.push(ev.data);
    };

    const api = fakeApi({
      status: vi.fn(async () => ({ quelle: "boox" as const, status: "still" as const, pausiert: false })),
    });

    try {
      await act(async () => {
        root.render(
          <LiveBlickAnschluss
            api={api}
            eigenesFenster
            wahlOffen={false}
            streifenOffen
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
          />,
        );
      });
      await vi.waitFor(() => {
        expect(el.textContent).toContain("Boox-Ordner");
      });

      // Local singletons are mocked true, but detached window must ignore them and start false until synced.
      expect(knopf(el, "Vorlesen").getAttribute("aria-checked")).toBe("false");
      expect(knopf(el, "Mikrofon").getAttribute("aria-pressed")).toBe("false");

      // Synced initial zustand updates both switches.
      await act(async () => {
        kanal.postMessage({
          art: "zustand",
          modus: "zuruf",
          tutorLaeuft: false,
          antwort: null,
          vorlesen: true,
          mikro: true,
        } satisfies LiveBlickNachricht);
      });
      await vi.waitFor(() => {
        expect(knopf(el, "Vorlesen").getAttribute("aria-checked")).toBe("true");
        expect(knopf(el, "Mikrofon").getAttribute("aria-pressed")).toBe("true");
      });

      // Clicking Vorlesen OFF in detached window forwards over BroadcastChannel without calling leiste or stimme_still.
      await act(async () => {
        knopf(el, "Vorlesen").click();
      });
      await vi.waitFor(() => {
        expect(empfangen).toContainEqual({ art: "vorlesen", an: false });
      });
      expect(schalteSpy).not.toHaveBeenCalled();
      expect(invokeMock).not.toHaveBeenCalledWith("stimme_still");

      // Subsequent sprache broadcast updates both indicators.
      await act(async () => {
        kanal.postMessage({ art: "sprache", vorlesen: false, mikro: false } satisfies LiveBlickNachricht);
      });
      await vi.waitFor(() => {
        expect(knopf(el, "Vorlesen").getAttribute("aria-checked")).toBe("false");
        expect(knopf(el, "Mikrofon").getAttribute("aria-pressed")).toBe("false");
      });
    } finally {
      kanal.close();
    }
  });

  it("handles remote vorlesen requests in main window without blind toggling and broadcasts sprache updates to detached window", async () => {
    const hauptEl = document.createElement("div");
    const zweitEl = document.createElement("div");
    document.body.append(hauptEl, zweitEl);
    const hauptRoot = createRoot(hauptEl);
    const zweitRoot = createRoot(zweitEl);
    const beobachter = new BroadcastChannel(LIVEBLICK_KANAL_NAME);
    const empfangen: LiveBlickNachricht[] = [];
    beobachter.onmessage = (ev: MessageEvent<LiveBlickNachricht>) => {
      empfangen.push(ev.data);
    };

    const startVorlesen = leiste.zustand().vorlesen;
    if (startVorlesen) leiste.schalteVorlesen();
    const schalteSpy = vi.spyOn(leiste, "schalteVorlesen");

    const hauptApi = fakeApi();
    const zweitApi = fakeApi({
      status: vi.fn(async () => ({ quelle: "boox" as const, status: "still" as const, pausiert: false })),
    });

    try {
      await act(async () => {
        hauptRoot.render(
          <LiveBlickAnschluss
            api={hauptApi}
            wahlOffen={false}
            streifenOffen={false}
            abgeloest
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
          />,
        );
      });
      await act(async () => {
        zweitRoot.render(
          <LiveBlickAnschluss
            api={zweitApi}
            eigenesFenster
            wahlOffen={false}
            streifenOffen
            onWahlOeffnen={() => {}}
            onWahlSchliessen={() => {}}
          />,
        );
      });
      await vi.waitFor(() => {
        expect(zweitEl.textContent).toContain("Boox-Ordner");
      });
      expect(knopf(zweitEl, "Vorlesen").getAttribute("aria-checked")).toBe("false");

      // Toggling Vorlesen ON in detached window updates main leiste and syncs back via sprache.
      await act(async () => {
        knopf(zweitEl, "Vorlesen").click();
      });
      await vi.waitFor(() => {
        expect(leiste.zustand().vorlesen).toBe(true);
        expect(knopf(zweitEl, "Vorlesen").getAttribute("aria-checked")).toBe("true");
      });
      expect(empfangen).toContainEqual({ art: "sprache", vorlesen: true, mikro: false });

      // Duplicate request for already-active state must NOT blindly toggle leiste off, but still re-syncs sprache.
      const callsBefore = schalteSpy.mock.calls.length;
      empfangen.length = 0;
      await act(async () => {
        beobachter.postMessage({ art: "vorlesen", an: true } satisfies LiveBlickNachricht);
      });
      await vi.waitFor(() => {
        expect(empfangen).toContainEqual({ art: "sprache", vorlesen: true, mikro: false });
      });
      expect(schalteSpy).toHaveBeenCalledTimes(callsBefore);
      expect(leiste.zustand().vorlesen).toBe(true);

      // Toggling Vorlesen OFF in detached window turns main leiste off and updates detached switch.
      await act(async () => {
        knopf(zweitEl, "Vorlesen").click();
      });
      await vi.waitFor(() => {
        expect(leiste.zustand().vorlesen).toBe(false);
        expect(knopf(zweitEl, "Vorlesen").getAttribute("aria-checked")).toBe("false");
      });
    } finally {
      beobachter.close();
      if (leiste.zustand().vorlesen !== startVorlesen) leiste.schalteVorlesen();
      act(() => {
        zweitRoot.unmount();
        hauptRoot.unmount();
      });
      zweitEl.remove();
      hauptEl.remove();
    }
  });
});
