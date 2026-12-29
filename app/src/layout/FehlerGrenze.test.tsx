// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FehlerGrenze, zeigeStartFehler } from "./FehlerGrenze";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function Absturz({ text = "kaputt" }: { text?: string }): never {
  throw new Error(text);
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

  it("zeigt ohne onHome (Top-Level) keinen wirkungslosen Home-Knopf, sondern Neu laden als primaer", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
    const el = document.createElement("div");
    root = createRoot(el);

    act(() =>
      root!.render(
        <FehlerGrenze>
          <Absturz text="top-level" />
        </FehlerGrenze>,
      ),
    );

    const knoepfe = [...el.querySelectorAll("button")];
    expect(knoepfe.map((b) => b.textContent)).toEqual(["Neu laden"]);
    expect(knoepfe[0].className).toBe("primaer");
    act(() => knoepfe[0].click());
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("fängt Render-Fehler mit onHome ab, erlaubt Zurück zu Home und setzt den Fehlerzustand sauber zurück", () => {
    const fehlerLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const onHome = vi.fn();
    const el = document.createElement("div");
    root = createRoot(el);

    let sollWerfen = true;
    function Ansicht() {
      if (sollWerfen) throw new Error("Render-Fehler");
      return <p>Wieder da</p>;
    }

    act(() =>
      root!.render(
        <FehlerGrenze resetKey="notizen" onHome={onHome}>
          <Ansicht />
        </FehlerGrenze>,
      ),
    );

    const meldung = el.querySelector('[role="alert"]');
    expect(meldung).not.toBeNull();
    expect(meldung?.textContent).toContain("Etwas ist schiefgelaufen");
    expect(meldung?.textContent).toContain("Error: Render-Fehler");
    expect(fehlerLog).toHaveBeenCalled();

    const knoepfe = [...el.querySelectorAll("button")];
    expect(knoepfe.map((b) => b.textContent)).toEqual(["Zurück zu Home", "Neu laden"]);
    expect(knoepfe[0].className).toBe("primaer");
    expect(knoepfe[1].className).toBe("");

    sollWerfen = false;
    act(() => knoepfe[0].click());

    expect(onHome).toHaveBeenCalledTimes(1);
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toBe("Wieder da");
  });

  it("setzt sich bei resetKey-Wechsel automatisch zurück", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const el = document.createElement("div");
    root = createRoot(el);

    act(() =>
      root!.render(
        <FehlerGrenze resetKey="lernen" onHome={() => {}}>
          <Absturz text="boom" />
        </FehlerGrenze>,
      ),
    );
    expect(el.querySelector('[role="alert"]')).not.toBeNull();

    act(() =>
      root!.render(
        <FehlerGrenze resetKey="heute" onHome={() => {}}>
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
