import { expect, it, vi } from "vitest";
import * as brettApi from "../brett/api";
import { blattWhiteboard, planAbAufgabe } from "./aufgaben";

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

it("finds exercise whiteboards by pdf source path or pruefung ID", async () => {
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
  } finally {
    liste.mockRestore();
    verlauf.mockRestore();
  }
});
