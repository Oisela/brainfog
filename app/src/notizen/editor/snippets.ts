/**
 * The snippets of the note editor, as data. Ideas from Obsidian's Latex Suite (MIT), no code
 * from it. To add one, add a line: the engine (`snippet-motor.ts`) needs nothing else.
 *
 * - `ausloeser`: what stands before the cursor. A word (starting with a letter) fires only at
 *   the start of a word and not after `\`, so `dv` never fires inside `\pdv`. A RegExp must end
 *   in `$`; `$1`… in `ersatz` are its groups. A function decides by itself (fractions).
 * - `ersatz`: `#1`…`#9` are the tab stops in order, `#0` is where Tab leaves the snippet (the end
 *   if missing), `##` is a `#`.
 * - `modus`: `mathe` inside `$…$`/`$$…$$` only, `text` outside of formulas only.
 * - `auto`: fires as soon as the trigger is typed; otherwise on Tab. Auto triggers must be rare
 *   in normal writing, Ctrl+Z takes any expansion back to what was typed.
 */

export type Modus = "mathe" | "text";

export interface Treffer {
  /** How many characters before the cursor the snippet replaces. */
  laenge: number;
  ersatz: string;
}

export interface Snippet {
  ausloeser: string | RegExp | ((vor: string) => Treffer | null);
  ersatz?: string;
  modus: Modus;
  auto?: boolean;
}

/** Greek letters after `@`: `@a` is `\alpha`, capitals for the capital letters. */
const GRIECHISCH: Record<string, string> = {
  a: "alpha",
  b: "beta",
  g: "gamma",
  G: "Gamma",
  d: "delta",
  D: "Delta",
  e: "epsilon",
  ve: "varepsilon",
  z: "zeta",
  h: "eta",
  t: "theta",
  vt: "vartheta",
  T: "Theta",
  i: "iota",
  k: "kappa",
  l: "lambda",
  L: "Lambda",
  m: "mu",
  n: "nu",
  x: "xi",
  X: "Xi",
  p: "pi",
  P: "Pi",
  r: "rho",
  s: "sigma",
  S: "Sigma",
  u: "upsilon",
  f: "phi",
  vf: "varphi",
  F: "Phi",
  c: "chi",
  y: "psi",
  Y: "Psi",
  o: "omega",
  O: "Omega",
};

/** Commands that are written as their name: `alpha` + Tab is `\alpha`, `sin` + Tab is `\sin`. */
const BEFEHLE = [
  ...new Set(Object.values(GRIECHISCH)),
  "nabla",
  "partial",
  "infty",
  "hbar",
  "ell",
  "dagger",
  "cdot",
  "times",
  "approx",
  "propto",
  "sin",
  "cos",
  "tan",
  "sinh",
  "cosh",
  "tanh",
  "arcsin",
  "arccos",
  "arctan",
  "exp",
  "ln",
  "log",
  "det",
  "min",
  "max",
];

/** Lines of an environment, in one line so that it also fits into `$…$`. */
function umgebung(name: string, zeile = "#1 & #2 \\\\ #3 & #4"): string {
  return `\\begin{${name}} ${zeile} \\end{${name}}#0`;
}

/** A letter, digit or command with its arguments, then indices and exponents. */
const OPERAND = /(?:\\[A-Za-z]+(?:\{[^{}]*\})*|[A-Za-z0-9.'])+(?:[_^](?:\{[^{}]*\}|[A-Za-z0-9]))*$/;

/**
 * What a `/` divides: `x`, `x_1^2`, `\alpha`, `\vb{r}`, `2\pi` or a whole `(a+b)` (the parentheses
 * go, the fraction holds them). `null` if nothing stands right before the slash.
 */
export function zaehlerVor(text: string): { start: number; zaehler: string } | null {
  if (text.endsWith(")")) {
    let tiefe = 0;
    for (let i = text.length - 1; i >= 0; i--) {
      if (text[i] === ")") tiefe++;
      else if (text[i] === "(" && --tiefe === 0) {
        // `f(x)` and `\left(…\right)` keep their parentheses and the name in front.
        const name = OPERAND.exec(text.slice(0, i));
        if (name && i > 0 && /[A-Za-z\\]/.test(text[i - 1])) return { start: name.index, zaehler: text.slice(name.index) };
        return { start: i, zaehler: text.slice(i + 1, -1) };
      }
    }
    return null;
  }
  const m = OPERAND.exec(text);
  if (!m) return null;
  return { start: m.index, zaehler: m[0] };
}

function bruch(vor: string): Treffer | null {
  if (!vor.endsWith("/") || vor.endsWith("//")) return null;
  const z = zaehlerVor(vor.slice(0, -1));
  if (!z || z.zaehler.trim() === "") return null;
  return { laenge: vor.length - z.start, ersatz: `\\frac{${z.zaehler.replace(/#/g, "##")}}{#1}#0` };
}

/**
 * `x^12` is `x^{12}`, `e^ikx` is `e^{ikx}`: a second character of the same kind (digits, or
 * letters) after `^` or `_` opens braces, and the cursor stays inside until Tab.
 */
function hochTief(vor: string): Treffer | null {
  const m = /(?<=[^\s\\$])([_^])(\d\d|[A-Za-z]{2})$/.exec(vor);
  if (!m) return null;
  return { laenge: m[0].length, ersatz: `${m[1]}{${m[2]}#1}#0` };
}

export const SNIPPETS: readonly Snippet[] = [
  // Opening a formula, outside of formulas.
  { ausloeser: "mk", ersatz: "$#1$#0", modus: "text" },
  { ausloeser: "dm", ersatz: "$$\n#1\n$$#0", modus: "text" },

  // Greek letters.
  ...Object.entries(GRIECHISCH).map(([k, name]): Snippet => ({
    ausloeser: `@${k}`,
    ersatz: `\\${name}`,
    modus: "mathe",
    auto: true,
  })),

  // Fractions, exponents and indices.
  { ausloeser: bruch, modus: "mathe", auto: true },
  { ausloeser: "//", ersatz: "\\frac{#1}{#2}#0", modus: "mathe", auto: true },
  { ausloeser: hochTief, modus: "mathe", auto: true },
  { ausloeser: "^-", ersatz: "^{-#1}#0", modus: "mathe", auto: true },

  // Relations and operators: two or three characters nobody types for anything else in a formula.
  { ausloeser: "<->", ersatz: "\\leftrightarrow ", modus: "mathe", auto: true },
  { ausloeser: "->", ersatz: "\\to ", modus: "mathe", auto: true },
  { ausloeser: "=>", ersatz: "\\implies ", modus: "mathe", auto: true },
  { ausloeser: "\\leq >", ersatz: "\\iff ", modus: "mathe", auto: true },
  { ausloeser: "<=", ersatz: "\\leq ", modus: "mathe", auto: true },
  { ausloeser: ">=", ersatz: "\\geq ", modus: "mathe", auto: true },
  { ausloeser: "!=", ersatz: "\\neq ", modus: "mathe", auto: true },
  { ausloeser: "~~", ersatz: "\\approx ", modus: "mathe", auto: true },
  { ausloeser: "~=", ersatz: "\\simeq ", modus: "mathe", auto: true },
  { ausloeser: "<<", ersatz: "\\ll ", modus: "mathe", auto: true },
  { ausloeser: ">>", ersatz: "\\gg ", modus: "mathe", auto: true },
  { ausloeser: "+-", ersatz: "\\pm ", modus: "mathe", auto: true },
  { ausloeser: "-+", ersatz: "\\mp ", modus: "mathe", auto: true },
  { ausloeser: "**", ersatz: "\\cdot ", modus: "mathe", auto: true },
  { ausloeser: "xx", ersatz: "\\times ", modus: "mathe", auto: true },
  { ausloeser: "ooo", ersatz: "\\infty", modus: "mathe", auto: true },
  { ausloeser: "...", ersatz: "\\dots", modus: "mathe", auto: true },

  // Brackets that grow with their content.
  { ausloeser: "lr(", ersatz: "\\left( #1 \\right)#0", modus: "mathe", auto: true },
  { ausloeser: "lr[", ersatz: "\\left[ #1 \\right]#0", modus: "mathe", auto: true },
  { ausloeser: "lr{", ersatz: "\\left\\{ #1 \\right\\}#0", modus: "mathe", auto: true },
  { ausloeser: "lr|", ersatz: "\\left| #1 \\right|#0", modus: "mathe", auto: true },
  { ausloeser: "lra", ersatz: "\\left\\langle #1 \\right\\rangle#0", modus: "mathe" },

  // The physics macros of latex-makros.ts.
  { ausloeser: "dv", ersatz: "\\dv{#1}{#2}#0", modus: "mathe" },
  { ausloeser: "pdv", ersatz: "\\pdv{#1}{#2}#0", modus: "mathe" },
  { ausloeser: "vb", ersatz: "\\vb{#1}#0", modus: "mathe" },
  { ausloeser: "abs", ersatz: "\\abs{#1}#0", modus: "mathe" },
  { ausloeser: "norm", ersatz: "\\norm{#1}#0", modus: "mathe" },
  { ausloeser: "bra", ersatz: "\\bra{#1}#0", modus: "mathe" },
  { ausloeser: "ket", ersatz: "\\ket{#1}#0", modus: "mathe" },
  { ausloeser: "braket", ersatz: "\\braket{#1}{#2}#0", modus: "mathe" },

  // Common structures.
  { ausloeser: "frac", ersatz: "\\frac{#1}{#2}#0", modus: "mathe" },
  { ausloeser: "sqrt", ersatz: "\\sqrt{#1}#0", modus: "mathe" },
  { ausloeser: "sum", ersatz: "\\sum_{#1}^{#2} #0", modus: "mathe" },
  { ausloeser: "prod", ersatz: "\\prod_{#1}^{#2} #0", modus: "mathe" },
  { ausloeser: "int", ersatz: "\\int_{#1}^{#2} #3 \\,\\mathrm{d}#4#0", modus: "mathe" },
  { ausloeser: "oint", ersatz: "\\oint #1 \\,\\mathrm{d}#2#0", modus: "mathe" },
  { ausloeser: "lim", ersatz: "\\lim_{#1 \\to #2} #0", modus: "mathe" },
  { ausloeser: "dd", ersatz: "\\mathrm{d}#0", modus: "mathe" },
  { ausloeser: "vec", ersatz: "\\vec{#1}#0", modus: "mathe" },
  { ausloeser: "hat", ersatz: "\\hat{#1}#0", modus: "mathe" },
  { ausloeser: "bar", ersatz: "\\bar{#1}#0", modus: "mathe" },
  { ausloeser: "dot", ersatz: "\\dot{#1}#0", modus: "mathe" },
  { ausloeser: "ddot", ersatz: "\\ddot{#1}#0", modus: "mathe" },
  { ausloeser: "tilde", ersatz: "\\tilde{#1}#0", modus: "mathe" },
  { ausloeser: "tx", ersatz: "\\text{#1}#0", modus: "mathe" },
  { ausloeser: "mrm", ersatz: "\\mathrm{#1}#0", modus: "mathe" },
  { ausloeser: "mbb", ersatz: "\\mathbb{#1}#0", modus: "mathe" },
  { ausloeser: "mcal", ersatz: "\\mathcal{#1}#0", modus: "mathe" },

  // Matrices and friends.
  { ausloeser: "pmat", ersatz: umgebung("pmatrix"), modus: "mathe" },
  { ausloeser: "bmat", ersatz: umgebung("bmatrix"), modus: "mathe" },
  { ausloeser: "vmat", ersatz: umgebung("vmatrix"), modus: "mathe" },
  { ausloeser: "cases", ersatz: umgebung("cases"), modus: "mathe" },
  { ausloeser: "ali", ersatz: umgebung("aligned", "#1 &= #2 \\\\ #3 &= #4"), modus: "mathe" },

  // Any command by its name.
  { ausloeser: new RegExp(`(?<![\\\\A-Za-z])(${BEFEHLE.join("|")})$`), ersatz: "\\$1", modus: "mathe" },
];
