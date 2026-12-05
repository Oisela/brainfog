import { describe, expect, it } from "vitest";
import type { Datei } from "../../../typen/Datei";
import { baueBaum, ordnerVon } from "./baum";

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
