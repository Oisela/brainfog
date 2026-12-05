import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { TestvaultRahmen } from "./TestvaultRahmen";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
function zeige(test) {
    const el = document.createElement("div");
    act(() => createRoot(el).render(_jsx(TestvaultRahmen, { test: test, children: _jsx("p", { children: "Inhalt" }) })));
    return el;
}
describe("TestvaultRahmen", () => {
    it("zeigt den Streifen im Test-Vault über dem Inhalt", () => {
        const el = zeige(true);
        expect(el.querySelector('[role="note"]')?.textContent).toBe("Test-Vault – hier wird nichts Echtes gespeichert");
        expect(el.textContent).toContain("Inhalt");
    });
    it("lässt einen echten Vault unverändert", () => {
        const el = zeige(false);
        expect(el.innerHTML).toBe("<p>Inhalt</p>");
    });
});
