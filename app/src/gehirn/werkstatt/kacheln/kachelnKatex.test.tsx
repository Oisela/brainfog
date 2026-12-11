// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RegieDrehbuchBuehne } from "./RegieUndMiniBuehne";
import { renderVorlagenKachelB } from "./VorlagenKachelnB";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KACHELN_DIR = import.meta.dirname;

describe("KaTeX escaping in kacheln JSX text attributes", () => {
  it("contains no accidental double-backslash LaTeX commands in JSX text string attributes", () => {
    const files = readdirSync(KACHELN_DIR)
      .filter((f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx"))
      .sort();
    expect(files.length).toBeGreaterThanOrEqual(4);

    // JSX string attributes (`text="..."` / `text='...'`) do not unescape backslashes;
    // `\\cmd` is handed literally to KaTeX as a line break `\\` followed by italic `cmd`.
    // Matrix row breaks (`\\ ` followed by space/newline) remain allowed.
    const jsxTextAttr = /\btext=(?:"([^"]*)"|'([^']*)')/g;
    const escapedLatexCmd = /\\\\(?:[A-Za-z]|[,;:!%{}|])/;
    const hits: string[] = [];

    for (const file of files) {
      const src = readFileSync(join(KACHELN_DIR, file), "utf8");
      for (const m of src.matchAll(jsxTextAttr)) {
        const value = m[1] ?? m[2] ?? "";
        if (escapedLatexCmd.test(value)) {
          const line = src.slice(0, m.index).split("\n").length;
          hits.push(`${file}:${line}: ${value}`);
        }
      }
    }

    expect(hits).toEqual([]);
  });

  describe("renders fixed formulas without literal double-backslash breaks", () => {
    let host: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
    });

    afterEach(async () => {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    });

    const texAnnotations = () =>
      Array.from(host.querySelectorAll('annotation[encoding="application/x-tex"]')).map(
        (el) => el.textContent ?? "",
      );

    it("renders focal length unit in StrahlengangKachel without broken \\\\text", async () => {
      await act(async () => {
        root.render(<>{renderVorlagenKachelB("strahlengang", "B")}</>);
      });
      const tex = texAnnotations();
      expect(tex).toContain("f = 2{,}0\\text{ cm}");
      expect(tex.some((t) => t.includes("\\\\text"))).toBe(false);
    });

    it("renders Brewster MC and solution header in RegieUndMiniBuehne without broken \\\\theta or \\\\to", async () => {
      for (const [szene, expected] of [
        ["tafel-mc-brewster", "R_p(\\theta_B) = 0"],
        ["loesung-1a", "n_1=1{,}00 \\to n_2=1{,}52"],
      ] as const) {
        await act(async () => {
          root.render(
            <RegieDrehbuchBuehne
              variante={{
                id: szene,
                label: "A",
                titel: szene,
                leitsatz: "",
                merkmale: [],
                schritte: [{ wann: "1", wo: "Tafel rechts", tutorSagt: "", kachelAktion: "", szene }],
              }}
            />,
          );
        });
        const tex = texAnnotations();
        expect(tex).toContain(expected);
        expect(tex.some((t) => /\\\\[A-Za-z]/.test(t))).toBe(false);
      }
    });
  });
});
