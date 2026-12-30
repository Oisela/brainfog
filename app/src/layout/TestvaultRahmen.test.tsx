// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import paket from "../../package.json";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { TestvaultRahmen } from "./TestvaultRahmen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function zeige(test?: boolean): HTMLElement {
  const el = document.createElement("div");
  root = createRoot(el);
  act(() =>
    root!.render(
      <TestvaultRahmen test={test}>
        <p>Inhalt</p>
      </TestvaultRahmen>,
    ),
  );
  return el;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllEnvs();
});

describe("TestvaultRahmen", () => {
  it("zeigt den Streifen im Test-Vault über dem Inhalt", () => {
    const el = zeige(true);
    expect(el.querySelector('[role="note"]')?.textContent).toBe(
      "Test-Vault – hier wird nichts Echtes gespeichert",
    );
    expect(el.textContent).toContain("Inhalt");
  });

  it("zeigt die Basis-Version aus package.json ohne VITE_STAND", () => {
    const el = zeige(true);
    expect(el.querySelector(".testvault-version")?.textContent).toBe(`v${paket.version}`);
    vi.stubEnv("VITE_STAND", "   ");
    act(() => root?.unmount());
    expect(zeige(true).querySelector(".testvault-version")?.textContent).toBe(`v${paket.version}`);
  });

  it("zeigt Basis-Version mit kurzem Commit-Stand wenn VITE_STAND gesetzt ist", () => {
    vi.stubEnv("VITE_STAND", "cb93a5a");
    const el = zeige(true);
    expect(el.querySelector(".testvault-version")?.textContent).toBe(`v${paket.version} (cb93a5a)`);
  });

  it("lässt einen echten Vault unverändert", () => {
    vi.stubEnv("VITE_STAND", "cb93a5a");
    const el = zeige(false);
    expect(el.innerHTML).toBe("<p>Inhalt</p>");
    act(() => root?.unmount());
    expect(zeige(undefined).innerHTML).toBe("<p>Inhalt</p>");
  });

  it("übersetzt Streifen, Tooltips und Neu-starten-Knopf im EN-Modus", () => {
    setzeAppSprache("en");
    try {
      const el = zeige(true);
      expect(el.querySelector('[role="note"]')?.textContent).toBe("Test vault – nothing real is saved here");
      const knoepfe = [...el.querySelectorAll<HTMLButtonElement>(".testvault-knoepfe button")];
      expect(knoepfe[0].title).toBe("Open morning check-in in the test vault");
      expect(knoepfe[1].title).toBe("Open evening check-out in the test vault");
      expect(knoepfe[2].textContent).toBe("↻ Restart");
      expect(knoepfe[2].title).toBe("Reload app in the test vault (incl. startup animation)");
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });
});
