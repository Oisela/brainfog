import { describe, expect, it } from "vitest";
import { fuehreTextDreiWegeZusammen, verbindeBeideFassungen } from "./liveSync";

describe("fuehreTextDreiWegeZusammen", () => {
  it("returns unveraendert when remote equals basis", () => {
    expect(fuehreTextDreiWegeZusammen("A\n\nB", "A-lokal\n\nB", "A\n\nB")).toEqual({
      art: "unveraendert",
      text: "A-lokal\n\nB",
    });
  });

  it("returns remote-uebernommen when lokal equals basis", () => {
    expect(fuehreTextDreiWegeZusammen("A\n\nB", "A\n\nB", "A\n\nB-remote")).toEqual({
      art: "remote-uebernommen",
      text: "A\n\nB-remote",
    });
  });

  it("returns unveraendert when lokal and remote made the exact same change", () => {
    expect(fuehreTextDreiWegeZusammen("A\n\nB", "A-gleich\n\nB", "A-gleich\n\nB")).toEqual({
      art: "unveraendert",
      text: "A-gleich\n\nB",
    });
  });

  it("merges disjoint paragraph edits cleanly", () => {
    const basis = "# Titel\n\nAbsatz 1\n\nAbsatz 2";
    const lokal = "# Titel\n\nAbsatz 1 lokal\n\nAbsatz 2";
    const remote = "# Titel\n\nAbsatz 1\n\nAbsatz 2 remote";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "zusammengefuehrt",
      text: "# Titel\n\nAbsatz 1 lokal\n\nAbsatz 2 remote",
    });
  });

  it("merges an appended paragraph with an edit in an earlier paragraph", () => {
    const basis = "Absatz 1\n\nAbsatz 2";
    const lokal = "Absatz 1 lokal\n\nAbsatz 2";
    const remote = "Absatz 1\n\nAbsatz 2\n\nAbsatz 3 remote";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "zusammengefuehrt",
      text: "Absatz 1 lokal\n\nAbsatz 2\n\nAbsatz 3 remote",
    });
  });

  it("merges a prepended paragraph with an edit in an existing paragraph", () => {
    const basis = "Absatz 1\n\nAbsatz 2";
    const lokal = "Neu oben\n\nAbsatz 1\n\nAbsatz 2";
    const remote = "Absatz 1 remote\n\nAbsatz 2";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "zusammengefuehrt",
      text: "Neu oben\n\nAbsatz 1 remote\n\nAbsatz 2",
    });
  });

  it("merges deletion of one paragraph with edit of another paragraph", () => {
    const basis = "A\n\nB\n\nC";
    const lokal = "A-lokal\n\nB\n\nC";
    const remote = "A\n\nB";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "zusammengefuehrt",
      text: "A-lokal\n\nB",
    });
  });

  it("reports a conflict when both devices edited the same paragraph differently", () => {
    const basis = "Absatz 1\n\nAbsatz 2";
    const lokal = "Absatz 1 lokal\n\nAbsatz 2";
    const remote = "Absatz 1 remote\n\nAbsatz 2";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "konflikt",
      basis,
      lokal,
      remote,
    });
  });

  it("reports a conflict when both devices append different paragraphs at the same spot", () => {
    const basis = "Absatz 1";
    const lokal = "Absatz 1\n\nLokal neu";
    const remote = "Absatz 1\n\nRemote neu";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "konflikt",
      basis,
      lokal,
      remote,
    });
  });

  it("reports a conflict when one device deletes a paragraph the other edited", () => {
    const basis = "Absatz 1\n\nAbsatz 2";
    const lokal = "Absatz 1\n\nAbsatz 2 lokal";
    const remote = "Absatz 1";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "konflikt",
      basis,
      lokal,
      remote,
    });
  });

  it("reports a conflict when both devices write into an initially empty note", () => {
    expect(fuehreTextDreiWegeZusammen("", "Hallo", "Welt")).toEqual({
      art: "konflikt",
      basis: "",
      lokal: "Hallo",
      remote: "Welt",
    });
  });

  it("handles CRLF line endings cleanly", () => {
    const basis = "A\r\n\r\nB";
    const lokal = "A-lokal\r\n\r\nB";
    const remote = "A\r\n\r\nB-remote";
    expect(fuehreTextDreiWegeZusammen(basis, lokal, remote)).toEqual({
      art: "zusammengefuehrt",
      text: "A-lokal\n\nB-remote",
    });
  });
});

describe("verbindeBeideFassungen", () => {
  it("stacks local and remote separated by a Markdown rule", () => {
    expect(verbindeBeideFassungen("Meine Fassung\n", "\nAndere Fassung")).toBe(
      "Meine Fassung\n\n---\n\nAndere Fassung",
    );
  });

  it("returns the non-empty version when one side is empty", () => {
    expect(verbindeBeideFassungen("", "Remote")).toBe("Remote");
    expect(verbindeBeideFassungen("Lokal", "")).toBe("Lokal");
  });
});
