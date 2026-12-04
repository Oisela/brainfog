/**
 * KaTeX macros for the physics shorthand used in the vault, modelled on the LaTeX
 * `physics` package. KaTeX cannot express an optional `[n]` argument in a string
 * macro, so the macros with one are small functions that read the token stream.
 */

/** The part of KaTeX's MacroExpander these macros use (its typings expose only `object`). */
interface Expander {
  future(): { text: string };
  popToken(): { text: string };
  consumeSpaces(): void;
  consumeArg(): { tokens: { text: string }[] };
}

type Macro = string | ((ctx: Expander) => string);

/** Turns a consumed argument back into source text. Tokens come in stack (reversed) order. */
function quelltext(tokens: { text: string }[]): string {
  let out = "";
  let vorherWort = false;
  for (const t of [...tokens].reverse()) {
    // `\alpha` + `x` must not fuse to `\alphax`.
    if (vorherWort && /^[A-Za-z]/.test(t.text)) out += " ";
    out += t.text;
    vorherWort = /^\\[A-Za-z]+$/.test(t.text);
  }
  return out;
}

/** Reads `[n]` if it comes next, returns `n` or null. */
function optionaleOrdnung(ctx: Expander): string | null {
  ctx.consumeSpaces();
  if (ctx.future().text !== "[") return null;
  ctx.popToken();
  const tokens: { text: string }[] = [];
  for (let t = ctx.popToken(); t.text !== "]"; t = ctx.popToken()) {
    if (t.text === "EOF") break;
    tokens.push(t);
  }
  // popToken yields reading order, quelltext expects stack order; it also keeps
  // `\alpha n` from fusing into `\alphan`.
  return quelltext(tokens.reverse());
}

/** Reads the next `{…}` group only if one follows (for physics' optional arguments). */
function optionaleGruppe(ctx: Expander): string | null {
  ctx.consumeSpaces();
  if (ctx.future().text !== "{") return null;
  return quelltext(ctx.consumeArg().tokens);
}

/** Skips a leading `*` (the starred forms of physics: `\\vb*{a}`, `\\abs*{x}`). True if one was there. */
function stern(ctx: Expander): boolean {
  ctx.consumeSpaces();
  if (ctx.future().text !== "*") return false;
  ctx.popToken();
  return true;
}

function gruppe(ctx: Expander): string {
  return quelltext(ctx.consumeArg().tokens);
}

/** `\dv{f}{x}`, `\dv[n]{f}{x}`, and the operator form `\dv{x}`. */
function ableitung(symbol: string): Macro {
  return (ctx) => {
    const n = optionaleOrdnung(ctx);
    const hoch = n === null ? "" : `^{${n}}`;
    const erstes = gruppe(ctx);
    const zweites = optionaleGruppe(ctx);
    const [f, x] = zweites === null ? ["", erstes] : [erstes, zweites];
    // Mixed partials `\pdv{f}{x}{y}` only exist for ∂; d is never mixed.
    const drittes = symbol === "\\partial" ? optionaleGruppe(ctx) : null;
    if (drittes !== null) {
      return `\\frac{${symbol}^{2}{${f}}}{${symbol}{${x}}${symbol}{${drittes}}}`;
    }
    return `\\frac{${symbol}${hoch}{${f}}}{${symbol}{${x}}${hoch}}`;
  };
}

/** A one-argument macro that accepts (and ignores) a leading `*`. */
function mitStern(rumpf: (a: string) => string): Macro {
  return (ctx) => {
    stern(ctx);
    return rumpf(gruppe(ctx));
  };
}

export const MAKROS: Record<string, Macro> = {
  "\\dv": ableitung("\\mathrm{d}"),
  "\\pdv": ableitung("\\partial"),
  "\\bra": mitStern((a) => `\\left\\langle ${a}\\right|`),
  "\\ket": mitStern((a) => `\\left|${a}\\right\\rangle`),
  "\\braket": (ctx) => {
    stern(ctx);
    const a = gruppe(ctx);
    const b = optionaleGruppe(ctx) ?? a;
    return `\\left\\langle ${a}\\middle|${b}\\right\\rangle`;
  },
  // Like physics: upright bold, and bold italic (also for Greek) with a star.
  "\\vb": (ctx) => {
    const kursiv = stern(ctx);
    const a = gruppe(ctx);
    return kursiv ? `\\boldsymbol{${a}}` : `\\mathbf{${a}}`;
  },
  "\\abs": mitStern((a) => `\\left\\lvert ${a}\\right\\rvert`),
  "\\norm": mitStern((a) => `\\left\\lVert ${a}\\right\\rVert`),
  // Highlights a new term inside a formula (`==Begriff==` is the text form, see docs/FORMAT.md).
  "\\neu": "\\htmlClass{neu}{#1}",
};
