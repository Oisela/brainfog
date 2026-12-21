import katex from "katex";
import { describe, expect, it } from "vitest";
import { MAKROS } from "./latex-makros";

function render(tex: string): string {
  return katex.renderToString(tex, {
    macros: { ...MAKROS },
    throwOnError: true,
    strict: false,
    trust: (ctx) => ctx.command === "\\htmlClass",
  });
}

describe("latex-makros (KaTeX physics shorthand)", () => {
  it("renders ordinary and higher-order derivatives, operator form, and mixed partials", () => {
    const dv = render("\\dv{f}{x}");
    expect(dv).toContain("mfrac");
    expect(dv).toContain("d");

    const dv2 = render("\\dv[2]{f}{x}");
    expect(dv2).toContain("2");

    // Operator form \dv{x} without numerator function
    const dvOp = render("\\dv{x}");
    expect(dvOp).toContain("mfrac");

    // Mixed partial \pdv{f}{x}{y}
    const pdvMixed = render("\\pdv{f}{x}{y}");
    expect(pdvMixed).toContain("∂");
    expect(pdvMixed).toContain("2");
    expect(pdvMixed).toContain("x");
    expect(pdvMixed).toContain("y");

    // \dv does not consume a third argument as mixed partial; it stays after the fraction.
    const dvMitText = render("\\dv{f}{x}{z}");
    expect(dvMitText).toContain("z");
  });

  it("preserves token boundaries so \\alpha followed by x does not fuse to \\alphax", () => {
    expect(() => render("\\dv{\\alpha x}{t}")).not.toThrow();
    expect(() => render("\\dv[\\alpha n]{f}{x}")).not.toThrow();
  });

  it("renders bra, ket, single- and two-argument braket, bold/italic vectors, abs, norm, and neu", () => {
    expect(render("\\bra{\\psi}")).toContain("⟨");
    expect(render("\\ket*{\\phi}")).toContain("⟩");

    const singleBraket = render("\\braket{\\psi}");
    expect(singleBraket).toContain("⟨");
    expect(singleBraket).toContain("⟩");

    const pairBraket = render("\\braket{a}{b}");
    expect(pairBraket).toContain("a");
    expect(pairBraket).toContain("b");

    // \vb upright vs \vb* bold italic (Greek)
    expect(render("\\vb{E}")).toContain("mathbf");
    expect(render("\\vb*{\\omega}")).toContain("boldsymbol");

    expect(render("\\abs*{x}")).toContain("∣");
    expect(render("\\norm{v}")).toContain("∥");
    expect(render("\\neu{Impuls}")).toContain('class="enclosing neu"');
  });
});
