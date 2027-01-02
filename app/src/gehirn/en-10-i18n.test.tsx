// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Bau } from "../bau/Bau";
import { TafelSeite } from "../buehne/TafelSeite";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { formatiereBytes } from "../inspektor/api";
import { InspektorPanel } from "../inspektor/InspektorPanel";
import { ThemaInfo } from "./SternbildTafel";
import { AbTrainingTab } from "./werkstatt/AbTrainingTab";
import { ADMIN_REGIE_FAELLE, lokalisiereAdminRegieFall } from "./werkstatt/AdminRegieDaten";
import { AssemblerTab } from "./werkstatt/AssemblerTab";
import {
  assembleCortexBriefing,
  baue5FragenCheck,
  berechneFuehrungsGrad,
  FAECHER_THEMEN,
  gedaechtnisseFuer,
  INITIAL_BAUSTEINE,
  INITIAL_DIFFS,
  INITIAL_REFLECTOR_LOG,
  VORLAGEN_KATALOG,
  zugriffsMatrixFuer,
} from "./werkstatt/daten";
import { PlaybookTab } from "./werkstatt/PlaybookTab";
import { PruefstandTab } from "./werkstatt/PruefstandTab";
import { ReflectorTab } from "./werkstatt/ReflectorTab";
import { UebersichtTab } from "./werkstatt/UebersichtTab";
import { geruestAlsText, geruestFuer } from "./werkstatt/vorlagenGeruest";
import { VorlagenTab } from "./werkstatt/VorlagenTab";
import { WhiteboardTab } from "./werkstatt/WhiteboardTab";

describe("EN-10 i18n: Gehirn, Tutor-Werkstatt, Bau, Inspektor & Bühne", () => {
  let host: HTMLDivElement;
  let root: Root | null = null;

  function renderIn(el: ReactElement): HTMLDivElement {
    if (root) {
      act(() => root!.unmount());
    }
    host.innerHTML = "";
    root = createRoot(host);
    act(() => {
      root!.render(el);
    });
    return host;
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setzeAppSprache("en");
    host = document.createElement("div");
    document.body.appendChild(host);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host.remove();
    setzeAppSprache("de");
  });

  it("renders ThemaInfo (SternbildTafel) in English", () => {
    const el = renderIn(
      <ThemaInfo
        themaStand={{
          thema: "optics-brewster",
          staerke: 0.7,
          vertrauen: 0.8,
          knoten: 3,
          kaum: 0,
          wackelig: 1,
          sitzt: 2,
          schwaechste: [],
          anfang: { allein: 2, mit_hilfe: 1, gesamt: 3, staerke: 0.67, zuletzt: "2026-12-30" },
          durchgerechnet: { allein: 1, mit_hilfe: 0, gesamt: 1, staerke: 1, zuletzt: "2026-12-30" },
          wirkt: { arten: [], zeile: "" },
        }}
        eintraege={[]}
      />,
    );
    expect(el.textContent).toContain("Started solo");
    expect(el.textContent).toContain("Worked through");
    expect(el.textContent).toContain("2 of 3");
  });

  it("renders WhiteboardTab Flowchart in English including Sweller scenario pill", () => {
    const el = renderIn(<WhiteboardTab onWechsleTab={vi.fn()} />);
    expect(el.textContent).toContain("Cortex Flowchart");
    expect(el.textContent).toContain("COLUMN 1 · INPUT & 6 MEMORIES");
    expect(el.textContent).toContain("Fit all");

    const anaBtn = Array.from(el.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Auto · Analysis III (Stuck)"),
    );
    expect(anaBtn).toBeTruthy();
    act(() => {
      anaBtn!.click();
    });
    expect(el.textContent).toContain("Sweller: high guidance");
  });

  it("renders Tutor-Werkstatt tabs in English", () => {
    const noop = vi.fn();

    let el = renderIn(
      <UebersichtTab
        bausteine={INITIAL_BAUSTEINE}
        katalog={VORLAGEN_KATALOG}
        themen={FAECHER_THEMEN}
        offeneDiffs={2}
        onStartIndividuellAb={noop}
        onOeffneAssemblerFuer={noop}
        onOeffneReflector={noop}
        onOeffnePlaybookEbene={noop}
        onOeffneVorlagen={noop}
      />,
    );
    expect(el.textContent).toContain("Proactive Cortex Trigger");
    expect(el.textContent).toContain("Main Brain / Gold Core (Flow: When · Where · How)");

    el = renderIn(
      <PlaybookTab
        bausteine={INITIAL_BAUSTEINE}
        initialFilter="alle"
        hatSnapshot={false}
        onToggleAktiv={noop}
        onBewerte={noop}
        onBearbeiteText={noop}
        onHinzufuegen={noop}
        onResetGold={noop}
        onRestoreSnapshot={noop}
      />,
    );
    expect(el.textContent).toContain("Delta Playbook: Rules & Building Blocks");
    expect(el.textContent).toContain("+ New block");

    el = renderIn(
      <VorlagenTab
        katalog={VORLAGEN_KATALOG}
        kalibriertKeys={new Set()}
        onStarteAdminAb={noop}
        onNeueVorlage={noop}
      />,
    );
    expect(el.textContent).toContain("Template Catalog");
    expect(el.textContent).toContain("Tutor explanation flow");

    el = renderIn(
      <ReflectorTab
        diffs={INITIAL_DIFFS}
        log={INITIAL_REFLECTOR_LOG}
        onDiffUebernehmen={noop}
        onDiffVerwerfen={noop}
        onAbschlussFeedback={noop}
        onRollbackLog={noop}
      />,
    );
    expect(el.textContent).toContain("Approval requests for Gold Core & Standard");

    el = renderIn(<PruefstandTab />);
    expect(el.textContent).toContain("System Diagnostics (Cortex End-to-End)");
    expect(el.textContent).toContain("Model Pair Benchmark (Speed, Cost, Quality)");

    el = renderIn(
      <AbTrainingTab
        startModus="admin"
        fokusVorlage={null}
        kalibriertKeys={new Set()}
        onAdminAbgeschlossen={noop}
        onIndividuellAbgeschlossen={noop}
      />,
    );
    expect(el.textContent).toContain("Comprehension test");
    expect(el.textContent).toContain("Tiles");
    expect(el.textContent).toContain("Hints (Anti-Spoiler)");
    expect(el.textContent).toContain("Explanation Pace");
    expect(el.textContent).toContain("Single Tiles (G2)");
    expect(el.textContent).toContain("Update default & Next →");

    el = renderIn(
      <AssemblerTab
        bausteine={INITIAL_BAUSTEINE}
        katalog={VORLAGEN_KATALOG}
        themen={FAECHER_THEMEN}
        auftrag={{
          themaId: FAECHER_THEMEN[0].id,
          modus: "lektion",
          modell: "claude-sonnet",
          wunsch: "",
        }}
        onAuftrag={noop}
      />,
    );
    expect(el.textContent).toContain("GUIDANCE LEVEL (Sweller):");
    expect(el.textContent).toContain("EXPLANATION SCAFFOLD FOR");
  });

  it("localizes daten.ts, vorlagenGeruest.ts, and AdminRegieDaten.ts in English", () => {
    const fuehrung = berechneFuehrungsGrad(FAECHER_THEMEN[0], "en");
    expect(fuehrung.titel).toContain("Worked Example");

    const briefing = assembleCortexBriefing(
      { themaId: FAECHER_THEMEN[0].id, modus: "lektion", modell: "claude-sonnet", wunsch: "" },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
      "en",
    );
    expect(briefing.skriptGrenze).toContain("Auto →");

    const schritte = baue5FragenCheck(briefing, "lektion", "en");
    expect(schritte[0].titel).toBe("Diagnosis (What is missing exactly?)");

    expect(geruestFuer("strahlengang", "en").nieUeberspringen).toContain("third ray");
    expect(geruestAlsText("strahlengang", "en")).toContain("EXPLANATION SCAFFOLD FOR strahlengang");
    for (const neuKey of ["experiment-aufbau", "operator-kommutator", "phasendiagramm-thermo", "schaltkreis-bode"]) {
      expect(geruestAlsText(neuKey, "en")).toContain(`EXPLANATION SCAFFOLD FOR ${neuKey}`);
      expect(geruestFuer(neuKey, "en").schritte.length).toBeGreaterThanOrEqual(5);
    }

    expect(gedaechtnisseFuer("en")[0].name).toContain("Gold Core");
    expect(zugriffsMatrixFuer("en")[0].akteur).toBe("Live Tutor");

    const regieEn = lokalisiereAdminRegieFall(ADMIN_REGIE_FAELLE[0], "en");
    expect(regieEn.titel).toContain("When Lesson (left)");
  });

  it("renders InspektorPanel, formatiereBytes, TafelSeite, and Bau navigation in English", () => {
    expect(formatiereBytes(1536, "en")).toBe("1.5 KB");
    expect(formatiereBytes(1536, "de")).toBe("1,5 KB");

    let el = renderIn(<InspektorPanel />);
    expect(el.textContent).toContain("Live trace");
    expect(el.textContent).toContain("DB/Storage");
    expect(el.textContent).toContain("1-click bundle");

    el = renderIn(<TafelSeite />);
    expect(el.textContent).toContain("No board on the large board yet");
    expect(el.textContent).toContain("Templates");

    el = renderIn(<Bau />);
    expect(el.textContent).toContain("Build");
    expect(el.textContent).toContain("Feedback");
    expect(el.textContent).toContain("What's new");
    expect(el.textContent).toContain("Diagnostics");
  });
});
