// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { einstellungenSuche, terminStand } from "../ansichten/Einstellungen";
import { VaultContext } from "../vault";
import type { ArtWahl, Verbindungen } from "../tutor/verbindungen";
import { setzeAppSprache } from "./appSprache";
import type { EinstellungenDateienApi } from "./dateien";
import { DecisionRouterEinstellung } from "./DecisionRouterEinstellung";
import { EntwicklerEinstellung } from "./EntwicklerEinstellung";
import { FallbackEinstellung } from "./FallbackEinstellung";
import { Gefahrenzone } from "./Gefahrenzone";
import { GeraetEinstellung } from "./GeraetEinstellung";
import { GeraeteWahl, type GeraeteApi } from "./GeraeteWahl";
import { GespeichertRahmen } from "./gespeichert";
import { InspektorEinstellung } from "./InspektorEinstellung";
import { aktionText, plattformName } from "./mcp";
import { BackupAnzeige, SyncAnzeige } from "./SeiteDaten";
import { SeiteDateien } from "./SeiteDateien";
import { KalenderEinstellung, WetterEinstellung } from "./SeiteHeute";
import { KartenGrenzenEinstellung, LernzeitAnzeige, PausenEinstellung, Tagesgrenze } from "./SeiteLernen";
import { McpAnzeige } from "./SeiteMcp";
import { SeiteSchreiben } from "./SeiteSchreiben";
import { SeiteSprache, type StimmeApi } from "./SeiteSprache";
import { bereichText, LernstandZuruecksetzen, tagText, vorschauZeilen } from "./Zuruecksetzen";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));
vi.mock("../pdfquellen/PdfOrdner", () => ({ PdfOrdner: () => null }));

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
    if (cmd === "tagesgrenze_lesen") return 60;
    if (cmd === "lernzeit_heute") return { minuten: 30, grenze_min: 60, erreicht: false };
    if (cmd === "pomodoro_lesen") return { an: true, arbeit_min: 25, pause_min: 5 };
    if (cmd === "karten_grenzen_lesen") return { minuten: 20, neue: 15, mc_richtig: 2 };
    if (cmd === "kamera_kalibrierung_laden") return { profil: null, alle: [] };
    return null;
  });
});

afterEach(async () => {
  try {
    await act(async () => {
      root.unmount();
    });
    ziel.remove();
  } finally {
    setzeAppSprache("de");
    localStorage.clear();
    vi.clearAllMocks();
  }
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
    expect(text).toContain("Local heuristic — add a Gemini or OpenRouter key");
    expect(text).toContain("Developer");
    expect(text).toContain("Developer inspector");
  });

  it("localizes terminStand and renders SeiteLernen components in English", async () => {
    const heute = new Date(2026, 11, 5);
    expect(terminStand("2026-12-05", heute, "en")).toBe("today");
    expect(terminStand("2026-12-06", heute, "en")).toBe("tomorrow");
    expect(terminStand("2026-12-17", heute, "en")).toBe("in 12 days");
    expect(terminStand("2026-12-04", heute, "en")).toBe("past");
    expect(terminStand("invalid", heute, "en")).toBe("open");

    await zeichne(
      <>
        <LernzeitAnzeige l={{ minuten: 60, grenze_min: 60, erreicht: true }} />
        <Tagesgrenze />
        <PausenEinstellung />
        <KartenGrenzenEinstellung />
      </>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Daily limit reached, time for a break");
    expect(text).toContain("Daily limit");
    expect(text).toContain("Study until break");
    expect(text).toContain("Break length");
    expect(text).toContain("Cards: minutes per day");
    expect(text).toContain("New cards per day");
    expect(text).toContain("Correct answers before free recall");
  });

  it("renders BackupAnzeige, SyncAnzeige, and McpAnzeige in English", async () => {
    expect(aktionText("geaendert", "en")).toBe("edited");
    expect(plattformName("other", "en")).toBe("Other");

    const jetzt = new Date(2026, 11, 5, 12, 0);
    await zeichne(
      <>
        <BackupAnzeige s={{ ordner: "/backups", letztes: null, anzahl: 0, warnung: true, uncommitted: 0 }} jetzt={jetzt} />
        <SyncAnzeige s={{ git: false, remote: false, status: null, konflikte: [] }} />
        <McpAnzeige
          s={{ schreiben: false, programm: "/usr/bin/lern-mcp", mitgeliefert: true, letzte: [] }}
          vault="/vault"
          jetzt={jetzt}
          laeuft={false}
          onSchreiben={() => {}}
          os="linux"
        />
      </>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("No backup on this device yet.");
    expect(text).toContain("Folder:");
    expect(text).toContain("The vault is not a Git repository; sync is not set up.");
    expect(text).toContain("AIs can read your vault, but cannot change anything.");
    expect(text).toContain("Allow AIs to write");
    expect(text).toContain("Connect a client");
    expect(text).toContain("Step-by-step guide (Linux)");
    expect(text).toContain("Recently written");
  });

  it("renders SeiteDateien in English", async () => {
    const api: EinstellungenDateienApi = {
      vaults: async () => [{ id: "v1", name: "Uni", pfad: "/uni" }],
      einrichten: async () => ({ id: "v2", schon_bekannt: false }),
      entfernen: async () => {},
      einlesen: async () => ({ gesamt: 0, neu: [], verschoben: 0 }),
      baum: async () => ({ dateien: [], ordner: ["Physics"], cortex: [], verschieben: [] }),
      schalter: async () => ({ cortex: false, lesen: true, ablegen: false, verschieben: false }),
      schalterSetzen: async () => {},
      einordnenVorschlagen: async () => ({ vorschlaege: [], mehr: 0, kosten_usd: 0, warnungen: [] }),
      einordnenBestaetigen: async () => {},
      driveBefehl: async () => [],
      driveBefehlSetzen: async () => {},
    };
    await zeichne(
      <GespeichertRahmen>
        <SeiteDateien api={api} os="linux" />
      </GespeichertRahmen>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Add folder");
    expect(text).toContain("Sync with Google Drive");
    expect(text).toContain("Folders in Uni");
    expect(text).toContain("Is a Cortex");
    expect(text).toContain("Classify folder");
  });

  it("renders SeiteSprache in English", async () => {
    const stand = {
      modell_da: true,
      modell_bytes: 500_000_000,
      laedt: false,
      variante: "whisper",
      varianten: [{ id: "whisper", titel: "Whisper", beschreibung: "local", bytes: 500_000_000, da: true }],
    };
    const stimme: StimmeApi = {
      loeschen: async () => stand,
      probe: async () => {},
      kosten: async () => ({}),
      grenzeSetzen: async () => ({}),
    };
    await zeichne(
      <GespeichertRahmen>
        <SeiteSprache
          api={{ stand: async () => stand, laden: async () => true, abbruch: async () => {}, waehlen: async () => stand }}
          stimme={stimme}
          geraete={GERAETE_API}
        />
      </GespeichertRahmen>,
    );
    const text = ziel.textContent ?? "";
    expect(text).toContain("Speech recognition");
    expect(text).toContain("Listening on this device");
    expect(text).toContain("Transcribe lectures");
    expect(text).toContain("Live mode");
    expect(text).toContain("Voice pipeline");
    expect(text).toContain("Camera whiteboard");
    expect(text).toContain("Live writing");
    expect(text).toContain("How to speak");
    expect(text).toContain("Your voice");
  });
});
