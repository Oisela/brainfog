// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import * as api from "../api";
import type { Blatt, BlattTeil } from "../api";
import { AbgabeZeile } from "./AbgabeZeile";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import * as brettApi from "../brett/api";
import { tutorBrett } from "../brett/seite";
import * as aufgaben from "../cortex/aufgaben";
import * as fachApi from "../cortex/fachApi";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { FachZeile } from "../../../typen/FachZeile";
import { Blaetter, BlattNeu, FachSchalter } from "./Blaetter";
import { abgabeText, fristWort, nachAufgabe, standWort } from "./blatt-darstellung";

vi.mock("./PdfFenster", () => ({
  PdfFenster: ({ datei, seite }: { datei: string; seite: number }) => (
    <section className="pdf-fenster">{datei}#{seite}</section>
  ),
}));
vi.mock("../cortex/BlattUebung", () => ({
  BlattUebung: ({ datei, nr, aufgabe }: { datei: string; nr: string; aufgabe: number }) => (
    <div data-testid="blatt-uebung">{`${datei}:${nr}:${aufgabe}`}</div>
  ),
}));
vi.mock("../api", async (original) => ({
  ...(await original<typeof api>()),
  pdfStand: vi.fn(async () => null),
  blattStandSetzen: vi.fn(async () => {}),
  blattAnsatzSetzen: vi.fn(async () => {}),
  blattSchreiben: vi.fn(async () => "B1"),
  blattNeu: vi.fn(async () => "B9"),
  blattAusPdf: vi.fn(async ({ trocken }: { trocken: boolean }) => ({
    id: trocken ? null : "B10",
    titel: "Blatt 10",
    link: "Optik/Blatt10.pdf",
    nummern: ["1a", "1b", "2"],
    aus_text: true,
  })),
  abgabenNah: vi.fn(async () => []),
}));
vi.mock("../cortex/fachApi", async (original) => ({
  ...(await original<typeof fachApi>()),
  uebungZweckSetzen: vi.fn(async () => {}),
  notationSetzen: vi.fn(async () => {}),
  blattZweckSetzen: vi.fn(async () => {}),
}));
vi.mock("../vault", () => ({ useVault: () => ({ vault: { root: "v" } }) }));

const teil = (nr: string, mehr: Partial<BlattTeil> = {}): BlattTeil => ({
  nr,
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
  ...mehr,
});

const blatt = (mehr: Partial<Blatt> = {}): Blatt => ({
  id: "B1",
  titel: "Blatt 3",
  fach: "F1",
  abgabe: "2026-11-04",
  abgabe_ab: null,
  link: null,
  zweck: "koennen",
  frist: { bis: "2026-11-04", ab: null, tage: 3 },
  teile: [teil("1a"), teil("1b", { stand: "hilfe", wieder: true, themen: ["Linsen"] })],
  offen: 1,
  allein: 0,
  hilfe: 1,
  begonnen: true,
  weiter: "1a",
  ...mehr,
});

async function zeige(el: ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  return { wurzel, ende: () => act(async () => root.unmount()) };
}

function knopf(wurzel: HTMLElement, text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}`);
  return b;
}

const liste = (geaendert = () => {}, offen: string | null = "B1") => (
  <Blaetter blaetter={[blatt()]} offen={offen} onOffen={() => {}} onLektion={() => {}} onGeaendert={geaendert} />
);

describe("Blätter", () => {
  it("brings the part a jump named into view, marked and focused, in the open sheet only (0.8.5)", async () => {
    const scroll = vi.fn();
    (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView = scroll;
    const { wurzel, ende } = await zeige(
      <Blaetter blaetter={[blatt()]} offen="B1" teil="1b" onOffen={() => {}} onLektion={() => {}} onGeaendert={() => {}} />,
    );
    const zeilen = [...wurzel.querySelectorAll<HTMLElement>('[data-testid="blatt-teil"]')];
    expect(zeilen.map((z) => z.dataset.markiert ?? null)).toEqual([null, "1"]);
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(zeilen[1]);
    await ende();
    // A sheet that is not open takes no part along.
    const zu = await zeige(
      <Blaetter blaetter={[blatt()]} offen={null} teil="1b" onOffen={() => {}} onLektion={() => {}} onGeaendert={() => {}} />,
    );
    expect(zu.wurzel.querySelector('[data-testid="blatt-teil"]')).toBeNull();
    await zu.ende();
  });

  it("shows the deadline, status and one dot per task on each sheet card", async () => {
    const { wurzel, ende } = await zeige(liste(undefined, null));
    const zeile = wurzel.querySelector('[data-testid="blatt-zeile"]')!;
    expect(zeile.textContent).toContain("Blatt 3");
    expect(zeile.textContent).toContain("Mi 4. 11. 2026");
    expect(zeile.querySelector(".blatt-frist.nah")).not.toBeNull();
    expect(zeile.querySelector(".blatt-stand")?.getAttribute("aria-label")).toBe("0 allein, 1 mit Hilfe, 1 offen");
    expect(zeile.classList.contains("blatt-angefangen")).toBe(true);
    expect([...zeile.querySelectorAll(".blatt-punkte li")].map((p) => p.getAttribute("aria-label"))).toEqual([
      "Aufgabe 1a: offen",
      "Aufgabe 1b: mit Hilfe",
    ]);
    expect(wurzel.querySelector('[data-testid="blatt-teil"]')).toBeNull();
    await ende();
  });

  it("starts the first unfinished part's linked exercise and skips work done alone", async () => {
    const onLektion = vi.fn();
    const { wurzel, ende } = await zeige(
      <Blaetter
        blaetter={[blatt({ teile: [
          teil("1a", { stand: "allein", lektionen: ["L1"] }),
          teil("1b", { stand: "hilfe", lektionen: ["L2"] }),
          teil("2", { lektionen: ["L3"] }),
        ], weiter: "2" })]}
        offen={null}
        onOffen={() => {}}
        onLektion={onLektion}
        onGeaendert={() => {}}
      />,
    );
    expect(wurzel.textContent).not.toContain("Übung starten");
    await act(async () => knopf(wurzel, "Weitermachen").click());
    expect(onLektion).toHaveBeenCalledExactlyOnceWith("L3", "Teilaufgabe 2");
    await ende();
  });

  it("records alone, with help and open per part and says what comes again", async () => {
    const geaendert = vi.fn();
    const { wurzel, ende } = await zeige(liste(geaendert));
    const zeilen = wurzel.querySelectorAll<HTMLElement>('[data-testid="blatt-teil"]');
    expect(zeilen).toHaveLength(2);
    expect(zeilen[1].textContent).toContain("wieder dran");
    expect(zeilen[1].textContent).toContain("Linsen");
    expect(knopf(zeilen[1], "mit Hilfe").getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf(zeilen[0], "allein").click());
    expect(api.blattStandSetzen).toHaveBeenCalledWith("B1", "1a", "allein");
    expect(geaendert).toHaveBeenCalled();
    await ende();
  });

  it("resolves topic ULIDs in part chips to readable topic names like Altprüfungen (#1696)", async () => {
    const ulid = "01M9JYABV9EJKJXE4VGMDT9FQJ";
    const { wurzel, ende } = await zeige(
      <Blaetter
        blaetter={[
          blatt({
            teile: [
              teil("1.1", { themen: [ulid] }),
              teil("1.2", { themen: ["UNBEKANNTE_ID"] }),
            ],
          }),
        ]}
        themen={[
          { id: ulid, titel: "Born-Regel und Messung", kapitel: 1, nr: "1" },
          { id: "T2", titel: "Ohne Kapitel", kapitel: null, nr: "2" },
        ]}
        offen="B1"
        onOffen={() => {}}
        onLektion={() => {}}
        onGeaendert={() => {}}
      />,
    );
    const chips = [...wurzel.querySelectorAll(".teil-zeile .chip")].map((c) => c.textContent);
    expect(chips).toEqual(["1.1 Born-Regel und Messung", "UNBEKANNTE_ID"]);
    expect(wurzel.textContent).not.toContain(ulid);
    await ende();
  });

  it("offers help as a ladder, the own approach first and the tutor last", async () => {
    const { wurzel, ende } = await zeige(
      <Blaetter
        blaetter={[blatt({ teile: [teil("1", { hinweise: ["Erst skizzieren.", "Dann rechnen."] })] })]}
        offen="B1"
        onOffen={() => {}}
        onLektion={() => {}}
        onGeaendert={() => {}}
      />,
    );
    await act(async () => wurzel.querySelector<HTMLButtonElement>('.teil-zeile > button[aria-expanded]')!.click());
    const leiter = wurzel.querySelector<HTMLElement>('[data-testid="hilfeleiter"]')!;
    const stufen = () => [...leiter.querySelectorAll("ol > li > .etikett")].map((e) => e.textContent);
    expect(stufen()).toEqual(["Eigener Ansatz"]);
    for (const naechste of ["Eigene Notiz", "Skriptstelle", "Hinweis"]) {
      await act(async () => knopf(leiter, `Weiter: ${naechste}`).click());
    }
    expect(stufen()).toEqual(["Eigener Ansatz", "Eigene Notiz", "Skriptstelle", "Hinweis"]);
    expect(leiter.textContent).toContain("Erst skizzieren.");
    expect(leiter.textContent).not.toContain("Dann rechnen.");
    await act(async () => knopf(leiter, "Noch ein Hinweis").click());
    expect(leiter.textContent).toContain("Dann rechnen.");
    await act(async () => knopf(leiter, "Weiter: Tutor").click());
    expect(stufen().at(-1)).toBe("Tutor");
    await ende();
  });

  it("lets a deadline change at any time", async () => {
    const geaendert = vi.fn();
    const { wurzel, ende } = await zeige(liste(geaendert));
    const feld = wurzel.querySelector<HTMLInputElement>('input[aria-label="Abgabe"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "2026-11-09");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(api.blattSchreiben).toHaveBeenCalledWith({ id: "B1", fach: "F1", abgabe: "2026-11-09" });
    expect(geaendert).toHaveBeenCalled();
    await ende();
  });
});

describe("Übungsblätter im Fach (0.8.21, A3)", () => {
  it("offers a quiet start on an untouched sheet and nothing on a finished one", async () => {
    const { wurzel, ende } = await zeige(
      <Blaetter
        blaetter={[
          blatt({ id: "B1", begonnen: false }),
          blatt({
            id: "B2",
            allein: 2,
            hilfe: 0,
            offen: 0,
            weiter: undefined,
            teile: [teil("1a", { stand: "allein" }), teil("1b", { stand: "allein" })],
          }),
        ]}
        offen={null}
        onOffen={() => {}}
        onLektion={() => {}}
        onGeaendert={() => {}}
      />,
    );
    const [neu, fertig] = wurzel.querySelectorAll<HTMLElement>('[data-testid="blatt-zeile"]');
    expect(knopf(neu, "Übung starten")).toBeTruthy();
    expect(neu.textContent).not.toContain("Weitermachen");
    expect(fertig.classList.contains("blatt-fertig")).toBe(true);
    expect(fertig.querySelector("button.klein.primaer, .blatt-weiter")).toBeNull();
    await ende();
  });

  it("does not mark a sheet with a mit-Hilfe task in cooldown as fertig, matching tag.rs (#1754)", async () => {
    const { wurzel, ende } = await zeige(
      <Blaetter
        blaetter={[
          blatt({
            id: "B-QM",
            allein: 3,
            hilfe: 1,
            offen: 0,
            begonnen: true,
            weiter: undefined,
            teile: [
              teil("1.1", { stand: "allein" }),
              teil("1.2", { stand: "hilfe", wieder: false }),
              teil("1.3", { stand: "allein" }),
              teil("1.4", { stand: "allein" }),
            ],
          }),
        ]}
        offen={null}
        onOffen={() => {}}
        onLektion={() => {}}
        onGeaendert={() => {}}
      />,
    );
    const karte = wurzel.querySelector<HTMLElement>('[data-testid="blatt-zeile"]')!;
    expect(karte.classList.contains("blatt-fertig")).toBe(false);
    expect(karte.classList.contains("blatt-angefangen")).toBe(true);
    expect(karte.querySelector(".blatt-stand")?.textContent).toBe("4 Aufgaben · angefangen");
    await ende();
  });

  it("shows per task the boxes of its parts with their state", async () => {
    const { wurzel, ende } = await zeige(
      <Blaetter
        blaetter={[blatt({ teile: [
          teil("1a", { uebung: "erklaert" }),
          teil("1b", { uebung: "uebersprungen" }),
          teil("2", { uebung: "gezeigt" }),
        ] })]}
        offen="B1"
        onOffen={() => {}}
        onLektion={() => {}}
        onGeaendert={() => {}}
      />,
    );
    const aufgaben = [...wurzel.querySelectorAll('[data-testid="aufgaben-kaestchen"] > li')];
    expect(aufgaben.map((a) => a.querySelector(".nr")?.textContent)).toEqual(["1", "2"]);
    expect([...aufgaben[0].querySelectorAll(".kaestchen")].map((k) => k.getAttribute("aria-label"))).toEqual([
      "1a: erklärt",
      "1b: erklären übersprungen",
    ]);
    expect(aufgaben[1].querySelector(".kaestchen")?.className).toContain("uebung-gezeigt");
    await ende();
  });

  it("switches a sheet and the subject between to understand and to master", async () => {
    const geaendert = vi.fn();
    const { wurzel, ende } = await zeige(liste(geaendert));
    const gruppe = wurzel.querySelector<HTMLElement>('[aria-label="Übungen in diesem Blatt"]')!;
    await act(async () => knopf(gruppe, "muss ich können").click());
    expect(fachApi.blattZweckSetzen).not.toHaveBeenCalled();
    await act(async () => knopf(gruppe, "zum Verstehen").click());
    expect(fachApi.blattZweckSetzen).toHaveBeenCalledWith("B1", "verstehen");
    expect(geaendert).toHaveBeenCalled();
    await ende();

    const fach = { id: "F1", titel: "Optik", uebung_zweck: "verstehen" } as FachZeile;
    const s = await zeige(<FachSchalter fach={fach} onGeaendert={() => {}} />);
    expect(knopf(s.wurzel, "zum Verstehen").getAttribute("aria-pressed")).toBe("true");
    expect(knopf(s.wurzel, "Skriptum").getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf(s.wurzel, "meine Notation").click());
    expect(fachApi.notationSetzen).toHaveBeenCalledWith("F1", "eigen");
    await act(async () => knopf(s.wurzel, "muss ich können").click());
    expect(fachApi.uebungZweckSetzen).toHaveBeenCalledWith("F1", "koennen");
    await s.ende();
  });
});

describe("Blatt von Hand", () => {
  it("needs a name and nothing else", async () => {
    const fertig = vi.fn();
    const { wurzel, ende } = await zeige(<BlattNeu fachId="F1" onFertig={fertig} onAbbrechen={() => {}} />);
    expect(knopf(wurzel, "Anlegen").disabled).toBe(true);
    const name = wurzel.querySelector<HTMLInputElement>('input[aria-label="Name des Blatts"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Blatt 4");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf(wurzel, "Anlegen").click());
    expect(api.blattNeu).toHaveBeenCalledWith("F1", "Blatt 4", "", "");
    expect(fertig).toHaveBeenCalledWith("B9");
    await ende();
  });

  it("creates one sheet on a double click, and the button comes back after an error", async () => {
    let fertigMachen: (id: string) => void = () => {};
    vi.mocked(api.blattNeu).mockClear();
    vi.mocked(api.blattNeu).mockImplementationOnce(() => new Promise((r) => (fertigMachen = r)));
    const { wurzel, ende } = await zeige(<BlattNeu fachId="F1" onFertig={() => {}} onAbbrechen={() => {}} />);
    const name = wurzel.querySelector<HTMLInputElement>('input[aria-label="Name des Blatts"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Blatt 4");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      knopf(wurzel, "Anlegen").click();
      knopf(wurzel, "Anlegen").click();
    });
    expect(api.blattNeu).toHaveBeenCalledTimes(1);
    expect(knopf(wurzel, "Anlegen").disabled).toBe(true);
    await act(async () => fertigMachen("B9"));

    vi.mocked(api.blattNeu).mockRejectedValueOnce("Vault gesperrt");
    await act(async () => knopf(wurzel, "Anlegen").click());
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toBe("Vault gesperrt");
    expect(knopf(wurzel, "Anlegen").disabled).toBe(false);
    await ende();
  });
});

describe("Blatt aus dem PDF", () => {
  const tippe = async (feld: HTMLInputElement, text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("reads name and numbers from the PDF, then creates the sheet with it", async () => {
    const fertig = vi.fn();
    const { wurzel, ende } = await zeige(<BlattNeu fachId="F1" onFertig={fertig} onAbbrechen={() => {}} />);
    const feld = (name: string) => wurzel.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
    expect(knopf(wurzel, "Aus PDF lesen").disabled).toBe(true);
    await tippe(feld("PDF des Blatts"), "Blatt10.pdf");
    expect(knopf(wurzel, "Anlegen").disabled).toBe(false);
    await act(async () => knopf(wurzel, "Aus PDF lesen").click());
    expect(api.blattAusPdf).toHaveBeenLastCalledWith({ fach: "F1", pdf: "Blatt10.pdf", trocken: true });
    expect(feld("Name des Blatts").value).toBe("Blatt 10");
    expect(feld("Teilaufgaben").value).toBe("1a, 1b, 2");
    await act(async () => knopf(wurzel, "Anlegen").click());
    expect(api.blattAusPdf).toHaveBeenLastCalledWith({
      fach: "F1",
      pdf: "Blatt10.pdf",
      titel: "Blatt 10",
      nummern: "1a, 1b, 2",
      trocken: false,
    });
    expect(fertig).toHaveBeenCalledWith("B10");
    await ende();
  });

  it("shows a clean user-facing German error without MCP agent hints or paths when PDF is missing (#1758)", async () => {
    vi.mocked(api.blattAusPdf).mockRejectedValueOnce(
      "Das PDF „Blatt99.pdf“ gibt es auf diesem Gerät nicht. Durchsucht: vault/quellen/dateien. Liegt die Datei woanders oder ist der Abgleich noch nicht durch? Bitte den Nutzer um einen Screenshot oder darum, sie in einen dieser Ordner zu legen.",
    );
    const { wurzel, ende } = await zeige(<BlattNeu fachId="F1" onFertig={() => {}} onAbbrechen={() => {}} />);
    await tippe(wurzel.querySelector<HTMLInputElement>('input[aria-label="PDF des Blatts"]')!, "Blatt99.pdf");
    await act(async () => knopf(wurzel, "Anlegen").click());
    const alert = wurzel.querySelector('[role="alert"]')?.textContent ?? "";
    expect(alert).toContain("Blatt99.pdf");
    expect(alert).toContain("wurde in keinem PDF-Ordner gefunden");
    expect(alert).not.toContain("Screenshot");
    expect(alert).not.toContain("Durchsucht:");
    expect(alert).not.toContain("quellen/dateien");
    await ende();
  });
});

describe("Abgabe auf Heute", () => {
  it("names a deadline in the next days and stays away without one", async () => {
    let { wurzel, ende } = await zeige(<AbgabeZeile />);
    expect(wurzel.querySelector('[data-testid="abgabe-zeile"]')).toBeNull();
    await ende();
    vi.mocked(api.abgabenNah).mockResolvedValue([
      {
        blatt: "B1",
        titel: "Blatt 3",
        fach: "F1",
        fach_titel: "Optik",
        frist: { bis: "2026-11-02", ab: null, tage: 1 },
        offen: 2,
      },
    ]);
    ({ wurzel, ende } = await zeige(<AbgabeZeile />));
    const zeile = wurzel.querySelector('[data-testid="abgabe-zeile"]')!;
    expect(zeile.textContent).toContain("Abgabe morgen · Blatt 3");
    expect(zeile.textContent).toContain("Optik, 2 offen");
    await ende();
  });
});

describe("Darstellung", () => {
  it("puts parts under their task", () => {
    const t = (nr: string) => ({ nr }) as BlattTeil;
    expect(nachAufgabe([t("1a"), t("1 b)"), t("2"), t("A")]).map((g) => [g.aufgabe, g.teile.map((x) => x.zeichen)])).toEqual([
      ["1", ["a", "b"]],
      ["2", ["2"]],
      ["A", ["A"]],
    ]);
  });

  it("says deadlines in words", () => {
    expect(abgabeText("2026-11-04", null)).toBe("Mi 4. 11. 2026");
    expect(abgabeText("2026-11-04T23:59:00+01:00", null)).toBe("Mi 4. 11. 2026, 23:59");
    expect(abgabeText("2026-11-04", "2026-11-02")).toBe("Mo 2. 11. 2026 bis Mi 4. 11. 2026");
    expect([0, 1, 3].map(fristWort)).toEqual(["heute", "morgen", "in 3 Tagen"]);
    expect(standWort("hilfe")).toBe("mit Hilfe");
  });
});

describe("Cortex → Blätter Aktionen (#1702)", () => {
  it("opens BlattUebung via pdfStand for dotted numbers like 1.3 and opens matching whiteboard", async () => {
    const bd = vi.spyOn(aufgaben, "blattDatei").mockResolvedValue(null as never);
    const bw = vi.spyOn(aufgaben, "blattWhiteboard").mockResolvedValue({
      id: "wb-qm",
      titel: "QM Blatt 1",
    } as never);
    const wo = vi.spyOn(brettApi, "whiteboardOeffnen").mockResolvedValue({
      id: "wb-qm",
      titel: "QM Blatt 1",
    } as never);
    const fr = vi.spyOn(freiSteuerung, "frisch").mockResolvedValue();
    vi.mocked(api.pdfStand).mockResolvedValue({
      datei: "qm-blatt-1.pdf",
      pfad: "/vault/quellen/dateien/qm-blatt-1.pdf",
      vorhanden: true,
      seite: 1,
    } as never);
    const geheZu = vi.fn();
    const nav = { geheZu } as unknown as Navigation;

    try {
      const { wurzel, ende } = await zeige(
        <NavigationKontext.Provider value={nav}>
          <Blaetter
            blaetter={[
              blatt({
                id: "B-QM",
                link: "qm-blatt-1.pdf",
                weiter: "1.3",
                teile: [teil("1.1", { stand: "allein" }), teil("1.3", { stand: "offen" })],
              }),
            ]}
            offen={null}
            onOffen={() => {}}
            onLektion={() => {}}
            onGeaendert={() => {}}
          />
        </NavigationKontext.Provider>,
      );

      await act(async () => knopf(wurzel, "Weitermachen").click());
      expect(wurzel.querySelector('[data-testid="blatt-uebung"]')?.textContent).toBe("qm-blatt-1.pdf:1.3:3");

      await act(async () => knopf(wurzel, "Whiteboard").click());
      expect(bw).toHaveBeenCalledWith(["qm-blatt-1.pdf"], expect.any(AbortSignal), "B-QM");
      expect(wo).toHaveBeenCalledWith("wb-qm");
      expect(geheZu).toHaveBeenCalledWith("tutor");
      expect(tutorBrett.zustand()).toMatchObject({ art: "brett", brett: "wb-qm" });
      await ende();
    } finally {
      bd.mockRestore();
      bw.mockRestore();
      wo.mockRestore();
      fr.mockRestore();
    }
  });

  it("clears a prior Whiteboard error on Weitermachen even when falling back to direkt()", async () => {
    const bd = vi.spyOn(aufgaben, "blattDatei").mockResolvedValue(null as never);
    const bw = vi.spyOn(aufgaben, "blattWhiteboard").mockResolvedValue(null);
    vi.mocked(api.pdfStand).mockResolvedValue(null as never);
    const onOffen = vi.fn();

    try {
      const { wurzel, ende } = await zeige(
        <Blaetter
          blaetter={[blatt({ link: "unbekannt.pdf", weiter: "Bonus", teile: [teil("Bonus")] })]}
          offen={null}
          onOffen={onOffen}
          onLektion={() => {}}
          onGeaendert={() => {}}
        />,
      );
      await act(async () => knopf(wurzel, "Whiteboard").click());
      expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Übungs-Whiteboard");

      await act(async () => knopf(wurzel, "Weitermachen").click());
      expect(wurzel.querySelector('[role="alert"]')).toBeNull();
      expect(onOffen).toHaveBeenCalledTimes(1);
      await ende();
    } finally {
      bd.mockRestore();
      bw.mockRestore();
    }
  });

  it("puts modal PDF close button in header container and inline Skriptstelle PDF has a close button", async () => {
    const bd = vi.spyOn(aufgaben, "blattDatei").mockResolvedValue(null as never);
    vi.mocked(api.pdfStand).mockResolvedValue({
      datei: "Skript.pdf",
      pfad: "/vault/quellen/dateien/Skript.pdf",
      vorhanden: true,
      seite: 12,
    } as never);

    try {
      const { wurzel, ende } = await zeige(
        <Blaetter
          blaetter={[
            blatt({
              link: "Blatt.pdf",
              teile: [teil("1.1", { quelle: "Skript S. 12", link: "Skript.pdf#page=12" })],
            }),
          ]}
          offen="B1"
          onOffen={() => {}}
          onLektion={() => {}}
          onGeaendert={() => {}}
        />,
      );

      await act(async () => knopf(wurzel, "PDF").click());
      const dialog = document.body.querySelector(".blatt-pdf-dialog")!;
      expect(dialog.querySelector(".blatt-pdf-kopf > button")?.textContent).toBe("Schließen");
      await act(async () => dialog.querySelector<HTMLButtonElement>(".blatt-pdf-kopf > button")!.click());
      expect(document.body.querySelector(".blatt-pdf-dialog")).toBeNull();

      await act(async () => wurzel.querySelector<HTMLButtonElement>('.teil-zeile > button[aria-expanded]')!.click());
      for (const schritt of ["Eigene Notiz", "Skriptstelle"]) {
        await act(async () => knopf(wurzel, `Weiter: ${schritt}`).click());
      }
      await act(async () => knopf(wurzel, "PDF zeigen").click());
      const inlineBox = wurzel.querySelector(".blatt-skript-pdf")!;
      expect(inlineBox.querySelector(".pdf-fenster")?.textContent).toBe("Skript.pdf#12");
      await act(async () => inlineBox.querySelector<HTMLButtonElement>(".blatt-pdf-kopf > button")!.click());
      expect(wurzel.querySelector(".blatt-skript-pdf")).toBeNull();
      await ende();
    } finally {
      bd.mockRestore();
    }
  });
});
