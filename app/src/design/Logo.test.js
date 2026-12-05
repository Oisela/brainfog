import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { Logo } from "./Logo";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
it("names itself Brainfog, with a dotless i so the dot can be the light", async () => {
    const box = document.createElement("div");
    const root = createRoot(box);
    await act(async () => root.render(_jsx(Logo, {})));
    const logo = box.querySelector(".logo");
    expect(logo.getAttribute("role")).toBe("img");
    expect(logo.getAttribute("aria-label")).toBe("Brainfog");
    // What is drawn is hidden from a screen reader: it would read the dotless i as another letter.
    expect(logo.firstElementChild.getAttribute("aria-hidden")).toBe("true");
    expect(logo.textContent).toBe("Braınfog");
    expect(logo.querySelector(".licht").textContent).toBe("ı");
    act(() => root.unmount());
});
it("lets the light breathe softly as in the draft, by opacity alone", () => {
    const css = readFileSync("src/design/notizbuch.css", "utf8");
    expect(css).toMatch(/\.licht::after \{[^}]*animation: licht-sanft [\d.]+s ease-in-out infinite alternate;/);
    expect(css).toMatch(/@keyframes licht-sanft \{\s*to \{\s*opacity: [\d.]+;\s*\}\s*\}/);
});
