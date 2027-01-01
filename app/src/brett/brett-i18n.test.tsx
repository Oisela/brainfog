// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { kachelBezeichnung } from "./abdecken/abdecken";
import { AbdeckEbene, AbdeckLeiste } from "./abdecken/AbdeckModus";
import { BrettFlaeche } from "./BrettFlaeche";
import {
  formatiereLiveProtokoll,
  formatiereTokens,
  fortschritt,
  kiBilanzText,
  liveBilanz,
} from "./fortschritt";
import { LektionFenster } from "./LektionFenster";
import { messen, messenZusammenfassung, pruefeSkizzeBild } from "./messen/messen";
import { MessenFenster } from "./messen/MessenFenster";
import { nurStiftTooltip } from "./stift/eingabe";
import { SchreibLeinwand } from "./stift/SchreibLeinwand";
import { UebungFenster } from "./UebungFenster";
import { machtGerade, modellKurz } from "./warten";
import { klassifiziereWebEingabe } from "./webSuche";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  invoke: async (befehl: string) => {
    if (befehl === "tutor_lektion_start") {
      return {
        cortex: "Physics",
        quellen: [{ datei: "d1", pfad: "Physics/Sheet1.pdf", gewaehlt: true, dateiart: "uebungsblatt" }],
      };
    }
    if (befehl === "brett_verlauf") return [];
    if (befehl === "brett_kachel_datei") return null;
    if (befehl === "wb_abschluss_vorschlag") return null;
    if (befehl === "wb_feynman_offen") return [];
    if (befehl === "modellwahl_lesen") return { verbindung: null, modell: null, modelle: [] };
    if (befehl === "uebung_kette_themen") return [];
    return null;
  },
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async () => () => {},
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

function render(node: React.ReactNode) {
  act(() => {
    root.render(node);
  });
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  setzeAppSprache("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  messen.weg("test-messen");
  setzeAppSprache("de");
});

describe("brett/ EN i18n (Karte 3231)", () => {
  it("localizes abdecken helpers, AbdeckLeiste and AbdeckEbene", () => {
    const el: BrettLiegend = {
      id: "k1",
      art: "formel",
      wer: "tutor",
      x: 0,
      y: 0,
      formel: "F = ma",
    };
    expect(kachelBezeichnung(el, "en")).toBe("Formula");

    render(
      <>
        <AbdeckLeiste
          aufgedeckt={1}
          gesamt={3}
          onAlleAbdecken={() => {}}
          onAlleAufdecken={() => {}}
          onBeenden={() => {}}
        />
        <AbdeckEbene
          elemente={[el]}
          kisten={new Map([["k1", { x: 0, y: 0, b: 200, h: 120 }]])}
          aufgedeckt={new Set()}
          onUmschalten={() => {}}
        />
      </>,
    );

    expect(container.textContent).toContain("1 / 3 revealed");
    expect(container.textContent).toContain("Known: 0 · Again: 0");
    expect(container.textContent).toContain("Only Again");
    expect(container.textContent).toContain("Cover all");
    expect(container.textContent).toContain("Reveal all");
    expect(container.textContent).toContain("Exit");
    expect(container.textContent).toContain("Reveal Formula");
  });

  it("localizes messen helpers and MessenFenster", () => {
    const badFile = new File(["abc"], "notes.txt", { type: "text/plain" });
    expect(pruefeSkizzeBild(badFile, "en")).toContain("Only PNG, JPEG, or WebP");
    const messung = {
      thema: { id: "t1", titel: "Electric flux", pfad: "Physics/Electric flux" },
      fragen: [
        {
          id: "q1",
          knoten: ["flux"],
          frage: "What is the unit of electric flux?",
          optionen: [
            { index: 0, text: "V·m" },
            { index: 1, text: "N/C" },
          ],
          richtig: [0],
          eingabe: false,
          antwort: "V·m",
        },
      ],
      luecken: false,
    };
    expect(
      messenZusammenfassung(
        messung,
        {
          fragen: [],
          sitzt: [{ id: "1", titel: "Gauss" }],
          fehlt: [],
        },
        "en",
      ),
    ).toContain("Gauss");

    messen.frage("test-messen", "v1", messung);
    messen.zeige("test-messen", true);

    render(<MessenFenster />);
    expect(document.body.textContent).toContain("Quick check");
    expect(document.body.textContent).toContain("Multiple Choice");
    expect(document.body.textContent).toContain("I don't know");
    expect(document.body.textContent).toContain("Submit");
  });

  it("localizes stift tooltip and SchreibLeinwand toolbar", () => {
    expect(nurStiftTooltip({ nurStift: false, stiftErkannt: false }, "en")).toContain("Palm rejection");
    expect(nurStiftTooltip({ nurStift: true, stiftErkannt: true }, "en")).toContain("Palm rejection active");

    render(<SchreibLeinwand blattId="test-blatt" />);

    expect(container.querySelector('[aria-label="Writing sheet tools"]')).not.toBeNull();
    expect(container.textContent).toContain("Pen");
    expect(container.textContent).toContain("Eraser");
    expect(container.textContent).toContain("Page 1 / 1");
    expect(container.textContent).toContain("0 strokes");
  });

  it("localizes fortschritt, warten and webSuche helpers", () => {
    const f = fortschritt(
      { quellen: 2, gelesen: 1, geplant: 0, schreibt: 0, planFertig: false, abschnitte: null, seitMs: 12000 },
      "en",
    );
    expect(f.schritt.text).toBe("Reading sources: 1 of 2");
    expect(f.zeit).toBe("0:12");

    expect(formatiereTokens(1450, "en")).toBe("1,450");
    const bilanz = liveBilanz(["PDF lesen", "Plan schreiben"], { 1: { tokens_ein: 1200, tokens_aus: 300 } }, false);
    expect(kiBilanzText(bilanz, false, "en")).toContain("AI: 2 · 1,500 tokens");
    expect(formatiereLiveProtokoll(["PDF lesen"], false, {}, "en")).toContain("Live activity (1 step");

    expect(modellKurz("", "en")).toBe("the model");
    expect(
      machtGerade({ was: "Planning", zeichen: 42, stilleS: 0, modell: "Gemini", danach: "Ready" }, "en"),
    ).toContain("working on: Planning · Gemini writing (42 chars) · next: Ready");

    expect(klassifiziereWebEingabe("javascript:alert(1)", "en")).toEqual({
      art: "fehler",
      meldung: "Please enter a valid public http or https URL.",
    });
  });

  it("renders LektionFenster in English", async () => {
    render(<LektionFenster wo={{ cortex: "Physics" }} />);
    await flush();

    expect(document.body.textContent).toContain("Create lesson");
    expect(document.body.textContent).toContain("The tutor explains a topic from your sources, step by step.");
    expect(document.body.querySelector('button[aria-label="Close"]')).not.toBeNull();
    expect(document.body.textContent).toContain("Language");
    expect(document.body.textContent).toContain("Closeness to script");
    expect(document.body.textContent).toContain("Level of detail");
  });

  it("renders UebungFenster in English", async () => {
    render(<UebungFenster wo={{ cortex: "Physics" }} />);
    await flush();

    expect(document.body.textContent).toContain("Start exercise");
    expect(document.body.textContent).toContain("Solve sheet");
    expect(document.body.textContent).toContain("Topic with cards");
    expect(document.body.textContent).toContain("Theory first?");
    expect(document.body.textContent).toContain("Who solves?");
    expect(document.body.textContent).toContain("Quiet mode");
    expect(document.body.textContent).toContain("Where do you write?");
  });

  it("renders BrettFlaeche toolbar and board labels in English", () => {
    const stand: BrettStand = {
      id: "wb-en-test",
      titel: "Mechanics",
      cortex: "Physics",
      elemente: [
        {
          id: "t1",
          art: "text",
          wer: "tutor",
          x: 0,
          y: 0,
          text: "Newton's second law",
        },
      ],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    };

    render(<BrettFlaeche stand={stand} />);

    expect(container.querySelector('[aria-label="Board view"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Zoom out"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Zoom in"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Board Mechanics"]')).not.toBeNull();
    expect(container.textContent).toContain("Whole board");
    expect(container.textContent).toContain("To step");
    expect(container.textContent).toContain("Cover");
    expect(container.textContent).toContain("Split");
  });
});
