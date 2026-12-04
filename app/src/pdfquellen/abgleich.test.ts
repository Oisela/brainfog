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
});
