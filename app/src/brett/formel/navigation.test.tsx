// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { Karte } from "../karten";
import { FormelNavigation } from "./FormelNavigation";
import {
  geschwisterIndizes,
  hineinTeil,
  hinausTeil,
  naechsterTeil,
  startTeilIndex,
  vorigerTeil,
  type FormelTeil,
} from "./navigation";

const invoke = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => []));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const GLEICHUNG: FormelTeil[] = [
  { id: "0", latex: "a + b = c", sprechtext: "a plus b gleich c", tiefe: 0 },
  { id: "0.0", latex: "a + b", sprechtext: "a plus b", tiefe: 1 },
  { id: "0.0.0", latex: "a", sprechtext: "a", tiefe: 2 },
  { id: "0.0.1", latex: "+", sprechtext: "plus", tiefe: 2 },
  { id: "0.0.2", latex: "b", sprechtext: "b", tiefe: 2 },
  { id: "0.1", latex: "=", sprechtext: "gleich", tiefe: 1 },
  { id: "0.2", latex: "c", sprechtext: "c", tiefe: 1 },
];

const BRUCH: FormelTeil[] = [
  { id: "0", latex: String.raw`\frac{a}{b}`, sprechtext: "a durch b", tiefe: 0 },
  { id: "0.0", latex: "a", sprechtext: "a", tiefe: 1 },
  { id: "0.1", latex: "b", sprechtext: "b", tiefe: 1 },
];

describe("navigation helpers", () => {
  it("steps across siblings and respects boundaries", () => {
    expect(startTeilIndex([])).toBe(-1);
    expect(startTeilIndex([{ id: "0", latex: "x", sprechtext: "x", tiefe: 0 }])).toBe(0);
    expect(startTeilIndex(GLEICHUNG)).toBe(1);

    expect(vorigerTeil(GLEICHUNG, 1)).toBeNull();
    expect(naechsterTeil(GLEICHUNG, 1)).toBe(5);
    expect(naechsterTeil(GLEICHUNG, 5)).toBe(6);
    expect(naechsterTeil(GLEICHUNG, 6)).toBeNull();
    expect(vorigerTeil(GLEICHUNG, 6)).toBe(5);
    expect(vorigerTeil(GLEICHUNG, 5)).toBe(1);

    expect(geschwisterIndizes(GLEICHUNG, 1)).toEqual([1, 5, 6]);
    expect(geschwisterIndizes(GLEICHUNG, 3)).toEqual([2, 3, 4]);
    expect(geschwisterIndizes(BRUCH, 1)).toEqual([1, 2]);
    expect(geschwisterIndizes([], 0)).toEqual([]);
  });

  it("descends and ascends safely including out-of-bounds indices", () => {
    expect(hineinTeil(GLEICHUNG, 0)).toBe(1);
    expect(hineinTeil(GLEICHUNG, 1)).toBe(2);
    expect(hineinTeil(GLEICHUNG, 2)).toBeNull();
    expect(hinausTeil(GLEICHUNG, 2)).toBe(1);
    expect(hinausTeil(GLEICHUNG, 1)).toBe(0);
    expect(hinausTeil(GLEICHUNG, 0)).toBeNull();

    expect(naechsterTeil(GLEICHUNG, -1)).toBeNull();
    expect(naechsterTeil(GLEICHUNG, 99)).toBeNull();
    expect(vorigerTeil(GLEICHUNG, -1)).toBeNull();
    expect(vorigerTeil(GLEICHUNG, 99)).toBeNull();
    expect(hineinTeil(GLEICHUNG, 99)).toBeNull();
    expect(hinausTeil(GLEICHUNG, 99)).toBeNull();
  });
});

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

  it("keeps controlled idle rendering identical with zero IPC calls", async () => {
    await act(async () => root.render(<FormelNavigation quelle="$a + b = c$" aktiv={false} />));
    expect(invoke).not.toHaveBeenCalled();
    expect(host.querySelector(".formel-nav")).toBeNull();
    expect(host.querySelector(".formel-nav-oeffnen")).toBeNull();
    expect(host.querySelector(".katex")).not.toBeNull();
  });

  it("navigates equation pieces with buttons and keyboard, highlighting active part and speech", async () => {
    const onSchliessen = vi.fn();
    await act(async () =>
      root.render(<FormelNavigation quelle="$a + b = c$" aktiv={true} onSchliessen={onSchliessen} />),
    );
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

    // Home jumps to first sibling, ArrowDown enters `a + b` -> `a`, ArrowUp returns to `a + b`.
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })));
    expect(lesart()).toContain("1 / 3");
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    expect(lesart()).toContain("1 / 3");
    expect(aktivTeil()?.getAttribute("aria-label")).toBe("a");
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })));
    expect(aktivTeil()?.getAttribute("aria-label")).toBe("a plus b");

    // Escape closes navigation.
    await act(async () => nav.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("handles fractions, empty input, and IPC errors cleanly without breaking formula display", async () => {
    invoke.mockResolvedValueOnce(BRUCH);
    await act(async () => root.render(<FormelNavigation quelle={String.raw`\frac{a}{b}`} aktiv={true} />));
    const weiter = () => host.querySelector<HTMLButtonElement>('button[aria-label="Nächstes Glied"]')!;
    expect(host.querySelector(".formel-nav-lesart")?.textContent).toContain("1 / 2");
    await act(async () => weiter().click());
    expect(host.querySelector(".formel-nav-lesart")?.textContent).toContain("2 / 2");
    expect(weiter().disabled).toBe(true);

    // Empty string skips IPC and renders safely.
    invoke.mockClear();
    await act(async () => root.render(<FormelNavigation quelle="" aktiv={true} />));
    expect(invoke).not.toHaveBeenCalled();
    expect(host.querySelector(".formel-nav-aktiv")).toBeNull();

    // Invalid string returning empty pieces renders safely without crashing.
    invoke.mockResolvedValueOnce([]);
    await act(async () => root.render(<FormelNavigation quelle={String.raw`\frac{a`} aktiv={true} />));
    expect(host.querySelector(".formel-nav-aktiv")).toBeNull();

    invoke.mockRejectedValueOnce(new Error("ipc down"));
    await act(async () => root.render(<FormelNavigation quelle="$x + 1$" aktiv={true} />));
    expect(host.querySelector(".katex")).not.toBeNull();
  });

  it("leaves whiteboard formula tile unchanged when idle and opens/closes navigation on demand", async () => {
    const el: BrettLiegend = { art: "formel", id: "F1", x: 0, y: 0, formel: "$a + b = c$", wer: "tutor" };
    await act(async () => root.render(<Karte el={el} />));
    expect(invoke).not.toHaveBeenCalled();
    expect(host.querySelector(".formel-nav")).toBeNull();
    expect(host.querySelector(".brett-formel .katex")).not.toBeNull();

    const oeffnen = host.querySelector<HTMLButtonElement>(".formel-nav-oeffnen")!;
    expect(oeffnen).not.toBeNull();
    await act(async () => oeffnen.click());
    expect(host.querySelector(".formel-nav")).not.toBeNull();
    expect(host.querySelector(".formel-nav-aktiv")).not.toBeNull();

    const schliessen = host.querySelector<HTMLButtonElement>('button[aria-label="Teilnavigation schließen"]')!;
    await act(async () => schliessen.click());
    expect(host.querySelector(".formel-nav")).toBeNull();
    expect(document.activeElement).toBe(host.querySelector(".formel-nav-oeffnen"));
  });
});
