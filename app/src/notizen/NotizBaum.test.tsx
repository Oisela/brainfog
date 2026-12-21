// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile, NotizZeile } from "../api";
import type { BaumOrdner } from "./baum";
import { NotizBaum, sammleTrefferOrdner } from "./NotizBaum";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function notiz(id: string, pfad: string, titel: string): NotizZeile {
  return {
    id,
    titel,
    pfad,
    fach: null,
    themen: [],
    knoten: [],
    text: "",
    geaendert: null,
    gedanke: false,
    erstellt: null,
  };
}

describe("NotizBaum", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    ziel.remove();
  });

  const baumDaten: BaumOrdner = {
    pfad: "",
    titel: "",
    fach: null,
    unter: [
      {
        pfad: "Mechanik",
        titel: "Mechanik",
        fach: null,
        unter: [],
        notizen: [
          notiz("N1", "notizen/Mechanik/01A.md", "Kräfte"),
          notiz("N2", "notizen/Mechanik/01B.md", "Impuls"),
        ],
      },
      {
        pfad: "Optik",
        titel: "Optik",
        fach: null,
        unter: [],
        notizen: [notiz("N3", "notizen/Optik/01C.md", "Licht")],
      },
    ],
    notizen: [notiz("N0", "notizen/01D.md", "Wurzelnotiz")],
  };

  async function zeige(props: Partial<Parameters<typeof NotizBaum>[0]> = {}) {
    await act(async () => {
      root.render(
        <NotizBaum
          wurzel={baumDaten}
          gedanken={[]}
          faecher={[] as FachZeile[]}
          offen={null}
          onOeffne={() => {}}
          onVerschieben={() => {}}
          onNeueNotiz={() => {}}
          onNeuerOrdner={() => {}}
          onUmbenennen={() => {}}
          onOrdnerFach={() => {}}
          onAlsBereich={() => {}}
          onFachSeite={() => {}}
          {...props}
        />,
      );
    });
  }

  it("filters tree by title when typing, and resets on Escape", async () => {
    await zeige();
    const filter = ziel.querySelector<HTMLInputElement>('[data-testid="baum-filter"]')!;
    expect(filter).not.toBeNull();

    // Initially all are visible
    const alleTitelVorher = Array.from(ziel.querySelectorAll(".baum-notiz, .baum-titel")).map(
      (e) => e.textContent?.trim(),
    );
    expect(alleTitelVorher).toContain("Mechanik");
    expect(alleTitelVorher).toContain("Kräfte");
    expect(alleTitelVorher).toContain("Impuls");
    expect(alleTitelVorher).toContain("Optik");
    expect(alleTitelVorher).toContain("Licht");

    // Filter for "Kräfte"
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(filter, "Kräfte");
      filter.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const alleTitelGefiltert = Array.from(ziel.querySelectorAll(".baum-notiz, .baum-titel")).map(
      (e) => e.textContent?.trim(),
    );
    expect(alleTitelGefiltert).toContain("Mechanik");
    expect(alleTitelGefiltert).toContain("Kräfte");
    expect(alleTitelGefiltert).not.toContain("Impuls");
    expect(alleTitelGefiltert).not.toContain("Optik");
    expect(alleTitelGefiltert).not.toContain("Licht");

    // Press Escape to reset filter
    await act(async () => {
      filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(filter.value).toBe("");

    const alleTitelNachReset = Array.from(ziel.querySelectorAll(".baum-notiz, .baum-titel")).map(
      (e) => e.textContent?.trim(),
    );
    expect(alleTitelNachReset).toContain("Optik");
    expect(alleTitelNachReset).toContain("Impuls");
  });

  it("navigates tree with arrow keys (roving focus, expand/collapse, parent navigation)", async () => {
    await zeige();
    const ordner = Array.from(ziel.querySelectorAll<HTMLButtonElement>("button.baum-ordner"));
    const mechanikBtn = ordner.find((b) => b.textContent?.includes("Mechanik"))!;

    // Initial focus on Mechanik folder
    mechanikBtn.focus();
    expect(document.activeElement).toBe(mechanikBtn);

    // ArrowDown moves focus to first child note "Kräfte"
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const kraefteBtn = Array.from(ziel.querySelectorAll<HTMLButtonElement>("button.baum-notiz")).find(
      (b) => b.textContent === "Kräfte",
    )!;
    expect(document.activeElement).toBe(kraefteBtn);

    // ArrowDown moves to "Impuls"
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const impulsBtn = Array.from(ziel.querySelectorAll<HTMLButtonElement>("button.baum-notiz")).find(
      (b) => b.textContent === "Impuls",
    )!;
    expect(document.activeElement).toBe(impulsBtn);

    // ArrowUp moves back to "Kräfte"
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(document.activeElement).toBe(kraefteBtn);

    // ArrowLeft on child note moves focus to parent folder "Mechanik"
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(document.activeElement).toBe(mechanikBtn);

    // ArrowLeft on open folder collapses it
    expect(mechanikBtn.getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(mechanikBtn.getAttribute("aria-expanded")).toBe("false");

    // ArrowRight on collapsed folder expands it
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(mechanikBtn.getAttribute("aria-expanded")).toBe("true");

    // End key moves to last item (Wurzelnotiz)
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    const wurzelBtn = Array.from(ziel.querySelectorAll<HTMLButtonElement>("button.baum-notiz")).find(
      (b) => b.textContent === "Wurzelnotiz",
    )!;
    expect(document.activeElement).toBe(wurzelBtn);

    // Home key moves to first item (Mechanik)
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(document.activeElement).toBe(mechanikBtn);
  });

  it("triggers onSuche when clicking the search button or pressing Enter on empty filter", async () => {
    const onSuche = vi.fn();
    await zeige({ onSuche });

    const sucheKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="baum-suche"]')!;
    expect(sucheKnopf).not.toBeNull();
    await act(async () => sucheKnopf.click());
    expect(onSuche).toHaveBeenCalledTimes(1);

    const filter = ziel.querySelector<HTMLInputElement>('[data-testid="baum-filter"]')!;
    await act(async () => {
      filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(onSuche).toHaveBeenCalledTimes(2);
  });

  it("collects matching ancestor folders in one bottom-up pass for nested trees (#2642)", () => {
    const tief: BaumOrdner = {
      pfad: "",
      titel: "",
      fach: null,
      notizen: [],
      unter: [
        {
          pfad: "Physik",
          titel: "Physik",
          fach: null,
          notizen: [],
          unter: [
            {
              pfad: "Physik/Optik",
              titel: "Optik",
              fach: null,
              notizen: [notiz("N1", "notizen/Physik/Optik/1.md", "Interferenz")],
              unter: [],
            },
            {
              pfad: "Physik/Thermo",
              titel: "Thermo",
              fach: null,
              notizen: [notiz("N2", "notizen/Physik/Thermo/1.md", "Entropie")],
              unter: [],
            },
          ],
        },
        {
          pfad: "Mathe",
          titel: "Mathe",
          fach: null,
          notizen: [notiz("N3", "notizen/Mathe/1.md", "Integrale")],
          unter: [],
        },
      ],
    };

    const treffer = sammleTrefferOrdner(tief, "interferenz");
    expect([...treffer].sort()).toEqual(["", "Physik", "Physik/Optik"]);
    expect(treffer.has("Physik/Thermo")).toBe(false);
    expect(treffer.has("Mathe")).toBe(false);
  });
});
