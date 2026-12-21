// Tests for pruefe-katex.mjs: `node --test` in scripts/katex.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { checkText, extract, isLesson, lessonFiles, stripCode } from "./pruefe-katex.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const beispiel = path.join(
  here,
  "../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/lektionen/01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md",
);

const kopf = "---\ntyp: lektion\n---\n";

test("example lesson renders and has many formulas", () => {
  const text = fs.readFileSync(beispiel, "utf8");
  assert.deepEqual(checkText(text), []);
  const { formulas } = extract(stripCode(text));
  assert.ok(formulas.length > 20, `${formulas.length}`);
  assert.ok(formulas.some((f) => f.display));
});

test("broken formula is reported with its line", () => {
  const findings = checkText(`${kopf}Zeile 4\n\n$\\frac{a}{b$ und $\\undefinedmacro$\n`);
  assert.equal(findings.length, 2);
  assert.ok(findings.every((f) => f.line === 6 && f.level === "Fehler"));
});

test("display math spans lines and keeps line numbers", () => {
  const findings = checkText(`${kopf}$$\na +\n\\oops\n$$\n\n$\\nope$\n`);
  assert.deepEqual(
    findings.map((f) => f.line),
    [4, 9],
  );
});

test("code, yaml blocks and inline code are skipped", () => {
  const text = `${kopf}\`$\\nope$\`\n\n\`\`\`szene\npreset: $x\n\`\`\`\n\n\`\`\`python\nprint("$\\nope$")\n\`\`\`\n`;
  assert.deepEqual(checkText(text), []);
});

test("escaped dollar is text, unclosed dollar is an error", () => {
  assert.deepEqual(checkText(`${kopf}Kostet 5 \\$.\n`), []);
  const findings = checkText(`${kopf}Nur $a\n`);
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /nicht geschlossenes/);
});

test("physics macros are defined", () => {
  const text = `${kopf}$\\dv{x}{t}$ $\\pdv{f}{x}$ $\\bra{a}$ $\\ket{b}$ $\\braket{a}{b}$ $\\vb{r}$ $\\abs{x}$ $\\norm{v}$\n`;
  assert.deepEqual(checkText(text), []);
});

test("typ may be quoted", () => {
  for (const typ of ["lektion", '"lektion"', "'lektion'", "lektion  # Kommentar"]) {
    assert.ok(isLesson(`---\ntyp: ${typ}\n---\n`), typ);
  }
  assert.ok(!isLesson('---\ntyp: "notiz"\n---\n'));
  assert.ok(!isLesson("---\ntyp: lektionen\n---\n"));
});

test("folder scan: lektionen always, target and hidden folders never", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "katex-"));
  try {
    const write = (rel, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), text);
    };
    write("fach/lektionen/ohne-typ.md", "kein Frontmatter $x$\n");
    write("notizen/lektion.md", `${kopf}$x$\n`);
    write("notizen/notiz.md", "---\ntyp: notiz\n---\n");
    write("target/lektionen/a.md", `${kopf}$x$\n`);
    write(".git/lektionen/a.md", `${kopf}$x$\n`);
    const found = lessonFiles(dir).map((f) => path.relative(dir, f).split(path.sep).join("/"));
    assert.deepEqual(found.sort(), ["fach/lektionen/ohne-typ.md", "notizen/lektion.md"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runs as a script from any working directory", () => {
  const script = fileURLToPath(new URL("./pruefe-katex.mjs", import.meta.url));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "katex lauf "));
  try {
    const file = path.join(dir, "kaputt.md");
    fs.writeFileSync(file, `${kopf}$\\frac{a$\n`);
    const rel = path.relative(dir, script);
    const out = spawnSync(process.execPath, [rel, file], { cwd: dir, encoding: "utf8" });
    assert.equal(out.status, 1, out.stdout + out.stderr);
    assert.match(out.stdout, /kaputt\.md:4: Fehler:/);
    const ok = spawnSync(process.execPath, [script, beispiel], { encoding: "utf8" });
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("\\gdef in one formula does not leak into the next", () => {
  const findings = checkText(`${kopf}$\\gdef\\leaked{42}\\leaked$ und $\\leaked$\n`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].level, "Fehler");
  assert.match(findings[0].message, /\\leaked/);
});

test("multi-backtick inline code and unclosed backticks are handled safely", () => {
  const text = [
    kopf,
    "Inline ``$\\nope$`` und ``` `$\\nope$` ``` werden übersprungen.",
    "Offenes `Backtick hindert $\\kaputt$ nicht.",
  ].join("\n");
  const findings = checkText(text);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 6);
  assert.match(findings[0].message, /\\kaputt/);
});

test("tilde code fences (3 and 4 tildes) skip formulas and keep line numbers", () => {
  const text = [
    kopf,
    "~~~python",
    "$\\nope$",
    "~~~",
    "~~~~md",
    "~~~",
    "$\\nope$",
    "~~~~",
    "$\\danach$",
  ].join("\n");
  const findings = checkText(text);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 12);
  assert.match(findings[0].message, /\\danach/);
});

test("unclosed display math $$ is reported at its opening line", () => {
  const findings = checkText(`${kopf}Text\n$$\na + b\n`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 5);
  assert.equal(findings[0].level, "Fehler");
  assert.match(findings[0].message, /nicht geschlossenes \$\$/);
});

test("CLI returns exit 2 on missing arguments or nonexistent path", () => {
  const script = fileURLToPath(new URL("./pruefe-katex.mjs", import.meta.url));
  const noArgs = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(noArgs.status, 2);
  assert.match(noArgs.stderr, /Aufruf:/);

  const missing = spawnSync(process.execPath, [script, "/tmp/gibt-es-nicht-katex-99999.md"], {
    encoding: "utf8",
  });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /gibt es nicht/);
});
