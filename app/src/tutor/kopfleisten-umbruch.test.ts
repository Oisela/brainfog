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

  it("wraps the kind buttons inside form.vneu without changing .auswahl elsewhere (0.8.51, AT2509)", () => {
    const css = `${lies("../design/base.css")}\n${lies("../ansichten/einstellungen.css")}`;
    const html =
      `<span class="auswahl" id="sonst"><button>A</button></span>` +
      `<form class="vdetail vneu"><span class="auswahl" id="arten"><button>Anthropic-API</button><button>Claude-Abo</button></span></form>`;
    expect(stil(css, html, "#arten").flexWrap).toBe("wrap");
    expect(stil(css, html, "#arten").maxWidth).toBe("100%");
    expect(stil(css, html, "#sonst").flexWrap).not.toBe("wrap");
  });
});
