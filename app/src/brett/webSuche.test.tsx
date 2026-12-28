// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { speichereSuchmaschine } from "../einstellungen/suchmaschine";
import { filtereLinks, klassifiziereWebEingabe, sammleVorhandeneLinks } from "./webSuche";
import { WebEingabe } from "./WebEingabe";
import type { BrettLiegend } from "../../../typen/BrettLiegend";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("klassifiziereWebEingabe (FB3005)", () => {
  it("classifies empty input as leer", () => {
    expect(klassifiziereWebEingabe("")).toEqual({ art: "leer" });
    expect(klassifiziereWebEingabe("   ")).toEqual({ art: "leer" });
  });

  it("accepts public http(s) URLs and bare public domains", () => {
    expect(klassifiziereWebEingabe("https://arxiv.org/abs/2301.07041")).toEqual({
      art: "url",
      url: "https://arxiv.org/abs/2301.07041",
    });
    expect(klassifiziereWebEingabe("http://example.org/test")).toEqual({
      art: "url",
      url: "http://example.org/test",
    });
    expect(klassifiziereWebEingabe("arxiv.org/abs/2301.07041")).toEqual({
      art: "url",
      url: "https://arxiv.org/abs/2301.07041",
    });
    expect(klassifiziereWebEingabe("de.wikipedia.org/wiki/Optik")).toEqual({
      art: "url",
      url: "https://de.wikipedia.org/wiki/Optik",
    });
    expect(klassifiziereWebEingabe("example.org:8080/a")).toEqual({
      art: "url",
      url: "https://example.org:8080/a",
    });
  });

  it("rejects dangerous schemes and private/local addresses", () => {
    for (const bad of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,hi",
      "vbscript:msgbox(1)",
      "about:blank",
      "mailto:a@b.de",
      "ftp://example.org/a",
      "http://localhost/",
      "http://127.0.0.1/admin",
      "http://192.168.1.1/",
      "https://user:pass@example.org/",
      "localhost",
      "router.local",
      "127.0.0.1/admin",
    ]) {
      expect(klassifiziereWebEingabe(bad).art, bad).toBe("fehler");
    }
  });

  it("treats normal text and colons without a URL scheme as a search query", () => {
    expect(klassifiziereWebEingabe("Quantenmechanik")).toEqual({ art: "suche", begriff: "Quantenmechanik" });
    expect(klassifiziereWebEingabe("Maxwell Gleichungen")).toEqual({ art: "suche", begriff: "Maxwell Gleichungen" });
    expect(klassifiziereWebEingabe("E=mc^2")).toEqual({ art: "suche", begriff: "E=mc^2" });
    expect(klassifiziereWebEingabe("Definition: Energie")).toEqual({ art: "suche", begriff: "Definition: Energie" });
    expect(klassifiziereWebEingabe("Satz: Pythagoras")).toEqual({ art: "suche", begriff: "Satz: Pythagoras" });
    expect(klassifiziereWebEingabe("Data: Messung")).toEqual({ art: "suche", begriff: "Data: Messung" });
    expect(klassifiziereWebEingabe("File: x")).toEqual({ art: "suche", begriff: "File: x" });
    expect(klassifiziereWebEingabe("site:arxiv.org Quanten")).toEqual({ art: "suche", begriff: "site:arxiv.org Quanten" });
    expect(klassifiziereWebEingabe("site:arxiv.org")).toEqual({ art: "suche", begriff: "site:arxiv.org" });
  });
});

describe("sammleVorhandeneLinks & filtereLinks (FB3005)", () => {
  const ELEMENTE: BrettLiegend[] = [
    { art: "web", id: "W1", url: "https://arxiv.org/abs/2301.07041", titel: "Quanteneffekte", x: 0, y: 0, b: 40, h: 30, wer: "ich" },
    { art: "web", id: "W2", url: "https://arxiv.org/abs/2301.07041", x: 10, y: 10, b: 40, h: 30, wer: "ich" },
    {
      art: "text",
      id: "T1",
      text: "Siehe [Wikipedia Optik](https://de.wikipedia.org/wiki/Optik) und auch https://example.org/skript.",
      x: 0,
      y: 40,
      wer: "ich",
    },
    {
      art: "text",
      id: "T2",
      text: "Intern http://127.0.0.1/secret nicht aufnehmen.",
      x: 0,
      y: 50,
      wer: "ich",
    },
  ];

  it("collects unique public links from web and text tiles", () => {
    const links = sammleVorhandeneLinks(ELEMENTE);
    expect(links).toEqual([
      { url: "https://arxiv.org/abs/2301.07041", titel: "Quanteneffekte", domain: "arxiv.org" },
      { url: "https://de.wikipedia.org/wiki/Optik", titel: "Wikipedia Optik", domain: "de.wikipedia.org" },
      { url: "https://example.org/skript", titel: "example.org", domain: "example.org" },
    ]);
  });

  it("preserves balanced parentheses in URLs across web tiles, markdown links, and raw text", () => {
    const IMPULS = "https://de.wikipedia.org/wiki/Impuls_(Physik)";
    expect(
      sammleVorhandeneLinks([
        { art: "web", id: "W1", url: IMPULS, titel: "Impuls", x: 0, y: 0, b: 40, h: 30, wer: "ich" },
      ]),
    ).toEqual([{ url: IMPULS, titel: "Impuls", domain: "de.wikipedia.org" }]);

    expect(
      sammleVorhandeneLinks([
        { art: "text", id: "T1", text: `Siehe [Impuls](${IMPULS}).`, x: 0, y: 0, wer: "ich" },
      ]),
    ).toEqual([{ url: IMPULS, titel: "Impuls", domain: "de.wikipedia.org" }]);

    expect(
      sammleVorhandeneLinks([
        {
          art: "text",
          id: "T2",
          text: `Vgl. (${IMPULS}) und (https://example.org/skript).`,
          x: 0,
          y: 0,
          wer: "ich",
        },
      ]),
    ).toEqual([
      { url: IMPULS, titel: "de.wikipedia.org", domain: "de.wikipedia.org" },
      { url: "https://example.org/skript", titel: "example.org", domain: "example.org" },
    ]);
  });

  it("filters links by title, domain, or URL ignoring case and umlauts", () => {
    const links = sammleVorhandeneLinks([
      { art: "web", id: "W1", url: "https://physik.example.org/waerme", titel: "Wärmelehre", x: 0, y: 0, b: 40, h: 30, wer: "ich" },
      { art: "web", id: "W2", url: "https://de.wikipedia.org/wiki/Optik", titel: "Optik", x: 0, y: 0, b: 40, h: 30, wer: "ich" },
    ]);
    expect(filtereLinks(links, "warme")).toHaveLength(1);
    expect(filtereLinks(links, "warme")[0].titel).toBe("Wärmelehre");
    expect(filtereLinks(links, "wikipedia optik")).toHaveLength(1);
    expect(filtereLinks(links, "gibt-es-nicht")).toEqual([]);
  });
});

describe("WebEingabe (FB3005)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    speichereSuchmaschine("duckduckgo");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  const LINKS = [
    { url: "https://de.wikipedia.org/wiki/Optik", titel: "Optik – Wikipedia", domain: "de.wikipedia.org" },
    { url: "https://arxiv.org/abs/2301.07041", titel: "Quanteneffekte", domain: "arxiv.org" },
  ];

  async function tippe(feld: HTMLInputElement, wert: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows matching existing links and the configured search engine action for text queries", async () => {
    speichereSuchmaschine("google");
    const waehleUrl = vi.fn();
    const suche = vi.fn();
    const abbrechen = vi.fn();
    await act(async () =>
      root.render(
        <WebEingabe
          links={LINKS}
          posLinks={40}
          posOben={60}
          onWaehleUrl={waehleUrl}
          onSuche={suche}
          onAbbrechen={abbrechen}
        />,
      ),
    );
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    await tippe(feld, "Optik");

    expect(box.textContent).toContain("Optik – Wikipedia");
    expect(box.textContent).not.toContain("Quanteneffekte");
    expect(box.textContent).toContain("Mit Google suchen");

    // Enter without arrow-selecting a link opens the search engine URL instead of adding a tile.
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(suche).toHaveBeenCalledExactlyOnceWith("https://www.google.com/search?q=Optik");
    expect(waehleUrl).not.toHaveBeenCalled();

    // Clicking the search row also triggers onSuche.
    suche.mockClear();
    const sucheKnopf = box.querySelector<HTMLButtonElement>(".brett-web-suche-zeile")!;
    await act(async () => sucheKnopf.click());
    expect(suche).toHaveBeenCalledExactlyOnceWith("https://www.google.com/search?q=Optik");
    expect(waehleUrl).not.toHaveBeenCalled();
  });

  it("offers search alongside URL for bare domains without a scheme, and hides search for full URLs", async () => {
    const waehleUrl = vi.fn();
    const suche = vi.fn();
    await act(async () =>
      root.render(
        <WebEingabe
          links={LINKS}
          posLinks={40}
          posOben={60}
          onWaehleUrl={waehleUrl}
          onSuche={suche}
          onAbbrechen={vi.fn()}
        />,
      ),
    );
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    await tippe(feld, "Node.js");
    expect(box.textContent).toContain("Mit DuckDuckGo suchen: „Node.js“");

    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(waehleUrl).toHaveBeenCalledExactlyOnceWith("https://Node.js");
    expect(suche).not.toHaveBeenCalled();

    waehleUrl.mockClear();
    await act(async () => box.querySelector<HTMLButtonElement>(".brett-web-suche-zeile")!.click());
    expect(suche).toHaveBeenCalledExactlyOnceWith("https://duckduckgo.com/?q=Node.js");
    expect(waehleUrl).not.toHaveBeenCalled();

    await tippe(feld, "https://example.org/artikel");
    expect(box.querySelector(".brett-web-suche-zeile")).toBeNull();
  });

  it("selects an existing link with ArrowDown + Enter or click", async () => {
    const waehleUrl = vi.fn();
    await act(async () =>
      root.render(
        <WebEingabe
          links={LINKS}
          posLinks={40}
          posOben={60}
          onWaehleUrl={waehleUrl}
          onSuche={vi.fn()}
          onAbbrechen={vi.fn()}
        />,
      ),
    );
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    await tippe(feld, "Optik");
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(waehleUrl).toHaveBeenCalledExactlyOnceWith("https://de.wikipedia.org/wiki/Optik");

    waehleUrl.mockClear();
    await act(async () => box.querySelector<HTMLButtonElement>('[role="option"]')!.click());
    expect(waehleUrl).toHaveBeenCalledExactlyOnceWith("https://de.wikipedia.org/wiki/Optik");
  });

  it("keeps blocked/invalid schemes as error and never searches them", async () => {
    const waehleUrl = vi.fn();
    const suche = vi.fn();
    await act(async () =>
      root.render(
        <WebEingabe
          links={LINKS}
          posLinks={40}
          posOben={60}
          onWaehleUrl={waehleUrl}
          onSuche={suche}
          onAbbrechen={vi.fn()}
        />,
      ),
    );
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    await tippe(feld, "javascript:alert(1)");
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(waehleUrl).not.toHaveBeenCalled();
    expect(suche).not.toHaveBeenCalled();
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("http");
  });

  it("closes on Escape without choosing a URL", async () => {
    const abbrechen = vi.fn();
    await act(async () =>
      root.render(
        <WebEingabe
          links={LINKS}
          posLinks={40}
          posOben={60}
          onWaehleUrl={vi.fn()}
          onSuche={vi.fn()}
          onAbbrechen={abbrechen}
        />,
      ),
    );
    const feld = box.querySelector<HTMLInputElement>('input[aria-label="Webseite / Link (URL)"]')!;
    await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(abbrechen).toHaveBeenCalledTimes(1);
  });

  it("keeps the input in static flex flow instead of absolute .brett-eigen positioning (#3099)", async () => {
    const stil = document.createElement("style");
    // Production bundle order: flaeche.css is imported before brett.css in BrettFlaeche.tsx.
    stil.textContent =
      readFileSync("src/brett/flaeche.css", "utf8") + "\n" + readFileSync("src/brett/brett.css", "utf8");
    document.head.appendChild(stil);
    try {
      await act(async () =>
        root.render(
          <WebEingabe
            links={LINKS}
            posLinks={40}
            posOben={60}
            onWaehleUrl={vi.fn()}
            onSuche={vi.fn()}
            onAbbrechen={vi.fn()}
          />,
        ),
      );
      const feld = box.querySelector<HTMLInputElement>(".brett-web-feld")!;
      expect(feld).not.toBeNull();
      expect(feld.classList.contains("brett-eigen")).toBe(false);
      expect(getComputedStyle(feld).position).toBe("static");
    } finally {
      stil.remove();
    }
  });
});
