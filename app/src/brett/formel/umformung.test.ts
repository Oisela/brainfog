import { describe, expect, it } from "vitest";
import { bausteine, gesetzt, innen, setzFehler, textFehler, umformung, zeilenFehler } from "./umformung";

describe("innen", () => {
  it("extracts the formula from exactly one $…$ wrapper", () => {
    expect(innen("$x$")).toBe("x");
    expect(innen(String.raw`$\frac{1}{2} + a$`)) .toBe(String.raw`\frac{1}{2} + a`);
    expect(innen("$a\nb$")).toBe("a\nb");
  });

  it("allows escaped \\$ inside the formula and rejects an unclosed escaped \\$", () => {
    expect(innen(String.raw`$a \$ b$`)).toBe(String.raw`a \$ b`);
    expect(innen(String.raw`$x\\$`)).toBe(String.raw`x\\`);
    expect(innen(String.raw`$a\$`)).toBeNull();
    expect(innen(String.raw`$\$`)).toBeNull();
  });

  it("rejects multiple formulas, empty $$, and missing or padded $", () => {
    for (const s of ["$a$ $b$", "$a$+$b$", "$$", "", "x", "$x", "x$", " $x$ ", "$x$ "]) {
      expect(innen(s)).toBeNull();
    }
  });
});

describe("setzFehler, gesetzt, zeilenFehler, textFehler", () => {
  it("accepts valid LaTeX and returns a KaTeX error for unknown commands", () => {
    expect(setzFehler(String.raw`\frac{Q}{\varepsilon_0}`)).toBeNull();
    // Repeated lookup hits the LRU cache and stays null.
    expect(setzFehler(String.raw`\frac{Q}{\varepsilon_0}`)).toBeNull();

    const err = setzFehler(String.raw`\unbekannterBefehl{1}`);
    expect(err).toEqual(expect.any(String));
    expect(err!.length).toBeGreaterThan(0);
    // Repeated lookup returns the cached error string.
    expect(setzFehler(String.raw`\unbekannterBefehl{1}`)).toBe(err);
  });

  it("gesetzt renders valid formulas with the requested trust level and returns null on error", () => {
    expect(gesetzt(String.raw`\frac{1}{2}`, "keins")).toContain("katex");
    expect(gesetzt(String.raw`\htmlClass{t-e}{E}`, "marken")).toContain("t-e");
    expect(gesetzt(String.raw`\htmlClass{f-neu}{x}`, "umformung")).toContain("f-neu");
    expect(gesetzt(String.raw`\unbekannterBefehl{1}`, "marken")).toBeNull();
    expect(gesetzt("a^b^c", "umformung")).toBeNull();
  });

  it("zeilenFehler validates both sides ($…$ wrapper and LaTeX) and optional zeichen", () => {
    expect(zeilenFehler({ links: "$F$", rechts: "$m a$" })).toBeNull();
    expect(zeilenFehler({ links: "$F$", rechts: "$m a$", zeichen: "\\approx" })).toBeNull();

    expect(zeilenFehler({ links: "F", rechts: "$m a$" })).toContain("nicht genau eine Formel");
    expect(zeilenFehler({ links: "$F$", rechts: "$$" })).toContain("nicht genau eine Formel");
    expect(zeilenFehler({ links: "$\\gibtesnicht$", rechts: "$m a$" })).toEqual(expect.any(String));
    expect(zeilenFehler({ links: "$F$", rechts: "$a^b^c$" })).toEqual(expect.any(String));
    expect(zeilenFehler({ links: "$F$", rechts: "$m a$", zeichen: "\\gibtesnicht" })).toEqual(expect.any(String));
  });

  it("textFehler checks mixed prose and inline formulas and reports the first invalid one", () => {
    expect(textFehler(undefined)).toBeNull();
    expect(textFehler("")).toBeNull();
    expect(textFehler("Nur Text ohne Formel.")).toBeNull();
    expect(textFehler("Kraft $F = m a$ und Energie $E = m c^2$.")).toBeNull();

    const err = textFehler(String.raw`Erst $F = m a$, dann $\gibtesnicht{x}$ und $E = m$.`);
    expect(err).toEqual(expect.any(String));
    expect(err!.length).toBeGreaterThan(0);
  });
});

describe("bausteine", () => {
  it("groups numbers and decimals, scripts (^_'), and \\limits / \\nolimits", () => {
    expect(bausteine("")).toEqual([]);
    expect(bausteine("   ")).toEqual([]);
    expect(bausteine(String.raw`42 + 3.14 - 1{,}5^2`)).toEqual(["42", "+", "3.14", "-", "1{,}5^2"]);
    expect(bausteine(String.raw`x_i'^2 + f''(x)`)).toEqual(["x_i'^2", "+", "f''", "(", "x", ")"]);
    expect(bausteine(String.raw`\sum\limits_{i=1}^n a_i + \int\nolimits_0^1 x`)).toEqual([
      String.raw`\sum\limits_{i=1}^n`,
      "a_i",
      "+",
      String.raw`\int\nolimits_0^1`,
      "x",
    ]);
    // A longer command starting with \limits must not be split off as \limits.
    expect(bausteine(String.raw`\sum \limitsx`)).toEqual([String.raw`\sum`, String.raw`\limitsx`]);
  });

  it("keeps 1- and 2-argument commands without braces and \\sqrt with optional root", () => {
    expect(bausteine(String.raw`\vec E + \hat n + \frac12 + \tfrac{1}2 + \binom nk`)).toEqual([
      String.raw`\vec E`,
      "+",
      String.raw`\hat n`,
      "+",
      String.raw`\frac12`,
      "+",
      String.raw`\tfrac{1}2`,
      "+",
      String.raw`\binom nk`,
    ]);
    expect(bausteine(String.raw`\sqrt[3]{x} + \sqrt[n]y`)).toEqual([String.raw`\sqrt[3]{x}`, "+", String.raw`\sqrt[n]y`]);
  });

  it("handles sizing commands and nested or unclosed \\left…\\right and \\begin…\\end", () => {
    expect(bausteine(String.raw`\Bigl[ x \Bigr] + \bigg\| y \big\rangle`)).toEqual([
      String.raw`\Bigl[`,
      "x",
      String.raw`\Bigr]`,
      "+",
      String.raw`\bigg\|`,
      "y",
      String.raw`\big\rangle`,
    ]);
    expect(bausteine(String.raw`\left( a + \left[ b \right] \right)^2 + \left\{ x \right.`)).toEqual([
      String.raw`\left( a + \left[ b \right] \right)^2`,
      "+",
      String.raw`\left\{ x \right.`,
    ]);
    expect(bausteine(String.raw`\begin{pmatrix} a & \begin{smallmatrix} 1 \\ 2 \end{smallmatrix} \\ c & d \end{pmatrix} + x`)).toEqual([
      String.raw`\begin{pmatrix} a & \begin{smallmatrix} 1 \\ 2 \end{smallmatrix} \\ c & d \end{pmatrix}`,
      "+",
      "x",
    ]);
    // Escaped line break `\\` directly before `left`/`right`/`begin`/`end` is not a delimiter command.
    expect(bausteine(String.raw`\left( a \\left b \right) + y`)).toEqual([
      String.raw`\left( a \\left b \right)`,
      "+",
      "y",
    ]);
    expect(bausteine(String.raw`\left( a \\right b \right) + y`)).toEqual([
      String.raw`\left( a \\right b \right)`,
      "+",
      "y",
    ]);
    expect(bausteine(String.raw`\begin{matrix} a \\end b \end{matrix} + y`)).toEqual([
      String.raw`\begin{matrix} a \\end b \end{matrix}`,
      "+",
      "y",
    ]);
    // Line break `\\` followed by a real `\right` (`\\\right`) still closes `\left`.
    expect(bausteine(String.raw`\left( a \\\right) + y`)).toEqual([
      String.raw`\left( a \\\right)`,
      "+",
      "y",
    ]);
  });

  it("keeps Unicode surrogate pairs intact as single pieces", () => {
    const mathX = "\u{1D465}"; // Mathematical Italic Small X (2 UTF-16 code units)
    expect(bausteine(`${mathX}^2 + ℝ`)).toEqual([`${mathX}^2`, "+", "ℝ"]);
    expect(bausteine(`\\vec ${mathX}`)).toEqual([`\\vec ${mathX}`]);
  });

  it("always terminates without throwing on unclosed constructs and loses no characters", () => {
    const kaputt = [
      "{a + b",
      "{{a}",
      String.raw`\left( a + \left( b`,
      String.raw`\left( a \right`,
      String.raw`\begin{pmatrix} 1 \\ 2`,
      String.raw`\sqrt[3`,
      String.raw`\frac{1}{`,
      String.raw`\Bigl`,
      "a^",
      "a_",
      "\\",
    ];
    for (const s of kaputt) {
      const teile = bausteine(s);
      expect(teile.join("").replace(/\s+/g, "")).toBe(s.replace(/\s+/g, ""));
    }
  });
});

describe("umformung", () => {
  const u = (l0: string, r0: string, l1: string, r1: string, warum?: string) =>
    umformung({ links: l0, rechts: r0 }, { links: l1, rechts: r1 }, warum);

  it("leaves identical lines untouched without marks or cursor", () => {
    const res = u("2x + 3", "7", "2x + 3", "7");
    expect(res).toEqual({
      alt: { links: "2x + 3", rechts: "7" },
      neu: { links: "2x + 3", rechts: "7" },
      weg: false,
      kommt: false,
      cursor: false,
    });
  });

  it("marks removed terms with f-weg and added terms with f-neu", () => {
    const res = u("x + 2", "5", "x + 3", "5", "vereinfachen");
    expect(res.alt.links).toBe(String.raw`x + \htmlClass{f-weg}{2}`);
    expect(res.neu.links).toBe(String.raw`x + \htmlClass{f-neu}{3}`);
    expect(res.alt.rechts).toBe("5");
    expect(res.neu.rechts).toBe("5");
    expect([res.weg, res.kommt, res.cursor]).toEqual([true, true, false]);
  });

  it("activates cursor when moving a term across sides, inserting, or when warum says so", () => {
    // Left to right ("rüberbringen")
    expect(u("2x + 3", "7", "2x", "7 - 3").cursor).toBe(true);
    // Right to left
    expect(u("2x", "7 - 3", "2x + 3", "7").cursor).toBe(true);
    // Pure insertion (nothing removed)
    const ein = u("a", "b", "a + c", "b + c");
    expect([ein.weg, ein.kommt, ein.cursor]).toEqual([false, true, true]);
    // Keyword in warum (case-insensitive)
    expect(u("a", "b", "c", "d", "Rüberbringen").cursor).toBe(true);
    expect(u("ab + ac", "0", "a(b + c)", "0", "Ausklammern").cursor).toBe(true);
    expect(u("a", "b", "c", "d", "Term einfügen").cursor).toBe(true);
    // In-place replacement without keyword
    expect(u("x", "7 - 3", "x", "4", "ausrechnen").cursor).toBe(false);
  });

  it("falls back to marking the entire side if piece-level marks break KaTeX", () => {
    const res = u(String.raw`\underbrace x`, "0", String.raw`\underbrace y`, "0");
    expect(res.alt.links).toBe(String.raw`\htmlClass{f-weg}{\underbrace x}`);
    expect(res.neu.links).toBe(String.raw`\htmlClass{f-neu}{\underbrace y}`);
    expect(gesetzt(res.alt.links, "umformung")).not.toBeNull();
    expect(gesetzt(res.neu.links, "umformung")).not.toBeNull();
  });
});
