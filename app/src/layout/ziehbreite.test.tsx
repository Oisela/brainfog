// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { gemerkteBreite, useZiehBreite, type ZiehGrenzen } from "./ziehbreite";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const fireEvent = {
  keyDown: (el: Element, o: KeyboardEventInit) => el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, ...o })),
  pointerDown: (el: Element, o: PointerEventInit) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, ...o })),
  pointerMove: (el: Element, o: PointerEventInit) => el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, ...o })),
  pointerUp: (el: Element, o: PointerEventInit) => el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, ...o })),
  doubleClick: (el: Element) => el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })),
};

const G: ZiehGrenzen = { key: "test.breite", standard: 50, min: 25, max: 75, schritt: 2, proPx: () => 10 };

function Griff() {
  const { griff } = useZiehBreite(G);
  return <div data-testid="griff" {...griff} />;
}

async function zeige() {
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => root.render(<Griff />));
  return { griff: box.querySelector<HTMLElement>("[data-testid=griff]")!, weg: () => act(async () => root.unmount()) };
}

afterEach(() => localStorage.clear());

describe("a width set by a handle", () => {
  it("reads the stored width within its limits, else the default", () => {
    expect(gemerkteBreite("60", G)).toBe(60);
    expect(gemerkteBreite("62.5", G)).toBe(62.5);
    expect(gemerkteBreite(null, G)).toBe(50);
    expect(gemerkteBreite("x", G)).toBe(50);
    expect(gemerkteBreite("24", G)).toBe(50);
    expect(gemerkteBreite("76", G)).toBe(50);
  });

  it("moves with the arrow keys up to its limits and keeps the width", async () => {
    localStorage.setItem(G.key, "73");
    const { griff, weg } = await zeige();
    expect(griff.getAttribute("role")).toBe("separator");
    expect(griff.getAttribute("aria-valuenow")).toBe("73");
    await act(async () => fireEvent.keyDown(griff, { key: "ArrowLeft" }));
    await act(async () => fireEvent.keyDown(griff, { key: "ArrowLeft" }));
    expect(griff.getAttribute("aria-valuenow")).toBe("75");
    expect(localStorage.getItem(G.key)).toBe("75");
    await act(async () => fireEvent.keyDown(griff, { key: "ArrowRight" }));
    expect(localStorage.getItem(G.key)).toBe("73");
    await weg();
  });

  it("follows the pointer, keeps the width on release, and a double click resets it", async () => {
    const { griff, weg } = await zeige();
    await act(async () => fireEvent.pointerDown(griff, { button: 0, clientX: 500, pointerId: 1 }));
    expect(document.documentElement.classList.contains("zieht")).toBe(true);
    // 100 px to the left at 10 px per unit: the right side grows by 10.
    await act(async () => fireEvent.pointerMove(griff, { clientX: 400, pointerId: 1 }));
    expect(griff.getAttribute("aria-valuenow")).toBe("60");
    // Far past the limit it stops at the minimum width of the left side.
    await act(async () => fireEvent.pointerMove(griff, { clientX: -1000, pointerId: 1 }));
    await act(async () => fireEvent.pointerUp(griff, { clientX: -1000, pointerId: 1 }));
    expect(griff.getAttribute("aria-valuenow")).toBe("75");
    expect(localStorage.getItem(G.key)).toBe("75");
    expect(document.documentElement.classList.contains("zieht")).toBe(false);
    await act(async () => fireEvent.doubleClick(griff));
    expect(griff.getAttribute("aria-valuenow")).toBe("50");
    expect(localStorage.getItem(G.key)).toBeNull();
    await weg();
  });

  it("clamps drag and keyboard start when grenze shrinks below the current width", async () => {
    let limit = 75;
    localStorage.setItem(G.key, "72");
    function Dynamisch() {
      const { griff } = useZiehBreite({ ...G, grenze: () => limit });
      return <div data-testid="griff" {...griff} />;
    }
    const box = document.createElement("div");
    document.body.appendChild(box);
    const root = createRoot(box);
    await act(async () => root.render(<Dynamisch />));
    const griff = box.querySelector<HTMLElement>("[data-testid=griff]")!;
    expect(griff.getAttribute("aria-valuenow")).toBe("72");

    // Window shrinks: upper limit drops to 55. Dragging right by 50px (5 units narrower) must go 55 -> 50.
    limit = 55;
    await act(async () => {
      fireEvent.pointerDown(griff, { button: 0, clientX: 400, pointerId: 1 });
      fireEvent.pointerMove(griff, { clientX: 450, pointerId: 1 });
      fireEvent.pointerUp(griff, { clientX: 450, pointerId: 1 });
    });
    expect(griff.getAttribute("aria-valuenow")).toBe("50");

    // Shrink limit again below current width and step narrower with ArrowRight (50 -> clamped 40 -> 38).
    limit = 40;
    await act(async () => fireEvent.keyDown(griff, { key: "ArrowRight" }));
    expect(griff.getAttribute("aria-valuenow")).toBe("38");

    await act(async () => root.unmount());
  });
});
