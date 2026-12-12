// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { abschlussBus } from "./abschlussBus";

describe("abschlussBus (#1896)", () => {
  beforeEach(() => {
    abschlussBus.leere();
  });

  it("records real completed lessons/exercises, deduplicates by board, and persists status changes", () => {
    const id = abschlussBus.melde({
      brettId: "B-QM-1",
      titel: "Quantenmechanik · Potentialtopf",
      cortex: "Quantenmechanik",
      art: "lektion",
      zusammenfassung: "3 Kapitel · im Gehirn übernehmen",
    });

    expect(abschlussBus.liste()).toHaveLength(1);
    expect(abschlussBus.liste()[0]).toMatchObject({
      id,
      brettId: "B-QM-1",
      titel: "Quantenmechanik · Potentialtopf",
      status: "offen",
    });

    // Re-reporting the same board updates in place rather than duplicating.
    abschlussBus.melde({
      brettId: "B-QM-1",
      titel: "Quantenmechanik · Potentialtopf",
      cortex: "Quantenmechanik",
      art: "lektion",
      zusammenfassung: "4 Kapitel · im Gehirn übernehmen",
    });
    expect(abschlussBus.liste()).toHaveLength(1);
    expect(abschlussBus.liste()[0].zusammenfassung).toBe("4 Kapitel · im Gehirn übernehmen");

    abschlussBus.setzeStatus(id, "bestaetigt");
    expect(abschlussBus.liste()[0].status).toBe("bestaetigt");

    abschlussBus.setzeStatus(id, "weg");
    expect(abschlussBus.liste()[0].status).toBe("weg");
  });
});
