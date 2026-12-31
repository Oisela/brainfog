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

  it("opens .wb-pdf as an overlay below .wb-kopf at <= 960 px with open Tutor column so the whiteboard never collapses, while keeping 1024/1280 px side-by-side (0.8.54, AT2534)", () => {
    const reiterCss = lies("../layout/reiter-links.css");
    const tokensCss = lies("../design/tokens.css");
    const baue = (breite: number, hoehe: number, opts?: { pdfSeite?: "rechts" | "links"; tutor?: "offen" | "links" | "zu" | "unten"; reiterZu?: boolean; zettel?: "keiner" | "zu" | "offen"; struktur?: boolean }) => {
      const pdfSeite = opts?.pdfSeite ?? "rechts";
      const tutor = opts?.tutor ?? "offen";
      const reiterZu = opts?.reiterZu ?? true;
      const zettel = opts?.zettel ?? "keiner";
      const struktur = opts?.struktur ?? false;
      const win = new Window({ innerWidth: breite, innerHeight: hoehe });
      const doc = win.document;
      const s = doc.createElement("style");
      s.textContent = `${tokensCss}\n${css}\n${reiterCss}\n:root { --wb-pdf: 346px; --wb-rand: 270px; --hans-spalte: 410px; }`;
      doc.head.appendChild(s);
      const tutorKlassen =
        tutor === "offen"
          ? "hans-unten hans-seite"
          : tutor === "links"
            ? "hans-unten hans-seite hans-links"
            : tutor === "zu"
              ? "hans-unten hans-seite hans-spalte-zu"
              : "hans-unten";
      const zettelHtml = zettel === "offen" ? `<div class="wb-rand"><aside>Zettel</aside></div>` : zettel === "zu" ? `<div class="wb-rand"><button class="zettel-zu">Fragen</button></div>` : `<div class="wb-rand"></div>`;
      const inhaltHtml = struktur
        ? `<div class="sf-seite" data-modus="uebung"></div><aside class="wb-pdf"></aside>`
        : `<div class="brett"></div><div class="wb-kopf"><div class="wb-kopf-teil"></div><div class="wb-werkzeuge"></div><div class="wb-kopf-rechts"></div></div><aside class="wb-pdf"></aside>${zettelHtml}`;
      doc.body.innerHTML =
        `<div class="shell"><nav class="reiter-links${reiterZu ? " reiter-zu" : ""}"></nav>` +
        `<main class="hauptbereich"><section class="tutor-whiteboard pdf-offen pdf-${pdfSeite}" style="--wb-kopf-h: 72px">${inhaltHtml}</section></main>` +
        `<div class="${tutorKlassen}"></div></div>`;
      return {
        win,
        doc,
        stil: (sel: string) => win.getComputedStyle(doc.querySelector(sel)!),
      };
    };

    // 1. Narrow window (800 × 720) with Whiteboard + PDF + open Tutor side column: PDF overlays below .wb-kopf.
    const engRechts = baue(800, 720);
    expect(engRechts.stil(".brett").left).toBe("0px");
    expect(engRechts.stil(".brett").right).toBe("0px");
    expect(engRechts.stil(".wb-kopf").left).toBe("16px");
    expect(engRechts.stil(".wb-kopf").right).toBe("16px");
    expect(engRechts.stil(".wb-pdf").top).toBe("calc(12px + 72px + 8px)");
    expect(engRechts.stil(".wb-pdf").zIndex).toBe("calc(2 + 1)");
    expect(engRechts.stil(".wb-pdf").maxWidth).toBe("calc(100% - 16px)");
    expect(lies("./tutor-seite.css")).toContain("width: min(var(--wb-pdf), 300px);");
    expect(engRechts.stil(".wb-pdf").borderTopLeftRadius).toBe("8px");
    expect(engRechts.stil(".wb-pdf").boxShadow).not.toBe("none");

    // Even with left rail open at 800 × 720, shell gives 800 - 152 - 280 = 368 px (>= 360 px) and PDF does not eat into it.
    const engMitReiter = baue(800, 720, { reiterZu: false });
    expect(engMitReiter.stil(".shell").gridTemplateColumns).toBe("min(152px, 20vw) minmax(0, 1fr) min(410px, 35vw)");
    expect(engMitReiter.stil(".brett").right).toBe("0px");
    expect(engMitReiter.stil(".wb-kopf").right).toBe("16px");

    // 2. PDF docked on the left or Tutor docked on the left at 800 × 720.
    const engPdfLinks = baue(800, 720, { pdfSeite: "links" });
    expect(engPdfLinks.stil(".brett").left).toBe("0px");
    expect(engPdfLinks.stil(".wb-kopf").left).toBe("16px");
    expect(engPdfLinks.stil(".wb-pdf").top).toBe("calc(12px + 72px + 8px)");
    expect(engPdfLinks.stil(".wb-pdf").borderTopRightRadius).toBe("8px");

    const engTutorLinks = baue(800, 720, { tutor: "links" });
    expect(engTutorLinks.stil(".brett").right).toBe("0px");
    expect(engTutorLinks.stil(".wb-kopf").right).toBe("16px");

    // 3. With overlay PDF at <= 960 px, hide open Zettel drawers (both pdf-rechts and pdf-links) and
    // any right-edge .wb-rand under pdf-rechts so neither covers the other nor shrinks .brett/.wb-kopf;
    // a collapsed Zettel tab on the opposite side of pdf-links remains visible.
    const engZettelZuRechts = baue(800, 720, { pdfSeite: "rechts", zettel: "zu" });
    expect(engZettelZuRechts.stil(".brett").right).toBe("0px");
    expect(engZettelZuRechts.stil(".wb-kopf").right).toBe("16px");
    expect(engZettelZuRechts.stil(".wb-rand").display).toBe("none");

    const engZettelOffenRechts = baue(800, 720, { pdfSeite: "rechts", zettel: "offen" });
    expect(engZettelOffenRechts.stil(".brett").right).toBe("0px");
    expect(engZettelOffenRechts.stil(".wb-kopf").right).toBe("16px");
    expect(engZettelOffenRechts.stil(".wb-rand").display).toBe("none");

    const engZettelOffenLinks = baue(800, 720, { pdfSeite: "links", zettel: "offen" });
    expect(engZettelOffenLinks.stil(".brett").left).toBe("0px");
    expect(engZettelOffenLinks.stil(".brett").right).toBe("0px");
    expect(engZettelOffenLinks.stil(".wb-kopf").left).toBe("16px");
    expect(engZettelOffenLinks.stil(".wb-kopf").right).toBe("16px");
    expect(engZettelOffenLinks.stil(".wb-rand").display).toBe("none");

    const engZettelZuLinks = baue(800, 720, { pdfSeite: "links", zettel: "zu" });
    expect(engZettelZuLinks.stil(".brett").right).toBe("0px");
    expect(engZettelZuLinks.stil(".wb-kopf").right).toBe("16px");
    expect(engZettelZuLinks.stil(".wb-rand").display).toBe("flex");
    expect(engZettelZuLinks.stil(".wb-rand").right).toBe("16px");

    // 4. At 800 × 720 with Tutor collapsed or floating bottom bar, side-by-side Whiteboard + PDF stays intact.
    for (const tutor of ["zu", "unten"] as const) {
      const ohneSpalte = baue(800, 720, { tutor });
      expect(ohneSpalte.stil(".brett").right).toBe("346px");
      expect(ohneSpalte.stil(".wb-kopf").right).toBe("calc(346px + 16px)");
      expect(ohneSpalte.stil(".wb-pdf").top).toBe("0px");
    }

    // 6. At 1024 × 900, 1280 × 720 and 1280 × 860, side-by-side Whiteboard + PDF + Tutor (and open Zettel) stays completely unchanged.
    for (const [b, h] of [
      [1024, 900],
      [1280, 720],
      [1280, 860],
    ]) {
      const breit = baue(b, h, { reiterZu: b < 1280 });
      expect(breit.stil(".brett").right).toBe("346px");
      expect(breit.stil(".wb-kopf").right).toBe("calc(346px + 16px)");
      expect(breit.stil(".wb-pdf").top).toBe("0px");
      expect(breit.stil(".wb-pdf").width).toBe("346px");
    }
    const breitZettelOffen = baue(1280, 860, { reiterZu: false, zettel: "offen" });
    expect(breitZettelOffen.stil(".wb-rand").display).toBe("flex");
    expect(breitZettelOffen.stil(".brett").right).toBe("calc(346px + 270px)");
    expect(breitZettelOffen.stil(".wb-kopf").right).toBe("calc(346px + 270px + 16px)");
  });

  it("keeps floating Tutor card below --wb-kopf-unten and keeps bottom bar & Hans figure clear of open .reiter-links at 1838×1354 (Karte 3448)", () => {
    const reiterCss = lies("../layout/reiter-links.css");
    const baue = (breite: number, hoehe: number, opts?: { reiterZu?: boolean; pdfRechts?: boolean }) => {
      const win = new Window({ innerWidth: breite, innerHeight: hoehe });
      const doc = win.document;
      const s = doc.createElement("style");
      s.textContent =
        `:root { --s2: 8px; --s3: 12px; --s4: 16px; --reiter-breite: 172px; --leiste-unten: 120px; --wb-kopf-unten: 148px; } ${css} ${reiterCss}`;
      doc.head.appendChild(s);
      doc.body.innerHTML =
        `<div class="shell"><nav class="reiter-links${opts?.reiterZu ? " reiter-zu" : ""}"></nav>` +
        `<main class="hauptbereich"><section class="tutor-whiteboard mit-plan${opts?.pdfRechts ? " pdf-offen pdf-rechts" : ""}"></section></main>` +
        `<div class="hans-unten"><section class="hans-karte"><div class="hans-karte-inhalt"></div></section>` +
        `<section class="hans-leiste"><div class="hans-rechts"><div class="hans-ecke"><img class="hans-pose" alt="" /></div></div></section></div></div>`;
      return {
        stil: (sel: string) => win.getComputedStyle(doc.querySelector(sel)!),
      };
    };

    // 1. At 1838×1354 with open .reiter-links: card stops below measured --wb-kopf-unten (148 px),
    // and floating bottom bar + Hans figure start to the right of the left rail.
    const offen = baue(1838, 1354);
    expect(offen.stil(".hans-karte").maxHeight).toBe("calc(100dvh - 120px - 148px)");
    expect(offen.stil(".hans-unten").left).toBe("172px");
    expect(offen.stil(".hans-ecke").left).toBe("calc(172px + 12px)");

    // Expanded card (.hans-karte.gross) also respects --wb-kopf-unten instead of hardcoded 6rem.
    expect(lies("./frei/hans-leiste.css")).toContain("height: min(70dvh, 100dvh - var(--leiste-unten, 0px) - var(--wb-kopf-unten, 6rem));");

    // 2. With PDF docked right and Hans enabled, .hans-unten adds --reiter-breite to --hans-platz.
    const mitPdf = baue(1838, 1354, { pdfRechts: true });
    expect(mitPdf.stil(".hans-unten").left).toContain("172px +");

    // 3. With collapsed .reiter-links, bottom bar and Hans figure return to the viewport edge.
    const zu = baue(1838, 1354, { reiterZu: true });
    expect(zu.stil(".hans-unten").left).toBe("0px");
    expect(zu.stil(".hans-ecke").left).toBe("12px");

    // 4. Below 1000 px with open rail, .hans-unten and .hans-ecke use the narrow rail width formula (and .hans-unten omits Hans offset at <= 900 px where .hans-ecke is hidden).
    const eng = baue(960, 700);
    expect(eng.stil(".hans-unten").left).toContain("min(172px, 192px) +");
    expect(eng.stil(".hans-ecke").left).toBe("calc(min(172px, 192px) + 12px)");
    const sehrEng = baue(800, 700);
    expect(sehrEng.stil(".hans-unten").left).not.toContain("+");
    expect(lies("./tutor-seite.css")).toContain("left: min(var(--reiter-breite, 152px), 20vw);");
  });
});
