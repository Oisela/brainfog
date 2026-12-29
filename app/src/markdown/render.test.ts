import katex from "katex";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL_LEKTION } from "./beispiel";
import {
  BLOCK_CACHE_MAX,
  blockCache,
  erstelleMarked,
  FORMEL_CACHE_MAX,
  formelCache,
  formelFehler,
  formelFehlerCache,
  makrosHash,
  renderFormel,
  renderMarkdown,
  TEXT_MAX,
  ZEILE_MAX,
} from "./render";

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
  afterEach(() => {
    vi.restoreAllMocks();
    blockCache.clear();
    formelCache.clear();
    formelFehlerCache.clear();
  });

  it("returns identical output and calls katex.renderToString only once on cache hit", () => {
    formelCache.clear();
    const spy = vi.spyOn(katex, "renderToString");
    const a = renderMarkdown("$x^{17}$ und $x^{17}$");
    expect(formelCache.size).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(renderMarkdown("$x^{17}$ und $x^{17}$")).toBe(a);
    expect(formelCache.size).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("keeps inline and display versions apart and caches both", () => {
    formelCache.clear();
    const spy = vi.spyOn(katex, "renderToString");
    const inline = renderFormel("x^{18}", false);
    const display = renderFormel("x^{18}", true);
    expect(inline).not.toContain("katex-display");
    expect(display).toContain("katex-display");
    expect(formelCache.size).toBe(2);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(renderFormel("x^{18}", false)).toBe(inline);
    expect(renderFormel("x^{18}", true)).toBe(display);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("evicts the least recently used entry and keeps entries refreshed on hit", () => {
    formelCache.clear();
    const spy = vi.spyOn(katex, "renderToString").mockImplementation((tex) => `<span class="katex">${tex}</span>`);
    for (let i = 0; i < FORMEL_CACHE_MAX; i++) {
      renderFormel(`a_{${i}}`, false);
    }
    expect(formelCache.size).toBe(FORMEL_CACHE_MAX);
    expect(spy).toHaveBeenCalledTimes(FORMEL_CACHE_MAX);

    // Hit on the oldest entry refreshes it; a_{1} becomes the LRU entry.
    renderFormel("a_{0}", false);
    expect(spy).toHaveBeenCalledTimes(FORMEL_CACHE_MAX);

    // Inserting one more evicts a_{1}, not a_{0}.
    renderFormel("a_{extra}", false);
    expect(formelCache.size).toBe(FORMEL_CACHE_MAX);
    expect(spy).toHaveBeenCalledTimes(FORMEL_CACHE_MAX + 1);

    // a_{0} is still cached, while a_{1} must be rendered again.
    renderFormel("a_{0}", false);
    expect(spy).toHaveBeenCalledTimes(FORMEL_CACHE_MAX + 1);
    renderFormel("a_{1}", false);
    expect(spy).toHaveBeenCalledTimes(FORMEL_CACHE_MAX + 2);
  });

  it("separates cache entries by macro hash regardless of key order and without mutating input", () => {
    formelCache.clear();
    const spy = vi.spyOn(katex, "renderToString");
    const m1 = { "\\foo": "x", "\\bar": "y" };
    const m1Reordered = { "\\bar": "y", "\\foo": "x" };
    const m2 = { "\\foo": "z", "\\bar": "y" };

    expect(makrosHash(m1)).toBe(makrosHash(m1Reordered));
    expect(makrosHash(m1)).not.toBe(makrosHash(m2));
    expect(makrosHash({})).toBe("");

    const out1 = renderFormel("\\foo + \\bar", false, "keins", m1);
    const out1Again = renderFormel("\\foo + \\bar", false, "keins", m1Reordered);
    const out2 = renderFormel("\\foo + \\bar", false, "keins", m2);

    expect(out1Again).toBe(out1);
    expect(out2).not.toBe(out1);
    expect(spy).toHaveBeenCalledTimes(2);

    // KaTeX \def inside a formula must not mutate the caller's macro object.
    renderFormel("\\def\\lokal{42}\\lokal + \\foo", false, "keins", m1);
    expect(m1).toEqual({ "\\foo": "x", "\\bar": "y" });
  });

  it("handles invalid or circular macro objects safely without throwing", () => {
    formelCache.clear();
    const zyklisch: Record<string, unknown> = { "\\foo": "x" };
    zyklisch.self = zyklisch;
    expect(() => makrosHash(null as unknown as Record<string, unknown>)).not.toThrow();
    expect(() => makrosHash(zyklisch)).not.toThrow();
    const html = renderFormel("\\foo", false, "keins", zyklisch);
    expect(html).toContain('class="katex"');
    expect(html).not.toContain(FEHLER);
  });

  it("keeps trust: false for keins and escapes error fallbacks safely", () => {
    formelCache.clear();
    const spy = vi.spyOn(katex, "renderToString");
    const untrusted = renderFormel("\\htmlClass{neu}{x}", false, "keins", { "\\x": "\\htmlClass{neu}{#1}" });
    expect(untrusted).not.toMatch(/class="[^"]*\bneu\b/);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][1]?.trust).toBe(false);

    spy.mockImplementationOnce(() => {
      throw new Error("macro expansion limit");
    });
    const fallback = renderFormel("<script>alert(1)</script>", false, "keins");
    expect(fallback).toBe('<span class="katex-error">&lt;script&gt;alert(1)&lt;/script&gt;</span>');
    expect(fallback).not.toContain("<script>");
    // Second call returns the cached safe fallback without invoking KaTeX again.
    expect(renderFormel("<script>alert(1)</script>", false, "keins")).toBe(fallback);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("caches formelFehler for both valid (null) and invalid formulas", () => {
    formelFehlerCache.clear();
    const spy = vi.spyOn(katex, "renderToString");
    expect(formelFehler("x^2 + 1", false)).toBeNull();
    expect(formelFehler("x^2 + 1", false)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);

    expect(formelFehler("x^2 + 1", true)).toBeNull();
    expect(spy).toHaveBeenCalledTimes(2);

    const err = formelFehler("\\frac{1}{", false);
    expect(err).not.toBeNull();
    expect(formelFehler("\\frac{1}{", false)).toBe(err);
    expect(spy).toHaveBeenCalledTimes(3);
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

describe("Block-Cache", () => {
  beforeEach(() => blockCache.clear());

  it("renders only the changed block again while an answer streams in", () => {
    const set = vi.spyOn(blockCache, "set");
    renderMarkdown("# Titel\n\nErster *Absatz*.\n\nZwei");
    expect(set).toHaveBeenCalledTimes(3);
    const html = renderMarkdown("# Titel\n\nErster *Absatz*.\n\nZweiter");
    expect(set).toHaveBeenCalledTimes(4);
    expect(html).toBe("<h1>Titel</h1>\n<p>Erster <em>Absatz</em>.</p>\n<p>Zweiter</p>\n");
    set.mockRestore();
  });

  it("evicts the least recently used block", () => {
    renderMarkdown("alt");
    for (let i = 0; i < BLOCK_CACHE_MAX; i++) renderMarkdown(`b${i}`);
    expect(blockCache.size).toBe(BLOCK_CACHE_MAX);
    const set = vi.spyOn(blockCache, "set");
    renderMarkdown(`b${BLOCK_CACHE_MAX - 1}`);
    expect(set).not.toHaveBeenCalled();
    renderMarkdown("alt");
    expect(set).toHaveBeenCalledTimes(1);
    set.mockRestore();
  });

  it("keeps keys small however large the link definitions are, and never stores the definitions", () => {
    const set = vi.spyOn(blockCache, "set");
    const text = `${"[a] kurz\n\n".repeat(3)}[a]: https://example.org/${"x".repeat(100_000)}\n\nEnde [b]`;
    renderMarkdown(text);
    const schluessel = set.mock.calls.map(([k]) => k);
    expect(schluessel.length).toBeGreaterThan(0);
    for (const k of schluessel) expect(k.length).toBeLessThan(100);
    const vorher = set.mock.calls.length;
    renderMarkdown("Ende [b]\n\n[b]: https://example.org/b");
    expect(set).toHaveBeenCalledTimes(vorher + 1);
    set.mockRestore();
  });

  it("gives the same HTML as parsing the text in one go", () => {
    const texte = [
      BEISPIEL_LEKTION.replaceAll("[[", "[ ["),
      BEISPIEL_LEKTION,
      "a\r\nb\r\n\r\n    code\r\n",
      "- a\n\n  b\n- [ ] c\n1. d\n\n> z\nlazy\n\n| a | b |\n|---|---|\n| *1* | `2` |\nText\n===\n",
      "Text\n$$\nx\n$$\nmehr\n\n$$ offen\n\n<div>\nx\n</div>\nnach\n\n```\noffen\n\nx",
      "[a] und [b][a]\n\n[a]: https://example.org/1\n[a]: https://example.org/2\n",
    ];
    for (const text of texte) {
      const ganz = erstelleMarked().parse(text, { async: false });
      expect(renderMarkdown(text), text).toBe(ganz);
      expect(renderMarkdown(text), text).toBe(ganz);
    }
  });

  it("keeps blocks apart whose output depends on more than their text", () => {
    expect(renderMarkdown("[a]\n\n[a]: https://example.org/1")).toContain("example.org/1");
    expect(renderMarkdown("[a]\n\n[a]: https://example.org/2")).toContain("example.org/2");
    expect(renderMarkdown("[[01ABC]]", { titelVon: () => "Alt" })).toContain(">Alt</a>");
    expect(renderMarkdown("[[01ABC]]", { titelVon: () => "Neu" })).toContain(">Neu</a>");
    expect(renderMarkdown("\\(x\\)")).not.toContain("katex");
    expect(renderMarkdown("\\(x\\)", { latexKlammern: true })).toContain("katex");
  });
});

describe("Große und tiefe Texte", () => {
  it("formats up to the limit and keeps the rest as escaped text", () => {
    const html = renderMarkdown("**a** b\n\n".repeat(TEXT_MAX / 9) + "<img src=x> **Ende**");
    expect(html).toContain("<strong>a</strong>");
    expect(html).toContain("ohne Formatierung");
    expect(html).toContain("&lt;img src=x&gt; **Ende**</pre>");
    expect(html).not.toContain("<img");
  });

  it("shows one overlong paragraph as text, the blocks around it stay formatted", () => {
    const html = renderMarkdown(`# T\n\n${"*a ".repeat(ZEILE_MAX)}<b>\n\n**c**`);
    expect(html).toContain("<h1>T</h1>");
    expect(html).toContain("*a *a");
    expect(html).toContain("&lt;b&gt;");
    expect(html).toContain("<strong>c</strong>");
  });

  it("does not recurse into absurdly deep nesting and loses no text", () => {
    for (const tief of [">".repeat(5000), "- ".repeat(5000), "1. > ".repeat(3000)]) {
      const html = renderMarkdown(`${tief}<b>x\n\n**c**`);
      expect(html).toContain("&lt;b&gt;x");
      expect(html.match(/<(blockquote|ul|ol)/g)?.length ?? 0).toBeLessThan(400);
    }
    expect(renderMarkdown("> ".repeat(5) + "x").match(/<blockquote/g)).toHaveLength(5);
  });

  it("keeps the formatting when deep markers are only code or lie behind the limit", () => {
    const tief = ">".repeat(250);
    expect(renderMarkdown(`\`\`\`\n${tief}\n\`\`\`\n\n**fett**`)).toContain("<strong>fett</strong>");
    const html = renderMarkdown(`${"**a** b\n\n".repeat(TEXT_MAX / 9)}${tief}`);
    expect(html).toContain("<strong>a</strong>");
    expect(html).toContain("ohne Formatierung");
  });

  it("does not cut a character in half at the limit", () => {
    const html = renderMarkdown(`${"a".repeat(TEXT_MAX - 1)}𝜔b`);
    expect(html).toContain("<pre>𝜔b</pre>");
  });
});

describe("Sicherheit im Block-Cache", () => {
  it("escapes text after an unclosed inline <pre>, <code>, <kbd> or <script>, also from the cache", () => {
    for (const tag of ["pre", "code", "kbd", "script"]) {
      const text = `a <${tag}> <img src=x onerror=alert(1) `;
      const html = renderMarkdown(text);
      expect(html, tag).not.toContain("<img");
      expect(renderMarkdown(text), tag).toBe(html);
    }
  });
});

describe("Streaming und Wiederverwendung von Marked", () => {
  beforeEach(() => blockCache.clear());

  it("writes 0 blockCache entries for 200 streaming prefixes of the trailing block and preserves prior blocks", () => {
    for (let i = 0; i < BLOCK_CACHE_MAX - 2; i++) {
      renderMarkdown(`vorher-${i}`);
    }
    expect(blockCache.size).toBe(BLOCK_CACHE_MAX - 2);

    const kopf = "# Titel\n\nAbgeschlossener Absatz.\n\n";
    let letztesHtml = "";
    for (let n = 1; n <= 200; n++) {
      letztesHtml = renderMarkdown(kopf + "w".repeat(n), { streaming: true });
    }
    expect(letztesHtml).toContain("<h1>Titel</h1>");
    expect(letztesHtml).toContain("<p>Abgeschlossener Absatz.</p>");
    expect(letztesHtml).toContain(`<p>${"w".repeat(200)}</p>`);
    // Only the two finished blocks before the trailing paragraph were added.
    expect(blockCache.size).toBe(BLOCK_CACHE_MAX);

    const set = vi.spyOn(blockCache, "set");
    // 100% cache preservation: none of the prior blocks were evicted.
    for (let i = 0; i < BLOCK_CACHE_MAX - 2; i++) {
      renderMarkdown(`vorher-${i}`);
    }
    // Single-block streaming also writes 0 entries and evicts nothing.
    for (let n = 1; n <= 200; n++) {
      renderMarkdown("s".repeat(n), { streaming: true });
    }
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
  });

  it("resets aktuellesTitelVon and tiefe cleanly after an exception in titelVon", () => {
    const html = renderMarkdown("> > [[01ABC]]", {
      titelVon: () => {
        throw new Error("boom");
      },
    });
    expect(html).toContain('class="fehler"');
    // Subsequent call must not see the throwing titelVon and must keep normal nesting depth.
    expect(renderMarkdown("[[01ABC]]")).toContain(">01ABC</a>");
    expect(renderMarkdown("> ".repeat(5) + "x").match(/<blockquote/g)).toHaveLength(5);
  });

  it("keeps aktuellesTitelVon and tiefe re-entrant on nested renderMarkdown calls", () => {
    let innerHtml = "";
    const outerHtml = renderMarkdown("> > [[a]] und [[b]]", {
      titelVon: (id) => {
        if (id === "a") {
          innerHtml = renderMarkdown("> > > [[innen]]", { titelVon: () => "Innen" });
          return "AussenA";
        }
        return id === "b" ? "AussenB" : undefined;
      },
    });
    expect(innerHtml).toContain(">Innen</a>");
    expect(innerHtml.match(/<blockquote/g)).toHaveLength(3);
    expect(outerHtml).toContain(">AussenA</a>");
    expect(outerHtml).toContain(">AussenB</a>");
    expect(outerHtml.match(/<blockquote/g)).toHaveLength(2);
    // Outer titelVon and depth are restored after returning.
    expect(renderMarkdown("[[a]]")).toContain(">a</a>");
    expect(renderMarkdown("> ".repeat(5) + "x").match(/<blockquote/g)).toHaveLength(5);
  });
});

