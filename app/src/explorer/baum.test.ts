import { describe, expect, it } from "vitest";
import type { Datei } from "../../../typen/Datei";
import { baueBaum, dateiTypFilterVon, ordnerVon, passtZuExplorerFilter, zaehleDateiTypen } from "./baum";

const datei = (pfad: string, da = true): Datei => ({ kennung: pfad, pfad, art: null, cortex: null, herkunft: null, da });

describe("baueBaum", () => {
  it("nests files in their folders, folders first, and keeps empty folders", () => {
    const baum = baueBaum([datei("T3/b.pdf"), datei("T3/Ältere/a.md"), datei("lose.md")], ["T3", "T3/Ältere", "leer"]);
    expect(baum.map((k) => k.name)).toEqual(["leer", "T3", "lose.md"]);
    const t3 = baum[1];
    expect(t3.kinder?.map((k) => k.pfad)).toEqual(["T3/Ältere", "T3/b.pdf"]);
    expect(t3.kinder?.[0].kinder?.[0].datei?.pfad).toBe("T3/Ältere/a.md");
    expect(baum[0].kinder).toEqual([]);
  });

  it("shows a file whose folder is not on disk yet (kommt noch) under that folder", () => {
    const baum = baueBaum([datei("fehlt/x.pdf", false)], []);
    expect(baum[0].pfad).toBe("fehlt");
    expect(baum[0].kinder?.[0].datei?.da).toBe(false);
  });
});

describe("ordnerVon", () => {
  it("gives the folder of a path, the top level as empty", () => {
    expect(ordnerVon("a/b/c.md")).toBe("a/b");
    expect(ordnerVon("c.md")).toBe("");
  });

  it("sorts app things first, then folders, then files (EX2)", () => {
    const app = (pfad: string, art: string): Datei => ({ ...datei(pfad), art, cortex: "T3" });
    const baum = baueBaum(
      [datei("T3/z.pdf"), datei("T3/a.pdf"), app("T3/Applets/w.html", "applet"), app("T3/Whiteboards/b.whiteboard", "whiteboard"), app("T3/Whiteboards/a.whiteboard", "whiteboard")],
      ["T3/Applets", "T3/Whiteboards", "T3/Lektionen", "T3/Skripte"],
      ["T3"],
    );
    expect(baum[0].kinder?.map((k) => k.name)).toEqual(["Whiteboards", "Lektionen", "Applets", "Skripte", "a.pdf", "z.pdf"]);
    expect(baum[0].kinder?.[0].kinder?.map((k) => k.name)).toEqual(["a.whiteboard", "b.whiteboard"]);
  });
});

describe("explorer file type filter helpers", () => {
  it("classifies real explorer file extensions into filter categories", () => {
    expect(dateiTypFilterVon("T3/Blatt.PDF")).toBe("pdf");
    expect(dateiTypFilterVon("T3/arbeit/main.tex")).toBe("latex");
    expect(dateiTypFilterVon("T3/Notiz.md")).toBe("notiz");
    expect(dateiTypFilterVon("T3/Skizze.png")).toBe("bild");
    expect(dateiTypFilterVon("T3/Foto.JPEG")).toBe("bild");
    expect(dateiTypFilterVon("T3/Grafik.svg")).toBe("bild");
    expect(dateiTypFilterVon("T3/Folien.pptx")).toBeNull();
    expect(dateiTypFilterVon("T3/README")).toBeNull();
  });

  it("counts files per filter category including total under alle", () => {
    const dateien = [
      datei("T3/Skript.pdf"),
      datei("T3/Blatt.pdf"),
      datei("T3/main.tex"),
      datei("T3/Notiz.md"),
      datei("T3/Diagramm.png"),
      datei("T3/Folien.pptx"),
    ];
    expect(zaehleDateiTypen(dateien)).toEqual({
      alle: 6,
      pdf: 2,
      latex: 1,
      notiz: 1,
      bild: 1,
    });
  });

  it("matches files by type, basename search, and both combined", () => {
    const pdf = datei("T3/Blatt 5.pdf");
    const md = datei("T3/Blatt Notiz.md");
    expect(passtZuExplorerFilter(pdf, "alle", "")).toBe(true);
    expect(passtZuExplorerFilter(pdf, "pdf", "")).toBe(true);
    expect(passtZuExplorerFilter(pdf, "notiz", "")).toBe(false);
    expect(passtZuExplorerFilter(pdf, "alle", "blatt")).toBe(true);
    expect(passtZuExplorerFilter(pdf, "alle", "t3")).toBe(false);
    expect(passtZuExplorerFilter(md, "notiz", "blatt")).toBe(true);
    expect(passtZuExplorerFilter(md, "pdf", "blatt")).toBe(false);
  });

  it("finds umlauts and ß without typing them, in both directions", () => {
    const findet = (name: string, suche: string) => passtZuExplorerFilter(datei(`T3/${name}`), "alle", suche);
    expect(findet("Übung.md", "ubung")).toBe(true);
    expect(findet("Prüfung.pdf", "prufung")).toBe(true);
    expect(findet("Wärme.md", "warme")).toBe(true);
    expect(findet("Größe.tex", "grosse")).toBe(true);
    expect(findet("Größe.tex", "größe")).toBe(true);
    expect(findet("Ubung.md", "übung")).toBe(true);
    expect(findet("Übung.md", "prufung")).toBe(false);
  });

  it("finds decomposed file names (macOS) with composed input and the other way round", () => {
    const nfc = "Übung.md".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(passtZuExplorerFilter(datei(nfd), "alle", "übung".normalize("NFC"))).toBe(true);
    expect(passtZuExplorerFilter(datei(nfc), "alle", "übung".normalize("NFD"))).toBe(true);
  });

  it("still ignores the folder name", () => {
    expect(passtZuExplorerFilter(datei("Übungen/Blatt.pdf"), "alle", "ubung")).toBe(false);
  });
});
