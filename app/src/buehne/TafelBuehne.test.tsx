// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppletQuelle } from "../applet/rahmen";
import { TafelFlaeche, type TafelApi, type TafelDaten } from "./TafelBuehne";

// The frame itself (sandbox, CSP, order of the scripts) is tested in applet/rahmen.test.ts.
vi.mock("../applet/AppletRahmen", () => ({
  AppletRahmen: ({ applet }: { applet: AppletQuelle }) => <pre data-testid="rahmen">{JSON.stringify(applet)}</pre>,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "01JC8Z5Q6V3T9X0M2K4N7R8S1A";

function api(antwort: Promise<TafelDaten>): TafelApi & { tafel: ReturnType<typeof vi.fn> } {
  return { tafel: vi.fn(() => antwort), codeUrl: (p) => `asset://localhost${p}` };
}

describe("TafelFlaeche", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  async function zeige(a: TafelApi) {
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
    await act(async () => root.render(<TafelFlaeche id={ID} api={a} />));
  }

  const rahmen = () => JSON.parse(ziel.querySelector("[data-testid=rahmen]")?.textContent ?? "null");

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("shows the tafel in the applet frame with its markup, data and script", async () => {
    const a = api(
      Promise.resolve({ tafel: { id: ID, titel: "Gitter" }, html: "<p>$x$</p>", skript: "/v/tafeln/t/tafel.js", daten: { wert: 1 } }),
    );
    await zeige(a);
    expect(a.tafel).toHaveBeenCalledWith(ID);
    expect(rahmen()).toEqual({
      meta: { key: ID, titel: "Gitter", version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
      codeUrl: "asset://localhost/v/tafeln/t/tafel.js",
      html: "<p>$x$</p>",
      daten: { wert: 1 },
    });
  });

  it("loads no script for a page without one", async () => {
    await zeige(api(Promise.resolve({ tafel: { id: ID, titel: "Gitter" }, html: "<p>x</p>", skript: null, daten: null })));
    expect(rahmen().codeUrl).toBe("");
  });

  it("names the reason when the core refuses the tafel", async () => {
    await zeige(api(Promise.reject("Die Tafel besteht die Prüfung nicht: `src=` …")));
    expect(ziel.querySelector(".fehler")?.textContent).toContain("besteht die Prüfung nicht");
    expect(rahmen()).toBeNull();
  });
});
