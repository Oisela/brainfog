import { describe, expect, it } from "vitest";
import { FORMEL_CACHE_MAX, formelCache, renderFormel, renderMarkdown } from "./render";

const FEHLER = "katex-error";

describe("Formeln", () => {
  it("sets <= and >= as ≤ and ≥, like \\le and \\ge (KB3)", () => {
    for (const [f, z] of [["a <= b", "≤"], ["a >= b", "≥"], ["a \\leq b", "≤"]] as const) {
      const html = renderFormel(f, false);
      expect(html, f).toContain(z);
      expect(html, f).not.toContain("&lt;");
    }
  });

  it("sets <=> as the arrow both ways, not ≤ and > (KB4)", () => {
    const html = renderFormel("A <=> B", false);
    expect(html).toContain("⇔");
    expect(html).not.toContain("≤");
    expect(html).not.toContain("&gt;");
  });

  it("renders inline math", () => {
    const html = renderMarkdown("Die Masse $m = 1\\,\\mathrm{kg}$ hängt dran.");
    expect(html).toContain('class="katex"');
    expect(html).not.toContain("katex-display");
    expect(html).not.toContain(FEHLER);
  });

  it("renders $$ as a display block", () => {
    const html = renderMarkdown("Davor\n\n$$\nT = 2\\pi\\sqrt{m/D}\n$$\n\nDanach");
    expect(html).toContain("katex-display");
    expect(html).toContain("Davor");
    expect(html).toContain("Danach");
  });

  it("renders a one-line $$ block and $$ inside a paragraph", () => {
    expect(renderMarkdown("$$x^2$$")).toContain("katex-display");
    expect(renderMarkdown("Es gilt $$x^2$$ sofort.")).toContain("katex-display");
  });

  it("reads \\(...\\) and \\[...\\] as formulas only when latexKlammern is set, keeping escaped brackets in notes", () => {
    const notiz = renderMarkdown("Literatur \\[3\\] und \\[4\\], Hinweis \\(a\\).");
    expect(notiz).not.toContain('class="katex"');
    expect(notiz).not.toContain("katex-display");
    expect(notiz).toContain("[3]");
    const tutor = renderMarkdown("Inline \\(E = mc^2\\) und Block \\[F = ma\\].", { latexKlammern: true });
    expect(tutor).toContain('class="katex"');
    expect(tutor).toContain("katex-display");
    expect(tutor).not.toContain(FEHLER);
  });

  it("keeps underscores in formulas away from emphasis", () => {
    const html = renderMarkdown("$a_1 + b_2$ und *kursiv*");
    expect(html).not.toContain("<em>a");
    expect(html).toContain("<em>kursiv</em>");
  });

  it("keeps unclosed __, _, * or ~~ before inline math from breaking KaTeX (#1708)", () => {
    for (const quelle of [
      "__unclosed $\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx$",
      "_unclosed $\\int_{-\\infty}^{\\infty} f(x)\\,dx$",
      "*unclosed $a * b$",
      "~~unclosed $\\tilde{a} ~~ b$",
    ]) {
      const html = renderMarkdown(quelle);
      expect(html, quelle).toContain('class="katex"');
      expect(html, quelle).not.toContain(FEHLER);
      expect(html, quelle).not.toContain("<em>");
      expect(html, quelle).not.toContain("<del>");
    }
    const bold = renderMarkdown("__fett $\\int_{-\\infty}^{\\infty} dx$__");
    expect(bold).toContain("<strong>");
    expect(bold).toContain('class="katex"');
    const klammern = renderMarkdown("__unclosed \\(\\int_{-\\infty}^{\\infty} dx\\)", { latexKlammern: true });
    expect(klammern).toContain('class="katex"');
    expect(klammern).not.toContain("<em>");
  });

  it("treats $ in code spans and code blocks as text", () => {
    const span = renderMarkdown("Schreibe `$x$` und `$$y$$`.");
    expect(span).toContain("<code>$x$</code>");
    expect(span).not.toContain('class="katex"');
    const block = renderMarkdown("```python\nkosten = '$a$ und $b$'\n```");
    expect(block).toContain("$a$ und $b$");
    expect(block).not.toContain('class="katex"');
  });

  it("treats \\$ and prices as a dollar sign", () => {
    const html = renderMarkdown("Das kostet \\$5 und \\$6.");
    expect(html).toContain("$5 und $6");
    expect(html).not.toContain('class="katex"');
    expect(renderMarkdown("Preis $5 und $6")).not.toContain('class="katex"');
  });

  it("never throws on broken LaTeX and shows the source quietly", () => {
    for (const quelle of ["$\\frac{1}{$", "$\\unbekannt{x}$", "$$\\begin{foo}$$", "$\\dv{$"]) {
      const html = renderMarkdown(`Text ${quelle} Ende`);
      expect(html).toContain("Text");
      expect(html).toContain("Ende");
    }
    // Unknown commands and parse errors both show their source in the muted color.
    for (const quelle of ["$\\unbekannt{x}$", "$\\frac{1}{$", "$$\\begin{foo}$$"]) {
      const html = renderMarkdown(quelle);
      expect(html, quelle).toContain("var(--muted)");
    }
    expect(renderMarkdown("$\\unbekannt{x}$")).toContain("\\unbekannt");
  });
});

describe("Physik-Makros", () => {
  const faelle: Record<string, string> = {
    dv: "\\dv{f}{x}",
    dv2: "\\dv[2]{f}{x}",
    dvOperator: "\\dv{x} f",
    dvGriechisch: "\\dv[n]{\\psi}{\\alpha}",
    pdv: "\\pdv{f}{x}",
    pdv2: "\\pdv[2]{f}{x}",
    pdvGemischt: "\\pdv{f}{x}{y}",
    bra: "\\bra{\\psi}",
    ket: "\\ket{\\psi}",
    braket1: "\\braket{\\psi}",
    braket2: "\\braket{a}{b}",
    vb: "\\vb{F} = m\\vb{a}",
    vbStern: "\\vb*{\\omega}",
    dvOrdnungOperator: "\\dv[n]{x}",
    dvOrdnungMakro: "\\dv[\\alpha n]{f}{x}",
    absStern: "\\abs*{x}",
    normStern: "\\norm*{x}",
    ketStern: "\\ket*{\\psi}",
    braStern: "\\bra*{\\psi}",
    braketStern: "\\braket*{a}{b}",
    abs: "\\abs{x}",
    norm: "\\norm{\\vb{v}}",
    neu: "\\neu{x}",
  };
  for (const [name, tex] of Object.entries(faelle)) {
    it(`\\${name} renders without an error element`, () => {
      const html = renderMarkdown(`$${tex}$`);
      expect(html).toContain('class="katex"');
      expect(html).not.toContain(FEHLER);
    });
  }

  it("keeps the same structure as the hand-written fraction", () => {
    const mathml = (s: string) =>
      (renderMarkdown(`$${s}$`).match(/<math.*?<\/math>/s)?.[0] ?? "").replace(
        /<annotation.*?<\/annotation>/s,
        "",
      );
    expect(mathml("\\dv{f}{x}")).toBe(mathml("\\frac{\\mathrm{d}{f}}{\\mathrm{d}{x}}"));
    expect(mathml("\\dv[2]{f}{x}")).toBe(mathml("\\frac{\\mathrm{d}^{2}{f}}{\\mathrm{d}{x}^{2}}"));
    expect(mathml("\\pdv[2]{f}{x}")).toBe(mathml("\\frac{\\partial^{2}{f}}{\\partial{x}^{2}}"));
    expect(mathml("\\braket{a}{b}")).toBe(
      mathml("\\left\\langle a\\middle|b\\right\\rangle"),
    );
    expect(mathml("\\braket{a}")).toBe(mathml("\\left\\langle a\\middle|a\\right\\rangle"));
    expect(mathml("\\dv{x} f")).toBe(mathml("\\frac{\\mathrm{d}{}}{\\mathrm{d}{x}} f"));
    // A control word in the order must stay separated from the next letter.
    expect(mathml("\\dv[\\alpha n]{f}{x}")).toBe(
      mathml("\\frac{\\mathrm{d}^{\\alpha n}{f}}{\\mathrm{d}{x}^{\\alpha n}}"),
    );
  });

  it("treats starred forms like the plain ones (except \\vb)", () => {
    const mathml = (s: string) =>
      (renderMarkdown(`$${s}$`).match(/<math.*?<\/math>/s)?.[0] ?? "").replace(
        /<annotation.*?<\/annotation>/s,
        "",
      );
    for (const name of ["abs", "norm", "bra", "ket"]) {
      expect(mathml(`\\${name}*{\\psi}`), name).toBe(mathml(`\\${name}{\\psi}`));
    }
    expect(mathml("\\braket*{a}{b}")).toBe(mathml("\\braket{a}{b}"));
    expect(mathml("\\braket*{a}")).toBe(mathml("\\braket{a}"));
  });

  it("makes \\vb upright bold and \\vb* bold italic", () => {
    const mathml = (s: string) =>
      (renderMarkdown(`$${s}$`).match(/<math.*?<\/math>/s)?.[0] ?? "").replace(
        /<annotation.*?<\/annotation>/s,
        "",
      );
    expect(mathml("\\vb{a}")).toBe(mathml("\\mathbf{a}"));
    expect(mathml("\\vb*{a}")).toBe(mathml("\\boldsymbol{a}"));
    expect(mathml("\\vb{a}")).not.toBe(mathml("\\vb*{a}"));
  });

  it("renders \\braket{a}{b} with the bar between a and b", () => {
    const html = renderMarkdown("$\\braket{a}{b}$");
    expect(html).toContain("⟨");
    expect(html).toContain("⟩");
  });
});

describe("Dollarzeichen und offene Formeln", () => {
  it("does not read $a$b$ as one formula", () => {
    const html = renderMarkdown("$a$b$");
    expect(html.match(/class="katex"/g)).toHaveLength(1);
    expect(html).toContain("b$");
  });

  it("treats $5-$10 as text", () => {
    const html = renderMarkdown("Von $5-$10 Euro");
    expect(html).not.toContain('class="katex"');
    expect(html).toContain("$5-$10");
  });

  it("leaves an unclosed $$ as text without throwing", () => {
    for (const text of ["$$x^2", "Davor\n\n$$\nx^2\n\nDanach", "$$"]) {
      const html = renderMarkdown(text);
      expect(html, text).not.toContain('class="katex"');
      expect(html, text).toContain("$$");
    }
  });
});

describe("Formel-Cache", () => {
  it("returns identical output and renders a formula only once", () => {
    formelCache.clear();
    const a = renderMarkdown("$x^{17}$ und $x^{17}$");
    expect(formelCache.size).toBe(1);
    expect(renderMarkdown("$x^{17}$ und $x^{17}$")).toBe(a);
    expect(formelCache.size).toBe(1);
  });

  it("keeps inline and display versions apart", () => {
    formelCache.clear();
    renderMarkdown("$x^{18}$ und $$x^{18}$$");
    expect(formelCache.size).toBe(2);
  });

  it("stays below its limit", () => {
    formelCache.clear();
    const viele = Array.from({ length: FORMEL_CACHE_MAX + 20 }, (_, i) => `$a_{${i}}$`).join(" ");
    renderMarkdown(viele);
    expect(formelCache.size).toBe(FORMEL_CACHE_MAX);
  });
});

describe("Sicherheit", () => {
  it("escapes raw HTML", () => {
    const html = renderMarkdown('<script>alert(1)</script> und <b onclick="x()">fett</b>');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<b ");
    expect(html).toContain("&lt;script&gt;");
  });

  it("escapes raw HTML blocks too", () => {
    const html = renderMarkdown('<div onclick="x()">\nhallo\n</div>');
    expect(html).not.toContain("<div");
    expect(html).toContain("&lt;div");
  });

  it("only runs \\htmlClass with the class neu", () => {
    const ok = renderMarkdown("$\\htmlClass{neu}{x}$");
    expect(ok).toMatch(/class="[^"]*\bneu\b/);
    const fremd = renderMarkdown("$\\htmlClass{boese}{x}$");
    expect(fremd).not.toMatch(/class="[^"]*\bboese\b/);
    expect(fremd).not.toContain("<a ");
  });

  it("trusts term marks t-… on board lines only, and nothing on board text", () => {
    expect(renderFormel("\\htmlClass{t-n2}{n_2}", false, "marken")).toMatch(/class="[^"]*\bt-n2\b/);
    expect(renderFormel("\\htmlClass{neu}{x}", false, "marken")).not.toMatch(/class="[^"]*\bneu\b/);
    expect(renderFormel("\\htmlClass{t-N}{x}", false, "marken")).not.toMatch(/class="[^"]*\bt-N\b/);
    expect(renderFormel("\\htmlClass{t-n}{x}", false)).not.toMatch(/class="[^"]*\bt-n\b/);
    expect(renderFormel("\\htmlClass{neu}{x}", false, "keins")).not.toMatch(/class="[^"]*\bneu\b/);
  });

  it("never prints raw \\htmlClass macros when untrusted classes appear in lesson formulas (#1927)", () => {
    for (const [tex, vertrauen] of [
      ["\\htmlClass{t-a}{x^2} + 1", "keins"],
      ["\\htmlClass{t-a}{\\frac{1}{2}}", "neu"],
      ["\\htmlClass{neu}{E = mc^2}", "keins"],
      ["\\htmlClass{boese}{\\alpha + \\beta}", "neu"],
    ] as const) {
      const html = renderFormel(tex, false, vertrauen);
      expect(html, `${tex} (${vertrauen})`).not.toContain("\\htmlClass");
      expect(html, `${tex} (${vertrauen})`).not.toContain("katex-error");
      expect(html, `${tex} (${vertrauen})`).toContain('class="katex"');
    }
  });

  it("renders \\neu without raw \\htmlClass when class neu is untrusted while keeping its argument (#1927)", () => {
    for (const vertrauen of ["keins", "marken"] as const) {
      const html = renderFormel("r\\neu{L}", false, vertrauen);
      expect(html, vertrauen).not.toContain("\\htmlClass");
      expect(html, vertrauen).not.toContain("katex-error");
      expect(html, vertrauen).not.toMatch(/class="[^"]*\bneu\b/);
      expect(html, vertrauen).toContain("<mi>L</mi>");
    }
    const normal = renderFormel("r\\neu{L}", false, "neu");
    expect(normal).not.toContain("\\htmlClass");
    expect(normal).not.toContain("katex-error");
    expect(normal).toMatch(/class="[^"]*\bneu\b/);
    expect(normal).toContain("<mi>L</mi>");
  });

  it("keeps TeX grouping when unwrapping untrusted \\htmlClass or \\neu in exponents (#1927)", () => {
    const mathml = (html: string) =>
      (html.match(/<math.*?<\/math>/s)?.[0] ?? "").replace(/<annotation.*?<\/annotation>/s, "");
    const erwartet = mathml(renderFormel("x^{12}", false, "keins"));
    expect(erwartet).toContain("<msup><mi>x</mi><mn>12</mn></msup>");
    expect(mathml(renderFormel("x^\\htmlClass{fremd}{12}", false, "keins"))).toBe(erwartet);
    expect(mathml(renderFormel("x^\\htmlClass{fremd}{12}", false, "neu"))).toBe(erwartet);
    expect(mathml(renderFormel("x^\\neu{12}", false, "keins"))).toBe(erwartet);
  });

  it("does not run \\href, \\url, \\htmlStyle, \\htmlId or \\htmlData", () => {
    for (const tex of [
      "\\href{https://example.org}{x}",
      "\\url{https://example.org}",
      "\\htmlStyle{color:red}{x}",
      "\\htmlId{a}{x}",
      "\\htmlData{k=v}{x}",
      "\\includegraphics{a.png}",
    ]) {
      const html = renderMarkdown(`$${tex}$`);
      expect(html, tex).not.toContain("<a ");
      expect(html, tex).not.toContain('href="https://example.org"');
      expect(html, tex).not.toContain("<img");
      expect(html, tex).not.toContain('style="color:red"');
      expect(html, tex).not.toContain('id="a"');
      expect(html, tex).not.toContain("data-k");
    }
  });

  it("does not emit javascript: links or images", () => {
    const html = renderMarkdown("[x](javascript:alert(1)) ![alt](http://example.org/a.png)");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("<img");
  });
});

describe("Links", () => {
  it("makes [[id|Titel]] a clickable element with data-id", () => {
    const html = renderMarkdown("Siehe [[01ABC|Kreisfrequenz]] dazu.");
    expect(html).toContain('data-id="01ABC"');
    expect(html).toContain(">Kreisfrequenz</a>");
  });

  it("reads a link with slug or path as the same target", () => {
    const id = "01M61H2CXWNDKDPCMWBTHB7E1W";
    for (const form of [`${id}-bloch-theorem`, `notizen/mechanik/${id}-bloch`, id]) {
      const html = renderMarkdown(`[[${form}|Bloch]]`);
      expect(html).toContain(`data-id="${id}"`);
      expect(html).toContain(">Bloch</a>");
    }
    expect(renderMarkdown(`[[${id}-bloch]]`, { titelVon: (i) => (i === id ? "Bloch" : undefined) })).toContain(
      ">Bloch</a>",
    );
  });

  it("keeps the text of a link that names no object", () => {
    expect(renderMarkdown("[[Bloch-Theorem|x]]")).toContain('data-id="Bloch-Theorem"');
  });

  it("shows the id for [[id]] and uses titelVon when given", () => {
    expect(renderMarkdown("[[01ABC]]")).toContain(">01ABC</a>");
    expect(renderMarkdown("[[01ABC]]", { titelVon: () => "Schwingung" })).toContain(
      ">Schwingung</a>",
    );
  });

  it("escapes ids and titles", () => {
    const html = renderMarkdown('[[a"b|<i>x</i>]]');
    expect(html).not.toContain("<i>");
    expect(html).toContain("&quot;");
  });

  it("does not turn [[id]] into a link inside code", () => {
    expect(renderMarkdown("`[[01ABC|x]]`")).not.toContain("data-id");
  });

  it("opens web links without navigating the webview", () => {
    const html = renderMarkdown("[Doku](https://example.org/x)");
    // The url is only in data-extern: a real href would let "Open Link" in the
    // context menu navigate the webview away.
    expect(html).toContain('data-extern="https://example.org/x"');
    expect(html).toContain('href="#"');
    expect(html).not.toContain('href="https');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("target=");
  });

  it("keeps the text of non-web links but drops the link", () => {
    const html = renderMarkdown("[lokal](datei.md) und [anker](#x)");
    expect(html).not.toContain("<a ");
    expect(html).toContain("lokal");
  });
});

describe("Neue Terme", () => {
  it("turns ==Begriff== into mark.neu", () => {
    expect(renderMarkdown("Das ist die ==Kreisfrequenz== der Feder.")).toContain(
      '<mark class="neu">Kreisfrequenz</mark>',
    );
  });

  it("allows formulas inside ==…==", () => {
    const html = renderMarkdown("==Die Größe $\\omega$==");
    expect(html).toContain('<mark class="neu">');
    expect(html).toContain('class="katex"');
  });

  it("leaves a == b alone", () => {
    expect(renderMarkdown("a == b und c == d")).not.toContain("<mark");
  });

  it("highlights \\neu{…} in formulas", () => {
    const html = renderMarkdown("$E = \\neu{\\hbar\\omega}$");
    expect(html).toMatch(/class="[^"]*\bneu\b/);
    expect(html).not.toContain(FEHLER);
  });
});

describe("Markdown allgemein", () => {
  it("renders headings, lists, emphasis and tables", () => {
    const html = renderMarkdown("## Titel\n\n- a\n- b\n\n**fett** *kursiv*\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(html).toContain("<h2>Titel</h2>");
    expect(html).toContain("<li>a</li>");
    expect(html).toContain("<strong>fett</strong>");
    expect(html).toContain("<table>");
  });

  it("renders math in lists and block quotes", () => {
    const html = renderMarkdown("- Wert $x^2$\n\n> Zitat $y$");
    expect(html.match(/class="katex"/g)).toHaveLength(2);
  });

  it("returns an empty string for empty text", () => {
    expect(renderMarkdown("")).toBe("");
  });
});
