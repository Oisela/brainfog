// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { rollenWort, sortiere, type FachGruppe } from "../lernen/liste";
import { messwertText } from "../lernen/spieler-darstellung";
import { StartWahl } from "../lernen/StartWahl";
import { LueckentextUebung } from "../wiederholen/LueckentextUebung";
import { ZuordnenUebung } from "../wiederholen/ZuordnenUebung";
import { kalibrierungSatz, rhythmusHinweisText, rundeZahlen, wirkungSatz } from "../wiederholen/ablauf";
import { PruefKopfLeiste } from "./PruefKopfLeiste";
import { PruefbilanzKachel } from "./PruefbilanzKachel";
import { ProbeStartDialog } from "./ProbeStartDialog";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn().mockResolvedValue(null),
  isTauri: () => false,
}));

vi.mock("../layout/navigation", () => ({
  useNavigation: () => ({ geheZu: vi.fn(), lernpfad: vi.fn() }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement | null = null;
let root: Root | null = null;

async function zeige(el: ReactElement): Promise<HTMLDivElement> {
  box = document.createElement("div");
  document.body.append(box);
  root = createRoot(box);
  await act(async () => {
    root!.render(el);
  });
  return box;
}

describe("EN-08 i18n (Karte 3237)", () => {
  beforeEach(() => {
    setzeAppSprache("en");
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    box?.remove();
    box = null;
    setzeAppSprache("de");
  });

  it("renders PruefKopfLeiste and PruefbilanzKachel in English", async () => {
    const dom = await zeige(
      <>
        <PruefKopfLeiste
          titel="Mock exam · Physics"
          aufgabenAnzahl={3}
          ansicht="seiten"
          onAnsichtChange={vi.fn()}
          schreibModus="app"
          onSchreibModusChange={vi.fn()}
          hilfsmittel={["Formula sheet"]}
          hilfsmittelOffen={false}
          onHilfsmittelToggle={vi.fn()}
          abgegeben={false}
          onAbgeben={vi.fn()}
        />
        <PruefbilanzKachel
          aufgaben={[{ nr: "1", titel: "Gauss", thema: "Electrostatics", erreicht: 4, max: 10 }]}
          minuten={90}
        />
      </>,
    );

    expect(dom.textContent).toContain("Timer: ON");
    expect(dom.textContent).toContain("Pages");
    expect(dom.textContent).toContain("In the app");
    expect(dom.textContent).toContain("Hand in");
    expect(dom.textContent).toContain("Exam summary");
    expect(dom.textContent).toContain("4 / 10 points");
    expect(dom.textContent).toContain("Targeted practice");
    expect(dom.textContent).toContain("Break down task 1");
  });

  it("renders ProbeStartDialog in English with .auswahl segmented controls", async () => {
    const dom = await zeige(
      <ProbeStartDialog
        initialOffen
        initialDetail={{ cortex: "Physics", hilfsmittel: [] }}
      />,
    );

    const dialog = dom.querySelector('[data-testid="probe-start-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelectorAll(".pruef-umschalter")).toHaveLength(0);
    expect(dialog.querySelectorAll(".pruef-kopf-knopf")).toHaveLength(0);
    const segmente = dialog.querySelectorAll(".auswahl");
    expect(segmente).toHaveLength(2);
    expect(segmente[0].getAttribute("aria-label")).toBe("Exam type");
    expect(segmente[1].getAttribute("aria-label")).toBe("Select writing mode");

    expect(dom.textContent).toContain("Prepare mock exam");
    expect(dom.textContent).toContain("Subject / Cortex:");
    expect(dom.textContent).toContain("Written");
    expect(dom.textContent).toContain("Oral");
    expect(dom.textContent).toContain("Time limit (countdown)");
    expect(dom.textContent).toContain("Duration (minutes)");
    expect(dom.textContent).toContain("Writing mode");
    expect(dom.textContent).toContain("In the app");
    expect(dom.textContent).toContain("On paper");
    expect(dom.textContent).toContain("Intermediate check (optional, no spoilers)");
    expect(dom.textContent).toContain("Aids (from Cortex rules, fixed)");
    expect(dom.textContent).toContain("No aids allowed");
    expect(dom.textContent).toContain("Cancel");
    expect(dom.textContent).toContain("Start mock exam");
    expect(dom.textContent).not.toMatch(/Probeprüfung|Schriftlich|Mündlich|Schreibmodus|Zeitlimit|Hilfsmittel|Abbrechen/);

    // Switch writing mode to "On paper" and verify aria-pressed state.
    const papierBtn = segmente[1].querySelectorAll("button")[1] as HTMLButtonElement;
    expect(papierBtn.getAttribute("aria-pressed")).toBe("false");
    await act(async () => {
      papierBtn.click();
    });
    expect(papierBtn.getAttribute("aria-pressed")).toBe("true");

    // Switch exam type to "Oral" and verify all oral fields are translated.
    const muendlichBtn = segmente[0].querySelectorAll("button")[1] as HTMLButtonElement;
    await act(async () => {
      muendlichBtn.click();
    });
    expect(muendlichBtn.getAttribute("aria-pressed")).toBe("true");
    expect(dom.textContent).toContain("Examiner style");
    expect(dom.textContent).toContain("Supportive");
    expect(dom.textContent).toContain("Probing");
    expect(dom.textContent).toContain("Strict");
    expect(dom.textContent).toContain("Duration (minutes, empty = open)");
    expect(dom.textContent).toContain("Topic focus (optional, comma-separated)");
    const themenInput = dialog.querySelector('input[type="text"]') as HTMLInputElement;
    expect(themenInput.placeholder).toContain("Gauss's law");
    expect(dom.textContent).not.toMatch(/Prüfer-Stil|Wohlwollend|Nachbohrend|Streng|Themen-Fokus/);
  });

  it("renders Lernen helpers and StartWahl in English with EN locale formatting", async () => {
    expect(messwertText(1234.5, "en")).toBe("1,235");
    expect(messwertText(1234.5, "de")).toBe("1.235");

    const basis = {
      fach: "f1",
      thema: null,
      dauer_min: 15,
      stufe: "C" as const,
      begonnen: false,
      abgeschlossen: false,
      zuletzt: null,
    };

    expect(rollenWort({ ...basis, id: "a", titel: "T", rolle: "uebung" }, "en")).toBe("Exercise");
    expect(rollenWort({ ...basis, id: "b", titel: "T", rolle: "altaufgabe" }, "en")).toBe("Past exam task");

    const gruppen: FachGruppe[] = [
      {
        id: "f1",
        titel: "Physics",
        kapitel: [
          {
            schluessel: "k1",
            nr: 1,
            titel: "Ch 1",
            eintraege: [
              { lektion: { ...basis, id: "1", titel: "Sheet 10", abgeschlossen: true }, thema: null, nummer: "" },
              { lektion: { ...basis, id: "2", titel: "Sheet 2", abgeschlossen: false }, thema: null, nummer: "" },
            ],
          },
        ],
      },
    ];
    const nachTitel = sortiere(gruppen, "titel", "en");
    expect(nachTitel[0].titel).toBe("All lessons");
    expect(nachTitel[0].kapitel[0].titel).toBe("Title A–Z");
    expect(nachTitel[0].kapitel[0].eintraege.map((e) => e.lektion.titel)).toEqual(["Sheet 2", "Sheet 10"]);

    const nachOffen = sortiere(gruppen, "offen", "en");
    expect(nachOffen[0].kapitel.map((k) => k.titel)).toEqual(["Open", "Done"]);

    const dom = await zeige(
      <StartWahl
        lektion={{ ...basis, id: "l1", titel: "Gauss Law" }}
        ort={null}
        laufend={null}
        onStart={vi.fn()}
        onWeiter={vi.fn()}
        onZurueck={vi.fn()}
      />,
    );
    expect(dom.textContent).toContain("How do you want to learn?");
    expect(dom.textContent).toContain("How deep?");
  });

  it("renders Wiederholen exercises and ablauf helpers in English", async () => {
    expect(rhythmusHinweisText("gesteigert", "frei", "en")).toContain("Up & Down:");
    expect(wirkungSatz({ karten: 2, haelt_tage: 1, gewusst: 2, muehe: 0, nicht_gewusst: 0, hakte: [] }, "en")).toBe(
      "That holds until tomorrow.",
    );
    expect(rundeZahlen({ karten: 7, haelt_tage: 3, gewusst: 4, muehe: 1, nicht_gewusst: 2, hakte: ["Gauss"] }, "en")).toEqual({
      zahlen: "4 known · 1 with effort · 2 missed",
      hakte: "Stuck on: Gauss",
    });
    expect(
      kalibrierungSatz(
        { einordnung: "passend", selbst_quote: 0.8, pruefung_quote: 0.78, abweichung: 0.02, reviews: 12, pruefungen: 2 },
        "en",
      ),
    ).toContain("Calibration: Your self-rating matches your mock exams");

    const dom = await zeige(
      <>
        <LueckentextUebung
          segmente={[{ typ: "text", text: "Force: " }, { typ: "luecke", id: "g1", richtigId: "b1" }]}
          bausteine={[{ id: "b1", inhalt: "F = m a" }]}
        />
        <ZuordnenUebung paare={[{ id: "p1", links: "Voltage", rechts: "Volt" }]} />
      </>,
    );

    expect(dom.textContent).toContain("Blocks");
    expect(dom.textContent).toContain("Check");
    expect(dom.textContent).toContain("Term");
    expect(dom.textContent).toContain("Match");
  });
});
