// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { gehirnSchrittOeffnen } from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import type { Schwaeche, SteuerLage, SteuerZiel } from "./api";
import { UebenZeile } from "./UebenZeile";
import { WasDran } from "./WasDran";
import { zielKnopf } from "./ziel";
import { VaultContext } from "../vault";

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  gehirnSchrittOeffnen: vi.fn(async () => true),
}));

const zugriff = vi.hoisted(() => ({ lage: null as unknown }));
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  steuerungLage: vi.fn(async () => zugriff.lage),
}));

const AUFGABE: SteuerZiel = { art: "lektion", lektion: "L1", titel: "Griff", thema: "T1", schritt: null, aufgabe: true };

function schwaeche(teil: Partial<Schwaeche> = {}): Schwaeche {
  return {
    thema: "T1",
    titel: "Akkorde",
    fach: "F1",
    hakt: "fluechtigkeit",
    aus_probe: true,
    gruende: ["In der Probe „P“ hat Teilaufgabe 2 gehakt."],
    notizen: ["Vorzeichen vertauscht"],
    knoten: [{ id: "K1", titel: "Dur" }],
    ziel: AUFGABE,
    ...teil,
  };
}

function lage(teil: Partial<SteuerLage> = {}): SteuerLage {
  return { schwaechen: [], naechstes: [], muster: [], uebungen: [], ohne_thema: [], hat_belege: false, ...teil };
}

let root: Root | null = null;
let wurzel: HTMLElement;
let nav: Navigation;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  wurzel?.remove();
  vi.mocked(gehirnSchrittOeffnen).mockClear();
});

async function zeige(inhalt: React.ReactNode) {
  nav = {
    lernpfad: vi.fn(),
    lernZiel: null,
    alleLektionen: () => {},
    oeffneFach: () => {},
    fachZiel: null,
    oeffneKnoten: vi.fn(),
    knotenZiel: null,
    geheZu: vi.fn(),
    leistenKlick: 0,
  };
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () =>
    root!.render(
      <VaultContext.Provider
        value={{ vault: { root: "C:/v", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
      >
        <NavigationKontext.Provider value={nav}>{inhalt}</NavigationKontext.Provider>
      </VaultContext.Provider>,
    ),
  );
}

const knopf = (text: string) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const klick = (b: HTMLElement | undefined) => act(async () => b!.click());

describe("WasDran", () => {
  it("says nothing without evidence, and a quiet line when nothing stands out", async () => {
    await zeige(<WasDran lage={lage()} ruhig="Fällt nichts auf." />);
    expect(wurzel.textContent).toBe("");
    act(() => root!.unmount());
    root = null;
    await zeige(<WasDran lage={lage({ hat_belege: true })} ruhig="Fällt nichts auf." />);
    expect(wurzel.textContent).toBe("Fällt nichts auf.");
  });

  it("shows where it stumbles, why, the own note, and the way there", async () => {
    await zeige(
      <WasDran lage={lage({ hat_belege: true, schwaechen: [schwaeche()], naechstes: [{ ziel: AUFGABE, warum: "x" }] })} ruhig="" />,
    );
    const zeile = wurzel.querySelector('[data-testid="schwaeche"]')!;
    expect(zeile.textContent).toContain("Akkorde");
    expect(zeile.textContent).toContain("Flüchtigkeit");
    expect(zeile.textContent).toContain("Teilaufgabe 2");
    expect(zeile.textContent).toContain("Deine Notiz: Vorzeichen vertauscht");
    expect(zeile.textContent).toContain("Griff");
    // The same target is not offered twice.
    expect(wurzel.querySelector('[data-testid="empfehlung"]')).toBeNull();

    await klick(knopf("Aufgabe üben"));
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Griff", lektion: "L1", uebung: true });
    await klick(knopf("Dur"));
    expect(nav.oeffneKnoten).toHaveBeenCalledWith("K1");
  });

  it("uses no grades and no pressure", async () => {
    await zeige(<WasDran lage={lage({ schwaechen: [schwaeche()] })} ruhig="" />);
    expect(wurzel.textContent).not.toMatch(/Note|Punkte|%|durchgefallen|schlecht/);
  });

  it("opens a step directly, or goes through Lernen while a lesson runs", async () => {
    const schritt: SteuerZiel = { ...AUFGABE, schritt: "s-a", aufgabe: false } as SteuerZiel;
    await zeige(<WasDran lage={lage({ schwaechen: [schwaeche({ ziel: schritt })] })} ruhig="" />);
    await klick(knopf("Zum Schritt"));
    expect(gehirnSchrittOeffnen).toHaveBeenCalledWith("L1", "s-a", expect.any(Number));
    expect(nav.geheZu).toHaveBeenCalledWith("lernen");

    vi.mocked(gehirnSchrittOeffnen).mockResolvedValueOnce(false);
    await klick(knopf("Zum Schritt"));
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Griff", lektion: "L1" });
  });

  it("leads to the cards and closes the mock exam on the way", async () => {
    const vorher = vi.fn();
    const karten: SteuerZiel = { art: "karten" };
    await zeige(<WasDran lage={lage({ naechstes: [{ ziel: karten, warum: "Vorn." }] })} ruhig="" vorher={vorher} />);
    await klick(knopf("Karten wiederholen"));
    expect(vorher).toHaveBeenCalled();
    expect(nav.geheZu).toHaveBeenCalledWith("wiederholen");
  });

  it("names patterns and parts without a topic", async () => {
    await zeige(
      <WasDran
        lage={lage({
          muster: [{ typ: "Einheit", hakt: "fluechtigkeit", text: "Einheit kam mehrmals vor." }],
          ohne_thema: ["Teilaufgabe 3"],
        })}
        ruhig=""
      />,
    );
    expect(wurzel.textContent).toContain("Einheit kam mehrmals vor.");
    expect(wurzel.textContent).toContain("Teilaufgabe 3: kein Thema zugeordnet");
  });

  it("words the button by what it leads to", () => {
    expect(zielKnopf(AUFGABE)).toBe("Aufgabe üben");
    expect(zielKnopf({ art: "thema", thema: "T", titel: "x" })).toBe("Lernpfad öffnen");
    expect(zielKnopf({ ...AUFGABE, aufgabe: false } as SteuerZiel)).toBe("Lektion öffnen");
  });
});

describe("UebenZeile", () => {
  it("names the first step on Heute, and nothing without one", async () => {
    zugriff.lage = lage({ naechstes: [{ ziel: AUFGABE, warum: "Lief zuletzt nicht rund." }] });
    await zeige(<UebenZeile />);
    expect(wurzel.textContent).toContain("Üben · Griff");
    await klick(knopf("Üben"));
    expect(nav.lernpfad).toHaveBeenCalled();

    act(() => root!.unmount());
    root = null;
    zugriff.lage = lage();
    await zeige(<UebenZeile />);
    expect(wurzel.textContent).toBe("");
  });

  it("renders English headings, buttons, and UebenZeile when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      expect(zielKnopf(AUFGABE)).toBe("Practice problem");
      expect(zielKnopf({ art: "karten" })).toBe("Review cards");
      await zeige(
        <WasDran
          lage={lage({
            naechstes: [{ ziel: { art: "karten" }, warum: "Due now." }],
            ohne_thema: ["Part 3"],
          })}
          ruhig=""
        />,
      );
      expect(wurzel.textContent).toContain("First up");
      expect(wurzel.textContent).toContain("Review cards");
      expect(wurzel.textContent).toContain("no topic assigned");

      act(() => root!.unmount());
      root = null;
      zugriff.lage = lage({ naechstes: [{ ziel: AUFGABE, warum: "Needs review." }] });
      await zeige(<UebenZeile />);
      expect(wurzel.textContent).toContain("Practice · Griff");
    } finally {
      setzeAppSprache("de");
    }
  });
});
