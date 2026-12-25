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

  it("keeps whiteboard right controls single-row, truncates board name with ellipsis, and avoids 3-line tutor header at 800 × 720 (#2760, #2764)", () => {
    const tokens = lies("../design/tokens.css");
    const base = lies("../design/base.css");
    const tutorCss = lies("./tutor-seite.css");
    const hansCss = lies("./frei/hans-leiste.css");

    // 1. Whiteboard header: right controls never wrap the Raster/Aufräumen button onto a second row, and board name uses block ellipsis.
    const wbWin = new Window({ innerWidth: 800, innerHeight: 720 });
    const wbStil = wbWin.document.createElement("style");
    wbStil.textContent = `${tokens}\n${base}\n${tutorCss}`;
    wbWin.document.head.appendChild(wbStil);
    wbWin.document.body.innerHTML =
      `<section class="tutor-whiteboard"><div class="wb-kopf">` +
      `<div class="wb-kopf-teil"><span class="wb-kopf-titelgruppe"><button type="button" class="wb-kopf-name" title="PDF-Board · Blatt 5.pdf">PDF-Board · Blatt 5.pdf</button></span></div>` +
      `<div class="wb-werkzeuge"></div>` +
      `<div class="wb-kopf-rechts"><div class="wb-kopf-teil wb-kopf-aufraeumen"><button type="button"></button></div><div class="wb-kopf-teil wb-kopf-ansicht"></div></div>` +
      `</div></section>`;
    const name = wbWin.getComputedStyle(wbWin.document.querySelector(".wb-kopf-name")!);
    expect(tutorCss).toContain("@container wb (max-width: 1080px)");
    expect(name.display).toBe("block");
    expect(name.textOverflow).toBe("ellipsis");
    expect(name.overflow).toBe("hidden");

    // 2. Narrow tutor header (800 × 720): "Neuer Chat" stays on row 1 while help actions take row 2 (max 2 rows, never 3).
    const hansWin = new Window({ innerWidth: 800, innerHeight: 720 });
    const hansStil = hansWin.document.createElement("style");
    hansStil.textContent = `${tokens}\n${base}\n${hansCss}`;
    hansWin.document.head.appendChild(hansStil);
    hansWin.document.body.innerHTML =
      `<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite"><section class="hans-karte">` +
      `<header class="hans-karte-kopf"><h2>Tutor</h2><button type="button" class="hans-kachel-knopf">Tafel</button>` +
      `<span class="hans-hilfen"><button type="button">Unklar</button><button type="button">Hinweis</button><button type="button">Schritt</button></span>` +
      `<button type="button" class="hans-neu-chat">Neuer Chat</button></header></section></div></div>`;
    const neu = hansWin.getComputedStyle(hansWin.document.querySelector(".hans-neu-chat")!);
    const hilfen = hansWin.getComputedStyle(hansWin.document.querySelector(".hans-hilfen")!);
    expect(Number(neu.order)).toBeLessThan(Number(hilfen.order));
    expect(hilfen.flexBasis).toBe("100%");
  });

  it("keeps title, + Neuer Chat and Schließen on one line in .im-gespraech .tutor-start-kopf (#2916)", () => {
    const css = `${lies("../design/tokens.css")}\n${lies("../design/base.css")}\n${lies("../layout/layout.css")}\n${lies("./tutor.css")}`;
    const win = new Window({ innerWidth: 400, innerHeight: 720 });
    const s = win.document.createElement("style");
    s.textContent = css;
    win.document.head.appendChild(s);
    win.document.body.innerHTML =
      `<section class="ansicht gefuehrt tutor-start im-gespraech">` +
      `<div class="tutor-start-kopf">` +
      `<h1 id="gefuehrt-titel">Tutor</h1>` +
      `<div class="tutor-start-knoepfe">` +
      `<button type="button">+ Neuer Chat</button>` +
      `<button type="button">Schließen</button>` +
      `</div></div></section>`;
    const kopf = win.getComputedStyle(win.document.querySelector(".tutor-start-kopf")!);
    const titel = win.getComputedStyle(win.document.querySelector("#gefuehrt-titel")!);
    const knoepfe = win.getComputedStyle(win.document.querySelector(".tutor-start-knoepfe")!);
    const buttons = [...win.document.querySelectorAll(".tutor-start-knoepfe button")].map((b) => win.getComputedStyle(b));

    expect(kopf.flexWrap).toBe("nowrap");
    expect(kopf.justifyContent).toBe("space-between");
    expect(kopf.gap).toBe("8px");
    expect(parseFloat(titel.minWidth)).toBe(0);
    expect(titel.whiteSpace).toBe("nowrap");
    expect(titel.overflow).toBe("hidden");
    expect(titel.textOverflow).toBe("ellipsis");
    expect(knoepfe.flexWrap).toBe("nowrap");
    expect(knoepfe.flexShrink).toBe("0");
    expect(knoepfe.gap).toBe("4px");
    expect(buttons).toHaveLength(2);
    for (const b of buttons) {
      expect(b.whiteSpace).toBe("nowrap");
      expect(b.flexShrink).toBe("0");
      expect(b.paddingLeft).toBe("8px");
      expect(b.paddingRight).toBe("8px");
      expect(parseFloat(b.minHeight)).toBeGreaterThanOrEqual(32);
    }
  });

  it("keeps Neuer Chat on row 1 via @container on narrow side tutor panels at desktop viewports with or without context bar (#2938)", () => {
    const tokens = lies("../design/tokens.css");
    const base = lies("../design/base.css");
    const hansCss = lies("./frei/hans-leiste.css");

    // 1. Container declaration on side-column .hans-karte and @container rule for narrow panels (<= 460px).
    expect(hansCss).toMatch(/\.shell:has\(>\s*\.hans-unten\.hans-seite\)\s+\.hans-karte\s*\{[^}]*container:\s*hans-karte\s*\/\s*inline-size;/);
    const containerBlock = hansCss.match(/@container\s+hans-karte\s*\(max-width:\s*460px\)\s*\{([\s\S]*?)\n\}/);
    expect(containerBlock).not.toBeNull();
    expect(containerBlock![1]).toMatch(/\.hans-neu-chat\s*\{[^}]*order:\s*1;[^}]*margin-left:\s*auto;/);
    expect(containerBlock![1]).toMatch(/\.hans-hilfen\s*\{[^}]*order:\s*2;[^}]*flex-basis:\s*100%;[^}]*margin-left:\s*0;/);

    // 2. Context bar still resets left padding on .hans-karte-kopf while absent context bar reserves collapse-button space.
    const pruefePadding = (mitKontext: boolean) => {
      const win = new Window({ innerWidth: 1280, innerHeight: 720 });
      const s = win.document.createElement("style");
      s.textContent = `${tokens}\n${base}\n${hansCss}`;
      win.document.head.appendChild(s);
      win.document.body.innerHTML =
        `<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite">` +
        (mitKontext ? `<div class="hans-kontext-leiste"></div>` : "") +
        `<section class="hans-karte"><header class="hans-karte-kopf"><h2>Tutor</h2>` +
        `<button type="button" class="hans-kachel-knopf">Tafel</button>` +
        `<span class="hans-hilfen"><button type="button">Unklar</button><button type="button">Hinweis</button><button type="button">Schritt</button></span>` +
        `<button type="button" class="hans-neu-chat">Neuer Chat</button></header></section></div></div>`;
      return win.getComputedStyle(win.document.querySelector(".hans-karte-kopf")!).paddingLeft;
    };
    expect(pruefePadding(true)).toBe("16px");
    expect(pruefePadding(false)).not.toBe("16px");
  });

  it("wraps .hans-status and prevents clipping or overlay scrollbar in right tutor panels at 800x720, 1280x720 and 1920x1080 (#2942, AT0874-LIVEBLICK-800)", () => {
    const hansCss = lies("./frei/hans-leiste.css");
    const seiteCss = lies("./tutor-seite.css");
    const tokens = lies("../design/tokens.css");
    const base = lies("../design/base.css");
    const didaktik = lies("./didaktik-feedback.css");

    // 1. Side-column .hans-leiste exposes an inline-size container; <= 460px covers 800x720 (~280px), 1280x720 (~409px) and 1920x1080 (440px).
    expect(hansCss).toMatch(/\.shell:has\(>\s*\.hans-unten\.hans-seite\)\s+\.hans-leiste\s*\{[^}]*container:\s*hans-leiste\s*\/\s*inline-size;/);
    const block = hansCss.match(/@container\s+hans-leiste\s*\(max-width:\s*460px\)\s*\{([\s\S]*?)\n\}/);
    expect(block).not.toBeNull();
    expect(block![1]).toMatch(/\.hans-status\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(block![1]).toMatch(/\.hans-status-text\s*\{[^}]*flex:\s*1 0 100%;[^}]*white-space:\s*normal;[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;[^}]*overflow-wrap:\s*anywhere;/);
    expect(block![1]).toMatch(/\.hans-status-text\s*\{[^}]*max-height:\s*calc\(4 \* var\(--lh-m\) \+ 1em\);/);

    // 2. Whiteboard side-column .hans-status-text also reserves scrollbar-gutter: stable (DESIGN.md D8) at any width.
    expect(seiteCss).toMatch(
      /\.shell:has\(>\s*\.hans-unten\.hans-seite\):has\(\.tutor-whiteboard\)\s+\.hans-status-text\s*\{[^}]*overflow-y:\s*auto;[^}]*scrollbar-gutter:\s*stable;/,
    );

    // 3. Onboarding banner never shrinks inside side-column .hans-karte so × Verstanden remains clickable.
    const win = new Window({ innerWidth: 800, innerHeight: 720 });
    const s = win.document.createElement("style");
    s.textContent = `${tokens}\n${base}\n${didaktik}\n${hansCss}`;
    win.document.head.appendChild(s);
    win.document.body.innerHTML =
      `<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite">` +
      `<section class="hans-karte"><aside class="eh-banner"><p class="eh-text">Hinweis</p><button class="eh-zu">Verstanden</button></aside></section>` +
      `</div></div>`;
    expect(win.getComputedStyle(win.document.querySelector(".eh-banner")!).flexShrink).toBe("0");

    // 4. Container .hans-status-text selector (0,6,0) beats tutor-seite.css whiteboard selector (0,5,0).
    expect(block![1]).toMatch(/\.shell:has\(>\s*\.hans-unten\.hans-seite\)\s+\.hans-leiste\s+\.hans-status\s+\.hans-status-text\s*\{/);
  });

  it("keeps Live-Blick un-squished at 800x720 and 1280x720 without breaking 1920x1080 or collapsed columns (AT0875-LIVEBLICK-FACH)", () => {
    const liveblickCss = lies("../liveblick/liveblick.css");
    const hansCss = lies("./frei/hans-leiste.css");
    const seiteCss = lies("./tutor-seite.css");
    const tokens = lies("../design/tokens.css");
    const base = lies("../design/base.css");
    const didaktik = lies("./didaktik-feedback.css");

    const baue = (breite: number, hoehe: number, extraKlasse = "") => {
      const win = new Window({ innerWidth: breite, innerHeight: hoehe });
      const s = win.document.createElement("style");
      s.textContent = `${tokens}\n${base}\n${didaktik}\n${hansCss}\n${seiteCss}\n${liveblickCss}`;
      win.document.head.appendChild(s);
      win.document.body.innerHTML =
        `<div class="shell"><main class="hauptbereich"><section class="tutor-whiteboard"></section></main>` +
        `<div class="hans-unten hans-seite${extraKlasse}">` +
        `<div class="hans-kontext-leiste"></div>` +
        `<section class="hans-karte"><header class="hans-karte-kopf"><h2>Tutor</h2><span class="hans-hilfen"></span><span class="hans-schild z-denkt">denkt</span><button class="hans-neu-chat">Neuer Chat</button></header>` +
        `<aside class="eh-banner"><p class="eh-text">Hinweis</p><button class="eh-zu">Verstanden</button></aside></section>` +
        `<div class="hans-liveblick-fach"><section class="liveblick-streifen"></section></div>` +
        `<section class="hans-leiste"><div class="hans-status"><span class="hans-status-text">Text</span></div></section>` +
        `</div></div>`;
      return win;
    };

    // Short viewports (800x720, 1280x720): scroll side column with safe flex-end (keeps empty chat bottom-aligned)
    // and avoid nested scrollbars inside .hans-liveblick-fach while preserving #1016, #1018, and #1020 rules.
    for (const breite of [800, 1280]) {
      const win = baue(breite, 720);
      const spalte = win.getComputedStyle(win.document.querySelector(".hans-unten")!);
      const fach = win.getComputedStyle(win.document.querySelector(".hans-liveblick-fach")!);
      expect(spalte.justifyContent).toBe("safe flex-end");
      expect(spalte.overflowY).toBe("auto");
      expect(spalte.getPropertyValue("scrollbar-gutter")).toBe("stable");
      expect(fach.flexShrink).toBe("0");
      expect(fach.maxHeight).toBe("none");
      expect(fach.overflowY).toBe("visible");
      expect(fach.getPropertyValue("scrollbar-gutter")).toBe("auto");
      expect(win.getComputedStyle(win.document.querySelector(".hans-karte")!).minHeight).toBe("224px");
      expect(win.getComputedStyle(win.document.querySelector(".eh-banner")!).flexShrink).toBe("0");
    }

    // Collapsed side column at 800x720 stays untouched (hans-leiste.css sets shorthand overflow: hidden).
    const zuWin = baue(800, 720, " hans-spalte-zu");
    const zuSpalte = zuWin.getComputedStyle(zuWin.document.querySelector(".hans-unten")!);
    expect(zuSpalte.justifyContent).toBe("flex-start");
    expect(zuSpalte.overflowY).not.toBe("auto");

    // 1920x1080 remains untouched (no outer scroll, inner max-height cap kept).
    const grossWin = baue(1920, 1080);
    const grossSpalte = grossWin.getComputedStyle(grossWin.document.querySelector(".hans-unten")!);
    const grossFach = grossWin.getComputedStyle(grossWin.document.querySelector(".hans-liveblick-fach")!);
    expect(grossSpalte.justifyContent).toBe("flex-end");
    expect(grossSpalte.overflowY).not.toBe("auto");
    expect(grossFach.maxHeight).not.toBe("none");
    expect(grossFach.overflowY).toBe("auto");
    expect(grossFach.getPropertyValue("scrollbar-gutter")).toBe("stable");
  });
});
