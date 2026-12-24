import { describe, expect, it } from "vitest";
import type { VerweisZiel } from "../api";
import { artWort, offenerVerweis, verweisText, vorschlaege, zielVon } from "./verweise";

function ziel(id: string, art: string, titel: string): VerweisZiel {
  return { id, link: `${id}-slug`, art, titel, aussage: null, fach: null, thema: null };
}

const ZIELE = [
  ziel("A", "notiz", "Bloch im Alltag"),
  ziel("B", "knoten", "Bloch-Theorem"),
  ziel("C", "lektion", "Das Blochsche Band"),
  ziel("D", "thema", "Bloch als Thema"),
  ziel("E", "knoten", "Übergitter"),
  ziel("F", "notiz", "Kein Blöch"),
];

describe("offenerVerweis", () => {
  it("finds the search after an open [[", () => {
    expect(offenerVerweis("Siehe [[Blo")).toBe(8);
    expect(offenerVerweis("[[")).toBe(2);
  });
  it("is silent outside a link and once it has its target", () => {
    expect(offenerVerweis("Siehe [Blo")).toBeNull();
    expect(offenerVerweis("[[01ABC|Tit")).toBeNull();
    expect(offenerVerweis("[[a]] und")).toBeNull();
    expect(offenerVerweis("[[a\nb")).toBeNull();
  });
  it("takes the last link of a line", () => {
    expect(offenerVerweis("[[a|b]] und [[c")).toBe(14);
  });
});

describe("vorschlaege", () => {
  it("offers notes, lessons and nodes, not topics, and not the note itself", () => {
    const ids = vorschlaege(ZIELE, "", "A").map((z) => z.id);
    expect(ids).toEqual(["B", "C", "E", "F"]);
  });

  it("ranks the start of the title before the start of a word before the rest", () => {
    const ids = vorschlaege(ZIELE, "bloch", "x").map((z) => z.id);
    expect(ids).toEqual(["A", "B", "C", "F"]);
    expect(vorschlaege(ZIELE, "band", "x").map((z) => z.id)).toEqual(["C"]);
  });

  it("offers file kinds from the Explorer too, still skipping topics", () => {
    const gemischt = [...ZIELE, ziel("G", "skript", "Bloch-Skript"), ziel("H", "", "Bloch-Datei")];
    expect(vorschlaege(gemischt, "bloch", "x").map((z) => z.id)).toEqual(["A", "B", "G", "H", "C", "F"]);
  });

  it("ignores case and umlauts and limits the list", () => {
    expect(vorschlaege(ZIELE, "uberg", "x").map((z) => z.id)).toEqual(["E"]);
    expect(vorschlaege(ZIELE, "", "x", 2)).toHaveLength(2);
  });

  it("finds and ranks an umlaut written out as two letters", () => {
    const ziele = [ziel("A", "notiz", "Vorübung"), ziel("B", "notiz", "Blatt Übung"), ziel("C", "notiz", "Übung 1")];
    expect(vorschlaege(ziele, "uebung", "x").map((z) => z.id)).toEqual(["C", "B", "A"]);
  });
});

describe("verweisText", () => {
  it("writes the form of the vault format, and plain [[link]] when title matches link", () => {
    expect(verweisText({ link: "01A-bloch", titel: "Bloch" })).toBe("[[01A-bloch|Bloch]]");
    expect(verweisText({ link: "Gauss", titel: "Gauss" })).toBe("[[Gauss]]");
  });
  it("keeps a title from breaking the link", () => {
    expect(verweisText({ link: "01A-x", titel: "a|b]] c" })).toBe("[[01A-x|a b c]]");
    expect(verweisText({ link: "01A-x", titel: "  " })).toBe("[[01A-x]]");
  });
});

describe("zielVon", () => {
  it("finds a target whatever the case of the ID", () => {
    expect(zielVon([ziel("01ABC", "notiz", "x")], " 01abc ")?.titel).toBe("x");
    expect(zielVon([], "01ABC")).toBeUndefined();
  });
  it("finds a target through a link with slug or path", () => {
    const id = "01M61H2CXWNDKDPCMWBTHB7E1W";
    const ziele = [ziel(id, "notiz", "Bloch")];
    expect(zielVon(ziele, `${id}-bloch-theorem`)?.titel).toBe("Bloch");
    expect(zielVon(ziele, `notizen/mechanik/${id}-bloch`)?.titel).toBe("Bloch");
    expect(zielVon(ziele, "Bloch-Theorem")).toBeUndefined();
  });
});

it("names each kind in German", () => {
  expect(artWort("lektion")).toBe("Lektion");
  expect(artWort("neu")).toBe("neu");
});
