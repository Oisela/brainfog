// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Auswertung, FachZeile } from "../api";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import type { LektionKurz } from "../lernen/typen";
import type { Schwaeche, SteuerLage, SteuerZiel } from "../steuerung/api";
import { gemischtQueue } from "../steuerung/gemischt";
import { FachAnsicht } from "./Faecher";
import { Probepruefung } from "./Probepruefung";

const stand = vi.hoisted(() => ({ lage: null as unknown, auswertung: null as unknown, jetzt: null as unknown }));

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  altpruefungen: vi.fn(async () => ({
    pruefungen: [],
    heatmap: { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 },
    vorschlag: null,
    kaputt: [],
  })),
  appletsListe: vi.fn(async () => []),
  fachJetzt: vi.fn(async () => stand.jetzt),
  blaetter: vi.fn(async () => []),
  probeUhr: vi.fn(async () => ({
    gerechnet_s: 10,
    pausiert_s: 0,
    limit_s: 60,
    rest_s: 50,
    ueberzogen_s: 0,
    laeuft: false,
    abgegeben: true,
  })),
  probeAuswertung: vi.fn(async () => stand.auswertung),
}));

vi.mock("../steuerung/api", async (original) => ({
  ...(await original<typeof import("../steuerung/api")>()),
  steuerungLage: vi.fn(async () => stand.lage),
  steuerungProbe: vi.fn(async () => stand.lage),
}));

const AUFGABE = { art: "lektion", lektion: "L2", titel: "Griff", thema: "T1", schritt: null, aufgabe: true } as const;

const SCHWAECHE: Schwaeche = {
  thema: "T1",
  titel: "Akkorde",
  fach: "F1",
  hakt: "fluechtigkeit",
  aus_probe: true,
  gruende: ["In der Probe „P“ hat Teilaufgabe 1 gehakt."],
  notizen: [],
  knoten: [],
  ziel: AUFGABE,
};

function lage(teil: Partial<SteuerLage> = {}): SteuerLage {
  return { schwaechen: [], naechstes: [], muster: [], uebungen: [], ohne_thema: [], hat_belege: true, ...teil };
}

const uebung = (id: string, titel: string, warum: string | null, vorn: boolean) => ({
  lektion: id,
  titel,
  thema: "T1",
  rolle: "uebung",
  dran: true,
  vorn,
  warum,
});

const FACH: FachZeile = {
  id: "F1",
  titel: "Gitarre",
  kurz: null,
  datum: null,
  tage_bis: null,
  themen: [
    {
      id: "T1",
      titel: "Akkorde",
      kapitel: 1,
      kapitel_titel: "Grundlagen",
      nr: "1",
      verteilung: { c: 0, h: 0, a_vorlaeufig: 0, a: 0, offen: 1 },
      stufe: null,
    },
  ],
};

function lektion(id: string, titel: string): LektionKurz {
  return {
    id,
    titel,
    fach: "F1",
    thema: "T1",
    rolle: "uebung",
    dauer_min: null,
    stufe: "C",
    begonnen: false,
    abgeschlossen: false,
    zuletzt: null,
  } as LektionKurz;
}

const nav: Navigation = {
  lernpfad: vi.fn(),
  lernZiel: null,
  alleLektionen: () => {},
  oeffneFach: () => {},
  fachZiel: null,
  oeffneKnoten: () => {},
  knotenZiel: null,
  geheZu: vi.fn(),
  leistenKlick: 0,
};

async function zeige(inhalt: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(<NavigationKontext.Provider value={nav}>{inhalt}</NavigationKontext.Provider>));
  await act(async () => {});
  return {
    wurzel,
    knopf: (text: string) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!,
    ende: async () => {
      await act(async () => root.unmount());
      wurzel.remove();
    },
  };
}

function ansicht(lektionen: LektionKurz[]) {
  return (
    <FachAnsicht
      fach={FACH}
      index={0}
      start={{ fach: "F1", reiter: "stufen" }}
      onZurueck={() => {}}
      onLernpfad={() => {}}
      onProbe={() => {}}
      version={0}
      lektionen={lektionen}
    />
  );
}

describe("Fach-Ansicht", () => {
  it("shows one button with its reason and moves the tasks of a result up", async () => {
    stand.lage = lage({
      schwaechen: [SCHWAECHE],
      uebungen: [uebung("L2", "Griff", "Das Thema hat in der Probe gehakt.", true), uebung("L1", "Anschlag", null, false)],
    });
    stand.jetzt = { jetzt: { ziel: AUFGABE, grund: "In der Probe „P“ hat Teilaufgabe 1 gehakt." }, gemischt: [] };
    const v = await zeige(ansicht([lektion("L1", "Anschlag"), lektion("L2", "Griff")]));
    expect(v.wurzel.querySelectorAll('[data-testid="jetzt"]')).toHaveLength(1);
    expect(v.wurzel.querySelector('[data-testid="jetzt"]')?.textContent).toContain("Griff");
    expect(v.wurzel.querySelector('[data-testid="jetzt"]')?.textContent).toContain("Teilaufgabe 1");
    expect(v.wurzel.querySelector('[data-testid="schwaeche"]')).toBeNull();
    expect(v.wurzel.querySelector(".weiter-karte")).toBeNull();
    await act(async () => v.wurzel.querySelector<HTMLButtonElement>("button.aufgaben-knopf")!.click());
    const zeilen = [...v.wurzel.querySelectorAll(".thema-aufgaben li")].map((z) => z.textContent);
    expect(zeilen[0]).toContain("Griff");
    expect(zeilen[0]).toContain("Das Thema hat in der Probe gehakt.");
    expect(zeilen[1]).toContain("Anschlag");
    await v.ende();
  });

  it("says nothing without anything to go on", async () => {
    stand.lage = lage({ hat_belege: false });
    stand.jetzt = { jetzt: null, gemischt: [] };
    const v = await zeige(ansicht([]));
    expect(v.wurzel.querySelector('[data-testid="was-dran"]')).toBeNull();
    expect(v.wurzel.querySelector('[data-testid="jetzt"]')).toBeNull();
    await v.ende();
  });

  it("opens a sheet in the view, and all tasks stand under Aufgaben without any past exam", async () => {
    stand.lage = lage({ uebungen: [uebung("L1", "Anschlag", null, false)] });
    stand.jetzt = {
      jetzt: { ziel: { art: "blatt", blatt: "B1", titel: "Blatt 2", fach: "F1", nr: null }, grund: "Abgabe morgen, 2 offen." },
      gemischt: [AUFGABE],
    };
    const v = await zeige(ansicht([lektion("L1", "Anschlag")]));
    expect(v.wurzel.querySelector('[data-testid="jetzt"]')?.textContent).toContain("Abgabe morgen, 2 offen.");
    await act(async () => v.wurzel.querySelector<HTMLButtonElement>('[data-testid="jetzt-knopf"]')!.click());
    expect(v.wurzel.querySelector('[aria-label="Mehr"] [role="tab"][aria-selected="true"]')?.textContent).toBe("Aufgaben");
    expect(v.wurzel.querySelector('[data-testid="alle-aufgaben"]')?.textContent).toContain("Anschlag");
    await act(async () => v.wurzel.querySelector<HTMLButtonElement>('[data-testid="gemischt-starten"]')!.click());
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Griff", lektion: "L2", uebung: true });
    await v.ende();
  });

  it("queues all remaining tasks when clicking 'Gemischt starten' (#1728)", async () => {
    const zweite: SteuerZiel = { art: "lektion", lektion: "L1", titel: "Anschlag", thema: "T1", schritt: null, aufgabe: true };
    stand.lage = lage({ uebungen: [uebung("L1", "Anschlag", null, false), uebung("L2", "Griff", null, false)] });
    stand.jetzt = {
      jetzt: { ziel: { art: "blatt", blatt: "B1", titel: "Blatt 2", fach: "F1", nr: null }, grund: "Abgabe morgen, 2 offen." },
      gemischt: [AUFGABE, zweite],
    };
    const v = await zeige(ansicht([lektion("L1", "Anschlag"), lektion("L2", "Griff")]));
    await act(async () => v.wurzel.querySelector<HTMLButtonElement>('[data-testid="jetzt-knopf"]')!.click());
    await act(async () => v.wurzel.querySelector<HTMLButtonElement>('[data-testid="gemischt-starten"]')!.click());
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Griff", lektion: "L2", uebung: true });
    expect(gemischtQueue.zustand()).toEqual({ aktuell: AUFGABE, rest: [zweite] });
    gemischtQueue.leere();
    await v.ende();
  });
});

describe("nach der Probe", () => {
  const AUSWERTUNG = {
    probe: "PR1",
    pruefung: "P1",
    max: 10,
    erwartet: 8,
    erreicht: 2,
    differenz: -6,
    minuten: 30,
    pause_min: 0,
    ueberzogen_min: 0,
    minuten_pro_punkt: null,
    soll_minuten_pro_punkt: null,
    teilaufgaben: [{ nr: "1", max: 10, erreicht: 2, erwartet: null, familie: null, fehler: null, notiz: null }],
    offen: [],
    vollstaendig: true,
    pro_familie: [],
    fehler: {},
    ignoriert: [],
    note: null,
  } as unknown as Auswertung;

  it("says what follows from it, and the button leaves the mock exam for the task", async () => {
    stand.auswertung = AUSWERTUNG;
    stand.lage = lage({ schwaechen: [SCHWAECHE] });
    const onEnde = vi.fn();
    const v = await zeige(<Probepruefung ziel={{ art: "weiter", probe: "PR1", titel: "P" }} onEnde={onEnde} />);
    expect(v.wurzel.querySelector('[data-testid="schwaeche"]')?.textContent).toContain("Akkorde");
    await act(async () => v.knopf("Aufgabe üben").click());
    expect(onEnde).toHaveBeenCalled();
    expect(nav.lernpfad).toHaveBeenCalledWith({ thema: "T1", titel: "Griff", lektion: "L2", uebung: true });
    await v.ende();
  });

  it("stays quiet when nothing stumbled", async () => {
    stand.lage = lage();
    const v = await zeige(<Probepruefung ziel={{ art: "weiter", probe: "PR1", titel: "P" }} onEnde={() => {}} />);
    expect(v.wurzel.querySelector('[data-testid="was-dran-ruhig"]')?.textContent).toContain("nichts gehakt");
    await v.ende();
  });
});
