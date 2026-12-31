// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppletRahmen } from "../../applet/AppletRahmen";
import { appletUrl, type AppletQuelle } from "../../applet/rahmen";
import { setzeAppSprache } from "../../einstellungen/appSprache";
import { leseAppletThema } from "../../lernen/farbschema";
import { LoesungsblattKachel } from "./Loesungsblatt";
import { beispiel } from "./loesungsblatt.beispiel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string) => {
    if (befehl === "loesungsblatt_lesen") return beispiel();
    return null;
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

describe("Karte 3458: Hover-Tooltips, Applet-Theme-Sync & semantische Farbakzente", () => {
  let host: HTMLDivElement;
  let root: Root;
  const echtContentWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    setzeAppSprache("de");
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.grundHell;
    delete document.documentElement.dataset.grundDunkel;
    document.documentElement.style.removeProperty("--accent");
    document.documentElement.style.removeProperty("--accent-soft");
    document.documentElement.style.removeProperty("--on-accent");
  });

  afterEach(() => {
    if (echtContentWindow) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", echtContentWindow);
    else delete (HTMLIFrameElement.prototype as { contentWindow?: unknown }).contentWindow;
    act(() => root.unmount());
    host.remove();
    setzeAppSprache("de");
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.grundHell;
    delete document.documentElement.dataset.grundDunkel;
    document.documentElement.style.removeProperty("--accent");
    document.documentElement.style.removeProperty("--accent-soft");
    document.documentElement.style.removeProperty("--on-accent");
  });

  it("exposes clear DE and EN hover tooltips on Standard | Kompakt | Ausführlich in Loesungsblatt", async () => {
    await act(async () => {
      root.render(
        <LoesungsblattKachel
          el={{ id: "e1", art: "loesungsblatt", x: 0, y: 0, b: 60, h: 80, ziel: "lb-3458" }}
          style={{ left: 0, top: 0, width: 600, height: 800 }}
        />,
      );
    });

    const deButtons = [...host.querySelectorAll<HTMLButtonElement>(".lb-stilwahl > button")];
    expect(deButtons.map((b) => b.textContent)).toEqual(["Standard", "Kompakt", "Ausführlich"]);
    const deTitles = deButtons.map((b) => b.getAttribute("title") ?? "");
    expect(deTitles.every((t) => t.length > 10)).toBe(true);
    expect(new Set(deTitles).size).toBe(3);

    await act(async () => {
      setzeAppSprache("en");
    });

    const enButtons = [...host.querySelectorAll<HTMLButtonElement>(".lb-stilwahl > button")];
    expect(enButtons.map((b) => b.textContent)).toEqual(["Standard", "Compact", "Detailed"]);
    const enTitles = enButtons.map((b) => b.getAttribute("title") ?? "");
    expect(enTitles.every((t) => t.length > 10)).toBe(true);
    expect(enTitles).not.toEqual(deTitles);
  });

  it("embeds active ground preset and accent CSS tokens in appletUrl and syncs live via AppletRahmen init", async () => {
    document.documentElement.dataset.theme = "dunkel";
    document.documentElement.dataset.grundDunkel = "nacht";
    document.documentElement.style.setProperty("--accent", "#e0b56c");
    document.documentElement.style.setProperty("--accent-soft", "color-mix(in srgb, #e0b56c 20%, var(--paper))");
    document.documentElement.style.setProperty("--on-accent", "#16181a");

    expect(leseAppletThema()).toEqual({
      grundDunkel: "nacht",
      akzent: "#e0b56c",
      akzentSoft: "color-mix(in srgb, #e0b56c 20%, var(--paper))",
      aufAkzent: "#16181a",
    });

    const quelle: AppletQuelle = {
      meta: { key: "a1", titel: "Demo", version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
      codeUrl: "/tafel.js",
      html: "<div>Test</div>",
      geruest: true,
    };
    const url = appletUrl(quelle, "http://localhost/");
    const fragment = JSON.parse(decodeURIComponent(url.split("#")[1])) as {
      thema?: { modus?: string; grundDunkel?: string; akzent?: string; aufAkzent?: string };
    };
    expect(fragment.thema).toMatchObject({
      modus: "dunkel",
      grundDunkel: "nacht",
      akzent: "#e0b56c",
      aufAkzent: "#16181a",
    });

    const gesendet: unknown[] = [];
    const rahmenFenster = { postMessage: (msg: unknown) => gesendet.push(msg) } as unknown as Window;
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => rahmenFenster });

    await act(async () => {
      root.render(<AppletRahmen applet={quelle} farbschema="dunkel" verborgen />);
    });

    const iframe = host.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe).toBeTruthy();
    await act(async () => {
      iframe.dispatchEvent(new Event("load"));
    });

    const initMsg = gesendet.find((m) => (m as { typ?: string })?.typ === "init") as
      | { typ: string; farbschema: string; thema?: { grundDunkel?: string; akzent?: string } }
      | undefined;
    expect(initMsg?.farbschema).toBe("dunkel");
    expect(initMsg?.thema).toMatchObject({ grundDunkel: "nacht", akzent: "#e0b56c" });

    // Live accent switch (e.g. from gold to blue) triggers a fresh init without remounting
    const vorher = gesendet.length;
    await act(async () => {
      document.documentElement.style.setProperty("--accent", "#8eb8e5");
      await Promise.resolve();
    });
    const nachher = gesendet.slice(vorher).find((m) => (m as { typ?: string })?.typ === "init") as
      | { thema?: { akzent?: string } }
      | undefined;
    expect(nachher?.thema?.akzent).toBe("#8eb8e5");
  });

  it("defines semantic accent tokens for tile types and solution sheet sections in CSS", () => {
    const tokens = readFileSync(resolve(__dirname, "../../design/tokens.css"), "utf8");
    const brettCss = readFileSync(resolve(__dirname, "../brett.css"), "utf8");
    const lbCss = readFileSync(resolve(__dirname, "./loesungsblatt.css"), "utf8");
    const sbCss = readFileSync(resolve(__dirname, "../stift/schreib-leinwand.css"), "utf8");

    const semanticTokens = [
      "--kachel-akzent-theorie",
      "--kachel-akzent-aufgabe",
      "--kachel-akzent-applet",
      "--kachel-akzent-formel",
      "--kachel-akzent-schreibblatt",
      "--lb-akzent-angabe",
      "--lb-akzent-gegeben",
      "--lb-akzent-gesucht",
      "--lb-akzent-schritt",
      "--lb-akzent-ergebnis",
      "--lb-akzent-notiz",
    ];
    const hellScoped = tokens.match(/\[data-theme="hell"\]:not\(:root\)\s*\{([^}]+)\}/)?.[1] ?? "";
    const dunkelScoped = tokens.match(/\[data-theme="dunkel"\]:not\(:root\)\s*\{([^}]+)\}/)?.[1] ?? "";
    expect(hellScoped.length).toBeGreaterThan(0);
    expect(dunkelScoped.length).toBeGreaterThan(0);

    for (const token of semanticTokens) {
      expect(tokens, `tokens.css defines ${token}`).toContain(`${token}:`);
      expect(hellScoped, `[data-theme="hell"]:not(:root) re-declares ${token}`).toContain(`${token}:`);
      expect(dunkelScoped, `[data-theme="dunkel"]:not(:root) re-declares ${token}`).toContain(`${token}:`);
    }

    expect(brettCss).toContain("--kachel-akzent-theorie");
    expect(brettCss).toContain("--kachel-akzent-aufgabe");
    expect(brettCss).toContain("--kachel-akzent-applet");
    expect(brettCss).toContain("--kachel-akzent-formel");
    expect(sbCss).toContain("--kachel-akzent-schreibblatt");

    expect(lbCss).toContain('.lb-abschnitt[data-art="gegeben"]');
    expect(lbCss).toContain('.lb-abschnitt[data-art="gesucht"]');
    expect(lbCss).toContain('.lb-abschnitt[data-art="schritt"]');
    expect(lbCss).toContain('.lb-zeile[data-art="ergebnis"]');
    expect(lbCss).toContain("--lb-akzent-angabe");
    expect(lbCss).toContain("--lb-akzent-notiz");
  });

  it("syncs validated accent tokens onto documentElement.style in kachel.js and rejects invalid CSS values", () => {
    const kachelJs = readFileSync(resolve(__dirname, "../../../public/applet/kachel.js"), "utf8");
    const listeners: Array<(e: MessageEvent) => void> = [];
    const origAdd = window.addEventListener.bind(window);
    const spyAdd = vi.spyOn(window, "addEventListener").mockImplementation((type, fn, opts) => {
      if (type === "message" && typeof fn === "function") listeners.push(fn as (e: MessageEvent) => void);
      return origAdd(type, fn as EventListenerOrEventListenerObject, opts);
    });
    const fakeParent = { postMessage: vi.fn() };
    const origParent = Object.getOwnPropertyDescriptor(window, "parent");
    Object.defineProperty(window, "parent", { configurable: true, get: () => fakeParent });
    (window as unknown as { __LERN_HAERTUNG_OK__?: () => boolean }).__LERN_HAERTUNG_OK__ = () => true;

    try {
      new Function(kachelJs)();
      const msgHandler = listeners.at(-1);
      expect(msgHandler).toBeDefined();

      // Valid theme + accent tokens are applied to documentElement.style
      msgHandler!({
        source: fakeParent,
        data: {
          typ: "kachel-html",
          html: "<div>ok</div>",
          theme: "dunkel",
          thema: {
            grundDunkel: "nacht",
            akzent: "#e0b56c",
            akzentSoft: "color-mix(in srgb, #e0b56c 20%, var(--paper))",
            aufAkzent: "#16181a",
          },
          autoHoehe: false,
        },
      } as unknown as MessageEvent);

      expect(document.documentElement.dataset.grundDunkel).toBe("nacht");
      expect(document.documentElement.style.getPropertyValue("--accent").trim()).toBe("#e0b56c");
      expect(document.documentElement.style.getPropertyValue("--accent-soft").trim()).toBe(
        "color-mix(in srgb, #e0b56c 20%, var(--paper))",
      );
      expect(document.documentElement.style.getPropertyValue("--on-accent").trim()).toBe("#16181a");

      // Invalid/injected accent strings are rejected and existing inline overrides cleared
      msgHandler!({
        source: fakeParent,
        data: {
          typ: "kachel-html",
          html: "<div>ok</div>",
          theme: "dunkel",
          thema: {
            akzent: "red; background: url(https://evil.example)",
            akzentSoft: "expression(alert(1))",
            aufAkzent: "javascript:void(0)",
          },
          autoHoehe: false,
        },
      } as unknown as MessageEvent);

      expect(document.documentElement.dataset.grundDunkel).toBeUndefined();
      expect(document.documentElement.style.getPropertyValue("--accent").trim()).toBe("");
      expect(document.documentElement.style.getPropertyValue("--accent-soft").trim()).toBe("");
      expect(document.documentElement.style.getPropertyValue("--on-accent").trim()).toBe("");
    } finally {
      spyAdd.mockRestore();
      if (origParent) Object.defineProperty(window, "parent", origParent);
      delete (window as unknown as { __LERN_HAERTUNG_OK__?: () => boolean }).__LERN_HAERTUNG_OK__;
    }
  });
});
