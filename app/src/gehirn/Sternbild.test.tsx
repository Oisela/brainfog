// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import { gehirnAnsicht, gehirnThemaAendern } from "../api";
import { themaNummer } from "../ansichten/faecher-darstellung";
import { STANDARD, wendeDarstellungAn } from "../einstellungen/darstellung";
import { ansichtCache } from "../layout/ansichtCache";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { VaultContext } from "../vault";
import {
  istThemaStern,
  ortVon,
  STERN_FARBE,
  STERN_STUFEN,
  sternFarbeVon,
  themaSterneVon,
  themaSternFarbe,
  themenWahlFuer,
  zaehleSterne,
} from "./darstellung";
import { GehirnDetails } from "./GehirnDetails";
import { HeuteBrain } from "./HeuteBrain";
import { ALLE, OHNE_FACH } from "./layout";
import { Sternbild } from "./Sternbild";
import { OhneThemaTafel } from "./SternbildTafel";
import { heuteTag } from "./sternbild-regeln";
import { orteVon } from "./sternbild-lage";
import { ansicht, FACH1, FACH2, knoten, stand } from "./testdaten";

/** Minimal test host around `Sternbild` (now that `Gehirn` defaults to the 3D volume brain). */
function SternbildTestHost() {
  const [daten, setDaten] = useState<GehirnAnsicht | null>(null);
  const [fach, setFach] = useState(ALLE);
  const [thema, setThema] = useState(ALLE);
  const [auswahl, setAuswahl] = useState<string | null>(null);
  const [alles, setAlles] = useState(false);
  const [ohneThemaOffen, setOhneThemaOffen] = useState(false);
  const flaeche = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let aktiv = true;
    void gehirnAnsicht().then((a) => {
      if (aktiv) setDaten(a);
    });
    return () => {
      aktiv = false;
    };
  }, []);

  const themenStand = useMemo(() => new Map(daten?.themen.map((t) => [t.thema, t])), [daten]);
  const faecher = useMemo(() => {
    if (!daten) return [];
    const da = new Set(daten.knoten.map((k) => k.fach ?? OHNE_FACH));
    return daten.faecher.filter((f) => da.has(f.id) || f.themen.length > 0);
  }, [daten]);
  const themen = useMemo(() => {
    if (!daten) return [];
    const da = new Set(daten.knoten.map((k) => k.thema));
    return daten.faecher
      .filter((f) => fach === ALLE || f.id === fach)
      .flatMap((f) =>
        f.themen.filter((t) => da.has(t.id)).map((t) => ({ id: t.id, name: `${themaNummer(t)} ${t.titel}`.trim() })),
      );
  }, [daten, fach]);

  if (!daten) return null;
  const sichtbar = daten.knoten.filter((k) => k.wissen && (fach === ALLE || k.fach === fach) && (thema === ALLE || k.thema === thema));
  const vorhandene = new Set(sichtbar.flatMap((k) => (k.thema ? [k.thema] : [])));
  const sterne = [...sichtbar, ...themaSterneVon(daten, fach, thema, vorhandene, ALLE)];
  const sternZahlen = zaehleSterne(
    sterne.map((k) => {
      const ts = k.thema ? themenStand.get(k.thema) : null;
      return istThemaStern(k.id) ? themaSternFarbe(ts) : sternFarbeVon(k, ts);
    }),
  );
  const ohneThema = daten.eintraege.filter((e) => !e.thema);
  const alle = new Map(daten.knoten.map((k) => [k.id, k]));
  const gewaehlt = auswahl ? (alle.get(auswahl) ?? null) : null;
  const wahlFuer = (f: string | null) => themenWahlFuer(daten, f);

  if (sterne.length === 0) {
    return (
      <div className="gehirn-flaeche gehirn-leer" data-testid="gehirn-keine-aussagen">
        <p className="gedaempft">In dieser Auswahl gibt es noch keine Aussagen.</p>
      </div>
    );
  }

  return (
    <section>
      <div className="auswahl">
        <button onClick={() => { setFach(ALLE); setThema(ALLE); }}>Alle</button>
        {faecher.map((f) => (
          <button
            key={f.id}
            onClick={() => {
              setFach(f.id);
              setThema(ALLE);
              const k = auswahl ? alle.get(auswahl) : null;
              if (k && k.fach !== f.id) setAuswahl(null);
            }}
          >
            {f.kurz ?? f.titel}
          </button>
        ))}
      </div>
      {themen.length > 0 && (
        <select aria-label="Thema" value={thema} onChange={(e) => setThema(e.target.value)}>
          <option value={ALLE}>Alle Themen</option>
          {themen.map((t) => (
            <option key={t.id} value={t.id}>{t.name}</option>
          ))}
        </select>
      )}
      {ohneThema.length > 0 && (
        <button data-testid="gehirn-ohne-thema" onClick={() => setOhneThemaOffen((o) => !o)}>
          Ohne Thema ({ohneThema.length})
        </button>
      )}
      <Sternbild
        daten={daten}
        knoten={sterne}
        auswahl={auswahl}
        onWaehle={(id) => { setAlles(false); setAuswahl(id); }}
        flaeche={flaeche}
        ohneTafel={alles}
        mehr={{ text: "Alle Details", onKlick: () => setAlles(true) }}
        onThemaAendern={(plan, t) => void gehirnThemaAendern(plan, t)}
      />
      {ohneThemaOffen && (
        <OhneThemaTafel
          eintraege={ohneThema}
          themenWahlFuer={wahlFuer}
          onThemaAendern={(plan, t) => void gehirnThemaAendern(plan, t)}
          fehler={null}
          onSchliesse={() => setOhneThemaOffen(false)}
        />
      )}
      {gewaehlt && alles && (
        <GehirnDetails
          knoten={gewaehlt}
          ort={ortVon(gewaehlt, daten)}
          alle={alle}
          kanten={daten.kanten.filter((l) => l.von === gewaehlt.id || l.nach === gewaehlt.id)}
          themaStand={gewaehlt.thema ? (themenStand.get(gewaehlt.thema) ?? null) : null}
          eintraege={gewaehlt.thema ? daten.eintraege.filter((e) => e.thema === gewaehlt.thema) : []}
          themenWahlFuer={wahlFuer}
          onThemaAendern={(plan, t) => void gehirnThemaAendern(plan, t)}
          fehler={null}
          onWaehle={setAuswahl}
          onSpringe={() => {}}
          onNotiz={() => {}}
          onSchliesse={() => setAuswahl(null)}
        />
      )}
      <ul>
        {STERN_STUFEN.map((s) => (
          <li key={s} data-testid={`stern-${s}`}>
            {STERN_FARBE[s].wort} <b>{sternZahlen[s]}</b>
          </li>
        ))}
      </ul>
    </section>
  );
}

const daten = vi.hoisted(() => ({ aktuell: null as unknown, vorschlaege: [] as unknown[], tutor: { stand: { bereit: false } } }));

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  gehirnAnsicht: vi.fn(async () => daten.aktuell),
  gehirnThemaAendern: vi.fn(async () => {}),
}));
vi.mock("../eingang/api", () => ({
  tauriEingangApi: { stand: vi.fn(async () => ({ vorschlaege: daten.vorschlaege })) },
}));
vi.mock("../tutor/frei/steuerung", () => ({
  freiSteuerung: { abonniere: () => () => {}, zustand: () => daten.tutor, lade: async () => {} },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function graph(): GehirnAnsicht {
  return {
    ...ansicht(
      [
        knoten("a", {
          titel: "Gitter",
          aussage: "Ein Gitter ist periodisch.",
          stand: stand({
            staerke: 0.75,
            koennen: "sitzt",
            vor_einer_woche: 0.5,
            belege: 3,
            tage: 3,
            zuletzt: "2026-10-30",
            herkunft: [
              { tag: "2026-10-30", art: "karte", titel: "Gitter", wert: 1, gewicht: 1 },
              { tag: "2026-10-28", art: "probe", titel: "Altprüfung, Teilaufgabe 2", wert: 0.5, gewicht: 0.3 },
            ],
          }),
        }),
        knoten("b", { titel: "Basis", thema: "T12", stand: stand({ staerke: 0.4, koennen: "wackelig" }) }),
        knoten("c", { titel: "Übung zur Basis", art: "aufgabe", wissen: false }),
        // A subject with no exam and no date: nothing else in the view needs one.
        knoten("d", { titel: "Espresso", fach: "F2", thema: null }),
      ],
      [FACH1, FACH2],
    ),
    kanten: [{ von: "a", nach: "b", art: "folgt", staerke: 0.3, gemeinsam: 1, seit: null, zuletzt: null, frische: "ruhig" }],
  };
}

describe("Gehirn as a constellation", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ansichtCache.leere();
    localStorage.clear();
    orteVon("v").clear();
    daten.aktuell = graph();
    daten.vorschlaege = [];
    daten.tutor = { stand: { bereit: false } };
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    vi.unstubAllGlobals();
  });

  const qs = <T extends Element>(s: string) => ziel.querySelector<T>(s);
  const punkte = () => [...ziel.querySelectorAll("canvas [data-knoten]")].map((k) => k.getAttribute("data-knoten"));
  const details = () => qs<HTMLElement>('[data-testid="gehirn-details"]');
  const tafel = () => qs<HTMLElement>('[data-testid="sternbild-tafel"]');
  const leinwand = () => qs<HTMLCanvasElement>('[data-testid="sternbild-leinwand"]')!;

  async function warte() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function zeige(ansichtElement: ReactNode = <SternbildTestHost />, teil: Partial<Navigation> = {}) {
    const nav: Navigation = {
      lernpfad: vi.fn(),
      lernZiel: null,
      alleLektionen: () => {},
      oeffneFach: () => {},
      fachZiel: null,
      oeffneKnoten: vi.fn(),
      knotenZiel: null,
      geheZu: vi.fn(),
      leistenKlick: 0,
      ...teil,
    };
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <NavigationKontext.Provider value={nav}>
            {ansichtElement}
          </NavigationKontext.Provider>
        </VaultContext.Provider>,
      );
    });
    await warte();
  }

  async function klicke(el: Element, x = 0, y = 0) {
    await act(async () => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y }));
    });
    await warte();
  }

  /** Where the camera shows the single node: in the middle of what the header leaves free. */
  const mitte = (): [number, number] => [450, 328];

  function knopf(text: string): HTMLButtonElement {
    const b = [...ziel.querySelectorAll("button")].find((b) => b.textContent?.trim().startsWith(text));
    if (!b) throw new Error(`Kein Knopf ${text}`);
    return b;
  }

  it("opens as a constellation of what is known, without the exercises", async () => {
    await zeige();
    expect(qs("canvas")).not.toBeNull();
    // Only the drawn graph counts: the help marker is a symbol, not a graph.
    expect(qs("svg:not(.symbol)")).toBeNull();
    expect(punkte().sort()).toEqual(["a", "b", "d"]);
    expect(qs('canvas [data-knoten="a"]')!.textContent).toBe("Gitter, Sitzt");
  });

  it("counts the 0.8 star colors in the legend without a weekly bar", async () => {
    await zeige();
    // a = allein, b = gefuehrt, d = offen, plus T21 (Phononen) as pale topic star = offen.
    expect(qs('[data-testid="stern-allein"]')!.textContent).toBe("allein gekonnt 1");
    expect(qs('[data-testid="stern-gefuehrt"]')!.textContent).toBe("geführt 1");
    expect(qs('[data-testid="stern-offen"]')!.textContent).toBe("könntest du noch lernen 2");
    expect(qs('[data-testid="gehirn-wuchs"]')).toBeNull();
    expect(qs('canvas [data-thema-stern="T21"]')?.textContent).toContain("Phononen");
  });

  it("keeps all of a node one click behind the panel", async () => {
    await zeige();
    await klicke(qs('canvas [data-knoten="a"]')!);
    expect(details()).toBeNull();
    await klicke(knopf("Alle Details"));
    expect(tafel()).toBeNull();
    const d = details()!;
    expect(d.querySelector("h2")?.textContent).toBe("Gitter");
    expect(d.textContent).toContain("Ein Gitter ist periodisch.");
    expect(d.textContent).toContain("Sitzt");
    expect(d.textContent).toContain("3 Belege an 3 Tagen, zuletzt 30. 10.");
    expect(d.textContent).toContain("+25 seit letzter Woche");
    expect(d.textContent).toContain("Karte · gut");
    expect(d.textContent).toContain("Probeprüfung · mittel · indirekt");
    expect(d.textContent).toContain("Altprüfung, Teilaufgabe 2");
    const verbindung = [...d.querySelectorAll("section")].find((s) => s.querySelector("h3")?.textContent === "Verbindungen")!;
    expect(verbindung.textContent).toContain("Basis");
    expect(verbindung.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Verbindung: 30 von 100");
  });

  it("says when a node has no evidence yet", async () => {
    await zeige();
    await klicke(qs('canvas [data-knoten="d"]')!);
    await klicke(knopf("Alle Details"));
    expect(details()!.textContent).toContain("Noch nichts dazu in den Logs.");
    expect(details()!.textContent).not.toContain("Woher der Stand kommt");
  });

  it("works for a subject without exam, topics or date", async () => {
    await zeige();
    await klicke(knopf("Analysis"));
    expect(punkte()).toEqual(["d"]);
    expect(qs('select[aria-label="Thema"]')).toBeNull();
  });

  it("filters by topic, and a new subject clears the topic", async () => {
    await zeige();
    await klicke(knopf("E4"));
    const wahl = qs<HTMLSelectElement>('select[aria-label="Thema"]')!;
    expect([...wahl.options].map((o) => o.textContent)).toEqual(["Alle Themen", "1.1 Gitter", "1.2 Beugung"]);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(wahl, "T12");
      wahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await warte();
    expect(punkte()).toEqual(["b"]);
    await klicke(knopf("Alle"));
    expect(punkte().sort()).toEqual(["a", "b", "d"]);
  });

  it("closes the details when the filter hides the node", async () => {
    await zeige();
    await klicke(qs('canvas [data-knoten="d"]')!);
    expect(tafel()).not.toBeNull();
    await klicke(knopf("E4"));
    expect(tafel()).toBeNull();
  });

  it("says so when a choice has only exercises", async () => {
    daten.aktuell = ansicht([knoten("c", { art: "aufgabe", wissen: false })], []);
    await zeige();
    expect(qs('[data-testid="gehirn-keine-aussagen"]')).not.toBeNull();
    expect(qs("canvas")).toBeNull();
  });

  it("shows two circles, evidence count, sources, Was bei dir wirkt and one-click topic change", async () => {
    const { gehirnThemaAendern } = await import("../api");
    vi.mocked(gehirnThemaAendern).mockClear();
    daten.aktuell = {
      ...ansicht([], [FACH1]),
      themen: [
        {
          thema: "T11",
          staerke: 0.75,
          vertrauen: 0.7,
          knoten: 0,
          kaum: 0,
          wackelig: 0,
          sitzt: 0,
          schwaechste: [],
          anfang: { allein: 3, mit_hilfe: 0, gesamt: 3, staerke: 0.75, zuletzt: "2026-11-20" },
          durchgerechnet: { allein: 1, mit_hilfe: 1, gesamt: 2, staerke: 0.5, zuletzt: "2026-11-20" },
          wirkt: {
            arten: [
              { art: "rechnen", titel: "Rechnen", fragen_allein: 2, fragen_gesamt: 2, daumen_hoch: 1, daumen_runter: 0 },
              { art: "graph_lesen", titel: "Graph lesen", fragen_allein: 1, fragen_gesamt: 1, daumen_hoch: 0, daumen_runter: 0 },
            ],
            zeile: "Hinweis (kein Beweis): Rechnen, Graph lesen",
          },
        },
      ],
      eintraege: [
        {
          plan: "P1",
          titel: "Blatt 5.pdf",
          datum: "2026-11-24",
          fach: "F1",
          thema: "T11",
          quellen: ["Blatt 5.pdf", "Skriptum.pdf · S. 38–46"],
        },
        {
          plan: "P2",
          titel: "Blatt 6.pdf",
          datum: "2026-11-25",
          fach: "F1",
          thema: null,
          quellen: ["Blatt 6.pdf"],
        },
        {
          plan: "P3",
          titel: "Feld $\\vec E$ der Kugel",
          datum: "2026-11-25",
          fach: "F1",
          thema: null,
          quellen: [],
        },
      ],
    };
    await zeige();
    // T11 is green (allein gekonnt), T12 and T21 are pale (könntest du noch lernen).
    expect(qs('[data-testid="stern-allein"]')!.textContent).toBe("allein gekonnt 1");
    expect(qs('[data-testid="stern-offen"]')!.textContent).toBe("könntest du noch lernen 2");

    await klicke(qs('canvas [data-thema-stern="T11"]')!);
    const t = tafel()!;
    expect(t.textContent).toContain("Anfang allein · 3-mal");
    expect(t.textContent).toContain("Durchgerechnet · 1 von 2");
    expect(t.textContent).toContain("5 Belege");
    expect(t.textContent).toContain("Skriptum.pdf · S. 38–46");
    expect(t.textContent).toContain("Rechnen, Graph lesen");

    // Testpunkt 15: change topic of P1 with one click.
    const wahl = t.querySelector<HTMLSelectElement>('select[aria-label="Thema ändern für Blatt 5.pdf"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(wahl, "T12");
      wahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await warte();
    expect(gehirnThemaAendern).toHaveBeenCalledWith("P1", "T12");

    // Unassigned entry under "Ohne Thema" can be assigned in one click too.
    await klicke(qs('[data-testid="gehirn-ohne-thema"]')!);
    const ohne = qs<HTMLElement>('[data-testid="ohne-thema-tafel"]')!;
    // 0.8 F2, Befund 5: each entry with its day, a formula set instead of raw LaTeX.
    expect(ohne.textContent).toContain("Blatt 6.pdf · 25.11.2026");
    expect(ohne.querySelector(".sb-eintrag .katex")).not.toBeNull();
    expect(ohne.querySelector(".sb-eintrag span")!.textContent).not.toContain("$");
    const ohneWahl = ohne.querySelector<HTMLSelectElement>('select[aria-label="Thema wählen für Blatt 6.pdf"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(ohneWahl, "T21");
      ohneWahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await warte();
    expect(gehirnThemaAendern).toHaveBeenCalledWith("P2", "T21");
  });

  const EIN_THEMA = { ...FACH1, themen: [FACH1.themen[0]] };

  it("selects a node by clicking on it in the picture and clears it beside it", async () => {
    daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
    await zeige();
    const c = leinwand();
    const [x, y] = mitte();
    await klicke(c, x, y);
    expect(tafel()!.querySelector("h2")?.textContent).toBe("Allein");
    await klicke(c, 5, 5);
    expect(tafel()).toBeNull();
  });

  describe("dragging a node", () => {
    /** Happy-dom has no pointer events with coordinates, a mouse event carries the same fields. */
    const zeiger = async (c: Element, art: string, x: number, y: number) => {
      await act(async () => {
        c.dispatchEvent(new MouseEvent(art, { bubbles: true, clientX: x, clientY: y, button: 0 }));
      });
    };

    it("is no click: a drag selects nothing", async () => {
      daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
      await zeige();
      const c = leinwand();
      const [x, y] = mitte();
      await zeiger(c, "pointerdown", x, y);
      await zeiger(c, "pointermove", x + 30, y);
      await zeiger(c, "pointerup", x + 30, y);
      await klicke(c, x + 30, y);
      expect(tafel()).toBeNull();
    });

    it("stays a click below the first few pixels", async () => {
      daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
      await zeige();
      const c = leinwand();
      const [x, y] = mitte();
      await zeiger(c, "pointerdown", x, y);
      await zeiger(c, "pointermove", x + 2, y);
      await zeiger(c, "pointerup", x + 2, y);
      await klicke(c, x, y);
      expect(tafel()).not.toBeNull();
      expect(localStorage.getItem("lern.brain.lage.v")).toBeNull();
    });

    it("does not swallow the next click where a device sent none after the drag", async () => {
      daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
      await zeige();
      const c = leinwand();
      const [x, y] = mitte();
      await zeiger(c, "pointerdown", x, y);
      await zeiger(c, "pointermove", x + 30, y);
      await zeiger(c, "pointerup", x + 30, y);
      // No click came. The node stands near where it was let go.
      await zeiger(c, "pointerdown", x + 30, y);
      await zeiger(c, "pointerup", x + 30, y);
      await klicke(c, x + 30, y);
      expect(tafel()).not.toBeNull();
    });

    it("remembers where the point was let go, also after the view came back", async () => {
      daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
      await zeige();
      const c = leinwand();
      const [x, y] = mitte();
      await zeiger(c, "pointerdown", x, y);
      await zeiger(c, "pointermove", x + 60, y + 20);
      await zeiger(c, "pointerup", x + 60, y + 20);
      const lage = localStorage.getItem("lern.brain.lage.v");
      expect(Object.keys(JSON.parse(lage!))).toEqual(["a"]);

      act(() => root.unmount());
      root = createRoot(ziel);
      orteVon("v").clear();
      await zeige();
      expect(localStorage.getItem("lern.brain.lage.v")).toBe(lage);
      // Fitted anew around the point, which can be taken again.
      await klicke(leinwand(), ...mitte());
      expect(tafel()).not.toBeNull();
    });

    it("moves no background: a drag beside the points changes nothing", async () => {
      daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
      await zeige();
      const c = leinwand();
      const [x, y] = mitte();
      await zeiger(c, "pointerdown", 5, 5);
      await zeiger(c, "pointermove", 200, 200);
      await zeiger(c, "pointerup", 200, 200);
      await klicke(c, x, y);
      expect(tafel()).not.toBeNull();
    });
  });

  it("keeps the zoom when the area changes size", async () => {
    daten.aktuell = ansicht([knoten("a", { titel: "Allein" })], [EIN_THEMA]);
    const melde: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(f: ResizeObserverCallback) {
          melde.push(f);
        }
        observe() {}
        disconnect() {}
      },
    );
    await zeige();
    const c = leinwand();
    await act(async () => {
      qs('[data-testid="sternbild-flaeche"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
    });
    await act(async () => melde.forEach((f) => f([], {} as ResizeObserver)));
    // Zoomed around the middle, the node stays nearby: the camera was not fitted anew.
    await klicke(c, ...mitte());
    expect(tafel()).not.toBeNull();
    await act(async () => melde.forEach((f) => f([], {} as ResizeObserver)));
    expect(tafel()).not.toBeNull();
  });

  it("walks from point to point with the keyboard and takes the shell's keys alone", async () => {
    await zeige();
    const f = qs<HTMLElement>('[data-testid="sternbild-flaeche"]')!;
    const taste = async (key: string, mods: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
      await act(async () => {
        f.dispatchEvent(e);
      });
      return e.defaultPrevented;
    };
    expect(await taste("+")).toBe(true);
    expect(await taste("0")).toBe(true);
    expect(await taste("+", { ctrlKey: true })).toBe(false);
    expect(await taste("ArrowDown")).toBe(true);
    expect(tafel()).not.toBeNull();
    expect(await taste("Escape")).toBe(true);
    expect(tafel()).toBeNull();
  });

  it("settles at once and asks for no further frames with „Weniger Bewegung“ on", async () => {
    wendeDarstellungAn({ ...STANDARD, wenigerBewegung: true });
    const bild = vi.spyOn(window, "requestAnimationFrame");
    await zeige();
    await warte();
    const zahl = bild.mock.calls.length;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(bild.mock.calls.length).toBe(zahl);
    bild.mockRestore();
    wendeDarstellungAn(STANDARD);
  });

  it("draws nothing further once everything rests, and nothing while it cannot be seen", async () => {
    const bild = vi.spyOn(window, "requestAnimationFrame");
    await zeige();
    await warte();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    const zahl = bild.mock.calls.length;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });
    expect(bild.mock.calls.length).toBe(zahl);

    // A hidden window asks for no picture, even when something wants one.
    const verdeckt = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      qs('[data-testid="sternbild-flaeche"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true }));
    });
    expect(bild.mock.calls.length).toBe(zahl);
    verdeckt.mockRestore();
    bild.mockRestore();
  });

  it("has no playing back and no time line", async () => {
    await zeige();
    expect(ziel.textContent).not.toContain("Abspielen");
    expect(qs('input[type="range"]')).toBeNull();
  });

  describe("the panel", () => {
    const heute = heuteTag();
    const vor = (tage: number) => {
      const d = new Date();
      d.setDate(d.getDate() - tage);
      return heuteTag(d);
    };

    function brain(): GehirnAnsicht {
      return {
        ...ansicht([
          knoten("a", {
            titel: "Gitter",
            aussage: "Ein Gitter ist periodisch.",
            wiederholen: true,
            aufgabe: { lektion: "L9", titel: "Altaufgabe", thema: "T11" },
            verweise: [
              { art: "lektion", lektion: "L9", lektion_titel: "Altaufgabe", thema: "T11" },
              { art: "lektion", lektion: "L1", lektion_titel: "Gitter lernen", thema: "T11" },
            ],
            stand: stand({ staerke: 0.8, koennen: "sitzt", zuletzt: vor(3) }),
          }),
          knoten("b", { titel: "Basis", folgt_aus: [["a", "c"]], stand: stand({ koennen: "wackelig", staerke: 0.4 }) }),
          knoten("c", { titel: "Punktgruppe" }),
        ]),
        kanten: [
          { von: "a", nach: "b", art: "folgt", staerke: 0.5, gemeinsam: 2, seit: null, zuletzt: null, frische: "ruhig" },
          { von: "a", nach: "c", art: "verwechselbar", staerke: 0.2, gemeinsam: 0, seit: null, zuletzt: null, frische: "ruhig" },
        ],
      };
    }

    it("shows the state, the day, the reasons and only real jumps", async () => {
      daten.aktuell = brain();
      const nav = { lernpfad: vi.fn(), geheZu: vi.fn() };
      await zeige(<SternbildTestHost />, nav);
      await klicke(qs('canvas [data-knoten="a"]')!);
      const t = tafel()!;
      expect(t.textContent).toContain("Sitzt");
      expect(t.textContent).toContain("zuletzt vor 3 Tagen");
      expect(t.textContent).toContain("Basis");
      expect(t.textContent).toContain("folgt hieraus, zusammen mit Punktgruppe · an 2 Tagen zusammen geübt");
      expect(t.textContent).toContain("leicht zu verwechseln");
      // What belongs to the back of a card stays out of the panel.
      expect(t.textContent).not.toContain("Ein Gitter ist periodisch.");
      expect(t.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Stärke: 80 von 100");

      await klicke(knopf("Karten wiederholen"));
      expect(nav.geheZu).toHaveBeenCalledWith("wiederholen");
      await klicke(knopf("Aufgabe dazu rechnen"));
      expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T11", titel: "Altaufgabe", lektion: "L9" });
      await klicke(knopf("Zur Lektion"));
      expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T11", titel: "Gitter lernen", lektion: "L1" });
      await klicke(knopf("Basis"));
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Basis");
      expect(tafel()!.textContent).toContain("folgt daraus, zusammen mit Punktgruppe");
    });

    it("offers no jump to what is not there", async () => {
      daten.aktuell = brain();
      await zeige();
      await klicke(qs('canvas [data-knoten="c"]')!);
      const t = tafel()!;
      expect(t.textContent).not.toContain("wiederholen");
      expect(t.textContent).not.toContain("Aufgabe");
      expect(t.textContent).not.toContain("Lektion");
      expect(t.textContent).not.toContain("Tutor");
      expect(t.textContent).toContain("noch nicht geübt");
    });

    it("leads to the tutor only when the tutor can answer", async () => {
      daten.aktuell = brain();
      daten.tutor = { stand: { bereit: true } };
      const geheZu = vi.fn();
      await zeige(<SternbildTestHost />, { geheZu });
      await klicke(qs('canvas [data-knoten="c"]')!);
      await klicke(knopf("Zum Tutor"));
      expect(geheZu).toHaveBeenCalledWith("tutor");
    });

    it("names what waits in the inbox on the topic of a point", async () => {
      daten.aktuell = brain();
      daten.vorschlaege = [{ id: "V1", titel: "Reziprokes Gitter", themen: [{ id: "T11", titel: "Gitter" }] }];
      const geheZu = vi.fn();
      await zeige(<SternbildTestHost />, { geheZu });
      await klicke(qs('canvas [data-knoten="a"]')!);
      const block = qs('[data-testid="sternbild-vorschlaege"]')!;
      expect(block.textContent).toContain("Reziprokes Gitter");
      await klicke(block.querySelector("button")!);
      expect(geheZu).toHaveBeenCalledWith("eingang");
    });

    it("lists what fades by its rule and dims nothing when nothing does", async () => {
      daten.aktuell = ansicht([
        knoten("a", { titel: "Saß gut", stand: stand({ staerke: 0.66, koennen: "wackelig", zuletzt: vor(30), frische: "verblasst" }) }),
        knoten("b", { titel: "Frisch", stand: stand({ staerke: 0.9, koennen: "sitzt", zuletzt: vor(1) }) }),
      ]);
      await zeige();
      await klicke(knopf("Was verblasst"));
      expect(tafel()!.textContent).toContain("Saß gut");
      expect(tafel()!.textContent).toContain("30 Tage");
      expect(tafel()!.textContent).not.toContain("Frisch");
      await klicke(tafel()!.querySelector("button")!);
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Saß gut");
      await klicke(knopf("Überblick"));
      expect(tafel()).toBeNull();
      await klicke(knopf("Was verblasst"));
      act(() => root.unmount());
      root = createRoot(ziel);
      daten.aktuell = ansicht([knoten("b", { titel: "Frisch" })]);
      await zeige();
      await klicke(knopf("Was verblasst"));
      expect(tafel()!.textContent).toContain("Gerade nichts");
    });

    it("tells what came since the last visit, once per thing", async () => {
      const b = brain();
      b.knoten[2].stand = stand({ seit: heute });
      daten.aktuell = b;
      localStorage.setItem("lern.brain.besuch.v", JSON.stringify({ tag: vor(2), gezeigt: [] }));
      await zeige();
      expect(qs('[data-testid="sternbild-neu"]')!.textContent).toBe("Seit deinem letzten Besuch: 1 neuer Punkt");
      act(() => root.unmount());
      root = createRoot(ziel);
      await zeige();
      expect(qs('[data-testid="sternbild-neu"]')).toBeNull();
    });

    it("shows nothing new on the very first visit", async () => {
      const b = brain();
      b.knoten[2].stand = stand({ seit: heute });
      daten.aktuell = b;
      await zeige();
      expect(qs('[data-testid="sternbild-neu"]')).toBeNull();
      expect(JSON.parse(localStorage.getItem("lern.brain.besuch.v")!)).toEqual({ tag: heute, gezeigt: ["c"] });
    });
  });

  describe("search and state filter", () => {
    const feld = () => qs<HTMLInputElement>('[data-testid="sternbild-suche"]')!;
    const flaeche = () => qs<HTMLElement>('[data-testid="sternbild-flaeche"]')!;
    const status = (s: string) => qs<HTMLButtonElement>(`[data-testid="sternbild-status-${s}"]`)!;
    const fund = () => [...ziel.querySelectorAll('[data-testid="sternbild-fund"] button > span')].map((b) => b.textContent);
    const zaehler = () => qs('[data-testid="sternbild-treffer"]')!.textContent;
    const leer = () => qs<HTMLElement>('[data-testid="sternbild-keine-treffer"]');

    async function tippe(text: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld(), text);
        feld().dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    /** Presses a key and says whether the view took it and whether the shell got to see it. */
    async function taste(el: Element, key: string, init: KeyboardEventInit = {}) {
      const shell = vi.fn();
      document.addEventListener("keydown", shell);
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
      await act(async () => {
        el.dispatchEvent(e);
      });
      document.removeEventListener("keydown", shell);
      return { genommen: e.defaultPrevented, shell: shell.mock.calls.length > 0 };
    }

    it("shows no hits, list or counter while nothing is filtered", async () => {
      await zeige(<HeuteBrain />);
      expect(zaehler()).toBe("");
      expect(fund()).toEqual([]);
      expect(status("alle").getAttribute("aria-pressed")).toBe("true");
      expect(status("alle").textContent).toBe("Alle 3");
      expect(qs('[data-testid="sternbild-suche-leeren"]')).toBeNull();
    });

    it("finds by title first, then by statement, alias and place", async () => {
      const g = graph();
      g.knoten[1].aliase = ["Atomgruppe am Gitterpunkt"];
      daten.aktuell = g;
      await zeige(<HeuteBrain />);
      await tippe("  GITTER ");
      expect(fund()).toEqual(["Gitter", "Basis"]);
      expect(punkte()).toEqual(["a", "b"]);
      expect(zaehler()).toBe("2 Treffer");
      await tippe("periodisch");
      expect(fund()).toEqual(["Gitter"]);
      expect(zaehler()).toBe("1 Treffer");
      await tippe("analysis");
      expect(fund()).toEqual(["Espresso"]);
    });

    it.each([
      ["title, typed without umlaut", "dampfung", "Dämpfung"],
      ["title, typed with umlaut", "DÄMPFUNG", "Dämpfung"],
      ["title, typed decomposed", "Dämpfung".normalize("NFD"), "Dämpfung"],
      ["title stored decomposed", "warme", "Wärme".normalize("NFD")],
      ["title, ß typed as ss", "grosse", "Größe"],
      ["title, typed with ß", "größe", "Größe"],
      ["alias", "ubung", "Espresso"],
      ["statement", "schliesst", "Espresso"],
      ["place", "festkorper", "Beispiel"],
    ])("ignores umlauts and ß in the %s", async (_wo, wert, titel) => {
      daten.aktuell = ansicht(
        [
          knoten("a", { titel: "Dämpfung", fach: "F2", thema: null }),
          knoten("b", { titel: "Wärme".normalize("NFD"), fach: "F2", thema: null }),
          knoten("c", { titel: "Größe", fach: "F2", thema: null }),
          knoten("d", { titel: "Espresso", aliase: ["Übung"], aussage: "Der Kreis schließt sich.", fach: null, thema: null }),
          knoten("e", { titel: "Beispiel", thema: null }),
        ],
        [{ ...FACH1, kurz: null, themen: [] }, FACH2],
      );
      await zeige(<HeuteBrain />);
      await tippe(wert);
      expect(fund()).toEqual([titel]);
    });

    it("keeps a hit in the title first when it is typed without umlauts", async () => {
      daten.aktuell = ansicht([
        knoten("a", { titel: "Reibung", aussage: "Reibung führt zu Dämpfung." }),
        knoten("b", { titel: "Dämpfung" }),
      ]);
      await zeige(<HeuteBrain />);
      await tippe("dampfung");
      expect(fund()).toEqual(["Dämpfung", "Reibung"]);
    });

    it("filters nothing for a search of blanks only", async () => {
      await zeige(<HeuteBrain />);
      await tippe("   ");
      expect(fund()).toEqual([]);
      expect(zaehler()).toBe("");
      expect(status("alle").textContent).toBe("Alle 3");
    });

    it("goes to the first hit with Enter and gives the keys back to the sky", async () => {
      await zeige(<HeuteBrain />);
      feld().focus();
      expect((await taste(feld(), "Enter")).genommen).toBe(false);
      await tippe("bas");
      await taste(feld(), "Enter");
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Basis");
      expect(document.activeElement).toBe(flaeche());
      expect(fund()).toEqual([]);
      // Esc closes the panel only; the search and its hits are still there.
      expect((await taste(flaeche(), "Escape")).genommen).toBe(true);
      expect(tafel()).toBeNull();
      expect(feld().value).toBe("bas");
      expect(fund()).toEqual(["Basis"]);
    });

    it("goes to a hit with one click, and a new search puts the panel away", async () => {
      await zeige(<HeuteBrain />);
      await tippe("espresso");
      await klicke(qs('[data-testid="sternbild-fund"] button')!);
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Espresso");
      expect(document.activeElement).toBe(flaeche());
      // The hit now lies where the camera put it: 40 % below the header, in the middle.
      await klicke(leinwand(), 0, 0);
      expect(tafel()).toBeNull();
      await klicke(leinwand(), 450, 96 + (600 - 96) * 0.4);
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Espresso");
      await tippe("gitter");
      expect(tafel()).toBeNull();
      expect(fund()).toEqual(["Gitter"]);
    });

    it("clears a filled field with Esc and leaves Esc alone in an empty one", async () => {
      await zeige(<HeuteBrain />);
      feld().focus();
      await tippe("gitter");
      expect(await taste(feld(), "Escape")).toEqual({ genommen: true, shell: false });
      expect(feld().value).toBe("");
      expect(document.activeElement).toBe(feld());
      expect(await taste(feld(), "Escape")).toEqual({ genommen: false, shell: true });
      await tippe("gitter");
      feld().blur();
      await klicke(qs('[data-testid="sternbild-suche-leeren"]')!);
      expect(feld().value).toBe("");
      expect(document.activeElement).toBe(feld());
    });

    it.each([{ isComposing: true }, { keyCode: 229 }])(
      "leaves Escape and Enter in the search field to the IME while composing (%o)",
      async (ime) => {
        const amFenster = vi.fn();
        window.addEventListener("keydown", amFenster);
        try {
          await zeige(<HeuteBrain />);
          feld().focus();
          await tippe("bas");
          expect(fund()).toEqual(["Basis"]);

          expect(await taste(feld(), "Escape", ime)).toEqual({ genommen: false, shell: false });
          expect(feld().value).toBe("bas");
          expect(fund()).toEqual(["Basis"]);
          expect(amFenster).not.toHaveBeenCalled();

          expect((await taste(feld(), "Enter", ime)).genommen).toBe(false);
          expect(tafel()).toBeNull();
          expect(document.activeElement).toBe(feld());
          expect(fund()).toEqual(["Basis"]);

          await tippe("");
          amFenster.mockClear();
          expect(await taste(feld(), "Escape", ime)).toEqual({ genommen: false, shell: false });
          expect(amFenster).not.toHaveBeenCalled();
        } finally {
          window.removeEventListener("keydown", amFenster);
        }
      },
    );

    it.each([{ isComposing: true }, { keyCode: 229 }])(
      "leaves Escape on the sky to the IME while composing (%o)",
      async (ime) => {
        const amFenster = vi.fn();
        window.addEventListener("keydown", amFenster);
        try {
          await zeige(<HeuteBrain />);
          expect(await taste(flaeche(), "Escape", ime)).toEqual({ genommen: false, shell: false });
          expect(amFenster).not.toHaveBeenCalled();

          await klicke(qs('canvas [data-knoten="a"]')!);
          expect(tafel()).not.toBeNull();
          expect(await taste(flaeche(), "Escape", ime)).toEqual({ genommen: false, shell: false });
          expect(tafel()).not.toBeNull();
          expect(amFenster).not.toHaveBeenCalled();
        } finally {
          window.removeEventListener("keydown", amFenster);
        }
      },
    );

    it("keeps signs and arrows typed into the field away from the sky", async () => {
      await zeige(<HeuteBrain />);
      for (const key of ["+", "-", "0", "ArrowLeft", "ArrowDown"]) {
        expect((await taste(feld(), key)).genommen).toBe(false);
      }
      expect(tafel()).toBeNull();
    });

    it("filters by star color and counts within the search", async () => {
      await zeige(<HeuteBrain />);
      expect(["offen", "gefuehrt", "allein"].map((s) => status(s).textContent)).toEqual(["Offen 1", "Lücken 1", "Sicher 1"]);
      await klicke(status("gefuehrt"));
      expect(punkte()).toEqual(["b"]);
      expect(fund()).toEqual(["Basis"]);
      await tippe("e4");
      expect(["alle", "offen", "gefuehrt", "allein"].map((s) => status(s).textContent)).toEqual(["Alle 2", "Offen 0", "Lücken 1", "Sicher 1"]);
      expect(zaehler()).toBe("1 Treffer");
    });

    it("keeps a selection that fits the filter and drops one that does not", async () => {
      await zeige(<HeuteBrain />);
      await klicke(qs('canvas [data-knoten="a"]')!);
      await klicke(status("allein"));
      expect(tafel()!.querySelector("h2")?.textContent).toBe("Gitter");
      await klicke(status("offen"));
      expect(tafel()).toBeNull();
      expect(punkte()).toEqual(["d"]);
    });

    it("walks with the arrows through the hits only", async () => {
      await zeige(<HeuteBrain />);
      await klicke(status("gefuehrt"));
      for (const key of ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"]) {
        await taste(flaeche(), key);
        expect(tafel()!.querySelector("h2")?.textContent).toBe("Basis");
      }
    });

    it("says what was not found and resets everything with one click", async () => {
      await zeige(<HeuteBrain />);
      await klicke(status("offen"));
      await tippe("gitter");
      expect(leer()!.textContent).toContain("Keine Treffer für „gitter“ in Offen.");
      expect(punkte()).toEqual([]);
      expect((await taste(flaeche(), "ArrowDown")).genommen).toBe(true);
      expect(tafel()).toBeNull();
      await klicke(knopf("Filter zurücksetzen"));
      expect(leer()).toBeNull();
      expect(feld().value).toBe("");
      expect(status("alle").getAttribute("aria-pressed")).toBe("true");
      expect(document.activeElement).toBe(feld());
      expect(punkte().length).toBe(3);
    });

    it("searches within what fades", async () => {
      const blass = (id: string, titel: string) =>
        knoten(id, { titel, stand: stand({ staerke: 0.7, koennen: "wackelig", zuletzt: "2026-10-01", frische: "verblasst" }) });
      daten.aktuell = ansicht([blass("a", "Gitter"), blass("b", "Basis"), knoten("c", { titel: "Basisvektor" })]);
      await zeige(<HeuteBrain />);
      await klicke(knopf("Was verblasst"));
      await tippe("basis");
      expect(zaehler()).toBe("1 Treffer");
      expect([...tafel()!.querySelectorAll("li button > span:first-child")].map((s) => s.textContent)).toEqual(["Basis"]);
      await tippe("nichts");
      expect(leer()).not.toBeNull();
      expect(tafel()).toBeNull();
    });
  });

  describe("on the sky of Heute", () => {
    it("loads its own data, leaves the keyboard alone and leads to the whole brain", async () => {
      const oeffneKnoten = vi.fn();
      await zeige(<HeuteBrain />, { oeffneKnoten });
      expect(qs("h2")?.textContent).toBe("Dein Brain");
      expect(punkte().sort()).toEqual(["a", "b", "d"]);
      expect(document.activeElement).toBe(document.body);
      expect(qs(".sternbild-zoom")).toBeNull();
      await klicke(qs('canvas [data-knoten="a"]')!);
      await klicke(knopf("Im Gehirn öffnen"));
      expect(oeffneKnoten).toHaveBeenCalledWith("a");
    });

    it("stays calm in an empty vault", async () => {
      daten.aktuell = ansicht([]);
      await zeige(<HeuteBrain />);
      expect(qs('[data-testid="sternbild-leer"]')?.textContent).toContain("sobald es Knoten gibt");
      expect(qs("canvas")).toBeNull();
    });

    it("says so when the data does not come", async () => {
      const { gehirnAnsicht } = await import("../api");
      vi.mocked(gehirnAnsicht).mockRejectedValueOnce("Kaputt");
      await zeige(<HeuteBrain />);
      expect(qs('[data-testid="sternbild-fehler"]')).not.toBeNull();
      expect(ziel.textContent).not.toContain("Kaputt");
    });
  });
});
