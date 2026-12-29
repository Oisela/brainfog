import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const APP_SRC = fileURLToPath(new URL(".", import.meta.url));
const EXTS = [".ts", ".tsx", ".js", ".jsx", "/index.ts", "/index.tsx", "/index.js", "/index.jsx"];

function collectPlatzFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectPlatzFiles(full));
    else if (name.endsWith(".platz.tsx")) out.push(full);
  }
  return out;
}

/** Static runtime import/export specifiers of a TS/TSX file (ignores `import type`, `export type`, dynamic `import()`). */
function staticRuntimeSpecifiers(file: string): string[] {
  const code = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const specs: string[] = [];
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const clause = stmt.importClause;
      if (clause?.isTypeOnly) continue;
      if (clause && !clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        if (clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((e) => e.isTypeOnly)) continue;
      }
      specs.push(stmt.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
      if (stmt.isTypeOnly) continue;
      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        if (stmt.exportClause.elements.length > 0 && stmt.exportClause.elements.every((e) => e.isTypeOnly)) continue;
      }
      specs.push(stmt.moduleSpecifier.text);
    }
  }
  return specs;
}

function resolveLocal(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) return null;
  const base = resolve(dirname(fromFile), spec);
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ext of EXTS) {
    const candidate = base + ext;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function buildStartupGraph(): { files: Map<string, string[]>; packages: Map<string, string[]> } {
  const roots = [
    join(APP_SRC, "main.tsx"),
    join(APP_SRC, "App.tsx"),
    join(APP_SRC, "layout/LiveMarke.tsx"),
    join(APP_SRC, "feedback/einhaengen.tsx"),
    ...collectPlatzFiles(APP_SRC),
  ];
  const files = new Map<string, string[]>();
  const packages = new Map<string, string[]>();
  const queue: { file: string; chain: string[] }[] = [];

  for (const root of roots) {
    const rel = relative(APP_SRC, root).replaceAll("\\", "/");
    if (!files.has(rel)) {
      files.set(rel, [rel]);
      queue.push({ file: root, chain: [rel] });
    }
  }

  while (queue.length > 0) {
    const { file, chain } = queue.shift()!;
    if (!/\.(tsx?|jsx?)$/.test(file)) continue;
    for (const spec of staticRuntimeSpecifiers(file)) {
      if (spec.endsWith(".css")) continue;
      const resolved = resolveLocal(file, spec);
      if (!resolved) {
        if (!spec.startsWith(".") && !packages.has(spec)) packages.set(spec, [...chain, spec]);
        continue;
      }
      const rel = relative(APP_SRC, resolved).replaceAll("\\", "/");
      if (!files.has(rel)) {
        const nextChain = [...chain, rel];
        files.set(rel, nextChain);
        queue.push({ file: resolved, chain: nextChain });
      }
    }
  }
  return { files, packages };
}

describe("startup bundle static import graph (TE7)", () => {
  const { files, packages } = buildStartupGraph();

  it("loads 0 @codemirror/* packages statically at app start", () => {
    const hits = [...packages.entries()]
      .filter(([pkg]) => pkg.startsWith("@codemirror/"))
      .map(([pkg, chain]) => `${pkg}: ${chain.join(" -> ")}`);
    expect(hits).toEqual([]);
  });

  it.each([
    "brett/BrettFlaeche.tsx",
    "brett/stift/SchreibLeinwand.tsx",
    "ansichten/PdfFenster.tsx",
    "lernen/Lernen.tsx",
    "brett/kacheln/Loesungsblatt.tsx",
  ])("does not load %s statically at app start", (forbidden) => {
    const chain = files.get(forbidden);
    expect(chain, chain ? `unexpected static import chain: ${chain.join(" -> ")}` : undefined).toBeUndefined();
  });
});
