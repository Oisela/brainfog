import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";

// Auto-Test 0.8.46: two head bars overflowed on the right instead of wrapping cleanly.
const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");

function stil(css: string, html: string, sel: string) {
  const win = new Window({ innerWidth: 800, innerHeight: 900 });
  const s = win.document.createElement("style");
  s.textContent = css;
  win.document.head.appendChild(s);
  win.document.body.innerHTML = html;
  return win.getComputedStyle(win.document.querySelector(sel)!);
}

describe("Kopfleisten brechen um statt abzuschneiden", () => {
  it("keeps the three help signs in one row and „Neuer Chat“ intact while the tutor header wraps (#2435)", () => {
    const css = lies("./frei/hans-leiste.css");
    const html =
      `<header class="hans-karte-kopf"><h2>Tutor</h2><button class="hans-kachel-knopf">Tafel</button>` +
      `<span class="hans-hilfen"><button></button><button></button><button></button></span>` +
      `<button class="hans-neu-chat">Neuer Chat</button></header>`;
    expect(stil(css, html, ".hans-karte-kopf").flexWrap).toBe("wrap");
    expect(stil(css, html, ".hans-hilfen").flexWrap).toBe("nowrap");
    expect(stil(css, html, ".hans-hilfen").flexShrink).toBe("0");
    expect(stil(css, html, ".hans-kachel-knopf").flexShrink).toBe("0");
    expect(stil(css, html, ".hans-neu-chat").flexShrink).toBe("0");
  });

  it("lets the whiteboard action bar shrink and wrap so „Abschließen → Gehirn“ stays inside (#2434)", () => {
    const css = lies("./struktur-flaeche.css");
    const html = `<header class="sf-kopf sf-wb-echt-kopf"><div class="sf-kopf-links"></div><div class="sf-kopf-rechts"></div></header>`;
    const rechts = stil(css, html, ".sf-kopf-rechts");
    expect(rechts.flexWrap).toBe("wrap");
    expect(rechts.flexShrink).toBe("1");
    expect(rechts.minWidth).toBe("0");
    expect(rechts.maxWidth).toBe("100%");
  });

  it("lets the lesson and exercise header wrap cleanly at narrow width (#2423)", () => {
    const css = lies("./struktur-flaeche.css");
    const html =
      `<header class="sf-kopf"><div class="sf-kopf-links"><span class="sf-kopf-titel">Lektion · Lang</span>` +
      `<nav class="sf-spalten-leiste"><button class="sf-tab">1</button><button class="sf-tab">2</button></nav></div>` +
      `<div class="sf-kopf-rechts"><button class="sf-btn">◎ Zeigen</button><button class="sf-btn">Skript S. 1</button>` +
      `<button class="sf-btn">Übersichts-Whiteboard</button>` +
      `<div class="sf-kopf-mehr-wrap"><button class="sf-icon-btn">⋯</button></div>` +
      `<button class="sf-icon-btn">×</button></div></header>`;
    const kopf = stil(css, html, ".sf-kopf");
    const links = stil(css, html, ".sf-kopf-links");
    const rechts = stil(css, html, ".sf-kopf-rechts");
    const mehr = stil(css, html, ".sf-kopf-mehr-wrap");
    expect(kopf.flexWrap).toBe("wrap");
    expect(links.minWidth).toBe("0");
    expect(links.flexBasis).toBe("12rem");
    expect(links.maxWidth).toBe("100%");
    expect(rechts.flexWrap).toBe("wrap");
    expect(rechts.flexShrink).toBe("1");
    expect(rechts.minWidth).toBe("0");
    expect(rechts.maxWidth).toBe("100%");
    expect(mehr.marginLeft).toBe("auto");
  });

  it("clamps and truncates the paused-spot return anchor button (#2424)", () => {
    const css = lies("./struktur-flaeche.css");
    const html = `<header class="sf-kopf"><div class="sf-kopf-rechts"><button class="sf-btn sf-ruecksprung">↩ Zurück: Sehr langer Übungstitel</button></div></header>`;
    const btn = stil(css, html, ".sf-btn.sf-ruecksprung");
    expect(btn.display).toBe("inline-block");
    expect(btn.maxWidth).toBe("min(224px, 100%)");
    expect(btn.overflow).toBe("hidden");
    expect(btn.textOverflow).toBe("ellipsis");
    expect(btn.whiteSpace).toBe("nowrap");
  });

  it("wraps the kind buttons inside form.vneu without changing .auswahl elsewhere (0.8.51, AT2509)", () => {
    const css = `${lies("../design/base.css")}\n${lies("../ansichten/einstellungen.css")}`;
    const html =
      `<span class="auswahl" id="sonst"><button>A</button></span>` +
      `<form class="vdetail vneu"><span class="auswahl" id="arten"><button>Anthropic-API</button><button>Claude-Abo</button></span></form>`;
    expect(stil(css, html, "#arten").flexWrap).toBe("wrap");
    expect(stil(css, html, "#arten").maxWidth).toBe("100%");
    expect(stil(css, html, "#sonst").flexWrap).not.toBe("wrap");
  });

  it("offsets and scrolls the Tutor start card below the wrapped head bar at 800 × 720 (0.8.52, AT2513)", () => {
    const css = `${lies("../design/tokens.css")}\n${lies("./tutor-seite.css")}`;
    const messe = (breite: number, hoehe: number, kopfHoehe?: string) => {
      const win = new Window({ innerWidth: breite, innerHeight: hoehe });
      const s = win.document.createElement("style");
      s.textContent = css;
      win.document.head.appendChild(s);
      const stilAttr = kopfHoehe ? ` style="--wb-kopf-h: ${kopfHoehe}"` : "";
      win.document.body.innerHTML =
        `<section class="tutor-whiteboard"${stilAttr}>` +
        `<div class="tutor-start-mitte"><div class="tutor-start-karte"><span class="tutor-start-eyebrow">Vorschlag für jetzt</span></div></div>` +
        `</section>`;
      return {
        mitte: win.getComputedStyle(win.document.querySelector(".tutor-start-mitte")!),
        karte: win.getComputedStyle(win.document.querySelector(".tutor-start-karte")!),
      };
    };

    const schmal = messe(800, 720, "72px");
    expect(schmal.mitte.paddingTop).toBe("calc(12px + 72px + 16px)");
    expect(schmal.mitte.overflowY).toBe("auto");
    expect(schmal.mitte.scrollbarGutter).toBe("stable");
    expect(schmal.mitte.display).toBe("flex");
    expect(schmal.mitte.flexDirection).toBe("column");
    expect(schmal.karte.flexShrink).toBe("0");
    expect(schmal.karte.marginTop).toBe("auto");
    expect(schmal.karte.marginBottom).toBe("auto");

    expect(messe(1280, 860, "34px").mitte.paddingTop).toBe("calc(12px + 34px + 16px)");
    expect(messe(800, 720).mitte.paddingTop).toBe("calc(12px + 48px + 16px)");
  });

  it("styles tutor header actions as borderless text and keeps the collapse symbol smaller without frame in light and dark themes (0.8.54, FB2532)", () => {
    const tokens = lies("../design/tokens.css");
    const base = lies("../design/base.css");
    const hansCss = lies("./frei/hans-leiste.css");
    const reiterCss = lies("../layout/reiter-links.css");

    const pruefe = (breite: number, hoehe: number, theme: "hell" | "dunkel", mitReiter: boolean) => {
      const win = new Window({ innerWidth: breite, innerHeight: hoehe });
      if (theme === "dunkel") win.document.documentElement.setAttribute("data-theme", "dunkel");
      const s = win.document.createElement("style");
      s.textContent = mitReiter ? `${tokens}\n${base}\n${hansCss}\n${reiterCss}` : `${tokens}\n${base}\n${hansCss}`;
      win.document.head.appendChild(s);
      win.document.body.innerHTML =
        `<div class="shell">` +
        (mitReiter ? `<nav class="reiter-links"></nav>` : "") +
        `<main class="hauptbereich"></main>` +
        `<div class="hans-unten hans-seite">` +
        `<button type="button" class="hans-spalte-knopf" aria-label="Tutor einklappen"><svg class="symbol" width="18" height="18"></svg></button>` +
        `<section class="hans-karte">` +
        `<header class="hans-karte-kopf">` +
        `<h2>Tutor</h2>` +
        `<button type="button" class="hans-kachel-knopf">Tafel</button>` +
        `<span class="hans-hilfen"><button type="button">Unklar</button><button type="button">Hinweis</button><button type="button">Schritt</button></span>` +
        `<span class="hans-schild z-denkt">denkt</span>` +
        `<button type="button" class="hans-neu-chat">Neuer Chat</button>` +
        `</header></section></div></div>`;
      const q = (sel: string) => win.getComputedStyle(win.document.querySelector(sel)!);
      return {
        kopf: q(".hans-karte-kopf"),
        tafel: q(".hans-kachel-knopf"),
        hilfe: q(".hans-karte-kopf > .hans-hilfen > button"),
        schild: q(".hans-karte-kopf > .hans-schild"),
        neu: q(".hans-neu-chat"),
        klapp: q(".hans-spalte-knopf"),
        klappSvg: q(".hans-spalte-knopf .symbol"),
      };
    };

    for (const [breite, hoehe, theme, mitReiter] of [
      [1367, 1105, "dunkel", true],
      [1367, 1105, "hell", true],
      [800, 720, "dunkel", false],
      [800, 720, "hell", true],
    ] as const) {
      const r = pruefe(breite, hoehe, theme, mitReiter);
      expect(r.kopf.flexWrap).toBe("wrap");
      for (const el of [r.tafel, r.hilfe, r.neu]) {
        expect(el.borderTopWidth).toBe("0px");
        expect(el.backgroundColor).toMatch(/^(none|transparent|rgba\(0,\s*0,\s*0,\s*0\))$/);
        expect(parseFloat(el.minHeight)).toBeGreaterThanOrEqual(28);
      }
      expect(r.schild.borderTopWidth).toBe("0px");
      expect(r.schild.backgroundColor).toMatch(/^(none|transparent|rgba\(0,\s*0,\s*0,\s*0\))$/);
      expect(r.klapp.borderTopWidth).toBe("0px");
      expect(r.klapp.backgroundColor).toMatch(/^(none|transparent|rgba\(0,\s*0,\s*0,\s*0\))$/);
      expect(parseFloat(r.klapp.width)).toBeGreaterThanOrEqual(28);
      expect(parseFloat(r.klapp.height)).toBeGreaterThanOrEqual(28);
      expect(parseFloat(r.klappSvg.width)).toBe(14);
      expect(parseFloat(r.klappSvg.height)).toBe(14);
    }

    // Bottom-bar mode: expand/collapse arrows stay borderless with 28 × 28 px hit target and smaller arrow glyph.
    const untenWin = new Window({ innerWidth: 800, innerHeight: 720 });
    const untenStil = untenWin.document.createElement("style");
    untenStil.textContent = `${tokens}\n${base}\n${hansCss}`;
    untenWin.document.head.appendChild(untenStil);
    untenWin.document.body.innerHTML =
      `<div class="hans-unten"><section class="hans-karte"><header class="hans-karte-kopf">` +
      `<h2>Tutor</h2><button type="button" aria-expanded="true">Einklappen</button>` +
      `</header></section><section class="hans-leiste"><div class="hans-status">` +
      `<button type="button" class="hans-antwort-zeigen" aria-expanded="false">Antwort zeigen</button>` +
      `</div></section></div>`;
    for (const sel of ['.hans-karte-kopf > button[aria-expanded="true"]', ".hans-antwort-zeigen"]) {
      const st = untenWin.getComputedStyle(untenWin.document.querySelector(sel)!);
      expect(st.borderTopWidth).toBe("0px");
      expect(st.backgroundColor).toMatch(/^(transparent|rgba\(0,\s*0,\s*0,\s*0\))$/);
      expect(parseFloat(st.width)).toBeGreaterThanOrEqual(28);
      expect(parseFloat(st.height)).toBeGreaterThanOrEqual(28);
    }
    expect(hansCss).not.toMatch(/\.hans-spalte-knopf[^{]*\{[^}]*outline:\s*(none|0)/);
  });
});
