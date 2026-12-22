// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useStill, useUhr } from "./bewegung";

let root: Root | null = null;
let box: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  box?.remove();
  box = null;
  document.documentElement.removeAttribute("data-anim");
  vi.restoreAllMocks();
});

function mount(el: React.ReactNode) {
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  act(() => root!.render(el));
}

describe("heute-himmel/bewegung cleanup (#2689)", () => {
  it("clears the clock interval on unmount", () => {
    const clearSpy = vi.spyOn(window, "clearInterval");
    function Probe() {
      const uhr = useUhr();
      return <span>{uhr.getHours()}</span>;
    }
    mount(<Probe />);
    act(() => root!.unmount());
    root = null;
    expect(clearSpy).toHaveBeenCalledTimes(1);
  });

  it("disconnects the MutationObserver on unmount", () => {
    const disconnect = vi.fn();
    const observe = vi.fn();
    class FakeObserver {
      observe = observe;
      disconnect = disconnect;
      takeRecords = () => [];
    }
    vi.stubGlobal("MutationObserver", FakeObserver);

    function Probe() {
      const still = useStill();
      return <span>{String(still)}</span>;
    }
    mount(<Probe />);
    expect(observe).toHaveBeenCalledTimes(1);
    act(() => root!.unmount());
    root = null;
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
