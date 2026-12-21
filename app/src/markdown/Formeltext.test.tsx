import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Formeltext } from "./Formeltext";

describe("Formeltext", () => {
  it("keeps plain text escaped and renders inline $...$ formulas with KaTeX", () => {
    const html = renderToStaticMarkup(<Formeltext text="Kraft $F = m a$ & <skript>" />);
    expect(html).toContain("Kraft ");
    expect(html).toContain('class="katex"');
    expect(html).toContain("&amp; &lt;skript&gt;");
    expect(html).not.toContain("<skript>");
  });

  it("renders malformed LaTeX safely without throwing and forwards vertrauen", () => {
    const kaputt = renderToStaticMarkup(<Formeltext text={"Bruch $\\frac{1$"} />);
    expect(kaputt).toContain("Bruch ");
    expect(kaputt).toContain("katex-error");

    const neu = renderToStaticMarkup(<Formeltext text={"$\\neu{Impuls}$"} vertrauen="neu" />);
    expect(neu).toContain('class="enclosing neu"');

    const keins = renderToStaticMarkup(<Formeltext text={"$\\neu{Impuls}$"} vertrauen="keins" />);
    expect(keins).toContain('class="katex"');
    expect(keins).not.toContain('class="enclosing neu"');
  });
});
