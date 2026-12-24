// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile, Uebersicht } from "../api";
import type { BuehnenBefehl } from "../buehne/api";
import { nimmLokal } from "../buehne/lokal";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import type { LektionKurz } from "../lernen/typen";
import { Ablage } from "./Ablage";
import type { AblageApi } from "./api";
import type { FachDaten, Ziel } from "./regal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const leer = { c: 0, h: 0, a_vorlaeufig: 0, a: 0, offen: 1 };
const fach = (id: string, themen: FachZeile["themen"]): FachZeile => ({ id, titel: `Fach ${id}`, kurz: id, datum: null, tage_bis: null, themen });
const T1 = { id: "T1", titel: "Federpendel", kapitel: 1, kapitel_titel: "Schwingungen", nr: "1", verteilung: leer, stufe: null };
const lektion: LektionKurz = { id: "L1", titel: "Federpendel", fach: "F", thema: "T1", dauer_min: 15, stufe: "C", begonnen: false, abgeschlossen: false, zuletzt: null };
const voll: FachDaten = {
  lektionen: [lektion],
  anschauen: [
    {
      thema: "T1",
      eintraege: [
        { art: "tafel", ziel: "TA", titel: "Tafel mit Thema", datum: null, kaputt: null },
        { art: "applet", ziel: "test-feder", titel: "Federpendel", datum: null, kaputt: null },
      ],
    },
  ],
  plan: {
    fach: "F",
    titel: "Skript",
    naechster: null,
    offen: 1,
    offen_optional: 0,
    gelesen: 0,
    minuten_offen: 0,
    kaputt: [],
    abschnitte: [{ nr: "1", titel: "Pendel", art: "lesen", quelle: null, seiten: "3", link: "skript.pdf#page=3", minuten: null, themen: [{ id: "T1", titel: "Federpendel" }], optional: false, gelesen: false, am: null }],
  },
  blaetter: [],
  pruefungen: [{ id: "P2", titel: "Prüfung Jänner", datum: null, art: "pruefung", dauer_min: 90, max: 20, unberuehrt: true, teilaufgaben: null }],
};

let root: Root;
let ziel: HTMLDivElement;
const geheZu = vi.fn();
let befehle: Ziel[] = [];
let befehlFehler: string | null = null;

function api(uebersicht: Uebersicht, daten: FachDaten): AblageApi {
  return {
    uebersicht: async () => uebersicht,
    fach: async () => ({ ...daten, fehler: [] }),
    befehl: async (z) => {
      befehle.push(z);
      if (befehlFehler) throw befehlFehler;
      return { art: z.art === "pdf" ? "link" : z.art, titel: z.titel } as unknown as BuehnenBefehl;
    },
  };
}

/** Shows the Ablage at the topic T1 (it remembers the last place across mounts, as in the app). */
async function zeige(u: Uebersicht, d: FachDaten = voll) {
  const nav = { geheZu } as unknown as Navigation;
  await act(async () => {
    root.render(
      <NavigationKontext.Provider value={nav}>
        <Ablage api={api(u, d)} />
      </NavigationKontext.Provider>,
    );
  });
  await act(async () => {});
  const t1 = [...ziel.querySelectorAll<HTMLButtonElement>(".ablage-spalte button.pf")].find((b) => b.textContent?.includes("Federpendel"));
  if (t1) await act(async () => t1.click());
}

const knopf = (text: string) => [...ziel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith(text));
const fachNamen = () => [...ziel.querySelectorAll(".ablage-fach h2")].map((h) => h.textContent);
async function taste(key: string, el: Element = document.body) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  ziel = document.createElement("div");
  document.body.appendChild(ziel);
  root = createRoot(ziel);
  geheZu.mockClear();
  befehle = [];
  befehlFehler = null;
  nimmLokal();
});
afterEach(() => {
  act(() => root.unmount());
  ziel.remove();
});

describe("Ablage", () => {
  it("shows the topic with its ladder and the four compartments in their fixed order", async () => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    expect(ziel.querySelector("h1")?.textContent).toBe("1.1 Federpendel");
    expect([...ziel.querySelectorAll(".ablage-leiter li")].map((l) => l.getAttribute("aria-label"))).toEqual([
      "erklärt: noch keine Daten",
      "gefragt: noch keine Daten",
      "selbst erklärt: noch keine Daten",
      "gerechnet: noch keine Daten",
    ]);
    expect(fachNamen()).toEqual(["Lernpfade1", "Tafeln1", "Applets1", "Unterlagen1"]);
  });

  it("keeps the four compartments in place on the whole subject, empty ones say so", async () => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    await act(async () => knopf("Ganzes Fach")!.click());
    expect(ziel.querySelector("h1")?.textContent).toBe("Ganzes Fach");
    expect(ziel.querySelector(".ablage-leiter")).toBeNull();
    expect(fachNamen()).toEqual(["Lernpfade", "Tafeln", "Applets", "Unterlagen2"]);
    expect([...ziel.querySelectorAll(".ablage-fach > p")].map((p) => p.textContent)).toEqual(["Noch nichts.", "Noch nichts.", "Noch nichts."]);
    // The exam held back for the mock exam: name and word, nothing to open.
    await act(async () => knopf("Prüfung Jänner")!.click());
    expect(knopf("Im Tutor öffnen")).toBeUndefined();
    expect(ziel.querySelector(".ablage-taten")?.textContent).toBe("Hier gibt es nichts zu öffnen.");
  });

  it.each([
    ["lektion", 0, "Federpendel", "L1"],
    ["tafel", 1, "Tafel mit Thema", "TA"],
    ["applet", 2, "Federpendel", "test-feder"],
    ["pdf", 3, "1 Pendel", "skript.pdf#page=3"],
  ] as const)("opens a %s in the tutor with T", async (art, i, titel, wert) => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    const fachTeil = ziel.querySelectorAll(".ablage-fach")[i];
    const ding = [...fachTeil.querySelectorAll<HTMLButtonElement>("button.pf")].find((b) => b.querySelector("b")?.textContent === titel)!;
    await act(async () => ding.click());
    expect(ding.getAttribute("aria-current")).toBe("true");
    expect(knopf("Im Tutor öffnen")?.className).toBe("primaer");
    await taste("t");
    expect(befehle).toEqual([expect.objectContaining({ art, ziel: wert })]);
    expect(nimmLokal()).toEqual(expect.objectContaining({ art: art === "pdf" ? "link" : art }));
    expect(geheZu).toHaveBeenCalledWith("tutor");
  });

  it("says at the thing why it did not open, and stays", async () => {
    befehlFehler = "Diese Lektion gehört zu einer zurückgehaltenen Prüfung und bleibt verdeckt.";
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    await act(async () => ziel.querySelector<HTMLButtonElement>(".ablage-fach button.pf")!.click());
    await act(async () => knopf("Im Tutor öffnen")!.click());
    expect(ziel.querySelector(".ablage-taten [role=alert]")?.textContent).toBe(befehlFehler);
    expect(geheZu).not.toHaveBeenCalled();
    expect(nimmLokal()).toBeNull();
  });

  it("walks a list with the arrow keys", async () => {
    await zeige({ faecher: [fach("F", [T1, { ...T1, id: "T2", titel: "Fadenpendel", nr: "2" }])], kaputt: [] });
    const [ganz, erstes, zweites] = ziel.querySelectorAll<HTMLButtonElement>(".ablage-spalte button.pf");
    ganz.focus();
    await taste("ArrowDown", ganz);
    expect(document.activeElement).toBe(erstes);
    await taste("ArrowDown", erstes);
    expect(document.activeElement).toBe(zweites);
    await taste("ArrowUp", zweites);
    expect(document.activeElement).toBe(erstes);
  });

  it("leads to the tutor from an empty subject and to the subjects without one", async () => {
    await zeige({ faecher: [fach("F", [])], kaputt: [] }, { lektionen: [], anschauen: [], plan: null, blaetter: [], pruefungen: [] });
    expect(ziel.textContent).toContain("Hier liegt noch nichts.");
    await act(async () => knopf("Zum Tutor")!.click());
    expect(geheZu).toHaveBeenCalledWith("tutor");
    await zeige({ faecher: [], kaputt: [] });
    await act(async () => knopf("Zu den Fächern")!.click());
    expect(geheZu).toHaveBeenCalledWith("faecher");
  });

  it("toggles the column with U and comes back to the same place", async () => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    await act(async () => knopf("Ganzes Fach")!.click());
    const ablage = ziel.querySelector(".ablage")!;
    await taste("u");
    expect(ablage.getAttribute("data-spalte")).toBe("zu");
    await taste("u");
    expect(ablage.getAttribute("data-spalte")).toBe("auf");
    act(() => root.unmount());
    root = createRoot(ziel);
    await act(async () => {
      root.render(<Ablage api={api({ faecher: [fach("F", [T1])], kaputt: [] }, voll)} />);
    });
    expect(ziel.querySelector("h1")?.textContent).toBe("Ganzes Fach");
  });

  it("ignores stale out-of-order api.fach responses when switching subjects quickly", async () => {
    const leerDaten: FachDaten = { lektionen: [], anschauen: [], plan: null, blaetter: [], pruefungen: [] };
    const bDaten: FachDaten = {
      ...leerDaten,
      lektionen: [{ ...lektion, id: "LB", titel: "Optik-Lektion", fach: "B", thema: "TB" }],
    };
    const aDaten: FachDaten = {
      ...leerDaten,
      lektionen: [{ ...lektion, id: "LA", titel: "Veraltete A-Lektion", fach: "A", thema: "TB" }],
    };
    const resolver = new Map<string, (d: FachDaten & { fehler: string[] }) => void>();
    const customApi: AblageApi = {
      uebersicht: async () => ({
        faecher: [fach("A", [{ ...T1, id: "TA", titel: "Thema A" }]), fach("B", [{ ...T1, id: "TB", titel: "Thema B" }])],
        kaputt: [],
      }),
      fach: (id) =>
        new Promise((res) => {
          resolver.set(id, res);
        }),
      befehl: async () => ({ art: "lektion", titel: "" }) as unknown as BuehnenBefehl,
    };
    const nav = { geheZu } as unknown as Navigation;
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <Ablage api={customApi} />
        </NavigationKontext.Provider>,
      );
    });
    await act(async () => {});
    // Switch to B while A is still pending.
    await act(async () => knopf("B")!.click());
    // Resolve B first, then stale A out of order.
    await act(async () => {
      resolver.get("B")?.({ ...bDaten, fehler: [] });
    });
    expect(ziel.textContent).toContain("Optik-Lektion");
    await act(async () => {
      resolver.get("A")?.({ ...aDaten, fehler: [] });
    });
    expect(ziel.textContent).toContain("Optik-Lektion");
    expect(ziel.textContent).not.toContain("Veraltete A-Lektion");
  });

  it("ignores stale out-of-order api.uebersicht responses when api prop changes", async () => {
    let resolveAlt!: (u: Uebersicht) => void;
    let resolveNeu!: (u: Uebersicht) => void;
    const altApi: AblageApi = {
      uebersicht: () => new Promise((r) => { resolveAlt = r; }),
      fach: async () => ({ ...voll, fehler: [] }),
      befehl: async () => ({ art: "lektion", titel: "" }) as unknown as BuehnenBefehl,
    };
    const neuApi: AblageApi = {
      uebersicht: () => new Promise((r) => { resolveNeu = r; }),
      fach: async () => ({ ...voll, fehler: [] }),
      befehl: async () => ({ art: "lektion", titel: "" }) as unknown as BuehnenBefehl,
    };
    const nav = { geheZu } as unknown as Navigation;
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <Ablage api={altApi} />
        </NavigationKontext.Provider>,
      );
    });
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <Ablage api={neuApi} />
        </NavigationKontext.Provider>,
      );
    });
    await act(async () => {
      resolveNeu({ faecher: [fach("NEU", [{ ...T1, id: "TN", titel: "Neues Thema" }])], kaputt: [] });
    });
    expect(ziel.querySelector("h1")?.textContent).toContain("Neues Thema");
    await act(async () => {
      resolveAlt({ faecher: [fach("ALT", [{ ...T1, id: "TA", titel: "Altes Thema" }])], kaputt: [] });
    });
    expect(ziel.querySelector("h1")?.textContent).toContain("Neues Thema");
    expect(ziel.textContent).not.toContain("Altes Thema");
  });

  it("guards oeffne against double clicks and rapid T presses and resets busy state on error", async () => {
    let resolveBefehl!: (b: BuehnenBefehl) => void;
    let rejectBefehl!: (e: unknown) => void;
    let aufrufe = 0;
    const customApi: AblageApi = {
      uebersicht: async () => ({ faecher: [fach("F", [T1])], kaputt: [] }),
      fach: async () => ({ ...voll, fehler: [] }),
      befehl: () => {
        aufrufe += 1;
        return new Promise((res, rej) => {
          resolveBefehl = res;
          rejectBefehl = rej;
        });
      },
    };
    const nav = { geheZu } as unknown as Navigation;
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <Ablage api={customApi} />
        </NavigationKontext.Provider>,
      );
    });
    await act(async () => {});
    const t1 = [...ziel.querySelectorAll<HTMLButtonElement>(".ablage-spalte button.pf")].find((b) => b.textContent?.includes("Federpendel"));
    if (t1) await act(async () => t1.click());
    await act(async () => ziel.querySelector<HTMLButtonElement>(".ablage-fach button.pf")!.click());

    const openBtn = knopf("Im Tutor öffnen")!;
    await act(async () => {
      openBtn.click();
      openBtn.click();
    });
    await taste("t");
    expect(aufrufe).toBe(1);
    expect(knopf("Im Tutor öffnen")?.disabled).toBe(true);

    // Reject first attempt: busy state must reset so a retry succeeds.
    await act(async () => {
      rejectBefehl("Fehlgeschlagen");
    });
    expect(knopf("Im Tutor öffnen")?.disabled).toBe(false);
    expect(ziel.querySelector(".ablage-taten [role=alert]")?.textContent).toBe("Fehlgeschlagen");

    await act(async () => knopf("Im Tutor öffnen")!.click());
    expect(aufrufe).toBe(2);
    await act(async () => {
      resolveBefehl({ art: "lektion", titel: "Federpendel" } as unknown as BuehnenBefehl);
    });
    expect(geheZu).toHaveBeenCalledWith("tutor");
  });

  it("ignores pending async resolutions and removes keydown listener after unmount", async () => {
    let resolveBefehl!: (b: BuehnenBefehl) => void;
    const customApi: AblageApi = {
      uebersicht: async () => ({ faecher: [fach("F", [T1])], kaputt: [] }),
      fach: async () => ({ ...voll, fehler: [] }),
      befehl: () =>
        new Promise((res) => {
          resolveBefehl = res;
        }),
    };
    const nav = { geheZu } as unknown as Navigation;
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <Ablage api={customApi} />
        </NavigationKontext.Provider>,
      );
    });
    await act(async () => {});
    const t1 = [...ziel.querySelectorAll<HTMLButtonElement>(".ablage-spalte button.pf")].find((b) => b.textContent?.includes("Federpendel"));
    if (t1) await act(async () => t1.click());
    await act(async () => ziel.querySelector<HTMLButtonElement>(".ablage-fach button.pf")!.click());
    await act(async () => knopf("Im Tutor öffnen")!.click());

    // Unmount while api.befehl is still pending.
    act(() => root.unmount());
    await act(async () => {
      resolveBefehl({ art: "lektion", titel: "Federpendel" } as unknown as BuehnenBefehl);
    });
    expect(geheZu).not.toHaveBeenCalled();
    expect(nimmLokal()).toBeNull();

    // Keydown listener must be cleaned up (no error or navigation on T/U).
    await taste("t");
    await taste("u");
    expect(geheZu).not.toHaveBeenCalled();
  });

  it("shows type filter pills with dynamic counts and aria-pressed", async () => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    const gruppe = ziel.querySelector<HTMLElement>('[data-testid="ablage-filter"] [role="group"]');
    expect(gruppe).not.toBeNull();
    const pills = [...gruppe!.querySelectorAll<HTMLButtonElement>("button")];
    expect(pills.map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["Alle4", "true"],
      ["Lernpfade1", "false"],
      ["Tafeln1", "false"],
      ["Applets1", "false"],
      ["Unterlagen1", "false"],
    ]);

    await act(async () => pills[2].click());
    expect(pills[0].getAttribute("aria-pressed")).toBe("false");
    expect(pills[2].getAttribute("aria-pressed")).toBe("true");
    expect(fachNamen()).toEqual(["Tafeln1"]);
    expect(ziel.textContent).toContain("Tafel mit Thema");
    expect(ziel.textContent).not.toContain("Skript");
  });

  it("filters live case-insensitively, updates pill counts, and combines with type filter", async () => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    const eingabe = ziel.querySelector<HTMLInputElement>('[data-testid="ablage-suche"]')!;
    expect(eingabe).not.toBeNull();

    const tippe = async (wert: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(eingabe, wert);
        eingabe.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    await tippe("FEDERPENDEL");
    const pills = [...ziel.querySelectorAll<HTMLButtonElement>('[data-testid="ablage-filter"] [role="group"] button')];
    expect(pills.map((b) => b.textContent)).toEqual(["Alle2", "Lernpfade1", "Tafeln0", "Applets1", "Unterlagen0"]);
    expect(fachNamen()).toEqual(["Lernpfade1", "Applets1"]);

    // Combine search with type filter.
    await act(async () => pills[3].click());
    expect(pills[3].getAttribute("aria-pressed")).toBe("true");
    expect(fachNamen()).toEqual(["Applets1"]);

    // Selecting an empty type under current search shows empty state + reset.
    await act(async () => pills[2].click());
    expect(ziel.querySelector('[data-testid="ablage-filter-leer"]')?.textContent).toContain("Keine Einträge für „FEDERPENDEL“ unter „Tafeln“.");
    await act(async () => knopf("Filter zurücksetzen")!.click());
    expect(eingabe.value).toBe("");
    expect(document.activeElement).toBe(eingabe);
    expect(pills[0].getAttribute("aria-pressed")).toBe("true");
    expect(fachNamen()).toEqual(["Lernpfade1", "Tafeln1", "Applets1", "Unterlagen1"]);
  });

  it("clears search with Esc (stopPropagation) and × button (restoring focus)", async () => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    const eingabe = ziel.querySelector<HTMLInputElement>('[data-testid="ablage-suche"]')!;
    const tippe = async (wert: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(eingabe, wert);
        eingabe.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    // × button only appears when search is non-empty, clears and restores focus.
    expect(ziel.querySelector('[data-testid="ablage-suche-leeren"]')).toBeNull();
    await tippe("tafel");
    const leeren = ziel.querySelector<HTMLButtonElement>('[data-testid="ablage-suche-leeren"]')!;
    expect(leeren).not.toBeNull();
    await act(async () => leeren.click());
    expect(eingabe.value).toBe("");
    expect(document.activeElement).toBe(eingabe);
    expect(ziel.querySelector('[data-testid="ablage-suche-leeren"]')).toBeNull();

    // Esc clears search and stops propagation to parent/window listeners.
    await tippe("skript");
    const elternEsc = vi.fn();
    document.body.addEventListener("keydown", elternEsc);
    await taste("Escape", eingabe);
    document.body.removeEventListener("keydown", elternEsc);
    expect(eingabe.value).toBe("");
    expect(elternEsc).not.toHaveBeenCalled();
  });

  it("shows empty filter state for unmatched query and hides filter bar when sheet has no entries", async () => {
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] });
    const eingabe = ziel.querySelector<HTMLInputElement>('[data-testid="ablage-suche"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(eingabe, "nichtvorhanden");
      eingabe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(ziel.querySelector(".ablage-regal")).toBeNull();
    expect(ziel.querySelector('[data-testid="ablage-filter-leer"]')?.textContent).toContain("Keine Einträge für „nichtvorhanden“.");
    await act(async () => knopf("Filter zurücksetzen")!.click());
    expect(ziel.querySelector(".ablage-regal")).not.toBeNull();

    // Completely empty subject: no filter bar.
    const leerDaten: FachDaten = { lektionen: [], anschauen: [], plan: null, blaetter: [], pruefungen: [] };
    await zeige({ faecher: [fach("F", [])], kaputt: [] }, leerDaten);
    expect(ziel.querySelector('[data-testid="ablage-filter"]')).toBeNull();

    // Topic with no entries at all: also no filter bar.
    await zeige({ faecher: [fach("F", [T1])], kaputt: [] }, leerDaten);
    expect(ziel.querySelector('[data-testid="ablage-filter"]')).toBeNull();
  });
});

