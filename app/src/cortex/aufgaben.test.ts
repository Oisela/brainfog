import { expect, it, vi } from "vitest";
import * as brettApi from "../brett/api";
import { explorerApi } from "../explorer/api";
import { blattDatei, blattKapitel, blattWhiteboard, planAbAufgabe } from "./aufgaben";

const plan = {
  titel: "Blatt 5",
  schritte: [
    { titel: "Aufgabe 1", teile: ["a) Schon gerechnet"] },
    { titel: "Aufgabe 2: Linsen", teile: ["a) Schon gerechnet", "b) Bildweite bestimmen", "c) Prüfen"] },
  ],
};

it("starts the prepared exercise at the requested subtask", () => {
  expect(planAbAufgabe(plan, 2, "b").schritte).toEqual([
    { titel: "Aufgabe 2: Linsen", teile: ["b) Bildweite bestimmen", "c) Prüfen"] },
  ]);
  expect(plan.schritte[1].teile).toHaveLength(3);
});

it("picks sheet-prefixed tasks like 1.3 in planAbAufgabe", () => {
  const blattPlan = {
    titel: "Blatt 1",
    schritte: [
      { titel: "Aufgabe 1.1: Operatoren" },
      { titel: "Aufgabe 1.3: Kommutator", teile: ["a) Zeigen"] },
    ],
  };
  expect(planAbAufgabe(blattPlan, 3, "").schritte).toEqual([{ titel: "Aufgabe 1.3: Kommutator", teile: ["a) Zeigen"] }]);
  expect(planAbAufgabe(blattPlan, 3, "a").schritte).toEqual([{ titel: "Aufgabe 1.3: Kommutator", teile: ["a) Zeigen"] }]);
  const mitBlatt = { titel: "Blatt 3", schritte: [{ titel: "Blatt 3, Aufgabe 2: Feld" }] };
  expect(planAbAufgabe(mitBlatt, 2, "").schritte).toEqual([{ titel: "Blatt 3, Aufgabe 2: Feld" }]);
});

it("rejects a plan missing the requested task or subtask", () => {
  expect(() => planAbAufgabe(plan, 3, "")).toThrow("Aufgabe 3");
  expect(() => planAbAufgabe(plan, 2, "d")).toThrow("Teilaufgabe 2d");
});

it("finds exercise whiteboards by pdf source path or pruefung ID and respects AbortSignal", async () => {
  const liste = vi
    .spyOn(brettApi, "whiteboardsListe")
    .mockResolvedValue([{ id: "wb-1", titel: "QM Blatt 1", fach: null, schritte: 1, offene: 1, letztes: "" } as never]);
  const verlauf = vi
    .spyOn(brettApi.tauriBrettApi, "verlauf")
    .mockResolvedValue([
      { art: "wb_plan", ablauf: "uebung", pruefung: "B-QM-1", quellen: [{ pdf: "qm/Blatt1.pdf" }] },
    ]);
  try {
    const c = new AbortController();
    expect(await blattWhiteboard(["qm/Blatt1.pdf"], c.signal)).toMatchObject({ id: "wb-1" });
    expect(await blattWhiteboard(["andere.pdf"], c.signal, "B-QM-1")).toMatchObject({ id: "wb-1" });
    expect(await blattWhiteboard(["andere.pdf"], c.signal, "B-OTHER")).toBeNull();
    c.abort();
    expect(await blattWhiteboard(["qm/Blatt1.pdf"], c.signal)).toBeNull();
  } finally {
    liste.mockRestore();
    verlauf.mockRestore();
  }
});

it("groups sheets into chapter, cross-chapter, and ungrouped buckets in blattKapitel", () => {
  const kapitel = [
    { nr: 1, titel: "Kapitel 1", eintraege: [] },
    { nr: 2, titel: "Optik", eintraege: [] },
    { nr: 3, titel: "Leer", eintraege: [] },
    { nr: null, titel: "Sonstiges", eintraege: [] },
  ];
  const blatt = (id: string) => ({ id, titel: id }) as never;
  const pruefungen = [
    { id: "B1", art: "uebung", teilaufgaben: [{ kapitel: ["Kapitel 1: Grundlagen"] }] },
    { id: "B2", art: "uebung", teilaufgaben: [{ kapitel: ["Kapitel 1: Grundlagen", "Kapitel 2: Linsen"] }] },
    { id: "B3", art: "klausur", teilaufgaben: [{ kapitel: ["Kapitel 2: Linsen"] }] },
  ] as never;

  const gruppen = blattKapitel(kapitel as never, [blatt("B1"), blatt("B2"), blatt("B3")], pruefungen);
  expect(gruppen.map((g) => [g.titel, g.blaetter.map((b) => b.id)])).toEqual([
    ["Kapitel 1", ["B1"]],
    ["Kapitelübergreifend", ["B2"]],
    ["Ohne Kapitel", ["B3"]],
  ]);
});

it("resolves sheet files by filename or relative path, strips anchors, and throws on ambiguity", async () => {
  const vaults = vi.spyOn(explorerApi, "vaults").mockResolvedValue([
    { id: "v1", name: "Uni", pfad: "/uni" },
    { id: "v2", name: "Leer", pfad: "" },
  ]);
  const baum = vi.spyOn(explorerApi, "baum").mockResolvedValue({
    dateien: [
      { kennung: "1", pfad: "a/Blatt1.pdf", art: null, cortex: null, herkunft: null, da: true },
      { kennung: "2", pfad: "b/Blatt1.pdf", art: null, cortex: null, herkunft: null, da: true },
      { kennung: "3", pfad: "c/Weg.pdf", art: null, cortex: null, herkunft: null, da: false },
    ],
    ordner: [],
    cortex: [],
    verschieben: [],
  });
  try {
    await expect(blattDatei("Blatt1.pdf#page=2")).rejects.toThrow("Mehrere Dateien");
    expect(await blattDatei("b/Blatt1.pdf#page=3")).toMatchObject({ vault: "v1", datei: { kennung: "2" } });
    expect(await blattDatei("Weg.pdf")).toBeNull();
  } finally {
    vaults.mockRestore();
    baum.mockRestore();
  }
});

