// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { VorlesungAnsicht } from "../../../typen/VorlesungAnsicht";
import type { VorlesungZeile } from "../../../typen/VorlesungZeile";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { Spieler } from "../vorlesung/stelle";
import * as api from "../api";
import { AUFARBEITEN_FRAGE, SUCH_DEBOUNCE_MS, Vorlesungen } from "./Vorlesungen";

const z = vi.hoisted(() => ({
  ton: true,
  geloescht: [] as string[],
  tonGeloescht: 0,
}));

const zeile = (ton: boolean): VorlesungZeile => ({
  id: "V1",
  titel: "VO 03 · 14.10.",
  nummer: 3,
  datum: "2026-10-14",
  dauer: 3600,
  text: true,
  ton,
  marker_offen: 1,
});

const ansicht = (ton: boolean): VorlesungAnsicht => ({
  zeile: zeile(ton),
  abschnitte: [
    {
      nr: 1,
      sekunde: 0,
      titel: "Einstieg",
      stuecke: [{ sekunde: 0, text: "Heute dünne Linsen." }],
      marker: [
        {
          id: "M1",
          was: "nicht_verstanden",
          sekunde: 500,
          text: "Warum achsennah?",
          erledigt: false,
        },
      ],
    },
    {
      nr: 2,
      sekunde: 1200,
      titel: "Abschnitt 2",
      stuecke: [{ sekunde: 1300, text: "Die Linsengleichung." }],
      marker: [],
    },
  ],
});

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => `asset://${p}`,
  invoke: vi.fn(),
}));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  vorlesungenListe: vi.fn(async () => [zeile(z.ton)]),
  vorlesungAnsicht: vi.fn(async () => ansicht(z.ton)),
  vorlesungSuche: vi.fn(async (_id: string, t: string) =>
    t ? [{ sekunde: 1300, abschnitt: 2, auszug: "Die Linsengleichung." }] : [],
  ),
  vorlesungStelle: vi.fn(async (_id: string, s: number) =>
    z.ton
      ? { pfad: "/ton/V1.flac", von: Math.max(0, s - 30), bis: s + 60 }
      : null,
  ),
  vorlesungLoeschen: vi.fn(async (id: string) => void z.geloescht.push(id)),
  vorlesungMarkerSetzen: vi.fn(async () => {}),
  vorlesungTonLoeschen: vi.fn(async () => {
    z.tonGeloescht += 1;
    z.ton = false;
    return true;
  }),
  vorlesungGliedern: vi.fn(async () => ({
    abschnitte: [],
    kandidaten: [],
    ausweichen: null,
    kosten_usd: 0,
  })),
}));

let wurzel: HTMLDivElement;
let root: Root;
const abspiel: { url: string; zeit: number }[] = [];

const spieler = (url: string): Spieler => {
  const s = {
    src: url,
    currentTime: 0,
    play: () => {
      abspiel.push({ url, zeit: s.currentTime });
      return Promise.resolve();
    },
    pause: () => {},
    addEventListener: () => {},
  };
  return s;
};

beforeAll(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
});

const zeige = async (ton = true) => {
  z.ton = ton;
  abspiel.length = 0;
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  await act(async () =>
    root.render(<Vorlesungen fachId="F1" spieler={spieler} />),
  );
  await act(async () => {});
  await act(async () =>
    (wurzel.querySelector(".vorlesungen-zeile") as HTMLElement).click(),
  );
  await act(async () => {});
};

const knopf = (text: string) =>
  [...wurzel.querySelectorAll("button")].find((b) =>
    b.textContent?.includes(text),
  ) as HTMLButtonElement | undefined;

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  wurzel.remove();
  vi.restoreAllMocks();
});

const tippe = (feld: HTMLInputElement, wert: string) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("VL6: Vorlesungen", () => {
  it("shows the text in sections with the minute and the marker where it was set", async () => {
    await zeige();
    const titel = [...wurzel.querySelectorAll("h4")].map((h) => h.textContent);
    expect(titel[0]).toContain("1. Einstieg");
    expect(titel[1]).toContain("ab 0:20:00");
    expect(wurzel.querySelector(".vorlesungen-marker")!.textContent).toContain(
      "nicht verstanden bei 0:08:20: Warum achsennah?",
    );
    expect(wurzel.textContent).toContain("Die Linsengleichung.");
  });

  it("plays the place from thirty seconds before, as the core says, and only while the sound is there", async () => {
    await zeige();
    await act(async () => knopf("Stelle anhören")!.click());
    expect(abspiel).toEqual([{ url: "asset:///ton/V1.flac", zeit: 470 }]);
    act(() => root.unmount());
    wurzel.remove();
    await zeige(false);
    expect(knopf("Stelle anhören")!.disabled).toBe(true);
    expect(wurzel.textContent).toContain(
      "Der Ton ist gelöscht, der Text bleibt.",
    );
    expect(knopf("Ton jetzt löschen")).toBeUndefined();
  });

  it("searches the text and plays a hit", async () => {
    await zeige();
    vi.useFakeTimers();
    const feld = wurzel.querySelector("input[type=search]") as HTMLInputElement;
    await act(async () => tippe(feld, "linsen"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS);
    });
    const treffer = wurzel.querySelector(
      "[aria-label=Treffer] button",
    ) as HTMLButtonElement;
    expect(treffer.textContent).toBe("0:21:40");
    await act(async () => treffer.click());
    expect(abspiel[0].zeit).toBe(1270);
  });

  it("asks the tutor to work the lecture through", async () => {
    await zeige();
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    await act(async () => knopf("Mit dem Tutor aufarbeiten")!.click());
    expect(frage.mock.calls[0][0]).toBe(AUFARBEITEN_FRAGE("VO 03 · 14.10."));
    expect(frage.mock.calls[0][1]).toMatchObject({ fach: "F1" });
  });

  it("deletes the sound at once, the lecture only after a second click", async () => {
    await zeige();
    z.geloescht.length = 0;
    await act(async () => knopf("Ton jetzt löschen")!.click());
    expect(z.tonGeloescht).toBe(1);
    await act(async () => knopf("Vorlesung löschen")!.click());
    expect(z.geloescht).toEqual([]);
    await act(async () => knopf("Wirklich löschen")!.click());
    expect(z.geloescht).toEqual(["V1"]);
  });

  it("sets a marker at the place of a piece of text, of the kind and with the words he gave (VL8)", async () => {
    await zeige();
    const stelle = [...wurzel.querySelectorAll("button")].filter((b) =>
      b.textContent?.includes("Marker hier"),
    );
    // One button for every piece of text; the second belongs to „Die Linsengleichung.“ at 1300 s.
    expect(stelle).toHaveLength(2);
    await act(async () => stelle[1].click());
    const art = wurzel.querySelector<HTMLSelectElement>("select[aria-label='Art des Markers']")!;
    const text = wurzel.querySelector<HTMLInputElement>("input[aria-label='Text des Markers']")!;
    await act(async () => {
      const setze = (el: HTMLElement, wert: string, proto: object) => {
        Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, wert);
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
      };
      setze(art, "spaeter_pruefen", HTMLSelectElement.prototype);
      setze(text, "Gilt das auch dick?", HTMLInputElement.prototype);
    });
    await act(async () => knopf("Marker setzen")!.click());
    expect(api.vorlesungMarkerSetzen).toHaveBeenCalledWith("V1", "spaeter_pruefen", 1300, "Gilt das auch dick?");
    expect(wurzel.textContent).toContain("später prüfen bei 0:21:40 gesetzt.");
    // The form is gone again and the page was read anew, so the marker shows where it belongs.
    expect(wurzel.querySelector("select[aria-label='Art des Markers']")).toBeNull();
    expect(api.vorlesungAnsicht).toHaveBeenCalledTimes(2);
  });

  it("ignores stale search results and reports audio deletion errors", async () => {
    await zeige();
    vi.useFakeTimers();
    let resolveAlt!: (v: { sekunde: number; abschnitt: number; auszug: string }[]) => void;
    vi.mocked(api.vorlesungSuche)
      .mockImplementationOnce(() => new Promise((r) => (resolveAlt = r)))
      .mockResolvedValueOnce([]);
    const feld = wurzel.querySelector("input[type=search]") as HTMLInputElement;
    await act(async () => tippe(feld, "alt"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS);
    });
    await act(async () => tippe(feld, ""));
    await act(async () => resolveAlt([{ sekunde: 100, abschnitt: 1, auszug: "veraltet" }]));
    expect(wurzel.querySelector("[aria-label=Treffer]")).toBeNull();

    vi.useRealTimers();
    vi.mocked(api.vorlesungTonLoeschen).mockRejectedValueOnce("Datei gesperrt");
    await act(async () => knopf("Ton jetzt löschen")!.click());
    expect(wurzel.querySelector("[role=alert]")?.textContent).toContain("Datei gesperrt");
  });

  it("debounces rapid search typing, discards out-of-order responses, and cleans up on clear/unmount (#2642)", async () => {
    await zeige();
    vi.useFakeTimers();
    vi.mocked(api.vorlesungSuche).mockClear();
    const feld = wurzel.querySelector("input[type=search]") as HTMLInputElement;

    // Rapid typing coalesces into a single IPC search call after the debounce window.
    await act(async () => tippe(feld, "l"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS - 30);
    });
    await act(async () => tippe(feld, "li"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS - 30);
    });
    await act(async () => tippe(feld, "linsen"));
    expect(api.vorlesungSuche).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS);
    });
    expect(api.vorlesungSuche).toHaveBeenCalledTimes(1);
    expect(api.vorlesungSuche).toHaveBeenCalledWith("V1", "linsen");

    // Out-of-order responses: slow older query must NOT overwrite faster newer query.
    let resolveSlow!: (v: { sekunde: number; abschnitt: number; auszug: string }[]) => void;
    let resolveFast!: (v: { sekunde: number; abschnitt: number; auszug: string }[]) => void;
    vi.mocked(api.vorlesungSuche)
      .mockImplementationOnce(() => new Promise((r) => (resolveSlow = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveFast = r)));

    await act(async () => tippe(feld, "langsam"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS);
    });
    await act(async () => tippe(feld, "schnell"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS);
    });

    // Newer query resolves first.
    await act(async () => {
      resolveFast([{ sekunde: 600, abschnitt: 2, auszug: "Aktueller Treffer" }]);
    });
    expect(wurzel.querySelector("[aria-label=Treffer]")?.textContent).toContain("Aktueller Treffer");

    // Older slower query resolves later and must be discarded.
    await act(async () => {
      resolveSlow([{ sekunde: 120, abschnitt: 1, auszug: "Veralteter Treffer" }]);
    });
    expect(wurzel.querySelector("[aria-label=Treffer]")?.textContent).toContain("Aktueller Treffer");
    expect(wurzel.querySelector("[aria-label=Treffer]")?.textContent).not.toContain("Veralteter Treffer");

    // Clearing before debounce expires cancels the pending search and clears hits immediately.
    vi.mocked(api.vorlesungSuche).mockClear();
    await act(async () => tippe(feld, "abgebrochen"));
    await act(async () => tippe(feld, ""));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS * 2);
    });
    expect(api.vorlesungSuche).not.toHaveBeenCalled();
    expect(wurzel.querySelector("[aria-label=Treffer]")).toBeNull();

    // Unmounting before debounce expires cancels the pending timer cleanly.
    await act(async () => tippe(feld, "unmount"));
    act(() => root.unmount());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SUCH_DEBOUNCE_MS * 2);
    });
    expect(api.vorlesungSuche).not.toHaveBeenCalled();
  });

  it("highlights live matches, counts 1 / N, wraps around with buttons and Enter/Shift+Enter, and scrolls active mark into view", async () => {
    await zeige();
    const scrollSpy = vi.fn();
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollSpy;
    try {
      const feld = wurzel.querySelector("input[type=search]") as HTMLInputElement;
      await act(async () => tippe(feld, "linsen"));

      const stand = () => wurzel.querySelector('[data-testid="vorlesung-suche-stand"]')?.textContent;
      const marks = () => [...wurzel.querySelectorAll("mark.vl-fund")];
      expect(stand()).toBe("1 / 2");
      expect(marks()).toHaveLength(2);
      expect(marks().map((m) => m.textContent)).toEqual(["Linsen", "Linsen"]);
      expect(marks()[0].getAttribute("data-aktiv")).toBe("true");
      expect(marks()[1].getAttribute("data-aktiv")).toBeNull();
      expect(scrollSpy).toHaveBeenCalledWith({ block: "nearest" });

      // Next button -> 2 / 2, then wrap around -> 1 / 2.
      const vor = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Nächster Treffer"]')!;
      const zurueck = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Vorheriger Treffer"]')!;
      await act(async () => vor.click());
      expect(stand()).toBe("2 / 2");
      expect(marks()[1].getAttribute("data-aktiv")).toBe("true");

      await act(async () => vor.click());
      expect(stand()).toBe("1 / 2");
      expect(marks()[0].getAttribute("data-aktiv")).toBe("true");

      // Prev button wraps backward to 2 / 2.
      await act(async () => zurueck.click());
      expect(stand()).toBe("2 / 2");
      expect(marks()[1].getAttribute("data-aktiv")).toBe("true");

      // Enter / Shift+Enter in search input navigates cyclically as well.
      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(stand()).toBe("1 / 2");
      await act(async () => {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true }));
      });
      expect(stand()).toBe("2 / 2");
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
    }
  });

  it("shows 0 Treffer, handles special regex characters literally, and clears via Esc and ×", async () => {
    await zeige();
    const feld = wurzel.querySelector("input[type=search]") as HTMLInputElement;

    // 0 Treffer
    await act(async () => tippe(feld, "unauffindbar"));
    expect(wurzel.querySelector('[data-testid="vorlesung-suche-stand"]')?.textContent).toBe("0 Treffer");
    expect(wurzel.querySelectorAll("mark.vl-fund")).toHaveLength(0);

    // Clear with Esc
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(feld.value).toBe("");
    expect(wurzel.querySelector('[data-testid="vorlesung-suche-stand"]')).toBeNull();

    // Regex special character '?' matches literally in marker text "Warum achsennah?"
    await act(async () => tippe(feld, "achsennah?"));
    expect(wurzel.querySelector('[data-testid="vorlesung-suche-stand"]')?.textContent).toBe("1 / 1");
    expect(wurzel.querySelector("mark.vl-fund")?.textContent).toBe("achsennah?");

    // Clear with × button
    const leeren = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Suche leeren"]')!;
    await act(async () => leeren.click());
    expect(feld.value).toBe("");
    expect(wurzel.querySelectorAll("mark.vl-fund")).toHaveLength(0);
  });
});

describe("Vorlesungen: Suche und Filter der Liste", () => {
  const LISTE: VorlesungZeile[] = [
    { ...zeile(true), id: "V1", titel: "VO 03 · Dünne Linsen", marker_offen: 2 },
    { ...zeile(true), id: "V2", titel: "VO 04 · Beugung", marker_offen: 0 },
    { ...zeile(true), id: "V3", titel: "VO 05 · Dicke Linsen", marker_offen: 0, text: false },
  ];
  const liefere = (l: VorlesungZeile[]) => vi.mocked(api.vorlesungenListe).mockResolvedValue(l);
  const zeichne = async (l: VorlesungZeile[]) => {
    liefere(l);
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root.render(<Vorlesungen fachId="F1" spieler={spieler} />));
  };
  const titel = () => [...wurzel.querySelectorAll(".vorlesungen-zeile strong")].map((e) => e.textContent!.slice(0, 5));
  const feld = () => wurzel.querySelector<HTMLInputElement>("[aria-label='Vorlesungen durchsuchen']")!;
  const suche = (wert: string) => act(async () => tippe(feld(), wert));
  const klick = (text: string) => act(async () => knopf(text)!.click());
  const pillen = () => [...wurzel.querySelectorAll("[role=group] button")];
  const gedrueckt = () => pillen().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
  const leer = () => wurzel.querySelector("[data-testid=vorlesungen-filter-leer] p")?.textContent;

  afterEach(() => {
    vi.mocked(api.vorlesungenListe).mockImplementation(async () => [zeile(z.ton)]);
  });

  it("shows no filter bar without lectures", async () => {
    await zeichne([]);
    expect(feld()).toBeNull();
    expect(wurzel.textContent).toBe("Noch keine Vorlesung aufgenommen.");
  });

  it("searches the title, umlauts and word order aside, and the counts follow", async () => {
    await zeichne(LISTE);
    expect(pillen().map((b) => b.textContent)).toEqual(["Alle3", "Offene Marker1", "Mit Text2"]);
    expect(pillen().map((b) => b.getAttribute("data-testid"))).toEqual([
      "vorlesungen-filter-alle",
      "vorlesungen-filter-marker",
      "vorlesungen-filter-text",
    ]);
    await suche("LINSEN dunne");
    expect(titel()).toEqual(["VO 03"]);
    await suche("linsen");
    expect(titel()).toEqual(["VO 03", "VO 05"]);
    expect(pillen().map((b) => b.textContent)).toEqual(["Alle2", "Offene Marker1", "Mit Text1"]);
  });

  it("filters by open markers and by text", async () => {
    await zeichne(LISTE);
    expect(gedrueckt()).toEqual(["Alle3"]);
    await klick("Offene Marker");
    expect(titel()).toEqual(["VO 03"]);
    await klick("Mit Text");
    expect(titel()).toEqual(["VO 03", "VO 04"]);
    expect(gedrueckt()).toEqual(["Mit Text2"]);
  });

  it("says what found nothing and resets both, focus in the search field", async () => {
    await zeichne(LISTE);
    await klick("Offene Marker");
    await suche(" beugung ");
    expect(titel()).toEqual([]);
    expect(leer()).toBe("Keine Vorlesungen für „beugung“ unter „Offene Marker“.");
    await klick("Filter zurücksetzen");
    expect(titel()).toHaveLength(3);
    expect(feld().value).toBe("");
    expect(gedrueckt()).toEqual(["Alle3"]);
    expect(document.activeElement).toBe(feld());
  });

  it("clears with × and with Esc, and lets Esc through when the field is empty", async () => {
    await zeichne(LISTE);
    const aussen = vi.fn();
    window.addEventListener("keydown", aussen);
    const esc = () =>
      act(async () => void feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await suche("beugung");
    await esc();
    expect(feld().value).toBe("");
    expect(aussen).not.toHaveBeenCalled();
    await esc();
    expect(aussen).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", aussen);

    await suche("beugung");
    await klick("×");
    expect(titel()).toHaveLength(3);
    expect(document.activeElement).toBe(feld());
    expect(knopf("×")).toBeUndefined();
  });

  it("keeps search and filter over a visit to a lecture, with a way out when its last marker went", async () => {
    await zeichne(LISTE);
    await suche("linsen");
    await klick("Offene Marker");
    await klick("VO 03");
    expect(feld()).toBeNull();
    liefere(LISTE.map((v) => ({ ...v, marker_offen: 0 })));
    await klick("Zurück");
    expect(feld().value).toBe("linsen");
    expect(gedrueckt()).toEqual(["Offene Marker0"]);
    expect(leer()).toBe("Keine Vorlesungen für „linsen“ unter „Offene Marker“.");
    await klick("Filter zurücksetzen");
    expect(titel()).toHaveLength(3);
  });

  it("shows the error and a Zurück button when loading a lecture fails, keeping search and filter", async () => {
    vi.mocked(api.vorlesungAnsicht).mockRejectedValueOnce("Diese Vorlesung gibt es nicht.");
    await zeichne(LISTE);
    await suche("linsen");
    await klick("Offene Marker");
    await klick("VO 03");
    expect(wurzel.querySelector("[role=alert]")?.textContent).toContain("Diese Vorlesung gibt es nicht.");
    expect(knopf("Zurück")).toBeDefined();
    await klick("Zurück");
    expect(feld().value).toBe("linsen");
    expect(gedrueckt()).toEqual(["Offene Marker1"]);
    expect(titel()).toEqual(["VO 03"]);
  });
});
