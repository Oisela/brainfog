// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { KantenStand } from "../../../typen/KantenStand";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { NeugierLeiste } from "./NeugierLeiste";
import { ansicht, FACH1, FACH2, knoten } from "./testdaten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function kante(von: string, nach: string, staerke = 0.6): KantenStand {
  return {
    von,
    nach,
    art: "folgt",
    staerke,
    gemeinsam: 1,
    seit: null,
    zuletzt: null,
    frische: "ruhig",
  };
}

function testDaten(): GehirnAnsicht {
  const base = ansicht(
    [
      knoten("a", { titel: "Gitter", fach: "F1", thema: "T11" }),
      knoten("b", { titel: "Basis", aussage: "Sitzt auf jedem Gitterpunkt", fach: "F1", thema: "T11" }),
      knoten("c", { titel: "Struktur", fach: "F1", thema: "T12" }),
      knoten("d", { titel: "Stetigkeit", fach: "F2", thema: null }),
    ],
    [FACH1, FACH2],
  );
  return {
    ...base,
    kanten: [kante("a", "b", 0.8), kante("b", "c", 0.5)],
  };
}

describe("NeugierLeiste", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    setzeAppSprache("de");
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("filters nodes on input and jumps on click or Enter", () => {
    const d = testDaten();
    const alle = new Map(d.knoten.map((k) => [k.id, k]));
    const onWaehle = vi.fn();
    const onUeberraschMich = vi.fn();

    act(() => {
      root.render(
        <NeugierLeiste
          daten={d}
          alle={alle}
          auswahl={null}
          verlauf={[]}
          onWaehle={onWaehle}
          onUeberraschMich={onUeberraschMich}
        />,
      );
    });

    const input = ziel.querySelector<HTMLInputElement>('[data-testid="neugier-suche"]')!;
    expect(input.placeholder).toBe("Reinspringen…");

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "gitter");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const treffer = ziel.querySelectorAll<HTMLButtonElement>('[data-testid="neugier-treffer"] button');
    expect(treffer.length).toBe(2);
    expect(treffer[0].textContent).toContain("Gitter");

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onWaehle).toHaveBeenCalledWith("a");
    expect(input.value).toBe("");
  });

  it("triggers surprise-me callback and shows neighbor chips & trail breadcrumbs for selected node", () => {
    const d = testDaten();
    const alle = new Map(d.knoten.map((k) => [k.id, k]));
    const onWaehle = vi.fn();
    const onUeberraschMich = vi.fn();

    act(() => {
      root.render(
        <NeugierLeiste
          daten={d}
          alle={alle}
          auswahl="b"
          verlauf={["a", "b"]}
          onWaehle={onWaehle}
          onUeberraschMich={onUeberraschMich}
        />,
      );
    });

    const ueberrasch = ziel.querySelector<HTMLButtonElement>('[data-testid="neugier-ueberrasch"]')!;
    act(() => ueberrasch.click());
    expect(onUeberraschMich).toHaveBeenCalledTimes(1);

    const nachbarn = [...ziel.querySelectorAll<HTMLButtonElement>('[data-testid="neugier-nachbarn"] button')];
    expect(nachbarn.map((b) => b.textContent)).toEqual(["Gitter", "Struktur"]);
    act(() => nachbarn[1].click());
    expect(onWaehle).toHaveBeenCalledWith("c");

    const spur = [...ziel.querySelectorAll<HTMLButtonElement>('[data-testid="neugier-spur"] button')];
    expect(spur.map((b) => b.textContent)).toEqual(["Gitter", "Basis"]);
    expect(spur[1].getAttribute("aria-current")).toBe("location");
    act(() => spur[0].click());
    expect(onWaehle).toHaveBeenCalledWith("a");
  });

  it("renders English labels when app language is set to en", () => {
    setzeAppSprache("en");
    const d = testDaten();
    const alle = new Map(d.knoten.map((k) => [k.id, k]));

    act(() => {
      root.render(
        <NeugierLeiste
          daten={d}
          alle={alle}
          auswahl="b"
          verlauf={["a", "b"]}
          onWaehle={() => {}}
          onUeberraschMich={() => {}}
        />,
      );
    });

    expect(ziel.querySelector<HTMLInputElement>('[data-testid="neugier-suche"]')!.placeholder).toBe("Jump in…");
    expect(ziel.querySelector<HTMLButtonElement>('[data-testid="neugier-ueberrasch"]')!.textContent).toBe("Surprise me");
    expect(ziel.querySelector('[data-testid="neugier-nachbarn"]')?.textContent).toContain("Jump next");
    expect(ziel.querySelector('[data-testid="neugier-spur"]')?.textContent).toContain("Trail");
  });

  it("navigates search hits with ArrowDown/ArrowUp and closes/clears on Escape", () => {
    const d = testDaten();
    const alle = new Map(d.knoten.map((k) => [k.id, k]));
    const onWaehle = vi.fn();

    act(() => {
      root.render(
        <NeugierLeiste
          daten={d}
          alle={alle}
          auswahl={null}
          verlauf={[]}
          onWaehle={onWaehle}
          onUeberraschMich={() => {}}
        />,
      );
    });

    const input = ziel.querySelector<HTMLInputElement>('[data-testid="neugier-suche"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(input, "gitter");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const treffer = ziel.querySelectorAll<HTMLButtonElement>('[data-testid="neugier-treffer"] button');
    expect(treffer[1].getAttribute("aria-selected")).toBe("true");

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(treffer[0].getAttribute("aria-selected")).toBe("true");

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(input.value).toBe("");
    expect(ziel.querySelector('[data-testid="neugier-treffer"]')).toBeNull();
    expect(onWaehle).not.toHaveBeenCalled();
  });
});
