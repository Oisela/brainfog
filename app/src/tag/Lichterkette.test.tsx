// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Lichterkette, nummer, ort, radius, type Licht } from "./Lichterkette";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const licht = (id: string, mehr: Partial<Licht> = {}): Licht => ({ id, titel: id, fertig: false, gewicht: 0.2, ...mehr });

it("more effort is a bigger light, within bounds", () => {
  expect(radius(0.5, 4)).toBeGreaterThan(radius(0.1, 4));
  expect(radius(0, 4)).toBe(12);
  expect(radius(1, 10)).toBeLessThanOrEqual(26);
});

it("starts grey, colours what is done, shows a fixed date as a star; a click shows what a point is and ticks it off", async () => {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const onOeffne = vi.fn();
  const onAbhaken = vi.fn();
  await act(async () =>
    root.render(<Lichterkette lichter={[licht("a", { fertig: true }), licht("b"), licht("f", { fest: "Fr 12.", gewicht: 0 })]} onOeffne={onOeffne} onAbhaken={onAbhaken} />),
  );
  expect(box.querySelectorAll(".lk-licht")).toHaveLength(3);
  expect(box.querySelectorAll(".lk-licht[data-an]")).toHaveLength(1);
  expect(box.querySelector(".lk-licht[data-fest] .lk-datum")?.textContent).toBe("Fr 12.");
  // The star is no task: it does not count among those to light.
  expect(box.querySelector("figure")?.getAttribute("aria-label")).toBe("Deine Woche: 1 von 2 geschafft");
  act(() => box.querySelectorAll<SVGGElement>(".lk-licht")[1].dispatchEvent(new MouseEvent("click", { bubbles: true })));
  const karte = box.querySelector(".lk-karte")!;
  expect(karte.textContent).toContain("b");
  act(() => [...karte.querySelectorAll("button")].find((k) => k.textContent === "Abhaken")!.click());
  expect(onAbhaken).toHaveBeenCalledWith("b");
  expect(box.querySelector(".lk-karte")).toBeNull();
  expect(onOeffne).not.toHaveBeenCalled();
  act(() => root.unmount());
  box.remove();
});

it("winds like a snake: the second row runs back from the right", () => {
  expect(ort(4).x).toBe(ort(5).x);
  expect(ort(5).y).toBeGreaterThan(ort(4).y);
  expect(ort(6).x).toBeLessThan(ort(5).x);
});

it("gives the ISO calendar week of a day", async () => {
  const { kwNr } = await import("./Home");
  expect(kwNr("2026-12-07")).toBe(50);
  expect(kwNr("2026-12-28")).toBe(53);
  expect(kwNr("2027-01-04")).toBe(1);
});

it("places the popup card below the counter line in the year view (NO5b)", async () => {
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const woche = licht("2026-11-30", { titel: "KW 49 · 30. 11. – 6. 12.", marke: "KW 49", stand: "0 von 10 geschafft", gewicht: 0.5 });
  await act(async () => root.render(<Lichterkette lichter={[woche]} hier={woche.id} onOeffne={vi.fn()} />));
  const svg = box.querySelector("svg")!;
  const hoehe = Number(svg.getAttribute("viewBox")!.split(" ")[3]);
  const textY = Number(box.querySelector(".lk-marke")!.getAttribute("y"));
  const karte = box.querySelector<HTMLElement>(".lk-karte")!;
  const karteTopPx = (parseFloat(karte.style.top) / 100) * hoehe;
  // Counter line (0/10) sits ~15px below the KW baseline; card top must clear it plus the 8.5px tip.
  expect(karteTopPx).toBeGreaterThanOrEqual(textY + 30);
  act(() => root.unmount());
  box.remove();
});

it("extracts distinguishing task numbers from sheet titles instead of the sheet number (#1697)", async () => {
  expect(nummer("QM Blatt 1, 1.3")).toBe("1.3");
  expect(nummer("QM Blatt 1, 1.4")).toBe("1.4");
  expect(nummer("Übungsblatt 1 (Test) · 1.3")).toBe("1.3");
  expect(nummer("Jänner-Prüfung, Aufgabe 1 (aufgespart, nur ansehen)")).toBe("1");
  expect(nummer("Übungsblatt 3.1 rechnen")).toBe("3.1");
  expect(nummer("Blatt 2, 1a")).toBe("1a");

  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  await act(async () =>
    root.render(
      <Lichterkette
        lichter={[
          licht("a", { fach: "QM", titel: "QM Blatt 1, 1.3" }),
          licht("b", { fach: "QM", titel: "QM Blatt 1, 1.4" }),
          licht("c", { fach: "QM", titel: "Jänner-Prüfung, Aufgabe 1 (aufgespart, nur ansehen)" }),
        ]}
        onOeffne={vi.fn()}
      />,
    ),
  );
  const marken = [...box.querySelectorAll(".lk-marke")].map((el) => el.textContent);
  expect(marken).toEqual(["QM · 1.3", "QM · 1.4", "QM · 1"]);
  act(() => root.unmount());
  box.remove();
});
