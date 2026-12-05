import { jsx as _jsx } from "react/jsx-runtime";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { Markdown } from "./Markdown";
describe("Markdown", () => {
    it("shows titles from titelVon, also with a titelStand", () => {
        const titel = { "thema-a": "Erster Hauptsatz" };
        const html = renderToString(_jsx(Markdown, { text: "Siehe [[thema-a]].", titelVon: (id) => titel[id], titelStand: 1 }));
        expect(html).toContain("Erster Hauptsatz");
    });
});
