// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChronikEintrag } from "../../../typen/ChronikEintrag";
import { gehirnChronik } from "../api";
import { ansichtCache } from "../layout/ansichtCache";
import { Chronik } from "./Chronik";

const daten = vi.hoisted(() => ({
  chronik: [] as ChronikEintrag[],
}));

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  gehirnChronik: vi.fn(async () => daten.chronik),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const JETZT = new Date(2026, 11, 23, 14, 0);

function eintrag(teil: Partial<ChronikEintrag>): ChronikEintrag {
  return {
    t: "2026-12-23T11:30:00+01:00",
    art: "lektion",
    titel: "Bravais-Gitter",
    anzahl: 1,
    aktion: null,
    wer: null,
    ziel: { art: "keins" },
    ...teil,
  };
}

const BEISPIELE: ChronikEintrag[] = [
  eintrag({
    t: "2026-12-23T11:30:00+01:00",
    art: "lektion",
    titel: "Bravais-Gitter",
    ziel: { art: "lektion", lektion: "L1", thema: "T1", titel: "Bravais-Gitter" },
  }),
  eintrag({
    t: "2026-12-23T10:15:00+01:00",
    art: "aufgabe",
    titel: "Reziprokes Gitter berechnen",
    ziel: { art: "fach", fach: "E4", thema: "Festkörper", probe: false },
  }),
  eintrag({
    t: "2026-12-22T18:45:00+01:00",
    art: "karten",
    titel: "Thermodynamik",
    anzahl: 12,
    ziel: { art: "karten" },
  }),
  eintrag({
    t: "2026-12-20T09:00:00+01:00",
    art: "bruecke",
    titel: "Harmonischer Oszillator",
    aktion: "geaendert",
    wer: "Claude",
    ziel: { art: "knoten", id: "knoten-osz" },
  }),
];

async function warte() {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function setzeWert(feld: HTMLInputElement, wert: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(feld, wert);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Chronik live search and filter pills", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ansichtCache.leere();
    daten.chronik = BEISPIELE;
    vi.mocked(gehirnChronik).mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  async function renderChronik(onParentKeyDown?: (ev: KeyboardEvent) => void) {
    await act(async () => {
      root.render(
        <div
          onKeyDown={(ev) => {
            onParentKeyDown?.(ev.nativeEvent);
          }}
        >
          <Chronik onZiel={() => {}} jetzt={JETZT} />
        </div>,
      );
    });
    await warte();
  }

  function zeilen(): HTMLElement[] {
    return Array.from(host.querySelectorAll<HTMLElement>(".chronik-zeile"));
  }

  it("hides the filter bar when the chronik has no entries", async () => {
    daten.chronik = [];
    await renderChronik();
    expect(host.querySelector('[data-testid="chronik-filter"]')).toBeNull();
    expect(host.textContent).toContain("Noch ist nichts passiert");
  });

  it("renders filter pills with counts and aria-pressed and filters entries", async () => {
    await renderChronik();

    const alle = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-alle"]')!;
    const lektion = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-lektion"]')!;
    const aufgabe = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-aufgabe"]')!;
    const karten = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-karten"]')!;
    const bruecke = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-bruecke"]')!;

    expect(alle).not.toBeNull();
    expect(alle.getAttribute("aria-pressed")).toBe("true");
    expect(alle.textContent).toContain("4");
    expect(lektion.getAttribute("aria-pressed")).toBe("false");
    expect(lektion.textContent).toContain("1");
    expect(aufgabe.textContent).toContain("1");
    expect(karten.textContent).toContain("1");
    expect(bruecke.textContent).toContain("1");
    // Unused types do not clutter the filter bar
    expect(host.querySelector('[data-testid="chronik-filter-probe"]')).toBeNull();
    expect(zeilen()).toHaveLength(4);

    await act(async () => {
      karten.click();
    });
    expect(karten.getAttribute("aria-pressed")).toBe("true");
    expect(alle.getAttribute("aria-pressed")).toBe("false");
    expect(zeilen()).toHaveLength(1);
    expect(zeilen()[0].textContent).toContain("Thermodynamik");
    // Only the matching day section stays rendered
    expect(host.querySelectorAll(".chronik-tag")).toHaveLength(1);
  });

  it("filters case-insensitively across title, sentence/wer and ziel and updates pill counts", async () => {
    await renderChronik();
    const suche = host.querySelector<HTMLInputElement>('[data-testid="chronik-suche"]')!;

    await act(async () => {
      setzeWert(suche, "gitter");
    });
    expect(zeilen()).toHaveLength(2);
    expect(host.querySelector('[data-testid="chronik-filter-alle"]')?.textContent).toContain("2");
    expect(host.querySelector('[data-testid="chronik-filter-lektion"]')?.textContent).toContain("1");
    expect(host.querySelector('[data-testid="chronik-filter-aufgabe"]')?.textContent).toContain("1");
    expect(host.querySelector('[data-testid="chronik-filter-karten"]')?.textContent).toContain("0");

    // Matches `wer` ("Claude") case-insensitively
    await act(async () => {
      setzeWert(suche, "CLAUDE");
    });
    expect(zeilen()).toHaveLength(1);
    expect(zeilen()[0].textContent).toContain("Harmonischer Oszillator");

    // Matches `ziel` ("Festkörper")
    await act(async () => {
      setzeWert(suche, "festkörper");
    });
    expect(zeilen()).toHaveLength(1);
    expect(zeilen()[0].textContent).toContain("Reziprokes Gitter berechnen");
  });

  it.each([
    ["title, typed without umlaut", "dampfung", "Dämpfung"],
    ["title, typed with umlaut", "DÄMPFUNG", "Dämpfung"],
    ["title, typed decomposed", "Dämpfung".normalize("NFD"), "Dämpfung"],
    ["title stored decomposed", "warme", "Wärme".normalize("NFD")],
    ["title, ß typed as ss", "masse", "Maße"],
    ["title, typed with ß", "maße", "Maße"],
    ["sentence", "prufung abgegeben", "Klausur"],
    ["type", "brucke", "Oszillator"],
    ["wer", "jorg", "Oszillator"],
    ["aktion", "geandert", "Oszillator"],
    ["ziel", "festkorper", "Gitter"],
    ["day heading", "20. 12.", "Oszillator"],
  ])("ignores umlauts and ß in the %s", async (_wo, wert, titel) => {
    daten.chronik = [
      eintrag({ titel: "" }),
      eintrag({ titel: "Dämpfung" }),
      eintrag({ titel: "Wärme".normalize("NFD") }),
      eintrag({ titel: "Maße" }),
      eintrag({ titel: "Klausur", art: "probe", aktion: "abgegeben" }),
      eintrag({ titel: "Gitter", art: "aufgabe", ziel: { art: "fach", fach: "E4", thema: "Festkörper", probe: false } }),
      eintrag({
        t: "2026-12-20T09:00:00+01:00",
        titel: "Oszillator",
        art: "bruecke",
        aktion: "geändert",
        wer: "Jörg",
      }),
    ];
    await renderChronik();
    await act(async () => {
      setzeWert(host.querySelector<HTMLInputElement>('[data-testid="chronik-suche"]')!, wert);
    });
    expect(zeilen()).toHaveLength(1);
    expect(zeilen()[0].textContent).toContain(titel);
  });

  it("shows everything for a search of blanks only", async () => {
    await renderChronik();
    await act(async () => {
      setzeWert(host.querySelector<HTMLInputElement>('[data-testid="chronik-suche"]')!, "   ");
    });
    expect(zeilen()).toHaveLength(4);
  });

  it("combines filter pill and live search and shows empty state with reset", async () => {
    await renderChronik();
    const suche = host.querySelector<HTMLInputElement>('[data-testid="chronik-suche"]')!;
    const aufgabe = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-aufgabe"]')!;

    await act(async () => {
      setzeWert(suche, "gitter");
      aufgabe.click();
    });
    expect(zeilen()).toHaveLength(1);
    expect(zeilen()[0].textContent).toContain("Reziprokes Gitter berechnen");

    // Switching to Karten with "gitter" yields empty state
    const karten = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-karten"]')!;
    await act(async () => {
      karten.click();
    });
    expect(zeilen()).toHaveLength(0);
    const leer = host.querySelector<HTMLElement>('[data-testid="chronik-filter-leer"]')!;
    expect(leer).not.toBeNull();
    expect(leer.getAttribute("role")).toBe("status");
    expect(leer.querySelector("p")!.textContent).toBe("Keine Treffer für „gitter“ unter „Karten“.");

    const reset = host.querySelector<HTMLButtonElement>('[data-testid="chronik-filter-reset"]')!;
    expect(reset.textContent).toContain("Filter zurücksetzen");
    await act(async () => {
      reset.click();
    });
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(host.querySelector('[data-testid="chronik-filter-alle"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(zeilen()).toHaveLength(4);
  });

  it("names only the search in the empty state while all types are shown", async () => {
    await renderChronik();
    await act(async () => {
      setzeWert(host.querySelector<HTMLInputElement>('[data-testid="chronik-suche"]')!, "xyz");
    });
    expect(host.querySelector('[data-testid="chronik-filter-leer"] p')!.textContent).toBe("Keine Treffer für „xyz“.");
  });

  it("clears search via clear button with aria-label and focus return", async () => {
    await renderChronik();
    const suche = host.querySelector<HTMLInputElement>('[data-testid="chronik-suche"]')!;
    expect(host.querySelector('[data-testid="chronik-suche-leeren"]')).toBeNull();

    await act(async () => {
      setzeWert(suche, "gitter");
    });
    const leeren = host.querySelector<HTMLButtonElement>('[data-testid="chronik-suche-leeren"]')!;
    expect(leeren).not.toBeNull();
    expect(leeren.getAttribute("aria-label")).toBe("Suche leeren");

    await act(async () => {
      leeren.click();
    });
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(host.querySelector('[data-testid="chronik-suche-leeren"]')).toBeNull();
    expect(zeilen()).toHaveLength(4);
  });

  it("clears search on Escape with stopPropagation only when input is non-empty", async () => {
    const parentKeyDown = vi.fn();
    await renderChronik(parentKeyDown);
    const suche = host.querySelector<HTMLInputElement>('[data-testid="chronik-suche"]')!;

    // Empty search: Escape bubbles to parent
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(parentKeyDown).toHaveBeenCalledTimes(1);

    // Non-empty search: Escape clears and stops propagation
    await act(async () => {
      setzeWert(suche, "gitter");
    });
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(suche.value).toBe("");
    expect(parentKeyDown).toHaveBeenCalledTimes(1);
  });
});
