// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { LiveSyncBanner } from "./LiveSyncBanner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("LiveSyncBanner", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setzeAppSprache("de");
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    ziel.remove();
    setzeAppSprache("de");
  });

  async function zeichne(el: ReactElement) {
    await act(async () => root.render(el));
  }

  it("renders the auto-merge notice in German and calls onSchliessen", async () => {
    const onSchliessen = vi.fn();
    await zeichne(<LiveSyncBanner art="hinweis" onSchliessen={onSchliessen} />);

    const banner = ziel.querySelector('[data-testid="notiz-live-sync-hinweis"]')!;
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent).toContain("Änderungen von anderem Gerät automatisch zusammengeführt");

    const knopf = ziel.querySelector<HTMLButtonElement>('[data-testid="notiz-live-sync-schliessen"]')!;
    expect(knopf.textContent).toBe("Schließen");
    await act(async () => knopf.click());
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("renders the auto-merge notice in English", async () => {
    setzeAppSprache("en");
    await zeichne(<LiveSyncBanner art="hinweis" onSchliessen={vi.fn()} />);

    const banner = ziel.querySelector('[data-testid="notiz-live-sync-hinweis"]')!;
    expect(banner.textContent).toContain("Merged updates from another device");
    expect(ziel.querySelector('[data-testid="notiz-live-sync-schliessen"]')!.textContent).toBe("Dismiss");
  });

  it("renders the conflict banner in German with all three actions", async () => {
    const onEigene = vi.fn();
    const onAndere = vi.fn();
    const onBeide = vi.fn();
    await zeichne(
      <LiveSyncBanner art="konflikt" onEigene={onEigene} onAndere={onAndere} onBeide={onBeide} />,
    );

    const banner = ziel.querySelector('[data-testid="notiz-konflikt"]')!;
    expect(banner.getAttribute("role")).toBe("alert");
    expect(banner.textContent).toContain("Diese Notiz wurde auf einem anderen Gerät gleichzeitig geändert");

    const eigene = ziel.querySelector<HTMLButtonElement>('[data-testid="notiz-konflikt-eigene"]')!;
    const andere = ziel.querySelector<HTMLButtonElement>('[data-testid="notiz-konflikt-andere"]')!;
    const beide = ziel.querySelector<HTMLButtonElement>('[data-testid="notiz-konflikt-beide"]')!;
    expect(eigene.textContent).toBe("Meine Fassung behalten");
    expect(andere.textContent).toBe("Andere Fassung übernehmen");
    expect(beide.textContent).toBe("Beide behalten (untereinander)");

    await act(async () => eigene.click());
    await act(async () => andere.click());
    await act(async () => beide.click());
    expect(onEigene).toHaveBeenCalledTimes(1);
    expect(onAndere).toHaveBeenCalledTimes(1);
    expect(onBeide).toHaveBeenCalledTimes(1);
  });

  it("renders the conflict banner in English", async () => {
    setzeAppSprache("en");
    await zeichne(
      <LiveSyncBanner art="konflikt" onEigene={vi.fn()} onAndere={vi.fn()} onBeide={vi.fn()} />,
    );

    const banner = ziel.querySelector('[data-testid="notiz-konflikt"]')!;
    expect(banner.textContent).toContain("This note was modified on another device at the same time");
    expect(ziel.querySelector('[data-testid="notiz-konflikt-eigene"]')!.textContent).toBe("Keep my version");
    expect(ziel.querySelector('[data-testid="notiz-konflikt-andere"]')!.textContent).toBe("Use other version");
    expect(ziel.querySelector('[data-testid="notiz-konflikt-beide"]')!.textContent).toBe("Keep both (stacked)");
  });
});
