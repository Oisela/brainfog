// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PodcastPlayer } from "./PodcastPlayer";
import { PodcastMiniLeiste } from "./PodcastMiniLeiste";
import * as api from "./api";
import { podcastPlayer } from "./playerStore";
import type { PodcastFolge } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  podcastLesezeichenHinzufuegen: vi.fn(),
  podcastLesezeichenLoeschen: vi.fn(async () => ({})),
  podcastFortschrittSpeichern: vi.fn(async () => {}),
  podcastExportieren: vi.fn(),
}));

const testFolge: PodcastFolge = {
  schema: 1,
  id: "01P",
  slug: "optik-player-01",
  titel: "Wellenoptik Wiederholung",
  format: "gespraech",
  laenge: "kurz",
  tiefe: "ueberblick",
  sprache: "de",
  anbieter: "gemini_tts",
  quellen: [],
  audio_datei: "optik-player-01.wav",
  dauer_s: 120,
  gehoert_s: 30,
  erstellt_am: "2026-12-19T00:00:00Z",
  kapitel: [
    {
      titel: "Grundlagen",
      start_s: 0,
      ende_s: 60,
      turns: [{ sprecher: "Moderator", text: "Was sind Elementarwellen?", start_s: 0, ende_s: 60 }],
    },
    {
      titel: "Einzelspalt",
      start_s: 60,
      ende_s: 120,
      turns: [{ sprecher: "Erklaerer", text: "Jeder Punkt im Spalt sendet.", start_s: 60, ende_s: 120 }],
    },
  ],
  lesezeichen: [],
};

describe("PodcastPlayer and PodcastMiniLeiste", () => {
  let el: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    vi.resetAllMocks();
    act(() => {
      podcastPlayer.schliessen();
      if (root) root.unmount();
    });
    el?.remove();
  });

  it("renders chapters, transcript, tempo selector and adds a bookmark", async () => {
    const mitLesezeichen: PodcastFolge = {
      ...testFolge,
      lesezeichen: [
        {
          id: "LZ1",
          zeit_s: 30,
          zitat: "Was sind Elementarwellen?",
          frage: "Nochmal nachlesen",
          erstellt_am: "2026-12-19T00:01:00Z",
        },
      ],
    };
    vi.mocked(api.podcastLesezeichenHinzufuegen).mockResolvedValueOnce(mitLesezeichen);

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(
        <PodcastPlayer
          fachId="optik"
          folge={testFolge}
          audioUrl={null}
          onZurueck={() => {}}
          onAktualisiert={() => {}}
        />,
      );
    });

    expect(el.textContent).toContain("Wellenoptik Wiederholung");
    expect(el.textContent).toContain("Grundlagen");
    expect(el.textContent).toContain("Einzelspalt");
    expect(el.textContent).toContain("Was sind Elementarwellen?");
    expect(el.textContent).toContain("Stelle merken");

    const merken = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Stelle merken"),
    );
    await act(async () => {
      merken!.click();
    });
    expect(api.podcastLesezeichenHinzufuegen).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain("Nochmal nachlesen");
  });

  it("renders mini player only when an episode is active and supports opening/closing", async () => {
    const oeffnenSpy = vi.fn();
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);

    await act(async () => {
      root.render(<PodcastMiniLeiste onOeffne={oeffnenSpy} />);
    });
    expect(el.querySelector('[data-testid="podcast-mini-leiste"]')).toBeNull();

    await act(async () => {
      await podcastPlayer.oeffnen("optik", testFolge, null, false);
    });
    expect(el.querySelector('[data-testid="podcast-mini-leiste"]')).toBeTruthy();
    expect(el.textContent).toContain("Wellenoptik Wiederholung");

    const openBtn = el.querySelector<HTMLButtonElement>('[data-testid="podcast-mini-oeffnen"]');
    await act(async () => {
      openBtn!.click();
    });
    expect(oeffnenSpy).toHaveBeenCalledWith("optik", "optik-player-01");

    const closeBtn = el.querySelector<HTMLButtonElement>('[data-testid="podcast-mini-schliessen"]');
    await act(async () => {
      closeBtn!.click();
    });
    expect(el.querySelector('[data-testid="podcast-mini-leiste"]')).toBeNull();
  });

  it("supports keyboard shortcuts outside text inputs and ignores focused inputs or IME composing", async () => {
    const oeffnenSpy = vi.spyOn(podcastPlayer, "oeffnen").mockResolvedValue();
    const springeSpy = vi.spyOn(podcastPlayer, "springeZu").mockImplementation(() => {});

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(
        <PodcastPlayer
          fachId="optik"
          folge={testFolge}
          audioUrl="asset:///optik-player-01.wav"
          onZurueck={() => {}}
          onAktualisiert={() => {}}
        />,
      );
    });

    // Inside bookmark text input: Space and ArrowRight must be ignored.
    const input = el.querySelector<HTMLInputElement>('input[type="text"]')!;
    input.focus();
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    });
    expect(oeffnenSpy).not.toHaveBeenCalled();
    expect(springeSpy).not.toHaveBeenCalled();

    // During IME composing outside input: must also be ignored.
    input.blur();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", isComposing: true, cancelable: true }));
    });
    expect(oeffnenSpy).not.toHaveBeenCalled();

    // Outside inputs: ArrowRight jumps +15s and Space starts playback.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    });
    expect(springeSpy).toHaveBeenCalledWith(45);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", cancelable: true }));
    });
    expect(oeffnenSpy).toHaveBeenCalledWith("optik", testFolge, "asset:///optik-player-01.wav", true);

    // After unmount, listener is removed and shortcuts no longer trigger.
    oeffnenSpy.mockClear();
    springeSpy.mockClear();
    await act(async () => {
      root.unmount();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
    });
    expect(springeSpy).not.toHaveBeenCalled();
    expect(oeffnenSpy).not.toHaveBeenCalled();
  });

  it("exports audio via Rust save dialog without JS save() and handles cancel and errors", async () => {
    vi.mocked(api.podcastExportieren)
      .mockResolvedValueOnce({
        pfad: "/tmp/optik-player-01.wav",
        format: "wav",
        bytes: 4096,
      })
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("Zielpfad für den Audio-Export muss auf `.wav` enden."));

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(
        <PodcastPlayer
          fachId="optik"
          folge={testFolge}
          audioUrl={null}
          onZurueck={() => {}}
          onAktualisiert={() => {}}
        />,
      );
    });

    const exportBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Audio exportieren"),
    )!;

    // 1. Successful export shows status message and passes only (fachId, slug).
    await act(async () => {
      exportBtn.click();
    });
    expect(api.podcastExportieren).toHaveBeenNthCalledWith(1, "optik", "optik-player-01");
    expect(el.querySelector('[role="status"]')?.textContent).toContain(
      "Exportiert als WAV (/tmp/optik-player-01.wav).",
    );
    expect(el.querySelector('[role="alert"]')).toBeNull();

    // 2. Cancelled dialog (null) clears previous status and shows no error.
    await act(async () => {
      exportBtn.click();
    });
    expect(api.podcastExportieren).toHaveBeenNthCalledWith(2, "optik", "optik-player-01");
    expect(el.querySelector('[role="status"]')).toBeNull();
    expect(el.querySelector('[role="alert"]')).toBeNull();

    // 3. Backend error shows alert.
    await act(async () => {
      exportBtn.click();
    });
    expect(el.querySelector('[role="alert"]')?.textContent).toContain(".wav");

    // 4. Button label never promises MP3 even if metadata mentions .mp3.
    await act(async () => {
      root.render(
        <PodcastPlayer
          fachId="optik"
          folge={{ ...testFolge, audio_datei: "legacy.mp3" }}
          audioUrl={null}
          onZurueck={() => {}}
          onAktualisiert={() => {}}
        />,
      );
    });
    expect(el.textContent).toContain("Audio exportieren");
    expect(el.textContent).not.toContain("Als MP3 exportieren");
  });
});
