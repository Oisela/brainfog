// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { FormelTeil } from "../../../../typen/FormelTeil";
import { Karte } from "../karten";
import { FormelNavigation } from "./FormelNavigation";
import { gesetzt } from "./umformung";

const invoke = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => []));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GLEICHUNG: FormelTeil[] = [
  { id: "0", latex: "a + b = c", sprechtext: "a plus b gleich c", tiefe: 0, vor: null, nach: null, hinein: 1, hinaus: null },
  { id: "0.0", latex: "a + b", sprechtext: "a plus b", tiefe: 1, vor: null, nach: 5, hinein: 2, hinaus: 0 },
  { id: "0.0.0", latex: "a", sprechtext: "a", tiefe: 2, vor: null, nach: 3, hinein: null, hinaus: 1 },
  { id: "0.0.1", latex: "+", sprechtext: "plus", tiefe: 2, vor: 2, nach: 4, hinein: null, hinaus: 1 },
  { id: "0.0.2", latex: "b", sprechtext: "b", tiefe: 2, vor: 3, nach: null, hinein: null, hinaus: 1 },
  { id: "0.1", latex: "=", sprechtext: "gleich", tiefe: 1, vor: 1, nach: 6, hinein: null, hinaus: 0 },
  { id: "0.2", latex: "c", sprechtext: "c", tiefe: 1, vor: 5, nach: null, hinein: null, hinaus: 0 },
];

const BRUCH: FormelTeil[] = [
  { id: "0", latex: String.raw`\frac{a}{b}`, sprechtext: "a durch b", tiefe: 0, vor: null, nach: null, hinein: 1, hinaus: null },
  { id: "0.0", latex: "a", sprechtext: "a", tiefe: 1, vor: null, nach: 2, hinein: null, hinaus: 0 },
  { id: "0.1", latex: "b", sprechtext: "b", tiefe: 1, vor: 1, nach: null, hinein: null, hinaus: 0 },
];

describe("FormelNavigation", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    invoke.mockReset();
    invoke.mockResolvedValue(GLEICHUNG);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  async function oeffne() {
    const knopf = host.querySelector<HTMLButtonElement>(".formel-nav-oeffnen")!;
    expect(knopf).not.toBeNull();
    await act(async () => knopf.click());
  }

  it("renders the passed formula HTML with zero IPC calls until opened", async () => {
    const html = gesetzt(String.raw`\displaystyle a + b = c`, "keins")!;
    await act(async () => root.render(<FormelNavigation tex="a + b = c" html={html} vertrauen="keins" />));
    expect(invoke).not.toHaveBeenCalled();
    expect(host.querySelector(".formel-nav")).toBeNull();
    expect(host.querySelector(".formel-nav-oeffnen")).not.toBeNull();
    expect(host.querySelector(".katex")).not.toBeNull();
  });

  it("navigates equation pieces via core neighbors with buttons and keyboard, restoring focus on Escape", async () => {
    const html = gesetzt(String.raw`\displaystyle a + b = c`, "keins")!;
    await act(async () => root.render(<FormelNavigation tex="a + b = c" html={html} vertrauen="keins" />));
    await oeffne();
    expect(invoke).toHaveBeenCalledWith("formel_teilstuecke", { latex: "a + b = c" });

    const nav = host.querySelector<HTMLElement>(".formel-nav")!;
    expect(nav).not.toBeNull();
    const lesart = () => host.querySelector(".formel-nav-lesart")?.textContent ?? "";
    const aktivTeil = () => host.querySelector<HTMLButtonElement>(".formel-nav-aktiv");
    const zurueck = () => host.querySelector<HTMLButtonElement>('button[aria-label="Vorheriges Glied"]')!;
    const weiter = () => host.querySelector<HTMLButtonElement>('button[aria-label="Nächstes Glied"]')!;

    // Starts on first top-level child `a + b` (1 / 3); back is disabled at boundary.
    expect(lesart()).toContain("1 / 3");
    expect(lesart()).toContain("a plus b");
    expect(aktivTeil()?.getAttribute("aria-current")).toBe("true");
    expect(zurueck().disabled).toBe(true);
    expect(weiter().disabled).toBe(false);

    // Step forward to `=` and `c`; forward is disabled at the end.
    await act(async () => weiter().click());
    expect(lesart()).toContain("2 / 3");
    expect(lesart()).toContain("gleich");
    expect(zurueck().disabled).toBe(false);

    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(lesart()).toContain("3 / 3");
    expect(lesart()).toContain("c");
    expect(weiter().disabled).toBe(true);

    // Home/End jump to sibling chain bounds, ArrowDown enters `a + b` -> `a`, ArrowUp returns to `a + b`.
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
    expect(lesart()).toContain("1 / 3");
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    expect(lesart()).toContain("3 / 3");
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(lesart()).toContain("1 / 3");
    expect(aktivTeil()?.getAttribute("aria-label")).toBe("a");
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })));
    expect(aktivTeil()?.getAttribute("aria-label")).toBe("a plus b");

    // Escape closes navigation and returns focus to the trigger button.
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector(".formel-nav")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector(".formel-nav-oeffnen"));
  });

  it("handles fractions, empty core results, and IPC errors cleanly without breaking formula display", async () => {
    invoke.mockResolvedValueOnce(BRUCH);
    const bruchTex = String.raw`\frac{a}{b}`;
    const bruchHtml = gesetzt(String.raw`\displaystyle ` + bruchTex, "keins")!;
    await act(async () => root.render(<FormelNavigation tex={bruchTex} html={bruchHtml} vertrauen="keins" />));
    await oeffne();
    const weiter = () => host.querySelector<HTMLButtonElement>('button[aria-label="Nächstes Glied"]')!;
    expect(host.querySelector(".formel-nav-lesart")?.textContent).toContain("1 / 2");
    await act(async () => weiter().click());
    expect(host.querySelector(".formel-nav-lesart")?.textContent).toContain("2 / 2");
    expect(weiter().disabled).toBe(true);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Teilnavigation schließen"]')!.click(),
    );

    // Empty piece list renders the fallback status without crashing.
    invoke.mockResolvedValueOnce([]);
    const sumTex = "x + 1";
    const sumHtml = gesetzt(String.raw`\displaystyle ` + sumTex, "keins")!;
    await act(async () => root.render(<FormelNavigation tex={sumTex} html={sumHtml} vertrauen="keins" />));
    await oeffne();
    expect(host.querySelector(".formel-nav-aktiv")).toBeNull();
    expect(host.querySelector(".katex")).not.toBeNull();
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="Teilnavigation schließen"]')!.click(),
    );

    // IPC error keeps the passed formula HTML visible.
    invoke.mockRejectedValueOnce(new Error("ipc down"));
    await oeffne();
    expect(host.querySelector(".formel-nav-aktiv")).toBeNull();
    expect(host.querySelector(".katex")).not.toBeNull();
  });

  it("leaves whiteboard formula tile unchanged when idle and opens/closes navigation on demand", async () => {
    const el: BrettLiegend = { art: "formel", id: "F1", x: 0, y: 0, formel: "$a + b = c$", wer: "tutor" };
    await act(async () => root.render(<Karte el={el} />));
    expect(invoke).not.toHaveBeenCalled();
    expect(host.querySelector(".formel-nav")).toBeNull();
    expect(host.querySelector(".brett-formel .katex")).not.toBeNull();

    await oeffne();
    expect(host.querySelector(".formel-nav")).not.toBeNull();
    expect(host.querySelector(".formel-nav-aktiv")).not.toBeNull();

    const schliessen = host.querySelector<HTMLButtonElement>('button[aria-label="Teilnavigation schließen"]')!;
    await act(async () => schliessen.click());
    expect(host.querySelector(".formel-nav")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector(".formel-nav-oeffnen"));
  });
});
