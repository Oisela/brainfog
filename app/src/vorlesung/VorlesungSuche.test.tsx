// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  VorlesungSuche,
  markiereText,
  zaehleTreffer,
  zaehleVorlesungTreffer,
} from "./VorlesungSuche";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const tippe = (feld: HTMLInputElement, wert: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("VorlesungSuche Helfer", () => {
  it("counts case-insensitive non-overlapping matches safely", () => {
    expect(zaehleTreffer("Heute dünne Linsen und Linsengleichung.", "linsen")).toBe(2);
    expect(zaehleTreffer("aaaa", "aa")).toBe(2);
    expect(zaehleTreffer("Heute dünne Linsen.", "")).toBe(0);
    expect(zaehleTreffer("Heute dünne Linsen.", "   ")).toBe(0);
  });

  it("handles regex special characters literally without throwing", () => {
    const text = "Formel f(x) = [a+b]*c? (x^2) \\alpha.";
    expect(zaehleTreffer(text, "(x)")).toBe(1);
    expect(zaehleTreffer(text, "[a+b]*")).toBe(1);
    expect(zaehleTreffer(text, "\\alpha.")).toBe(1);
    expect(zaehleTreffer(text, "c?")).toBe(1);
  });

  it("counts matches across section titles, markers and transcript chunks", () => {
    const gesamt = zaehleVorlesungTreffer(
      [
        {
          titel: "Optik und Linsen",
          marker: [{ text: "Linsen-Herleitung prüfen" }],
          stuecke: [{ text: "Dünne Linsen folgen der Linsengleichung." }],
        },
      ],
      "linsen",
    );
    expect(gesamt).toBe(4);
  });

  it("highlights matches as React <mark> elements preserving original casing and active index", async () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root = createRoot(el);
    const { inhalt, anzahl } = markiereText("Linsen und linsenformel", "LINSEN", 2, 3);
    expect(anzahl).toBe(2);
    await act(async () => root.render(<p>{inhalt}</p>));
    const marks = [...el.querySelectorAll("mark")];
    expect(marks).toHaveLength(2);
    expect(marks.map((m) => m.textContent)).toEqual(["Linsen", "linsen"]);
    expect(marks[0].getAttribute("data-aktiv")).toBeNull();
    expect(marks[1].getAttribute("data-aktiv")).toBe("true");
    expect(marks[1].className).toContain("vl-fund-aktiv");
    await act(async () => root.unmount());
    el.remove();
  });
});

describe("VorlesungSuche Komponente", () => {
  let el: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    el.remove();
  });

  it("shows 1 / N counter, navigates via buttons and Enter / Shift+Enter", async () => {
    const onSprung = vi.fn();
    const onChange = vi.fn();
    const onLeeren = vi.fn();
    await act(async () =>
      root.render(
        <VorlesungSuche
          wert="linse"
          gesamt={5}
          aktiv={0}
          onChange={onChange}
          onSprung={onSprung}
          onLeeren={onLeeren}
        />,
      ),
    );
    expect(el.querySelector('[data-testid="vorlesung-suche-stand"]')?.textContent).toBe("1 / 5");

    const vor = el.querySelector<HTMLButtonElement>('button[aria-label="Nächster Treffer"]')!;
    const zurueck = el.querySelector<HTMLButtonElement>('button[aria-label="Vorheriger Treffer"]')!;
    await act(async () => vor.click());
    await act(async () => zurueck.click());
    expect(onSprung).toHaveBeenNthCalledWith(1, 1);
    expect(onSprung).toHaveBeenNthCalledWith(2, -1);

    const feld = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
    });
    expect(onSprung).toHaveBeenNthCalledWith(3, 1);
    expect(onSprung).toHaveBeenNthCalledWith(4, -1);
  });

  it("shows 0 Treffer and disables navigation when nothing matches", async () => {
    const onSprung = vi.fn();
    await act(async () =>
      root.render(
        <VorlesungSuche
          wert="xyz"
          gesamt={0}
          aktiv={0}
          onChange={vi.fn()}
          onSprung={onSprung}
          onLeeren={vi.fn()}
        />,
      ),
    );
    expect(el.querySelector('[data-testid="vorlesung-suche-stand"]')?.textContent).toBe("0 Treffer");
    const vor = el.querySelector<HTMLButtonElement>('button[aria-label="Nächster Treffer"]')!;
    const zurueck = el.querySelector<HTMLButtonElement>('button[aria-label="Vorheriger Treffer"]')!;
    expect(vor.disabled).toBe(true);
    expect(zurueck.disabled).toBe(true);

    const feld = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSprung).not.toHaveBeenCalled();
  });

  it("clears via × button and Esc (stopping propagation when non-empty)", async () => {
    const onLeeren = vi.fn();
    const elternEsc = vi.fn();

    await act(async () =>
      root.render(
        <div onKeyDown={elternEsc}>
          <VorlesungSuche
            wert="linse"
            gesamt={2}
            aktiv={0}
            onChange={vi.fn()}
            onSprung={vi.fn()}
            onLeeren={onLeeren}
          />
        </div>,
      ),
    );
    const feld = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onLeeren).toHaveBeenCalledTimes(1);
    expect(elternEsc).not.toHaveBeenCalled();

    const leeren = el.querySelector<HTMLButtonElement>('button[aria-label="Suche leeren"]')!;
    await act(async () => leeren.click());
    expect(onLeeren).toHaveBeenCalledTimes(2);

    // When empty, Esc propagates normally and clear button is hidden.
    await act(async () =>
      root.render(
        <div onKeyDown={elternEsc}>
          <VorlesungSuche
            wert=""
            gesamt={0}
            aktiv={0}
            onChange={vi.fn()}
            onSprung={vi.fn()}
            onLeeren={onLeeren}
          />
        </div>,
      ),
    );
    expect(el.querySelector('button[aria-label="Suche leeren"]')).toBeNull();
    const feldLeer = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => {
      feldLeer.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(elternEsc).toHaveBeenCalledTimes(1);
  });

  it("forwards input changes", async () => {
    const onChange = vi.fn();
    await act(async () =>
      root.render(
        <VorlesungSuche
          wert=""
          gesamt={0}
          aktiv={0}
          onChange={onChange}
          onSprung={vi.fn()}
          onLeeren={vi.fn()}
        />,
      ),
    );
    const feld = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => tippe(feld, "Optik"));
    expect(onChange).toHaveBeenCalledWith("Optik");
  });
});
