// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile, NotizZeile } from "../api";
import type { BaumOrdner } from "./baum";
import { BAUM_SUCH_DEBOUNCE_MS, NotizBaum, sammleTrefferOrdner } from "./NotizBaum";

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

  it("filters tree by title when typing (debounced), and resets immediately on Escape", async () => {
    vi.useFakeTimers();
    try {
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

      // Filter for "Kräfte": not applied before debounce elapses
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(filter, "Kräfte");
        filter.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS - 30);
      });
      expect(Array.from(ziel.querySelectorAll(".baum-notiz, .baum-titel")).map((e) => e.textContent?.trim())).toContain(
        "Optik",
      );

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30);
      });

      const alleTitelGefiltert = Array.from(ziel.querySelectorAll(".baum-notiz, .baum-titel")).map(
        (e) => e.textContent?.trim(),
      );
      expect(alleTitelGefiltert).toContain("Mechanik");
      expect(alleTitelGefiltert).toContain("Kräfte");
      expect(alleTitelGefiltert).not.toContain("Impuls");
      expect(alleTitelGefiltert).not.toContain("Optik");
      expect(alleTitelGefiltert).not.toContain("Licht");

      // Press Escape to reset filter immediately without waiting for debounce
      await act(async () => {
        filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(filter.value).toBe("");

      const alleTitelNachReset = Array.from(ziel.querySelectorAll(".baum-notiz, .baum-titel")).map(
        (e) => e.textContent?.trim(),
      );
      expect(alleTitelNachReset).toContain("Optik");
      expect(alleTitelNachReset).toContain("Impuls");
    } finally {
      vi.useRealTimers();
    }
  });

  it("debounces rapid tree filter edits, clears immediately on empty input, and cleans up timer on unmount (#2680)", async () => {
    vi.useFakeTimers();
    try {
      await zeige();
      const filter = ziel.querySelector<HTMLInputElement>('[data-testid="baum-filter"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      const tippe = async (wert: string) => {
        await act(async () => {
          setter.call(filter, wert);
          filter.dispatchEvent(new Event("input", { bubbles: true }));
        });
      };

      await tippe("Optik");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS - 40);
      });
      // Replace query before first timer fires -> timer resets
      await tippe("Impuls");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS - 40);
      });
      // Still unfiltered because second timer has not elapsed
      expect(Array.from(ziel.querySelectorAll(".baum-notiz")).map((e) => e.textContent?.trim())).toContain("Licht");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(40);
      });
      expect(Array.from(ziel.querySelectorAll(".baum-notiz")).map((e) => e.textContent?.trim())).toEqual(["Impuls"]);

      // Clearing to empty string resets immediately without advancing timers
      await tippe("");
      expect(Array.from(ziel.querySelectorAll(".baum-notiz")).map((e) => e.textContent?.trim())).toContain("Licht");

      // Typing and unmounting before debounce fires must clear the pending timer cleanly
      await tippe("Licht");
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      await act(async () => root.unmount());
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS * 2);
      });
    } finally {
      vi.useRealTimers();
    }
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

  it("collects folders whose name has an umlaut or ß", () => {
    const strasse: BaumOrdner = { pfad: "Straße", titel: "Straßenlärm", fach: null, notizen: [], unter: [] };
    const w: BaumOrdner = { pfad: "", titel: "", fach: null, notizen: [], unter: [strasse] };
    expect([...sammleTrefferOrdner(w, "strassenlarm")].sort()).toEqual(["", "Straße"]);
  });

  it("filters by filename and folder name, shows hit count, and keeps folder contents visible", async () => {
    vi.useFakeTimers();
    try {
      await zeige();
      const filter = ziel.querySelector<HTMLInputElement>('[data-testid="baum-filter"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      const tippe = async (wert: string) => {
        await act(async () => {
          setter.call(filter, wert);
          filter.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS);
        });
      };

      // Filter by filename ("01B" matches "notizen/Mechanik/01B.md" -> "Impuls")
      await tippe("01b");
      expect(Array.from(ziel.querySelectorAll(".baum-notiz")).map((e) => e.textContent?.trim())).toEqual(["Impuls"]);
      expect(ziel.querySelector('[data-testid="baum-filter-treffer"]')?.textContent).toBe("1 Treffer");

      // Umlauts match typed with and without dots
      for (const wert of ["krafte", "KRÄFTE"]) {
        await tippe(wert);
        expect(Array.from(ziel.querySelectorAll(".baum-notiz")).map((e) => e.textContent?.trim())).toEqual(["Kräfte"]);
      }

      // Filter by folder name ("Mechanik") keeps its notes visible
      await tippe("mechanik");
      expect(Array.from(ziel.querySelectorAll(".baum-notiz")).map((e) => e.textContent?.trim())).toEqual([
        "Kräfte",
        "Impuls",
      ]);
      expect(Array.from(ziel.querySelectorAll(".baum-titel")).map((e) => e.textContent?.trim())).toEqual(["Mechanik"]);
      expect(ziel.querySelector('[data-testid="baum-filter-treffer"]')?.textContent).toBe("2 Treffer");
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-expands matching parent folders during filtering and restores previous collapse state on clear", async () => {
    vi.useFakeTimers();
    try {
      await zeige();
      const mechanikBtn = () =>
        Array.from(ziel.querySelectorAll<HTMLButtonElement>("button.baum-ordner")).find((b) =>
          b.textContent?.includes("Mechanik"),
        )!;
      const optikBtn = () =>
        Array.from(ziel.querySelectorAll<HTMLButtonElement>("button.baum-ordner")).find((b) =>
          b.textContent?.includes("Optik"),
        )!;

      // Collapse Mechanik, leave Optik open
      await act(async () => mechanikBtn().click());
      expect(mechanikBtn().getAttribute("aria-expanded")).toBe("false");
      expect(optikBtn().getAttribute("aria-expanded")).toBe("true");
      const gespeichertVorher = localStorage.getItem("lern.notizen.zu");

      // Filter for "Kräfte": Mechanik auto-expands
      const filter = ziel.querySelector<HTMLInputElement>('[data-testid="baum-filter"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(filter, "Kräfte");
        filter.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS);
      });
      expect(mechanikBtn().getAttribute("aria-expanded")).toBe("true");
      expect(Array.from(ziel.querySelectorAll(".baum-notiz")).map((e) => e.textContent?.trim())).toEqual(["Kräfte"]);

      // Clicking Mechanik while filtering must not corrupt persisted collapse state
      await act(async () => mechanikBtn().click());
      expect(mechanikBtn().getAttribute("aria-expanded")).toBe("false");
      expect(localStorage.getItem("lern.notizen.zu")).toBe(gespeichertVorher);

      // Clear via × button restores exact previous state (Mechanik closed, Optik open)
      const leeren = ziel.querySelector<HTMLButtonElement>('[data-testid="baum-filter-leeren"]')!;
      expect(leeren).not.toBeNull();
      await act(async () => leeren.click());
      expect(filter.value).toBe("");
      expect(ziel.querySelector('[data-testid="baum-filter-leeren"]')).toBeNull();
      expect(mechanikBtn().getAttribute("aria-expanded")).toBe("false");
      expect(optikBtn().getAttribute("aria-expanded")).toBe("true");
      expect(localStorage.getItem("lern.notizen.zu")).toBe(gespeichertVorher);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops Escape propagation only when filter has text, and shows empty state with reset button", async () => {
    vi.useFakeTimers();
    try {
      await zeige({ gedanken: [notiz("G1", "notizen/gedanken/g1.md", "Idee")] });
      const filter = ziel.querySelector<HTMLInputElement>('[data-testid="baum-filter"]')!;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

      const aussenEsc = vi.fn();
      const onEsc = (e: KeyboardEvent) => {
        if (e.key === "Escape") aussenEsc();
      };
      window.addEventListener("keydown", onEsc);
      try {
        // Empty filter: Escape bubbles up
        await act(async () => {
          filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(aussenEsc).toHaveBeenCalledTimes(1);

        // Non-matching query -> empty state & hidden Gedanken section
        await act(async () => {
          setter.call(filter, "unbekannt");
          filter.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS);
        });

        const leer = ziel.querySelector('[data-testid="baum-filter-leer"]');
        expect(leer).not.toBeNull();
        expect(leer?.textContent).toContain("Keine Treffer für „unbekannt“");
        expect(ziel.querySelector('[data-testid="baum-gedanken"]')).toBeNull();
        expect(ziel.querySelector('[data-testid="baum-filter-treffer"]')).toBeNull();

        // Escape with text clears filter and stops propagation
        await act(async () => {
          filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(filter.value).toBe("");
        expect(aussenEsc).toHaveBeenCalledTimes(1);
        expect(ziel.querySelector('[data-testid="baum-filter-leer"]')).toBeNull();

        // Re-enter non-matching query and clear via "Filter zurücksetzen" button
        await act(async () => {
          setter.call(filter, "nixda");
          filter.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(BAUM_SUCH_DEBOUNCE_MS);
        });
        const zurueck = ziel.querySelector<HTMLButtonElement>('[data-testid="baum-filter-zurueck"]')!;
        expect(zurueck).not.toBeNull();
        await act(async () => zurueck.click());
        expect(filter.value).toBe("");
        expect(ziel.querySelector('[data-testid="baum-filter-leer"]')).toBeNull();
        expect(ziel.querySelector('[data-testid="baum-gedanken"]')).not.toBeNull();
      } finally {
        window.removeEventListener("keydown", onEsc);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

