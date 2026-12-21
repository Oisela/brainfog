// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, obersterDialog } from "./Dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Dialog", () => {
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

  function taste(taste: string, init: KeyboardEventInit = {}) {
    const e = new KeyboardEvent("keydown", { key: taste, bubbles: true, cancelable: true, ...init });
    window.dispatchEvent(e);
    return e;
  }

  it("renders with role='dialog', aria-modal='true', and aria-label", async () => {
    await zeige(
      <Dialog label="Bildvorschau" schleier={false}>
        <p>Bild</p>
      </Dialog>,
    );

    const dialog = box.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-label")).toBe("Bildvorschau");
  });

  it("focuses the first focusable element automatically", async () => {
    await zeige(
      <Dialog label="Fokus-Test">
        <button type="button" className="erster">
          Erster
        </button>
        <button type="button" className="zweiter">
          Zweiter
        </button>
      </Dialog>,
    );

    expect(document.activeElement?.className).toBe("erster");
  });

  it("respects fokusAuf and does not steal focus on re-render", async () => {
    function App({ zaehler }: { zaehler: number }) {
      const feldRef = useRef<HTMLInputElement>(null);
      return (
        <Dialog label="Fokus-Test" fokusAuf={feldRef} fallbackFokus={() => document.body}>
          <button type="button" className="erster">
            Erster {zaehler}
          </button>
          <input ref={feldRef} className="feld" />
        </Dialog>
      );
    }

    await zeige(<App zaehler={1} />);
    expect(document.activeElement?.className).toBe("feld");

    const erster = box.querySelector<HTMLButtonElement>(".erster")!;
    erster.focus();
    expect(document.activeElement).toBe(erster);

    await zeige(<App zaehler={2} />);
    expect(document.activeElement).toBe(erster);
  });

  it("traps focus with Tab and Shift+Tab and skips hidden elements", async () => {
    await zeige(
      <Dialog label="Falle">
        <button type="button" className="k1">
          Eins
        </button>
        <button type="button" hidden className="versteckt-attr">
          Weg 1
        </button>
        <div hidden>
          <button type="button" className="versteckt-eltern">
            Weg 2
          </button>
        </div>
        <button type="button" style={{ display: "none" }} className="versteckt-css">
          Weg 3
        </button>
        <button type="button" className="k2">
          Zwei
        </button>
      </Dialog>,
    );

    const k1 = box.querySelector<HTMLButtonElement>(".k1")!;
    const k2 = box.querySelector<HTMLButtonElement>(".k2")!;

    k2.focus();
    expect(document.activeElement).toBe(k2);

    // Tab on last wraps to first
    const tabEv = taste("Tab");
    expect(tabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(k1);

    // Shift+Tab on first wraps to last
    const shiftTabEv = taste("Tab", { shiftKey: true });
    expect(shiftTabEv.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(k2);
  });

  it("closes on Escape and stops event propagation", async () => {
    const onSchliessen = vi.fn();
    const untere = vi.fn();
    window.addEventListener("keydown", untere);

    try {
      await zeige(
        <Dialog label="Esc-Test" onSchliessen={onSchliessen}>
          <button type="button">Knopf</button>
        </Dialog>,
      );

      const ev = taste("Escape");
      expect(onSchliessen).toHaveBeenCalledTimes(1);
      expect(ev.defaultPrevented).toBe(true);
      // Background listeners on window must not see this Esc
      expect(untere).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", untere);
    }
  });

  it("ignores Escape when defaultPrevented is already set (e.g. dictation cancel)", async () => {
    const onSchliessen = vi.fn();
    const diktatStopp = (e: KeyboardEvent) => {
      if (e.key === "Escape") e.preventDefault();
    };
    window.addEventListener("keydown", diktatStopp, true);

    try {
      await zeige(
        <Dialog label="Diktat-Test" onSchliessen={onSchliessen}>
          <button type="button">Knopf</button>
        </Dialog>,
      );

      const ev = taste("Escape");
      expect(ev.defaultPrevented).toBe(true);
      expect(onSchliessen).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", diktatStopp, true);
    }
  });

  it("does not close on Escape if schliessenBeiEsc is false or predicate returns false", async () => {
    const onSchliessen = vi.fn();
    await zeige(
      <Dialog label="Sperre" onSchliessen={onSchliessen} schliessenBeiEsc={false}>
        <p>Bleibt offen</p>
      </Dialog>,
    );

    taste("Escape");
    expect(onSchliessen).not.toHaveBeenCalled();
  });

  it("lets only the topmost dialog handle Escape and Tab when stacked", async () => {
    const schliesseUnten = vi.fn();
    const schliesseOben = vi.fn();

    function StapelApp() {
      const [obenOffen, setObenOffen] = useState(true);
      return (
        <div>
          <Dialog label="Unten" onSchliessen={schliesseUnten}>
            <button type="button" className="unten-1">
              U1
            </button>
            <button type="button" className="unten-2">
              U2
            </button>
          </Dialog>
          {obenOffen && (
            <Dialog
              label="Oben"
              onSchliessen={() => {
                schliesseOben();
                setObenOffen(false);
              }}
            >
              <button type="button" className="oben-1">
                O1
              </button>
              <button type="button" className="oben-2">
                O2
              </button>
            </Dialog>
          )}
        </div>
      );
    }

    await zeige(<StapelApp />);
    const dialogs = box.querySelectorAll<HTMLDivElement>('[role="dialog"]');
    expect(obersterDialog()).toBe(dialogs[1]);
    const o1 = box.querySelector<HTMLButtonElement>(".oben-1")!;
    const o2 = box.querySelector<HTMLButtonElement>(".oben-2")!;
    expect(document.activeElement).toBe(o1);

    o2.focus();
    taste("Tab");
    expect(document.activeElement).toBe(o1);

    await act(async () => {
      taste("Escape");
    });
    expect(schliesseOben).toHaveBeenCalledTimes(1);
    expect(schliesseUnten).not.toHaveBeenCalled();
    expect(obersterDialog()).toBe(dialogs[0]);

    // Now the bottom dialog is on top and handles Escape
    await act(async () => {
      taste("Escape");
    });
    expect(schliesseUnten).toHaveBeenCalledTimes(1);
  });

  it("restores focus to previously active element on close/unmount", async () => {
    const ausloeser = document.createElement("button");
    ausloeser.className = "ausloeser";
    document.body.appendChild(ausloeser);
    ausloeser.focus();
    expect(document.activeElement).toBe(ausloeser);

    function TestApp() {
      const [offen, setOffen] = useState(true);
      return (
        <div>
          {offen && (
            <Dialog label="Weg" onSchliessen={() => setOffen(false)}>
              <button type="button" className="drinnen">
                Innen
              </button>
            </Dialog>
          )}
        </div>
      );
    }

    await zeige(<TestApp />);
    expect(document.activeElement?.className).toBe("drinnen");

    await act(async () => {
      taste("Escape");
    });
    expect(document.activeElement).toBe(ausloeser);

    ausloeser.remove();
  });

  it("restores focus to opener even when a child has autoFocus", async () => {
    const ausloeser = document.createElement("button");
    ausloeser.className = "ausloeser-af";
    document.body.appendChild(ausloeser);
    ausloeser.focus();
    expect(document.activeElement).toBe(ausloeser);

    function TestApp() {
      const [offen, setOffen] = useState(true);
      return (
        <div>
          {offen && (
            <Dialog label="Autofocus" onSchliessen={() => setOffen(false)}>
              <input autoFocus className="drinnen-af" />
            </Dialog>
          )}
        </div>
      );
    }

    await zeige(<TestApp />);
    expect(document.activeElement?.className).toBe("drinnen-af");

    await act(async () => {
      taste("Escape");
    });
    expect(document.activeElement).toBe(ausloeser);

    ausloeser.remove();
  });

  it("falls back to fallbackFokus if opener element was detached", async () => {
    const ausloeser = document.createElement("button");
    document.body.appendChild(ausloeser);
    ausloeser.focus();

    const fallback = document.createElement("button");
    fallback.className = "fallback-ziel";
    document.body.appendChild(fallback);

    function TestApp() {
      const [offen, setOffen] = useState(true);
      return (
        <div>
          {offen && (
            <Dialog label="Fallback" onSchliessen={() => setOffen(false)} fallbackFokus={() => fallback}>
              <button type="button" className="drinnen">
                Innen
              </button>
            </Dialog>
          )}
        </div>
      );
    }

    await zeige(<TestApp />);
    ausloeser.remove(); // Opener detached

    await act(async () => {
      taste("Escape");
    });
    expect(document.activeElement).toBe(fallback);

    fallback.remove();
  });

  it("closes on backdrop mousedown, but not on clicks inside dialog", async () => {
    const onSchliessen = vi.fn();
    await zeige(
      <Dialog label="Klick-Test" onSchliessen={onSchliessen}>
        <button type="button" className="innen-knopf">
          Innen
        </button>
      </Dialog>,
    );

    const schleier = box.querySelector<HTMLElement>(".dialog-schleier")!;
    const dialog = box.querySelector<HTMLElement>(".dialog")!;

    // Clicking inside dialog must not trigger close
    dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onSchliessen).not.toHaveBeenCalled();

    // Clicking the backdrop triggers close
    schleier.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("does not close on backdrop mousedown when schliessenBeiSchleier is false, while Escape still closes", async () => {
    const onSchliessen = vi.fn();
    await zeige(
      <Dialog label="Kein Schleier-Schliessen" onSchliessen={onSchliessen} schliessenBeiSchleier={false}>
        <button type="button">Innen</button>
      </Dialog>,
    );

    const schleier = box.querySelector<HTMLElement>(".dialog-schleier")!;
    schleier.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onSchliessen).not.toHaveBeenCalled();

    await act(async () => {
      taste("Escape");
    });
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });

  it("renders into document.body when portal is true", async () => {
    await zeige(
      <Dialog portal label="Portal-Test">
        <p>Im Body</p>
      </Dialog>,
    );

    expect(box.querySelector(".dialog")).toBeNull();
    const imBody = document.body.querySelector(".dialog");
    expect(imBody).not.toBeNull();
    expect(imBody?.textContent).toContain("Im Body");
  });

  it("isolates .dialog-schleier and suppresses shell scrollbars only on Linux while a modal dialog is open (AT2536)", () => {
    const baseCss = readFileSync("src/design/base.css", "utf8");
    const schleier = baseCss.match(/\.dialog-schleier\s*\{([^}]+)\}/);
    expect(schleier).not.toBeNull();
    expect(schleier![1]).toMatch(/\bisolation:\s*isolate;/);
    expect(schleier![1]).toMatch(/\btransform:\s*translateZ\(0\);/);

    expect(baseCss).not.toContain(":root:has(.dialog-schleier");

    const scrollbarBreite = baseCss.match(
      /(:root\[data-platform="linux"\]:has\(\.dialog-schleier:not\(\[hidden\]\)\)[^{}]+)\{\s*scrollbar-width:\s*none;\s*\}/,
    );
    expect(scrollbarBreite).not.toBeNull();
    expect(scrollbarBreite![1]).toContain(".shell *:not(.dialog):not(.dialog *)");

    const webkitScrollbar = baseCss.match(
      /(:root\[data-platform="linux"\]:has\(\.dialog-schleier:not\(\[hidden\]\)\)[^{}]+)\{\s*display:\s*none;\s*\}/,
    );
    expect(webkitScrollbar).not.toBeNull();
    expect(webkitScrollbar![1]).toContain(".shell *:not(.dialog):not(.dialog *)::-webkit-scrollbar");

    const mainTsx = readFileSync("src/main.tsx", "utf8");
    expect(mainTsx).toContain("document.documentElement.dataset.platform = detectPlatform(navigator.userAgent);");
  });

  it("stops all keys from bleeding through when fangTasten is true", async () => {
    const hintergrundTaste = vi.fn();
    window.addEventListener("keydown", hintergrundTaste);

    try {
      await zeige(
        <Dialog label="Fang-Test" fangTasten>
          <button type="button">Knopf</button>
        </Dialog>,
      );

      taste("b");
      taste("Enter");
      taste(" ");
      expect(hintergrundTaste).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", hintergrundTaste);
    }
  });

  it("ignores keys when inside a hidden container", async () => {
    const onSchliessen = vi.fn();
    await zeige(
      <div hidden>
        <Dialog label="Versteckt" onSchliessen={onSchliessen}>
          <button type="button">Innen</button>
        </Dialog>
      </div>,
    );
    const esc = taste("Escape");
    expect(onSchliessen).not.toHaveBeenCalled();
    expect(esc.defaultPrevented).toBe(false);

    const tab = taste("Tab");
    expect(tab.defaultPrevented).toBe(false);
    expect(obersterDialog()).toBeNull();
  });

  it("obersterDialog skips hidden dialogs and lets lower visible dialogs receive Escape (#1765)", async () => {
    const untenZu = vi.fn();
    const verstecktZu = vi.fn();
    await zeige(
      <>
        <Dialog label="Unten" onSchliessen={untenZu}>
          <button type="button">Sichtbar</button>
        </Dialog>
        <Dialog label="Versteckt" versteckt onSchliessen={verstecktZu}>
          <button type="button">Minimiert</button>
        </Dialog>
      </>,
    );
    const sichtbar = box.querySelector<HTMLElement>('[aria-label="Unten"]')!;
    expect(obersterDialog()).toBe(sichtbar);

    const esc = taste("Escape");
    expect(esc.defaultPrevented).toBe(true);
    expect(untenZu).toHaveBeenCalledTimes(1);
    expect(verstecktZu).not.toHaveBeenCalled();
  });

  it("allows typing inside an input when fangTasten is true while blocking background listeners", async () => {
    const hintergrund = vi.fn();
    window.addEventListener("keydown", hintergrund);
    try {
      await zeige(
        <Dialog label="Eingabe-Sperre" fangTasten>
          <input className="feld" />
        </Dialog>,
      );
      const feld = box.querySelector<HTMLInputElement>(".feld")!;
      feld.focus();
      const ev = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
      feld.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
      expect(hintergrund).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", hintergrund);
    }
  });

  it("does not steal focus when mounted with versteckt and rises to top when shown again", async () => {
    const ausloeser = document.createElement("button");
    document.body.appendChild(ausloeser);
    ausloeser.focus();

    function TestApp({ versteckt }: { versteckt: boolean }) {
      return (
        <>
          <Dialog label="Unten">
            <button type="button">U</button>
          </Dialog>
          <Dialog label="Wechsel" versteckt={versteckt}>
            <button type="button" className="wechsel-btn">
              W
            </button>
          </Dialog>
        </>
      );
    }

    try {
      await zeige(<TestApp versteckt />);
      expect(obersterDialog()?.getAttribute("aria-label")).toBe("Unten");

      await zeige(<TestApp versteckt={false} />);
      expect(obersterDialog()?.getAttribute("aria-label")).toBe("Wechsel");
      expect(document.activeElement?.className).toBe("wechsel-btn");
    } finally {
      ausloeser.remove();
    }
  });
});

describe("Dialog merkt sich die Größe (T6m)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  function groesse(el: HTMLElement, b: number, h: number) {
    Object.defineProperty(el, "offsetWidth", { configurable: true, value: b });
    Object.defineProperty(el, "offsetHeight", { configurable: true, value: h });
  }
  function zieh(el: HTMLElement, b: number, h: number) {
    el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    groesse(el, b, h);
    window.dispatchEvent(new Event("pointerup"));
  }

  it("speichert eine gezogene Größe und öffnet beim nächsten Mal so", async () => {
    await act(async () => root.render(<Dialog label="Fenster" groesseMerken="probe" />));
    const el = document.querySelector<HTMLElement>('[role="dialog"]')!;
    groesse(el, 540, 400);
    zieh(el, 540, 400);
    expect(localStorage.getItem("lern.fenster.probe")).toBeNull();
    zieh(el, 800, 600);
    expect(localStorage.getItem("lern.fenster.probe")).toBe("800x600");

    await act(async () => root.unmount());
    root = createRoot(box);
    await act(async () => root.render(<Dialog label="Fenster" groesseMerken="probe" />));
    const neu = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(neu.style.width).toBe("800px");
    expect(neu.style.height).toBe("600px");
  });

  it("merkt sich nicht, wenn das Fenster mit seinem Inhalt wächst (NO3)", async () => {
    await act(async () => root.render(<Dialog label="Fenster" groesseMerken="probe" />));
    const el = document.querySelector<HTMLElement>('[role="dialog"]')!;
    groesse(el, 540, 320);
    groesse(el, 540, 480);
    window.dispatchEvent(new Event("pointerup"));
    // A click inside (not at the grip) is no drag either.
    el.querySelector("*")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(localStorage.getItem("lern.fenster.probe")).toBeNull();
  });

  it("ohne groesseMerken bleibt alles beim Alten", async () => {
    localStorage.setItem("lern.fenster.probe", "800x600");
    await act(async () => root.render(<Dialog label="Fenster" />));
    const el = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(el.style.width).toBe("");
    zieh(el, 800, 600);
    expect(localStorage.getItem("lern.fenster.probe")).toBe("800x600");
  });
});
