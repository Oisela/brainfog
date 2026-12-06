// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CoachZeile } from "./CoachZeile";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const ZAEHLUNG = { woerter: 0, verlangt: null } as never;
const OHNE_VERBINDUNG = "Es fehlt eine KI-Verbindung.";

describe("Coach-Zeile ohne KI-Verbindung (Testpunkt 27)", () => {
  it("Sätze: says in one line that the connection is missing", async () => {
    await act(async () =>
      root.render(
        <CoachZeile stufe="saetze" onStufe={() => {}} zaehlung={ZAEHLUNG} marken={null} ki={{ gefragt: 0, kosten_usd: 0, fehler: OHNE_VERBINDUNG }} />,
      ),
    );
    expect(el.querySelector('[data-testid="coach-ki"]')!.textContent).toBe(`KI: ${OHNE_VERBINDUNG}`);
  });

  it("Überdenken: says it too", async () => {
    await act(async () =>
      root.render(
        <CoachZeile
          stufe="woerter"
          onStufe={() => {}}
          zaehlung={ZAEHLUNG}
          marken={null}
          ueber={{ laeuft: false, anmerkungen: 0, vorschlaege: 0, fehler: OHNE_VERBINDUNG }}
        />,
      ),
    );
    expect(el.querySelector('[data-testid="coach-ueber-fehler"]')!.textContent).toBe(`Überdenken: ${OHNE_VERBINDUNG}`);
  });

  it("the same cause stands once, not as KI and Überdenken (UI5)", async () => {
    await act(async () =>
      root.render(
        <CoachZeile
          stufe="saetze"
          onStufe={() => {}}
          zaehlung={ZAEHLUNG}
          marken={null}
          ki={{ gefragt: 0, kosten_usd: 0, fehler: OHNE_VERBINDUNG }}
          ueber={{ laeuft: false, anmerkungen: 0, vorschlaege: 0, fehler: OHNE_VERBINDUNG }}
        />,
      ),
    );
    expect(el.querySelector('[data-testid="coach-ki"]')).not.toBeNull();
    expect(el.querySelector('[data-testid="coach-ueber-fehler"]')).toBeNull();
  });

  it("Wörter without errors stays quiet", async () => {
    await act(async () =>
      root.render(<CoachZeile stufe="woerter" onStufe={() => {}} zaehlung={ZAEHLUNG} marken={null} ki={null} />),
    );
    expect(el.querySelector('[data-testid="coach-ki"]')).toBeNull();
    expect(el.querySelector('[data-testid="coach-ueber-fehler"]')).toBeNull();
  });
});
