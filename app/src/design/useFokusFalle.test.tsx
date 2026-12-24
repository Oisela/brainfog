// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fokussierbareElemente, useFokusFalle } from "./useFokusFalle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useFokusFalle", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  async function zeige(ui: React.ReactNode) {
    await act(async () => root.render(ui));
  }

  function taste(key: string, init: KeyboardEventInit = {}) {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(e);
    return e;
  }

  it("wraps Tab forward and Shift+Tab backward and pulls outside focus back inside", async () => {
    const draussen = document.createElement("button");
    draussen.className = "draussen";
    document.body.appendChild(draussen);

    function TestDialog() {
      const ref = useRef<HTMLDivElement>(null);
      useFokusFalle({ containerRef: ref, offen: true });
      return (
        <div ref={ref} role="dialog">
          <button type="button" className="eins">
            Eins
          </button>
          <button type="button" className="zwei">
            Zwei
          </button>
          <button type="button" className="drei">
            Drei
          </button>
        </div>
      );
    }

    try {
      await zeige(<TestDialog />);
      const eins = box.querySelector<HTMLButtonElement>(".eins")!;
      const zwei = box.querySelector<HTMLButtonElement>(".zwei")!;
      const drei = box.querySelector<HTMLButtonElement>(".drei")!;
      const dialog = box.querySelector<HTMLDivElement>('[role="dialog"]')!;

      // Initial focus lands on the first focusable element
      expect(document.activeElement).toBe(eins);

      // Tab in the middle is not intercepted
      zwei.focus();
      const midTab = taste("Tab");
      expect(midTab.defaultPrevented).toBe(false);

      // Tab on last wraps to first
      drei.focus();
      const wrapForward = taste("Tab");
      expect(wrapForward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(eins);

      // Shift+Tab on first wraps to last
      const wrapBack = taste("Tab", { shiftKey: true });
      expect(wrapBack.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(drei);

      // Outside focus is pulled into first on Tab and last on Shift+Tab
      draussen.focus();
      const pullForward = taste("Tab");
      expect(pullForward.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(eins);

      draussen.focus();
      const pullBack = taste("Tab", { shiftKey: true });
      expect(pullBack.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(drei);

      // Shift+Tab from the container itself wraps to last
      dialog.tabIndex = -1;
      dialog.focus();
      const fromContainer = taste("Tab", { shiftKey: true });
      expect(fromContainer.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(drei);
    } finally {
      draussen.remove();
    }
  });

  it("ignores hidden, aria-hidden, inert, disabled, and tabindex=-1 elements", async () => {
    function TestDialog() {
      const ref = useRef<HTMLDivElement>(null);
      useFokusFalle({ containerRef: ref, offen: true });
      return (
        <div ref={ref} role="dialog">
          <button type="button" className="aktiv-1">
            Aktiv 1
          </button>
          <button type="button" hidden className="weg-hidden">
            Hidden
          </button>
          <div hidden>
            <button type="button" className="weg-hidden-parent">
              Hidden Parent
            </button>
          </div>
          <button type="button" style={{ display: "none" }} className="weg-display">
            Display None
          </button>
          <div style={{ display: "none" }}>
            <button type="button" className="weg-display-parent">
              Display None Parent
            </button>
          </div>
          <button type="button" style={{ visibility: "hidden" }} className="weg-vis">
            Visibility Hidden
          </button>
          <div style={{ visibility: "hidden" }}>
            <button type="button" className="weg-vis-parent">
              Visibility Hidden Parent
            </button>
          </div>
          <button type="button" aria-hidden="true" className="weg-aria">
            Aria Hidden
          </button>
          <div aria-hidden="true">
            <button type="button" className="weg-aria-parent">
              Aria Hidden Parent
            </button>
          </div>
          <div inert>
            <button type="button" className="weg-inert">
              Inert
            </button>
          </div>
          <button type="button" disabled className="weg-disabled">
            Disabled
          </button>
          <input type="hidden" className="weg-input-hidden" />
          <button type="button" tabIndex={-1} className="weg-neg-tab">
            Neg Tab
          </button>
          <div tabIndex={-1} className="weg-div-neg-tab">
            Neg Div
          </div>
          <button type="button" className="aktiv-2">
            Aktiv 2
          </button>
        </div>
      );
    }

    await zeige(<TestDialog />);
    const dialog = box.querySelector<HTMLDivElement>('[role="dialog"]')!;
    const gefunden = fokussierbareElemente(dialog).map((el) => el.className);
    expect(gefunden).toEqual(["aktiv-1", "aktiv-2"]);

    const a1 = box.querySelector<HTMLButtonElement>(".aktiv-1")!;
    const a2 = box.querySelector<HTMLButtonElement>(".aktiv-2")!;
    a2.focus();
    taste("Tab");
    expect(document.activeElement).toBe(a1);
    taste("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(a2);
  });

  it("handles Escape only when open, uses the latest callback, and stops propagation", async () => {
    const bgHandler = vi.fn();
    window.addEventListener("keydown", bgHandler);
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    function TestDialog({ offen, onSchliessen }: { offen: boolean; onSchliessen: () => void }) {
      const ref = useRef<HTMLDivElement>(null);
      useFokusFalle({ containerRef: ref, offen, onSchliessen });
      return (
        <div ref={ref} role="dialog">
          <button type="button" className="knopf">
            Knopf
          </button>
        </div>
      );
    }

    try {
      // Closed: Escape must not trigger callback or preventDefault
      await zeige(<TestDialog offen={false} onSchliessen={cb1} />);
      const escClosed = taste("Escape");
      expect(cb1).not.toHaveBeenCalled();
      expect(escClosed.defaultPrevented).toBe(false);
      expect(bgHandler).toHaveBeenCalledTimes(1);

      // Open and updated callback: latest callback is called, background listener is blocked
      bgHandler.mockClear();
      await zeige(<TestDialog offen={true} onSchliessen={cb1} />);
      await zeige(<TestDialog offen={true} onSchliessen={cb2} />);

      const escOpen = taste("Escape");
      expect(escOpen.defaultPrevented).toBe(true);
      expect(cb1).not.toHaveBeenCalled();
      expect(cb2).toHaveBeenCalledTimes(1);
      expect(bgHandler).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", bgHandler);
    }
  });

  it("ignores Escape during IME composition (isComposing or keyCode 229) and lets the input receive it", async () => {
    const onSchliessen = vi.fn();
    const feldKeyDown = vi.fn();

    function TestDialog() {
      const ref = useRef<HTMLDivElement>(null);
      useFokusFalle({ containerRef: ref, offen: true, onSchliessen });
      return (
        <div ref={ref} role="dialog">
          <input type="text" className="ime-eingabe" onKeyDown={feldKeyDown} />
        </div>
      );
    }

    await zeige(<TestDialog />);
    const feld = box.querySelector<HTMLInputElement>(".ime-eingabe")!;
    feld.focus();

    const escComposing = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
      isComposing: true,
    });
    feld.dispatchEvent(escComposing);
    expect(onSchliessen).not.toHaveBeenCalled();
    expect(escComposing.defaultPrevented).toBe(false);
    expect(feldKeyDown).toHaveBeenCalledTimes(1);

    const escKeyCode229 = new KeyboardEvent("keydown", {
      key: "Escape",
      keyCode: 229,
      bubbles: true,
      cancelable: true,
    });
    feld.dispatchEvent(escKeyCode229);
    expect(onSchliessen).not.toHaveBeenCalled();
    expect(escKeyCode229.defaultPrevented).toBe(false);
    expect(feldKeyDown).toHaveBeenCalledTimes(2);

    const escNormal = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    feld.dispatchEvent(escNormal);
    expect(onSchliessen).toHaveBeenCalledTimes(1);
    expect(escNormal.defaultPrevented).toBe(true);
    expect(feldKeyDown).toHaveBeenCalledTimes(2);
  });

  it("handles empty dialogs (and dialogs with only disabled/hidden children) without crashing", async () => {
    function EmptyDialog() {
      const ref = useRef<HTMLDivElement>(null);
      useFokusFalle({ containerRef: ref, offen: true });
      return (
        <div ref={ref} role="dialog">
          <p>Nur Text</p>
          <button type="button" disabled>
            Gesperrt
          </button>
        </div>
      );
    }

    await zeige(<EmptyDialog />);
    const dialog = box.querySelector<HTMLDivElement>('[role="dialog"]')!;

    // Fallback tabIndex=-1 allows focusing the container itself
    expect(dialog.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(dialog);

    const tabEv = taste("Tab");
    expect(tabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog);

    const shiftTabEv = taste("Tab", { shiftKey: true });
    expect(shiftTabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog);
  });

  it("restores focus on close, on unmount, with autoFocus child, and safely ignores detached openers", async () => {
    const ausloeser = document.createElement("button");
    ausloeser.className = "ausloeser";
    document.body.appendChild(ausloeser);
    ausloeser.focus();

    function ToggleDialog() {
      const [offen, setOffen] = useState(false);
      const ref = useRef<HTMLDivElement>(null);
      useFokusFalle({ containerRef: ref, offen, onSchliessen: () => setOffen(false) });
      return (
        <div>
          <button type="button" className="oeffnen" onClick={() => setOffen(true)}>
            Öffnen
          </button>
          {offen && (
            <div ref={ref} role="dialog">
              <input autoFocus className="eingabe" />
            </div>
          )}
        </div>
      );
    }

    try {
      await zeige(<ToggleDialog />);
      const oeffnen = box.querySelector<HTMLButtonElement>(".oeffnen")!;
      oeffnen.focus();
      await act(async () => oeffnen.click());
      expect(document.activeElement?.className).toBe("eingabe");

      // Closing restores focus to opener
      await act(async () => {
        taste("Escape");
      });
      expect(document.activeElement).toBe(oeffnen);

      // Re-open with external opener, then unmount
      ausloeser.focus();
      await act(async () => oeffnen.click());
      expect(document.activeElement?.className).toBe("eingabe");
      await act(async () => root.unmount());
      expect(document.activeElement).toBe(ausloeser);

      // Detached opener must not throw on close
      root = createRoot(box);
      const weg = document.createElement("button");
      document.body.appendChild(weg);
      weg.focus();

      function UnmountDialog({ offen }: { offen: boolean }) {
        const ref = useRef<HTMLDivElement>(null);
        useFokusFalle({ containerRef: ref, offen });
        return offen ? (
          <div ref={ref} role="dialog">
            <button type="button" className="innen">
              Innen
            </button>
          </div>
        ) : null;
      }

      await zeige(<UnmountDialog offen={true} />);
      expect(document.activeElement?.className).toBe("innen");
      weg.remove();
      expect(weg.isConnected).toBe(false);

      // Closing with detached opener must not throw
      await expect(zeige(<UnmountDialog offen={false} />)).resolves.toBeUndefined();
    } finally {
      ausloeser.remove();
    }
  });
});
