// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { KantenStand } from "../../../typen/KantenStand";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { ansichtCache } from "../layout/ansichtCache";
import { NavigationKontext, NotizNavigationKontext, type Navigation } from "../layout/navigation";
import { VaultContext } from "../vault";
import { abschlussBus } from "./abschlussBus";
import { Gehirn } from "./Gehirn";
import { GehirnDetails } from "./GehirnDetails";
import { ansicht, FACH1, knoten, stand } from "./testdaten";

const daten = vi.hoisted(() => ({
  aktuell: null as GehirnAnsicht | null,
}));

vi.mock("../eingang/api", () => ({ tauriEingangApi: { stand: vi.fn(async () => ({ vorschlaege: [] })) } }));
vi.mock("../tutor/frei/steuerung", async (original) => {
  const echt = await original<typeof import("../tutor/frei/steuerung")>();
  return { ...echt, freiSteuerung: { ...echt.freiSteuerung, lade: async () => {} } };
});
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  gehirnAnsicht: vi.fn(async () => daten.aktuell),
  gehirnChronik: vi.fn(async () => []),
  tutorBrainUebersicht: vi.fn(async () => null),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function kante(von: string, nach: string): KantenStand {
  return { von, nach, art: "folgt", staerke: 0.6, gemeinsam: 2, seit: null, zuletzt: null, frische: "ruhig" };
}

function secondBrainGraph(): GehirnAnsicht {
  const a = knoten("a", {
    titel: "Hub-Knoten",
    stand: stand({ koennen: "sitzt", staerke: 0.9 }),
    haengt_an: ["b", "c", "d"],
  });
  const b = knoten("b", {
    titel: "Brücke Eins",
    stand: stand({ koennen: "wackelig", staerke: 0.5 }),
    voraussetzungen: [{ knoten: "a", ebene: 1, begruendung: 0, schon_genannt: false }],
    haengt_an: ["e"],
  });
  const c = knoten("c", {
    titel: "Brücke Zwei",
    stand: stand({ koennen: "kaum", staerke: 0.1 }),
    voraussetzungen: [{ knoten: "a", ebene: 1, begruendung: 0, schon_genannt: false }],
    haengt_an: ["e"],
  });
  const d = knoten("d", {
    titel: "Zweig",
    stand: stand({ koennen: "sitzt", staerke: 0.8 }),
    voraussetzungen: [{ knoten: "a", ebene: 1, begruendung: 0, schon_genannt: false }],
  });
  const e = knoten("e", {
    titel: "Fernziel",
    stand: stand({ koennen: "wackelig", staerke: 0.4 }),
    voraussetzungen: [
      { knoten: "b", ebene: 1, begruendung: 0, schon_genannt: false },
      { knoten: "c", ebene: 1, begruendung: 0, schon_genannt: false },
    ],
  });
  const o = knoten("o", {
    titel: "Inselknoten",
    stand: stand({ koennen: "kaum", staerke: 0 }),
  });

  return {
    ...ansicht([a, b, c, d, e, o], [FACH1]),
    kanten: [kante("a", "b"), kante("a", "c"), kante("a", "d"), kante("b", "e"), kante("c", "e")],
  };
}

describe("Second-Brain features in Gehirn & GehirnDetails (FT1891)", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  let nav: Navigation;

  beforeEach(() => {
    ansichtCache.leere();
    abschlussBus.leere();
    localStorage.clear();
    localStorage.setItem("lern.gehirn.reiter", "liste");
    setzeAppSprache("de");
    daten.aktuell = secondBrainGraph();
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
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    setzeAppSprache("de");
  });

  async function warte() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function zeigeGehirn() {
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <NavigationKontext.Provider value={nav}>
            <NotizNavigationKontext.Provider value={{ oeffneNotiz: vi.fn(), notizZiel: null }}>
              <Gehirn />
            </NotizNavigationKontext.Provider>
          </NavigationKontext.Provider>
        </VaultContext.Provider>,
      );
    });
    await warte();
  }

  async function klicke(el: Element) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await warte();
  }

  const knotenIds = () => [...ziel.querySelectorAll("[data-knoten]")].map((el) => el.getAttribute("data-knoten")).sort();

  it("shows backlink/prerequisite counters and 2nd-degree neighbors in GehirnDetails (DE & EN)", async () => {
    const g = secondBrainGraph();
    const alle = new Map(g.knoten.map((k) => [k.id, k]));
    const onWaehle = vi.fn();

    await act(async () => {
      root.render(
        <GehirnDetails
          knoten={alle.get("a")!}
          ort="E4 · 1.1 Gitter"
          alle={alle}
          kanten={g.kanten.filter((l) => l.von === "a" || l.nach === "a")}
          alleKanten={g.kanten}
          fehler={null}
          onWaehle={onWaehle}
          onSpringe={vi.fn()}
          onNotiz={vi.fn()}
          onSchliesse={vi.fn()}
        />,
      );
    });

    expect(ziel.querySelector('[data-testid="gd-zaehler-braucht"]')?.textContent).toBe("Braucht zuerst (0)");
    expect(ziel.querySelector('[data-testid="gd-zaehler-backlinks"]')?.textContent).toBe("Verweist hierher (3)");

    const indirekt = ziel.querySelector('[data-testid="gd-indirekt"]')!;
    expect(indirekt).not.toBeNull();
    expect(indirekt.textContent).toContain("Indirekt verbunden (2. Grad)");
    expect(indirekt.textContent).toContain("Fernziel");
    expect(indirekt.textContent).toContain("über 2 gemeinsame");

    await klicke(indirekt.querySelector("button")!);
    expect(onWaehle).toHaveBeenCalledWith("e");

    // English labels
    setzeAppSprache("en");
    await act(async () => {
      root.render(
        <GehirnDetails
          knoten={alle.get("a")!}
          ort="E4 · 1.1 Gitter"
          alle={alle}
          kanten={g.kanten.filter((l) => l.von === "a" || l.nach === "a")}
          alleKanten={g.kanten}
          fehler={null}
          onWaehle={onWaehle}
          onSpringe={vi.fn()}
          onNotiz={vi.fn()}
          onSchliesse={vi.fn()}
        />,
      );
    });
    expect(ziel.querySelector('[data-testid="gd-zaehler-braucht"]')?.textContent).toBe("Needs first (0)");
    expect(ziel.querySelector('[data-testid="gd-zaehler-backlinks"]')?.textContent).toBe("Links here (3)");
    expect(ziel.querySelector('[data-testid="gd-indirekt"]')?.textContent).toContain("Indirectly connected (2nd degree)");
    expect(ziel.querySelector('[data-testid="gd-indirekt"]')?.textContent).toContain("via 2 shared");

    // Isolated node has no 2nd-degree section
    await act(async () => {
      root.render(
        <GehirnDetails
          knoten={alle.get("o")!}
          ort={null}
          alle={alle}
          kanten={[]}
          alleKanten={g.kanten}
          fehler={null}
          onWaehle={onWaehle}
          onSpringe={vi.fn()}
          onNotiz={vi.fn()}
          onSchliesse={vi.fn()}
        />,
      );
    });
    expect(ziel.querySelector('[data-testid="gd-indirekt"]')).toBeNull();
  });

  it("filters graph nodes via Hubs, Isolated, and proficiency chips with 1-click reset", async () => {
    await zeigeGehirn();
    expect(knotenIds()).toEqual(["a", "b", "c", "d", "e", "o"]);
    expect(ziel.querySelector('[data-testid="sb-vernetzung-hubs"]')?.textContent).toBe("Hubs (1)");
    expect(ziel.querySelector('[data-testid="sb-vernetzung-isoliert"]')?.textContent).toBe("Isoliert (1)");
    expect(ziel.querySelector('[data-testid="sb-filter-reset"]')).toBeNull();

    // Filter Hubs
    await klicke(ziel.querySelector('[data-testid="sb-vernetzung-hubs"]')!);
    expect(knotenIds()).toEqual(["a"]);
    expect(ziel.querySelector('[data-testid="sb-filter-reset"]')).not.toBeNull();

    // Filter Isolated
    await klicke(ziel.querySelector('[data-testid="sb-vernetzung-isoliert"]')!);
    expect(knotenIds()).toEqual(["o"]);

    // 1-click reset
    await klicke(ziel.querySelector('[data-testid="sb-filter-reset"]')!);
    expect(knotenIds()).toEqual(["a", "b", "c", "d", "e", "o"]);
    expect(ziel.querySelector('[data-testid="sb-filter-reset"]')).toBeNull();

    // Filter proficiency: Wackelig
    await klicke(ziel.querySelector('[data-testid="sb-koennen-wackelig"]')!);
    expect(knotenIds()).toEqual(["b", "e"]);

    // English chip labels
    await act(async () => {
      setzeAppSprache("en");
    });
    await warte();
    expect(ziel.querySelector('[data-testid="sb-vernetzung-isoliert"]')?.textContent).toBe("Isolated (1)");
    expect(ziel.querySelector('[data-testid="sb-koennen-wackelig"]')?.textContent).toBe("Shaky (2)");
    expect(ziel.querySelector('[data-testid="sb-filter-reset"]')?.textContent).toBe("Reset filters");
  });

  it("omits synthetic topic stars and clears topic-star selection in Sternbild when a Second-Brain filter is active", async () => {
    localStorage.setItem("lern.gehirn.reiter", "sternbild");
    await zeigeGehirn();

    // Without Second-Brain filter, empty topic T12 appears as a synthetic topic star and can be selected.
    const themaStern = ziel.querySelector('canvas [data-thema-stern="T12"]');
    expect(themaStern).not.toBeNull();
    await klicke(themaStern!);
    expect(ziel.querySelector('[data-testid="sternbild-tafel"]')).not.toBeNull();

    // Activating a Second-Brain filter removes synthetic topic stars and clears the topic-star selection.
    await klicke(ziel.querySelector('[data-testid="sb-vernetzung-hubs"]')!);
    expect(ziel.querySelector('canvas [data-thema-stern]')).toBeNull();
    expect(ziel.querySelector('[data-testid="sternbild-tafel"]')).toBeNull();
    expect(knotenIds()).toEqual(["a"]);

    // Even with 0 matching nodes (Hubs + Kaum), no synthetic topic stars appear.
    await klicke(ziel.querySelector('[data-testid="sb-koennen-kaum"]')!);
    expect(ziel.querySelector('canvas [data-thema-stern]')).toBeNull();
    expect(knotenIds()).toEqual([]);
  });
});
