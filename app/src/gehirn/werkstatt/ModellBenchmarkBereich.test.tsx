// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModellBenchmarkBereich, type BenchmarkBericht } from "./ModellBenchmarkBereich";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const BEISPIEL_BERICHT: BenchmarkBericht = {
  gold_anzahl: 18,
  kategorien: {
    bestaetigung: 3,
    lernfrage: 3,
    herleitung: 4,
    no_spoiler: 3,
    whiteboard: 3,
    ehrlichkeit: 2,
  },
  quelle: "vault",
  paare: [
    {
      paar_id: "helium-neon",
      label: "Helium + Neon-Denker",
      schnell_modell: "gemini-helium",
      denker_modell: "gemini-neon",
      zuege_gesamt: 18,
      zuege_gemessen: 18,
      ttft_avg_ms: 420.5,
      ttft_p95_ms: 680,
      gesamt_avg_ms: 1520,
      kosten_gesamt_usd: 0.036,
      kosten_schnitt_usd: 0.002,
      no_spoiler_quote: 1,
      fach_quote: 0.944,
      werkzeug_quote: 1,
      qualitaet_score: 97.5,
      empfohlen: true,
    },
    {
      paar_id: "sonnet-opus",
      label: "Sonnet + Opus",
      schnell_modell: "claude-sonnet",
      denker_modell: "claude-opus",
      zuege_gesamt: 18,
      zuege_gemessen: 18,
      ttft_avg_ms: 910,
      ttft_p95_ms: 1450,
      gesamt_avg_ms: 2840,
      kosten_gesamt_usd: 0.27,
      kosten_schnitt_usd: 0.015,
      no_spoiler_quote: 0.944,
      fach_quote: 0.944,
      werkzeug_quote: 0.944,
      qualitaet_score: 94.4,
      empfohlen: false,
    },
  ],
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

describe("ModellBenchmarkBereich", () => {
  it("zeigt den Ladezustand erst nach 200 ms (D12)", async () => {
    vi.useFakeTimers();
    let resolveLaden!: (b: BenchmarkBericht) => void;
    const lade = vi.fn(() => new Promise<BenchmarkBericht>((res) => (resolveLaden = res)));

    await act(async () => {
      root.render(<ModellBenchmarkBereich ladeBenchmark={lade} />);
    });
    expect(host.textContent).not.toContain("Benchmark-Ergebnisse werden geladen");

    await act(async () => {
      vi.advanceTimersByTime(220);
    });
    expect(host.textContent).toContain("Benchmark-Ergebnisse werden geladen");

    await act(async () => {
      resolveLaden(BEISPIEL_BERICHT);
      await Promise.resolve();
    });
    expect(host.textContent).not.toContain("Benchmark-Ergebnisse werden geladen");
    expect(host.textContent).toContain("Helium + Neon-Denker");
  });

  it("zeigt den Leerzustand mit Hinweis auf den nächsten Schritt", async () => {
    const lade = vi.fn(async (): Promise<BenchmarkBericht> => ({
      gold_anzahl: 18,
      kategorien: {
        bestaetigung: 3,
        lernfrage: 3,
        herleitung: 4,
        no_spoiler: 3,
        whiteboard: 3,
        ehrlichkeit: 2,
      },
      quelle: "leer",
      paare: [],
    }));

    await act(async () => {
      root.render(<ModellBenchmarkBereich ladeBenchmark={lade} />);
    });
    expect(host.querySelector('[data-testid="benchmark-leer"]')).toBeTruthy();
    expect(host.textContent).toContain("Noch keine Messläufe");
    expect(host.textContent).toContain("cortex/modell-benchmark.json");
    expect(host.textContent).toContain("18");
  });

  it("zeigt den Fehlerzustand mit Retry-Knopf und lädt danach erfolgreich nach", async () => {
    const lade = vi
      .fn<() => Promise<BenchmarkBericht>>()
      .mockRejectedValueOnce(new Error("Datei beschädigt"))
      .mockResolvedValueOnce(BEISPIEL_BERICHT);

    await act(async () => {
      root.render(<ModellBenchmarkBereich ladeBenchmark={lade} />);
    });
    expect(host.querySelector('[data-testid="benchmark-fehler"]')).toBeTruthy();
    expect(host.textContent).toContain("Datei beschädigt");

    const retry = Array.from(host.querySelectorAll("button")).find((b) => /Erneut laden/.test(b.textContent ?? ""));
    expect(retry).toBeTruthy();
    await act(async () => {
      retry!.click();
    });
    expect(lade).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("Helium + Neon-Denker");
  });

  it("rendert die gefüllte Vergleichstabelle mit Empfohlen-Siegel, TTFT, Kosten und Quoten", async () => {
    const lade = vi.fn(async () => BEISPIEL_BERICHT);

    await act(async () => {
      root.render(<ModellBenchmarkBereich ladeBenchmark={lade} />);
    });

    const zeilen = host.querySelectorAll("tbody tr");
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0].textContent).toContain("Helium + Neon-Denker");
    expect(zeilen[0].textContent).toContain("Empfohlen");
    expect(zeilen[0].textContent).toContain("421 ms");
    expect(zeilen[0].textContent).toContain("p95 680 ms");
    expect(zeilen[0].textContent).toContain("1,52 s");
    expect(zeilen[0].textContent).toContain("0,0360 $");
    expect(zeilen[0].textContent).toContain("100 %");
    expect(zeilen[0].textContent).toContain("97,5");

    expect(zeilen[1].textContent).toContain("Sonnet + Opus");
    expect(zeilen[1].textContent).not.toContain("Empfohlen");
    expect(zeilen[1].textContent).toContain("910 ms");
    expect(zeilen[1].textContent).toContain("0,2700 $");
    expect(zeilen[1].textContent).toContain("94 %");
  });

  it("zeigt bei fehlender TTFT einen Strich statt Gesamtzeit oder p95", async () => {
    const lade = vi.fn(async (): Promise<BenchmarkBericht> => ({
      ...BEISPIEL_BERICHT,
      paare: [
        {
          ...BEISPIEL_BERICHT.paare[0],
          ttft_avg_ms: null,
          ttft_p95_ms: null,
        },
      ],
    }));

    await act(async () => {
      root.render(<ModellBenchmarkBereich ladeBenchmark={lade} />);
    });

    const zellen = host.querySelectorAll("tbody tr td");
    expect(zellen[2].textContent).toBe("—");
    expect(zellen[2].textContent).not.toContain("p95");
    expect(zellen[2].textContent).not.toContain("NaN");
  });

  it("startet einen Messlauf für das gewählte Modell-Paar und zeigt Fehler ohne Tabellenverlust", async () => {
    const wahl = {
      modelle: [
        { verbindung: "api", modell: "claude-haiku-5-5", name: "Haiku" },
        { verbindung: "abo", modell: "claude-sonnet-5-5", name: "Sonnet" },
      ],
      gewaehlt: { verbindung: "api", modell: "claude-haiku-5-5", name: "Haiku" },
      vorbereiten: { verbindung: "abo", modell: "claude-sonnet-5-5", name: "Sonnet" },
      aufwand: "mittel",
      vorbereiten_aufwand: "hoch",
      aufwaende: ["niedrig", "mittel", "hoch"],
    };
    const lade = vi.fn(async (): Promise<BenchmarkBericht> => ({
      gold_anzahl: 18,
      kategorien: {},
      quelle: "leer",
      paare: [],
    }));
    const starte = vi
      .fn()
      .mockResolvedValueOnce(BEISPIEL_BERICHT)
      .mockRejectedValueOnce(new Error("Budget erreicht"));

    await act(async () => {
      root.render(
        <ModellBenchmarkBereich
          ladeBenchmark={lade}
          ladeModelle={async () => wahl}
          starteLauf={starte}
        />,
      );
    });

    const knopf = Array.from(host.querySelectorAll("button")).find((b) =>
      /Messlauf starten/.test(b.textContent ?? ""),
    );
    expect(knopf).toBeTruthy();

    await act(async () => {
      knopf!.click();
    });
    expect(starte).toHaveBeenCalledWith({
      schnell_verbindung: "api",
      schnell_modell: "claude-haiku-5-5",
      denker_verbindung: "abo",
      denker_modell: "claude-sonnet-5-5",
      label: "Haiku + Sonnet",
    });
    expect(host.querySelector('[data-testid="benchmark-tabelle"]')).toBeTruthy();

    await act(async () => {
      knopf!.click();
    });
    expect(host.querySelector('[data-testid="benchmark-lauf-fehler"]')?.textContent).toContain(
      "Budget erreicht",
    );
    expect(host.querySelector('[data-testid="benchmark-tabelle"]')).toBeTruthy();
  });
});
