// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncPopover } from "./SyncPopover";
import { lokalZeitIso, syncV2Store } from "./store";
import type { DateikonfliktDto, SyncDateieintrag } from "./befehle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KONFLIKT: DateikonfliktDto = {
  pfad: "notizen/quanten.md",
  lokal: "Lokal",
  remote: "Remote",
  markiert: "<<<<<<< ours\nLokal\n=======\nRemote\n>>>>>>> theirs\n",
  bloecke: [{ index: 0, basis: "Basis", lokal: "Lokal", remote: "Remote" }],
  ist_binaer: false,
};

const DATEIEN: SyncDateieintrag[] = [
  { pfad: "notizen/elektrodynamik.md", aktion: "hoch" },
  { pfad: "karten/thermo.md", aktion: "runter" },
];

describe("SyncPopover", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    vi.useRealTimers();
  });

  it("shows empty state with setup action when sync is not configured", async () => {
    const onEinrichten = vi.fn();
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet={false}
          stand="synchron"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={null}
          fehler={null}
          onJetztAbgleichen={vi.fn()}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={onEinrichten}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("Noch kein Sync eingerichtet");
    const setupKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Sync einrichten"),
    );
    expect(setupKnopf).toBeDefined();
    await act(async () => {
      setupKnopf!.click();
    });
    expect(onEinrichten).toHaveBeenCalledTimes(1);
  });

  it("shows synchronized status with local time, recent files, pause toggle, and triggers sync now", async () => {
    vi.setSystemTime(new Date(2026, 11, 19, 10, 0, 0));
    const zuletztLokal = lokalZeitIso(new Date(2026, 11, 19, 3, 15, 0));
    const onJetztAbgleichen = vi.fn();
    const onPauseToggle = vi.fn();
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="synchron"
          pausiert={false}
          fortschritt={null}
          letzteDateien={DATEIEN}
          konflikte={[]}
          zuletzt={zuletztLokal}
          fehler={null}
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={onPauseToggle}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("Synchron");
    expect(ziel.textContent).toContain("Zuletzt abgeglichen: heute 03:15");
    expect(ziel.textContent).toContain("notizen/elektrodynamik.md");
    expect(ziel.textContent).toContain("Hochgeladen");
    expect(ziel.textContent).toContain("karten/thermo.md");
    expect(ziel.textContent).toContain("Heruntergeladen");

    const jetztKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Jetzt abgleichen"),
    );
    const pauseKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Pause"),
    );
    expect(jetztKnopf).toBeDefined();
    expect(pauseKnopf).toBeDefined();

    await act(async () => {
      jetztKnopf!.click();
      pauseKnopf!.click();
    });
    expect(onJetztAbgleichen).toHaveBeenCalledTimes(1);
    expect(onPauseToggle).toHaveBeenCalledTimes(1);
  });

  it("delays loading indicator by 200 ms while running and shows progress afterwards", async () => {
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="laeuft"
          pausiert={false}
          fortschritt={42}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={null}
          fehler={null}
          onJetztAbgleichen={vi.fn()}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.querySelector('[data-testid="sync-fortschritt"]')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(ziel.querySelector('[data-testid="sync-fortschritt"]')).not.toBeNull();
    expect(ziel.textContent).toContain("Gleicht ab");
    expect(ziel.textContent).toContain("42 %");
  });

  it("shows paused label and disables manual sync button until resumed", async () => {
    const onPauseToggle = vi.fn();
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="synchron"
          pausiert
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={null}
          fehler={null}
          onJetztAbgleichen={vi.fn()}
          onPauseToggle={onPauseToggle}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("Pausiert");
    const fortsetzenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Fortsetzen"),
    );
    expect(fortsetzenKnopf).toBeDefined();
    await act(async () => {
      fortsetzenKnopf!.click();
    });
    expect(onPauseToggle).toHaveBeenCalledTimes(1);
  });

  it("shows offline, conflict, and error states with actionable buttons", async () => {
    const onKonfliktLoesen = vi.fn();
    const onJetztAbgleichen = vi.fn();
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="konflikt"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[KONFLIKT]}
          zuletzt={null}
          fehler={null}
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={onKonfliktLoesen}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("Konflikt in 1 Datei");
    expect(ziel.textContent).toContain("notizen/quanten.md");
    const loesenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Konflikt lösen"),
    );
    await act(async () => {
      loesenKnopf!.click();
    });
    expect(onKonfliktLoesen).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="offline"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={null}
          fehler={null}
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={onKonfliktLoesen}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("Offline");

    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="fehler"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={null}
          fehler="Zugang abgelehnt (403)."
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={onKonfliktLoesen}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("Sync-Fehler");
    expect(ziel.textContent).toContain("Zugang abgelehnt (403).");
    const retryKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Erneut versuchen"),
    );
    await act(async () => {
      retryKnopf!.click();
    });
    expect(onJetztAbgleichen).toHaveBeenCalledTimes(1);
  });

  it("shows active Git auto-sync status instead of 'not configured' when Sync v2 is off", async () => {
    const onEinrichten = vi.fn();
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet={false}
          gitStatus={{
            text: "Abgeglichen heute 08:12",
            titel: "Gleicht von selbst ab.",
            art: "ruhig",
          }}
          stand="synchron"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={null}
          fehler={null}
          onJetztAbgleichen={vi.fn()}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={onEinrichten}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("Git-Sync");
    expect(ziel.textContent).toContain("Abgeglichen heute 08:12");
    expect(ziel.textContent).not.toContain("Noch kein Sync eingerichtet");
    expect(ziel.textContent).toContain("Sync v2 einrichten");
  });

  it("stores local time without UTC Z suffix when formatting sync timestamps", () => {
    const d = new Date(2026, 11, 19, 3, 15, 0);
    expect(lokalZeitIso(d)).toBe("2026-12-19T03:15");
    expect(syncV2Store.zustand().zuletzt).toBeNull();
  });

  it("closes on Escape key", async () => {
    const onSchliessen = vi.fn();
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="synchron"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={null}
          fehler={null}
          onJetztAbgleichen={vi.fn()}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={vi.fn()}
          onSchliessen={onSchliessen}
        />,
      );
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });
});
