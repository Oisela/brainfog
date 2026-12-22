// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PodcastGenerator } from "./PodcastGenerator";
import * as api from "./api";
import type { PodcastFolge, PodcastQuelle } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  podcastQuellenListe: vi.fn(),
  podcastSkriptEntwurf: vi.fn(),
  podcastVorschauBerechnen: vi.fn(),
  podcastAudioStarten: vi.fn(),
  podcastJobStand: vi.fn(async () => null),
  podcastJobAbbrechen: vi.fn(async () => {}),
}));

const quellen: PodcastQuelle[] = [
  { id: "thema:1", titel: "Einzelspalt", art: "thema" },
  { id: "skript:1", titel: "Kapitel 3: Beugung", art: "pdf" },
];

const entwurfFolge: PodcastFolge = {
  schema: 1,
  id: "01G",
  slug: "beugung-01g",
  titel: "Beugung kompakt",
  format: "pruefungs_drill",
  laenge: "kurz",
  tiefe: "pruefungsniveau",
  sprache: "de",
  anbieter: "gemini_tts",
  quellen: ["thema:1"],
  audio_datei: null,
  dauer_s: 15,
  gehoert_s: 0,
  erstellt_am: "2026-12-19T00:00:00Z",
  kapitel: [
    {
      titel: "Frage 1",
      start_s: 0,
      ende_s: 0,
      turns: [
        {
          sprecher: "Pruefer",
          text: "Was ist Beugung?",
          start_s: 0,
          ende_s: 0,
          pause_nach_s: 7,
        },
        {
          sprecher: "Erklaerer",
          text: "Ablenkung von Wellen am Hindernis.",
          start_s: 0,
          ende_s: 0,
        },
      ],
    },
  ],
  lesezeichen: [],
};

describe("PodcastGenerator two-stage flow", () => {
  let el: HTMLDivElement;
  let root: Root;

  afterEach(() => {
    vi.resetAllMocks();
    if (root) act(() => root.unmount());
    el?.remove();
  });

  it("loads sources, generates stage 1 script preview with cost, and starts stage 2 audio", async () => {
    vi.mocked(api.podcastQuellenListe).mockResolvedValueOnce(quellen);
    vi.mocked(api.podcastSkriptEntwurf).mockResolvedValueOnce({
      folge: entwurfFolge,
      vorschau: { zeichen: 50, stille_s: 7, dauer_s: 10.4, kosten_usd: 0.0003 },
      hinweis: null,
    });
    vi.mocked(api.podcastAudioStarten).mockResolvedValueOnce({
      status: "laeuft",
      fach: "optik",
      slug: entwurfFolge.slug,
      titel: entwurfFolge.titel,
      kapitel_fertig: 0,
      kapitel_gesamt: 1,
      meldung: "Vertonung startet …",
      fehler: null,
      kosten_usd: 0,
    });

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(
        <PodcastGenerator
          fachId="optik"
          fachTitel="Optik"
          onAbbrechen={() => {}}
          onFertig={() => {}}
        />,
      );
    });

    expect(el.textContent).toContain("Einzelspalt");
    expect(el.textContent).toContain("Kapitel 3: Beugung");
    expect(el.textContent).toContain("Prüfungs-Drill");

    // Trigger Stage 1
    const skriptBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Skript erstellen"),
    );
    expect(skriptBtn).toBeTruthy();
    await act(async () => {
      skriptBtn!.click();
    });

    expect(api.podcastSkriptEntwurf).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain("Beugung kompakt");
    expect(el.textContent).toContain("50 Zeichen");
    expect(el.textContent).toContain("7 s Denkpause");

    // Trigger Stage 2
    const audioBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Audio jetzt erzeugen"),
    );
    expect(audioBtn).toBeTruthy();
    await act(async () => {
      audioBtn!.click();
    });

    expect(api.podcastAudioStarten).toHaveBeenCalledTimes(1);
    expect(el.textContent).toContain("Abbrechen");
  });

  it("shows link to connections settings if TTS fails with missing key while keeping script visible", async () => {
    vi.mocked(api.podcastQuellenListe).mockResolvedValueOnce(quellen);
    vi.mocked(api.podcastSkriptEntwurf).mockResolvedValueOnce({
      folge: entwurfFolge,
      vorschau: { zeichen: 50, stille_s: 7, dauer_s: 10.4, kosten_usd: 0.0003 },
      hinweis: "Kein KI-Modell verbunden — lokaler Entwurf aus deinen Quellen erstellt.",
    });
    vi.mocked(api.podcastAudioStarten).mockRejectedValueOnce(
      new Error("Kein Gemini-API-Schlüssel hinterlegt."),
    );

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(
        <PodcastGenerator
          fachId="optik"
          fachTitel="Optik"
          onAbbrechen={() => {}}
          onFertig={() => {}}
        />,
      );
    });

    const skriptBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Skript erstellen"),
    );
    await act(async () => {
      skriptBtn!.click();
    });
    expect(el.textContent).toContain("lokaler Entwurf");

    const audioBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Audio jetzt erzeugen"),
    );
    await act(async () => {
      audioBtn!.click();
    });

    expect(el.textContent).toContain("Kein Gemini-API-Schlüssel");
    expect(el.textContent).toContain("Verbindungen & MCP");
    // Script remains readable
    expect(el.textContent).toContain("Beugung kompakt");
  });

  it("recalculates preview via backend command when provider changes in stage 2", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(api.podcastQuellenListe).mockResolvedValueOnce(quellen);
      vi.mocked(api.podcastSkriptEntwurf).mockResolvedValueOnce({
        folge: entwurfFolge,
        vorschau: { zeichen: 50, stille_s: 7, dauer_s: 10.4, kosten_usd: 0.0003 },
        hinweis: null,
      });
      vi.mocked(api.podcastVorschauBerechnen).mockResolvedValueOnce({
        zeichen: 50,
        stille_s: 7,
        dauer_s: 10.4,
        kosten_usd: 0.02,
      });

      el = document.createElement("div");
      document.body.appendChild(el);
      root = createRoot(el);
      await act(async () => {
        root.render(
          <PodcastGenerator
            fachId="optik"
            fachTitel="Optik"
            onAbbrechen={() => {}}
            onFertig={() => {}}
          />,
        );
      });

      const skriptBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Skript erstellen"),
      );
      await act(async () => {
        skriptBtn!.click();
      });

      expect(api.podcastVorschauBerechnen).not.toHaveBeenCalled();

      const anbieterSelect = el.querySelector<HTMLSelectElement>('select[aria-label="TTS-Anbieter"]');
      expect(anbieterSelect).toBeTruthy();
      await act(async () => {
        anbieterSelect!.value = "eleven_labs";
        anbieterSelect!.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(200);
      });

      expect(api.podcastVorschauBerechnen).toHaveBeenCalledWith(entwurfFolge.kapitel, "eleven_labs");
      expect(el.textContent).toContain("0,02 $");
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-enables script button and ignores stale draft when fachId changes mid-request", async () => {
    let resolveEntwurf!: (v: {
      folge: PodcastFolge;
      vorschau: { zeichen: number; stille_s: number; dauer_s: number; kosten_usd: number };
      hinweis: string | null;
    }) => void;
    vi.mocked(api.podcastQuellenListe).mockResolvedValue(quellen);
    vi.mocked(api.podcastSkriptEntwurf).mockImplementationOnce(
      () => new Promise((res) => { resolveEntwurf = res; }),
    );

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(
        <PodcastGenerator
          fachId="optik"
          fachTitel="Optik"
          onAbbrechen={() => {}}
          onFertig={() => {}}
        />,
      );
    });

    const skriptBtn = () =>
      Array.from(el.querySelectorAll("button")).find(
        (b) =>
          b.textContent?.includes("Skript erstellen") ||
          b.textContent?.includes("Skript wird geschrieben"),
      )!;

    await act(async () => {
      skriptBtn().click();
    });
    expect(skriptBtn().disabled).toBe(true);

    // Switch subject while script generation is still pending.
    await act(async () => {
      root.render(
        <PodcastGenerator
          fachId="mechanik"
          fachTitel="Mechanik"
          onAbbrechen={() => {}}
          onFertig={() => {}}
        />,
      );
    });
    expect(skriptBtn().disabled).toBe(false);
    expect(skriptBtn().textContent).toContain("Skript erstellen");

    // Late resolution from the old subject must be ignored.
    await act(async () => {
      resolveEntwurf({
        folge: entwurfFolge,
        vorschau: { zeichen: 50, stille_s: 7, dauer_s: 10.4, kosten_usd: 0.0003 },
        hinweis: null,
      });
    });
    expect(el.textContent).not.toContain("Skript-Vorschau");
    expect(skriptBtn().disabled).toBe(false);
  });
});
