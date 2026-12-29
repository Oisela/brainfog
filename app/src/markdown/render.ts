import katex, { type KatexOptions } from "katex";
import { Lexer, Marked, Tokenizer, type Tokens, type TokenizerAndRendererExtension } from "marked";
import { dateiname, istAnhangPfad } from "../bild/bild";
import { MAKROS } from "../latex-makros";
import { LruCache } from "./cache";
import { linkZiel } from "./link-ziel";

export interface RenderOptionen {
  /** Looks up the title of a `[[id]]` link without title; unknown ids show the id itself. */
  titelVon?: (id: string) => string | undefined;
  /** Also read `\(...\)` and `\[...\]` as math (only for tutor answers; in notes `\[` is an escaped bracket). */
  latexKlammern?: boolean;
  /** Do not write the trailing block into `blockCache` while tokens are still streaming in. */
  streaming?: boolean;
}

/** Vault text is data, not code: HTML is never passed through, only escaped. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renders one formula. KaTeX's `trust` is the one place where it could emit more than
 * plain math, so it only lets `\htmlClass{neu}` through (the new-term highlight). Board text from
 * the model gets `keins` (nothing trusted), a board line `marken` (only its term marks `t-…`).
 * `\href`, `\url`, `\htmlStyle`, `\htmlId`, `\htmlData` and `\includegraphics` stay off.
 */
export function renderFormel(
  quelle: string,
  anzeige: boolean,
  vertrauen: Vertrauen = "neu",
  makros?: Record<string, unknown>,
): string {
  // Switching views, pan/zoom and chat streaming re-render the same formulas; KaTeX is the slow part.
  const extra = bereinigeMakros(makros);
  const schluessel = `${vertrauen}\0${anzeige ? "D" : "I"}\0${makrosHash(extra)}\0${quelle}`;
  const bekannt = formelCache.get(schluessel);
  if (bekannt !== undefined) return bekannt;
  const html = renderFormelNeu(quelle, anzeige, vertrauen, extra);
  formelCache.set(schluessel, html);
  return html;
}

export const FORMEL_CACHE_MAX = 2000;
export const formelCache = new LruCache<string>(FORMEL_CACHE_MAX);
export const formelFehlerCache = new LruCache<string | null>(FORMEL_CACHE_MAX);

/** Keeps only valid KaTeX macro entries (string or expander function) without mutating the caller's object. */
function bereinigeMakros(makros: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!makros || typeof makros !== "object" || Array.isArray(makros)) return undefined;
  const aus: Record<string, unknown> = {};
  let hat = false;
  for (const k of Object.keys(makros)) {
    const v = makros[k];
    if (typeof v === "string" || typeof v === "function") {
      aus[k] = v;
      hat = true;
    }
  }
  return hat ? aus : undefined;
}

/** Deterministic cache key part for custom KaTeX macros; safe on invalid or circular objects. */
export function makrosHash(makros?: Record<string, unknown>): string {
  const sauber = bereinigeMakros(makros);
  if (!sauber) return "";
  const eintraege: [string, string][] = [];
  for (const k of Object.keys(sauber).sort()) {
    const v = sauber[k];
    eintraege.push([k, typeof v === "string" ? "s:" + v : "f:" + String(v)]);
  }
  return JSON.stringify(eintraege);
}

// Term marks of a board line (`\htmlClass{t-<name>}`, docs/format/bretter.md), and nothing else.
const MARKE = /^t-[a-z0-9-]+$/;
export type Vertrauen = "neu" | "keins" | "marken" | "umformung";
const TRAUT: Record<Vertrauen, (klasse: string) => boolean> = {
  neu: (k) => k === "neu",
  keins: () => false,
  marken: (k) => MARKE.test(k),
  // A line of a calculation while it changes: the formula engine marks what goes and what comes.
  umformung: (k) => MARKE.test(k) || ["f-weg", "f-neu", "f-sel", "f-del", "f-caret"].includes(k),
};

function katexOptionen(
  anzeige: boolean,
  werfen: boolean,
  vertrauen: Vertrauen = "neu",
  extraMakros?: Record<string, unknown>,
): KatexOptions {
  return {
    displayMode: anzeige,
    throwOnError: werfen,
    // Errors (and refused commands) show their source in the muted theme color,
    // not KaTeX's default red.
    errorColor: "var(--muted)",
    strict: "ignore",
    trust: vertrauen === "keins" ? false : (ctx) => ctx.command === "\\htmlClass" && TRAUT[vertrauen](ctx.class),
    macros: { ...MAKROS, ...extraMakros, ...(TRAUT[vertrauen]("neu") ? {} : { "\\neu": "{#1}" }) },
    output: "htmlAndMathml",
  };
}

/**
 * What KaTeX says is wrong with a formula, `null` if nothing. The rendered formula only shows
 * its source in muted color; the editor names the error while the formula is being typed.
 */
export function formelFehler(quelle: string, anzeige: boolean, makros?: Record<string, unknown>): string | null {
  const extra = bereinigeMakros(makros);
  const schluessel = `${anzeige ? "D" : "I"}\0${makrosHash(extra)}\0${quelle}`;
  const bekannt = formelFehlerCache.get(schluessel);
  if (bekannt !== undefined) return bekannt;
  let ergebnis: string | null = null;
  try {
    katex.renderToString(quelle, katexOptionen(anzeige, true, "neu", extra));
  } catch (e) {
    ergebnis = e instanceof Error ? e.message : String(e);
  }
  formelFehlerCache.set(schluessel, ergebnis);
  return ergebnis;
}

/**
 * `<=` and `>=` as typed or spoken stand for ≤ and ≥; KaTeX would set two signs (KB3, WB2).
 * `<=>` is the arrow both ways, not ≤ followed by > (KB4).
 */
export const vergleiche = (quelle: string): string =>
  quelle.replace(/<=>/g, "\\Leftrightarrow ").replace(/<=/g, "\\le ").replace(/>=/g, "\\ge ");

/**
 * Unwraps untrusted `\htmlClass{cls}{body}` to `{body}` while keeping classes allowed by `vertrauen`
 * so KaTeX never prints raw `\htmlClass` macros and TeX grouping (e.g. `x^\htmlClass{…}{12}`) stays intact (#1927).
 */
export function bereinigeHtmlClass(quelle: string, vertrauen: Vertrauen): string {
  const MARKE_PREFIX = "\\htmlClass{";
  if (!quelle.includes(MARKE_PREFIX)) return quelle;
  const gruppe = (s: string, start: number): number => {
    if (s[start] !== "{") return -1;
    let tiefe = 0;
    for (let i = start; i < s.length; i++) {
      if (s[i] === "\\") {
        i++;
      } else if (s[i] === "{") {
        tiefe++;
      } else if (s[i] === "}" && --tiefe === 0) {
        return i;
      }
    }
    return -1;
  };
  let aus = "";
  let i = 0;
  while (i < quelle.length) {
    const pos = quelle.indexOf(MARKE_PREFIX, i);
    if (pos < 0) {
      aus += quelle.slice(i);
      break;
    }
    aus += quelle.slice(i, pos);
    const clsStart = pos + MARKE_PREFIX.length - 1;
    const clsEnd = gruppe(quelle, clsStart);
    if (clsEnd < 0) {
      aus += quelle.slice(pos);
      break;
    }
    let bodyStart = clsEnd + 1;
    while (bodyStart < quelle.length && /\s/.test(quelle[bodyStart])) bodyStart++;
    const bodyEnd = gruppe(quelle, bodyStart);
    if (bodyEnd < 0) {
      aus += quelle.slice(pos);
      break;
    }
    const cls = quelle.slice(clsStart + 1, clsEnd);
    const body = bereinigeHtmlClass(quelle.slice(bodyStart + 1, bodyEnd), vertrauen);
    aus += TRAUT[vertrauen](cls) ? `\\htmlClass{${cls}}{${body}}` : `{${body}}`;
    i = bodyEnd + 1;
  }
  return aus;
}

function renderFormelNeu(
  quelle: string,
  anzeige: boolean,
  vertrauen: Vertrauen,
  extraMakros?: Record<string, unknown>,
): string {
  try {
    return katex.renderToString(
      bereinigeHtmlClass(vergleiche(quelle), vertrauen),
      katexOptionen(anzeige, false, vertrauen, extraMakros),
    );
  } catch {
    // throwOnError:false covers parse errors; this catches the rest (e.g. too many
    // macro expansions) so a bad formula never takes the view down.
    return `<span class="katex-error">${esc(quelle)}</span>`;
  }
}

interface MatheToken extends Tokens.Generic {
  type: "mathe" | "matheBlock";
  text: string;
  anzeige: boolean;
}

// `$` is a dollar sign unless a formula can start here: no space after the opening
// and before the closing `$`, and no digit right after it ("kostet $5 und $6").
const INLINE_MUSTER = String.raw`\$(?![\s$])((?:\\[\s\S]|[^\\$])+?)(?<!\s)\$(?!\d)`;
const INLINE = new RegExp(`^${INLINE_MUSTER}`);
const INLINE_ANZEIGE = /^\$\$((?:\\[\s\S]|[^\\$]|\$(?!\$))+?)\$\$/;
const LATEX_KLEIN = /^\\\((.+?)\\\)/s;
const LATEX_BLOCK = /^\\\[(.+?)\\\]/s;
const TEIL_MUSTER = new RegExp(
  String.raw`\$\$((?:\\[\s\S]|[^\\$]|\$(?!\$))+?)\$\$|${INLINE_MUSTER}`,
  "g",
);
const TEIL_MUSTER_LATEX = new RegExp(
  String.raw`\$\$((?:\\[\s\S]|[^\\$]|\$(?!\$))+?)\$\$|\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|${INLINE_MUSTER}`,
  "g",
);
const BLOCK = /^ {0,3}\$\$[ \t]*\n?((?:[^$]|\$(?!\$))+?)\n?[ \t]*\$\$[ \t]*(?:\n|$)/;
// Mask math spans at equal length when marked scans for emphasis/strikethrough delimiters so an
// unclosed `_`/`__`/`*`/`~~` before inline math cannot pair with symbols inside `$...$` (#1708).
const MASKE_BASIS = String.raw`(\`+)[\s\S]*?\1|\\(?:\\|\$)`;
const MASKE_MATH = new RegExp(`${MASKE_BASIS}|${TEIL_MUSTER.source}`, "g");
const MASKE_MATH_LATEX = new RegExp(`${MASKE_BASIS}|${TEIL_MUSTER_LATEX.source}`, "g");

function maskeMatheFuerInline(src: string, maskedSrc: string, latexKlammern?: boolean): string {
  if (!src.includes("$") && !(latexKlammern && (src.includes("\\(") || src.includes("\\[")))) {
    return maskedSrc;
  }
  const basis = maskedSrc.length - src.length;
  if (basis < 0) return maskedSrc;
  const muster = latexKlammern ? MASKE_MATH_LATEX : MASKE_MATH;
  const teile: string[] = [];
  let pos = 0;
  for (const m of src.matchAll(muster)) {
    if (m[1] || m[0].length < 3) continue;
    const start = basis + m.index;
    teile.push(maskedSrc.slice(pos, start), `[${"a".repeat(m[0].length - 2)}]`);
    pos = start + m[0].length;
  }
  if (pos === 0) return maskedSrc;
  teile.push(maskedSrc.slice(pos));
  return teile.join("");
}

/** A title or bar line cut into plain text and formulas (`$…$`, `$$…$$`; `\(...\)` and `\[...\]` only with `latexKlammern`). */
export function formelTeile(text: string, latexKlammern = false): { formel: boolean; wert: string }[] {
  const teile: { formel: boolean; wert: string }[] = [];
  let stelle = 0;
  for (const m of text.matchAll(latexKlammern ? TEIL_MUSTER_LATEX : TEIL_MUSTER)) {
    if (m.index > stelle) teile.push({ formel: false, wert: text.slice(stelle, m.index) });
    teile.push({ formel: true, wert: (m[1] ?? m[2] ?? m[3] ?? m[4]).trim() });
    stelle = m.index + m[0].length;
  }
  if (stelle < text.length) teile.push({ formel: false, wert: text.slice(stelle) });
  return teile;
}

function matheInline(latexKlammern?: boolean): TokenizerAndRendererExtension {
  return {
    name: "mathe",
    level: "inline",
    start: (src) => {
      if (!latexKlammern) return src.indexOf("$");
      const m = /\$|\\\(|\\\[/.exec(src);
      return m ? m.index : -1;
    },
    tokenizer(src) {
      const anzeige = INLINE_ANZEIGE.exec(src) ?? (latexKlammern ? LATEX_BLOCK.exec(src) : null);
      if (anzeige) {
        return { type: "mathe", raw: anzeige[0], text: anzeige[1].trim(), anzeige: true } as MatheToken;
      }
      const m = INLINE.exec(src) ?? (latexKlammern ? LATEX_KLEIN.exec(src) : null);
      if (m) return { type: "mathe", raw: m[0], text: m[1].trim(), anzeige: false } as MatheToken;
      return undefined;
    },
    renderer(token) {
      const t = token as MatheToken;
      return renderFormel(t.text, t.anzeige);
    },
  };
}

const matheBlock: TokenizerAndRendererExtension = {
  name: "matheBlock",
  level: "block",
  // Only lines that open or are a whole `$$…$$` formula may interrupt a paragraph.
  start: (src) => src.match(/^ {0,3}\$\$(?:[^\n]*\$\$)?[ \t]*(?:\n|$)/m)?.index,
  tokenizer(src) {
    const m = BLOCK.exec(src);
    if (!m) return undefined;
    return { type: "matheBlock", raw: m[0], text: m[1].trim(), anzeige: true } as MatheToken;
  },
  renderer(token) {
    return renderFormel((token as MatheToken).text, true) + "\n";
  },
};

// `==Begriff==` marks a new term (the same class as `\neu{…}` in formulas).
const neuerBegriff: TokenizerAndRendererExtension = {
  name: "neu",
  level: "inline",
  start: (src) => src.indexOf("=="),
  tokenizer(src) {
    const m = /^==(?![\s=])((?:[^=\n]|=(?!=))+?)(?<!\s)==(?!=)/.exec(src);
    if (!m) return undefined;
    // `this` is the marked lexer; the content may hold emphasis, formulas, links.
    return {
      type: "neu",
      raw: m[0],
      text: m[1],
      tokens: this.lexer.inlineTokens(m[1]),
    };
  },
  renderer(token) {
    return `<mark class="neu">${this.parser.parseInline(token.tokens ?? [])}</mark>`;
  },
};

function verweis(titelVon: RenderOptionen["titelVon"]): TokenizerAndRendererExtension {
  return {
    name: "verweis",
    level: "inline",
    start: (src) => src.indexOf("[["),
    tokenizer(src) {
      const m = /^\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/.exec(src);
      if (!m) return undefined;
      // A link that names no object keeps its text: the click says that it leads nowhere.
      const id = linkZiel(m[1]) ?? m[1].trim();
      const titel = m[2]?.trim() || titelVon?.(id) || id;
      return { type: "verweis", raw: m[0], id, text: titel };
    },
    renderer(token) {
      const t = token as Tokens.Generic & { id: string; text: string };
      // href="#" only keeps the element focusable; the click handler cancels it.
      return `<a class="verweis" href="#" data-id="${esc(t.id)}">${esc(t.text)}</a>`;
    },
  };
}

let aktuellesTitelVon: RenderOptionen["titelVon"];
const renderTiefe = { wert: 0 };

function baueMarked(
  latex: boolean | undefined,
  titelVon: RenderOptionen["titelVon"],
  tiefeRef: { wert: number },
): Marked {
  let maskCache: { roh: string; ab: number; wert: string } | null = null;
  const maskiert = (src: string, maskedSrc: string): string => {
    const ab = maskedSrc.length - src.length;
    if (maskCache && maskCache.roh === maskedSrc && maskCache.ab <= ab) return maskCache.wert;
    const wert = maskeMatheFuerInline(src, maskedSrc, latex);
    maskCache = { roh: maskedSrc, ab, wert };
    return wert;
  };
  const begrenzt = <T>(lies: () => T): T | undefined => {
    if (tiefeRef.wert >= TIEFE_MAX) return undefined;
    tiefeRef.wert++;
    try {
      return lies();
    } finally {
      tiefeRef.wert--;
    }
  };
  return new Marked({
    gfm: true,
    extensions: [matheBlock, matheInline(latex), neuerBegriff, verweis(titelVon)],
    renderer: {
      html: ({ text: roh }) => esc(roh),
      code({ text: quelltext, lang }: Tokens.Code) {
        const sprache = (lang ?? "").match(/^\S*/)?.[0] ?? "";
        const klasse = sprache ? ` class="language-${esc(sprache)}"` : "";
        const svgAttr =
          'width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
        const kopierSvg = `<svg ${svgAttr}><rect x="7" y="6.5" width="9" height="10.5" rx="1.2"/><path d="M4.5 13.5H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v.5"/></svg>`;
        const hakenSvg = `<svg ${svgAttr}><path d="m4 10.5 4 4 8-9"/></svg>`;
        return (
          `<div class="code-block"><pre><code${klasse}>${esc(quelltext)}</code></pre>` +
          `<button type="button" class="code-kopieren" aria-label="Code kopieren" title="Code kopieren">` +
          `<span class="code-kopieren-symbol">${kopierSvg}</span>` +
          `<span class="code-kopieren-ok">${hakenSvg}<span>Kopiert</span></span>` +
          `</button></div>\n`
        );
      },
      link({ href, title, tokens }) {
        const inhalt = this.parser.parseInline(tokens);
        // Only web links become links, and none of them may navigate the webview.
        if (!/^https?:\/\//i.test(href)) return inhalt;
        const t = title ? ` title="${esc(title)}"` : "";
        // The url lives in data-extern, not href: the context menu's "Open Link" would
        // otherwise navigate the webview away. The click handler reads data-extern.
        return `<a class="extern" href="#" data-extern="${esc(href)}"${t} rel="noopener noreferrer">${inhalt}</a>`;
      },
      // Images under `anhang/` become a placeholder the Markdown component fills with the
      // loaded image (never an <img> with a vault or web URL); anything else keeps its alt text.
      image: ({ href, text: alt }) =>
        istAnhangPfad(href)
          ? `<span class="anhang-bild" data-anhang="${esc(href)}" data-alt="${esc(alt)}">${esc(alt || dateiname(href))}</span>`
          : `<span class="gedaempft">${esc(alt)}</span>`,
    },
  }).use({
    tokenizer: {
      blockquote(src) {
        return begrenzt(() => Tokenizer.prototype.blockquote.call(this, src));
      },
      list(src) {
        return begrenzt(() => Tokenizer.prototype.list.call(this, src));
      },
      // After an inline `<pre>` marked takes text for finished HTML; here the tag itself is only text.
      inlineText(src) {
        const token = Tokenizer.prototype.inlineText.call(this, src);
        if (token) token.escaped = false;
        return token;
      },
      emStrong(src, maskedSrc, prevChar) {
        if (src[0] !== "*" && src[0] !== "_") return undefined;
        return Tokenizer.prototype.emStrong.call(this, src, maskiert(src, maskedSrc), prevChar);
      },
      del(src, maskedSrc, prevChar) {
        if (src[0] !== "~") return undefined;
        return Tokenizer.prototype.del.call(this, src, maskiert(src, maskedSrc), prevChar);
      },
    },
  });
}

export function erstelleMarked(optionen: RenderOptionen = {}): Marked {
  return baueMarked(optionen.latexKlammern, optionen.titelVon, { wert: 0 });
}

// Two reused Marked instances (latexKlammern false/true) avoid rebuilding extensions on every streaming chunk.
const gecachteMarked: [Marked | null, Marked | null] = [null, null];
function markedFuer(latexKlammern?: boolean): Marked {
  const idx = latexKlammern ? 1 : 0;
  return (gecachteMarked[idx] ??= baueMarked(
    Boolean(latexKlammern),
    (id) => aktuellesTitelVon?.(id),
    renderTiefe,
  ));
}

export const BLOCK_CACHE_MAX = 500;
export const blockCache = new LruCache<string>(BLOCK_CACHE_MAX);
// Key plus HTML; formulas grow about 30-fold, huge blocks would let 500 entries fill the memory.
const BLOCK_EINTRAG_MAX = 50_000;

// Limits against a frozen window. shortcut: they bound sizes, not time; move to a worker if real notes hit them.
export const TEXT_MAX = 200_000;
/** Longest run of inline text; marked's search for emphasis is quadratic in it. */
export const ZEILE_MAX = 10_000;
/** Quotes and lists nested deeper stay text; marked recurses into each level. */
const TIEFE_MAX = 200;

// Every block key would otherwise carry all link definitions of its document. Ids are never reused.
const linksIds = new LruCache<number>(20);
let letzteLinksId = 0;
function linksId(links: Lexer["tokens"]["links"]): number {
  const json = JSON.stringify(links);
  const id = linksIds.get(json) ?? ++letzteLinksId;
  linksIds.set(json, id);
  return id;
}

const klartext = (text: string): string => `<pre>${esc(text)}</pre>\n`;

function renderBlock(md: Marked, roh: string, links: Lexer["tokens"]["links"]): string {
  const lexer = new Lexer(md.defaults);
  lexer.tokens.links = links;
  lexer.blockTokens(roh, lexer.tokens);
  // Same loop as `Lexer.lex`, except that an overlong run stays plain text.
  for (const { src, tokens } of lexer.inlineQueue) {
    lexer.state.inRawBlock = false;
    if (src.length > ZEILE_MAX) tokens.push({ type: "text", raw: src, text: src, escaped: false });
    else lexer.inlineTokens(src, tokens);
  }
  return md.parser(lexer.tokens);
}

export function renderMarkdown(text: string, optionen: RenderOptionen = {}): string {
  const quelle = text.replace(/\r\n?/g, "\n");
  let ende = quelle.length;
  if (ende > TEXT_MAX) {
    const absatz = quelle.lastIndexOf("\n\n", TEXT_MAX);
    ende = absatz > 0 ? absatz : TEXT_MAX;
    // Never between the two halves of a character like 𝜔.
    if (/[\uD800-\uDBFF]/.test(quelle[ende - 1])) ende--;
  }
  const rest = quelle.slice(ende);
  const md = markedFuer(optionen.latexKlammern);
  const vorherTitelVon = aktuellesTitelVon;
  const vorherTiefe = renderTiefe.wert;
  aktuellesTitelVon = optionen.titelVon;
  renderTiefe.wert = 0;
  try {
    const lexer = new Lexer(md.defaults);
    const bloecke = lexer.blockTokens(quelle.slice(0, ende), lexer.tokens);
    const { links } = lexer.tokens;
    const kontext = `${optionen.latexKlammern ? 1 : 0}\0${linksId(links)}\0`;
    const aktiv = bloecke.filter(({ type }) => type !== "space" && type !== "def");
    const letzter = optionen.streaming ? aktiv.length - 1 : -1;
    let html = "";
    for (let i = 0; i < aktiv.length; i++) {
      const { raw } = aktiv[i];
      const schluessel = kontext + raw;
      const bekannt = blockCache.get(schluessel);
      const neu = bekannt ?? renderBlock(md, raw, links);
      // `[[id]]` takes its title from outside the text; the trailing streaming block changes every token.
      if (
        bekannt === undefined &&
        i !== letzter &&
        schluessel.length + neu.length <= BLOCK_EINTRAG_MAX &&
        !raw.includes("[[")
      ) {
        blockCache.set(schluessel, neu);
      }
      html += neu;
    }
    if (rest) html += `<p class="gedaempft">Sehr langer Text, ab hier ohne Formatierung:</p>\n${klartext(rest)}`;
    return html;
  } catch {
    return `<pre class="fehler">${esc(text)}</pre>`;
  } finally {
    aktuellesTitelVon = vorherTitelVon;
    renderTiefe.wert = vorherTiefe;
  }
}
