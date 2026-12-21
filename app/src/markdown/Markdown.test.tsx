// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "./Markdown";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Markdown", () => {
  it("shows titles from titelVon, also with a titelStand", () => {
    const titel: Record<string, string> = { "thema-a": "Erster Hauptsatz" };
    const html = renderToString(
      <Markdown text="Siehe [[thema-a]]." titelVon={(id) => titel[id]} titelStand={1} />,
    );
    expect(html).toContain("Erster Hauptsatz");
  });

  describe("code block copy button", () => {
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

    it("copies the code block text, shows brief confirmation and resets", async () => {
      const writeText = vi.fn(async () => {});
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

      await act(async () => {
        root.render(<Markdown text={"```python\nprint(42)\n```"} />);
      });

      const knopf = box.querySelector<HTMLButtonElement>("button.code-kopieren");
      expect(knopf).not.toBeNull();
      expect(knopf?.getAttribute("aria-label")).toBe("Code kopieren");
      expect(knopf?.getAttribute("title")).toBe("Code kopieren");

      await act(async () => {
        knopf!.click();
      });

      expect(writeText).toHaveBeenCalledWith("print(42)");
      expect(knopf?.dataset.kopiert).toBe("ja");
      expect(knopf?.getAttribute("aria-label")).toBe("Kopiert");
      expect(knopf?.getAttribute("title")).toBe("Kopiert");

      await act(async () => {
        vi.advanceTimersByTime(1600);
      });

      expect(knopf?.dataset.kopiert).toBeUndefined();
      expect(knopf?.getAttribute("aria-label")).toBe("Code kopieren");
    });

    it("handles a rejected clipboard API without throwing", async () => {
      const writeText = vi.fn(async () => {
        throw new Error("denied");
      });
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

      await act(async () => {
        root.render(<Markdown text={"```\na + b\n```"} />);
      });

      const knopf = box.querySelector<HTMLButtonElement>("button.code-kopieren");
      expect(knopf).not.toBeNull();

      await act(async () => {
        knopf!.click();
      });

      expect(writeText).toHaveBeenCalledWith("a + b");
      expect(knopf?.dataset.kopiert).toBeUndefined();
      expect(knopf?.getAttribute("aria-label")).toBe("Code kopieren");
    });

    it("reserves right padding outside scrolling pre so long lines do not pass behind the copy button", async () => {
      const stil = document.createElement("style");
      stil.textContent =
        readFileSync("src/design/tokens.css", "utf8") + "\n" + readFileSync("src/markdown/markdown.css", "utf8");
      document.head.appendChild(stil);
      try {
        await act(async () => {
          root.render(<Markdown text={"```text\n" + "x".repeat(200) + "\n```"} />);
        });
        const block = box.querySelector<HTMLElement>(".code-block");
        const pre = box.querySelector<HTMLElement>(".code-block pre");
        expect(block).not.toBeNull();
        expect(pre).not.toBeNull();
        // happy-dom substitutes custom properties without evaluating calc().
        expect(getComputedStyle(block!).paddingRight).toBe("calc(28px + 2 * 8px)");
        expect(getComputedStyle(pre!).paddingRight).toBe("8px");
        expect(getComputedStyle(block!).borderTopStyle).toBe("solid");
        expect(getComputedStyle(pre!).borderTopStyle).toBe("none");
        expect(getComputedStyle(pre!).overflowX).toBe("auto");
      } finally {
        stil.remove();
      }
    });
  });
});
