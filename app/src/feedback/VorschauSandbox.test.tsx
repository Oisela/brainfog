// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackVorschauVariante } from "../../../typen/FeedbackVorschauVariante";
import {
  baueSandboxDokument,
  istVarianteEmpfohlen,
  VORSCHAU_SANDBOX_CSP,
  VorschauSandbox,
} from "./VorschauSandbox";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const basisVariante: FeedbackVorschauVariante = {
  id: "A",
  titel: "Kompakter Knopf",
  beschreibung: "Zeigt eine schlanke Leiste ohne Zusatztext.",
  html: '<div class="karte"><strong>Vorschau A</strong></div>',
  css: ".karte { padding: 8px; border: 1px solid var(--rule); }",
  sanitization: {
    bereinigt: false,
    bytes_vorher: 64,
    bytes_nachher: 64,
    limit_bytes: 32768,
  },
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete document.documentElement.dataset.theme;
  for (const token of ["--sheet", "--ink", "--muted", "--rule", "--accent"]) {
    document.documentElement.style.removeProperty(token);
  }
});

describe("VorschauSandbox (#2746)", () => {
  it("rendert iframe mit leerem sandbox=\"\" und strikter CSP im srcDoc", () => {
    act(() => root.render(<VorschauSandbox variante={basisVariante} />));
    const iframe = host.querySelector<HTMLIFrameElement>(
      'iframe[data-testid="vorschau-sandbox-iframe"]',
    );
    expect(iframe).not.toBeNull();
    // Strictly empty sandbox attribute: no allow-scripts, no allow-same-origin, no allow-forms, no allow-popups.
    expect(iframe?.getAttribute("sandbox")).toBe("");
    expect(iframe?.getAttribute("referrerpolicy")).toBe("no-referrer");

    const srcDoc = iframe?.getAttribute("srcdoc") ?? "";
    expect(srcDoc).toContain(`content="${VORSCHAU_SANDBOX_CSP}"`);
    expect(srcDoc).toContain("script-src 'none'");
    expect(srcDoc).toContain("connect-src 'none'");
    expect(srcDoc).toContain("frame-src 'none'");
    expect(srcDoc).toContain("form-action 'none'");
    expect(srcDoc).toContain("Vorschau A");
  });

  it("übernimmt aktive berechnete CSS-Tokens von :root in den iframe-Style", () => {
    document.documentElement.dataset.theme = "dunkel";
    document.documentElement.style.setProperty("--sheet", "#141b28");
    document.documentElement.style.setProperty("--ink", "#e6e8ea");
    document.documentElement.style.setProperty("--muted", "#9ea5ae");
    document.documentElement.style.setProperty("--rule", "#2b374d");
    document.documentElement.style.setProperty("--accent", "#8fb4e8");

    act(() => root.render(<VorschauSandbox variante={basisVariante} />));
    const iframe = host.querySelector<HTMLIFrameElement>(
      'iframe[data-testid="vorschau-sandbox-iframe"]',
    );
    const srcDoc = iframe?.getAttribute("srcdoc") ?? "";
    expect(srcDoc).toContain("color-scheme:dark");
    expect(srcDoc).toContain("--bg:#141b28");
    expect(srcDoc).toContain("--fg:#e6e8ea");
    expect(srcDoc).toContain("--muted:#9ea5ae");
    expect(srcDoc).toContain("--rule:#2b374d");
    expect(srcDoc).toContain("--accent:#8fb4e8");
  });

  it("fällt bei fehlenden :root-Tokens sauber auf die Hell-/Dunkel-Fallbacks zurück", () => {
    document.documentElement.dataset.theme = "hell";
    act(() => root.render(<VorschauSandbox variante={basisVariante} />));
    const hellSrcDoc =
      host
        .querySelector<HTMLIFrameElement>('iframe[data-testid="vorschau-sandbox-iframe"]')
        ?.getAttribute("srcdoc") ?? "";
    expect(hellSrcDoc).toContain("--bg:#fbfcfc");
    expect(hellSrcDoc).toContain("--fg:#1a1d23");
    expect(hellSrcDoc).toContain("--muted:#5c636e");
    expect(hellSrcDoc).toContain("--rule:#cdd1d5");
    expect(hellSrcDoc).toContain("--accent:#4a5d4e");

    document.documentElement.dataset.theme = "dunkel";
    act(() => root.render(<VorschauSandbox variante={basisVariante} />));
    const dunkelSrcDoc =
      host
        .querySelector<HTMLIFrameElement>('iframe[data-testid="vorschau-sandbox-iframe"]')
        ?.getAttribute("srcdoc") ?? "";
    expect(dunkelSrcDoc).toContain("--bg:#1e2123");
    expect(dunkelSrcDoc).toContain("--fg:#e6e8ea");
    expect(dunkelSrcDoc).toContain("--muted:#9ea5ae");
    expect(dunkelSrcDoc).toContain("--rule:#3b4147");
    expect(dunkelSrcDoc).toContain("--accent:#a7c0ab");
  });

  it("blockiert unsichere Snippets (script, event-handler, javascript:) und zeigt Text-Fallback", () => {
    const mitScript: FeedbackVorschauVariante = {
      ...basisVariante,
      id: "B",
      html: "<div>Hi</div><script>alert(1)</script>",
    };
    expect(baueSandboxDokument(mitScript, false).ok).toBe(false);

    act(() => root.render(<VorschauSandbox variante={mitScript} />));
    expect(host.querySelector("iframe")).toBeNull();
    const fallback = host.querySelector('[data-testid="vorschau-fallback"]');
    expect(fallback?.textContent).toContain("Text-Fallback");
    expect(fallback?.textContent).toContain("blockiert");
    expect(fallback?.textContent).toContain(basisVariante.beschreibung!);
  });

  it("blockiert </style>-Breakout inkl. verschachteltem </sty</stylele> fail-closed", () => {
    const mitBreakout: FeedbackVorschauVariante = {
      ...basisVariante,
      id: "B2",
      css: ".x { color: red; } </sty</stylele><div>injiziert</div>",
    };
    expect(baueSandboxDokument(mitBreakout, false).ok).toBe(false);

    act(() => root.render(<VorschauSandbox variante={mitBreakout} />));
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector('[data-testid="vorschau-fallback"]')?.textContent).toContain(
      "style-breakout",
    );
  });

  it("zeigt Text-Fallback bei leerem Snippet und Bereinigt-Hinweis bei Sanitization", () => {
    const leer: FeedbackVorschauVariante = {
      ...basisVariante,
      id: "C",
      html: "",
      svg: "",
      sanitization: {
        bereinigt: true,
        entfernte_muster: ["script"],
        bytes_vorher: 100,
        bytes_nachher: 0,
        limit_bytes: 32768,
      },
    };
    act(() => root.render(<VorschauSandbox variante={leer} />));
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector('[data-testid="vorschau-fallback"]')).not.toBeNull();
    const badge = host.querySelector('[data-testid="vorschau-bereinigt"]');
    expect(badge?.textContent).toBe("Bereinigt");
    expect(badge?.getAttribute("title")).toContain("script");
  });

  it("wechselt bei iframe onError sauber auf den Text-Fallback", () => {
    act(() => root.render(<VorschauSandbox variante={basisVariante} />));
    const iframe = host.querySelector<HTMLIFrameElement>(
      'iframe[data-testid="vorschau-sandbox-iframe"]',
    )!;
    expect(iframe).not.toBeNull();

    act(() => {
      iframe.dispatchEvent(new Event("error"));
    });
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector('[data-testid="vorschau-fallback"]')?.textContent).toContain(
      "konnte nicht geladen werden",
    );
  });

  it("erkennt empfohlene Varianten per Flag oder Titel und zeigt ein Empfohlen-Badge (3391)", () => {
    const mitFlag = { ...basisVariante, id: "B", empfohlen: true } as FeedbackVorschauVariante;
    const mitTitel = { ...basisVariante, id: "A", titel: "Kompakt (Empfohlen)" };
    const negativTitel = { ...basisVariante, id: "C", titel: "Nicht empfohlen auf Mobil" };

    expect(istVarianteEmpfohlen(basisVariante)).toBe(false);
    expect(istVarianteEmpfohlen(mitFlag)).toBe(true);
    expect(istVarianteEmpfohlen(mitTitel)).toBe(true);
    expect(istVarianteEmpfohlen(negativTitel)).toBe(false);

    act(() => root.render(<VorschauSandbox variante={mitFlag} />));
    const badge = host.querySelector('[data-testid="vorschau-empfohlen-badge"]');
    expect(badge?.textContent).toBe("Empfohlen");

    act(() => root.render(<VorschauSandbox variante={negativTitel} />));
    expect(host.querySelector('[data-testid="vorschau-empfohlen-badge"]')).toBeNull();
  });

  it("öffnet die Großansicht als Dialog, wechselt direkt zwischen A/B/C und schließt per Esc (3384)", () => {
    const varianteB: FeedbackVorschauVariante = {
      ...basisVariante,
      id: "B",
      titel: "Breite Variante",
      beschreibung: "Mehr Platz für Details.",
      html: "<div>Vollbild B</div>",
    };
    const onWechsel = vi.fn();

    act(() =>
      root.render(
        <VorschauSandbox
          variante={basisVariante}
          varianten={[basisVariante, varianteB]}
          onWechselVariante={onWechsel}
        />,
      ),
    );

    const oeffnen = host.querySelector<HTMLButtonElement>('[data-testid="vorschau-grossansicht-knopf"]')!;
    expect(oeffnen).not.toBeNull();
    expect(oeffnen.textContent).toContain("Großansicht");
    expect(oeffnen.getAttribute("aria-label")).toContain("Variante A");
    expect(document.querySelector('[data-testid="vorschau-grossansicht-dialog"]')).toBeNull();

    act(() => oeffnen.click());
    const dialog = document.querySelector<HTMLElement>('[data-testid="vorschau-grossansicht-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const iframe = dialog.querySelector<HTMLIFrameElement>('iframe[data-testid="vorschau-vollbild-iframe"]')!;
    expect(iframe.getAttribute("sandbox")).toBe("");
    expect(iframe.getAttribute("srcdoc")).toContain("Vorschau A");

    // Direct A/B/C switch inside the fullscreen modal calls onWechselVariante.
    const tabB = dialog.querySelector<HTMLButtonElement>('[data-testid="vollbild-variante-tab-B"]')!;
    expect(tabB).not.toBeNull();
    act(() => tabB.click());
    expect(onWechsel).toHaveBeenCalledWith("B");

    // Pressing Escape closes the fullscreen modal and returns focus to the button.
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-testid="vorschau-grossansicht-dialog"]')).toBeNull();
    expect(document.activeElement).toBe(oeffnen);
  });

  it("renders English labels and lang=\"en\" srcDoc when app language is EN", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const varianteEn: FeedbackVorschauVariante & { empfohlen?: boolean } = {
        ...basisVariante,
        empfohlen: true,
        sanitization: { ...basisVariante.sanitization, bereinigt: true },
      };
      act(() => root.render(<VorschauSandbox variante={varianteEn} />));
      expect(host.querySelector('[data-testid="vorschau-empfohlen-badge"]')?.textContent).toBe("Recommended");
      expect(host.querySelector('[data-testid="vorschau-bereinigt"]')?.textContent).toBe("Sanitized");
      expect(host.querySelector('[data-testid="vorschau-grossansicht-knopf"]')?.textContent).toContain("Full view");
      const iframe = host.querySelector<HTMLIFrameElement>('iframe[data-testid="vorschau-sandbox-iframe"]')!;
      expect(iframe.getAttribute("srcdoc")).toContain('<html lang="en">');

      const leer = baueSandboxDokument({ ...basisVariante, html: undefined, svg: undefined }, false, undefined, "en");
      expect(leer).toEqual({ ok: false, grund: "No HTML or SVG snippet available." });
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });
});
