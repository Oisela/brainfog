// The overview in its sheet, in real layout: whether it fills the sheet and where its scroll area ends
// needs a browser, which happy-dom is not. Runs where Playwright with Chromium can be required
// (as Tabelle.browser.test.tsx) and is skipped otherwise.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const CSS = ["../design/tokens.css", "../design/base.css", "../layout/layout.css", "./notizen.css"].map(lies).join("\n");
// The markup of Notizen.tsx and NotizenUebersicht.tsx, long enough to scroll.
const SEITE =
  `<div class="shell" style="height:100vh"><main class="hauptbereich"><div class="notizen-flaeche"><div class="notizen-inhalt"><div class="notiz-bogen">` +
  `<section class="ansicht notizen-liste"><header class="ansicht-kopf"><h1>Notizen</h1></header>${"<p>Eine Notiz</p>".repeat(80)}</section>` +
  `</div></div></div></main></div>`;

let chromium: any;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

describe.skipIf(!chromium)("Notizen-Übersicht im Bogen (Browser)", () => {
  let browser: any;
  let page: any;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  it.each([
    [800, 560],
    [1280, 800],
    [1920, 1080],
  ])("%i x %i: fills the sheet, scrolls at its edge, no sideways overflow", async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.setContent(`<!doctype html><html><head><style>${CSS}</style></head><body style="margin:0">${SEITE}</body></html>`);
    const mess = await page.evaluate(() => {
      const bogen = document.querySelector<HTMLElement>(".notiz-bogen")!;
      const liste = document.querySelector<HTMLElement>(".notizen-liste")!;
      const innen = bogen.getBoundingClientRect().left + bogen.clientLeft;
      const r = liste.getBoundingClientRect();
      return {
        links: r.left - innen,
        rechts: innen + bogen.clientWidth - r.right,
        scrollt: liste.scrollHeight > liste.clientHeight,
        quer: [".hauptbereich", ".notiz-bogen", ".notizen-liste"].filter((s) => {
          const e = document.querySelector(s)!;
          return e.scrollWidth > e.clientWidth;
        }),
      };
    });
    expect(mess).toEqual({ links: 0, rechts: 0, scrollt: true, quer: [] });
  });
});
