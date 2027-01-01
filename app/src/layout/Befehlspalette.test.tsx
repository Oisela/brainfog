// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { Befehlspalette } from "./Befehlspalette";
import { standardBefehle, type BefehlEintrag } from "./befehlspalette.logik";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Befehlspalette", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    setzeAppSprache("de");
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    document.body.innerHTML = "";
    setzeAppSprache("de");
  });

  const befehle = standardBefehle({ fokus: true, feedback: true, rundgang: true });

  async function zeige(ui: React.ReactNode) {
    await act(async () => root.render(ui));
  }

  async function druecke(ziel: EventTarget, key: string, init: KeyboardEventInit = {}) {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    await act(async () => {
      ziel.dispatchEvent(e);
    });
    return e;
  }

  async function tippe(feld: HTMLInputElement, wert: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(feld, wert);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("opens as an accessible modal dialog and focuses the search input directly", async () => {
    await zeige(
      <Befehlspalette offen befehle={befehle} onAusfuehren={() => {}} onSchliessen={() => {}} />,
    );
    const dialog = document.body.querySelector<HTMLElement>('[data-testid="befehlspalette"]');
    expect(dialog?.getAttribute("role")).toBe("dialog");
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    const feld = document.body.querySelector<HTMLInputElement>('[data-testid="befehlspalette-feld"]')!;
    expect(document.activeElement).toBe(feld);
    expect(document.body.textContent).toContain("Ansichten");
    expect(document.body.textContent).toContain("Aktionen");
    expect(document.body.textContent).toContain("Hilfe");
  });

  it("navigates with ArrowDown/ArrowUp including wrap-around and executes on Enter", async () => {
    const ausgefuehrt: BefehlEintrag[] = [];
    const onSchliessen = vi.fn();
    await zeige(
      <Befehlspalette
        offen
        befehle={befehle}
        onAusfuehren={(b) => ausgefuehrt.push(b)}
        onSchliessen={onSchliessen}
      />,
    );
    const feld = document.body.querySelector<HTMLInputElement>('[data-testid="befehlspalette-feld"]')!;
    const eintraege = () => [...document.body.querySelectorAll<HTMLElement>('[data-testid="befehlspalette-eintrag"]')];

    expect(eintraege()[0].getAttribute("aria-selected")).toBe("true");

    // Wrap backwards from first to last item.
    await druecke(feld, "ArrowUp");
    expect(eintraege()[befehle.length - 1].getAttribute("aria-selected")).toBe("true");

    // Wrap forwards back to first, then move to second ("Tutor").
    await druecke(feld, "ArrowDown");
    expect(eintraege()[0].getAttribute("aria-selected")).toBe("true");
    await druecke(feld, "ArrowDown");
    expect(eintraege()[1].getAttribute("aria-selected")).toBe("true");

    await druecke(feld, "Enter");
    expect(onSchliessen).toHaveBeenCalledTimes(1);
    expect(ausgefuehrt.map((b) => b.id)).toEqual(["ansicht:tutor"]);
  });

  it("filters commands live and shows an empty state when nothing matches", async () => {
    const ausgefuehrt: BefehlEintrag[] = [];
    await zeige(
      <Befehlspalette
        offen
        befehle={befehle}
        onAusfuehren={(b) => ausgefuehrt.push(b)}
        onSchliessen={() => {}}
      />,
    );
    const feld = document.body.querySelector<HTMLInputElement>('[data-testid="befehlspalette-feld"]')!;

    await tippe(feld, "gehirn");
    const treffer = [...document.body.querySelectorAll<HTMLElement>('[data-testid="befehlspalette-eintrag"]')];
    expect(treffer.map((el) => el.dataset.befehlId)).toEqual(["ansicht:gehirn"]);

    await druecke(feld, "Enter");
    expect(ausgefuehrt.map((b) => b.id)).toEqual(["ansicht:gehirn"]);

    await tippe(feld, "unbekannt123");
    expect(document.body.querySelector('[data-testid="befehlspalette-leer"]')?.textContent).toContain(
      "Kein passender Befehl gefunden.",
    );
  });

  it("closes on Escape, backdrop click, and Ctrl+K toggle", async () => {
    const onSchliessen = vi.fn();
    await zeige(
      <Befehlspalette offen befehle={befehle} onAusfuehren={() => {}} onSchliessen={onSchliessen} />,
    );

    await druecke(window, "Escape");
    expect(onSchliessen).toHaveBeenCalledTimes(1);

    const schleier = document.body.querySelector<HTMLElement>('[data-testid="dialog-schleier"]')!;
    await act(async () => {
      schleier.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    expect(onSchliessen).toHaveBeenCalledTimes(2);

    await druecke(window, "k", { ctrlKey: true });
    expect(onSchliessen).toHaveBeenCalledTimes(3);
  });

  it("localizes labels, group headers, titles, and shortcut badges in EN mode", async () => {
    setzeAppSprache("en");
    await zeige(
      <Befehlspalette offen befehle={befehle} onAusfuehren={() => {}} onSchliessen={() => {}} />,
    );
    const dialog = document.body.querySelector<HTMLElement>('[data-testid="befehlspalette"]')!;
    expect(dialog.getAttribute("aria-label")).toBe("Command palette");
    expect(dialog.textContent).toContain("Views");
    expect(dialog.textContent).toContain("Brain");
    expect(dialog.textContent).toContain("Toggle focus mode");
    const kbds = [...dialog.querySelectorAll("kbd")].map((k) => k.textContent);
    expect(kbds).toContain("Ctrl+1");
    expect(kbds).toContain("Ctrl+Shift+F");
  });
});
