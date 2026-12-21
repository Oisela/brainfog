// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AbsturzBefund } from "../../../typen/AbsturzBefund";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, type FeedbackAnfrage } from "./anfrage";
import { AbsturzHinweis, type AbsturzApi } from "./AbsturzHinweis";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BEFUND: AbsturzBefund = {
  app_log_zeilen: ["2026-12-21T18:00:00+01:00 Probe: ok"],
  arch: "x86_64",
  breadcrumb: "uebung_vorbereiten",
  breadcrumb_am: "2026-12-21T18:05:00+01:00",
  diagnose_markdown: "## Absturz-Diagnose (automatisch bereinigt)\n\n- Letzter Schritt: uebung_vorbereiten\n",
  gestartet_am: "2026-12-21T18:00:00+01:00",
  grund: "unerwartet_beendet",
  os: "windows",
  version: "0.8.58",
};

describe("AbsturzHinweis", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setzeAnfragenZurueck();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    setzeAnfragenZurueck();
  });

  async function warte() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("bleibt unsichtbar, wenn kein Absturz-Befund vorliegt", async () => {
    const api: AbsturzApi = {
      befund: vi.fn(async () => null),
      quittieren: vi.fn(async () => {}),
    };
    await act(async () => root.render(<AbsturzHinweis api={api} />));
    await warte();
    expect(ziel.querySelector('[data-testid="absturz-hinweis"]')).toBeNull();
  });

  it("zeigt das Banner bei erkanntem Absturz und räumt es bei Ignorieren weg", async () => {
    const api: AbsturzApi = {
      befund: vi.fn(async () => BEFUND),
      quittieren: vi.fn(async () => {}),
    };
    await act(async () => root.render(<AbsturzHinweis api={api} />));
    await warte();

    const banner = ziel.querySelector('[data-testid="absturz-hinweis"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain("Brainfog wurde beim letzten Mal unerwartet beendet — als Feedback melden?");
    expect(banner?.textContent).toContain("uebung_vorbereiten");

    const ignorieren = [...ziel.querySelectorAll("button")].find((b) => b.textContent?.includes("Ignorieren"));
    expect(ignorieren).toBeDefined();
    await act(async () => {
      ignorieren!.click();
    });
    await warte();

    expect(api.quittieren).toHaveBeenCalledTimes(1);
    expect(ziel.querySelector('[data-testid="absturz-hinweis"]')).toBeNull();
  });

  it("öffnet den Feedback-Dialog vorausgefüllt mit aktivem Log-Häkchen und quittiert nach dem Senden", async () => {
    const anfragen: FeedbackAnfrage[] = [];
    const abbestellen = hoereFeedbackAnfragen((a) => anfragen.push(a));
    const api: AbsturzApi = {
      befund: vi.fn(async () => BEFUND),
      quittieren: vi.fn(async () => {}),
    };
    await act(async () => root.render(<AbsturzHinweis api={api} />));
    await warte();

    const melden = [...ziel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Absturz als Feedback melden"),
    );
    expect(melden).toBeDefined();
    await act(async () => {
      melden!.click();
    });

    expect(anfragen).toHaveLength(1);
    expect(anfragen[0].art).toBe("fehler");
    expect(anfragen[0].mitLog).toBe(true);
    expect(anfragen[0].absturzDiagnose).toBe(BEFUND.diagnose_markdown);
    expect(anfragen[0].text).toContain("unerwartet beendet");

    // Banner stays until feedback is actually sent, then dismisses cleanly.
    expect(api.quittieren).not.toHaveBeenCalled();
    await act(async () => {
      anfragen[0].onGesendet?.();
    });
    await warte();
    expect(api.quittieren).toHaveBeenCalledTimes(1);
    expect(ziel.querySelector('[data-testid="absturz-hinweis"]')).toBeNull();
    abbestellen();
  });
});
