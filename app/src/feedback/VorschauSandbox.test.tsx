// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FeedbackVorschauVariante } from "../../../typen/FeedbackVorschauVariante";
import {
  baueSandboxDokument,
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
});
