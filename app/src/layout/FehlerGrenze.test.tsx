// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FehlerGrenze, zeigeStartFehler } from "./FehlerGrenze";
import { NavigationKontext, type Navigation } from "./navigation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function Absturz({ text = "kaputt" }: { text?: string }): never {
  throw new Error(text);
}

function basisNavigation(geheZu: Navigation["geheZu"]): Navigation {
  return {
    lernpfad: () => {},
    lernZiel: null,
    alleLektionen: () => {},
    oeffneFach: () => {},
    fachZiel: null,
    oeffneKnoten: () => {},
    knotenZiel: null,
    geheZu,
    leistenKlick: 0,
  };
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

describe("FehlerGrenze", () => {
  it("reicht Kinder ohne Fehler ohne zusätzlichen Wrapper durch", () => {
    const el = document.createElement("div");
    root = createRoot(el);
    act(() =>
      root!.render(
        <FehlerGrenze>
          <p>Alles gut</p>
        </FehlerGrenze>,
      ),
    );
    expect(el.innerHTML).toBe("<p>Alles gut</p>");
  });

  it("fängt Render-Fehler ab, erlaubt Zurück zu Home und setzt den Fehlerzustand sauber zurück", () => {
    const fehlerLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const geheZu = vi.fn();
    const el = document.createElement("div");
    root = createRoot(el);

    let sollWerfen = true;
    function Ansicht() {
      if (sollWerfen) throw new Error("Render-Fehler");
      return <p>Wieder da</p>;
    }

    act(() =>
      root!.render(
        <NavigationKontext.Provider value={basisNavigation(geheZu)}>
          <FehlerGrenze resetKey="notizen">
            <Ansicht />
          </FehlerGrenze>
        </NavigationKontext.Provider>,
      ),
    );

    const meldung = el.querySelector('[role="alert"]');
    expect(meldung).not.toBeNull();
    expect(meldung?.textContent).toContain("Etwas ist schiefgelaufen");
    expect(meldung?.textContent).toContain("Error: Render-Fehler");
    expect(fehlerLog).toHaveBeenCalled();

    sollWerfen = false;
    const homeKnopf = [...el.querySelectorAll("button")].find((b) => b.textContent === "Zurück zu Home");
    expect(homeKnopf).toBeDefined();
    act(() => homeKnopf!.click());

    expect(geheZu).toHaveBeenCalledWith("heute");
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toBe("Wieder da");
  });

  it("lädt per Neu-laden-Knopf neu und setzt sich bei resetKey-Wechsel zurück", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
    const el = document.createElement("div");
    root = createRoot(el);

    act(() =>
      root!.render(
        <FehlerGrenze resetKey="lernen">
          <Absturz text="boom" />
        </FehlerGrenze>,
      ),
    );
    expect(el.querySelector('[role="alert"]')).not.toBeNull();

    const reloadKnopf = [...el.querySelectorAll("button")].find((b) => b.textContent === "Neu laden");
    expect(reloadKnopf).toBeDefined();
    act(() => reloadKnopf!.click());
    expect(reload).toHaveBeenCalledTimes(1);

    act(() =>
      root!.render(
        <FehlerGrenze resetKey="heute">
          <p>Neue Ansicht</p>
        </FehlerGrenze>,
      ),
    );
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toBe("Neue Ansicht");
  });
});

describe("zeigeStartFehler", () => {
  it("rendert eine sichere Fallback-Fehlerseite ohne HTML-Injektion und bietet Neu laden", () => {
    const el = document.createElement("div");
    el.innerHTML = "<p>Alt</p>";
    const neuladen = vi.fn();

    zeigeStartFehler(el, new Error('<img src=x onerror="window.__xss=1">'), neuladen);

    const meldung = el.querySelector('[role="alert"]');
    expect(meldung).not.toBeNull();
    expect(meldung?.textContent).toContain("App konnte nicht gestartet werden");
    expect(meldung?.textContent).toContain('<img src=x onerror="window.__xss=1">');
    expect(el.querySelector("img")).toBeNull();

    const knopf = meldung?.querySelector<HTMLButtonElement>("button");
    expect(knopf?.textContent).toBe("Neu laden");
    knopf?.click();
    expect(neuladen).toHaveBeenCalledTimes(1);
  });
});
