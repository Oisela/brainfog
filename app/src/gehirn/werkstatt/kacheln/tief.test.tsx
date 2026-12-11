import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { mitIndex } from "./tief";

describe("mitIndex", () => {
  it("leaves text without an index untouched", () => {
    expect(mitIndex("Lot")).toBe("Lot");
  });

  it("draws the index as a lowered tspan and returns to the baseline", () => {
    const html = renderToStaticMarkup(<text>{mitIndex("θ_t = 30°")}</text>);
    expect(html).toBe('<text>θ<tspan dy="0.3em" font-size="72%">t</tspan><tspan dy="-0.216em"> = 30°</tspan></text>');
  });

  it("handles several indices in one label", () => {
    const html = renderToStaticMarkup(<text>{mitIndex("E_p² + E_s² = E²")}</text>);
    expect(html).not.toContain("_");
    expect(html.match(/<tspan dy="0\.3em"/g)).toHaveLength(2);
  });

  it("uses sub outside of an SVG", () => {
    expect(renderToStaticMarkup(<span>{mitIndex("R_p = 0 ✓", "html")}</span>)).toBe("<span>R<sub>p</sub> = 0 ✓</span>");
  });
});
