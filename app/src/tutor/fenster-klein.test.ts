import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";

// Test Z1d, E6: at 800 × 600 the tutor window reached over the top edge, the gear went into a
// second row and the field was 113 px wide.
const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const css = lies("./frei/hans-leiste.css") + lies("./tutor-seite.css");

function stil(breite: number, sel: string, pdf = false) {
  const win = new Window({ innerWidth: breite, innerHeight: 600 });
  const doc = win.document;
  const s = doc.createElement("style");
  s.textContent = `:root { --s4: 16px; } ${css}`;
  doc.head.appendChild(s);
  doc.body.innerHTML =
    `<div class="shell"><div class="tutor-whiteboard${pdf ? " pdf-offen pdf-rechts" : ""}"></div><div class="hans-unten"><section class="hans-karte"><div class="hans-karte-inhalt"></div></section>` +
    `<section class="hans-leiste"><div class="hans-rechts"><div class="chat-frage"></div><form class="hans-eingabe"><div class="hans-feld"></div></form></div></section></div></div>`;
  return win.getComputedStyle(doc.querySelector(sel)!);
}

describe("tutor window on a small screen (test Z1d, E6)", () => {
  it("takes the width the window has, so field and buttons stay in one row", () => {
    // happy-dom leaves `min(74%, 900px)` empty; what counts is that the narrow rule is not taken.
    expect(stil(1280, ".hans-leiste").width).not.toContain("100%");
    expect(stil(800, ".hans-leiste").width).toBe("calc(100% - 2 * 16px)");
    expect(stil(800, ".hans-karte").width).toBe("calc(100% - 2 * 16px)");
  });

  it("never reaches over the top edge: the card ends below the head, the question scrolls", () => {
    // From the top of the bar (--leiste-unten, measured) up to below the head.
    expect(stil(800, ".hans-karte").maxHeight).toBe("calc(100dvh - 0px - 96px)");
    expect(stil(800, ".hans-karte-inhalt").minHeight).toBe("0");
    expect(stil(800, ".chat-frage").maxHeight).toMatch(/dvh/);
    expect(stil(800, ".chat-frage").overflowY).toBe("auto");
  });

  it("leaves head and block free: the window ends below the head with room for the block, the question scrolls in it (test Z2, 800 × 600)", () => {
    // From the bottom edge up to the head (--wb-kopf-unten, measured by Uebersicht.tsx), 60 % of it.
    expect(stil(800, ".hans-rechts").maxHeight).toBe("calc((100dvh - 16px - 96px) * 0.6)");
    expect(stil(800, ".hans-rechts").display).toBe("flex");
    expect(stil(800, ".hans-rechts").flexDirection).toBe("column");
    expect(stil(800, ".chat-frage").minHeight).toBe("0");
    expect(stil(800, ".chat-frage").flexShrink).toBe("1");
  });

  it("gives the field a row of its own beside the script, so it stays usable wide (test Z2: 114 px)", () => {
    expect(stil(800, ".hans-feld", true).flexBasis).toBe("100%");
    expect(stil(800, ".hans-feld", true).order).toBe("-1");
    expect(stil(800, ".hans-feld").flexBasis).not.toBe("100%");
    expect(stil(1280, ".hans-feld", true).flexBasis).not.toBe("100%");
  });

  it("compacts head, bar buttons and check question at 800 × 600 so nothing leaves the viewport (0.7, Z4-A, point 40, E6)", () => {
    const win = new Window({ innerWidth: 800, innerHeight: 600 });
    const doc = win.document;
    const s = doc.createElement("style");
    s.textContent = `:root { --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --knopf-h: 44px; --knopf-h-klein: 32px; } ${css}`;
    doc.head.appendChild(s);
    doc.body.innerHTML =
      `<div class="shell"><div class="tutor-whiteboard pdf-offen pdf-rechts"><div class="wb-kopf"><div class="wb-kopf-teil"><button class="wb-kopf-symbol"></button><button class="wb-kopf-name">Langes Thema</button></div></div></div>` +
      `<div class="hans-unten"><section class="hans-leiste"><div class="hans-rechts"><div class="chat-frage"><button class="chat-frage-knopf"></button></div>` +
      `<form class="hans-eingabe"><div class="hans-feld"></div><button class="tutor-symbol"></button></form></div></section></div></div>`;
    expect(win.getComputedStyle(doc.querySelector(".wb-kopf-symbol")!).minHeight).toBe("32px");
    expect(win.getComputedStyle(doc.querySelector(".chat-frage-knopf")!).minHeight).toBe("32px");
    expect(win.getComputedStyle(doc.querySelector(".hans-eingabe > .tutor-symbol")!).height).toBe("32px");
  });

  it("makes room on the right for the Zettel drawer without covering the board, and hides it when empty (0.8, A1)", () => {
    const win = new Window({ innerWidth: 1024, innerHeight: 700 });
    const doc = win.document;
    const s = doc.createElement("style");
    s.textContent = `${css} :root { --s4: 16px; --wb-pdf: 260px; --wb-rand: 270px; }`;
    doc.head.appendChild(s);
    doc.body.innerHTML =
      `<div class="shell"><div class="tutor-whiteboard"><div class="wb-kopf"></div><button class="wb-pdf-reiter"></button><div class="brett"></div><div class="wb-rand"></div></div>` +
      `<div class="hans-unten"></div></div>`;
    const rand = doc.querySelector(".wb-rand")!;
    expect(win.getComputedStyle(rand).display).toBe("none");
    rand.innerHTML = "<aside>Zettel</aside>";
    expect(win.getComputedStyle(rand).display).not.toBe("none");
    expect(win.getComputedStyle(doc.querySelector(".brett")!).right).toBe("270px");
    expect(win.getComputedStyle(doc.querySelector(".hans-unten")!).right).toBe("270px");
    // Collapsed Zettel tab: whiteboard, head, PDF tab and tutor bar reclaim the full width (AB1).
    doc.body.innerHTML =
      `<div class="shell"><div class="tutor-whiteboard"><div class="wb-kopf"></div><button class="wb-pdf-reiter"></button><div class="brett"></div><div class="wb-rand"><button class="zettel-zu">Fragen</button></div></div>` +
      `<div class="hans-unten"></div></div>`;
    expect(win.getComputedStyle(doc.querySelector(".brett")!).right).toBe("0px");
    expect(win.getComputedStyle(doc.querySelector(".wb-kopf")!).right).toBe("16px");
    expect(win.getComputedStyle(doc.querySelector(".wb-pdf-reiter")!).right).toBe("16px");
    expect(win.getComputedStyle(doc.querySelector(".hans-unten")!).right).toBe("0px");
  });

  it("aligns Hans' sentence left and lays out the button row left to right with skip at the far right (0.8, A1)", () => {
    const win = new Window({ innerWidth: 1024, innerHeight: 700 });
    const doc = win.document;
    const s = doc.createElement("style");
    s.textContent = `:root { --s2: 8px; --s4: 16px; } ${css}`;
    doc.head.appendChild(s);
    doc.body.innerHTML =
      `<div class="hans-leiste"><div class="hans-rechts"><div class="hans-status"><span class="hans-status-text">Wie fängst du an?</span></div>` +
      `<div class="hans-knoepfe"><button class="primaer">Ansatz sagen</button><button>Weiß nicht</button><button class="hans-knopf-leise">Überspringen</button></div></div></div>`;
    expect(win.getComputedStyle(doc.querySelector(".hans-status-text")!).textAlign).toBe("left");
    expect(win.getComputedStyle(doc.querySelector(".hans-knoepfe")!).justifyContent).toBe("flex-start");
    expect(win.getComputedStyle(doc.querySelector(".hans-knopf-leise")!).marginLeft).toBe("auto");
  });

  it("keeps the Tutor side-column textarea on its own full top row and hides collapsed columns & Hans figure at 800 × 900 px (AT1668)", () => {
    const reiterCss = lies("../layout/reiter-links.css");
    const win = new Window({ innerWidth: 800, innerHeight: 900 });
    const doc = win.document;
    const s = doc.createElement("style");
    s.textContent = `:root { --s1: 4px; --s2: 8px; --s3: 12px; --s4: 16px; --knopf-h: 44px; --knopf-h-klein: 32px; } ${css} ${reiterCss}`;
    doc.head.appendChild(s);

    // 1. Open Tutor side column at 800 px: textarea gets its own full top row above the icon strip.
    doc.body.innerHTML =
      `<div class="shell"><aside class="reiter-links"></aside><main class="hauptbereich"></main>` +
      `<div class="hans-unten hans-seite"><button class="hans-spalte-knopf"></button>` +
      `<section class="hans-leiste"><div class="hans-rechts"><div class="hans-ecke"><img class="hans-pose" alt="" /></div>` +
      `<form class="hans-eingabe"><div class="hans-feld"><textarea></textarea><button class="hans-senden"></button></div></form></div></section></div></div>`;

    const feldStil = win.getComputedStyle(doc.querySelector(".hans-feld")!);
    const textStil = win.getComputedStyle(doc.querySelector(".hans-feld > textarea")!);
    const sendenStil = win.getComputedStyle(doc.querySelector(".hans-senden")!);
    const eckeStil = win.getComputedStyle(doc.querySelector(".hans-ecke")!);

    expect(feldStil.flexWrap).toBe("wrap");
    expect(feldStil.flexBasis).toBe("100%");
    expect(feldStil.minWidth).toMatch(/^0(px)?$/);
    expect(textStil.flexBasis).toBe("100%");
    expect(textStil.order).toBe("-1");
    expect(sendenStil.marginLeft).toBe("auto");
    // Even if Hans is explicitly enabled, it stays hidden at <= 900 px split-screen so it covers nothing.
    expect(eckeStil.display).toBe("none");

    // 2. Collapsed Tutor column (e.g. Gehirn default at 800 px): inner bar is display:none so it cannot overflow past x = 800 px.
    doc.querySelector(".hans-unten")!.classList.add("hans-spalte-zu");
    expect(win.getComputedStyle(doc.querySelector(".hans-leiste")!).display).toBe("none");
  });

  it("stacks the '+' menu cleanly above .wb-werkzeuge (#1711)", () => {
    const win = new Window({ innerWidth: 800, innerHeight: 700 });
    const doc = win.document;
    const s = doc.createElement("style");
    s.textContent = `:root { --z-leiste: 2; --z-schwebend: 30; } ${css}`;
    doc.head.appendChild(s);
    doc.body.innerHTML =
      `<div class="shell"><div class="tutor-whiteboard"><div class="wb-kopf"><div class="wb-kopf-teil"><div class="wb-kopf-start"><div class="wb-kopf-menue"></div></div></div><div class="wb-werkzeuge"></div></div></div></div>`;

    const kopf = win.getComputedStyle(doc.querySelector(".wb-kopf")!);
    const menue = win.getComputedStyle(doc.querySelector(".wb-kopf-menue")!);
    const werkzeuge = win.getComputedStyle(doc.querySelector(".wb-werkzeuge")!);
    expect(Number(kopf.zIndex)).toBe(30);
    expect(Number(menue.zIndex)).toBeGreaterThan(Number(werkzeuge.zIndex));
  });

  it("truncates long titles inside .wb-kopf-titelgruppe and keeps exercise controls non-overlapping (#1723)", () => {
    const win = new Window({ innerWidth: 700, innerHeight: 800 });
    const doc = win.document;
    const s = doc.createElement("style");
    s.textContent = `${css}`;
    doc.head.appendChild(s);
    doc.body.innerHTML =
      `<div class="shell"><div class="tutor-whiteboard"><div class="wb-kopf">` +
      `<div class="wb-kopf-teil"><span class="wb-kopf-titelgruppe"><span class="wb-kopf-cortex">Optik</span><button class="wb-kopf-name">Langer Übungstitel</button></span></div>` +
      `<div class="wb-werkzeuge"></div>` +
      `<div class="wb-kopf-rechts"><button class="uebung-zeitdruck">Zeitdruck</button><button class="uebung-von-vorn">Von vorn</button></div>` +
      `</div></div></div>`;

    const gruppe = win.getComputedStyle(doc.querySelector(".wb-kopf-titelgruppe")!);
    const name = win.getComputedStyle(doc.querySelector(".wb-kopf-name")!);
    const cortex = win.getComputedStyle(doc.querySelector(".wb-kopf-cortex")!);
    const rechts = win.getComputedStyle(doc.querySelector(".wb-kopf-rechts")!);
    expect(gruppe.minWidth).toBe("0");
    expect(gruppe.overflow).toBe("hidden");
    expect(name.minWidth).toBe("0");
    expect(name.textOverflow).toBe("ellipsis");
    expect(cortex.textOverflow).toBe("ellipsis");
    expect(rechts.minWidth).toBe("0");
    expect(rechts.flexWrap).toBe("wrap");

    const tutorCss = lies("./tutor-seite.css");
    expect(tutorCss).toContain("@container wb (max-width: 1240px)");
    expect(tutorCss).toContain("@container wb (max-width: 1460px)");
    expect(tutorCss).not.toContain("minmax(min(100%, 10rem), 1fr)");
    expect(tutorCss.match(/grid-template-columns:\s*minmax\(min\(100%, 6rem\), 1fr\) auto;/g)).toHaveLength(3);
  });

  it("caps Tutor column and sidebar width below 1000 px so StrukturArbeitsflaeche is never crushed at 800 × 900 px while preserving 1024 px (#1919)", () => {
    const reiterCss = lies("../layout/reiter-links.css");
    const hansCss = lies("./frei/hans-leiste.css");
    // At <= 1000 px, even if a stored --hans-spalte (e.g. 440px) is set, the grid caps Tutor width so >= 360px remain for the workspace.
    expect(reiterCss).toMatch(/@media\s*\(max-width:\s*1000px\)/);
    expect(reiterCss).toMatch(/min\(var\(--hans-spalte/);
    expect(hansCss).toMatch(/@media\s*\(max-width:\s*1000px\)/);

    const gridSpalten = (breite: number) => {
      const win = new Window({ innerWidth: breite, innerHeight: 900 });
      const doc = win.document;
      const s = doc.createElement("style");
      s.textContent = `${hansCss}\n${reiterCss}`;
      doc.head.appendChild(s);
      doc.body.innerHTML =
        `<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>`;
      return win.getComputedStyle(doc.querySelector(".shell")!).gridTemplateColumns;
    };
    expect(gridSpalten(800)).toBe("min(152px, 20vw) minmax(0, 1fr) min(280px, 35vw)");
    expect(gridSpalten(1024)).toContain("clamp(400px, 32vw, 440px)");
    expect(gridSpalten(1024)).not.toContain("280px");
  });
});
