// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leereWebCache, WebKachel } from "./Web";
import type { BrettElement } from "../../../../typen/BrettElement";
import type { WebInhalt } from "../../../../typen/WebInhalt";

const befehl = vi.hoisted(() => vi.fn(async (_cmd: string, _args?: unknown): Promise<unknown> => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: befehl }));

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
});
