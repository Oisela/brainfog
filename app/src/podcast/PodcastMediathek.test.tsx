// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PodcastMediathek } from "./PodcastMediathek";
import * as api from "./api";
import type { PodcastFolge } from "./typen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  convertFileSrc: (pfad: string) => (pfad.startsWith("blob:") ? pfad : `asset://localhost${pfad}`),
}));

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  podcastFolgenListe: vi.fn(),
  podcastFolgeLaden: vi.fn(),
  podcastSkriptEntwurf: vi.fn(),
  podcastAudioStarten: vi.fn(),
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

  it("reloads finished episode from backend before opening the player", async () => {
    vi.useFakeTimers();
    try {
      const entwurf: PodcastFolge = {
        ...beispielFolge,
        slug: "neu-01",
        titel: "Frisch erstellt",
        audio_datei: null,
        dauer_s: 10,
        kapitel: [
          {
            titel: "Kapitel 1",
            start_s: 0,
            ende_s: 0,
            turns: [{ sprecher: "Briefing", text: "Text", start_s: 0, ende_s: 0 }],
          },
        ],
      };
      const fertig: PodcastFolge = {
        ...entwurf,
        audio_datei: "neu-01.wav",
        dauer_s: 42,
        kapitel: [
          {
            titel: "Kapitel 1",
            start_s: 0,
            ende_s: 42,
            turns: [{ sprecher: "Briefing", text: "Text", start_s: 0, ende_s: 42 }],
          },
        ],
      };

      vi.mocked(api.podcastFolgenListe).mockResolvedValue([]);
      vi.mocked(api.podcastSkriptEntwurf).mockResolvedValueOnce({
        folge: entwurf,
        vorschau: { zeichen: 4, stille_s: 0, dauer_s: 1, kosten_usd: 0.0001 },
        hinweis: null,
      });
      vi.mocked(api.podcastAudioStarten).mockResolvedValueOnce({
        status: "laeuft",
        fach: "optik",
        slug: "neu-01",
        titel: "Frisch erstellt",
        kapitel_fertig: 0,
        kapitel_gesamt: 1,
        meldung: "Startet …",
        fehler: null,
        kosten_usd: 0,
      });
      vi.mocked(api.podcastJobStand).mockResolvedValue({
        status: "fertig",
        fach: "optik",
        slug: "neu-01",
        titel: "Frisch erstellt",
        kapitel_fertig: 1,
        kapitel_gesamt: 1,
        meldung: "Fertig.",
        fehler: null,
        kosten_usd: 0.001,
      });
      vi.mocked(api.podcastFolgeLaden).mockResolvedValueOnce(fertig);
      vi.mocked(api.podcastAudioPfad).mockResolvedValueOnce("/tmp/neu-01.wav");

      await render();
      const neuerBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Neuer Podcast"),
      );
      await act(async () => {
        neuerBtn!.click();
      });

      const skriptBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Skript erstellen"),
      );
      await act(async () => {
        skriptBtn!.click();
      });

      const audioBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Audio jetzt erzeugen"),
      );
      await act(async () => {
        audioBtn!.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(700);
      });

      expect(api.podcastFolgeLaden).toHaveBeenCalledWith("optik", "neu-01");
      const exportBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Audio exportieren"),
      );
      expect(exportBtn?.disabled).toBe(false);
      expect(el.textContent).toContain("0:42");
    } finally {
      vi.useRealTimers();
    }
  });

  it("resets player bookmarks when switching between episodes via startSlug", async () => {
    const folgeA: PodcastFolge = {
      ...beispielFolge,
      slug: "folge-a",
      titel: "Folge A",
      lesezeichen: [
        { id: "lz-a", zeit_s: 10, zitat: "Zitat A", frage: "Frage A", erstellt_am: "2026-12-19T00:00:00Z" },
      ],
    };
    const folgeB: PodcastFolge = {
      ...beispielFolge,
      slug: "folge-b",
      titel: "Folge B",
      lesezeichen: [
        { id: "lz-b", zeit_s: 20, zitat: "Zitat B", frage: "Frage B", erstellt_am: "2026-12-19T00:00:00Z" },
      ],
    };
    vi.mocked(api.podcastFolgenListe).mockResolvedValue([folgeA, folgeB]);

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(<PodcastMediathek fachId="optik" fachTitel="Optik" startSlug="folge-a" />);
    });
    expect(el.textContent).toContain("Frage A");
    expect(el.textContent).not.toContain("Frage B");

    await act(async () => {
      root.render(<PodcastMediathek fachId="optik" fachTitel="Optik" startSlug="folge-b" />);
    });
    expect(el.textContent).toContain("Frage B");
    expect(el.textContent).not.toContain("Frage A");
  });

  it("refreshes job banner immediately when closing the generator", async () => {
    vi.mocked(api.podcastFolgenListe).mockResolvedValueOnce([]);
    vi.mocked(api.podcastJobStand).mockResolvedValueOnce(null);
    await render();

    const neuerBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Neuer Podcast"),
    );
    await act(async () => {
      neuerBtn!.click();
    });

    vi.mocked(api.podcastJobStand).mockResolvedValueOnce({
      status: "laeuft",
      fach: "optik",
      slug: "laufend-01",
      titel: "Laufende Folge",
      kapitel_fertig: 1,
      kapitel_gesamt: 3,
      meldung: "Vertont Kapitel 2/3 …",
      fehler: null,
      kosten_usd: 0,
    });
    const schliessenBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Schließen"),
    );
    await act(async () => {
      schliessenBtn!.click();
    });

    expect(el.textContent).toContain("Laufende Folge");
    expect(el.textContent).toContain("Vertont Kapitel 2/3");
  });

  it("stays in list view after clicking Zurück zur Liste when opened via startSlug", async () => {
    vi.mocked(api.podcastFolgenListe).mockResolvedValue([beispielFolge]);

    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
    await act(async () => {
      root.render(
        <PodcastMediathek fachId="optik" fachTitel="Optik" startSlug={beispielFolge.slug} />,
      );
    });
    expect(el.querySelector('[data-testid="podcast-player"]')).toBeTruthy();

    const zurueckBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Zurück zur Liste"),
    );
    expect(zurueckBtn).toBeTruthy();
    await act(async () => {
      zurueckBtn!.click();
    });
    expect(el.querySelector('[data-testid="podcast-mediathek"]')).toBeTruthy();
    expect(el.querySelector('[data-testid="podcast-player"]')).toBeNull();
  });

  it("leaves generator and shows error when loading finished episode fails", async () => {
    vi.useFakeTimers();
    try {
      const entwurf: PodcastFolge = {
        ...beispielFolge,
        slug: "fehler-laden-01",
        titel: "Ladefehler-Folge",
        audio_datei: null,
        kapitel: [
          {
            titel: "Kapitel 1",
            start_s: 0,
            ende_s: 0,
            turns: [{ sprecher: "Briefing", text: "Text", start_s: 0, ende_s: 0 }],
          },
        ],
      };
      vi.mocked(api.podcastFolgenListe).mockResolvedValue([]);
      vi.mocked(api.podcastSkriptEntwurf).mockResolvedValueOnce({
        folge: entwurf,
        vorschau: { zeichen: 4, stille_s: 0, dauer_s: 1, kosten_usd: 0.0001 },
        hinweis: null,
      });
      vi.mocked(api.podcastAudioStarten).mockResolvedValueOnce({
        status: "laeuft",
        fach: "optik",
        slug: "fehler-laden-01",
        titel: "Ladefehler-Folge",
        kapitel_fertig: 0,
        kapitel_gesamt: 1,
        meldung: "Startet …",
        fehler: null,
        kosten_usd: 0,
      });
      vi.mocked(api.podcastJobStand).mockResolvedValue({
        status: "fertig",
        fach: "optik",
        slug: "fehler-laden-01",
        titel: "Ladefehler-Folge",
        kapitel_fertig: 1,
        kapitel_gesamt: 1,
        meldung: "Fertig.",
        fehler: null,
        kosten_usd: 0.001,
      });
      vi.mocked(api.podcastFolgeLaden).mockRejectedValueOnce(new Error("Datei fehlt"));

      await render();
      const neuerBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Neuer Podcast"),
      );
      await act(async () => {
        neuerBtn!.click();
      });
      const skriptBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Skript erstellen"),
      );
      await act(async () => {
        skriptBtn!.click();
      });
      const audioBtn = Array.from(el.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Audio jetzt erzeugen"),
      );
      await act(async () => {
        audioBtn!.click();
      });
      await act(async () => {
        vi.advanceTimersByTime(700);
      });

      expect(el.querySelector('[data-testid="podcast-mediathek"]')).toBeTruthy();
      expect(el.querySelector('[role="alert"]')?.textContent).toContain("Datei fehlt");
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards out-of-order episode open responses and revokes stale blob URLs", async () => {
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const folgeA: PodcastFolge = { ...beispielFolge, slug: "folge-a", titel: "Folge A", audio_datei: null };
    const folgeB: PodcastFolge = { ...beispielFolge, slug: "folge-b", titel: "Folge B", audio_datei: null };
    vi.mocked(api.podcastFolgenListe).mockResolvedValueOnce([folgeA, folgeB]);

    let resolveA!: (v: string | null) => void;
    let resolveB!: (v: string | null) => void;
    vi.mocked(api.podcastAudioPfad)
      .mockImplementationOnce(() => new Promise<string | null>((res) => { resolveA = res; }))
      .mockImplementationOnce(() => new Promise<string | null>((res) => { resolveB = res; }));

    await render();
    const oeffnenBtns = Array.from(el.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Öffnen"),
    );
    expect(oeffnenBtns).toHaveLength(2);

    // Click A first, then quickly click B before A resolves.
    await act(async () => {
      oeffnenBtns[0].click();
      oeffnenBtns[1].click();
    });

    // B resolves first -> player shows B.
    await act(async () => {
      resolveB("/tmp/folge-b.wav");
    });
    expect(el.querySelector('[data-testid="podcast-player"]')?.textContent).toContain("Folge B");

    // Stale A resolves later with a blob URL -> ignored and blob URL revoked immediately.
    await act(async () => {
      resolveA("blob:http://localhost/stale-a");
    });
    expect(el.querySelector('[data-testid="podcast-player"]')?.textContent).toContain("Folge B");
    expect(el.querySelector('[data-testid="podcast-player"]')?.textContent).not.toContain("Folge A");
    expect(revokeSpy).toHaveBeenCalledWith("blob:http://localhost/stale-a");
    revokeSpy.mockRestore();
  });
});
