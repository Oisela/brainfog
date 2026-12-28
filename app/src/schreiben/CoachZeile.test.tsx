// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { berechneMenuePosition, CoachZeile } from "./CoachZeile";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const ZAEHLUNG = { woerter: 0, verlangt: null } as never;
const OHNE_VERBINDUNG = "Es fehlt eine KI-Verbindung.";

describe("Coach-Zeile ohne KI-Verbindung (Testpunkt 27)", () => {
  it("Sätze: says in one line that the connection is missing", async () => {
    await act(async () =>
      root.render(
        <CoachZeile stufe="saetze" onStufe={() => {}} zaehlung={ZAEHLUNG} marken={null} ki={{ gefragt: 0, kosten_usd: 0, fehler: OHNE_VERBINDUNG }} />,
      ),
    );
    expect(el.querySelector('[data-testid="coach-ki"]')!.textContent).toBe(`KI: ${OHNE_VERBINDUNG}`);
  });

  it("Überdenken: says it too", async () => {
    await act(async () =>
      root.render(
        <CoachZeile
          stufe="woerter"
          onStufe={() => {}}
          zaehlung={ZAEHLUNG}
          marken={null}
          ueber={{ laeuft: false, anmerkungen: 0, vorschlaege: 0, fehler: OHNE_VERBINDUNG }}
        />,
      ),
    );
    expect(el.querySelector('[data-testid="coach-ueber-fehler"]')!.textContent).toBe(`Überdenken: ${OHNE_VERBINDUNG}`);
  });

  it("the same cause stands once, not as KI and Überdenken (UI5)", async () => {
    await act(async () =>
      root.render(
        <CoachZeile
          stufe="saetze"
          onStufe={() => {}}
          zaehlung={ZAEHLUNG}
          marken={null}
          ki={{ gefragt: 0, kosten_usd: 0, fehler: OHNE_VERBINDUNG }}
          ueber={{ laeuft: false, anmerkungen: 0, vorschlaege: 0, fehler: OHNE_VERBINDUNG }}
        />,
      ),
    );
    expect(el.querySelector('[data-testid="coach-ki"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="coach-ueber-fehler"]')).toBeNull();
  });

  it("Wörter without errors stays quiet", async () => {
    await act(async () =>
      root.render(<CoachZeile stufe="woerter" onStufe={() => {}} zaehlung={ZAEHLUNG} marken={null} ki={null} />),
    );
    expect(el.querySelector('[data-testid="coach-ki"]')).toBeNull();
    expect(el.querySelector('[data-testid="coach-ueber-fehler"]')).toBeNull();
  });

  it("keeps verlangt free of negative left margin when wrapped inside Dateien (#1689)", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/design/base.css", "src/schreiben/schreiben.css", "src/explorer/explorer.css"]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    el.className = "explorer-md";
    const huelle = document.createElement("div");
    huelle.className = "explorer-md-coach";
    el.appendChild(huelle);
    const subRoot = createRoot(huelle);
    try {
      await act(async () =>
        subRoot.render(
          <CoachZeile
            stufe="woerter"
            onStufe={() => {}}
            zaehlung={ZAEHLUNG}
            marken={null}
            onRand={() => {}}
            verlangt="150 bis 400 Wörter ohne Literaturverzeichnis"
          />,
        ),
      );
      const woerter = huelle.querySelector<HTMLElement>(".coach-woerter")!;
      const verlangt = huelle.querySelector<HTMLElement>(".coach-verlangt")!;
      expect(getComputedStyle(woerter).display).toBe("inline-flex");
      expect(getComputedStyle(verlangt).marginLeft).toMatch(/^(|0(px)?)$/);
      expect(readFileSync("src/schreiben/schreiben.css", "utf8")).not.toMatch(/\.coach-verlangt\s*\{[^}]*margin-left/);
    } finally {
      act(() => subRoot.unmount());
      stil.remove();
    }
  });

  it("keeps space inside 'Das Wort „…“ stimmt' button inside Dateien (#1729)", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/design/base.css", "src/schreiben/schreiben.css", "src/explorer/explorer.css"]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    el.className = "explorer-md";
    const huelle = document.createElement("div");
    huelle.className = "explorer-md-coach";
    el.appendChild(huelle);
    const subRoot = createRoot(huelle);
    try {
      await act(async () =>
        subRoot.render(
          <CoachZeile
            stufe="woerter"
            onStufe={() => {}}
            zaehlung={ZAEHLUNG}
            marken={null}
            wort="Tippfehler"
            onWortStimmt={() => {}}
          />,
        ),
      );
      const wortKnopf = huelle.querySelector<HTMLButtonElement>('[data-testid="coach-wort-stimmt"]')!;
      expect(getComputedStyle(wortKnopf).display).toBe("inline-block");
      expect(wortKnopf.textContent).toBe("Das Wort „Tippfehler“ stimmt");
    } finally {
      act(() => subRoot.unmount());
      stil.remove();
    }
  });

  it("renders mark count & jump hint as clickable button triggering onSpringe (#1729)", async () => {
    const onSpringe = vi.fn();
    await act(async () =>
      root.render(
        <CoachZeile
          stufe="woerter"
          onStufe={() => {}}
          zaehlung={ZAEHLUNG}
          marken={{ marken: [{ start: 0, end: 3, word: "dan", art: "wort", frage: "", right: "dann" }], wortliste: true, fehler: null }}
          onSpringe={onSpringe}
        />,
      ),
    );
    const springen = el.querySelector<HTMLButtonElement>('[data-testid="coach-marken"]')!;
    expect(springen.tagName).toBe("BUTTON");
    expect(springen.type).toBe("button");
    expect(springen.textContent).toContain("1 Marke, springen");
    await act(async () => springen.click());
    expect(onSpringe).toHaveBeenCalledTimes(1);
  });

  it("renders a visible 'Korrigieren' button that activates the coach when off and triggers correction (#2445)", async () => {
    const onStufe = vi.fn();
    const onSpringe = vi.fn();
    await act(async () =>
      root.render(
        <CoachZeile stufe="aus" onStufe={onStufe} zaehlung={ZAEHLUNG} marken={null} onSpringe={onSpringe} />,
      ),
    );
    const knopf = el.querySelector<HTMLButtonElement>('[data-testid="coach-korrigieren"]')!;
    expect(knopf).not.toBeNull();
    expect(knopf.textContent).toBe("Korrigieren");
    await act(async () => knopf.click());
    expect(onStufe).toHaveBeenCalledWith("woerter");
    expect(onSpringe).toHaveBeenCalledTimes(1);

    // When already active, clicking Korrigieren jumps straight to the next mark without changing stage.
    onStufe.mockClear();
    onSpringe.mockClear();
    await act(async () =>
      root.render(
        <CoachZeile stufe="saetze" onStufe={onStufe} zaehlung={ZAEHLUNG} marken={null} onSpringe={onSpringe} />,
      ),
    );
    await act(async () => el.querySelector<HTMLButtonElement>('[data-testid="coach-korrigieren"]')!.click());
    expect(onStufe).not.toHaveBeenCalled();
    expect(onSpringe).toHaveBeenCalledTimes(1);
  });

  it("shows an unobtrusive info hint toggle ('?') explaining how to trigger corrections (#2445)", async () => {
    await act(async () =>
      root.render(<CoachZeile stufe="woerter" onStufe={() => {}} zaehlung={ZAEHLUNG} marken={null} onSpringe={() => {}} />),
    );
    const infoKnopf = el.querySelector<HTMLButtonElement>('[data-testid="coach-info-knopf"]')!;
    expect(infoKnopf).not.toBeNull();
    expect(infoKnopf.getAttribute("aria-expanded")).toBe("false");
    expect(infoKnopf.title).toContain("Korrigieren");
    expect(el.querySelector('[data-testid="coach-info"]')).toBeNull();

    await act(async () => infoKnopf.click());
    expect(infoKnopf.getAttribute("aria-expanded")).toBe("true");
    const hinweis = el.querySelector('[data-testid="coach-info"]')!;
    expect(hinweis).not.toBeNull();
    expect(hinweis.textContent).toContain("Korrigieren");

    await act(async () => infoKnopf.click());
    expect(el.querySelector('[data-testid="coach-info"]')).toBeNull();
  });

  it("opens CoachEinstellungsMenue via portal outside clipping containers, persists quality and default stage, and closes on Esc (#3020)", async () => {
    localStorage.clear();
    await act(async () =>
      root.render(<CoachZeile stufe="woerter" onStufe={() => {}} zaehlung={ZAEHLUNG} marken={null} onSpringe={() => {}} />),
    );
    const knopf = el.querySelector<HTMLButtonElement>('[data-testid="coach-einstellungen-knopf"]')!;
    expect(knopf).not.toBeNull();
    expect(knopf.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector('[data-testid="coach-einstellungen-menue"]')).toBeNull();

    await act(async () => knopf.click());
    expect(knopf.getAttribute("aria-expanded")).toBe("true");
    const menue = document.querySelector<HTMLElement>('[data-testid="coach-einstellungen-menue"]')!;
    expect(menue).not.toBeNull();
    expect(menue.parentElement).toBe(document.body);
    expect(el.contains(menue)).toBe(false);
    // Focus moves into the portaled popover on open.
    expect(menue.contains(document.activeElement)).toBe(true);
    expect(menue.querySelector('[data-testid="coach-qualitaet-sanft"]')?.getAttribute("aria-pressed")).toBe("true");
    // Unset quality explains honestly that „Überdenken“ still uses „Ausgewogen“.
    expect(menue.querySelector('[data-testid="coach-qualitaet-hilfe"]')?.textContent).toContain("Überdenken");

    await act(async () => menue.querySelector<HTMLButtonElement>('[data-testid="coach-qualitaet-gruendlich"]')!.click());
    expect(localStorage.getItem("lern.schreiben.qualitaet")).toBe("gruendlich");
    expect(menue.querySelector('[data-testid="coach-qualitaet-gruendlich"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(menue.querySelector('[data-testid="coach-qualitaet-hilfe"]')?.textContent).toContain("hoher Aufwand");

    await act(async () => menue.querySelector<HTMLButtonElement>('[data-testid="coach-standard-saetze"]')!.click());
    expect(localStorage.getItem("lern.schreiben.stufe")).toBe("saetze");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-testid="coach-einstellungen-menue"]')).toBeNull();
    expect(knopf.getAttribute("aria-expanded")).toBe("false");
    // Focus returns to the trigger button after Escape.
    expect(document.activeElement).toBe(knopf);
  });

  it("clamps portaled coach settings popover inside viewport vertically and horizontally (#3020)", () => {
    // Low space above inside a short tile flips below instead of clipping the top edge.
    const kurz = berechneMenuePosition(
      { top: 120, bottom: 148, left: 40, right: 70 },
      { width: 260, height: 237 },
      { width: 800, height: 720 },
      "oben",
      "links",
    );
    expect(kurz.seite).toBe("unten");
    expect(kurz.top).toBe(152);
    expect(kurz.left).toBe(40);

    // Narrow viewport right edge clamps the menu inside 8px margins.
    const schmal = berechneMenuePosition(
      { top: 300, bottom: 328, left: 360, right: 390 },
      { width: 260, height: 237 },
      { width: 420, height: 720 },
      "oben",
      "links",
    );
    expect(schmal.left).toBe(420 - 260 - 8);
    expect(schmal.top).toBeGreaterThanOrEqual(8);
  });

  it("keeps selected .auswahl button color readable when loaded with tutor-seite.css (#3020)", async () => {
    const stil = document.createElement("style");
    stil.textContent = [
      "src/design/tokens.css",
      "src/design/base.css",
      "src/schreiben/schreiben.css",
      "src/brett/brett.css",
      "src/tutor/tutor-seite.css",
    ]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    const kopf = document.createElement("div");
    kopf.className = "wb-kopf-ansicht";
    const steuerung = document.createElement("div");
    steuerung.className = "brett-steuerung";
    const anker = document.createElement("span");
    anker.className = "coach-menue-anker";
    const ausloeser = document.createElement("button");
    ausloeser.className = "brett-coach-menue-knopf";
    anker.appendChild(ausloeser);
    steuerung.appendChild(anker);
    const menue = document.createElement("div");
    menue.className = "menue coach-einstellungen-menue";
    const auswahl = document.createElement("span");
    auswahl.className = "auswahl";
    const aktiv = document.createElement("button");
    aktiv.setAttribute("aria-pressed", "true");
    aktiv.textContent = "Ausgewogen";
    auswahl.appendChild(aktiv);
    menue.appendChild(auswahl);
    // Even if nested inside .brett-steuerung, the toolbar rule must not override .auswahl.
    steuerung.appendChild(menue);
    kopf.appendChild(steuerung);
    document.body.appendChild(kopf);
    try {
      expect(getComputedStyle(aktiv).color).not.toBe(getComputedStyle(ausloeser).color);
      expect(readFileSync("src/tutor/tutor-seite.css", "utf8")).not.toMatch(/\.wb-kopf-ansicht\s+\.brett-steuerung\s+button\s*\{/);
    } finally {
      kopf.remove();
      stil.remove();
    }
  });
});
