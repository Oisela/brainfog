// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Karte } from "../karten";
import { BildKontext } from "../../bild/BildDialog";
import { kurzText } from "../stand";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const achse = { von: 0, bis: 4 };
const KACHELN: BrettLiegend[] = [
  { art: "rechnung", id: "r1", x: 2, y: 3, zeilen: [{ links: "$E$", rechts: "$Q$" }, { links: "$E$", rechts: "$2Q$" }], wer: "tutor" },
  { art: "graph", id: "g1", x: 50, y: 2, b: 40, h: 30, titel: "E(r)", funktionen: [{ ausdruck: "1/r^2" }], x_achse: achse, y_achse: achse, wer: "tutor" },
  { art: "tabelle", id: "t1", x: 50, y: 40, b: 30, h: 20, spalten: [{ name: "r" }], zeilen: [[1], ["klein"]], wer: "tutor" },
  { art: "dreid", id: "d1", x: 100, y: 2, b: 40, h: 40, pfeile: [{ von: [0, 0, 0], nach: [0, 0, 1] }], wer: "tutor" },
  { art: "strich", id: "s1", punkte: [[7, 8], [9, 9]], wer: "ich" },
];

it("every tile of 0.6 lies at its place, drawn or as a placeholder, and has a short text", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<>{KACHELN.map((el) => <Karte key={el.id} el={el} />)}</>));
  // The 3D tile loads three.js on demand.
  await act(() => vi.dynamicImportSettled());
  const stueck = (id: string) => host.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  expect(KACHELN.slice(1).map((el) => (stueck(el.id).querySelector(".brett-kasten-titel") ?? stueck(el.id)).textContent)).toEqual(["E(r)", "Tabelle", "3DZurück auf Anfang", ""]);
  // The calculation is drawn by the formula engine (A3), line by line.
  expect(stueck("r1").querySelectorAll("[data-zeile]").length).toBe(2);
  // One board unit is 10 px; a calculation takes the room the core guesses for its lines.
  expect(stueck("r1").style.cssText).toContain("left: 20px; top: 30px; width: max-content; min-height: 110px; min-width: 400px; --rz-warum: 0px");
  expect(stueck("g1").style.cssText).toContain("width: 400px; height: 300px");
  expect(stueck("s1").style.cssText).toContain("left: 70px; top: 80px");
  expect(KACHELN.map(kurzText)).toEqual(["Rechnung", "E(r)", "Tabelle", "3D", "Strich"]);
  expect(stueck("s1").classList.contains("mit-ton")).toBe(false);
  expect(stueck("s1").getAttribute("title")).toBeNull();
  act(() => root.render(<Karte el={{ art: "strich", id: "s2", punkte: [[1, 2], [3, 4]], wer: "ich", tonspur_id: "01VO", audio_ms: 61250 }} />));
  const mitTon = stueck("s2");
  expect(mitTon.classList.contains("mit-ton")).toBe(true);
  expect(mitTon.getAttribute("data-tonspur")).toBe("01VO");
  expect(mitTon.getAttribute("data-audio-ms")).toBe("61250");
  expect(mitTon.getAttribute("title")).toBe("Antippen: Aufnahme ab 0:01:01 abspielen");
  act(() => root.unmount());
});

it("a pasted picture shows its file from anhang/, or says which one is missing (I4)", async () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  const el: BrettLiegend = { art: "bild", id: "b1", x: 1, y: 2, b: 40, h: 30, pfad: "anhang/wb/A.png", wer: "ich" };
  const lader = vi.fn(async (pfad: string) => (pfad === "anhang/wb/A.png" ? new Uint8Array([1, 2]).buffer : Promise.reject("fehlt")));
  await act(async () => root.render(<BildKontext.Provider value={lader}><Karte el={el} /></BildKontext.Provider>));
  const stueck = host.querySelector<HTMLElement>('[data-id="b1"]')!;
  expect(stueck.style.cssText).toContain("width: 400px; height: 300px");
  expect(stueck.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AQI=");
  expect(kurzText(el)).toBe("Bild");
  await act(async () => root.render(<BildKontext.Provider value={lader}><Karte el={{ ...el, pfad: "anhang/wb/weg.png" }} /></BildKontext.Provider>));
  expect(host.textContent).toContain("Bild fehlt: weg.png");
  act(() => root.unmount());
});
