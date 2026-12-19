// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PodcastMediathek } from "./PodcastMediathek";
import * as api from "./api";
import type { PodcastFolge } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  podcastFolgenListe: vi.fn(),
  podcastJobStand: vi.fn(async () => null),
  podcastJobAbbrechen: vi.fn(async () => {}),
  podcastLoeschen: vi.fn(async () => {}),
  podcastAudioPfad: vi.fn(async () => null),
  podcastQuellenListe: vi.fn(async () => []),
}));

const beispielFolge: PodcastFolge = {
  schema: 1,
  id: "01F",
  slug: "optik-beugung-01",
  titel: "Beugung am Einzelspalt",
  format: "gespraech",
  laenge: "kurz",
  tiefe: "ueberblick",
  sprache: "de",
  anbieter: "gemini_tts",
  quellen: ["thema:1"],
  audio_datei: "optik-beugung-01.wav",
  dauer_s: 300,
  gehoert_s: 150,
  erstellt_am: "2026-12-19T00:00:00Z",
  kapitel: [],
  lesezeichen: [],
};

describe("PodcastMediathek states", () => {
  let el: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    vi.clearAllMocks();
    if (root) act(() => root.unmount());
    el?.remove();
  });

  async function render() {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(<PodcastMediathek fachId="optik" fachTitel="Optik" />);
    });
  }

  it("shows empty state with CTA button", async () => {
    vi.mocked(api.podcastFolgenListe).mockResolvedValueOnce([]);
    await render();
    expect(el.textContent).toContain("Noch keine Podcast-Folgen");
    expect(el.textContent).toContain("Neuer Podcast");
  });

  it("shows error state with retry button", async () => {
    vi.mocked(api.podcastFolgenListe).mockRejectedValueOnce(new Error("Lesefehler"));
    await render();
    expect(el.getAttribute("role") || el.querySelector('[role="alert"]')).toBeTruthy();
    expect(el.textContent).toContain("Lesefehler");
    expect(el.textContent).toContain("Erneut versuchen");
  });

  it("shows loading state only after delay", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(api.podcastFolgenListe).mockReturnValueOnce(new Promise(() => {}));
      await render();
      expect(el.textContent).not.toContain("Podcast-Folgen werden geladen");
      await act(async () => {
        vi.advanceTimersByTime(220);
      });
      expect(el.textContent).toContain("Podcast-Folgen werden geladen");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows filled list with format, duration and progress", async () => {
    vi.mocked(api.podcastFolgenListe).mockResolvedValueOnce([beispielFolge]);
    await render();
    expect(el.textContent).toContain("Beugung am Einzelspalt");
    expect(el.textContent).toContain("Gespräch");
    expect(el.textContent).toContain("5:00");
    expect(el.textContent).toContain("50 %");
  });

  it("switches to generator on clicking Neuer Podcast", async () => {
    vi.mocked(api.podcastFolgenListe).mockResolvedValueOnce([]);
    await render();
    const btn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Neuer Podcast"),
    );
    expect(btn).toBeTruthy();
    await act(async () => {
      btn!.click();
    });
    expect(el.querySelector('[data-testid="podcast-generator"]')).toBeTruthy();
  });
});
