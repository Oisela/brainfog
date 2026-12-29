// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as renderMod from "../markdown/render";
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

describe("TutorAntwort Memoisierung und Streaming", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => {
      root.unmount();
    });
    box.remove();
  });

  it("does not re-run trenneWerkzeuge or renderMarkdown for 20 unchanged historical TutorAntwort items", async () => {
    const historie = Array.from({ length: 20 }, (_, i) => `Antwort ${i}\n\nMit $x_${i}$.`);

    function Verlauf({ live, streaming, tick }: { live: string; streaming: boolean; tick: number }) {
      return (
        <div data-tick={tick}>
          {historie.map((text, i) => (
            <TutorAntwort key={i} text={text} />
          ))}
          <TutorAntwort text={live} streaming={streaming} />
        </div>
      );
    }

    await act(async () => {
      root.render(<Verlauf live="Start" streaming tick={0} />);
    });

    const renderSpy = vi.spyOn(renderMod, "renderMarkdown");
    const splitSpy = vi.spyOn(String.prototype, "split");
    const zeilenSplits = () => splitSpy.mock.calls.filter(([sep]) => (sep as unknown) === "\n").length;

    // Parent re-renders with identical props on all 20 historical items and identical live text.
    await act(async () => {
      root.render(<Verlauf live="Start" streaming tick={1} />);
    });
    expect(renderSpy).toHaveBeenCalledTimes(0);
    expect(zeilenSplits()).toBe(0);

    // Only the streaming item changes: 1 renderMarkdown (with streaming: true), 0 for historical items.
    await act(async () => {
      root.render(<Verlauf live="Start weiter" streaming tick={2} />);
    });
    expect(renderSpy).toHaveBeenCalledTimes(1);
    expect(renderSpy.mock.calls[0][1]?.streaming).toBe(true);
    expect(zeilenSplits()).toBe(1);

    // Finishing the stream keeps text memoized (0 trenneWerkzeuge splits) while caching the final block.
    renderSpy.mockClear();
    splitSpy.mockClear();
    await act(async () => {
      root.render(<Verlauf live="Start weiter" streaming={false} tick={3} />);
    });
    expect(renderSpy).toHaveBeenCalledTimes(1);
    expect(renderSpy.mock.calls[0][1]?.streaming).toBe(false);
    expect(zeilenSplits()).toBe(0);
  });
});

