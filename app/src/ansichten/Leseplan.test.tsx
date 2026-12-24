// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import type { LeseAbschnitt, Leseplan, Weiterlesen } from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { LeseplanListe } from "./Leseplan";
import { LeseZeile } from "./LeseZeile";
import { seitenText, standText, umfangText } from "./leseplan-darstellung";

vi.mock("../api", async (original) => ({
  ...(await original<typeof api>()),
  weiterlesen: vi.fn(async () => null),
  abschnittAbhaken: vi.fn(async () => {}),
  abschnittOeffnen: vi.fn(async () => {}),
}));
vi.mock("../vault", () => ({ useVault: () => ({ vault: { root: "v" } }) }));

const abschnitt = (nr: string, mehr: Partial<LeseAbschnitt> = {}): LeseAbschnitt => ({
  nr,
  titel: `Abschnitt ${nr}`,
  art: "lesen",
  quelle: null,
  seiten: null,
  link: null,
  minuten: null,
  themen: [],
  optional: false,
  gelesen: false,
  am: null,
  ...mehr,
});

const weiter = (mehr: Partial<LeseAbschnitt> = {}): Weiterlesen => ({
  fach: "F1",
  fach_titel: "Optik",
  abschnitt: abschnitt("4.2", { titel: "Linsen", seiten: "81-94", minuten: 25, link: "skript.pdf", ...mehr }),
  offen: 3,
});

const plan = (mehr: Partial<Leseplan> = {}): Leseplan => ({
  fach: "F1",
  titel: "Skript",
  abschnitte: [
    abschnitt("1", { gelesen: true, am: "2026-11-02" }),
    abschnitt("2", {
      link: "https://example.org/v",
      art: "video",
      quelle: "Vorlesung 3",
      seiten: "81",
      minuten: 40,
      themen: [{ id: "T1", titel: "Linsen" }],
    }),
    abschnitt("3", { optional: true }),
  ],
  naechster: "2",
  offen: 1,
  offen_optional: 1,
  gelesen: 1,
  minuten_offen: 40,
  kaputt: [],
  ...mehr,
});

const oeffneFach = vi.fn();
const navigation = { oeffneFach } as unknown as Navigation;

async function zeige(el: ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(<NavigationKontext.Provider value={navigation}>{el}</NavigationKontext.Provider>));
  return wurzel;
}

function knopf(wurzel: HTMLElement, text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}`);
  return b;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.weiterlesen).mockResolvedValue(null);
  vi.mocked(api.abschnittAbhaken).mockResolvedValue(undefined);
  vi.mocked(api.abschnittOeffnen).mockResolvedValue(undefined);
});

describe("the texts", () => {
  it("say pages and minutes as far as they are known", () => {
    expect(seitenText("81-94")).toBe("S. 81–94");
    expect(seitenText("Anhang B")).toBe("Anhang B");
    expect(umfangText({ seiten: "81", minuten: 25 })).toBe("S. 81 · 25 min");
    expect(umfangText({ seiten: null, minuten: null })).toBe("");
  });

  it("count what is required", () => {
    expect(standText(plan())).toBe("1 von 2 · 40 min offen");
    expect(standText(plan({ minuten_offen: 0 }))).toBe("1 von 2");
  });
});

describe("the line on Heute", () => {
  it("shows nothing without something to read", async () => {
    const w = await zeige(<LeseZeile />);
    expect(w.querySelector('[data-testid="lese-zeile"]')).toBeNull();
  });

  it("names the section and opens it through the core", async () => {
    vi.mocked(api.weiterlesen).mockResolvedValue(weiter());
    const w = await zeige(<LeseZeile />);
    const zeile = w.querySelector('[data-testid="lese-zeile"]')!;
    expect(zeile.textContent).toContain("Linsen");
    expect(zeile.textContent).toContain("S. 81–94 · 25 min");
    await act(async () => knopf(w, "Weiterlesen").click());
    expect(api.abschnittOeffnen).toHaveBeenCalledWith("F1", "4.2");
    await act(async () => knopf(w, "Linsen").click());
    expect(oeffneFach).toHaveBeenCalledWith({ fach: "F1", reiter: "lesen" });
  });

  it("has no button to open a section without a link, and a tick goes on to the next", async () => {
    vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter({ link: null }));
    const w = await zeige(<LeseZeile />);
    expect(w.textContent).not.toContain("Weiterlesen");

    vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter({ nr: "4.3", titel: "Prismen" }));
    await act(async () => knopf(w, "Gelesen").click());
    expect(api.abschnittAbhaken).toHaveBeenCalledWith("F1", "4.2", true);
    expect(w.textContent).toContain("Prismen");
  });

  it("takes a tick back, also after the last section", async () => {
    vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter());
    const w = await zeige(<LeseZeile />);
    vi.mocked(api.weiterlesen).mockResolvedValueOnce(null);
    await act(async () => knopf(w, "Gelesen").click());
    expect(w.textContent).not.toContain("Linsen");

    vi.mocked(api.weiterlesen).mockResolvedValueOnce(weiter());
    await act(async () => knopf(w, "Zurücknehmen").click());
    expect(api.abschnittAbhaken).toHaveBeenLastCalledWith("F1", "4.2", false);
    expect(w.textContent).toContain("Linsen");
    expect(w.textContent).not.toContain("Zurücknehmen");
  });

  it("says why a file does not open and stays usable", async () => {
    vi.mocked(api.weiterlesen).mockResolvedValue(weiter());
    vi.mocked(api.abschnittOeffnen).mockRejectedValue("skript.pdf liegt nicht auf diesem Gerät.");
    const w = await zeige(<LeseZeile />);
    await act(async () => knopf(w, "Weiterlesen").click());
    expect(w.querySelector('[role="alert"]')!.textContent).toContain("skript.pdf");
    expect(knopf(w, "Gelesen").disabled).toBe(false);
  });
});

describe("the table of a subject", () => {
  it("lists every section with ticks and marks the next one", async () => {
    const w = await zeige(<LeseplanListe plan={plan()} onThema={() => {}} onGeaendert={() => {}} />);
    const zeilen = [...w.querySelectorAll('[data-testid="lese-abschnitt"]')];
    expect(zeilen).toHaveLength(3);
    expect(zeilen[1].classList.contains("lese-naechster")).toBe(true);
    expect(zeilen[2].textContent).toContain("optional");
    const haken = [...w.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(haken.map((h) => h.checked)).toEqual([true, false, false]);
  });

  it("ticks, takes back, opens and leads to the topic", async () => {
    const geaendert = vi.fn();
    const thema = vi.fn();
    const w = await zeige(<LeseplanListe plan={plan()} onThema={thema} onGeaendert={geaendert} />);
    const haken = [...w.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    await act(async () => haken[1].click());
    expect(api.abschnittAbhaken).toHaveBeenCalledWith("F1", "2", true);
    await act(async () => haken[0].click());
    expect(api.abschnittAbhaken).toHaveBeenCalledWith("F1", "1", false);
    expect(geaendert).toHaveBeenCalledTimes(2);

    await act(async () => knopf(w, "Abschnitt 2").click());
    expect(api.abschnittOeffnen).toHaveBeenCalledWith("F1", "2");
    await act(async () => knopf(w, "Linsen").click());
    expect(thema).toHaveBeenCalledWith("T1");
  });

  it("names what it could not read", async () => {
    const w = await zeige(
      <LeseplanListe plan={plan({ kaputt: ["Abschnitt 4: `nr` fehlt"] })} onThema={() => {}} onGeaendert={() => {}} />,
    );
    expect(w.textContent).toContain("Abschnitt 4: `nr` fehlt");
  });

  it("hides the filter bar when the plan has no sections", async () => {
    const w = await zeige(
      <LeseplanListe
        plan={plan({ abschnitte: [], naechster: null, offen: 0, offen_optional: 0, gelesen: 0, minuten_offen: 0 })}
        onThema={() => {}}
        onGeaendert={() => {}}
      />,
    );
    expect(w.querySelector('[data-testid="leseplan-filter"]')).toBeNull();
  });

  it("filters by status pills with live counts and shows Pflicht only when optional sections exist", async () => {
    const w = await zeige(<LeseplanListe plan={plan()} onThema={() => {}} onGeaendert={() => {}} />);
    const alle = w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-alle"]')!;
    const offen = w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-offen"]')!;
    const gelesen = w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-gelesen"]')!;
    const pflicht = w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-pflicht"]')!;

    expect(alle.getAttribute("aria-pressed")).toBe("true");
    expect(alle.textContent).toContain("3");
    expect(offen.textContent).toContain("2");
    expect(gelesen.textContent).toContain("1");
    expect(pflicht.textContent).toContain("2");

    await act(async () => offen.click());
    expect(offen.getAttribute("aria-pressed")).toBe("true");
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(2);

    await act(async () => gelesen.click());
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(1);
    expect(w.querySelector('[data-testid="lese-abschnitt"]')!.textContent).toContain("Abschnitt 1");

    await act(async () => pflicht.click());
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(2);
    expect(w.textContent).not.toContain("Abschnitt 3");

    const ohneOptional = await zeige(
      <LeseplanListe
        plan={plan({ abschnitte: [abschnitt("1", { gelesen: true }), abschnitt("2")] })}
        onThema={() => {}}
        onGeaendert={() => {}}
      />,
    );
    expect(ohneOptional.querySelector('[data-testid="leseplan-filter-pflicht"]')).toBeNull();
  });

  it("filters live across title, source, and topics ignoring case and whitespace", async () => {
    const w = await zeige(<LeseplanListe plan={plan()} onThema={() => {}} onGeaendert={() => {}} />);
    const suche = w.querySelector<HTMLInputElement>('[data-testid="leseplan-suche"]')!;

    const tippe = async (wert: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(suche, wert);
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    await tippe("  vorlesung 3 ");
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(1);
    expect(w.querySelector('[data-testid="lese-abschnitt"]')!.textContent).toContain("Abschnitt 2");

    await tippe("LINSEN");
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(1);
    expect(w.querySelector('[data-testid="leseplan-filter-alle"]')!.textContent).toContain("1");
    expect(w.querySelector('[data-testid="leseplan-filter-offen"]')!.textContent).toContain("1");
    expect(w.querySelector('[data-testid="leseplan-filter-gelesen"]')!.textContent).toContain("0");

    await tippe("abschnitt 3");
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(1);
    expect(w.querySelector('[data-testid="lese-abschnitt"]')!.textContent).toContain("Abschnitt 3");
  });

  it.each([
    ["title", "dampfung", "1"],
    ["title, typed with umlaut", "Dämpfung", "1"],
    ["title, typed decomposed", "Dämpfung".normalize("NFD"), "1"],
    ["source", "ubung", "2"],
    ["source, typed with umlaut", "Übung", "2"],
    ["topic", "warme", "3"],
    ["topic stored decomposed, typed with umlaut", "Wärme", "3"],
  ])("finds umlauts in the %s: %s", async (_wo, wert, nr) => {
    const w = await zeige(
      <LeseplanListe
        plan={plan({
          abschnitte: [
            abschnitt("1", { titel: "Dämpfung" }),
            abschnitt("2", { quelle: "Übung 3" }),
            abschnitt("3", { themen: [{ id: "T1", titel: "Wärmeleitung".normalize("NFD") }] }),
          ],
        })}
        onThema={() => {}}
        onGeaendert={() => {}}
      />,
    );
    const suche = w.querySelector<HTMLInputElement>('[data-testid="leseplan-suche"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(suche, wert);
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const zeilen = [...w.querySelectorAll('[data-testid="lese-abschnitt"]')];
    expect(zeilen.map((z) => z.querySelector(".nr")!.textContent)).toEqual([nr]);
  });

  it("combines status and search, clears via Esc and button, and resets from the empty state", async () => {
    const elternEsc = vi.fn();
    const w = await zeige(
      <div onKeyDown={(e) => e.key === "Escape" && elternEsc()}>
        <LeseplanListe plan={plan()} onThema={() => {}} onGeaendert={() => {}} />
      </div>,
    );
    const suche = w.querySelector<HTMLInputElement>('[data-testid="leseplan-suche"]')!;
    const gelesen = w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-gelesen"]')!;

    // Escape on empty search bubbles to parent.
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(elternEsc).toHaveBeenCalledTimes(1);

    const tippe = async (wert: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(suche, wert);
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    // Escape with text clears search without bubbling.
    await tippe("Linsen");
    expect(w.querySelector('[data-testid="leseplan-suche-leeren"]')).not.toBeNull();
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(suche.value).toBe("");
    expect(elternEsc).toHaveBeenCalledTimes(1);
    expect(w.querySelector('[data-testid="leseplan-suche-leeren"]')).toBeNull();

    // Clear button resets search.
    await tippe("Vorlesung");
    await act(async () => w.querySelector<HTMLButtonElement>('[data-testid="leseplan-suche-leeren"]')!.click());
    expect(suche.value).toBe("");

    // Combined filter with 0 hits shows empty state and 1-click reset.
    await act(async () => gelesen.click());
    await tippe("Linsen");
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(0);
    expect(w.querySelector('[data-testid="leseplan-filter-leer"]')).not.toBeNull();

    await act(async () => w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-reset"]')!.click());
    expect(suche.value).toBe("");
    expect(w.querySelector('[data-testid="leseplan-filter-alle"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(3);
  });

  it("resets filters on plan switch and falls back from Pflicht when no optional sections remain", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const w = document.createElement("div");
    document.body.appendChild(w);
    const root = createRoot(w);
    const renderPlan = async (p: Leseplan) => {
      await act(async () =>
        root.render(
          <NavigationKontext.Provider value={navigation}>
            <LeseplanListe plan={p} onThema={() => {}} onGeaendert={() => {}} />
          </NavigationKontext.Provider>,
        ),
      );
    };

    await renderPlan(plan());
    await act(async () => w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-pflicht"]')!.click());
    const suche = w.querySelector<HTMLInputElement>('[data-testid="leseplan-suche"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(suche, "Abschnitt 1");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(1);

    // Same plan loses all optional sections: Pflicht falls back to Alle.
    await renderPlan(plan({ abschnitte: [abschnitt("1", { gelesen: true }), abschnitt("2")] }));
    expect(w.querySelector('[data-testid="leseplan-filter-pflicht"]')).toBeNull();
    expect(w.querySelector('[data-testid="leseplan-filter-alle"]')!.getAttribute("aria-pressed")).toBe("true");

    // Switching to another subject resets both filter and search.
    await act(async () => w.querySelector<HTMLButtonElement>('[data-testid="leseplan-filter-gelesen"]')!.click());
    await renderPlan(plan({ fach: "F2", titel: "Mechanik" }));
    expect(w.querySelector<HTMLInputElement>('[data-testid="leseplan-suche"]')!.value).toBe("");
    expect(w.querySelector('[data-testid="leseplan-filter-alle"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(w.querySelectorAll('[data-testid="lese-abschnitt"]')).toHaveLength(3);
  });
});
