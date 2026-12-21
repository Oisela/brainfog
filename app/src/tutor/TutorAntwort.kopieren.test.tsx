// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TutorAntwort } from "./TutorAntwort";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TutorAntwort Kopier-Knopf", () => {
  let box: HTMLDivElement;
  let root: Root;
  let originalClipboard: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    box.remove();
    if (originalClipboard) {
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
    vi.useRealTimers();
  });

  it("copies the clean answer text, shows brief confirmation and resets", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    await act(async () => {
      root.render(
        <TutorAntwort text={"*Werkzeug: `lies`*\n\nDie Kraft ist $F = ma$."} />,
      );
    });

    const knopf = box.querySelector<HTMLButtonElement>('button[aria-label="Antwort kopieren"]');
    expect(knopf).not.toBeNull();
    expect(knopf?.getAttribute("title")).toBe("Antwort kopieren");

    await act(async () => {
      knopf!.click();
    });

    expect(writeText).toHaveBeenCalledWith("Die Kraft ist $F = ma$.");
    expect(knopf?.dataset.kopiert).toBe("ja");
    expect(knopf?.getAttribute("aria-label")).toBe("Kopiert");
    expect(knopf?.getAttribute("title")).toBe("Kopiert");
    expect(knopf?.textContent).toContain("Kopiert");

    await act(async () => {
      vi.advanceTimersByTime(1600);
    });

    expect(knopf?.dataset.kopiert).toBeUndefined();
    expect(knopf?.getAttribute("aria-label")).toBe("Antwort kopieren");
  });

  it("handles a rejected clipboard API without throwing", async () => {
    const writeText = vi.fn(async () => {
      throw new Error("denied");
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    await act(async () => {
      root.render(<TutorAntwort text="Kurze Antwort." />);
    });

    const knopf = box.querySelector<HTMLButtonElement>('button[aria-label="Antwort kopieren"]');
    expect(knopf).not.toBeNull();

    await act(async () => {
      knopf!.click();
    });

    expect(writeText).toHaveBeenCalledWith("Kurze Antwort.");
    expect(knopf?.dataset.kopiert).toBeUndefined();
    expect(knopf?.getAttribute("aria-label")).toBe("Antwort kopieren");
  });

  it("handles a missing clipboard API without throwing", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });

    await act(async () => {
      root.render(<TutorAntwort text="Noch eine Antwort." />);
    });

    const knopf = box.querySelector<HTMLButtonElement>('button[aria-label="Antwort kopieren"]');
    expect(knopf).not.toBeNull();

    await act(async () => {
      knopf!.click();
    });

    expect(knopf?.dataset.kopiert).toBeUndefined();
  });
});
