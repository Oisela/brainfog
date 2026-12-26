// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { abwurfBei, useThemenZiehen, type Abwurf } from "./themen-ziehen";

let root: Root | null = null;
let container: HTMLElement | null = null;
let origElementFromPoint: typeof document.elementFromPoint | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  origElementFromPoint = document.elementFromPoint;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  document.body.innerHTML = "";
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    writable: true,
    value: origElementFromPoint,
  });
  vi.restoreAllMocks();
});

function setRect(el: Element, top: number, height: number) {
  el.getBoundingClientRect = () => ({ top, height }) as DOMRect;
}

describe("abwurfBei", () => {
  function setupList() {
    document.body.innerHTML = `
      <div class="reiter">
        <button id="tab" data-reiter="kap-2"><span id="tab-inner">Kapitel 2</span></button>
      </div>
      <ol id="list" class="themen-liste">
        <li id="row-a" data-thema="A"><span id="a-inner">A</span></li>
        <li id="row-b" data-thema="B"><span id="b-inner">B</span></li>
      </ol>
      <ol id="empty-list" class="themen-liste"></ol>
      <p id="outside">Outside</p>`;
    setRect(document.getElementById("row-a")!, 100, 40);
    setRect(document.getElementById("row-b")!, 140, 40);
  }

  it("matches a chapter tab directly and via a nested child", () => {
    setupList();
    expect(abwurfBei(document.getElementById("tab"), 0, "kap-1")).toEqual({ kapitel: "kap-2", vor: null });
    expect(abwurfBei(document.getElementById("tab-inner"), 0, "kap-1")).toEqual({ kapitel: "kap-2", vor: null });
  });

  it("places before the row in the upper half and before the next row in the lower half", () => {
    setupList();
    expect(abwurfBei(document.getElementById("a-inner"), 105, "kap-1")).toEqual({ kapitel: "kap-1", vor: "A" });
    expect(abwurfBei(document.getElementById("row-a"), 120, "kap-1")).toEqual({ kapitel: "kap-1", vor: "A" });
    expect(abwurfBei(document.getElementById("a-inner"), 121, "kap-1")).toEqual({ kapitel: "kap-1", vor: "B" });
  });

  it("places at the end (vor: null) on the lower half of the last row or non-topic sibling", () => {
    setupList();
    expect(abwurfBei(document.getElementById("b-inner"), 170, "kap-1")).toEqual({ kapitel: "kap-1", vor: null });

    const note = document.createElement("li");
    document.getElementById("list")!.appendChild(note);
    expect(abwurfBei(document.getElementById("b-inner"), 170, "kap-1")).toEqual({ kapitel: "kap-1", vor: null });
  });

  it("matches an empty .themen-liste at the end of the current chapter", () => {
    setupList();
    expect(abwurfBei(document.getElementById("empty-list"), 0, "kap-1")).toEqual({ kapitel: "kap-1", vor: null });
  });

  it("returns null outside tabs and topic lists or for null element", () => {
    setupList();
    expect(abwurfBei(document.getElementById("outside"), 0, "kap-1")).toBeNull();
    expect(abwurfBei(null, 0, "kap-1")).toBeNull();
  });
});

interface HarnessState {
  zieht: string | null;
  abwurf: Abwurf | null;
}

function Harness({
  kapitel,
  onAbwurf,
  onState,
}: {
  kapitel: string;
  onAbwurf: (thema: string, a: Abwurf) => void;
  onState: (s: HarnessState) => void;
}) {
  const { griff, zieht, abwurf } = useThemenZiehen(kapitel, onAbwurf);
  onState({ zieht, abwurf });
  return (
    <div>
      <button id="tab-2" data-reiter="kap-2">
        Kapitel 2
      </button>
      <ol id="list" className="themen-liste">
        <li id="row-a" data-thema="A">
          <button id="handle-a" type="button" {...griff("A")}>
            A
          </button>
        </li>
        <li id="row-b" data-thema="B">
          <button id="handle-b" type="button" {...griff("B")}>
            B
          </button>
        </li>
      </ol>
      <div id="outside" />
    </div>
  );
}

async function mountHarness(kapitel = "kap-1", onAbwurf = vi.fn()) {
  let state: HarnessState = { zieht: null, abwurf: null };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  const render = async (k: string) => {
    await act(async () => {
      root!.render(<Harness kapitel={k} onAbwurf={onAbwurf} onState={(s) => (state = s)} />);
    });
    setRect(document.getElementById("row-a")!, 100, 40);
    setRect(document.getElementById("row-b")!, 140, 40);
  };
  await render(kapitel);
  return {
    getState: () => state,
    onAbwurf,
    rerender: render,
    handleA: () => document.getElementById("handle-a") as HTMLButtonElement,
  };
}

function pointerEvent(type: string, init: PointerEventInit = {}) {
  return new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, ...init });
}

describe("useThemenZiehen", () => {
  it("starts only on primary button (button === 0) and captures the pointer", async () => {
    const { getState, handleA } = await mountHarness();
    const handle = handleA();
    const capture = vi.fn();
    handle.setPointerCapture = capture;

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 2 }));
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 1 }));
    });
    expect(getState()).toEqual({ zieht: null, abwurf: null });
    expect(capture).not.toHaveBeenCalled();

    const down = pointerEvent("pointerdown", { button: 0, pointerId: 7 });
    await act(async () => {
      handle.dispatchEvent(down);
    });
    expect(down.defaultPrevented).toBe(true);
    expect(capture).toHaveBeenCalledWith(7);
    expect(getState()).toEqual({ zieht: "A", abwurf: null });
  });

  it("updates abwurf on pointermove and calls onAbwurf on pointerup only with a valid target", async () => {
    const { getState, onAbwurf, handleA } = await mountHarness("kap-1");
    const handle = handleA();
    const elementFromPoint = vi.fn();
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: elementFromPoint,
    });

    // Move before dragging does nothing.
    elementFromPoint.mockReturnValue(document.getElementById("row-b"));
    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointermove", { clientX: 10, clientY: 150 }));
    });
    expect(getState()).toEqual({ zieht: null, abwurf: null });

    // Start dragging A -> move over upper half of B -> release.
    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 0 }));
    });
    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointermove", { clientX: 10, clientY: 150 }));
    });
    expect(elementFromPoint).toHaveBeenCalledWith(10, 150);
    expect(getState()).toEqual({ zieht: "A", abwurf: { kapitel: "kap-1", vor: "B" } });

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerup"));
    });
    expect(onAbwurf).toHaveBeenCalledTimes(1);
    expect(onAbwurf).toHaveBeenCalledWith("A", { kapitel: "kap-1", vor: "B" });
    expect(getState()).toEqual({ zieht: null, abwurf: null });

    // A second pointerup without an active drag does not re-trigger onAbwurf.
    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerup"));
    });
    expect(onAbwurf).toHaveBeenCalledTimes(1);
  });

  it("does not call onAbwurf when released outside a valid drop target", async () => {
    const { getState, onAbwurf, handleA } = await mountHarness("kap-1");
    const handle = handleA();
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: () => document.getElementById("outside"),
    });

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 0 }));
      handle.dispatchEvent(pointerEvent("pointermove", { clientX: 5, clientY: 5 }));
      handle.dispatchEvent(pointerEvent("pointerup"));
    });
    expect(onAbwurf).not.toHaveBeenCalled();
    expect(getState()).toEqual({ zieht: null, abwurf: null });
  });

  it("cancels without calling onAbwurf on pointercancel", async () => {
    const { getState, onAbwurf, handleA } = await mountHarness("kap-1");
    const handle = handleA();
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: () => document.getElementById("tab-2"),
    });

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 0 }));
      handle.dispatchEvent(pointerEvent("pointermove", { clientX: 10, clientY: 10 }));
    });
    expect(getState().abwurf).toEqual({ kapitel: "kap-2", vor: null });

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointercancel"));
    });
    expect(getState()).toEqual({ zieht: null, abwurf: null });
    expect(onAbwurf).not.toHaveBeenCalled();

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerup"));
    });
    expect(onAbwurf).not.toHaveBeenCalled();
  });

  it("cancels on Escape, releases pointer capture, ignores other keys, and cleans up on unmount", async () => {
    const { getState, onAbwurf, handleA } = await mountHarness("kap-1");
    const handle = handleA();
    const release = vi.fn();
    handle.setPointerCapture = vi.fn();
    handle.hasPointerCapture = vi.fn(() => true);
    handle.releasePointerCapture = release;
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: () => document.getElementById("tab-2"),
    });

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 0, pointerId: 9 }));
      handle.dispatchEvent(pointerEvent("pointermove", { clientX: 10, clientY: 10 }));
    });
    expect(getState()).toEqual({ zieht: "A", abwurf: { kapitel: "kap-2", vor: null } });

    // Non-Escape keys do not cancel.
    const enter = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    await act(async () => {
      window.dispatchEvent(enter);
    });
    expect(enter.defaultPrevented).toBe(false);
    expect(getState().zieht).toBe("A");

    // Escape cancels, prevents default, and releases pointer capture.
    const esc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    await act(async () => {
      window.dispatchEvent(esc);
    });
    expect(esc.defaultPrevented).toBe(true);
    expect(release).toHaveBeenCalledWith(9);
    expect(getState()).toEqual({ zieht: null, abwurf: null });
    expect(onAbwurf).not.toHaveBeenCalled();

    // After drag ends, Escape listener is removed.
    const escAfter = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    await act(async () => {
      window.dispatchEvent(escAfter);
    });
    expect(escAfter.defaultPrevented).toBe(false);

    // Unmounting mid-drag removes the window keydown listener.
    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 0, pointerId: 11 }));
    });
    expect(getState().zieht).toBe("A");
    await act(async () => {
      root?.unmount();
    });
    root = null;
    const escUnmounted = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(escUnmounted);
    expect(escUnmounted.defaultPrevented).toBe(false);
  });

  it("handles missing document.elementFromPoint without throwing", async () => {
    const { getState, handleA } = await mountHarness("kap-1");
    const handle = handleA();
    const onError = vi.fn();
    window.addEventListener("error", onError);
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    try {
      await act(async () => {
        handle.dispatchEvent(pointerEvent("pointerdown", { button: 0 }));
        handle.dispatchEvent(pointerEvent("pointermove", { clientX: 10, clientY: 150 }));
      });
    } finally {
      window.removeEventListener("error", onError);
    }
    expect(onError).not.toHaveBeenCalled();
    expect(getState()).toEqual({ zieht: "A", abwurf: null });
  });

  it("uses updated kapitelJetzt after rerender", async () => {
    const { getState, rerender, handleA } = await mountHarness("kap-1");
    const handle = handleA();
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true,
      writable: true,
      value: () => document.getElementById("row-b"),
    });

    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointerdown", { button: 0 }));
    });
    await rerender("kap-9");
    await act(async () => {
      handle.dispatchEvent(pointerEvent("pointermove", { clientX: 10, clientY: 150 }));
    });
    expect(getState().abwurf).toEqual({ kapitel: "kap-9", vor: "B" });
  });
});
