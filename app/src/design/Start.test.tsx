// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUF_MS, RING_MS, Start, WORT_MS } from "./Start";
import { HomeGruss, resetHomeGrussFuerTest } from "../tag/Home";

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
    resetHomeGrussFuerTest();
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

  it("VB1: delays the Home weekly greeting until the start animation has finished", async () => {
    function Szene() {
      const [laeuft, setLaeuft] = useState(true);
      return (
        <>
          <HomeGruss />
          {laeuft && <Start bereit onFertig={() => setLaeuft(false)} />}
        </>
      );
    }
    await act(async () => root.render(<Szene />));
    const text = () => box.querySelector(".home-gruss > span")!.textContent ?? "";
    const voll = box.querySelector(".home-gruss")!.getAttribute("aria-label")!;

    // While Start is still playing, the greeting has not started typing yet.
    await vor(WORT_MS);
    expect(text()).toBe("");
    await vor(RING_MS + AUF_MS - 1);
    expect(text()).toBe("");

    // Once Start finishes and unmounts, the greeting starts typing from character 0.
    await vor(1);
    expect(box.querySelector(".startbild")).toBeNull();
    await vor(45);
    expect(text()).toBe(voll.slice(0, 1));
    for (let i = 1; i < voll.length; i++) await vor(45);
    expect(text()).toBe(voll);
  });

  it("suppresses native scrollbars on portalled dialogs while the start animation is mounted", () => {
    const css = readFileSync("src/design/notizbuch.css", "utf8");
    const scrollbarBreite = css.match(/(:root:has\(\.startbild\)[^{}]+)\{\s*scrollbar-width:\s*none;\s*\}/);
    expect(scrollbarBreite).not.toBeNull();
    expect(scrollbarBreite![1]).toContain(":root:has(.startbild) .dialog-schleier,");
    expect(scrollbarBreite![1]).toContain(":root:has(.startbild) .dialog-schleier *");

    const webkitScrollbar = css.match(/(:root:has\(\.startbild\)[^{}]+)\{\s*display:\s*none;\s*\}/);
    expect(webkitScrollbar).not.toBeNull();
    expect(webkitScrollbar![1]).toContain(":root:has(.startbild) .dialog-schleier::-webkit-scrollbar,");
    expect(webkitScrollbar![1]).toContain(":root:has(.startbild) .dialog-schleier *::-webkit-scrollbar");

    expect(css).toMatch(/:root:has\(\.startbild\)\s+\.dialog\s*\{\s*resize:\s*none;\s*\}/);
  });
});
