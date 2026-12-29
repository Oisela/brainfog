import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The declarations of all top-level rules with exactly this selector, each up to its first nested rule. */
const regel = (css: string, selektor: string) =>
  css.replace(/\/\*[\s\S]*?\*\//g, "").split(`\n${selektor} {`).slice(1).map((r) => r.split(/[{}]/)[0]).join();

// Card 2989: pdf_viewer.css loads after our styles. On a dark system its bare `:root` won over ours,
// so its `.dialog` (light-dark()) was dark with dark text in the light scheme.
describe("Dialoge im hellen Schema trotz pdf_viewer.css", () => {
  const pdf = readFileSync("node_modules/pdfjs-dist/web/pdf_viewer.css", "utf8");
  const tokens = readFileSync("src/design/tokens.css", "utf8");

  it("pdf.js still follows the system and paints .dialog from its canvas color (else drop the guard)", () => {
    expect(regel(pdf, ":root")).toContain("color-scheme: light dark;");
    expect(regel(pdf, ".dialog")).toContain("--dialog-bg-color: var(--background-color-canvas,");
  });

  it.each([
    ["hell", "light"],
    ["dunkel", "dark"],
  ])("%s sets its color-scheme with more weight than a bare :root", (thema, schema) => {
    expect(regel(tokens, `:root[data-theme="${thema}"]`)).toContain(`color-scheme: ${schema};`);
  });

  it.each(["hell", "dunkel"])("the %s dialog takes the sheet of the chosen ground", (thema) => {
    expect(regel(tokens, `:root[data-theme="${thema}"]`)).toContain("--background-color-canvas: var(--sheet);");
  });
});
