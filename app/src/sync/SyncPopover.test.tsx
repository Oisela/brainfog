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

  it("shows synchronized status with relative time, exact title tooltip, recent files, pause toggle, and triggers sync now", async () => {
    vi.setSystemTime(new Date(2026, 11, 19, 10, 0, 0));
    const zuletztLokal = lokalZeitIso(new Date(2026, 11, 19, 9, 57, 0));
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
    const zeitEl = ziel.querySelector<HTMLElement>('[data-testid="sync-zuletzt"]');
    expect(zeitEl?.textContent).toBe("Zuletzt synchronisiert: vor 3 Min.");
    expect(zeitEl?.getAttribute("title")).toBe("19.12.2026, 09:57");
    expect(ziel.textContent).toContain("notizen/elektrodynamik.md");
    expect(ziel.textContent).toContain("Hochgeladen");
    expect(ziel.textContent).toContain("karten/thermo.md");
    expect(ziel.textContent).toContain("Heruntergeladen");

    const jetztKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Jetzt synchronisieren"),
    );
    const pauseKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Pause"),
    );
    expect(jetztKnopf).toBeDefined();
    expect(jetztKnopf?.disabled).toBe(false);
    expect(jetztKnopf?.getAttribute("aria-busy")).toBe("false");
    expect(pauseKnopf).toBeDefined();

    await act(async () => {
      jetztKnopf!.click();
      pauseKnopf!.click();
    });
    expect(onJetztAbgleichen).toHaveBeenCalledTimes(1);
    expect(onPauseToggle).toHaveBeenCalledTimes(1);
  });

  it("formats relative sync timestamps deterministically and refreshes while open", async () => {
    vi.setSystemTime(new Date(2026, 11, 19, 12, 0, 0));

    const faelle: Array<{ zuletzt: string | null; text: string; title: string | null }> = [
      { zuletzt: null, text: "Noch nie synchronisiert", title: null },
      {
        zuletzt: lokalZeitIso(new Date(2026, 11, 19, 12, 0, 0)),
        text: "Zuletzt synchronisiert: gerade eben",
        title: "19.12.2026, 12:00",
      },
      {
        zuletzt: lokalZeitIso(new Date(2026, 11, 19, 10, 0, 0)),
        text: "Zuletzt synchronisiert: vor 2 Std.",
        title: "19.12.2026, 10:00",
      },
      {
        zuletzt: lokalZeitIso(new Date(2026, 11, 18, 12, 0, 0)),
        text: "Zuletzt synchronisiert: vor 1 Tag",
        title: "18.12.2026, 12:00",
      },
      {
        zuletzt: lokalZeitIso(new Date(2026, 11, 14, 12, 0, 0)),
        text: "Zuletzt synchronisiert: vor 5 Tagen",
        title: "14.12.2026, 12:00",
      },
      {
        zuletzt: lokalZeitIso(new Date(2026, 9, 12, 8, 30, 0)),
        text: "Zuletzt synchronisiert: 12. 10. 2026",
        title: "12.10.2026, 08:30",
      },
    ];

    for (const fall of faelle) {
      await act(async () => {
        root.render(
          <SyncPopover
            eingerichtet
            stand="synchron"
            pausiert={false}
            fortschritt={null}
            letzteDateien={[]}
            konflikte={[]}
            zuletzt={fall.zuletzt}
            fehler={null}
            onJetztAbgleichen={vi.fn()}
            onPauseToggle={vi.fn()}
            onKonfliktLoesen={vi.fn()}
            onEinrichten={vi.fn()}
            onSchliessen={vi.fn()}
          />,
        );
      });
      const zeitEl = ziel.querySelector<HTMLElement>('[data-testid="sync-zuletzt"]');
      expect(zeitEl?.textContent).toBe(fall.text);
      expect(zeitEl?.getAttribute("title")).toBe(fall.title);
    }

    // Gentle refresh while open: 12:00 -> advance 2 minutes -> "vor 2 Min."
    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="synchron"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={lokalZeitIso(new Date(2026, 11, 19, 12, 0, 0))}
          fehler={null}
          onJetztAbgleichen={vi.fn()}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.querySelector('[data-testid="sync-zuletzt"]')?.textContent).toBe(
      "Zuletzt synchronisiert: gerade eben",
    );
    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    expect(ziel.querySelector('[data-testid="sync-zuletzt"]')?.textContent).toBe(
      "Zuletzt synchronisiert: vor 2 Min.",
    );
  });

  it("shows disabled busy sync button while running and delays progress bar by 200 ms", async () => {
    const onJetztAbgleichen = vi.fn();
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
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={vi.fn()}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    const syncKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Synchronisiere"),
    );
    expect(syncKnopf).toBeDefined();
    expect(syncKnopf?.disabled).toBe(true);
    expect(syncKnopf?.getAttribute("aria-busy")).toBe("true");
    await act(async () => {
      syncKnopf!.click();
    });
    expect(onJetztAbgleichen).not.toHaveBeenCalled();

    expect(ziel.querySelector('[data-testid="sync-fortschritt"]')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(ziel.querySelector('[data-testid="sync-fortschritt"]')).not.toBeNull();
    expect(ziel.textContent).toContain("Synchronisiere");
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
    const syncKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Jetzt synchronisieren"),
    );
    expect(syncKnopf?.disabled).toBe(true);
    const fortsetzenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Fortsetzen"),
    );
    expect(fortsetzenKnopf).toBeDefined();
    await act(async () => {
      fortsetzenKnopf!.click();
    });
    expect(onPauseToggle).toHaveBeenCalledTimes(1);
  });

  it("shows offline, conflict (with clickable badge), and error states with actionable buttons", async () => {
    vi.setSystemTime(new Date(2026, 11, 19, 10, 10, 0));
    const zuletztLokal = lokalZeitIso(new Date(2026, 11, 19, 10, 5, 0));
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
          zuletzt={zuletztLokal}
          fehler={null}
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={onKonfliktLoesen}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    const konfliktBadge = ziel.querySelector<HTMLButtonElement>('[data-testid="sync-status-badge"]');
    expect(konfliktBadge?.tagName).toBe("BUTTON");
    expect(konfliktBadge?.dataset.status).toBe("konflikt");
    expect(konfliktBadge?.textContent).toBe("Konflikt in 1 Datei");
    expect(ziel.textContent).toContain("notizen/quanten.md");
    expect(ziel.querySelector('[data-testid="sync-zuletzt"]')?.textContent).toBe(
      "Zuletzt synchronisiert: vor 5 Min.",
    );

    // Direct jump to conflict dialog from conflict badge AND primary action button
    await act(async () => {
      konfliktBadge!.click();
    });
    expect(onKonfliktLoesen).toHaveBeenCalledTimes(1);

    const loesenKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Konflikt lösen"),
    );
    await act(async () => {
      loesenKnopf!.click();
    });
    expect(onKonfliktLoesen).toHaveBeenCalledTimes(2);

    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="offline"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={zuletztLokal}
          fehler={null}
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={onKonfliktLoesen}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    const offlineBadge = ziel.querySelector<HTMLElement>('[data-testid="sync-status-badge"]');
    expect(offlineBadge?.dataset.status).toBe("offline");
    expect(offlineBadge?.textContent).toBe("Offline");
    expect(ziel.querySelector('[data-testid="sync-offline-hinweis"]')?.textContent).toContain(
      "Offline",
    );
    expect(ziel.querySelector('[data-testid="sync-zuletzt"]')?.textContent).toBe(
      "Zuletzt synchronisiert: vor 5 Min.",
    );
    const offlineRetry = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Erneut versuchen"),
    );
    expect(offlineRetry?.disabled).toBe(false);
    await act(async () => {
      offlineRetry!.click();
    });
    expect(onJetztAbgleichen).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(
        <SyncPopover
          eingerichtet
          stand="fehler"
          pausiert={false}
          fortschritt={null}
          letzteDateien={[]}
          konflikte={[]}
          zuletzt={zuletztLokal}
          fehler="Zugang abgelehnt (403)."
          onJetztAbgleichen={onJetztAbgleichen}
          onPauseToggle={vi.fn()}
          onKonfliktLoesen={onKonfliktLoesen}
          onEinrichten={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    const fehlerBadge = ziel.querySelector<HTMLElement>('[data-testid="sync-status-badge"]');
    expect(fehlerBadge?.dataset.status).toBe("fehler");
    expect(fehlerBadge?.textContent).toBe("Sync-Fehler");
    expect(ziel.textContent).toContain("Zugang abgelehnt (403).");
    const retryKnopf = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Erneut versuchen"),
    );
    await act(async () => {
      retryKnopf!.click();
    });
    expect(onJetztAbgleichen).toHaveBeenCalledTimes(2);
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
