// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { einstellungenSuche } from "../ansichten/Einstellungen";
import { VaultContext } from "../vault";
import type { ArtWahl, Verbindungen } from "../tutor/verbindungen";
import { setzeAppSprache } from "./appSprache";
import { DecisionRouterEinstellung } from "./DecisionRouterEinstellung";
import { EntwicklerEinstellung } from "./EntwicklerEinstellung";
import { FallbackEinstellung } from "./FallbackEinstellung";
import { Gefahrenzone } from "./Gefahrenzone";
import { GeraetEinstellung } from "./GeraetEinstellung";
import { GeraeteWahl, type GeraeteApi } from "./GeraeteWahl";
import { GespeichertRahmen } from "./gespeichert";
import { InspektorEinstellung } from "./InspektorEinstellung";
import { KalenderEinstellung, WetterEinstellung } from "./SeiteHeute";
import { SeiteSchreiben } from "./SeiteSchreiben";
import { bereichText, LernstandZuruecksetzen, tagText, vorschauZeilen } from "./Zuruecksetzen";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));

const ARTEN: ArtWahl[] = [
  { art: "claude-abo", name: "Claude", modelle: [{ id: "sonnet", name: "Sonnet", hinweis: "" }] },
  { art: "anthropic-api", name: "Anthropic API", modelle: [{ id: "sonnet", name: "Sonnet", hinweis: "" }] },
];

const VERBINDUNGEN: Verbindungen = {
  schema: "verbindungen/1",
  verbindungen: [
    { id: "c1", name: "Claude Sub", art: "claude-abo", modelle: { normal: "sonnet", schnell: "sonnet" } },
    { id: "a1", name: "Anthropic API", art: "anthropic-api", modelle: { normal: "sonnet", schnell: "sonnet" }, schluessel: "k" },
  ],
  tutoren: { frei: "c1" },
  fallback: { aktiv: true, kostenpflichtig_erlauben: true },
};

const GERAETE_API: GeraeteApi = {
  liste: async () => ({
    eingaenge: ["USB Mic"],
    ausgaenge: ["Headphones"],
    standard_eingang: "USB Mic",
    standard_ausgang: "Headphones",
  }),
  anwenden: async () => {},
  testton: async () => {},
  pegelStart: async () => {},
  pegel: async () => 0.25,
  pegelStopp: async () => {},
};

let root: Root;
let ziel: HTMLElement;

async function zeichne(el: ReactElement) {
  await act(async () => {
    root.render(el);
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  setzeAppSprache("en");
  ziel = document.createElement("div");
  document.body.appendChild(ziel);
  root = createRoot(ziel);
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "schreiben_eigene_woerter") return [];
    if (cmd === "latex_status") return { aktiv: null, verfuegbar: [], hinweis: null };
    if (cmd === "aussen_einstellung") return { wetter_ort: null, kalender: null };
    if (cmd === "faecher_uebersicht") return { faecher: [] };
    if (cmd === "zuruecksetzen_liste") return [];
    if (cmd === "zuruecksetzen_vorschlaege") return [];
    return null;
  });
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  ziel.remove();
  localStorage.clear();
  vi.clearAllMocks();
});

describe("EN-03 settings search and component rendering in English mode", () => {
  it("finds expected settings pages for English queries via einstellungenSuche", () => {
    expect(einstellungenSuche("darstellung", "backup", "en").treffer.map((s) => s.id)).toContain("dateien");
    expect(einstellungenSuche("darstellung", "voice", "en").treffer.map((s) => s.id)).toContain("tutor");
    expect(einstellungenSuche("darstellung", "reset", "en").treffer.map((s) => s.id)).toEqual(
      expect.arrayContaining(["lernen", "dateien"]),
    );
    expect(einstellungenSuche("darstellung", "folder", "en").treffer.map((s) => s.id)).toContain("dateien");
    expect(einstellungenSuche("darstellung", "deadline", "en").treffer.map((s) => s.id)).toContain("lernen");
  });

  it("renders SeiteSchreiben in English", async () => {
    await zeichne(
      <GespeichertRahmen>
        <SeiteSchreiben />
      </GespeichertRahmen>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Writing coach");
    expect(text).toContain("Jump key");
    expect(text).toContain("Auto-compile");
    expect(text).toContain("Detected");
    expect(text).toContain("checking …");
  });

  it("renders WetterEinstellung and KalenderEinstellung in English", async () => {
    await zeichne(
      <>
        <WetterEinstellung />
        <KalenderEinstellung />
      </>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Weather");
    expect(text).toContain("Calendar");
    expect([...ziel.querySelectorAll("button")].filter((b) => b.textContent === "Save")).toHaveLength(2);
  });

  it("renders LernstandZuruecksetzen and its helpers in English", async () => {
    expect(tagText("2026-12-01", "en")).toBe("Dec 1, 2026");
    expect(bereichText(null, "2026-12-01", "en")).toBe("All subjects, everything before Dec 1, 2026");
    expect(vorschauZeilen({ karten: 1, wiederholungen: 2, belege: 3 }, true, "en")).toEqual([
      "1 card moves to trash",
      "2 reviews no longer count (review starts over)",
      "Levels and evidence in Brain no longer count (3)",
      "History and study time before that will be hidden",
    ]);

    await zeichne(<LernstandZuruecksetzen />);
    const text = ziel.textContent ?? "";
    expect(text).toContain("Scope");
    expect(text).toContain("Reset …");
    expect(text).toContain("none yet");
  });

  it("renders Gefahrenzone and its RESET confirmation dialog in English", async () => {
    await zeichne(<Gefahrenzone />);
    expect(ziel.textContent).toContain("Setup");
    expect(ziel.textContent).toContain("Danger zone");
    const btn = [...ziel.querySelectorAll("button")].find((b) => b.textContent === "Reset local app settings …")!;
    await act(async () => {
      btn.click();
    });
    const dlg = document.querySelector('[role="dialog"]');
    expect(dlg?.textContent).toContain("Reset local app settings?");
    expect(dlg?.textContent).toContain("RESET");
  });

  it("renders FallbackEinstellung in English", async () => {
    await zeichne(
      <GespeichertRahmen>
        <FallbackEinstellung daten={VERBINDUNGEN} arten={ARTEN} onSpeichere={() => {}} />
      </GespeichertRahmen>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Automatic failover & cost protection");
    expect(ziel.querySelector('ol[aria-label="Fallback order"]')).toBeTruthy();
    expect(text).toContain("Subscription");
    expect(text).toContain("paid");
    expect(ziel.querySelector('input[aria-label="Daily limit for API fallback"]')).toBeTruthy();
    expect(ziel.querySelector('input[aria-label="Monthly limit for API fallback"]')).toBeTruthy();
  });

  it("renders GeraeteWahl in English", async () => {
    await zeichne(
      <GespeichertRahmen>
        <GeraeteWahl api={GERAETE_API} />
      </GespeichertRahmen>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Microphone and output");
    expect(ziel.querySelector('[role="meter"][aria-label="Microphone level"]')).toBeTruthy();
    expect(text).toContain("Test tone");
    expect(text).toContain("System default (USB Mic)");
  });

  it("renders GeraetEinstellung in English", async () => {
    await zeichne(
      <VaultContext.Provider
        value={{
          vault: {
            root: "/vault",
            id: "v",
            schema: 1,
            device: "pc",
            devices: ["pc"],
            stats: {},
          },
          wechsle: () => {},
          fehler: null,
        }}
      >
        <GeraetEinstellung />
      </VaultContext.Provider>,
    );
    expect(ziel.textContent).toContain("Device");
    expect(ziel.querySelector('input[placeholder="e.g. pc, laptop"]')).toBeTruthy();
    expect(ziel.textContent).toContain("Save");
  });

  it("renders DecisionRouterEinstellung, EntwicklerEinstellung, and InspektorEinstellung in English", async () => {
    await zeichne(
      <GespeichertRahmen>
        <DecisionRouterEinstellung daten={VERBINDUNGEN} schluesselDa={{}} onSpeichere={() => {}} />
        <EntwicklerEinstellung />
        <InspektorEinstellung />
      </GespeichertRahmen>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Template routing");
    expect(text).toContain("Ready, currently using local heuristic");
    expect(text).toContain("Developer");
    expect(text).toContain("Developer inspector");
  });
});
