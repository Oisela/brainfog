import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

describe("rubrik API", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it("calls rubrik_bewerten with rubric and judgments", async () => {
    const { rubrikBewerten } = await import("./api");
    const ergebnis = {
      score: 1 / 3,
      erreicht: 1,
      maximal: 3,
      erfuellt: ["einheit"],
      fehlend: ["ansatz"],
    };
    invokeMock.mockResolvedValueOnce(ergebnis);
    const rubrik = [
      { id: "ansatz", beschreibung: "Richtiger Ansatz", gewicht: 2 },
      { id: "einheit", beschreibung: "Korrekte Einheit", gewicht: 1 },
    ];
    const urteile = [
      { id: "ansatz", erfuellt: false },
      { id: "einheit", erfuellt: true },
    ];

    await expect(rubrikBewerten(rubrik, urteile)).resolves.toEqual(ergebnis);
    expect(invokeMock).toHaveBeenCalledWith("rubrik_bewerten", { rubrik, urteile });
  });

  it("calls rubrik_konsens with rubric and runs", async () => {
    const { rubrikKonsens } = await import("./api");
    const konsens = {
      ergebnis: {
        score: 1,
        erreicht: 3,
        maximal: 3,
        erfuellt: ["ansatz", "einheit"],
        fehlend: [],
      },
      konfidenz: 5 / 6,
      strittig: ["ansatz"],
    };
    invokeMock.mockResolvedValueOnce(konsens);
    const rubrik = [
      { id: "ansatz", beschreibung: "Richtiger Ansatz", gewicht: 2 },
      { id: "einheit", beschreibung: "Korrekte Einheit", gewicht: 1 },
    ];
    const durchlaeufe = [
      [
        { id: "ansatz", erfuellt: true },
        { id: "einheit", erfuellt: true },
      ],
      [
        { id: "ansatz", erfuellt: false },
        { id: "einheit", erfuellt: true },
      ],
      [
        { id: "ansatz", erfuellt: true },
        { id: "einheit", erfuellt: true },
      ],
    ];

    await expect(rubrikKonsens(rubrik, durchlaeufe)).resolves.toEqual(konsens);
    expect(invokeMock).toHaveBeenCalledWith("rubrik_konsens", { rubrik, durchlaeufe });
  });
});
