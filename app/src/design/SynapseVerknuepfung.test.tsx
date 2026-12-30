// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { SynapseVerknuepfung } from "./SynapseVerknuepfung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let box: HTMLDivElement | null = null;

function zeige(ui: React.ReactNode): HTMLDivElement {
  box = document.createElement("div");
  document.body.appendChild(box);
  root = createRoot(box);
  act(() => root!.render(ui));
  return box;
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  box?.remove();
  box = null;
  setzeAppSprache("de");
});

describe("SynapseVerknuepfung", () => {
  it("renders DE labels by default and EN labels in EN mode", () => {
    const el = zeige(<SynapseVerknuepfung rechtsLabel="G5" />);
    const btn = el.querySelector<HTMLButtonElement>(".synapse-replay")!;
    expect(btn.getAttribute("aria-label")).toBe("Synapse-Verbindung abspielen");
    expect(btn.title).toBe("G5-Synapse verbinden / erneut abspielen");

    act(() => setzeAppSprache("en"));
    expect(btn.getAttribute("aria-label")).toBe("Replay synapse connection");
    expect(btn.title).toBe("Connect / replay G5 synapse");
  });

  it("localizes inline status tooltip in EN mode", () => {
    setzeAppSprache("en");
    const el = zeige(<SynapseVerknuepfung rechtsLabel="G5" inline />);
    const span = el.querySelector<HTMLElement>('[data-testid="synapse-verknuepfung"]')!;
    expect(span.title).toBe("Not yet linked with G5");

    act(() => root!.render(<SynapseVerknuepfung rechtsLabel="G5" inline verknuepft />));
    expect(span.title).toBe("Linked with G5");
  });
});
