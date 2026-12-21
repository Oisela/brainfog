// @vitest-environment happy-dom
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import { BEISPIEL } from "../beispiel";
import { BrettFlaeche } from "../BrettFlaeche";
import { tutorBrett } from "../seite";
import { kurzText } from "../stand";
import { werkzeug } from "../werkzeug";
import "./Whiteboard";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));

const tile = { art: "brett", id: "K1", wer: "ich", ziel: "OPTIK", x: 3, y: 4, b: 32, h: 20 } as const;
// The core serializes this element before it is added to the generated TypeScript union.
const parent: BrettStand = { ...BEISPIEL, elemente: [tile as unknown as BrettLiegend], verbindungen: [] };
const target: BrettStand = {
  ...BEISPIEL,
  id: tile.ziel,
  titel: "Optik",
  elemente: [
    { art: "strich", id: "leer", wer: "ich", punkte: [] },
    { art: "text", id: "text", wer: "ich", text: "Brechung", x: -14, y: 3, farbe: "gruen" },
    { art: "kasten", id: "kasten", wer: "ich", x: 20, y: 9, b: 8, h: 6, farbe: "pink" },
  ],
  verbindungen: [],
};

let host: HTMLDivElement;
let root: Root;
const aendern = vi.fn();
const card = () => host.querySelector<HTMLElement>('[data-id="K1"]')!;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  invoke.mockReset().mockImplementation(async (command) =>
    command === "brett_lesen" || command === "whiteboard_oeffnen" ? target : null,
  );
  aendern.mockClear();
  werkzeug.leere();
  tutorBrett.setze(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  tutorBrett.setze(null);
});

async function render() {
  await act(async () => {
    root.render(<Suspense fallback={null}><BrettFlaeche stand={parent} aendern={aendern} /></Suspense>);
  });
  expect(card()).toBeTruthy();
}

it("shows a scaled, read-only preview in board coordinates with the target tile colors", async () => {
  await render();
  await vi.waitFor(() => expect(card().querySelectorAll("svg rect")).toHaveLength(2));
  const rects = [...card().querySelectorAll("svg rect")];
  expect(rects.map((r) => r.getAttribute("x"))).toEqual(["-14", "20"]);
  expect(rects.map((r) => r.getAttribute("fill"))).toEqual(["var(--x2)", "var(--x4)"]);
  expect(card().querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(invoke.mock.calls).toEqual([["brett_lesen", { id: "OPTIK" }]]);
});

it("can name a whiteboard card in the tutor's question button", () => {
  expect(kurzText(parent.elemente[0])).toBe("Whiteboard");
});

it("leaves a single click on the parent board and opens the target on a double click", async () => {
  await render();
  await vi.waitFor(() => expect(card().getAttribute("aria-label")).toContain("Optik"));
  await act(async () => card().click());
  expect(tutorBrett.zustand()).toBeNull();
  expect(invoke).not.toHaveBeenCalledWith("whiteboard_oeffnen", expect.anything());
  await act(async () => card().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(invoke).toHaveBeenCalledWith("whiteboard_oeffnen", { id: "OPTIK" });
  expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "OPTIK", titel: "Optik" });
  expect(aendern).not.toHaveBeenCalled();
});

it("renders a nested whiteboard as a frame without reading another board", async () => {
  invoke.mockResolvedValueOnce({
    ...target,
    elemente: [{ ...tile, id: "nested", ziel: parent.id, farbe: "orange" }],
  });
  await render();
  await vi.waitFor(() => expect(card().querySelector("svg rect")?.getAttribute("fill")).toBe("none"));
  expect(card().querySelector("svg rect")?.getAttribute("stroke")).toBe("var(--x3)");
  expect(invoke.mock.calls).toEqual([["brett_lesen", { id: "OPTIK" }]]);
});

it("captures the pointer on the card so the browser can deliver a real double click", async () => {
  await render();
  await vi.waitFor(() => expect(card().getAttribute("aria-label")).toContain("Optik"));
  const raum = host.querySelector<HTMLElement>(".brett-raum")!;
  raum.setPointerCapture = vi.fn();
  card().setPointerCapture = vi.fn();
  await act(async () => card().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1 })));
  expect(card().setPointerCapture).toHaveBeenCalledWith(1);
  expect(raum.setPointerCapture).not.toHaveBeenCalled();
});

it("moves the card by dragging, like a note", async () => {
  await render();
  const raum = host.querySelector<HTMLElement>(".brett-raum")!;
  await act(async () => card().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: 10, clientY: 10 })));
  await act(async () => raum.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, buttons: 1, pointerId: 1, clientX: 50, clientY: 10 })));
  await act(async () => raum.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, buttons: 0, pointerId: 1, clientX: 50, clientY: 10 })));
  expect(aendern).toHaveBeenCalledWith(expect.objectContaining({ art: "brett_aendere", id: "K1" }));
});

it("keeps the current board and shows a quiet message when the preview is unavailable", async () => {
  invoke.mockRejectedValue("Dieses Whiteboard ist nicht verfügbar.");
  await render();
  await vi.waitFor(() => expect(card().textContent).toContain("Dieses Whiteboard ist nicht verfügbar."));
  expect(tutorBrett.zustand()).toBeNull();
});
