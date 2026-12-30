// @vitest-environment happy-dom
import { act, useRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { FilterLeerZustand, FilterLeiste } from "./FilterLeiste";

const OPTIONEN = [
  { wert: "alle", label: "Alle", anzahl: 3 },
  { wert: "offen", label: "Offen", anzahl: 0 },
] as const;

let root: Root;
let wurzel: HTMLElement;
const aussen = vi.fn();

function Ansicht({ children }: { children?: ReactNode }) {
  const [suche, setSuche] = useState("");
  const [wahl, setWahl] = useState<"alle" | "offen">("alle");
  const sucheRef = useRef<HTMLInputElement>(null);
  return (
    <FilterLeiste
      name="probe"
      optionen={OPTIONEN}
      wahl={wahl}
      onWahl={setWahl}
      wahlLabel="Nach Status filtern"
      suche={suche}
      onSuche={setSuche}
      sucheLabel="Durchsuchen"
      platzhalter="Suchen …"
      sucheRef={sucheRef}
    >
      {children}
    </FilterLeiste>
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  aussen.mockClear();
  window.addEventListener("keydown", aussen);
});
afterEach(async () => {
  window.removeEventListener("keydown", aussen);
  await act(async () => root.unmount());
  wurzel.remove();
});

const teil = <T extends HTMLElement>(id: string) => wurzel.querySelector<T>(`[data-testid="probe-${id}"]`);
const feld = () => teil<HTMLInputElement>("suche")!;

async function tippe(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld(), text);
    feld().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function taste(key: string) {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => void feld().dispatchEvent(e));
  return e;
}

describe("FilterLeiste", () => {
  it("shows the options with their counts and marks the chosen one", async () => {
    await act(async () => root.render(<Ansicht />));
    const gruppe = wurzel.querySelector('[role="group"]')!;
    expect(gruppe.getAttribute("aria-label")).toBe("Nach Status filtern");
    const stand = () => [...gruppe.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
    expect(stand()).toEqual([["Alle3", "true"], ["Offen0", "false"]]);
    await act(async () => teil("filter-offen")!.click());
    expect(stand()).toEqual([["Alle3", "false"], ["Offen0", "true"]]);
  });

  it("clears with Esc and swallows the key only while there is text", async () => {
    await act(async () => root.render(<Ansicht />));
    await tippe("ab");
    await taste("a");
    expect(feld().value).toBe("ab");
    aussen.mockClear();

    expect((await taste("Escape")).defaultPrevented).toBe(true);
    expect(feld().value).toBe("");
    expect(aussen).not.toHaveBeenCalled();

    expect((await taste("Escape")).defaultPrevented).toBe(false);
    expect(aussen).toHaveBeenCalledTimes(1);
  });

  it("offers × only with text and moves the focus back into the field", async () => {
    await act(async () => root.render(<Ansicht />));
    expect(teil("suche-leeren")).toBeNull();
    await tippe("ab");
    await act(async () => teil("suche-leeren")!.click());
    expect(feld().value).toBe("");
    expect(teil("suche-leeren")).toBeNull();
    expect(document.activeElement).toBe(feld());
  });

  it("renders optional children at the end of the bar", async () => {
    await act(async () =>
      root.render(
        <Ansicht>
          <select data-testid="probe-extra" aria-label="Thema">
            <option value="">Alle</option>
          </select>
        </Ansicht>,
      ),
    );
    const bar = teil("filter")!;
    expect(bar.lastElementChild?.getAttribute("data-testid")).toBe("probe-extra");
  });
});

describe("FilterLeerZustand", () => {
  it.each([
    [" xyz ", "Offen", "Keine Karten für „xyz“ unter „Offen“."],
    ["xyz", undefined, "Keine Karten für „xyz“."],
    ["  ", "Offen", "Keine Karten unter „Offen“."],
  ])("names what found nothing: %j, %j", async (suche, filter, text) => {
    const zurueck = vi.fn();
    await act(async () =>
      root.render(<FilterLeerZustand name="probe" was="Karten" suche={suche} filter={filter} onZuruecksetzen={zurueck} />),
    );
    expect(teil("filter-leer")!.getAttribute("role")).toBe("status");
    expect(teil("filter-leer")!.querySelector("p")!.textContent).toBe(text);
    await act(async () => teil("filter-reset")!.click());
    expect(zurueck).toHaveBeenCalledTimes(1);
  });

  it("localizes clear button and empty state in EN mode", async () => {
    setzeAppSprache("en");
    try {
      await act(async () => root.render(<Ansicht />));
      await tippe("abc");
      expect(teil("suche-leeren")!.getAttribute("aria-label")).toBe("Clear search");

      await act(async () =>
        root.render(<FilterLeerZustand name="probe" was="cards" suche=" xyz " filter="Open" onZuruecksetzen={() => {}} />),
      );
      expect(teil("filter-leer")!.querySelector("p")!.textContent).toBe("No cards for “xyz” under “Open”.");
      expect(teil("filter-reset")!.textContent).toBe("Reset filters");
    } finally {
      await act(async () => setzeAppSprache("de"));
    }
  });
});
