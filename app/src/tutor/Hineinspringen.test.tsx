// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Blatt } from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import type { BlattTeil } from "../../../typen/BlattTeil";
import { blattReihenfolge, Hineinspringen, oeffneBrett, planAusBlatt } from "./Hineinspringen";
import { strukturBus } from "./strukturBus";

const m = vi.hoisted(() => ({
  alleBlaetter: vi.fn(),
  whiteboardsListe: vi.fn(),
  whiteboardOeffnen: vi.fn(),
  stand: vi.fn(),
  oeffne: vi.fn(),
  lies: vi.fn(),
  planWeiter: vi.fn(),
  go: vi.fn(),
  blattDatei: vi.fn(),
  blattWhiteboard: vi.fn(),
  halteBrett: vi.fn(),
  starteBrett: vi.fn(),
  ladeAbspiel: vi.fn(),
  abKachel: vi.fn(),
  setze: vi.fn(),
  zustand: vi.fn(),
  frisch: vi.fn(),
}));
vi.mock("../api", () => ({ alleBlaetter: m.alleBlaetter }));
vi.mock("../brett/api", () => ({ whiteboardsListe: m.whiteboardsListe, whiteboardOeffnen: m.whiteboardOeffnen }));
vi.mock("../brett/lektion", () => ({
  abKachel: m.abKachel,
  halteBrett: m.halteBrett,
  ladeAbspiel: m.ladeAbspiel,
  lektionApi: { stand: m.stand },
  lektionFenster: { oeffne: m.oeffne },
  plan: { lies: m.lies },
  planWeiter: m.planWeiter,
  starteBrett: m.starteBrett,
}));
vi.mock("../brett/uebung", () => ({ uebungApi: { go: m.go } }));
vi.mock("../brett/seite", () => ({ tutorBrett: { setze: m.setze, zustand: m.zustand } }));
vi.mock("../cortex/aufgaben", () => ({ blattDatei: m.blattDatei, blattWhiteboard: m.blattWhiteboard }));
vi.mock("./frei/steuerung", () => ({ freiSteuerung: { frisch: m.frisch } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const teil = (nr: string, stand: BlattTeil["stand"] = "offen", titel: string | null = null): BlattTeil => ({
  nr,
  titel,
  punkte: 1,
  abgabe: null,
  abgabe_ab: null,
  stand,
  uebung: "offen",
  zweck: "koennen",
  am: null,
  wieder: false,
  themen: [],
  quelle: null,
  link: null,
  hinweise: [],
  lektionen: [],
  notizen: [],
  ansatz: null,
});

const blatt = (id: string, teile: BlattTeil[], mehr: Partial<Blatt> = {}): Blatt => ({
  id,
  titel: `Blatt ${id}`,
  fach: "optik",
  abgabe: null,
  abgabe_ab: null,
  link: `${id}.pdf`,
  zweck: "koennen",
  frist: null,
  teile,
  offen: teile.filter((t) => t.stand === "offen").length,
  allein: 0,
  hilfe: 0,
  ...mehr,
});

describe("plan from a sheet", () => {
  it("groups the parts under their task and begins at the first part to do", () => {
    const b = blatt("8", [teil("1a", "allein"), teil("1b", "offen", "Frequenz"), teil("1c"), teil("2"), teil("3a")]);
    expect(planAusBlatt(b)).toEqual({
      plan: {
        titel: "Blatt 8",
        schritte: [
          { titel: "Aufgabe 1", teile: ["b) Frequenz", "c)"] },
          { titel: "Aufgabe 2" },
          { titel: "Aufgabe 3", teile: ["a)"] },
        ],
      },
      aufgaben: [1, 2, 3],
    });
  });

  it("takes the whole sheet when everything is done, and none without numbers", () => {
    expect(planAusBlatt(blatt("1", [teil("1", "allein"), teil("2", "hilfe")]))?.aufgaben).toEqual([1, 2]);
    expect(planAusBlatt(blatt("1", [teil("Bonus")]))).toBeNull();
    expect(planAusBlatt(blatt("1", []))).toBeNull();
  });

  it("puts open sheets first, the nearest deadline first", () => {
    const fertig = blatt("f", [teil("1", "allein")]);
    const spaet = blatt("s", [teil("1")], { frist: { bis: "2026-12-20", ab: null, tage: 17 } });
    const bald = blatt("b", [teil("1")], { frist: { bis: "2026-12-05", ab: null, tage: 2 } });
    const vorbei = blatt("v", [teil("1")], { frist: { bis: "2026-12-01", ab: null, tage: -2 } });
    expect(blattReihenfolge([["Optik", fertig], ["Optik", vorbei], ["Optik", spaet], ["Optik", bald]]).map(([, b]) => b.id)).toEqual(["b", "s", "v", "f"]);
  });
});

describe("Gleich hineinspringen", () => {
  let root: Root;
  let box: HTMLDivElement;
  const nav = { geheZu: vi.fn() };
  const onZu = vi.fn();
  const B8 = blatt("8", [teil("1a", "allein"), teil("1b")]);

  beforeEach(() => {
    strukturBus.schliesse();
    Object.values(m).forEach((f) => f.mockReset().mockResolvedValue(undefined));
    m.zustand.mockReturnValue(null);
    m.halteBrett.mockReturnValue(undefined);
    nav.geheZu.mockReset();
    onZu.mockReset();
    m.alleBlaetter.mockResolvedValue([["Optik", B8]]);
    m.blattDatei.mockResolvedValue({ vault: "v", datei: { kennung: "d8", pfad: "Optik/Blatt 8.pdf" } });
    m.whiteboardOeffnen.mockResolvedValue({ id: "w1", titel: "Blatt 8" });
    m.go.mockResolvedValue({ kopf: { id: "neu", titel: "Blatt 8" } });
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    strukturBus.schliesse();
  });

  async function zeige(art: "uebung" | "lektion" = "uebung") {
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav as unknown as Navigation}>
          <Hineinspringen art={art} onZu={onZu} />
        </NavigationKontext.Provider>,
      );
    });
    await act(async () => {});
  }

  const ziele = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="sprung-liste"] button')];

  async function klick(text: string) {
    const k = ziele().find((b) => b.textContent?.includes(text));
    expect(k).toBeDefined();
    await act(async () => k!.click());
  }

  it("goes straight back into the running exercise of the sheet", async () => {
    m.blattWhiteboard.mockResolvedValue({ id: "w1", titel: "Blatt 8" });
    m.stand.mockResolvedValue({ ablauf: "uebung", fertig: false });
    await zeige();
    await klick("Blatt 8");
    expect(m.whiteboardOeffnen).toHaveBeenCalledWith("w1");
    expect(m.setze).toHaveBeenCalledWith({ art: "brett", brett: "w1", titel: "Blatt 8" });
    expect(strukturBus.stand()).toMatchObject({ modus: "uebung", brettId: "w1", titel: "Blatt 8" });
    expect(m.go).not.toHaveBeenCalled();
    expect(nav.geheZu).toHaveBeenCalledWith("tutor");
    expect(onZu).toHaveBeenCalled();
  });

  it("begins a new exercise at once, without a preparation, at the first open part", async () => {
    m.blattWhiteboard.mockResolvedValue(null);
    await zeige();
    await klick("Blatt 8");
    expect(m.go).toHaveBeenCalledWith(
      { cortex: null, blatt: "d8", aufgaben: [1], theorie_zuerst: false, selbst: true, pruefung: "8" },
      { titel: "Blatt 8", schritte: [{ titel: "Aufgabe 1", teile: ["b)"] }] },
      null,
    );
    expect(m.setze).toHaveBeenCalledWith({ art: "brett", brett: "neu", titel: "Blatt 8" });
    expect(strukturBus.stand()).toMatchObject({ modus: "uebung", brettId: "neu", titel: "Blatt 8", aufgabeIdx: 1 });
    expect(m.planWeiter).toHaveBeenCalledWith("neu");
    expect(nav.geheZu).toHaveBeenCalledWith("tutor");
  });

  it("begins anew when the sheet's exercise is finished", async () => {
    m.blattWhiteboard.mockResolvedValue({ id: "w1", titel: "Blatt 8" });
    m.stand.mockResolvedValue({ ablauf: "uebung", fertig: true });
    await zeige();
    await klick("Blatt 8");
    expect(m.go).toHaveBeenCalled();
    expect(m.whiteboardOeffnen).not.toHaveBeenCalled();
  });

  it("says why when the sheet's file is missing and stays open", async () => {
    m.blattDatei.mockResolvedValue(null);
    await zeige();
    await klick("Blatt 8");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("liegt nicht auf diesem Gerät");
    expect(nav.geheZu).not.toHaveBeenCalled();
    expect(onZu).not.toHaveBeenCalled();
  });

  it("lists lesson boards, unfinished first, and opens one", async () => {
    m.whiteboardsListe.mockResolvedValue([
      { id: "l1", titel: "Brechung", cortex: "", zuletzt: "" },
      { id: "u1", titel: "Blatt 8", cortex: "", zuletzt: "" },
      { id: "l2", titel: "Beugung", cortex: "", zuletzt: "" },
    ]);
    m.stand.mockImplementation(async (id: string) =>
      id === "u1" ? { ablauf: "uebung", fertig: false } : { ablauf: "lektion", fertig: id === "l1" },
    );
    m.whiteboardOeffnen.mockResolvedValue({ id: "l2", titel: "Beugung" });
    await zeige("lektion");
    expect(ziele().map((b) => b.querySelector("span")?.textContent)).toEqual(["Beugung", "Brechung"]);
    await klick("Beugung");
    expect(m.whiteboardOeffnen).toHaveBeenCalledWith("l2");
    expect(strukturBus.stand()).toMatchObject({ modus: "lektion", brettId: "l2", titel: "Beugung" });
    expect(nav.geheZu).toHaveBeenCalledWith("tutor");
  });

  it("closes StrukturArbeitsflaeche when opening a free whiteboard via oeffneBrett (UE1806)", async () => {
    strukturBus.oeffne("lektion", { kapitelIdx: 1 });
    m.whiteboardOeffnen.mockResolvedValue({ id: "wb-frei", titel: "Freies Brett" });
    m.stand.mockResolvedValue(null);
    await oeffneBrett("wb-frei");
    expect(m.setze).toHaveBeenCalledWith({ art: "brett", brett: "wb-frei", titel: "Freies Brett" });
    expect(strukturBus.stand().modus).toBeNull();
  });

  it("opens the lesson window for a new lesson", async () => {
    m.whiteboardsListe.mockResolvedValue([]);
    await zeige("lektion");
    const neu = [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Neue Lektion"))!;
    await act(async () => neu.click());
    expect(m.oeffne).toHaveBeenCalledWith({ cortex: null });
    expect(nav.geheZu).toHaveBeenCalledWith("tutor");
  });

  it("SL2239: shows exact progress on paused lessons and lets the learner jump directly into a chosen chapter", async () => {
    const stand = {
      plan: "P-ED",
      ablauf: "lektion",
      fertig: false,
      selbst: false,
      abschnitte: "A-ED",
      schritte: [
        { titel: "Elektrostatik", stand: "besucht", teile: [] },
        { titel: "Magnetostatik", stand: "aktuell", teile: [] },
        { titel: "Induktion", stand: "kommend", teile: [] },
      ],
    };
    m.whiteboardsListe.mockResolvedValue([{ id: "l-ed", titel: "Elektrodynamik", cortex: "T3", zuletzt: "" }]);
    m.stand.mockResolvedValue(stand);
    m.whiteboardOeffnen.mockResolvedValue({ id: "l-ed", titel: "Elektrodynamik", cortex: "T3" });

    await zeige("lektion");
    const zeile = document.querySelector<HTMLButtonElement>('[data-testid="sprung-liste"] .sprung-ziel');
    expect(zeile?.textContent).toContain("Elektrodynamik");
    expect(zeile?.textContent).toContain("Schritt 2/3: Magnetostatik");

    // Expand chapter picker and jump directly to chapter 3 ("Induktion").
    const kapitelKnopf = document.querySelector<HTMLButtonElement>('[data-testid="sprung-kapitel-toggle-l-ed"]');
    expect(kapitelKnopf).not.toBeNull();
    await act(async () => kapitelKnopf!.click());

    const kapitelBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="sprung-kapitel-liste-l-ed"] button')];
    expect(kapitelBtns.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Elektrostatik"),
      expect.stringContaining("Magnetostatik"),
      expect.stringContaining("Induktion"),
    ]);

    await act(async () => kapitelBtns[2].click());
    expect(m.starteBrett).toHaveBeenCalledWith("l-ed");
    expect(m.whiteboardOeffnen).toHaveBeenCalledWith("l-ed");
    expect(m.abKachel).toHaveBeenCalledWith("l-ed", 3, true);
    expect(strukturBus.stand()).toMatchObject({ modus: "lektion", brettId: "l-ed", kapitelIdx: 2 });
    expect(nav.geheZu).toHaveBeenCalledWith("tutor");
    expect(onZu).toHaveBeenCalled();
  });
});
