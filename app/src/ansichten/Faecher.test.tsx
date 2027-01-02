// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { altpruefungen, blaetter, faecherUebersicht, kapitelTitelSetzen, prioSetzen, themenTauschen, type AnschauenThema, type AppletZeile, type FachZeile, type Stufe } from "../api";
import type { FachZiel, LernZiel } from "../layout/navigation";
import { lektionFenster } from "../brett/lektion";
import { fachFarbeSetzen, fristenLaden, type ThemenBlock } from "../cortex/fachApi";
import { Dialog } from "../design/Dialog";
import { aktiverPapierHex, hexZuRgb, kontrastVerhaeltnis } from "../einstellungen/darstellung";
import { ansichtCache } from "../layout/ansichtCache";
import { fachFarbe, Faecher, FachAnsicht } from "./Faecher";

// Past exams load through Tauri; the list view itself is tested in Altpruefungen.rahmen.test.tsx.
vi.mock("./Altpruefungen", () => ({
  Altpruefungen: ({ blattZiel }: { blattZiel?: string | null }) => (
    <p data-testid="altpruefungen-attrappe" data-blatt={blattZiel ?? ""}>
      Altprüfungen-Liste
    </p>
  ),
}));
// The stage loads the applet through Tauri; here it only has to show which one was opened.
vi.mock("../lernen/AppletBuehne", () => ({
  AppletBuehne: ({ appletKey, titel }: { appletKey: string; titel: string }) => (
    <p className="buehne-attrappe">
      {appletKey}: {titel}
    </p>
  ),
}));
const appletDaten = vi.hoisted(() => ({ liste: [] as AppletZeile[] }));
const anschauenDaten = vi.hoisted(() => ({ liste: [] as AnschauenThema[], gezeigt: [] as [string, string][] }));
const leseDaten = vi.hoisted(() => ({ plan: null as unknown, fehler: null as string | null }));
const vaultDaten = vi.hoisted(() => ({ root: "test" }));
vi.mock("../vault", () => ({ useVault: () => ({ vault: { root: vaultDaten.root } }) }));
vi.mock("../cortex/befehle", async (original) => ({
  ...(await original<typeof import("../cortex/befehle")>()),
  cortexThemen: vi.fn(async (id: string) => ({
    themen: [],
    bereit: { muss: id === "F-E4" ? 2 : 3, bereit: 1, gesehen: 1, tage_bis: 15 },
    raten: { muss: 0.95, behalten: 0.9, nicht_vergessen: 0.8 },
  })),
  quellenRang: vi.fn(async (id: string) => ({
    fach: id,
    hauptskriptum: null,
    hat_leseplan: false,
    quellen: [],
  })),
}));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  faecherUebersicht: vi.fn(async () => ({ faecher: [fach, anderesFach], kaputt: [] })),
  wirkungen: vi.fn(async () => []),
  blaetter: vi.fn(async (id: string) => id === "F-E4" ? [blatt("B3", id), blatt("B2", id), blatt(`B-${id}`, id)] : [blatt(`B-${id}`, id)]),
  appletsListe: vi.fn(async () => appletDaten.liste),
  anschauen: vi.fn(async () => anschauenDaten.liste),
  anschauenZeigen: vi.fn(async (art: string, ziel: string) => {
    anschauenDaten.gezeigt.push([art, ziel]);
  }),
  leseplan: vi.fn(async () => {
    if (leseDaten.fehler) throw leseDaten.fehler;
    return leseDaten.plan;
  }),
  themenTauschen: vi.fn(async () => {}),
  blattNeu: vi.fn(async () => "B-NEU"),
  prioSetzen: vi.fn(async () => {}),
  kapitelTitelSetzen: vi.fn(async () => {}),
  altpruefungen: vi.fn(async () => ({
    pruefungen: [
      {
        id: "P1",
        titel: "Prüfung März 2025",
        datum: "2025-03-01",
        art: "pruefung",
        dauer_min: 90,
        max: 20,
        unberuehrt: false,
        teilaufgaben: [{ nr: "1a", punkte: 6, typ: null, familie: null, hauptknoten: null, themen: ["T-GITTER"] }],
      },
      ...[["B3", "Kapitel 2"], ["B2", "Kapitel 1: Kristallstruktur"]].map(([id, kapitel]) => ({
        id, art: "uebung", teilaufgaben: [{ nr: "1", kapitel: [kapitel] }],
      })),
    ],
    heatmap: { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 },
    vorschlag: null,
    kaputt: [],
  })),
}));

const blockDaten = vi.hoisted(() => ({ liste: [] as unknown[], pause: [] as [string, boolean][] }));
vi.mock("../cortex/fachApi", async (original) => ({
  ...(await original<typeof import("../cortex/fachApi")>()),
  lernmittelListe: vi.fn(async () => []),
  aufsparenOffen: vi.fn(async () => []),
  tauriKartenSeiteApi: {
    geordnet: vi.fn(async () => kartenDaten.zeilen),
    zumVerbessern: vi.fn(async () => ({ karten: [], auftrag: null })),
    vorschlaegeLesen: vi.fn(async () => []),
    entscheiden: vi.fn(async () => null),
  },
  themenBloecke: vi.fn(async () => blockDaten.liste),
  fristenLaden: vi.fn(async () => []),
  fachFarbeSetzen: vi.fn(async () => {}),
  fachPauseSetzen: vi.fn(async (id: string, an: boolean) => {
    blockDaten.pause.push([id, an]);
  }),
}));
vi.mock("../tag/api", async (original) => ({
  ...(await original<typeof import("../tag/api")>()),
  tauriTagApi: { woche: vi.fn(async () => null), punktAbhaken: vi.fn(async () => {}) },
}));

const kartenDaten = vi.hoisted(() => ({ zeilen: [] as unknown[] }));
// P1 + P2: both ways in open the same wizard; its own tests cover the steps and prompt.
vi.mock("../plan-wizard/api", () => ({
  tauriPlanWizardApi: {
    faecher: async () => [],
    brain: async () => ({ nutzer_gedaechtnis: { cortex_lernregeln: {}, globale_erfahrungen: [], cortex_erfahrungen: {} } }),
    plan: async () => ({ tag: "2026-12-11", plan: null, vorschlaege: [], titel: {} }),
    aenderungen: async () => ({ hinweis: false, gruende: [], schritte: [], letzter_abgleich: null, snooze_bis: null, gesnoozt: false }),
    snoozeSetzen: async () => {},
  },
}));

vi.mock("../wiederholen/api", async (original) => ({
  ...(await original<typeof import("../wiederholen/api")>()),
  kartenListe: vi.fn(async () => kartenDaten.zeilen),
}));

const leer = { c: 0, h: 0, a_vorlaeufig: 0, a: 0, offen: 1 };
const thema = (id: string, titel: string, kapitel: number | null, nr: string | null, stufe: Stufe | null) => ({
  id,
  titel,
  kapitel,
  kapitel_titel: kapitel === 1 ? "Kristallstruktur" : null,
  nr,
  verteilung: leer,
  stufe,
});
const fach: FachZeile = {
  id: "F-E4",
  titel: "E4 Festkörperphysik",
  kurz: "E4",
  datum: "2026-11-13",
  termin: "2026-11-13",
  tage_bis: 15,
  themen: [
    thema("T-GITTER", "Gitter", 1, "1", "A"),
    thema("T-MILLER", "Miller-Indizes", 1, "2", null),
    thema("T-KETTE", "Lineare Kette", 2, "1", "C"),
  ],
};
const anderesFach = { ...fach, id: "F-OPTIK", titel: "Optik", themen: [thema("T-LINSEN", "Linsen", 3, "1", null)] };
const blatt = (id: string, fach: string) => ({
  id, fach, titel: `Blatt ${id.slice(1).replace(/^-/, "")}`, link: null, frist: null, teile: [], allein: 0, hilfe: 0, offen: 0,
});

async function zeige(el: ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  return { wurzel, ende: () => act(async () => root.unmount()) };
}

function reiterNamen(wurzel: HTMLElement): (string | null)[] {
  return [...wurzel.querySelectorAll('.fach-reiter [role="tab"]')].map((x) => x.getAttribute("aria-label"));
}

function offenerReiter(wurzel: HTMLElement): string | null | undefined {
  return wurzel.querySelector('.fach-reiter [role="tab"][aria-selected="true"]')?.getAttribute("aria-label");
}

/** The parts behind "Mehr" and the one shown. */
function mehrNamen(wurzel: HTMLElement): (string | null)[] {
  return [...wurzel.querySelectorAll('[aria-label="Mehr"] [role="tab"]')].map((x) => x.textContent);
}
function offenesMehr(wurzel: HTMLElement): string | null | undefined {
  return wurzel.querySelector('[aria-label="Mehr"] [role="tab"][aria-selected="true"]')?.textContent;
}

function drueck(key: string, ziel: EventTarget = window) {
  return act(async () => {
    ziel.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

function knopf(wurzel: HTMLElement, text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}`);
  return b;
}

it("switches the topics, sheets and readiness ring from the same Cortex selector", async () => {
  const { wurzel, ende } = await zeige(<Faecher />);
  const waehle = (id: string) => act(async () => {
    const wahl = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Cortex wählen"]')!;
    wahl.value = id;
    wahl.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await waehle("F-E4");
  await act(async () => knopf(wurzel, "Mehr").click());
  expect(wurzel.textContent).toContain("Gitter");
  const bereit = wurzel.querySelector('[data-testid="cortex-bereit"]')?.textContent;
  expect(bereit).toBeTruthy();
  await act(async () => knopf(wurzel, "Aufgaben").click());
  expect(wurzel.textContent).toContain("Blatt F-E4");
  expect([...wurzel.querySelectorAll(".blatt-kapitel h4")].map((h) => h.textContent)).toEqual([
    "Kapitel 1 · Kristallstruktur", "Kapitel 2", "Ohne Kapitel",
  ]);
  await waehle("F-OPTIK");
  expect(wurzel.textContent).toContain("Blatt F-OPTIK");
  expect(wurzel.textContent).not.toContain("Blatt F-E4");
  await act(async () => knopf(wurzel, "Stufen und Angaben").click());
  expect(wurzel.querySelector('[data-testid="cortex-bereit"]')?.textContent).toContain("1 von 3");
  expect(wurzel.textContent).toContain("Linsen");
  expect(wurzel.querySelector('[data-testid="cortex-bereit"]')?.textContent).not.toBe(bereit);
  await ende();
});

describe("FachAnsicht", () => {
  function ansicht(start: FachZiel, lern: LernZiel[] = []) {
    return (
      <FachAnsicht
        fach={fach}
        index={0}
        start={start}
        onZurueck={() => {}}
        onLernpfad={(z) => lern.push(z)}
        onProbe={() => {}}
        version={0}
      />
    );
  }

  it("starts at the chapter of the next topic and lists its topics", async () => {
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4", reiter: "stufen" }));
    const aktiv = wurzel.querySelector('[aria-label="Kapitel"] [role="tab"][aria-selected="true"]');
    expect(aktiv?.textContent).toContain("Kristallstruktur");
    expect([...wurzel.querySelectorAll(".thema-titel")].map((x) => x.textContent)).toEqual(["Gitter", "Miller-Indizes"]);
    await ende();
  });

  it("switches chapters and starts a learning path from a topic title", async () => {
    const lern: LernZiel[] = [];
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4", reiter: "stufen" }, lern));
    await act(async () => knopf(wurzel, "Kapitel 2").click());
    expect([...wurzel.querySelectorAll(".thema-titel")].map((x) => x.textContent)).toEqual(["Lineare Kette"]);
    await act(async () => wurzel.querySelector<HTMLButtonElement>("button.thema-titel")!.click());
    expect(lern).toEqual([{ thema: "T-KETTE", titel: "Lineare Kette" }]);
    await ende();
  });

  it("shows tasks of past exams with topic chips and the topics never asked", async () => {
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4" }));
    await act(async () => {});
    expect(reiterNamen(wurzel)).toEqual(["Themen", "Prüfung", "Mehr"]);
    await act(async () => knopf(wurzel, "Mehr").click());
    expect(mehrNamen(wurzel)).toEqual(["Stufen und Angaben", "Aufgaben", "Podcasts"]);
    await act(async () => knopf(wurzel, "Aufgaben").click());
    expect(wurzel.querySelector(".chip")?.textContent).toBe("1.1 Gitter");
    expect(wurzel.querySelector(".nie-gefragt")?.textContent).toContain("1.2 Miller-Indizes");
    await act(async () => knopf(wurzel, "Prüfung").click());
    expect(wurzel.textContent).toContain("Altprüfungen-Liste");
    await ende();
  });

  it("offers the cards of a subject as a tab once there are any", async () => {
    kartenDaten.zeilen = [];
    let { wurzel, ende } = await zeige(ansicht({ fach: "F-E4" }));
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="fach-reiter-karten"]')).toBeNull();
    await ende();

    kartenDaten.zeilen = [
      {
        id: "K1",
        art: "mc",
        frage: "Wie groß?",
        suchtext: "Wie groß?",
        thema: "T-GITTER",
        thema_titel: "Gitter",
        gesperrt: true,
        bearbeitet: false,
      },
    ];
    ({ wurzel, ende } = await zeige(ansicht({ fach: "F-E4" })));
    await act(async () => {});
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="fach-reiter-karten"]')!.click());
    expect(wurzel.querySelector('[data-testid="karten-zeile"]')?.textContent).toContain("ohne bekanntes Thema");
    kartenDaten.zeilen = [];
    await ende();
  });

  it("hides the applets tab while the subject has no applet", async () => {
    appletDaten.liste = [];
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4" }));
    await act(async () => {});
    expect(wurzel.textContent).not.toContain("Applets");
    await ende();
  });

  it("lists the applets by chapter and opens one without a lesson", async () => {
    const applet = (key: string, titel: string, kapitel: number | null, themen: AppletZeile["themen"]) => ({
      key,
      titel,
      version: 3,
      kapitel,
      kapitel_titel: null,
      themen,
      kaputt: null,
    });
    appletDaten.liste = [
      applet("gitter", "Gitter-Applet", 1, [{ id: "T-GITTER", titel: "Gitter", kapitel: 1, nr: "1" }]),
      applet("kette", "Kette-Applet", 2, [{ id: "T-KETTE", titel: "Lineare Kette", kapitel: 2, nr: "1" }]),
      { ...applet("kaputt", "kaputt", null, []), version: null, kaputt: "meta.json fehlt" },
    ];
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4" }));
    await act(async () => {});
    expect(reiterNamen(wurzel)).toEqual(["Themen", "Prüfung", "Mehr"]);
    await act(async () => knopf(wurzel, "Mehr").click());
    expect(mehrNamen(wurzel)).toEqual(["Stufen und Angaben", "Aufgaben", "Applets", "Podcasts"]);
    await act(async () => knopf(wurzel, "Applets").click());
    const koepfe = [...wurzel.querySelectorAll(".applet-gruppe .kapitel-titel")].map((x) => x.textContent);
    expect(koepfe).toEqual(["1Kristallstruktur1 Applet", "2Kapitel 21 Applet", "Ohne Thema1 Applet"]);
    expect(wurzel.querySelector('[data-applet="gitter"]')?.textContent).toContain("1.1 Gitter");
    expect(wurzel.querySelector('[data-applet="gitter"]')?.textContent).toContain("Version 3");
    const kaputt = wurzel.querySelector('[data-applet="kaputt"]')!;
    expect(kaputt.querySelector("button")).toBeNull();
    expect(kaputt.textContent).toContain("Lässt sich nicht öffnen: meta.json fehlt");
    await act(async () => knopf(wurzel, "Kette-Applet").click());
    expect(wurzel.querySelector(".buehne-attrappe")?.textContent).toBe("kette: Kette-Applet");
    appletDaten.liste = [];
    await ende();
  });

  it("lists tafeln and applets per topic and without topic and shows one in the tutor window", async () => {
    const eintrag = (art: "tafel" | "applet", ziel: string, titel: string, datum: string | null) => ({
      art,
      ziel,
      titel,
      datum,
      kaputt: null,
    });
    anschauenDaten.liste = [
      {
        thema: "T-GITTER",
        eintraege: [
          eintrag("tafel", "TAFEL2", "Zweite Tafel", "2026-11-09"),
          eintrag("tafel", "TAFEL1", "Erste Tafel", "2026-11-01"),
          eintrag("applet", "gitter", "Gitter-Applet", null),
        ],
      },
      { thema: null, eintraege: [eintrag("tafel", "TAFEL3", "Lose Tafel", "2026-11-05")] },
    ];
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4", reiter: "stufen" }));
    await act(async () => {});
    // Only the topic with entries offers the list.
    expect(wurzel.querySelectorAll('[data-testid="anschauen-knopf"]')).toHaveLength(1);
    const zeile = wurzel.querySelector('[data-thema="T-GITTER"]')!;
    await act(async () => knopf(zeile as HTMLElement, "Anschauen").click());
    const texte = [...zeile.querySelectorAll(".anschauen-liste li")].map((x) => x.textContent);
    expect(texte).toEqual(["TafelZweite TafelMo 9. 11. 2026", "TafelErste TafelSo 1. 11. 2026", "AppletGitter-Applet"]);
    await act(async () => knopf(zeile as HTMLElement, "Zweite Tafel").click());
    await act(async () => knopf(zeile as HTMLElement, "Gitter-Applet").click());
    expect(anschauenDaten.gezeigt).toEqual([
      ["tafel", "TAFEL2"],
      ["applet", "gitter"],
    ]);
    const ohne = wurzel.querySelector('[aria-label="Anschauen ohne Thema"]')!;
    expect(ohne.textContent).toContain("Lose Tafel");
    anschauenDaten.liste = [];
    anschauenDaten.gezeigt = [];
    await ende();
  });

  it("shows the reading plan as a tab only when there is one and leads to a topic", async () => {
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4", reiter: "stufen" }));
    await act(async () => {});
    expect(mehrNamen(wurzel)).not.toContain("Lesen");
    await ende();

    leseDaten.plan = {
      fach: "F-E4",
      titel: "Skript",
      abschnitte: [
        {
          nr: "2.1",
          titel: "Die Kette lesen",
          art: "lesen",
          quelle: null,
          seiten: null,
          link: null,
          minuten: null,
          themen: [{ id: "T-KETTE", titel: "Lineare Kette" }],
          optional: false,
          gelesen: false,
          am: null,
        },
      ],
      naechster: "2.1",
      offen: 1,
      offen_optional: 0,
      gelesen: 0,
      minuten_offen: 0,
      kaputt: [],
    };
    const mitPlan = await zeige(ansicht({ fach: "F-E4", reiter: "lesen" }));
    await act(async () => {});
    expect(mehrNamen(mitPlan.wurzel)).toContain("Lesen");
    expect(mitPlan.wurzel.querySelector('[data-testid="leseplan"]')?.textContent).toContain("Die Kette lesen");
    await act(async () => knopf(mitPlan.wurzel, "Lineare Kette").click());
    expect(mitPlan.wurzel.querySelector('[data-testid="leseplan"]')).toBeNull();
    expect(mitPlan.wurzel.querySelector('[data-thema="T-KETTE"]')?.classList.contains("markiert")).toBe(true);
    await mitPlan.ende();
    leseDaten.plan = null;

    leseDaten.fehler = "kaputt";
    const kaputt = await zeige(ansicht({ fach: "F-E4", reiter: "lesen" }));
    await act(async () => {});
    expect(kaputt.wurzel.querySelector('[role="alert"]')?.textContent).toContain("kaputt");
    await kaputt.ende();
    leseDaten.fehler = null;
  });

  it("reads the applets again when the version changes", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const neu = (key: string) => ({
      key,
      titel: key,
      version: 1,
      kapitel: null,
      kapitel_titel: null,
      themen: [],
      kaputt: null,
    });
    appletDaten.liste = [neu("alt")];
    const mit = (version: number) => (
      <FachAnsicht
        fach={fach}
        index={0}
        start={{ fach: "F-E4", reiter: "applets" as FachZiel["reiter"] }}
        onZurueck={() => {}}
        onLernpfad={() => {}}
        onProbe={() => {}}
        version={version}
      />
    );
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(mit(0)));
    await act(async () => knopf(wurzel, "Applets").click());
    expect(wurzel.querySelector('[data-applet="alt"]')).not.toBeNull();
    appletDaten.liste = [neu("alt"), neu("dazu")];
    await act(async () => root.render(mit(1)));
    expect(wurzel.querySelector('[data-applet="dazu"]')).not.toBeNull();
    appletDaten.liste = [];
    await act(async () => root.unmount());
  });

  it("keeps a fixed key per tab: a hidden tab gives its digit to nobody", async () => {
    appletDaten.liste = [];
    kartenDaten.zeilen = [];
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4" }));
    await act(async () => {});
    await drueck("2");
    expect(offenerReiter(wurzel)).toBe("Prüfung");
    await drueck("3");
    expect(offenerReiter(wurzel)).toBe("Prüfung");
    await drueck("4");
    expect(offenerReiter(wurzel)).toBe("Mehr");
    await drueck("5");
    expect(offenerReiter(wurzel)).toBe("Mehr");
    await drueck("1");
    expect(offenerReiter(wurzel)).toBe("Themen");
    await ende();
  });

  it("leaves digits alone while something is typed and while another view lies on top", async () => {
    const { wurzel, ende } = await zeige(
      <div>
        <input />
        {ansicht({ fach: "F-E4" })}
      </div>,
    );
    await act(async () => {});
    await drueck("2", wurzel.querySelector("input")!);
    expect(offenerReiter(wurzel)).toBe("Themen");
    await ende();

    const ruhig = await zeige(
      <FachAnsicht
        fach={fach}
        index={0}
        start={{ fach: "F-E4" }}
        onZurueck={() => {}}
        onLernpfad={() => {}}
        onProbe={() => {}}
        version={0}
        ruht
      />,
    );
    await act(async () => {});
    await drueck("2");
    expect(offenerReiter(ruhig.wurzel)).toBe("Themen");
    await ruhig.ende();
  });

  it("follows a jump to another tab while the subject stays open", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const mit = (start: FachZiel) => (
      <FachAnsicht
        fach={fach}
        index={0}
        start={start}
        onZurueck={() => {}}
        onLernpfad={() => {}}
        onProbe={() => {}}
        version={0}
      />
    );
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(mit({ fach: "F-E4", reiter: "aufgaben" })));
    await act(async () => {});
    expect([offenerReiter(wurzel), offenesMehr(wurzel)]).toEqual(["Mehr", "Aufgaben"]);
    await drueck("1");
    expect(offenerReiter(wurzel)).toBe("Themen");
    await act(async () => root.render(mit({ fach: "F-E4", reiter: "aufgaben" })));
    expect([offenerReiter(wurzel), offenesMehr(wurzel)]).toEqual(["Mehr", "Aufgaben"]);
    await act(async () => root.unmount());
  });

  it("offers a sheet by hand even while the tab is still empty", async () => {
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4" }));
    await act(async () => {});
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="blatt-anlegen"]')!.click());
    expect([offenerReiter(wurzel), offenesMehr(wurzel)]).toEqual(["Mehr", "Aufgaben"]);
    expect(wurzel.querySelector('[data-testid="blatt-neu"]')).not.toBeNull();
    await ende();
  });

  it("falls back to the first chapter when the chosen one disappears", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    const mit = (f: FachZeile) => (
      <FachAnsicht fach={f} index={0} start={{ fach: "F-E4", reiter: "stufen", kapitel: "2" }} onZurueck={() => {}} onLernpfad={() => {}} onProbe={() => {}} version={0} />
    );
    await act(async () => root.render(mit(fach)));
    // The last topic of chapter 2 moves to chapter 1, so chapter 2 is gone.
    const ohne2 = { ...fach, themen: fach.themen.map((t) => (t.id === "T-KETTE" ? { ...t, kapitel: 1, nr: "3" } : t)) };
    await act(async () => root.render(mit(ohne2)));
    const reiter = [...wurzel.querySelectorAll<HTMLButtonElement>('[aria-label="Kapitel"] [role="tab"]')];
    expect(reiter.map((r) => [r.getAttribute("aria-selected"), r.tabIndex])).toEqual([["true", 0]]);
    expect([...wurzel.querySelectorAll(".thema-titel")].map((x) => x.textContent)).toEqual(["Gitter", "Miller-Indizes", "Lineare Kette"]);
    await act(async () => root.unmount());
  });

  it("marks the topic a cell pointed to", async () => {
    const { wurzel, ende } = await zeige(ansicht({ fach: "F-E4", reiter: "stufen", kapitel: "2", thema: "T-KETTE" }));
    expect(wurzel.querySelector(".thema-zeile.markiert")?.getAttribute("data-thema")).toBe("T-KETTE");
    await ende();
  });
});

describe("Fach: Themen (0.8.20, S4)", () => {
  const block = (id: string, titel: string, kapitel: number, nr: string, teil: Partial<ThemenBlock>): ThemenBlock => ({
    id,
    titel,
    kapitel,
    kapitel_titel: null,
    nr,
    stand: "offen",
    kaestchen: "offen",
    aufgaben: [],
    skript: [],
    whiteboards: [],
    karten: 0,
    ...teil,
  });
  const aufgabe = (titel: string, zweck: "verstehen" | "koennen", stand: "offen" | "mit_hilfe" | "allein", ziel: { lektion?: string; pruefung?: string; nr?: string }) => ({
    herkunft: ziel.lektion ? ("lektion" as const) : ("blatt" as const),
    titel,
    lektion: ziel.lektion ?? null,
    pruefung: ziel.pruefung ?? null,
    nr: ziel.nr ?? null,
    zweck,
    stand,
    uebung: null,
    angabe: null,
    seite: null,
  });

  it("shows a box per topic by chapter, a box opens its block, a task opens its lesson or sheet", async () => {
    blockDaten.liste = [
      block("T-GITTER", "Gitter", 1, "1", {
        kaestchen: "sitzt",
        stand: "allein",
        aufgaben: [
          aufgabe("Lektion Gitter", "verstehen", "allein", { lektion: "L1" }),
          aufgabe("Blatt 1, 1.2", "koennen", "allein", { pruefung: "B1", nr: "1.2" }),
        ],
        karten: 6,
      }),
      block("T-KETTE", "Lineare Kette", 2, "1", {
        kaestchen: "mit_hilfe",
        aufgaben: [aufgabe("Blatt 2, 2.1", "koennen", "mit_hilfe", { pruefung: "B2", nr: "2.1" })],
      }),
    ];
    const lern: LernZiel[] = [];
    const { wurzel, ende } = await zeige(
      <FachAnsicht fach={fach} index={0} start={{ fach: "F-E4" }} onZurueck={() => {}} onLernpfad={(z) => lern.push(z)} onProbe={() => {}} version={0} />,
    );
    await act(async () => {});
    expect(reiterNamen(wurzel)).toEqual(["Themen", "Prüfung", "Mehr"]);
    const kaestchen = [...wurzel.querySelectorAll<HTMLButtonElement>('[data-testid="kaestchen"]')];
    expect(kaestchen.map((k) => k.getAttribute("aria-label"))).toEqual(["Gitter: sitzt (allein)", "Lineare Kette: mit Hilfe"]);
    expect([...wurzel.querySelectorAll(".kq .kap > span")].map((x) => x.textContent)).toEqual(["Kap. 1", "Kap. 2"]);
    // A topic with help stays open; the one that sits is closed until its box is clicked.
    const gitter = () => wurzel.querySelector('[data-testid="themen-block"][aria-label="Gitter"]')!;
    expect(gitter().textContent).not.toContain("Lektion Gitter");
    await act(async () => kaestchen[0].click());
    expect(gitter().textContent).toContain("Zum Verstehen");
    expect(gitter().textContent).toContain("Muss ich können");
    expect(gitter().textContent).toContain("1 von 1 allein");
    expect(gitter().textContent).toContain("6 Karten");
    expect(gitter().querySelector('[aria-label="mit Hilfe geschafft, allein geschafft"]')).not.toBeNull();
    await act(async () => knopf(gitter() as HTMLElement, "Lektion Gitter").click());
    expect(lern).toEqual([{ thema: "T-GITTER", titel: "Lektion Gitter", lektion: "L1" }]);
    // Clicking an exercise task in Cortex Themen starts the real exercise flow instead of the old inline sheet (#1877).
    lektionFenster.leere();
    await act(async () => knopf(wurzel, "Blatt 2, 2.1").click());
    expect(lektionFenster.zustand()).toMatchObject({ uebung: true, cortex: fach.titel, aufgabe: "2.1" });
    expect(offenerReiter(wurzel)).toBe("Themen");
    lektionFenster.leere();
    blockDaten.liste = [];
    await ende();
  });
});

describe("Cortex-Übersicht (0.8.20, S4)", () => {
  it("shows a row per subject, paused ones last and grey, and changes colour and pause", async () => {
    const pausiert = { ...anderesFach, id: "F-PAUSE", titel: "Pausiert", kurz: null, pausiert: true };
    vi.mocked(faecherUebersicht).mockResolvedValueOnce({ faecher: [pausiert, fach], kaputt: [] });
    blockDaten.pause = [];
    const { wurzel, ende } = await zeige(<Faecher />);
    await act(async () => {});
    const zeilen = [...wurzel.querySelectorAll<HTMLElement>('[data-testid="cortex-zeile"]')];
    expect(zeilen.map((z) => z.querySelector("b")?.textContent)).toEqual(["E4", "Pausiert"]);
    expect(zeilen[1].classList.contains("pausiert")).toBe(true);
    expect(zeilen[1].textContent).toContain("Karten ruhen");
    await act(async () => knopf(zeilen[1], "Pause beenden").click());
    expect(blockDaten.pause).toEqual([["F-PAUSE", false]]);
    const farbe = zeilen[0].querySelector<HTMLInputElement>('input[type="color"]')!;
    expect(farbe.getAttribute("aria-label")).toBe("Farbe von E4");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(farbe, "#3a6ea5");
      farbe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(fachFarbeSetzen).toHaveBeenCalledWith("F-E4", "#3a6ea5");
    await ende();
  });
});

describe("FachAnsicht: Bearbeiten", () => {
  async function bearbeite(onGeaendert = vi.fn()) {
    const v = await zeige(
      <FachAnsicht
        fach={fach}
        index={0}
        start={{ fach: "F-E4", kapitel: "1" }}
        onZurueck={() => {}}
        onLernpfad={() => {}}
        onProbe={() => {}}
        version={0}
        onGeaendert={onGeaendert}
      />,
    );
    await act(async () => knopf(v.wurzel, "Bearbeiten").click());
    return v;
  }

  async function tippe(feld: HTMLInputElement, text: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("moves a topic down with its button; the ends of a chapter are disabled", async () => {
    vi.mocked(themenTauschen).mockClear();
    const onGeaendert = vi.fn();
    const { wurzel, ende } = await bearbeite(onGeaendert);
    const hoch = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Gitter nach oben"]')!;
    const runter = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Miller-Indizes nach unten"]')!;
    expect(hoch.disabled).toBe(true);
    expect(runter.disabled).toBe(true);
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="Gitter nach unten"]')!.click());
    expect(themenTauschen).toHaveBeenCalledWith("T-GITTER", "T-MILLER");
    expect(onGeaendert).toHaveBeenCalled();
    await ende();
  });

  it("Alt+↑ in a row moves that topic up", async () => {
    vi.mocked(themenTauschen).mockClear();
    const { wurzel, ende } = await bearbeite();
    const feld = wurzel.querySelector<HTMLInputElement>('[data-thema="T-MILLER"] input')!;
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", altKey: true, bubbles: true }));
    });
    expect(themenTauschen).toHaveBeenCalledWith("T-MILLER", "T-GITTER");
    await ende();
  });

  it("shows why a move was refused", async () => {
    vi.mocked(themenTauschen).mockRejectedValueOnce("Die beiden Themen haben keine eigene Nummer (nr).");
    const { wurzel, ende } = await bearbeite();
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="Gitter nach unten"]')!.click());
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("keine eigene Nummer");
    await ende();
  });

  it("ignores rapid double clicks while swapping topics", async () => {
    let aufloesen: () => void = () => {};
    vi.mocked(themenTauschen).mockImplementationOnce(() => new Promise((resolve) => { aufloesen = resolve; }));
    const { wurzel, ende } = await bearbeite();
    const knopf = wurzel.querySelector<HTMLButtonElement>('button[aria-label="Gitter nach unten"]')!;
    await act(async () => {
      knopf.click();
      knopf.click();
    });
    expect(themenTauschen).toHaveBeenCalledTimes(1);
    await act(async () => aufloesen());
    await ende();
  });

  it("renames the chapter on Enter", async () => {
    vi.mocked(kapitelTitelSetzen).mockClear();
    const { wurzel, ende } = await bearbeite();
    const feld = wurzel.querySelector<HTMLInputElement>('input[aria-label="Name von Kapitel 1"]')!;
    expect(feld.value).toBe("Kristallstruktur");
    await tippe(feld, "Kristalle");
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(kapitelTitelSetzen).toHaveBeenCalledWith("F-E4", 1, "Kristalle");
    await ende();
  });
});

describe("FachAnsicht: Bearbeiten, Priorität und Pause", () => {
  async function bearbeite(f: FachZeile, onGeaendert = vi.fn()) {
    const v = await zeige(
      <FachAnsicht fach={f} index={0} start={{ fach: f.id }} onZurueck={() => {}} onLernpfad={() => {}} onProbe={() => {}} version={0} onGeaendert={onGeaendert} />,
    );
    await act(async () => knopf(v.wurzel, "Bearbeiten").click());
    return v;
  }

  it("sets and removes the priority by hand", async () => {
    const geaendert = vi.fn();
    const { wurzel, ende } = await bearbeite({ ...fach, prio: "hoch" }, geaendert);
    expect(wurzel.textContent).toContain("von Hand");
    const wahl = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Priorität von E4 Festkörperphysik"]')!;
    expect(wahl.value).toBe("hoch");
    await act(async () => {
      wahl.value = "";
      wahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(prioSetzen).toHaveBeenCalledWith("F-E4", null);
    expect(geaendert).toHaveBeenCalled();
    await ende();
  });

  it("pauses a subject and ends the pause", async () => {
    blockDaten.pause = [];
    let { wurzel, ende } = await bearbeite(fach);
    await act(async () => knopf(wurzel, "Fach pausieren").click());
    await ende();
    ({ wurzel, ende } = await bearbeite({ ...fach, pausiert: true }));
    await act(async () => knopf(wurzel, "Pause beenden").click());
    expect(blockDaten.pause).toEqual([
      ["F-E4", true],
      ["F-E4", false],
    ]);
    await ende();
  });

  it("shows only one empty-topic message in stufen tab when subject has no topics", async () => {
    const leer: FachZeile = { ...fach, themen: [] };
    const { wurzel, ende } = await zeige(
      <FachAnsicht
        fach={leer}
        index={0}
        start={{ fach: leer.id, reiter: "stufen" }}
        onZurueck={() => {}}
        onLernpfad={() => {}}
        onProbe={() => {}}
        version={0}
      />,
    );
    expect(wurzel.textContent).toContain("Dieses Fach hat noch keine Themen.");
    expect(wurzel.textContent).not.toContain("In diesem Fach gibt es noch keine Themen.");
    await act(async () => knopf(wurzel, "Bearbeiten").click());
    expect(wurzel.textContent).not.toContain("Dieses Fach hat noch keine Themen.");
    expect(wurzel.textContent).toContain("In diesem Fach gibt es noch keine Themen.");
    await ende();
  });

  it("ignores bare digits 1..4 while a modal Dialog (such as FeedbackOverlay) is open (#1765)", async () => {
    appletDaten.liste = [];
    kartenDaten.zeilen = [];
    const { wurzel, ende } = await zeige(
      <FachAnsicht
        fach={fach}
        index={0}
        start={{ fach: "F-E4" }}
        onZurueck={() => {}}
        onLernpfad={() => {}}
        onProbe={() => {}}
        version={0}
      />,
    );
    await act(async () => {});
    expect(offenerReiter(wurzel)).toBe("Themen");

    const dialogBox = document.createElement("div");
    document.body.appendChild(dialogBox);
    const dialogRoot = createRoot(dialogBox);
    try {
      await act(async () => {
        dialogRoot.render(
          <Dialog label="Feedback" schleier={false}>
            <textarea />
          </Dialog>,
        );
      });
      await drueck("2");
      await drueck("4");
      expect(offenerReiter(wurzel)).toBe("Themen");
    } finally {
      await act(async () => dialogRoot.unmount());
      dialogBox.remove();
    }

    await drueck("2");
    expect(offenerReiter(wurzel)).toBe("Prüfung");
    await ende();
  });

  it("reloads FachKopf deadlines live when a new sheet is created (#1758)", async () => {
    vi.mocked(fristenLaden).mockResolvedValue([]);
    const { wurzel, ende } = await zeige(
      <FachAnsicht
        fach={fach}
        index={0}
        start={{ fach: fach.id }}
        onZurueck={() => {}}
        onLernpfad={() => {}}
        onProbe={() => {}}
        version={0}
      />,
    );
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="fach-fristen"]')).toBeNull();

    vi.mocked(fristenLaden).mockResolvedValue([
      {
        id: "B-NEU",
        art: "blatt",
        titel: "Blatt 9",
        tag: "2026-12-20",
        tage: 4,
        bis: null,
        ab: null,
        fach: fach.id,
        fach_titel: fach.titel,
        fertig: 0,
        gesamt: 2,
        abhakbar: false,
      },
    ]);
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="blatt-anlegen"]')!.click());
    const name = wurzel.querySelector<HTMLInputElement>('input[aria-label="Name des Blatts"]')!;
    const abgabe = wurzel.querySelector<HTMLInputElement>('input[aria-label="Abgabe"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Blatt 9");
      name.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(abgabe, "2026-12-20");
      abgabe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf(wurzel.querySelector('[data-testid="blatt-neu"]')!, "Anlegen").click());
    expect(wurzel.querySelector('[data-testid="fach-fristen"]')?.textContent).toContain("Blatt 9");
    vi.mocked(fristenLaden).mockResolvedValue([]);
    await ende();
  });
});

describe("Welle 9A: fachFarbe WCAG-AA, Themen-Überblick & Aufgabensprung (#1759, #1754, #1736)", () => {
  it("adjusts custom subject hex colors to >= 4.5:1 WCAG AA contrast in light and dark themes (#1759)", () => {
    const altThema = document.documentElement.dataset.theme;
    const kontrast = (a: string, b: string) => kontrastVerhaeltnis(hexZuRgb(a)!, hexZuRgb(b)!);
    try {
      for (const modus of ["hell", "dunkel"] as const) {
        document.documentElement.dataset.theme = modus;
        const papier = aktiverPapierHex(modus);
        for (const farbe of ["#3a6ea5", "#4f8a5b"]) {
          const angepasst = fachFarbe(0, farbe);
          expect(kontrast(angepasst, papier)).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(fachFarbe(2, null)).toBe("var(--x3)");
    } finally {
      if (altThema === undefined) delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = altThema;
    }
  });

  it("scrolls and focuses on repeated clicks on the same overview box and jumps to past exam tasks from blocks (#1736)", async () => {
    blockDaten.liste = [
      {
        id: "T-GITTER",
        titel: "Gitter",
        kapitel: 1,
        kapitel_titel: "Kristallstruktur",
        nr: "1",
        kaestchen: "sitzt",
        stand: "allein",
        aufgaben: [
          {
            herkunft: "altpruefung",
            titel: "Prüfung März 2025, 1a",
            lektion: null,
            pruefung: "P1",
            nr: "1a",
            zweck: "koennen",
            stand: "offen",
            uebung: null,
            angabe: null,
            seite: null,
          },
        ],
        skript: [],
        whiteboards: [],
        karten: 0,
      } satisfies ThemenBlock,
    ];
    const scrollIntoView = vi.fn();
    const origScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { wurzel, ende } = await zeige(
        <FachAnsicht fach={fach} index={0} start={{ fach: "F-E4" }} onZurueck={() => {}} onLernpfad={() => {}} onProbe={() => {}} version={0} />,
      );
      await act(async () => {});

      const box = wurzel.querySelector<HTMLButtonElement>('[data-testid="kaestchen"]')!;
      await act(async () => box.click());
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.instances[0]).toBe(wurzel.querySelector("#block-T-GITTER"));
      expect(document.activeElement).toBe(wurzel.querySelector("#block-T-GITTER .fach-block-kopf"));

      // Second click on the same box must scroll and focus again (#1736b).
      (document.activeElement as HTMLElement)?.blur?.();
      await act(async () => box.click());
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      expect(document.activeElement).toBe(wurzel.querySelector("#block-T-GITTER .fach-block-kopf"));

      // Clicking the past exam task in Themen opens the real exercise flow instead of the old inline sheet (#1877).
      lektionFenster.leere();
      await act(async () => knopf(wurzel, "Prüfung März 2025, 1a").click());
      await act(async () => {});
      expect(offenerReiter(wurzel)).toBe("Themen");
      expect(lektionFenster.zustand()).toMatchObject({ uebung: true, cortex: fach.titel, aufgabe: "1a" });
      lektionFenster.leere();
      await ende();
    } finally {
      Element.prototype.scrollIntoView = origScroll;
      blockDaten.liste = [];
    }
  });

  it("opens and scrolls to the targeted sheet sub-task and routes untouched exams to Prüfung tab (#1736, #1754)", async () => {
    vi.mocked(blaetter).mockResolvedValueOnce([
      {
        id: "B3",
        titel: "Blatt 3",
        fach: "F-E4",
        abgabe: null,
        abgabe_ab: null,
        link: null,
        zweck: "koennen",
        frist: null,
        teile: [
          {
            nr: "3.1",
            titel: null,
            punkte: 1,
            abgabe: null,
            abgabe_ab: null,
            stand: "offen",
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
          },
        ],
        allein: 0,
        hilfe: 0,
        offen: 1,
        begonnen: false,
        weiter: "3.1",
      },
    ]);
    const scrollIntoView = vi.fn();
    const origScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { wurzel, ende } = await zeige(
        <FachAnsicht fach={fach} index={0} start={{ fach: "F-E4", reiter: "aufgaben", blatt: "B3", nr: "3.1" }} onZurueck={() => {}} onLernpfad={() => {}} onProbe={() => {}} version={0} />,
      );
      await act(async () => {});
      const teilEl = wurzel.querySelector<HTMLElement>('[data-testid="blaetter"] [data-testid="blatt-teil"][data-markiert="1"]')!;
      expect(teilEl).not.toBeNull();
      expect(teilEl.querySelector(".nr")?.textContent).toBe("3.1");
      expect(teilEl.classList.contains("teil-markiert")).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
      expect(scrollIntoView.mock.instances[0]).toBe(teilEl);
      await ende();

      // Untouched exam has teilaufgaben: null -> switches to Prüfung tab with blattZiel set (#1754c).
      vi.mocked(altpruefungen).mockResolvedValueOnce({
        pruefungen: [
          {
            id: "P-ALT1",
            titel: "Jänner-Prüfung",
            datum: "2026-01-20",
            art: "pruefung",
            dauer_min: 90,
            max: 40,
            unberuehrt: true,
            teilaufgaben: null,
          },
        ],
        heatmap: { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 },
        vorschlag: null,
        kaputt: [],
        angaben: null,
      });
      const probe = await zeige(
        <FachAnsicht fach={fach} index={0} start={{ fach: "F-E4", reiter: "aufgaben", blatt: "P-ALT1", nr: "1" }} onZurueck={() => {}} onLernpfad={() => {}} onProbe={() => {}} version={0} />,
      );
      await act(async () => {});
      expect(offenerReiter(probe.wurzel)).toBe("Prüfung");
      expect(probe.wurzel.querySelector('[data-testid="altpruefungen-attrappe"]')?.getAttribute("data-blatt")).toBe("P-ALT1");
      await probe.ende();
    } finally {
      Element.prototype.scrollIntoView = origScroll;
    }
  });

  it("zeigt eingerichtete Datei-Cortex-Ordner wie 10-Quantenmechanik in der Cortex-Übersicht und im Dropdown (#1908)", async () => {
    const { explorerApi } = await import("../explorer/api");
    const vaultsSpy = vi.spyOn(explorerApi, "vaults").mockResolvedValue([
      { id: "V-UNI", name: "Uni", pfad: "/uni" },
    ]);
    const baumSpy = vi.spyOn(explorerApi, "baum").mockResolvedValue({
      dateien: [
        { kennung: "D-SKRIPT", pfad: "10-Quantenmechanik/QM-Skript.pdf", art: "skript", cortex: "10-Quantenmechanik", herkunft: null, da: true },
        { kennung: "D-BLATT1", pfad: "10-Quantenmechanik/Blatt 1.pdf", art: "uebungsblatt", cortex: "10-Quantenmechanik", herkunft: null, da: true },
      ],
      ordner: ["10-Quantenmechanik"],
      cortex: ["10-Quantenmechanik", "Festkörperphysik"],
      verschieben: [],
    });
    const durchSpy = vi.spyOn(explorerApi, "cortexDurchsehen").mockResolvedValue({
      dateien: [
        { kennung: "D-SKRIPT", pfad: "10-Quantenmechanik/QM-Skript.pdf", art: "skript" },
        { kennung: "D-BLATT1", pfad: "10-Quantenmechanik/Blatt 1.pdf", art: "uebungsblatt" },
      ],
      angaben: {
        art: "fach",
        hauptskriptum: "D-SKRIPT",
        pruefer: "Prof. Weber",
        form: "schriftlich",
        hilfsmittel: ["formelsammlung"],
        relevant: ["D-SKRIPT", "D-BLATT1"],
        altpruefungen: [],
      },
      gespeichert: true,
      hinweise: [],
      andere_cortexe: [],
    });
    try {
      const { wurzel, ende } = await zeige(<Faecher />);
      await act(async () => {});
      // 10-Quantenmechanik steht in der Übersicht UND im Dropdown „Cortex wählen“; Festkörperphysik wird nicht doppelt gelistet.
      const wahl = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Cortex wählen"]')!;
      const optionen = [...wahl.options].map((o) => o.textContent);
      expect(optionen).toContain("10-Quantenmechanik");
      expect(optionen.filter((t) => t?.includes("Festkörperphysik"))).toHaveLength(1);
      expect(optionen).not.toContain("Festkörperphysik");
      expect(wurzel.textContent).toContain("10-Quantenmechanik");

      // Auswahl im Dropdown öffnet den Datei-Cortex mit Hauptskriptum und Dateien ohne Fehler.
      const qmOption = [...wahl.options].find((o) => o.textContent === "10-Quantenmechanik")!;
      await act(async () => {
        wahl.value = qmOption.value;
        wahl.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(async () => {});
      expect(wurzel.querySelector("h1")?.textContent).toContain("10-Quantenmechanik");
      expect(wurzel.textContent).toContain("QM-Skript.pdf");
      expect(wurzel.textContent).toContain("Prof. Weber");
      expect(wurzel.querySelector(".fehler")).toBeNull();
      await ende();
    } finally {
      vaultsSpy.mockRestore();
      baumSpy.mockRestore();
      durchSpy.mockRestore();
    }
  });

  it("renders cached Cortex subjects immediately on remount and refreshes silently in the background (#2408)", async () => {
    ansichtCache.leere();
    const erst = await zeige(<Faecher />);
    await act(async () => {});
    expect(erst.wurzel.textContent).toContain("E4");
    await erst.ende();

    let fertig!: (u: { faecher: FachZeile[]; kaputt: [] }) => void;
    vi.mocked(faecherUebersicht).mockImplementationOnce(
      () => new Promise<{ faecher: FachZeile[]; kaputt: [] }>((ok) => { fertig = ok; }),
    );

    const neu = await zeige(<Faecher />);
    // Immediately rendered from cache — no loading placeholder.
    expect(neu.wurzel.textContent).not.toContain("Fächer werden gelesen");
    expect(neu.wurzel.textContent).toContain("E4");

    // Silent background refresh adds a new subject without an intermediate loading flash.
    const drittes = { ...fach, id: "F-T3", titel: "T3 Quantenmechanik", kurz: "T3" };
    await act(async () => {
      fertig({ faecher: [fach, anderesFach, drittes], kaputt: [] });
    });
    await act(async () => {});
    expect(neu.wurzel.textContent).toContain("T3");
    await neu.ende();
  });

  it("shows an error instead of hanging in loading when switching Cortex to an uncached vault whose load fails (#2408)", async () => {
    ansichtCache.leere();
    vaultDaten.root = "vault-a";
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    try {
      await act(async () => root.render(<Faecher />));
      await act(async () => {});
      expect(wurzel.textContent).toContain("E4");

      vaultDaten.root = "vault-b";
      vi.mocked(faecherUebersicht).mockRejectedValueOnce("Vault B unlesbar");
      await act(async () => root.render(<Faecher />));
      await act(async () => {});
      expect(wurzel.textContent).toContain("Vault B unlesbar");
      expect(wurzel.textContent).not.toContain("Fächer werden gelesen");
      const retry = knopf(wurzel, "Erneut versuchen");
      expect(retry).toBeTruthy();
      await act(async () => retry.click());
      await act(async () => {});
      expect(wurzel.textContent).toContain("E4");
      expect(wurzel.querySelector(".fehler")).toBeNull();
    } finally {
      vaultDaten.root = "test";
      await act(async () => root.unmount());
      wurzel.remove();
    }
  });

  it("still renders Cortex overview when wirkungen or folder-Cortex lookup fails (VF-29)", async () => {
    ansichtCache.leere();
    const apiMod = await import("../api");
    const explorerMod = await import("../explorer/api");
    const wirkungenSpy = vi.mocked(apiMod.wirkungen).mockRejectedValueOnce("Wirkung kaputt");
    const vaultsSpy = vi.spyOn(explorerMod.explorerApi, "vaults").mockRejectedValueOnce("Vault-Liste kaputt");
    try {
      const { wurzel, ende } = await zeige(<Faecher />);
      await act(async () => {});
      expect(wurzel.textContent).toContain("E4");
      expect(wurzel.querySelector(".fehler")).toBeNull();
      await ende();
    } finally {
      wirkungenSpy.mockReset();
      wirkungenSpy.mockImplementation(async () => []);
      vaultsSpy.mockRestore();
    }
  });
});

it("opens the same guided plan wizard from the Cortex header as Home (0.8.56, P1)", async () => {
  const { wurzel, ende } = await zeige(<Faecher />);
  await act(async () => wurzel.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-oeffnen']")!.click());
  const dialog = document.querySelector<HTMLElement>("[data-testid='plan-wizard']")!;
  expect(knopf(dialog, "Alles neu planen")).toBeTruthy();
  expect(knopf(dialog, "Bestehenden Stand updaten")).toBeTruthy();
  await ende();
});

it("reports the open exercise sheet id via meldeFachOffen (VF-09)", async () => {
  const { NavigationKontext } = await import("../layout/navigation");
  const meldeFachOffen = vi.fn();
  const { ende } = await zeige(
    <NavigationKontext.Provider
      value={{
        lernpfad: () => {},
        lernZiel: null,
        alleLektionen: () => {},
        oeffneFach: () => {},
        fachZiel: null,
        meldeFachOffen,
        oeffneKnoten: () => {},
        knotenZiel: null,
        geheZu: () => {},
        leistenKlick: 0,
      }}
    >
      <FachAnsicht
        fach={fach}
        index={0}
        lektionen={[]}
        start={{ fach: fach.id, reiter: "aufgaben", blatt: "B3" }}
        onLernpfad={() => {}}
        onProbe={() => {}}
        onZurueck={() => {}}
        onGeaendert={() => {}}
        version={0}
      />
    </NavigationKontext.Provider>,
  );
  await act(async () => {});
  expect(meldeFachOffen).toHaveBeenCalledWith(expect.objectContaining({ fach: "F-E4", blatt: "B3" }));
  await ende();
});

it("wires Cortex v2 hub with real data, robust folder match, chapter progress and CortexThemen materials for regular subjects (#3603)", async () => {
  ansichtCache.leere();
  const apiMod = await import("../api");
  const explorerMod = await import("../explorer/api");
  const brettMod = await import("../brett/api");
  const befehleMod = await import("../cortex/befehle");
  const lernMod = await import("../lernen/api");

  const vaultsSpy = vi.spyOn(explorerMod.explorerApi, "vaults").mockResolvedValue([
    { id: "V-UNI", name: "Uni", pfad: "/uni" },
  ]);
  const baumSpy = vi.spyOn(explorerMod.explorerApi, "baum").mockResolvedValue({
    dateien: [
      { kennung: "D-E4-SKRIPT", pfad: "04-E4-Festkoerper/Skript.pdf", art: "skript", cortex: "04-E4-Festkoerper", herkunft: null, da: true },
    ],
    ordner: ["04-E4-Festkoerper"],
    cortex: ["04-E4-Festkoerper"],
    verschieben: [],
  });
  const notizenSpy = vi.spyOn(apiMod, "notizenListe").mockResolvedValue({
    ordner: [],
    notizen: [
      { id: "N1", titel: "Gitter-Notiz", pfad: "notizen/gitter.md", fach: "F-E4", themen: ["T-GITTER"], knoten: [], text: "", geaendert: null, gedanke: false, erstellt: null },
    ],
    papierkorb: [],
    doppelte: [],
    kaputt: [],
    fach_ordner: {},
  });
  const vlSpy = vi.spyOn(apiMod, "vorlesungenListe").mockResolvedValue([
    { id: "VL1", titel: "VL 01 Kristalle", nummer: 1, datum: "2026-10-10", dauer: 3600, text: true, ton: true, marker_offen: 0 },
  ]);
  const wbSpy = vi.spyOn(brettMod, "whiteboardsListe").mockResolvedValue([
    { id: "WB-E4", titel: "Tafel Gitter", cortex: "E4", zuletzt: "2026-10-10" },
  ]);
  const lektSpy = vi.spyOn(lernMod.tauriLernApi, "lektionen").mockResolvedValue([
    { id: "LEK-GITTER", titel: "Lektion Gitter", fach: "F-E4", thema: "T-GITTER", dauer_min: 15, stufe: "A", begonnen: true, abgeschlossen: true, zuletzt: null },
  ]);
  const tocSpy = vi.spyOn(befehleMod, "skriptCacheLesen").mockResolvedValue({
    schema: 1,
    quelle: "04-E4-Festkoerper/Skript.pdf",
    stempel: "1",
    seiten: 60,
    toc_herkunft: "lesezeichen",
    toc: [
      { titel: "1. Kristallstruktur", ebene: 1, von: 1, bis: 20 },
      { titel: "2. Gitterschwingungen", ebene: 1, von: 21, bis: 45 },
    ],
  });
  vi.mocked(befehleMod.quellenRang).mockRejectedValueOnce(new Error("Rang nicht lesbar"));
  const brettSpy = vi.spyOn(explorerMod.explorerApi, "brettOeffnen").mockRejectedValueOnce(new Error("Tafel defekt"));
  vi.mocked(befehleMod.cortexThemen).mockResolvedValueOnce({
    themen: [
      { thema: "T-GITTER", titel: "Gitter", wichtigkeit: "muss", gewaehlt: null, pruefungen: 2, anfang: true, hakte: null },
    ],
    bereit: { muss: 1, bereit: 1, gesehen: 1, tage_bis: 15 },
    raten: { muss: 0.95, behalten: 0.9, nicht_vergessen: 0.8 },
  });

  try {
    const { wurzel, ende } = await zeige(<Faecher />);
    await act(async () => {});

    // Muss 1: matched folder 04-E4-Festkoerper is NOT duplicated in dropdown or overview
    const wahl = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Cortex wählen"]')!;
    expect([...wahl.options].map((o) => o.textContent)).not.toContain("04-E4-Festkoerper");
    expect(wurzel.textContent).not.toContain("04-E4-Festkoerper");

    // Open regular subject F-E4 ("E4 Festkörperphysik") via Cortex selector
    await act(async () => {
      wahl.value = "F-E4";
      wahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {});

    // Cortex v2 Zentrale is immediately visible on regular FachAnsicht (not only loose folders)
    expect(wurzel.querySelector('[data-testid="cortex-zentrale-ueberblick"]')).not.toBeNull();
    // Multi-source overview counts PDF (from robustly matched 04-E4-Festkoerper), Note, Lecture, Whiteboard
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-pdf"]')?.textContent).toContain("1");
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-notiz"]')?.textContent).toContain("1");
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-sprache"]')?.textContent).toContain("1");
    expect(wurzel.querySelector('[data-testid="cortex-quelle-typ-whiteboard"]')?.textContent).toContain("1");

    // Soll 3: even though quellenRang rejected, fallback PDF + SkriptCache.toc still loaded
    const kap1 = wurzel.querySelector('[data-testid="cortex-kapitel-gruppe-kap-1"]')!;
    expect(kap1.textContent).toContain("Kristallstruktur");
    expect(kap1.textContent).toContain("S. 1–20");
    expect(wurzel.querySelector('[data-testid="cortex-kapitel-fortschritt-kap-1"]')).not.toBeNull();
    expect(kap1.querySelector('[data-testid="cortex-wb-WB-E4"]')?.textContent).toContain("Tafel Gitter");
    expect(kap1.querySelector('[data-testid="cortex-punkt-update-T-GITTER"]')?.textContent).toBe("Lektion updaten");
    expect(kap1.querySelector('[data-testid="cortex-punkt-vorab-T-MILLER"]')?.textContent).toBe("Vorab generieren");

    // Muss 2: whiteboard opening error is caught and shown as alert
    await act(async () => kap1.querySelector<HTMLButtonElement>('[data-testid="cortex-wb-WB-E4"]')!.click());
    expect(wurzel.querySelector('[data-testid="fach-wb-fehler"]')?.textContent).toContain("Tafel defekt");

    // Working mode toggle switches to "Nach Aufgaben & Probeprüfungen"
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-modus-aufgaben"]')!.click());
    expect(wurzel.querySelector('[data-testid="cortex-aufgaben-liste"]')?.textContent).toContain("Prüfung März 2025");

    // Switching to "Mehr" -> CortexThemen receives whiteboards & lessons from FachAnsicht
    await act(async () => knopf(wurzel, "Mehr").click());
    await act(async () => {});
    expect(wurzel.querySelector('[data-testid="thema-update-T-GITTER"]')?.textContent).toBe("Lektion updaten");
    expect(wurzel.textContent).toContain("Tafel Gitter");

    await ende();
  } finally {
    vaultsSpy.mockRestore();
    baumSpy.mockRestore();
    notizenSpy.mockRestore();
    vlSpy.mockRestore();
    wbSpy.mockRestore();
    lektSpy.mockRestore();
    tocSpy.mockRestore();
    brettSpy.mockRestore();
  }
});


