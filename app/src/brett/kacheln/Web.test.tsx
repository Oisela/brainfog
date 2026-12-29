// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrettFlaeche } from "../BrettFlaeche";
import { leereWebCache, WebAusschnittKarte, WebKachel } from "./Web";
import { BrettKontext } from "../karten";
import { WEB_ABWURF, WEB_STELLE, type WebAbwurf } from "../flaeche";
import { KACHEL_ZEIGEN } from "../geometrie";
import { renderFormel } from "../../markdown/render";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import type { BrettElement } from "../../../../typen/BrettElement";
import type { WebInhalt } from "../../../../typen/WebInhalt";

const befehl = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: befehl, isTauri: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type WebEl = Extract<BrettElement, { art: "web" }>;

const WEB_EL: WebEl = {
  art: "web",
  id: "W1",
  url: "https://arxiv.org/abs/2301.07041",
  x: 0,
  y: 0,
  b: 32,
  h: 24,
};

describe("WebKachel", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    befehl.mockReset();
    leereWebCache();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  it("renders title, domain, metadata, reader text, and arXiv PDF hint without executing HTML", async () => {
    const antwort: WebInhalt = {
      url: WEB_EL.url,
      domain: "arxiv.org",
      titel: "Quanteneffekte <script>alert(1)</script>",
      autor: "Ada Lovelace",
      datum: "2026-03-14",
      absaetze: [
        { art: "ueberschrift", text: "Einleitung" },
        { art: "absatz", text: "Text mit <img src=x onerror=alert(1)> sicher als Text." },
      ],
      lesetext: "## Einleitung\n\nText mit <img src=x onerror=alert(1)> sicher als Text.",
      pdf_hinweis: {
        pdf_url: "https://arxiv.org/pdf/2301.07041.pdf",
        arxiv_id: "2301.07041",
      },
    };
    befehl.mockImplementation(async (cmd) => (cmd === "web_kachel_laden" ? antwort : null));

    await act(async () => {
      root.render(<WebKachel el={WEB_EL} style={{ left: 0, top: 0, width: 320, height: 240 }} />);
    });

    expect(befehl).toHaveBeenCalledWith("web_kachel_laden", { url: WEB_EL.url });
    expect(box.querySelector(".brett-web-titel")?.textContent).toBe("Quanteneffekte <script>alert(1)</script>");
    expect(box.querySelector(".brett-web-domain")?.textContent).toBe("arxiv.org");
    expect(box.textContent).toContain("Ada Lovelace");
    expect(box.textContent).toContain("2026-03-14");
    expect(box.querySelector(".brett-web-inhalt h4")?.textContent).toBe("Einleitung");
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Text mit <img src=x onerror=alert(1)> sicher als Text.");
    // XSS guard: no script or img elements injected into the DOM.
    expect(box.querySelector("script")).toBeNull();
    expect(box.querySelector("img")).toBeNull();

    expect(box.querySelector(".brett-web-pdf")?.textContent).toContain("arXiv:2301.07041");

    const knoepfe = [...box.querySelectorAll<HTMLButtonElement>(".brett-web-knopf")];
    const original = knoepfe.find((b) => b.textContent === "Original öffnen")!;
    const pdf = knoepfe.find((b) => b.textContent === "PDF öffnen")!;

    await act(async () => original.click());
    expect(befehl).toHaveBeenCalledWith("buehne_link_oeffnen", { url: WEB_EL.url });

    await act(async () => pdf.click());
    expect(befehl).toHaveBeenCalledWith("buehne_link_oeffnen", { url: "https://arxiv.org/pdf/2301.07041.pdf" });
  });

  it("shows error state on failure and retries when requested", async () => {
    let versuche = 0;
    befehl.mockImplementation(async (cmd) => {
      if (cmd !== "web_kachel_laden") return null;
      versuche += 1;
      if (versuche === 1) throw new Error("Keine Antwort.");
      return {
        url: WEB_EL.url,
        domain: "arxiv.org",
        titel: "Geladen",
        absaetze: [{ art: "absatz", text: "Inhalt da." }],
        lesetext: "Inhalt da.",
      } satisfies WebInhalt;
    });

    await act(async () => {
      root.render(<WebKachel el={WEB_EL} style={{ left: 0, top: 0, width: 320, height: 240 }} />);
    });

    expect(box.querySelector('[role="alert"]')?.textContent).toContain("Keine Antwort.");
    const retry = box.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    await act(async () => retry.click());

    expect(box.querySelector('[role="alert"]')).toBeNull();
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Inhalt da.");
  });

  it("navigates URLs inside the tile with history, reload, and inline validation, and opens searches in the browser (FB3120)", async () => {
    const seiten: Record<string, WebInhalt> = {
      "https://arxiv.org/abs/2301.07041": {
        url: "https://arxiv.org/abs/2301.07041",
        domain: "arxiv.org",
        titel: "Startseite",
        absaetze: [{ art: "absatz", text: "Starttext." }],
        lesetext: "Starttext.",
      },
      "https://example.org/ziel": {
        url: "https://example.org/ziel",
        domain: "example.org",
        titel: "Zielseite",
        absaetze: [{ art: "absatz", text: "Zieltext." }],
        lesetext: "Zieltext.",
      },
      "https://example.org/leer": {
        url: "https://example.org/leer",
        domain: "example.org",
        titel: "Leere Seite",
        absaetze: [],
        lesetext: "",
      },
    };
    let ladeZaehler = 0;
    befehl.mockImplementation(async (cmd, args) => {
      if (cmd !== "web_kachel_laden") return null;
      ladeZaehler += 1;
      const url = (args as { url: string }).url;
      return seiten[url] ?? { url, domain: "unbekannt", titel: url, absaetze: [], lesetext: "" };
    });

    await act(async () => {
      root.render(<WebKachel el={WEB_EL} style={{ left: 0, top: 0, width: 420, height: 300 }} />);
    });

    const feld = () => box.querySelector<HTMLInputElement>('.brett-web-nav input[aria-label="Adresse oder Suchbegriff"]')!;
    const knopf = (label: string) => box.querySelector<HTMLButtonElement>(`.brett-web-nav button[aria-label="${label}"]`)!;
    const tippe = async (wert: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld(), wert);
        feld().dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const absenden = async () => {
      await act(async () => {
        box.querySelector<HTMLFormElement>(".brett-web-nav")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
    };

    expect(feld().value).toBe(WEB_EL.url);
    expect(knopf("Zurück").disabled).toBe(true);
    expect(knopf("Vorwärts").disabled).toBe(true);

    // Invalid scheme shows inline error without losing current page or leaving the tile.
    await tippe("javascript:alert(1)");
    await absenden();
    expect(box.querySelector('.brett-web-status[role="alert"]')?.textContent).toContain("http");
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Starttext.");
    expect(befehl).not.toHaveBeenCalledWith("buehne_link_oeffnen", expect.anything());

    // Navigating to a URL updates the tile and history inside the mini-browser.
    await tippe("example.org/ziel");
    await absenden();
    expect(befehl).toHaveBeenCalledWith("web_kachel_laden", { url: "https://example.org/ziel" });
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Zieltext.");
    expect(feld().value).toBe("https://example.org/ziel");
    expect(knopf("Zurück").disabled).toBe(false);
    expect(knopf("Vorwärts").disabled).toBe(true);

    // Search query opens in the system browser instead of stranding the tile on an empty reader page.
    await tippe("Optik");
    await absenden();
    expect(befehl).toHaveBeenCalledWith("buehne_link_oeffnen", { url: "https://duckduckgo.com/?q=Optik" });
    expect(befehl).not.toHaveBeenCalledWith("web_kachel_laden", { url: "https://duckduckgo.com/?q=Optik" });
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Zieltext.");

    // "Original öffnen" uses the currently navigated URL, not the initial el.url.
    befehl.mockClear();
    const original = [...box.querySelectorAll<HTMLButtonElement>(".brett-web-kopf .brett-web-knopf")].find((b) => b.textContent === "Original öffnen")!;
    await act(async () => original.click());
    expect(befehl).toHaveBeenCalledWith("buehne_link_oeffnen", { url: "https://example.org/ziel" });

    // A page with empty reader text shows an honest notice without a duplicate "Original öffnen" button.
    await tippe("example.org/leer");
    await absenden();
    expect(befehl).toHaveBeenCalledWith("web_kachel_laden", { url: "https://example.org/leer" });
    const inhalt = box.querySelector(".brett-web-inhalt")!;
    expect(inhalt.textContent).toContain("Diese Seite liefert keinen Lesetext (z. B. Seiten, die nur per JavaScript laden).");
    expect(inhalt.textContent).not.toContain("X-Frame-Options");
    expect(inhalt.textContent).not.toContain("CSP");
    expect([...inhalt.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Erneut versuchen"]);

    // Back / Forward navigate the in-tile history.
    await act(async () => knopf("Zurück").click());
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Zieltext.");
    expect(knopf("Vorwärts").disabled).toBe(false);

    await act(async () => knopf("Zurück").click());
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Starttext.");
    expect(knopf("Zurück").disabled).toBe(true);

    await act(async () => knopf("Vorwärts").click());
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Zieltext.");

    // Reload bypasses webCache and fetches the active URL again.
    const vorher = ladeZaehler;
    await act(async () => knopf("Neu laden").click());
    expect(ladeZaehler).toBe(vorher + 1);
  });

  it("keeps navigated page and history across unmount/remount and resets when el.url changes", async () => {
    const seiten: Record<string, WebInhalt> = {
      "https://arxiv.org/abs/2301.07041": {
        url: "https://arxiv.org/abs/2301.07041",
        domain: "arxiv.org",
        titel: "Seite A",
        absaetze: [{ art: "absatz", text: "Inhalt A" }],
        lesetext: "Inhalt A",
      },
      "https://example.org/b": {
        url: "https://example.org/b",
        domain: "example.org",
        titel: "Seite B",
        absaetze: [{ art: "absatz", text: "Inhalt B" }],
        lesetext: "Inhalt B",
      },
      "https://example.org/c": {
        url: "https://example.org/c",
        domain: "example.org",
        titel: "Seite C",
        absaetze: [{ art: "absatz", text: "Inhalt C" }],
        lesetext: "Inhalt C",
      },
    };
    befehl.mockImplementation(async (cmd, args) => (cmd === "web_kachel_laden" ? seiten[(args as { url: string }).url] : null));

    const feld = () => box.querySelector<HTMLInputElement>('.brett-web-nav input[aria-label="Adresse oder Suchbegriff"]')!;
    const knopf = (label: string) => box.querySelector<HTMLButtonElement>(`.brett-web-nav button[aria-label="${label}"]`)!;

    await act(async () => {
      root.render(<WebKachel el={WEB_EL} style={{ left: 0, top: 0, width: 420, height: 300 }} />);
    });
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld(), "https://example.org/b");
      feld().dispatchEvent(new Event("input", { bubbles: true }));
      box.querySelector<HTMLFormElement>(".brett-web-nav")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(feld().value).toBe("https://example.org/b");
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Inhalt B");

    // Simulate viewport culling: unmount and remount the tile with the same id and el.url.
    await act(async () => root.unmount());
    root = createRoot(box);
    await act(async () => {
      root.render(<WebKachel el={WEB_EL} style={{ left: 0, top: 0, width: 420, height: 300 }} />);
    });
    expect(feld().value).toBe("https://example.org/b");
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Inhalt B");
    expect(knopf("Zurück").disabled).toBe(false);
    expect(knopf("Vorwärts").disabled).toBe(true);

    // Changing el.url discards the stored history for that tile.
    await act(async () => {
      root.render(<WebKachel el={{ ...WEB_EL, url: "https://example.org/c" }} style={{ left: 0, top: 0, width: 420, height: 300 }} />);
    });
    expect(feld().value).toBe("https://example.org/c");
    expect(box.querySelector(".brett-web-inhalt p")?.textContent).toBe("Inhalt C");
    expect(knopf("Zurück").disabled).toBe(true);
    expect(knopf("Vorwärts").disabled).toBe(true);
  });
});

describe("Aus der Web-Kachel aufs Whiteboard ziehen (0.9, RW2)", () => {
  let box: HTMLDivElement;
  let root: Root;
  const STIL = { left: 0, top: 0, width: 320, height: 240 };
  const INHALT: WebInhalt = {
    url: WEB_EL.url,
    domain: "arxiv.org",
    titel: "Wellen",
    absaetze: [
      { art: "ueberschrift", text: "Einleitung" },
      { art: "absatz", text: "Energie ist \\(E=mc^2\\) genau." },
      { art: "bild", text: "Welle", bild: "https://arxiv.org/welle.png" },
    ],
    lesetext: "",
  };

  beforeEach(() => {
    befehl.mockReset();
    leereWebCache();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  const abwuerfe = () => {
    const liste: WebAbwurf[] = [];
    box.addEventListener(WEB_ABWURF, (e) => liste.push((e as CustomEvent<WebAbwurf>).detail));
    return liste;
  };

  it("offers the marked text with its formula as TeX and sends it with the place it came from", async () => {
    befehl.mockImplementation(async (cmd) => (cmd === "web_kachel_laden" ? INHALT : null));
    const liste = abwuerfe();
    await act(async () => root.render(<WebKachel el={WEB_EL} style={STIL} />));
    expect(box.querySelector(".brett-web-kopf")!.textContent).not.toContain("Aufs Whiteboard ziehen");

    const absatz = box.querySelector('[data-stelle="1"]')!;
    expect(absatz.querySelector(".katex")).not.toBeNull();
    const r = document.createRange();
    r.selectNodeContents(absatz);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(r);
    await act(async () => void box.querySelector(".brett-web-inhalt")!.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));

    const knopf = [...box.querySelectorAll<HTMLButtonElement>(".brett-web-kopf button")].find((b) => b.textContent === "Aufs Whiteboard ziehen")!;
    await act(async () => knopf.click());
    expect(liste).toEqual([{ von: "W1", url: WEB_EL.url, titel: "Wellen", auszug: "Energie ist \\(E=mc^2\\) genau.", stelle: 1 }]);
  });

  it("stores a picture through the shell and sends its local path with the alt text", async () => {
    befehl.mockImplementation(async (cmd) => (cmd === "web_kachel_laden" ? INHALT : cmd === "web_bild_ablegen" ? "anhang/wb/X.png" : null));
    const liste = abwuerfe();
    await act(async () => root.render(<WebKachel el={WEB_EL} style={STIL} />));
    await act(async () => box.querySelector<HTMLButtonElement>('[data-stelle="2"] button')!.click());
    expect(befehl).toHaveBeenCalledWith("web_bild_ablegen", { url: "https://arxiv.org/welle.png" });
    expect(liste).toEqual([{ von: "W1", url: WEB_EL.url, titel: "Wellen", auszug: "Welle", bild: "anhang/wb/X.png", stelle: 2 }]);
  });

  it("blocks double-click on image pull while web_bild_ablegen is in flight and ignores resolve after unmount (#2623)", async () => {
    let fertig!: (pfad: string) => void;
    befehl.mockImplementation((cmd) =>
      cmd === "web_kachel_laden"
        ? Promise.resolve(INHALT)
        : cmd === "web_bild_ablegen"
          ? new Promise<string>((r) => (fertig = r))
          : Promise.resolve(null),
    );
    const liste = abwuerfe();
    await act(async () => root.render(<WebKachel el={WEB_EL} style={STIL} />));
    const btn = box.querySelector<HTMLButtonElement>('[data-stelle="2"] button')!;
    await act(async () => btn.click());
    expect(btn.disabled).toBe(true);
    await act(async () => btn.click());
    expect(befehl.mock.calls.filter((c) => c[0] === "web_bild_ablegen")).toHaveLength(1);
    act(() => root.unmount());
    await act(async () => fertig("anhang/wb/X.png"));
    expect(liste).toEqual([]);
  });

  it("stores no picture on a read-only board", async () => {
    befehl.mockImplementation(async (cmd) => (cmd === "web_kachel_laden" ? INHALT : null));
    box.classList.add("brett-raum");
    const liste = abwuerfe();
    await act(async () => root.render(<WebKachel el={WEB_EL} style={STIL} />));
    await act(async () => box.querySelector<HTMLButtonElement>('[data-stelle="2"] button')!.click());
    expect(befehl).not.toHaveBeenCalledWith("web_bild_ablegen", expect.anything());
    expect(liste).toEqual([]);
  });

  it("lights up the place a cut-out came from", async () => {
    befehl.mockImplementation(async (cmd) => (cmd === "web_kachel_laden" ? INHALT : null));
    await act(async () => root.render(<WebKachel el={WEB_EL} style={STIL} />));
    await act(async () => void document.dispatchEvent(new CustomEvent(WEB_STELLE, { detail: { id: "W1", stelle: 1 } })));
    expect(box.querySelector('[data-stelle="1"]')!.classList.contains("brett-web-leuchtet")).toBe(true);
    expect(box.querySelector('[data-stelle="0"]')!.classList.contains("brett-web-leuchtet")).toBe(false);
  });

  const AUSSCHNITT = { ...WEB_EL, id: "A1", titel: "Wellen", auszug: "Energie \\(E=mc^2\\)", stelle: 1, von: "W1", abgerufen: "2026-12-19", b: 24, h: 10 };
  const stand = (elemente: BrettStand["elemente"]) => ({ id: "B", titel: "B", elemente }) as unknown as BrettStand;

  it("shows the cut-out with title, domain and date, and jumps back to its source tile", async () => {
    const gezeigt: unknown[] = [];
    const stellen: unknown[] = [];
    const zeige = (e: Event) => gezeigt.push((e as CustomEvent).detail);
    const stelle = (e: Event) => stellen.push((e as CustomEvent).detail);
    document.addEventListener(KACHEL_ZEIGEN, zeige);
    document.addEventListener(WEB_STELLE, stelle);
    await act(async () =>
      root.render(
        <BrettKontext.Provider value={stand([WEB_EL, AUSSCHNITT] as BrettStand["elemente"])}>
          <WebAusschnittKarte el={AUSSCHNITT} style={STIL} />
        </BrettKontext.Provider>,
      ),
    );
    expect(box.innerHTML).toContain(renderFormel("E=mc^2", false, "keins"));
    const quelle = box.querySelector<HTMLButtonElement>(".brett-ausschnitt-quelle button")!;
    expect(quelle.textContent).toBe("Wellen · arxiv.org · abgerufen 19.12.2026");
    await act(async () => quelle.click());
    document.removeEventListener(KACHEL_ZEIGEN, zeige);
    document.removeEventListener(WEB_STELLE, stelle);
    expect(gezeigt).toEqual(["W1"]);
    expect(stellen).toEqual([{ id: "W1", stelle: 1, url: WEB_EL.url }]);
    expect(befehl).not.toHaveBeenCalledWith("buehne_link_oeffnen", expect.anything());
  });

  it("navigates back to the cut-out's source URL before lighting up its paragraph", async () => {
    const seiteA: WebInhalt = {
      url: "https://example.org/a",
      domain: "example.org",
      titel: "Seite A",
      absaetze: [
        { art: "absatz", text: "A0" },
        { art: "absatz", text: "A1" },
      ],
      lesetext: "",
    };
    const seiteB: WebInhalt = {
      url: "https://example.org/b",
      domain: "example.org",
      titel: "Seite B",
      absaetze: [
        { art: "absatz", text: "B0" },
        { art: "absatz", text: "B1" },
      ],
      lesetext: "",
    };
    const kachelEl: WebEl = { ...WEB_EL, url: seiteB.url };
    const ausschnittA: WebEl = { ...kachelEl, id: "A1", url: seiteA.url, auszug: "A1", stelle: 1, von: "W1", b: 24, h: 10 };
    const ausschnittB: WebEl = { ...kachelEl, id: "B1", url: seiteB.url, auszug: "B1", stelle: 1, von: "W1", b: 24, h: 10 };
    let fertigA!: (wert: WebInhalt) => void;
    befehl.mockImplementation((cmd, args) => {
      if (cmd !== "web_kachel_laden") return Promise.resolve(null);
      const url = (args as { url: string }).url;
      if (url === seiteA.url) return new Promise<WebInhalt>((r) => (fertigA = r));
      return Promise.resolve(seiteB);
    });

    await act(async () =>
      root.render(
        <BrettKontext.Provider value={stand([kachelEl, ausschnittA, ausschnittB] as BrettStand["elemente"])}>
          <WebKachel el={kachelEl} style={STIL} />
          <WebAusschnittKarte el={ausschnittA} style={STIL} />
          <WebAusschnittKarte el={ausschnittB} style={STIL} />
        </BrettKontext.Provider>,
      ),
    );
    expect(box.querySelector('[data-stelle="1"]')?.textContent).toBe("B1");

    // Jump back to A while A is still loading: B1 must not light up; once A arrives, A1 lights up.
    const feld = box.querySelector<HTMLInputElement>('.brett-web-nav input[aria-label="Adresse oder Suchbegriff"]')!;
    const quellen = box.querySelectorAll<HTMLButtonElement>(".brett-ausschnitt-quelle button");
    await act(async () => quellen[0].click());
    expect(feld.value).toBe(seiteA.url);
    expect(box.querySelector(".brett-web-leuchtet")).toBeNull();
    await act(async () => fertigA(seiteA));
    expect(box.querySelector('[data-stelle="1"]')?.textContent).toBe("A1");
    expect(box.querySelector('[data-stelle="1"]')?.classList.contains("brett-web-leuchtet")).toBe(true);

    // Reverse: jump back to B from cut-out B -> navigates to B and lights up B1.
    await act(async () => quellen[1].click());
    expect(feld.value).toBe(seiteB.url);
    expect(box.querySelector('[data-stelle="1"]')?.textContent).toBe("B1");
    expect(box.querySelector('[data-stelle="1"]')?.classList.contains("brett-web-leuchtet")).toBe(true);
  });

  it("applies target page and highlight when jumping back to a viewport-culled source tile on BrettFlaeche", async () => {
    const seiteA: WebInhalt = {
      url: "https://example.org/a",
      domain: "example.org",
      titel: "Seite A",
      absaetze: [
        { art: "absatz", text: "A0" },
        { art: "absatz", text: "A1" },
      ],
      lesetext: "",
    };
    const seiteB: WebInhalt = {
      url: "https://example.org/b",
      domain: "example.org",
      titel: "Seite B",
      absaetze: [
        { art: "absatz", text: "B0" },
        { art: "absatz", text: "B1" },
      ],
      lesetext: "",
    };
    befehl.mockImplementation(async (cmd, args) => {
      if (cmd !== "web_kachel_laden") return null;
      const url = (args as { url: string }).url;
      return url === seiteB.url ? seiteB : seiteA;
    });

    const beobachter: Array<{ ziele: Set<Element>; trigger: (el: Element, w: number, h: number) => void }> = [];
    const origRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      ziele = new Set<Element>();
      constructor(private cb: ResizeObserverCallback) {
        beobachter.push(this);
      }
      observe(el: Element) {
        this.ziele.add(el);
      }
      unobserve(el: Element) {
        this.ziele.delete(el);
      }
      disconnect() {
        this.ziele.clear();
      }
      trigger(el: Element, width: number, height: number) {
        if (!this.ziele.has(el)) return;
        this.cb(
          [{ target: el, contentRect: { width, height } as DOMRectReadOnly } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
    } as unknown as typeof ResizeObserver;

    const eig = {
      offsetLeft: (el: HTMLElement) => parseFloat(el.style.left) || 0,
      offsetTop: (el: HTMLElement) => parseFloat(el.style.top) || 0,
      offsetWidth: (el: HTMLElement) => (el.dataset.id ? parseFloat(el.style.width) || 240 : 0),
      offsetHeight: (el: HTMLElement) => (el.dataset.id ? parseFloat(el.style.height) || 120 : 0),
    };
    const altMasse = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }

    try {
      const quelleEl: BrettLiegend = { art: "web", id: "W1", wer: "ich", url: seiteA.url, x: 0, y: 0, b: 40, h: 30 };
      const ausschnittEl: BrettLiegend = {
        art: "web",
        id: "A1",
        wer: "ich",
        url: seiteA.url,
        titel: "Seite A",
        auszug: "A1",
        stelle: 1,
        von: "W1",
        x: 500,
        y: 0,
        b: 24,
        h: 10,
      };
      const brettStand: BrettStand = {
        id: "brett-web-culling",
        titel: "Web Culling",
        elemente: [quelleEl, ausschnittEl],
        fremde: [],
        verbindungen: [],
        schritte: [],
        gemeldet: [],
      };

      await act(async () => root.render(<BrettFlaeche stand={brettStand} />));
      const raum = box.querySelector<HTMLElement>(".brett-raum")!;
      Object.defineProperty(raum, "clientWidth", { configurable: true, value: 1000 });
      Object.defineProperty(raum, "clientHeight", { configurable: true, value: 800 });
      await act(async () => {
        for (const ro of beobachter) ro.trigger(raum, 1000, 800);
      });

      // Show source tile W1 and navigate inside it from page A to page B.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "W1" })));
      const navFeld = () => box.querySelector<HTMLInputElement>('[data-id="W1"] .brett-web-nav input[aria-label="Adresse oder Suchbegriff"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(navFeld(), seiteB.url);
        navFeld().dispatchEvent(new Event("input", { bubbles: true }));
        box.querySelector<HTMLFormElement>('[data-id="W1"] .brett-web-nav')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(box.querySelector('[data-id="W1"] [data-stelle="1"]')?.textContent).toBe("B1");

      // Jump to the far-away cut-out A1 so source tile W1 gets unmounted by viewport culling.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "A1" })));
      expect(box.querySelector('[data-id="W1"]')).toBeNull();
      const ruecksprung = box.querySelector<HTMLButtonElement>('[data-id="A1"] .brett-ausschnitt-quelle button')!;
      expect(ruecksprung).not.toBeNull();

      // Click the jump-back link: W1 remounts on page A (not B) and highlights paragraph 1.
      await act(async () => ruecksprung.click());
      expect(box.querySelector('[data-id="W1"]')).not.toBeNull();
      expect(navFeld().value).toBe(seiteA.url);
      const absatz = box.querySelector('[data-id="W1"] [data-stelle="1"]')!;
      expect(absatz.textContent).toBe("A1");
      expect(absatz.classList.contains("brett-web-leuchtet")).toBe(true);

      // Pending jump was consumed: panning away and back without clicking jump-back does not re-highlight.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "A1" })));
      expect(box.querySelector('[data-id="W1"]')).toBeNull();
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "W1" })));
      expect(box.querySelector('[data-id="W1"] [data-stelle="1"]')?.textContent).toBe("A1");
      expect(box.querySelector('[data-id="W1"] .brett-web-leuchtet')).toBeNull();
    } finally {
      if (origRO === undefined) delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
      else globalThis.ResizeObserver = origRO;
      for (const [k, d] of altMasse) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("opens the page and says so when the source tile is gone", async () => {
    await act(async () =>
      root.render(
        <BrettKontext.Provider value={stand([AUSSCHNITT] as BrettStand["elemente"])}>
          <WebAusschnittKarte el={AUSSCHNITT} style={STIL} />
        </BrettKontext.Provider>,
      ),
    );
    await act(async () => box.querySelector<HTMLButtonElement>(".brett-ausschnitt-quelle button")!.click());
    expect(befehl).toHaveBeenCalledWith("buehne_link_oeffnen", { url: WEB_EL.url });
    expect(box.textContent).toContain("Die Web-Kachel liegt nicht mehr auf diesem Whiteboard");
  });
});
