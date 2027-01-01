import { describe, expect, it } from "vitest";
import {
  befehlTitel,
  gruppenTitel,
  standardBefehle,
  sucheBefehle,
  type BefehlEintrag,
} from "./befehlspalette";

describe("standardBefehle", () => {
  it("lists all seven standard views and only enabled actions", () => {
    const nurAnsichten = standardBefehle();
    expect(nurAnsichten.map((b) => b.id)).toEqual([
      "ansicht:heute",
      "ansicht:tutor",
      "ansicht:gehirn",
      "ansicht:faecher",
      "ansicht:dateien",
      "ansicht:bau",
      "ansicht:einstellungen",
    ]);

    const mitAktionen = standardBefehle({
      fokus: true,
      feedback: true,
      tastaturHilfe: true,
      rundgang: true,
    });
    expect(mitAktionen.map((b) => b.id)).toContain("aktion:fokus");
    expect(mitAktionen.map((b) => b.id)).toContain("aktion:feedback");
    expect(mitAktionen.map((b) => b.id)).toContain("hilfe:tastatur");
    expect(mitAktionen.map((b) => b.id)).toContain("hilfe:rundgang");
  });

  it("localizes command titles and group titles in DE and EN", () => {
    const alle = standardBefehle({ fokus: true, rundgang: true });
    const gehirn = alle.find((b) => b.id === "ansicht:gehirn")!;
    expect(befehlTitel(gehirn, "de")).toBe("Gehirn");
    expect(befehlTitel(gehirn, "en")).toBe("Brain");
    expect(gruppenTitel("ansicht", "de")).toBe("Ansichten");
    expect(gruppenTitel("ansicht", "en")).toBe("Views");
    expect(gruppenTitel("aktion", "en")).toBe("Actions");
    expect(gruppenTitel("hilfe", "en")).toBe("Help");
  });
});

describe("sucheBefehle", () => {
  const befehle = standardBefehle({ fokus: true, feedback: true, tastaturHilfe: true, rundgang: true });

  it("returns all commands in original order for an empty or whitespace query", () => {
    expect(sucheBefehle(befehle, "", "de").map((b) => b.id)).toEqual(befehle.map((b) => b.id));
    expect(sucheBefehle(befehle, "   ", "en").map((b) => b.id)).toEqual(befehle.map((b) => b.id));
  });

  it("matches accent-, umlaut-, sharp-s- and case-insensitively across DE/EN titles and keywords", () => {
    expect(sucheBefehle(befehle, "FÄCHER", "de").map((b) => b.id)).toContain("ansicht:faecher");
    expect(sucheBefehle(befehle, "facher", "de").map((b) => b.id)).toContain("ansicht:faecher");
    expect(sucheBefehle(befehle, "uber", "de").map((b) => b.id)).toContain("ansicht:heute");
    expect(sucheBefehle(befehle, "brain", "de").map((b) => b.id)).toContain("ansicht:gehirn");
    expect(sucheBefehle(befehle, "settings", "de").map((b) => b.id)).toContain("ansicht:einstellungen");
    expect(sucheBefehle(befehle, "kurzel", "de").map((b) => b.id)).toContain("hilfe:tastatur");
  });

  it("ranks prefix matches ahead of substring matches", () => {
    const beispiel: BefehlEintrag[] = [
      { id: "sub", titelDe: "Rückbau", titelEn: "Teardown", gruppe: "aktion", stichworte: [] },
      { id: "pre", titelDe: "Bau", titelEn: "Build", gruppe: "ansicht", stichworte: [] },
    ];
    expect(sucheBefehle(beispiel, "bau", "de").map((b) => b.id)).toEqual(["pre", "sub"]);
  });

  it("supports multi-word queries and returns empty array when nothing matches", () => {
    expect(sucheBefehle(befehle, "fokus modus", "de").map((b) => b.id)).toEqual(["aktion:fokus"]);
    expect(sucheBefehle(befehle, "nichtvorhandenxyz", "de")).toEqual([]);
  });
});
