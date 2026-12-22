// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ENTWICKLER_MODUS_EVENT,
  ENTWICKLER_MODUS_KEY,
  istEntwicklerModusAn,
  setzeEntwicklerModus,
} from "./entwickler";
import { EntwicklerEinstellung } from "./EntwicklerEinstellung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

describe("Entwickler-Schalter (#2746)", () => {
  it("ist standardmäßig AUS", () => {
    expect(istEntwicklerModusAn()).toBe(false);
    act(() => root.render(<EntwicklerEinstellung />));
    const schalter = host.querySelector<HTMLButtonElement>('button[role="switch"]');
    expect(schalter).not.toBeNull();
    expect(schalter?.getAttribute("aria-checked")).toBe("false");
    expect(schalter?.getAttribute("title")).toBeTruthy();
  });

  it("schaltet AN/AUS, persistiert in localStorage und sendet CustomEvent", () => {
    const events: boolean[] = [];
    const onEvent = (e: Event) => {
      events.push(Boolean((e as CustomEvent<{ an: boolean }>).detail?.an));
    };
    window.addEventListener(ENTWICKLER_MODUS_EVENT, onEvent);

    act(() => root.render(<EntwicklerEinstellung />));
    const schalter = host.querySelector<HTMLButtonElement>('button[role="switch"]')!;

    act(() => schalter.click());
    expect(istEntwicklerModusAn()).toBe(true);
    expect(localStorage.getItem(ENTWICKLER_MODUS_KEY)).toBe("an");
    expect(schalter.getAttribute("aria-checked")).toBe("true");

    act(() => schalter.click());
    expect(istEntwicklerModusAn()).toBe(false);
    expect(localStorage.getItem(ENTWICKLER_MODUS_KEY)).toBeNull();
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(events).toEqual([true, false]);

    window.removeEventListener(ENTWICKLER_MODUS_EVENT, onEvent);
  });

  it("reagiert reaktiv auf externes setzeEntwicklerModus", () => {
    act(() => root.render(<EntwicklerEinstellung />));
    const schalter = host.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    expect(schalter.getAttribute("aria-checked")).toBe("false");

    act(() => setzeEntwicklerModus(true));
    expect(schalter.getAttribute("aria-checked")).toBe("true");
  });
});
