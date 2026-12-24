import { describe, expect, it } from "vitest";
import type { QuelleZeile } from "../../../../typen/QuelleZeile";
import { MAX_TREFFER, NEUESTE, quellenAngebot } from "./quellen-angebot";

function q(datei: string, bekannt = false): QuelleZeile {
  return { id: bekannt ? "Q1" : null, titel: datei.replace(/\.pdf$/, ""), datei, seiten: null, mit_text: false, vorhanden: true };
}

describe("the choice of a source", () => {
  const viele = [q("Skript Optik.pdf", true), ...Array.from({ length: 1200 }, (_, i) => q(`Uni/Blatt${i}.pdf`))];

  it("shows the known sources and the newest PDFs without a search", () => {
    const a = quellenAngebot(viele, "");
    expect(a.length).toBe(1 + NEUESTE);
    expect(a[0].datei).toBe("Skript Optik.pdf");
    expect(a[1].datei).toBe("Uni/Blatt0.pdf");
  });

  it("searches title and path of all, with a limit", () => {
    expect(quellenAngebot(viele, "blatt1199").map((x) => x.datei)).toEqual(["Uni/Blatt1199.pdf"]);
    expect(quellenAngebot(viele, "uni/").length).toBe(MAX_TREFFER);
    expect(quellenAngebot(viele, "OPTIK").map((x) => x.datei)).toEqual(["Skript Optik.pdf"]);
  });

  it("matches umlauts, ß, ae/oe/ue digraphs and plain substrings", () => {
    const umlaute = [
      q("Wärmelehre/Skript.pdf"),
      q("Uni/Übungsblatt 2.pdf"),
      q("Größenordnung.pdf"),
      q("Aktuell.pdf"),
    ];
    expect(quellenAngebot(umlaute, "warme").map((x) => x.datei)).toEqual(["Wärmelehre/Skript.pdf"]);
    expect(quellenAngebot(umlaute, "waerme").map((x) => x.datei)).toEqual(["Wärmelehre/Skript.pdf"]);
    expect(quellenAngebot(umlaute, "uebung").map((x) => x.datei)).toEqual(["Uni/Übungsblatt 2.pdf"]);
    expect(quellenAngebot(umlaute, "groesse").map((x) => x.datei)).toEqual(["Größenordnung.pdf"]);
    expect(quellenAngebot(umlaute, "grosse").map((x) => x.datei)).toEqual(["Größenordnung.pdf"]);
    expect(quellenAngebot(umlaute, "ell").map((x) => x.datei)).toEqual(["Aktuell.pdf"]);
  });
});
