// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { Lichterkette, ort, radius, type Licht } from "./Lichterkette";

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
