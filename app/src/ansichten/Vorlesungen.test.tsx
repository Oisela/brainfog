// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { VorlesungAnsicht } from "../../../typen/VorlesungAnsicht";
import type { VorlesungZeile } from "../../../typen/VorlesungZeile";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { Spieler } from "../vorlesung/stelle";
import * as api from "../api";
import { AUFARBEITEN_FRAGE, Vorlesungen } from "./Vorlesungen";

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
  act(() => root.unmount());
  wurzel.remove();
  vi.restoreAllMocks();
});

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
    const feld = wurzel.querySelector("input[type=search]") as HTMLInputElement;
    const setze = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setze.call(feld, "linsen");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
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
    let resolveAlt!: (v: { sekunde: number; abschnitt: number; auszug: string }[]) => void;
    vi.mocked(api.vorlesungSuche)
      .mockImplementationOnce(() => new Promise((r) => (resolveAlt = r)))
      .mockResolvedValueOnce([]);
    const feld = wurzel.querySelector("input[type=search]") as HTMLInputElement;
    const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setze.call(feld, "alt");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      setze.call(feld, "");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => resolveAlt([{ sekunde: 100, abschnitt: 1, auszug: "veraltet" }]));
    expect(wurzel.querySelector("[aria-label=Treffer]")).toBeNull();

    vi.mocked(api.vorlesungTonLoeschen).mockRejectedValueOnce("Datei gesperrt");
    await act(async () => knopf("Ton jetzt löschen")!.click());
    expect(wurzel.querySelector("[role=alert]")?.textContent).toContain("Datei gesperrt");
  });

  it("FL10A: displays linked reference and jumps to the exact millisecond on click", async () => {
    vi.mocked(api.vorlesungAnsicht).mockResolvedValueOnce({
      zeile: zeile(true),
      abschnitte: [
        {
          nr: 1,
          sekunde: 0,
          titel: "Einstieg",
          stuecke: [{ sekunde: 0, text: "Heute dünne Linsen." }],
          marker: [
            {
              id: "M2",
              was: "notiz",
              sekunde: 500,
              ton_ms: 500_400,
              text: "Skizze",
              referenz: "Boox-Notiz S. 3",
              erledigt: false,
            },
          ],
        },
      ],
    });
    await zeige();
    expect(wurzel.querySelector(".vorlesungen-marker")!.textContent).toContain(
      "0:08:20.400",
    );
    expect(wurzel.querySelector(".vorlesungen-marker")!.textContent).toContain(
      "Boox-Notiz S. 3",
    );
    await act(async () => knopf("Ab Marke")!.click());
    expect(abspiel).toEqual([{ url: "asset:///ton/V1.flac", zeit: 500.4 }]);
    // Existing „Stelle anhören“ still starts 30 s before.
    await act(async () => knopf("Stelle anhören")!.click());
    expect(abspiel[1]).toEqual({ url: "asset:///ton/V1.flac", zeit: 470 });
  });

  it("FL10A: captures an optional reference when setting a marker at a text piece", async () => {
    await zeige();
    const stelle = [...wurzel.querySelectorAll("button")].filter((b) =>
      b.textContent?.includes("Marker hier"),
    );
    await act(async () => stelle[0].click());
    const text = wurzel.querySelector<HTMLInputElement>("input[aria-label='Text des Markers']")!;
    const ref = wurzel.querySelector<HTMLInputElement>("input[aria-label='Referenz (optional)']")!;
    await act(async () => {
      const setze = (el: HTMLInputElement, wert: string) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, wert);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      };
      setze(text, "Beweis");
      setze(ref, "Skript S. 7");
    });
    await act(async () => knopf("Marker setzen")!.click());
    expect(api.vorlesungMarkerSetzen).toHaveBeenCalledWith("V1", "nicht_verstanden", 0, "Beweis", {
      referenz: "Skript S. 7",
    });
  });
});
