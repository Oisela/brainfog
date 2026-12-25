// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BegleitStreifen } from "./BegleitStreifen";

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
  vi.useRealTimers();
});

type Props = ComponentProps<typeof BegleitStreifen>;
function props(mehr: Partial<Props> = {}): Props {
  return {
    quelle: "blatt",
    quelleTitel: "Schreibblatt",
    eingeklappt: false,
    modus: "zuruf",
    status: "still",
    vorlesenAn: false,
    pausiert: false,
    mikroAn: false,
    vertikalDrehen: false,
    antwort: null,
    vorschauUrl: null,
    onEinklappen: vi.fn(),
    onModus: vi.fn(),
    onSchau: vi.fn(),
    onMikroToggle: vi.fn(),
    onVorlesen: vi.fn(),
    onPause: vi.fn(),
    onVertikalDrehen: vi.fn(),
    onAufWhiteboard: vi.fn(),
    onFrage: vi.fn(),
    onQuelleWaehlen: vi.fn(),
    onSchreibblatt: vi.fn(),
    onBeenden: vi.fn(),
    ...mehr,
  };
}

const knopf = (name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim().startsWith(name) || b.getAttribute("aria-label") === name,
  )!;

const parsePx = (wert: string) => {
  const zahlen = wert.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  if (wert.startsWith("calc(") && zahlen.length === 3) return zahlen[0] + zahlen[1] * zahlen[2];
  return Number.parseFloat(wert);
};

describe("BegleitStreifen", () => {
  it("empty: no source yet, one way to choose", async () => {
    const p = props({ quelle: null });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.textContent).toContain("Keine Live-Quelle aktiv");
    await act(async () => knopf("Quelle wählen").click());
    expect(p.onQuelleWaehlen).toHaveBeenCalled();
    expect(el.querySelectorAll("button.primaer")).toHaveLength(1);
  });

  it("loading appears only after 200 ms", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<BegleitStreifen {...props({ laden: "Prüft Ausschnitt …" })} />));
    expect(el.textContent).not.toContain("Prüft Ausschnitt");
    await act(async () => vi.advanceTimersByTime(250));
    expect(el.textContent).toContain("Prüft Ausschnitt");
  });

  it("error: German sentence and two ways out", async () => {
    const p = props({ fehler: "Bildschirmfreigabe abgelehnt.", onErneut: vi.fn() });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("abgelehnt");
    await act(async () => knopf("Erneut prüfen").click());
    await act(async () => knopf("Schreibblatt nutzen").click());
    expect(p.onErneut).toHaveBeenCalled();
    expect(p.onSchreibblatt).toHaveBeenCalled();
  });

  it("filled: badge, status, controls and the answer", async () => {
    const p = props({ status: "neu_bereit", antwort: "Das dx fehlt beim Substituieren.", vorschauUrl: "data:image/png;base64,AAAA" });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.textContent).toContain("Sieht: Schreibblatt");
    expect(el.textContent).toContain("Neu bereit");
    expect(el.textContent).toContain("Das dx fehlt");
    expect(el.querySelectorAll("button.primaer")).toHaveLength(1);

    await act(async () => knopf("Jetzt schauen").click());
    await act(async () => knopf("Aufmerksam").click());
    await act(async () => knopf("Mikrofon").click());
    await act(async () => knopf("Pause").click());
    await act(async () => knopf("Aufs Whiteboard übernehmen").click());
    await act(async () => knopf("Beenden").click());
    expect(p.onSchau).toHaveBeenCalled();
    expect(p.onModus).toHaveBeenCalledWith("aufmerksam");
    expect(p.onMikroToggle).toHaveBeenCalled();
    expect(p.onPause).toHaveBeenCalledWith(true);
    expect(p.onAufWhiteboard).toHaveBeenCalled();
    expect(p.onBeenden).toHaveBeenCalled();

    const vorlesen = el.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => vorlesen.click());
    expect(p.onVorlesen).toHaveBeenCalledWith(true);
  });

  it("preview shows what goes out and can flip; the short question is sent", async () => {
    const p = props({ vorschauUrl: "data:image/png;base64,AAAA" });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.querySelector("img")).toBeNull();
    await act(async () => knopf("Was sieht er?").click());
    expect(el.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    const drehen = [...el.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((s) => s.textContent?.includes("Vertikal drehen"))!;
    await act(async () => drehen.click());
    expect(p.onVertikalDrehen).toHaveBeenCalledWith(true);

    const feld = el.querySelector<HTMLInputElement>('input[type="text"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(feld, "Stimmt das Vorzeichen?");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    expect(p.onFrage).toHaveBeenCalledWith("Stimmt das Vorzeichen?");
  });

  it.each([false, true])("shows source, active/paused state and one switch button (collapsed: %s)", async (eingeklappt) => {
    const p = props({ eingeklappt });
    const kopf = () => el.querySelector(".liveblick-kopf")!.textContent;
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(kopf()).toContain("Sieht: Schreibblatt");
    expect(kopf()).toContain("Aktiv");
    await act(async () => knopf("Quelle wechseln").click());
    expect(p.onQuelleWaehlen).toHaveBeenCalledTimes(1);

    await act(async () => root.render(<BegleitStreifen {...p} pausiert />));
    expect(kopf()).toContain("Quelle: Schreibblatt");
    expect(kopf()).toContain("Pausiert");
    expect(kopf()).not.toContain("Aktiv");

    await act(async () => root.render(<BegleitStreifen {...p} fehler="Fenster geschlossen." />));
    expect(kopf()).toContain("Gestört");
    expect(kopf()).not.toContain("Aktiv");

    // An error wins over the pause, and the badge never claims to see while disturbed.
    for (const mitPause of [false, true]) {
      await act(async () => root.render(<BegleitStreifen {...p} pausiert={mitPause} fehler="Fenster geschlossen." />));
      expect(kopf()).toContain("Gestört");
      expect(kopf()).not.toContain("Pausiert");
      expect(kopf()).toContain("Quelle: Schreibblatt");
      expect(el.querySelector(".liveblick-badge.aktiv")).toBeNull();
    }
  });

  it.each([false, true])("status pause alone disables looking (collapsed: %s)", async (eingeklappt) => {
    await act(async () => root.render(<BegleitStreifen {...props({ eingeklappt, status: "pause" })} />));
    expect(knopf("Jetzt schauen").disabled).toBe(true);
  });

  it("collapsed: a narrow pill with badge, look and expand", async () => {
    const p = props({ eingeklappt: true, pausiert: true, status: "pause" });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.textContent).toContain("Pausiert");
    expect(el.textContent).not.toContain("Aufs Whiteboard");
    await act(async () => knopf("Ausklappen").click());
    expect(p.onEinklappen).toHaveBeenCalledWith(false);
  });

  it("renders KaTeX formulas in tutor answers and offers detaching when onLoesen is given", async () => {
    const onLoesen = vi.fn();
    const p = props({ antwort: "Prüfe $x^2 + 1$.", onLoesen });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.querySelector(".katex")).not.toBeNull();
    await act(async () => knopf("Eigenes Fenster").click());
    expect(onLoesen).toHaveBeenCalledTimes(1);
  });

  it("keeps icon+text buttons inline, mode choice compact, and footer actions wrappable", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["../design/tokens.css", "../design/base.css", "./liveblick.css"]
      .map((pfad) => readFileSync(resolve(import.meta.dirname, pfad), "utf8"))
      .join("\n");
    document.head.append(stil);
    try {
      await act(async () => root.render(<BegleitStreifen {...props({ onLoesen: vi.fn() })} />));
      for (const name of ["Pause", "Was sieht er?", "Eigenes Fenster", "Beenden"]) {
        const stilKnopf = getComputedStyle(knopf(name));
        expect(stilKnopf.display).toBe("inline-flex");
        expect(stilKnopf.alignItems).toBe("center");
        expect(stilKnopf.whiteSpace).toBe("nowrap");
        expect(stilKnopf.gap).toBe("4px");
      }
      const auswahl = el.querySelector<HTMLElement>(".liveblick-streifen > .auswahl")!;
      expect(getComputedStyle(auswahl).alignSelf).toBe("flex-start");
      expect(getComputedStyle(knopf("Mikrofon")).width).toBe("30px");
      const knoepfe = getComputedStyle(el.querySelector<HTMLElement>(".liveblick-knoepfe")!);
      expect(knoepfe.flexWrap).toBe("wrap");
      expect(knoepfe.justifyContent).toBe("flex-end");
      expect(knoepfe.minWidth).toBe("0");
      expect(knoepfe.maxWidth).toBe("100%");
    } finally {
      stil.remove();
    }
  });

  it("reserves room for the floating tutor collapse button when Live-Blick sits in the side column", async () => {
    const stil = document.createElement("style");
    stil.textContent = [
      "../design/tokens.css",
      "../design/base.css",
      "../tutor/frei/hans-leiste.css",
      "../layout/reiter-links.css",
      "./liveblick.css",
    ]
      .map((pfad) => readFileSync(resolve(import.meta.dirname, pfad), "utf8"))
      .join("\n");
    document.head.append(stil);
    const schale = document.createElement("div");
    schale.className = "shell";
    schale.innerHTML =
      `<nav class="reiter-links"></nav>` +
      `<main class="hauptbereich"></main>` +
      `<div class="hans-unten hans-seite">` +
      `<button type="button" class="hans-spalte-knopf" aria-label="Tutor einklappen"></button>` +
      `<div class="hans-liveblick-fach" data-testid="hans-liveblick-fach"></div>` +
      `</div>`;
    document.body.append(schale);
    const spalte = schale.querySelector<HTMLElement>(".hans-unten")!;
    const knopfEl = schale.querySelector<HTMLElement>(".hans-spalte-knopf")!;
    const fach = schale.querySelector<HTMLElement>(".hans-liveblick-fach")!;
    const fachRoot = createRoot(fach);
    const vorherDichte = document.documentElement.getAttribute("data-dichte");
    try {
      await act(async () => fachRoot.render(<BegleitStreifen {...props({ onLoesen: vi.fn() })} />));

      const spalteStil = getComputedStyle(spalte);
      const klappStil = getComputedStyle(knopfEl);
      const knopfUnten = parsePx(klappStil.top) + parsePx(klappStil.height);
      expect(parsePx(spalteStil.paddingTop)).toBeGreaterThan(knopfUnten);

      // Compact density keeps the 30px rail collapse button clear too.
      document.documentElement.setAttribute("data-dichte", "kompakt");
      const kompaktUnten = parsePx(getComputedStyle(knopfEl).top) + parsePx(getComputedStyle(knopfEl).height);
      expect(parsePx(getComputedStyle(spalte).paddingTop)).toBeGreaterThan(kompaktUnten);
      document.documentElement.removeAttribute("data-dichte");

      // Collapsed side column stays untouched.
      spalte.classList.add("hans-spalte-zu");
      expect(parsePx(getComputedStyle(spalte).paddingTop)).toBe(0);
      spalte.classList.remove("hans-spalte-zu");

      // No extra top padding when Live-Blick is closed.
      fach.classList.remove("hans-liveblick-fach");
      expect(parsePx(getComputedStyle(spalte).paddingTop)).toBe(0);
      fach.classList.add("hans-liveblick-fach");

      // No double spacing when a context bar or tile stage already occupies the top edge.
      const kontext = document.createElement("div");
      kontext.className = "hans-kontext-leiste";
      spalte.insertBefore(kontext, fach);
      expect(parsePx(getComputedStyle(spalte).paddingTop)).toBe(0);
      kontext.remove();

      const buehne = document.createElement("div");
      buehne.className = "hans-kachel-buehne";
      spalte.insertBefore(buehne, fach);
      expect(parsePx(getComputedStyle(spalte).paddingTop)).toBe(0);
      buehne.remove();
    } finally {
      if (vorherDichte === null) document.documentElement.removeAttribute("data-dichte");
      else document.documentElement.setAttribute("data-dichte", vorherDichte);
      act(() => fachRoot.unmount());
      schale.remove();
      stil.remove();
    }
  });

  it("prevents chat history from crushing Live-Blick in the side column while keeping both usable (AT2519)", async () => {
    const stil = document.createElement("style");
    stil.textContent = [
      "../design/tokens.css",
      "../design/base.css",
      "../tutor/frei/hans-leiste.css",
      "../layout/reiter-links.css",
      "./liveblick.css",
    ]
      .map((pfad) => readFileSync(resolve(import.meta.dirname, pfad), "utf8"))
      .join("\n");
    document.head.append(stil);
    const schalen: HTMLDivElement[] = [];
    const baueSchale = (hauptHtml: string, spalteHtml: string) => {
      const s = document.createElement("div");
      s.className = "shell";
      s.innerHTML =
        `<nav class="reiter-links"></nav>` +
        `<main class="hauptbereich">${hauptHtml}</main>` +
        `<div class="hans-unten hans-seite">` +
        `<button type="button" class="hans-spalte-knopf" aria-label="Tutor einklappen"></button>` +
        spalteHtml +
        `</div>`;
      document.body.append(s);
      schalen.push(s);
      return s;
    };
    const vorherDichte = document.documentElement.getAttribute("data-dichte");
    const schale = baueSchale(
      "",
      `<section class="hans-karte" data-testid="hans-karte">` +
        `<header class="hans-karte-kopf"><h2>Tutor</h2></header>` +
        `<ol class="tutor-verlauf hans-karte-inhalt"><li><p>Antwort</p></li></ol>` +
        `</section>` +
        `<div class="hans-liveblick-fach" data-testid="hans-liveblick-fach"></div>`,
    );
    const spalte = schale.querySelector<HTMLElement>(".hans-unten")!;
    const knopfEl = schale.querySelector<HTMLElement>(".hans-spalte-knopf")!;
    const karte = schale.querySelector<HTMLElement>(".hans-karte")!;
    const fach = schale.querySelector<HTMLElement>(".hans-liveblick-fach")!;
    const fachRoot = createRoot(fach);
    try {
      await act(async () => fachRoot.render(<BegleitStreifen {...props({ onLoesen: vi.fn() })} />));

      // Chat card uses flex-basis 0 + floor covering wrapped 2-row headers (76 px + 16 px bottom padding + >=1 line)
      // so long history yields without hiding chat text or dropping below the 110 px tile-stage floor.
      const karteStil = getComputedStyle(karte);
      expect(karteStil.flexGrow).toBe("1");
      expect(karteStil.flexShrink).toBe("1");
      expect(parsePx(karteStil.flexBasis)).toBe(0);
      expect(parsePx(karteStil.minHeight)).toBeGreaterThanOrEqual(120);

      // With both .hans-hilfen and .hans-schild the header can wrap to 3 rows (~112 px at 260 px width);
      // raise the floor so neither header nor the last chat line gets clipped.
      const dreizeiligKarte = baueSchale(
        "",
        `<section class="hans-karte">` +
          `<header class="hans-karte-kopf"><h2>Tutor</h2><span class="hans-hilfen"></span><span class="hans-schild z-denkt">denkt</span></header>` +
          `<ol class="tutor-verlauf hans-karte-inhalt"><li><p>Antwort</p></li></ol>` +
          `</section>` +
          `<div class="hans-liveblick-fach"></div>`,
      ).querySelector<HTMLElement>(".hans-karte")!;
      expect(parsePx(getComputedStyle(dreizeiligKarte).minHeight)).toBeGreaterThanOrEqual(150);

      // Live-Blick scrolls internally only as an emergency brake when tall (answer/preview) or tight.
      const fachStil = getComputedStyle(fach);
      expect(fachStil.overflowY).toBe("auto");

      // Visible chat card already clears .hans-spalte-knopf via .hans-karte-kopf in both densities.
      expect(parsePx(getComputedStyle(spalte).paddingTop)).toBe(0);
      document.documentElement.setAttribute("data-dichte", "kompakt");
      expect(parsePx(getComputedStyle(spalte).paddingTop)).toBe(0);
      document.documentElement.removeAttribute("data-dichte");
      const knopfUnten = parsePx(getComputedStyle(knopfEl).top) + parsePx(getComputedStyle(knopfEl).height);

      // On .tutor-seite the chat card is display:none; top clearance for .hans-spalte-knopf must remain active (#2514).
      const tutorSpalte = baueSchale(
        `<div class="tutor-seite"></div>`,
        `<section class="hans-karte"></section><div class="hans-liveblick-fach"></div>`,
      ).querySelector<HTMLElement>(".hans-unten")!;
      expect(parsePx(getComputedStyle(tutorSpalte).paddingTop)).toBeGreaterThan(knopfUnten);

      // Startkarte does not indent its header for the collapse button, so top clearance stays active.
      const startSpalte = baueSchale(
        "",
        `<section class="hans-karte hans-start"></section><div class="hans-liveblick-fach"></div>`,
      ).querySelector<HTMLElement>(".hans-unten")!;
      expect(parsePx(getComputedStyle(startSpalte).paddingTop)).toBeGreaterThan(knopfUnten);

      // Vorwissen slip sits above .hans-karte, so top clearance stays active when it is shown.
      const zettelSpalte = baueSchale(
        "",
        `<section class="zettel-tutor"></section><section class="hans-karte"></section><div class="hans-liveblick-fach"></div>`,
      ).querySelector<HTMLElement>(".hans-unten")!;
      expect(parsePx(getComputedStyle(zettelSpalte).paddingTop)).toBeGreaterThan(knopfUnten);

      // Normal tile stage + Live-Blick keeps flex-basis 0 and never drops below the 110 px floor of hans-leiste.css.
      const buehneKarte = baueSchale(
        "",
        `<section class="hans-kachel-buehne"></section><section class="hans-karte"></section><div class="hans-liveblick-fach"></div>`,
      ).querySelector<HTMLElement>(".hans-karte")!;
      expect(parsePx(getComputedStyle(buehneKarte).flexBasis)).toBe(0);
      expect(parsePx(getComputedStyle(buehneKarte).minHeight)).toBeGreaterThanOrEqual(110);

      // Focus tile stage keeps its slim chat strip override untouched.
      const fokusKarte = baueSchale(
        "",
        `<section class="hans-kachel-buehne fokus"></section><section class="hans-karte"></section><div class="hans-liveblick-fach"></div>`,
      ).querySelector<HTMLElement>(".hans-karte")!;
      expect(getComputedStyle(fokusKarte).flexGrow).toBe("0");
      expect(parsePx(getComputedStyle(fokusKarte).maxHeight)).toBe(86);

      // Closing Live-Blick restores default chat card flex rules.
      const ohneLiveKarte = baueSchale("", `<section class="hans-karte"></section>`).querySelector<HTMLElement>(".hans-karte")!;
      expect(getComputedStyle(ohneLiveKarte).flexBasis).toBe("auto");
      expect(parsePx(getComputedStyle(ohneLiveKarte).minHeight)).toBe(0);
    } finally {
      if (vorherDichte === null) document.documentElement.removeAttribute("data-dichte");
      else document.documentElement.setAttribute("data-dichte", vorherDichte);
      act(() => fachRoot.unmount());
      for (const s of schalen) s.remove();
      stil.remove();
    }
  });

  it("keeps the expectation banner visible and compacts Live-Blick in narrow side columns at 800x720 (AT0874-LIVEBLICK-800)", async () => {
    const liveblickCss = readFileSync(resolve(import.meta.dirname, "./liveblick.css"), "utf8");
    const stil = document.createElement("style");
    stil.textContent = [
      "../design/tokens.css",
      "../design/base.css",
      "../tutor/didaktik-feedback.css",
      "../tutor/frei/hans-leiste.css",
      "../layout/reiter-links.css",
      "./liveblick.css",
    ]
      .map((pfad) => readFileSync(resolve(import.meta.dirname, pfad), "utf8"))
      .join("\n");
    document.head.append(stil);
    const baueSchale = (kopfHtml: string) => {
      const s = document.createElement("div");
      s.className = "shell";
      s.innerHTML =
        `<nav class="reiter-links"></nav>` +
        `<main class="hauptbereich"></main>` +
        `<div class="hans-unten hans-seite">` +
        `<section class="hans-karte">` +
        `<header class="hans-karte-kopf">${kopfHtml}</header>` +
        `<aside class="eh-banner"><p class="eh-text">Hinweis</p><button class="eh-zu">Verstanden</button></aside>` +
        `<ol class="tutor-verlauf hans-karte-inhalt"><li><p>Antwort</p></li></ol>` +
        `</section>` +
        `<div class="hans-liveblick-fach"><section class="liveblick-streifen"></section></div>` +
        `</div>`;
      document.body.append(s);
      return s;
    };
    const s1 = baueSchale(`<h2>Tutor</h2>`);
    const s2 = baueSchale(`<h2>Tutor</h2><span class="hans-hilfen"></span><span class="hans-schild z-denkt">denkt</span>`);
    try {
      // With .eh-banner present, .hans-karte raises its floor and allows vertical scrolling with stable gutter (D8) so × Verstanden stays reachable.
      const k1 = getComputedStyle(s1.querySelector<HTMLElement>(".hans-karte")!);
      expect(parsePx(k1.minHeight)).toBeGreaterThanOrEqual(184);
      expect(k1.overflowY).toBe("auto");
      expect(liveblickCss).toMatch(/\.hans-karte:has\(>\s*\.eh-banner\)\s*\{[^}]*scrollbar-gutter:\s*stable;/);
      const b1 = getComputedStyle(s1.querySelector<HTMLElement>(".eh-banner")!);
      expect(b1.flexShrink).toBe("0");

      const k2 = getComputedStyle(s2.querySelector<HTMLElement>(".hans-karte")!);
      expect(parsePx(k2.minHeight)).toBeGreaterThanOrEqual(224);

      // Once dismissed, the tighter 124/152 px floor applies again (checked on the stylesheet because happy-dom over-matches chained :has()).
      expect(liveblickCss).toMatch(/\.hans-karte\s*\{[^}]*flex:\s*1 1 0;[^}]*min-height:\s*124px;/);
      expect(liveblickCss).toMatch(/\.hans-karte:has\(>\s*\.hans-karte-kopf\s*>\s*\.hans-hilfen\):has\(>\s*\.hans-karte-kopf\s*>\s*\.hans-schild\)\s*\{[^}]*min-height:\s*152px;/);

      // Live-Blick strip never shrinks inside its scrollable slot and uses an inline-size container query for narrow columns.
      expect(liveblickCss).toMatch(/\.hans-liveblick-fach\s*\{[^}]*container:\s*liveblick-fach\s*\/\s*inline-size;/);
      const streifenStil = getComputedStyle(s1.querySelector<HTMLElement>(".hans-liveblick-fach > .liveblick-streifen")!);
      expect(streifenStil.flexShrink).toBe("0");
      expect(streifenStil.boxSizing).toBe("border-box");
      expect(streifenStil.width).toBe("100%");
      const block = liveblickCss.match(/@container\s+liveblick-fach\s*\(max-width:\s*340px\)\s*\{([\s\S]*?)\n\}/);
      expect(liveblickCss).toMatch(/\.liveblick-badge\s*\{[^}]*display:\s*block;[^}]*text-overflow:\s*ellipsis;/);
      expect(block).not.toBeNull();
      expect(block![1]).toMatch(/\.liveblick-streifen\s*\{[^}]*padding:\s*var\(--s2\);/);
      expect(block![1]).toMatch(/\.liveblick-kopf\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*gap:\s*var\(--s-fein\);/);
      expect(block![1]).toMatch(/\.liveblick-kopf\s*>\s*:not\(\.liveblick-badge\)\s*\{[^}]*flex:\s*none;/);
      expect(block![1]).toMatch(/\.liveblick-kopf\s+\.chip\s*\{[^}]*padding:\s*0\s+var\(--s-fein\);/);
      expect(block![1]).toMatch(/\.liveblick-zeile\s*>\s*button\s*\{[^}]*min-height:\s*var\(--knopf-h-klein\);/);
      expect(block![1]).toMatch(/\.liveblick-knoepfe\s*\{[^}]*gap:\s*var\(--s-fein\);/);
      expect(block![1]).toMatch(/\.liveblick-knoepfe\s*>\s*button\s*\{[^}]*min-height:\s*var\(--knopf-h-klein\);[^}]*padding:\s*var\(--s-fein\)\s+var\(--s1\);/);
    } finally {
      s1.remove();
      s2.remove();
      stil.remove();
    }
  });

  it("scrolls the tutor side column instead of squishing Live-Blick on low viewports (AT0875-LIVEBLICK-FACH)", async () => {
    const liveblickCss = readFileSync(resolve(import.meta.dirname, "./liveblick.css"), "utf8");
    const mediaBlock = liveblickCss.match(/@media\s*\(max-height:\s*820px\)\s*\{([\s\S]*?)\n\}/);
    expect(mediaBlock).not.toBeNull();
    expect(mediaBlock![1]).toMatch(
      /\.shell:has\(>\s*\.hans-unten\.hans-seite\)\s*>\s*\.hans-unten:not\(\.hans-spalte-zu\):has\(>\s*\.hans-liveblick-fach\)\s*\{[^}]*justify-content:\s*flex-start;[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;/,
    );
    expect(mediaBlock![1]).toMatch(
      /\.shell:has\(>\s*\.hans-unten\.hans-seite\)\s*>\s*\.hans-unten:not\(\.hans-spalte-zu\):has\(>\s*\.hans-liveblick-fach\)\s*>\s*\.hans-liveblick-fach\s*\{[^}]*flex-shrink:\s*0;/,
    );

    // Badge exposes full source name via title when narrow viewports truncate it with an ellipsis.
    await act(async () => root.render(<BegleitStreifen {...props({ quelleTitel: "Brainfog-Schreibblatt" })} />));
    const badge = el.querySelector<HTMLElement>(".liveblick-badge")!;
    expect(badge.getAttribute("title")).toBe("Sieht: Brainfog-Schreibblatt");

    await act(async () => root.render(<BegleitStreifen {...props({ quelleTitel: "Brainfog-Schreibblatt", pausiert: true })} />));
    expect(el.querySelector<HTMLElement>(".liveblick-badge")!.getAttribute("title")).toBe("Quelle: Brainfog-Schreibblatt");
  });
});
