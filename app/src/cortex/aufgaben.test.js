import { expect, it } from "vitest";
import { planAbAufgabe } from "./aufgaben";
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
it("rejects a plan missing the requested task or subtask", () => {
    expect(() => planAbAufgabe(plan, 3, "")).toThrow("Aufgabe 3");
    expect(() => planAbAufgabe(plan, 2, "d")).toThrow("Teilaufgabe 2d");
});
