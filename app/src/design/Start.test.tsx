// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUF_MS, RING_MS, Start, WORT_MS } from "./Start";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Start (start animation, 0.8.20 A1)", () => {
  let box: HTMLDivElement;
  let root: Root;
  const fertig = vi.fn();
  const bild = () => box.querySelector<HTMLElement>(".startbild")!;
  const vor = (ms: number) => act(async () => vi.advanceTimersByTime(ms));
  const zeige = (bereit: boolean) => act(async () => root.render(<Start bereit={bereit} onFertig={fertig} />));

  beforeEach(() => {
    vi.useFakeTimers();
    fertig.mockClear();
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.useRealTimers();
  });

  it("is decoration above the app: hidden from a screen reader, eight letters, the i without its dot", async () => {
    await zeige(false);
    expect(bild().getAttribute("aria-hidden")).toBe("true");
    const buchstaben = [...bild().querySelectorAll(".startbild-wort b > span")];
    expect(buchstaben.map((b) => b.textContent).join("")).toBe("Braınfog");
    expect(buchstaben.filter((b) => b.classList.contains("licht"))).toHaveLength(1);
    expect(bild().querySelectorAll(".startbild-nebel")).toHaveLength(6);
  });

  it("keeps the word standing while the app loads, and draws the ring only at the very end", async () => {
    await zeige(false);
    await vor(WORT_MS + 5000);
    expect(bild().classList.contains("oeffnet")).toBe(false);
    expect(fertig).not.toHaveBeenCalled();
    await zeige(true);
    expect(bild().classList.contains("oeffnet")).toBe(true);
    await vor(RING_MS + AUF_MS - 1);
    expect(fertig).not.toHaveBeenCalled();
    await vor(1);
    expect(fertig).toHaveBeenCalledTimes(1);
  });

  it("plays the word to its end even when the app is ready at once", async () => {
    await zeige(true);
    await vor(WORT_MS - 1);
    expect(bild().classList.contains("oeffnet")).toBe(false);
    await vor(1);
    expect(bild().classList.contains("oeffnet")).toBe(true);
    await vor(RING_MS + AUF_MS);
    expect(fertig).toHaveBeenCalledTimes(1);
  });

  it("is skipped by a click or any key", async () => {
    await zeige(false);
    await act(async () => bild().click());
    expect(fertig).toHaveBeenCalledTimes(1);
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })));
    expect(fertig).toHaveBeenCalledTimes(2);
  });
});
