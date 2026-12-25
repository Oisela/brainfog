import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const tokensCss = lies("./tokens.css");
const layoutCss = lies("../layout/layout.css");

const ERWARTETE_SKALA: Record<string, string> = {
  "--z-grund": "0",
  "--z-inhalt": "1",
  "--z-leiste": "2",
  "--z-vollbild": "10",
  "--z-schwebend": "30",
  "--z-dialog": "40",
  "--z-pause": "50",
  "--z-entwicklung": "100",
  "--z-feedback": "200",
};

const ERLAUBTE_Z_TOKENS = Object.keys(ERWARTETE_SKALA);

function sammleCssDateien(ordner: string): string[] {
  const ergebnis: string[] = [];
  for (const datei of readdirSync(ordner)) {
    const voll = join(ordner, datei);
    if (statSync(voll).isDirectory()) {
      ergebnis.push(...sammleCssDateien(voll));
    } else if (datei.endsWith(".css") && !datei.endsWith("tokens.css")) {
      ergebnis.push(voll);
    }
  }
  return ergebnis;
}

describe("Ebenen-Skala (--z-*) und Scrollflächen (UI-EBENEN)", () => {
  it("definiert die Ebenen-Skala vollständig in tokens.css (D5)", () => {
    for (const [token, wert] of Object.entries(ERWARTETE_SKALA)) {
      const muster = new RegExp(`${token}:\\s*${wert};`);
      expect(tokensCss).toMatch(muster);
    }
  });

  it("alle z-index-Werte nutzen ausschließlich erlaubte --z-*-Tokens", () => {
    const appSrc = fileURLToPath(new URL("..", import.meta.url));
    const dateien = sammleCssDateien(appSrc);

    const ungueltige: string[] = [];
    for (const datei of dateien) {
      const inhalt = readFileSync(datei, "utf8");
      const zeilen = inhalt.split("\n");
      zeilen.forEach((zeile, idx) => {
        const treffer = /\bz-index:\s*var\((--[\w-]+)\)/.exec(zeile);
        if (treffer) {
          const token = treffer[1];
          if (!ERLAUBTE_Z_TOKENS.includes(token)) {
            ungueltige.push(`${datei}:${idx + 1}: unbekanntes Token ${token}`);
          }
        }
      });
    }

    expect(ungueltige).toEqual([]);
  });

  it("scrollbar-gutter: stable ist auf dem Hauptbereich definiert (D8)", () => {
    expect(layoutCss).toMatch(/\.hauptbereich\s*\{[^}]*scrollbar-gutter:\s*stable;/);
  });

  it("scrollbar-gutter: stable ist auf den vertikalen Scrollflächen definiert (D8)", () => {
    const ziele: Array<{ datei: string; selektoren: string[] }> = [
      { datei: "../layout/reiter-links.css", selektoren: [".reiter-verlauf"] },
      {
        datei: "../schreiben/schreiben.css",
        selektoren: [".schreiben-start", ".schreiben .notiz-bogen", ".schreiben-rand"],
      },
      { datei: "../tag/home.css", selektoren: [".home-aufbau", ".ansicht.heute .home-aufbau"] },
      { datei: "../zettel/zettel.css", selektoren: [".zettel-tutor-koerper"] },
      {
        datei: "../gehirn/werkstatt/cortex-werkstatt.css",
        selektoren: [".cw-c3d-inspector-fs", ".cw-hflow-pop-inhalt"],
      },
    ];

    const fehlend: string[] = [];
    for (const { datei, selektoren } of ziele) {
      const css = lies(datei);
      for (const selektor of selektoren) {
        const escaped = selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const muster = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`);
        const treffer = muster.exec(css);
        if (!treffer) {
          fehlend.push(`${datei}: Regel ${selektor} nicht gefunden`);
        } else {
          if (!/overflow-y:\s*auto;/.test(treffer[1])) {
            fehlend.push(`${datei}: ${selektor} hat kein overflow-y: auto;`);
          }
          if (!/scrollbar-gutter:\s*stable;/.test(treffer[1])) {
            fehlend.push(`${datei}: ${selektor} fehlt scrollbar-gutter: stable;`);
          }
        }
      }
    }

    expect(fehlend).toEqual([]);

    // Der Ziehgriff .reiter-griff liegt absolut am rechten Rand von .reiter-links:
    // ein Gutter dort würde ihn vom Rand wegschieben.
    const reiterCss = lies("../layout/reiter-links.css");
    const reiterBlock = /(?:^|\n)\.reiter-links\s*\{([^}]*)\}/.exec(reiterCss);
    expect(reiterBlock).not.toBeNull();
    expect(reiterBlock![1]).not.toMatch(/overflow-y:\s*auto;/);
    expect(reiterBlock![1]).not.toMatch(/scrollbar-gutter:\s*stable;/);

    // .home-aufbau reserviert seinen eigenen Gutter; .hauptbereich darf keinen zweiten hinzufügen.
    // Ohne ">" wegen <Buehne> zwischen .hauptbereich und .ansicht.heute (wie explorer/lernen/wiederholen).
    const homeCss = lies("../tag/home.css");
    expect(homeCss).toMatch(/\.hauptbereich:has\(\.ansicht\.heute\)\s*\{[^}]*scrollbar-gutter:\s*auto;/);
  });
});
