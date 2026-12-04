#!/usr/bin/env node
// Checks that KaTeX can render every formula in the lessons, so a typo in LaTeX
// fails CI instead of showing up as red text in the middle of a lesson.
//
// Usage: node pruefe-katex.mjs <ordner|datei> [...]
// A folder is searched recursively for Markdown files with `typ: lektion`;
// a file given directly is always checked.
// Output: `datei:zeile: Fehler: …`, exit code 1 if any formula fails.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import katex from "katex";

// Physics macros. app/src/latex-makros.ts (task B4) has the same list; change
// both together, otherwise a formula passes here and breaks in the app.
export const MAKROS = {
  "\\dv": "\\frac{\\mathrm{d}#1}{\\mathrm{d}#2}",
  "\\pdv": "\\frac{\\partial #1}{\\partial #2}",
  "\\bra": "\\left\\langle #1\\right|",
  "\\ket": "\\left|#1\\right\\rangle",
  "\\braket": "\\left\\langle #1\\middle|#2\\right\\rangle",
  "\\vb": "\\mathbf{#1}",
  "\\abs": "\\left|#1\\right|",
  "\\norm": "\\left\\lVert #1\\right\\rVert",
};

const SKIP_DIRS = new Set(["node_modules", "target"]);

/** Lessons below `dir`: every `.md` in a `lektionen` folder (like `lern pruefe`,
 * so a typo in `typ` cannot hide a lesson), elsewhere those with `typ: lektion`.
 * Dirent types come from lstat, so symlinked folders are not followed. */
export function lessonFiles(dir, out = []) {
  const inLessonDir = path.basename(dir) === "lektionen";
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !SKIP_DIRS.has(entry.name)) {
        lessonFiles(full, out);
      }
    } else if (entry.isFile() && entry.name.endsWith(".md")) {
      if (inLessonDir || isLesson(read(full))) out.push(full);
    }
  }
  return out;
}

function read(file) {
  return fs.readFileSync(file, "utf8").replace(/^﻿/, "").replace(/\r\n/g, "\n");
}

export function isLesson(text) {
  const fm = text.match(/^---\n([\s\S]*?)\n---(\n|$)/);
  // YAML allows `typ: lektion`, `typ: "lektion"` and `typ: 'lektion'`.
  return fm !== null && /^typ:\s*(["']?)lektion\1\s*(#.*)?$/m.test(fm[1]);
}

/** Blanks out frontmatter, fenced code (including the YAML blocks) and inline
 * code with spaces, keeping line breaks so line numbers stay correct. */
export function stripCode(text) {
  const lines = text.split("\n");
  let start = 0;
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === "---");
    if (end > 0) {
      for (let i = 0; i <= end; i++) lines[i] = "";
      start = end + 1;
    }
  }
  let fence = null;
  for (let i = start; i < lines.length; i++) {
    const t = lines[i].trim();
    if (fence) {
      if (t.length >= fence.length && [...t].every((c) => c === fence[0])) fence = null;
      lines[i] = "";
      continue;
    }
    const open = t.match(/^(`{3,}|~{3,})/);
    if (open && !(open[1][0] === "`" && t.slice(open[1].length).includes("`"))) {
      fence = open[1];
      lines[i] = "";
      continue;
    }
    lines[i] = blankInlineCode(lines[i]);
  }
  return lines.join("\n");
}

function blankInlineCode(line) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i++];
      continue;
    }
    let n = 0;
    while (line[i + n] === "`") n++;
    const ticks = "`".repeat(n);
    let close = line.indexOf(ticks, i + n);
    // The closing run must have exactly n backticks.
    while (close !== -1 && line[close + n] === "`") {
      let m = close;
      while (line[m] === "`") m++;
      close = line.indexOf(ticks, m);
    }
    if (close === -1) {
      out += ticks;
      i += n;
      continue;
    }
    out += " ".repeat(close + n - i);
    i = close + n;
  }
  return out;
}

/** Finds `$…$` and `$$…$$`. Returns formulas and unclosed delimiters. */
export function extract(text) {
  const formulas = [];
  const problems = [];
  let line = 1;
  const lineAt = (from, to) => {
    for (let k = from; k < to; k++) if (text[k] === "\n") line++;
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      lineAt(i, i + 2);
      i += 2;
      continue;
    }
    if (c !== "$") {
      if (c === "\n") line++;
      i++;
      continue;
    }
    const display = text[i + 1] === "$";
    const delim = display ? "$$" : "$";
    const start = i + delim.length;
    const end = findClose(text, start, delim, display);
    if (end === -1) {
      problems.push({ line, message: `nicht geschlossenes ${delim}` });
      i = start;
      continue;
    }
    formulas.push({ line, tex: text.slice(start, end), display });
    lineAt(i, end + delim.length);
    i = end + delim.length;
  }
  return { formulas, problems };
}

function findClose(text, from, delim, display) {
  for (let k = from; k < text.length; k++) {
    if (text[k] === "\\") {
      k++;
      continue;
    }
    // Inline math stays on one line; display math may span several.
    if (!display && text[k] === "\n") return -1;
    if (text.startsWith(delim, k)) return k;
  }
  return -1;
}

export function checkText(text) {
  const { formulas, problems } = extract(stripCode(text));
  const findings = problems.map((p) => ({ ...p, level: "Fehler" }));
  for (const f of formulas) {
    const warnings = [];
    try {
      katex.renderToString(f.tex, {
        displayMode: f.display,
        throwOnError: true,
        // Fresh copy: \gdef in one formula must not leak into the next.
        macros: { ...MAKROS },
        strict: (code, message) => {
          warnings.push(message);
          return "ignore";
        },
      });
    } catch (e) {
      findings.push({ line: f.line, level: "Fehler", message: `${e.message} in $${f.tex}$` });
      continue;
    }
    for (const w of warnings) findings.push({ line: f.line, level: "Warnung", message: w });
  }
  return findings.sort((a, b) => a.line - b.line);
}

function main(args) {
  if (args.length === 0) {
    console.error("Aufruf: node pruefe-katex.mjs <ordner|datei> [...]");
    return 2;
  }
  let files = [];
  for (const arg of args) {
    if (!fs.existsSync(arg)) {
      console.error(`Fehler: ${arg} gibt es nicht`);
      return 2;
    }
    files = files.concat(fs.statSync(arg).isDirectory() ? lessonFiles(arg, []) : [arg]);
  }
  let errors = 0;
  let warnings = 0;
  for (const file of files.sort()) {
    for (const f of checkText(read(file))) {
      console.log(`${file}:${f.line}: ${f.level}: ${f.message}`);
      if (f.level === "Fehler") errors++;
      else warnings++;
    }
  }
  console.log(
    `${files.length} Lektion(en) auf KaTeX geprüft: ${errors} Fehler, ${warnings} Warnung(en).`,
  );
  return errors > 0 ? 1 : 0;
}

// Only run when called as a script, not when imported by the tests. Comparing
// real paths works with symlinks, spaces and Windows drive letters alike.
function calledAsScript() {
  try {
    return (
      process.argv[1] !== undefined &&
      fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (calledAsScript()) {
  process.exitCode = main(process.argv.slice(2));
}
