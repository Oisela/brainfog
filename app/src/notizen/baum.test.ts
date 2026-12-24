// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { FachZeile, NotizOrdner, NotizZeile } from "../api";
import { normalisiere } from "../lernen/liste";
import { ablageVon, baue, ebene, fachVonZiel, fachZiel, filtereBaum, notizPasst, ordnerVon, ziele } from "./baum";
import { abwurfBei } from "./ziehen";

function notiz(pfad: string, titel: string, fach: string | null = null): NotizZeile {
  return {
    id: pfad,
    titel,
    pfad,
    fach,
    themen: [],
    knoten: [],
    text: "",
    geaendert: null,
    gedanke: false,
    erstellt: null,
  };
}

function ordner(pfad: string, felder: Partial<NotizOrdner> = {}): NotizOrdner {
  return { pfad, titel: pfad.split("/").pop()!, fach: null, gesperrt: false, ...felder };
}

describe("ablageVon", () => {
  it("names the folder of a note", () => {
    expect(ablageVon("notizen/01A-x.md")).toBe("");
    expect(ablageVon("notizen/a/01A-x.md")).toBe("a");
    expect(ablageVon("notizen/a/b/01A-x.md")).toBe("a/b");
  });
});

describe("baue", () => {
  it("nests real folders, also empty ones, and sorts each level by name", () => {
    const w = baue({
      ordner: [ordner("Zoo"), ordner("Akustik", { titel: "Äkustik" }), ordner("Zoo/Leer")],
      notizen: [
        notiz("notizen/Zoo/b.md", "Bär"),
        notiz("notizen/Zoo/a.md", "Affe"),
        notiz("notizen/x.md", "Oben"),
      ],
    });
    expect(w.notizen.map((n) => n.titel)).toEqual(["Oben"]);
    expect(w.unter.map((o) => o.titel)).toEqual(["Äkustik", "Zoo"]);
    const zoo = w.unter[1];
    expect(zoo.notizen.map((n) => n.titel)).toEqual(["Affe", "Bär"]);
    expect(zoo.unter[0].pfad).toBe("Zoo/Leer");
    expect(zoo.unter[0].notizen).toEqual([]);
  });

  it("leaves the folder of thoughts out", () => {
    const w = baue({
      ordner: [ordner("gedanken", { gesperrt: true })],
      notizen: [notiz("notizen/gedanken/g.md", "Hm")],
    });
    expect(w.unter).toEqual([]);
    expect(w.notizen).toEqual([]);
  });

  it("does not lose a note in a folder the list does not know", () => {
    const w = baue({ ordner: [], notizen: [notiz("notizen/.x/y/n.md", "Versteckt")] });
    expect(w.unter[0].pfad).toBe(".x");
    expect(w.unter[0].unter[0].notizen[0].titel).toBe("Versteckt");
  });
});

function fach(id: string, titel: string, felder: Partial<FachZeile> = {}): FachZeile {
  return { id, titel, kurz: null, datum: null, tage_bis: null, themen: [], ...felder };
}

describe("baue with subjects and fields", () => {
  const E4 = fach("E4", "Experimentalphysik 4", { kurz: "E4" });
  const KLAVIER = fach("KL", "Klavier", { gebiet: true });
  const ANALYSIS = fach("AN", "Analysis");
  // The core lists fields between subjects; the tree puts subjects first, as everywhere.
  const FAECHER = [KLAVIER, E4, ANALYSIS];

  it("shows every subject and field as a folder, subjects first, then the free folders", () => {
    const w = baue({ ordner: [ordner("Akustik"), ordner("Zoo")], notizen: [] }, FAECHER);
    expect(w.unter.map((o) => o.titel)).toEqual(["E4", "Analysis", "Klavier", "Akustik", "Zoo"]);
    const e4 = w.unter[0];
    expect(e4).toMatchObject({ pfad: fachZiel("E4"), fach: "E4", virtuell: true });
    expect(fachVonZiel(e4.pfad)).toBe("E4");
    expect(fachVonZiel("Akustik")).toBeNull();
  });

  it("takes a real folder that names the subject instead, the one nearest the top", () => {
    const w = baue(
      {
        ordner: [
          ordner("Physik"),
          ordner("Physik/Festkörper", { fach: "E4" }),
          ordner("Zweit", { fach: "E4" }),
          ordner("Uni", { titel: "Uni-Kram" }),
        ],
        notizen: [notiz("notizen/lose.md", "Lose", "E4")],
        fach_ordner: { E4: "Zweit" },
      },
      [E4],
    );
    // No second, shown folder for E4: "Zweit" is its folder and stands first.
    expect(w.unter.map((o) => o.pfad)).toEqual(["Zweit", "Physik", "Uni"]);
    expect(w.unter.some((o) => o.virtuell)).toBe(false);
    expect(w.unter[0].notizen.map((n) => n.titel)).toEqual(["Lose"]);
  });

  it("puts loose notes with a subject under its folder, a note in a folder stays where it lies", () => {
    const w = baue(
      {
        ordner: [ordner("Sammlung")],
        notizen: [
          notiz("notizen/a.md", "Bloch", "E4"),
          notiz("notizen/Sammlung/b.md", "Phonon", "E4"),
          notiz("notizen/c.md", "Einkauf"),
          notiz("notizen/d.md", "Alt", "GIBTSNICHT"),
        ],
      },
      [E4],
    );
    expect(w.unter[0].notizen.map((n) => n.titel)).toEqual(["Bloch"]);
    expect(w.unter[1].notizen.map((n) => n.titel)).toEqual(["Phonon"]);
    // Without a subject, or with one that is gone: at the top, as before.
    expect(w.notizen.map((n) => n.titel)).toEqual(["Alt", "Einkauf"]);
  });

  it("treats a folder whose subject is gone as a free folder", () => {
    const w = baue({ ordner: [ordner("Alt", { fach: "WEG" }), ordner("Aaa")], notizen: [] }, [E4]);
    expect(w.unter.map((o) => o.titel)).toEqual(["E4", "Aaa", "Alt"]);
  });

  it("offers the folders still to make as places to move to", () => {
    const w = baue({ ordner: [ordner("a")], notizen: [] }, [KLAVIER]);
    expect(ziele(w)).toEqual([
      { pfad: "", titel: "Notizen" },
      { pfad: fachZiel("KL"), titel: "Klavier" },
      { pfad: "a", titel: "a" },
    ]);
  });

  it("keeps thoughts out, also those with a subject", () => {
    const w = baue(
      { ordner: [ordner("gedanken", { gesperrt: true })], notizen: [notiz("notizen/gedanken/g.md", "Hm", "E4")] },
      [E4],
    );
    expect(w.unter[0].notizen).toEqual([]);
  });
});

describe("ordnerVon", () => {
  it("names the folder a note stands in, also one still to make", () => {
    const w = baue(
      {
        ordner: [ordner("a"), ordner("a/b")],
        notizen: [notiz("notizen/a/b/x.md", "X"), notiz("notizen/y.md", "Y"), notiz("notizen/z.md", "Z", "E4")],
      },
      [fach("E4", "E4")],
    );
    expect(ordnerVon(w, "notizen/a/b/x.md")).toBe("a/b");
    expect(ordnerVon(w, "notizen/y.md")).toBe("");
    expect(ordnerVon(w, "notizen/z.md")).toBe(fachZiel("E4"));
    expect(ordnerVon(w, "gibts-nicht")).toBeNull();
  });
});

describe("ziele", () => {
  it("offers the top and every folder within two levels, with the way to it", () => {
    const w = baue({
      ordner: [ordner("a"), ordner("a/b"), ordner("a/b/c"), ordner("d")],
      notizen: [],
    });
    expect(ziele(w)).toEqual([
      { pfad: "", titel: "Notizen" },
      { pfad: "a", titel: "a" },
      { pfad: "a/b", titel: "a / b" },
      { pfad: "d", titel: "d" },
    ]);
  });
});

describe("ebene", () => {
  it("counts the levels below notizen/", () => {
    expect([ebene(""), ebene("a"), ebene("a/b")]).toEqual([0, 1, 2]);
  });
});

describe("abwurfBei", () => {
  function baumMit(ablage: string) {
    const aussen = document.createElement("div");
    aussen.innerHTML = `<ul data-ablage=""><li data-ablage="${ablage}"><button>x</button></li></ul><p>draußen</p>`;
    return aussen;
  }

  it("finds the folder under the pointer, the nearest one", () => {
    const b = baumMit("a/b");
    expect(abwurfBei(b.querySelector("button"))).toBe("a/b");
    expect(abwurfBei(b.querySelector("ul"))).toBe("");
  });

  it("is nothing outside the tree", () => {
    expect(abwurfBei(baumMit("a").querySelector("p"))).toBeNull();
    expect(abwurfBei(null)).toBeNull();
  });

  it("does not duplicate folder keys when a child precedes its parent or paths repeat", () => {
    const b = baue({
      ordner: [
        { pfad: "a/b", titel: "Kind", fach: null, gesperrt: false },
        { pfad: "a", titel: "Eltern", fach: null, gesperrt: false },
        { pfad: "a", titel: "Eltern neu", fach: null, gesperrt: false },
      ],
      notizen: [],
    });
    expect(b.unter.map((o) => o.pfad)).toEqual(["a"]);
    expect(b.unter[0].titel).toBe("Eltern neu");
    expect(b.unter[0].unter.map((o) => o.pfad)).toEqual(["a/b"]);
  });
});

describe("filtereBaum", () => {
  const w = baue({
    ordner: [ordner("Physik"), ordner("Physik/Optik"), ordner("Physik/Thermo"), ordner("Leer")],
    notizen: [
      notiz("notizen/Physik/Optik/01A-beugung.md", "Interferenz"),
      notiz("notizen/Physik/Optik/01B-linse.md", "Brechung"),
      notiz("notizen/Physik/Thermo/02A-waerme.md", "Entropie"),
      notiz("notizen/lose-datei.md", "Wurzelnotiz"),
    ],
  });

  it("matches notes case-insensitively by title or filename", () => {
    const n = notiz("notizen/Physik/Optik/01A-beugung.md", "Interferenz");
    expect(notizPasst(n, "inter")).toBe(true);
    expect(notizPasst(n, "01a-beugung")).toBe(true);
    expect(notizPasst(n, "01a")).toBe(true);
    expect(notizPasst(n, "entropie")).toBe(false);
  });

  it("keeps ancestor folders of matching notes and hides unrelated siblings", () => {
    const res = filtereBaum(w, "01a-beugung");
    expect(res.notizenTreffer).toBe(1);
    expect(res.wurzel.unter.map((o) => o.pfad)).toEqual(["Physik"]);
    expect(res.wurzel.unter[0].unter.map((o) => o.pfad)).toEqual(["Physik/Optik"]);
    expect(res.wurzel.unter[0].unter[0].notizen.map((n) => n.titel)).toEqual(["Interferenz"]);
  });

  it("keeps all notes and subfolders of a folder whose name matches", () => {
    const res = filtereBaum(w, "optik");
    expect(res.notizenTreffer).toBe(2);
    expect(res.ordnerTreffer).toBeGreaterThanOrEqual(1);
    expect(res.wurzel.unter.map((o) => o.pfad)).toEqual(["Physik"]);
    expect(res.wurzel.unter[0].unter.map((o) => o.pfad)).toEqual(["Physik/Optik"]);
    expect(res.wurzel.unter[0].unter[0].notizen.map((n) => n.titel)).toEqual(["Brechung", "Interferenz"]);
  });

  it("keeps a matching empty folder visible and counts it as a folder match", () => {
    const res = filtereBaum(w, "leer");
    expect(res.notizenTreffer).toBe(0);
    expect(res.ordnerTreffer).toBe(1);
    expect(res.wurzel.unter.map((o) => o.pfad)).toEqual(["Leer"]);
  });

  it("finds umlauts and ß without typing them, in titles, filenames and folders", () => {
    const u = baue({
      ordner: [ordner("Übungen"), ordner("Rest")],
      notizen: [
        notiz("notizen/Übungen/01A-blatt.md", "Blatt"),
        notiz("notizen/Rest/02A-lösung.md", "Größe"),
      ],
    });
    const titel = (suche: string) =>
      filtereBaum(u, normalisiere(suche)).wurzel.unter.flatMap((o) => o.notizen.map((n) => n.titel));
    for (const suche of ["ubung", "Übung"]) expect(titel(suche)).toEqual(["Blatt"]);
    for (const suche of ["grosse", "Größe", "losung", "Lösung"]) expect(titel(suche)).toEqual(["Größe"]);
  });

  it("returns zero matches when nothing fits", () => {
    const res = filtereBaum(w, "gibtsnicht");
    expect(res.notizenTreffer).toBe(0);
    expect(res.ordnerTreffer).toBe(0);
    expect(res.wurzel.unter).toEqual([]);
    expect(res.wurzel.notizen).toEqual([]);
  });
});

