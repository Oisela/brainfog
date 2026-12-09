// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { BlattInhalt, spalten, type Loesungsblatt } from "./Loesungsblatt";
import { id } from "./loesungsblatt.beispiel";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (p: string) => p, invoke: async () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// NO9: two tasks on one prepared sheet, task 2 still covered.
const zweiAufgaben = (): Loesungsblatt => ({
  id: id(0),
  titel: "Blatt 7",
  sprache: "de",
  fassung: 1,
  abschnitte: [
    { id: id(1), art: "gegeben", aufgabe: "3", teil: "a", zeilen: [{ id: id(2), art: "satz", text: "$n = 1{,}5$", herkunft: "vorbereitet" }] },
    { id: id(3), art: "schritt", aufgabe: "3", teil: "a", titel: "Snellius", zeilen: [{ id: id(4), art: "formel", formel: "$x$", herkunft: "vorbereitet", verdeckt: true, schicht: "ansatz" }] },
    { id: id(5), art: "schritt", aufgabe: "4", titel: "Fresnel", zeilen: [{ id: id(6), art: "formel", formel: "$y$", herkunft: "vorbereitet", verdeckt: true, schicht: "ergebnis" }] },
  ],
});

function zeige(blatt: Loesungsblatt, druck = false) {
  const box = document.createElement("div");
  document.body.append(box);
  act(() => createRoot(box).render(<BlattInhalt blatt={blatt} oeffne={() => {}} druck={druck} />));
  return box;
}

describe("NO9: Lösungsblatt mit einer Spalte je Aufgabe", () => {
  it("groups the sections by task, in order", () => {
    const g = spalten([{ aufgabe: "1" }, {}, { aufgabe: "1" }, { aufgabe: "2" }, { aufgabe: "1" }]);
    expect(g.map((x) => x.length)).toEqual([3, 1, 1]);
    expect(spalten([{}, {}])).toHaveLength(1);
  });

  // Same table as `core_and_app_count_the_columns_alike` in the core (uebung/tests.rs).
  it("counts the columns as the core does", () => {
    const tabelle: [(string | undefined)[], number][] = [
      [["1", undefined, "1", "2", "1"], 3],
      [[undefined, undefined], 1],
      [[undefined, "1"], 2],
      [["1", undefined, "2"], 2],
      [[], 0],
    ];
    for (const [aufgaben, n] of tabelle) expect(spalten(aufgaben.map((aufgabe) => ({ aufgabe })))).toHaveLength(n);
  });

  it("lays one column per task, the covered lines as bars", () => {
    const box = zeige(zweiAufgaben());
    const s = [...box.querySelectorAll<HTMLElement>(".lb-spalte")];
    expect(s.map((x) => x.dataset.aufgabe)).toEqual(["3", "4"]);
    expect(s[0].querySelectorAll(".lb-abschnitt")).toHaveLength(2);
    expect(box.querySelectorAll(".lb-verdeckt")).toHaveLength(2);
    expect(box.textContent).not.toContain("$y$");
  });

  it("keeps one column for one task and on paper", () => {
    const eine = zweiAufgaben();
    eine.abschnitte = eine.abschnitte.slice(0, 2);
    expect(zeige(eine).querySelector(".lb-spalten")).toBeNull();
    expect(zeige(zweiAufgaben(), true).querySelector(".lb-spalten")).toBeNull();
  });
});
