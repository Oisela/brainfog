// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { Text } from "./karten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const zeige = async (text: string) => {
  const el = document.createElement("div");
  await act(async () => createRoot(el).render(<Text text={text} />));
  return el;
};

describe("Markdown emphasis in model text (T6o, test 7. 12.)", () => {
  it("sets **fett** and *kursiv*, never with stars, also beside a formula", async () => {
    const el = await zeige("Was gilt **nicht** für $n = 0$, und *warum*?");
    expect(el.textContent).not.toContain("*");
    expect(el.querySelector("strong")?.textContent).toBe("nicht");
    expect(el.querySelector("em")?.textContent).toBe("warum");
    expect(el.querySelector(".katex")).not.toBeNull();
  });

  it("leaves a product, a lone star and plain text as they are", async () => {
    expect((await zeige("2*3*4 und a * b")).innerHTML).toBe("2*3*4 und a * b");
    expect((await zeige("Ohne Betonung.")).innerHTML).toBe("Ohne Betonung.");
  });
});
