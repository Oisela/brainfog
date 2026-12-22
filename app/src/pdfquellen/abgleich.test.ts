import { describe, expect, it, vi } from "vitest";
import { textAbgleich, type AbgleichApi } from "./abgleich";

vi.mock("../api", () => ({ pdfLesen: vi.fn(), pdfTextAblegen: vi.fn(), pdfTextOffen: vi.fn() }));
vi.mock("../ansichten/pdf-laden", () => ({ pdfTexte: vi.fn() }));

describe("reading the text of the PDF folders", () => {
  it("reads what is open one after the other and keeps a broken PDF without text", async () => {
    const abgelegt: [string, number][] = [];
    const api: AbgleichApi = {
      offen: async () => ["Optik/Skript.pdf", "kaputt.pdf"],
      lies: async (q) => {
        if (q === "kaputt.pdf") throw new Error("kein PDF");
        return [{ seite: 1, text: "Fresnel" }];
      },
      ablegen: async (q, s) => {
        abgelegt.push([q, s.length]);
      },
    };
    await textAbgleich.starte(api);
    expect(abgelegt).toEqual([
      ["Optik/Skript.pdf", 1],
      ["kaputt.pdf", 0],
    ]);
    expect(textAbgleich.stand()).toEqual({ laeuft: false, fertig: 2, gesamt: 2, fehler: null });
  });

  it("goes on when storing fails, but ends with an error instead of success", async () => {
    const abgelegt: string[] = [];
    const api: AbgleichApi = {
      offen: async () => ["a.pdf", "b.pdf", "c.pdf"],
      lies: async () => [{ seite: 1, text: "x" }],
      ablegen: async (q) => {
        if (q !== "b.pdf") throw new Error(`Platte voll (${q})`);
        abgelegt.push(q);
      },
    };
    await textAbgleich.starte(api);
    expect(abgelegt).toEqual(["b.pdf"]);
    expect(textAbgleich.stand()).toMatchObject({
      laeuft: false,
      fehler: "2 PDFs konnten nicht abgelegt werden: Error: Platte voll (a.pdf)",
    });
  });

  it("runs once more when asked during a run, and stops when told", async () => {
    let runden = 0;
    const api: AbgleichApi = {
      offen: async () => {
        runden++;
        return runden === 1 ? ["a.pdf", "b.pdf"] : [];
      },
      lies: async () => [],
      ablegen: async () => {},
    };
    const erste = textAbgleich.starte(api);
    void textAbgleich.starte(api);
    await erste;
    await vi.waitFor(() => expect(textAbgleich.stand().laeuft).toBe(false));
    expect(runden).toBe(2);

    const lang: AbgleichApi = { ...api, offen: async () => ["x.pdf", "y.pdf", "z.pdf"] };
    const lauf = textAbgleich.starte(lang);
    textAbgleich.stoppe();
    await lauf;
    expect(textAbgleich.stand().fertig).toBeLessThan(3);
  });

  it("ignores stale results when stopped and restarted during api.lies()", async () => {
    let loeseLies!: (seiten: { seite: number; text: string }[]) => void;
    let liesGestartet!: () => void;
    const warteAufLies = new Promise<void>((r) => {
      liesGestartet = r;
    });
    const altAblegen = vi.fn(async () => {});
    const altApi: AbgleichApi = {
      offen: async () => ["alt.pdf"],
      lies: () => {
        liesGestartet();
        return new Promise((r) => {
          loeseLies = r;
        });
      },
      ablegen: altAblegen,
    };

    const altLauf = textAbgleich.starte(altApi);
    await warteAufLies;

    textAbgleich.stoppe();
    const neuAblegen = vi.fn(async () => {});
    const neuApi: AbgleichApi = {
      offen: async () => ["neu.pdf"],
      lies: async () => [{ seite: 1, text: "neu" }],
      ablegen: neuAblegen,
    };
    await textAbgleich.starte(neuApi);
    expect(textAbgleich.stand()).toEqual({ laeuft: false, fertig: 1, gesamt: 1, fehler: null });

    const hoerer = vi.fn();
    const abmelden = textAbgleich.abonniere(hoerer);
    try {
      loeseLies([{ seite: 1, text: "alt" }]);
      await altLauf;
    } finally {
      abmelden();
    }

    expect(altAblegen).not.toHaveBeenCalled();
    expect(hoerer).not.toHaveBeenCalled();
    expect(neuAblegen).toHaveBeenCalledTimes(1);
    expect(textAbgleich.stand()).toEqual({ laeuft: false, fertig: 1, gesamt: 1, fehler: null });
  });

  it("ignores stale results when stopped during api.offen()", async () => {
    let loeseOffen!: (liste: string[]) => void;
    const lies = vi.fn(async () => []);
    const ablegen = vi.fn(async () => {});
    const api: AbgleichApi = {
      offen: () =>
        new Promise((r) => {
          loeseOffen = r;
        }),
      lies,
      ablegen,
    };

    const lauf = textAbgleich.starte(api);
    textAbgleich.stoppe();

    const hoerer = vi.fn();
    const abmelden = textAbgleich.abonniere(hoerer);
    try {
      loeseOffen(["spaet.pdf"]);
      await lauf;
    } finally {
      abmelden();
    }

    expect(lies).not.toHaveBeenCalled();
    expect(ablegen).not.toHaveBeenCalled();
    expect(hoerer).not.toHaveBeenCalled();
  });

  it("cancels the inter-PDF pause timer immediately on stoppe() (#2676)", async () => {
    vi.useFakeTimers();
    try {
      const lies = vi.fn(async () => [{ seite: 1, text: "x" }]);
      const ablegen = vi.fn(async () => {});
      const api: AbgleichApi = {
        offen: async () => ["a.pdf", "b.pdf"],
        lies,
        ablegen,
      };

      const lauf = textAbgleich.starte(api);
      // Let the first PDF finish and enter the 200 ms pause timer.
      await vi.waitFor(() => expect(ablegen).toHaveBeenCalledTimes(1));
      expect(vi.getTimerCount()).toBe(1);

      textAbgleich.stoppe();
      expect(vi.getTimerCount()).toBe(0);
      await lauf;

      expect(lies).toHaveBeenCalledTimes(1);
      expect(ablegen).toHaveBeenCalledTimes(1);
      expect(textAbgleich.stand().laeuft).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
