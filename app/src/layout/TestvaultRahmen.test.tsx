// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import paket from "../../package.json";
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

  it("fängt Render-Fehler auch im echten Vault produktiv ab", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    function Absturz(): never {
      throw new Error("echter-vault-fehler");
    }
    const el = document.createElement("div");
    root = createRoot(el);
    act(() =>
      root!.render(
        <TestvaultRahmen test={false}>
          <Absturz />
        </TestvaultRahmen>,
      ),
    );
    const meldung = el.querySelector('[role="alert"]');
    expect(meldung).not.toBeNull();
    expect(meldung?.textContent).toContain("Etwas ist schiefgelaufen");
    expect(meldung?.textContent).toContain("echter-vault-fehler");
  });
});
