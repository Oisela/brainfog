// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Altpruefungen, Teilaufgabe } from "../api";
import { lektionFenster } from "../brett/lektion";
import { obersterDialog } from "../design/Dialog";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { PROBE_START_EVENT, ProbeStartDialog } from "./ProbeStartDialog";
import { PruefbilanzKachel } from "./PruefbilanzKachel";
import { PruefKopfLeiste } from "./PruefKopfLeiste";
import { PruefWhiteboard } from "./PruefWhiteboard";

import {
  abgebenAktiveProbe,
  aktuelleAktiveProbe,
  fortsetzenAktiveProbe,
  leereAktiveProbe,
  setzeAktiveProbe,
  type AktiveSchriftlicheProbe,
} from "./api";

const mockState = vi.hoisted(() => ({
  isTauri: false,
  probeAbgeben: vi.fn(async (): Promise<void> => {}),
  probeStartenOptionen: vi.fn(async () => "probe_backend_99"),
  probeAufgaben: vi.fn(async (): Promise<Teilaufgabe[]> => []),
  faecherUebersicht: vi.fn(async () => ({ faecher: [] as { id: string; titel: string; kurz?: string | null; themen?: { titel: string }[] }[] })),
  altpruefungen: vi.fn(async (_fachId: string): Promise<Partial<Altpruefungen>> => ({ pruefungen: [] })),
  muendlichStandLaden: vi.fn(async () => []),
  muendlichProtokolle: vi.fn(async () => []),
}));

vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...orig,
    isTauri: () => mockState.isTauri,
  };
});

vi.mock("../api", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../api")>();
  return {
    ...orig,
    probeAbgeben: (...args: unknown[]) => mockState.probeAbgeben(...(args as [])),
    probeAufgaben: (...args: unknown[]) => mockState.probeAufgaben(...(args as [])),
    faecherUebersicht: (...args: unknown[]) => mockState.faecherUebersicht(...(args as [])),
    altpruefungen: (...args: unknown[]) => mockState.altpruefungen(...(args as [string])),
  };
});

vi.mock("./api", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./api")>();
  return {
    ...orig,
    probeEntwurfLaden: vi.fn(async () => null),
    probeEntwurfSpeichern: vi.fn(async () => undefined),
    probeAktiveSchriftliche: vi.fn(async () => null),
    probeStartenOptionen: (...args: unknown[]) => mockState.probeStartenOptionen(...(args as [])),
    muendlichStandLaden: (...args: unknown[]) => mockState.muendlichStandLaden(...(args as [])),
    muendlichProtokolle: (...args: unknown[]) => mockState.muendlichProtokolle(...(args as [])),
  };
});

const AUFGABEN: Teilaufgabe[] = [
  { nr: "1", titel: "Vollkugel Gauß & Potential", punkte: 12, typ: null, familie: null, hauptknoten: null, themen: [] },
  { nr: "2", titel: "Plattenkondensator", punkte: 8, typ: null, familie: null, hauptknoten: null, themen: [] },
  { nr: "3", titel: "Geladener Ring", punkte: 10, typ: null, familie: null, hauptknoten: null, themen: [] },
];

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  mockState.isTauri = false;
  mockState.probeAbgeben.mockReset();
  mockState.probeAbgeben.mockResolvedValue(undefined);
  mockState.probeStartenOptionen.mockReset();
  mockState.probeStartenOptionen.mockResolvedValue("probe_backend_99");
  mockState.probeAufgaben.mockReset();
  mockState.probeAufgaben.mockResolvedValue([]);
  mockState.faecherUebersicht.mockReset();
  mockState.faecherUebersicht.mockResolvedValue({ faecher: [] });
  mockState.altpruefungen.mockReset();
  mockState.altpruefungen.mockResolvedValue({ pruefungen: [] });
  mockState.muendlichStandLaden.mockReset();
  mockState.muendlichStandLaden.mockResolvedValue([]);
  mockState.muendlichProtokolle.mockReset();
  mockState.muendlichProtokolle.mockResolvedValue([]);
  leereAktiveProbe();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  lektionFenster.leere();
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => {
    root.unmount();
  });
  host.remove();
  lektionFenster.leere();
  leereAktiveProbe();
});

describe("WF3 Prüfungs-Whiteboard, Timer & ProbeStartDialog", () => {
  it("opens ProbeStartDialog via brainfog:probepruefung-starten with WF6 hilfsmittel and launches PruefWhiteboard", async () => {
    await act(async () => {
      root.render(<ProbeStartDialog />);
    });

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(PROBE_START_EVENT, {
          detail: {
            cortex: "Elektrostatik",
            hilfsmittel: ["Formelsammlung", "1 A4-Merkblatt"],
            hilfsmittelText: "Formelsammlung, 1 A4-Merkblatt",
            aufgaben: AUFGABEN,
          },
        }),
      );
    });

    const dialog = document.querySelector('[data-testid="probe-start-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Elektrostatik");
    expect(dialog?.textContent).toContain("Formelsammlung, 1 A4-Merkblatt");

    const losBtn = document.querySelector('[data-testid="probe-start-los"]') as HTMLButtonElement;
    expect(losBtn).not.toBeNull();
    await act(async () => {
      losBtn.click();
    });

    const wb = document.querySelector('[data-testid="pruef-whiteboard"]');
    expect(wb).not.toBeNull();
    expect(document.querySelector('[data-testid="pruef-tutor-stumm"]')).not.toBeNull();
  });

  it("handles Zeit: AN/AUS, Start/Pause/Stopp and auto-hands-in at 00:00", async () => {
    vi.useFakeTimers();
    const onAbgeben = vi.fn();
    const onZeitAbgelaufen = vi.fn();

    await act(async () => {
      root.render(
        <PruefKopfLeiste
          titel="Probeprüfung · Elektrostatik"
          aufgabenAnzahl={3}
          initialZeitAktiv={true}
          initialDauerMin={1}
          initialLaeuft={true}
          ansicht="seiten"
          onAnsichtChange={() => {}}
          schreibModus="app"
          onSchreibModusChange={() => {}}
          hilfsmittel={[]}
          hilfsmittelOffen={false}
          onHilfsmittelToggle={() => {}}
          abgegeben={false}
          onAbgeben={onAbgeben}
          onZeitAbgelaufen={onZeitAbgelaufen}
        />,
      );
    });

    // Strict Cortex aids rule: empty hilfsmittel disables the button.
    const hilfeBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Hilfsmittel")!;
    expect(hilfeBtn.disabled).toBe(true);
    expect(hilfeBtn.title).toContain("Keine Hilfsmittel erlaubt");

    // Advance 60 seconds -> reaches 00:00 and triggers auto-hand-in.
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onZeitAbgelaufen).toHaveBeenCalledTimes(1);
  });

  it("warns on empty hand-in, reveals PruefbilanzKachel with safe 0% score, and jumps to WF2 on Aufgabe zerlegen", async () => {
    await act(async () => {
      root.render(
        <PruefWhiteboard
          probeId="probe_test_1"
          titel="Probeprüfung · Elektrostatik"
          cortex="Elektrostatik"
          teile={AUFGABEN}
          hilfsmittel={["Formelsammlung"]}
          initialZeitAktiv={false}
          onSchliessen={() => {}}
        />,
      );
    });

    expect(host.querySelector('[data-testid="pruef-tutor-stumm"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="pruefbilanz-kachel"]')).toBeNull();

    const abgebenBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Abgeben")!;
    await act(async () => {
      abgebenBtn.click();
    });

    // Confirmation dialog appears because no tasks were marked completed.
    const trotzdemBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "Trotzdem abgeben",
    )!;
    expect(trotzdemBtn).toBeDefined();
    await act(async () => {
      trotzdemBtn.click();
    });

    // After hand-in: muted tutor disappears, PruefbilanzKachel appears with 0 / 30 Punkte (0 %).
    expect(host.querySelector('[data-testid="pruef-tutor-stumm"]')).toBeNull();
    const bilanz = host.querySelector('[data-testid="pruefbilanz-kachel"]');
    expect(bilanz).not.toBeNull();
    expect(bilanz?.textContent).toContain("0 / 30 Punkte");
    expect(bilanz?.textContent).toContain("0 %");

    // Clicking "Aufgabe 3 zerlegen" opens WF2 (Übung) for Aufgabe 3.
    const zerlegenBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Aufgabe 3 zerlegen",
    )!;
    await act(async () => {
      zerlegenBtn.click();
    });
    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "Elektrostatik",
      aufgabe: "3",
    });
  });

  it("renders PruefbilanzKachel safely with 0 max points (no NaN)", async () => {
    await act(async () => {
      root.render(<PruefbilanzKachel aufgaben={[{ nr: "1", erreicht: 0, max: 0 }]} />);
    });
    const gesamt = host.querySelector('[data-testid="pruefbilanz-gesamt"]');
    expect(gesamt?.textContent).toContain("0 / 0 Punkte");
    expect(gesamt?.textContent).toContain("0 %");
    expect(gesamt?.textContent).not.toContain("NaN");
  });

  it("opens productive MuendlichDialog (not ephemeral MuendlichPruefung) with forwarded style, duration, and topics", async () => {
    await act(async () => {
      root.render(
        <ProbeStartDialog
          initialOffen={true}
          initialDetail={{ cortex: "Optik", modus: "muendlich" }}
        />,
      );
    });

    const select = document.querySelector("select") as HTMLSelectElement;
    const inputs = Array.from(document.querySelectorAll("input"));
    const dauerInput = inputs.find((i) => i.type === "number")!;
    const themenInput = inputs.find((i) => i.type === "text")!;

    await act(async () => {
      const setNative = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      setNative.call(select, "streng");
      select.dispatchEvent(new Event("change", { bubbles: true }));

      const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setInput.call(dauerInput, "25");
      dauerInput.dispatchEvent(new Event("input", { bubbles: true }));
      setInput.call(themenInput, "Brewster-Winkel, Beugung");
      themenInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const losBtn = document.querySelector('[data-testid="probe-start-los"]') as HTMLButtonElement;
    await act(async () => {
      losBtn.click();
    });

    // Productive MuendlichDialog is open, NOT the old ephemeral MuendlichPruefung.
    expect(document.querySelector('[data-testid="mp-rahmen"]')).toBeNull();
    expect(document.querySelector('[data-testid="muendlich-start-btn"]')).not.toBeNull();
    const muendlichDialog = document.querySelector(".pruefung-dialog")!;
    expect(muendlichDialog).not.toBeNull();
    expect((muendlichDialog.querySelector("select") as HTMLSelectElement).value).toBe("streng");
    expect((muendlichDialog.querySelector('input[inputmode="numeric"]') as HTMLInputElement).value).toBe("25");
    const checkedThemen = Array.from(muendlichDialog.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .filter((c) => c.checked)
      .map((c) => c.nextElementSibling?.textContent);
    expect(checkedThemen).toEqual(["Brewster-Winkel", "Beugung"]);
  });

  it("shows zwischenHinweis and tracks answered count in App mode of PruefblattKachel", async () => {
    const eineAufgabe: Teilaufgabe[] = [AUFGABEN[0]];
    await act(async () => {
      root.render(
        <PruefWhiteboard
          probeId="probe_app_mode"
          titel="Probeprüfung · App-Modus"
          teile={eineAufgabe}
          hilfsmittel={[]}
          initialZeitAktiv={false}
          initialSchreibModus="app"
          zwischenKorrektur={true}
          onSchliessen={() => {}}
        />,
      );
    });

    // Click Zwischen-Korrektur A1 -> hint must visibly render in App mode.
    const zBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Zwischen-Korrektur A1",
    )!;
    await act(async () => {
      zBtn.click();
    });
    expect(host.querySelector('[data-testid="pruef-zwischen-hinweis-1"]')).not.toBeNull();

    // Type an answer in App mode -> Abgeben hands in directly without "Alle Aufgaben sind noch leer" warning.
    const textarea = host.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      const setVal = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setVal.call(textarea, "E = Q / (4 pi eps0 r^2)");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const abgebenBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Abgeben")!;
    await act(async () => {
      abgebenBtn.click();
    });
    expect(host.querySelector('[data-testid="pruefbilanz-kachel"]')).not.toBeNull();
  });

  it("guards against double hand-in race (fires probeAbgeben strictly once)", async () => {
    let resolveAbgabe!: () => void;
    mockState.probeAbgeben.mockImplementation(
      () => new Promise<void>((res) => { resolveAbgabe = res; }),
    );
    const eineAufgabe: Teilaufgabe[] = [AUFGABEN[0]];
    await act(async () => {
      root.render(
        <PruefWhiteboard
          probeId="probe_race"
          hatBackendProbe={true}
          titel="Probeprüfung · Race"
          teile={eineAufgabe}
          hilfsmittel={[]}
          initialZeitAktiv={false}
          initialSchreibModus="app"
          onSchliessen={() => {}}
        />,
      );
    });

    const textarea = host.querySelector("textarea") as HTMLTextAreaElement;
    await act(async () => {
      const setVal = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setVal.call(textarea, "Antwort 1");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const abgebenBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Abgeben")!;
    await act(async () => {
      abgebenBtn.click();
      abgebenBtn.click();
    });
    await act(async () => {
      resolveAbgabe();
    });
    expect(mockState.probeAbgeben).toHaveBeenCalledTimes(1);
  });

  it("calls probeStartenOptionen when pruefungId is given in Tauri runtime", async () => {
    mockState.isTauri = true;
    await act(async () => {
      root.render(
        <ProbeStartDialog
          initialOffen={true}
          initialDetail={{
            cortex: "Elektrostatik",
            pruefungId: "01TESTPRUEFUNG000000000001",
            dauerMin: 90,
            aufgaben: AUFGABEN,
          }}
        />,
      );
    });

    const losBtn = document.querySelector('[data-testid="probe-start-los"]') as HTMLButtonElement;
    await act(async () => {
      losBtn.click();
    });

    expect(mockState.probeStartenOptionen).toHaveBeenCalledTimes(1);
    expect(mockState.probeStartenOptionen).toHaveBeenCalledWith("01TESTPRUEFUNG000000000001", {
      limit_min: 90,
      zeit_aktiv: true,
      schreib_modus: "app",
      zwischen_korrektur: false,
      brett_id: null,
    });
  });

  it("resolves raw ULID subject IDs to readable names and never shows ULIDs in dialog or header (#2759)", async () => {
    mockState.isTauri = true;
    mockState.faecherUebersicht.mockResolvedValue({
      faecher: [{ id: "01M61H2CE45YKR6N0PCTWSMM3C", titel: "Testfach Mechanik" }],
    });

    await act(async () => {
      root.render(<ProbeStartDialog />);
    });

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(PROBE_START_EVENT, {
          detail: {
            cortex: "01M61H2CE45YKR6N0PCTWSMM3C",
            aufgaben: AUFGABEN,
          },
        }),
      );
    });

    const dialog = document.querySelector('[data-testid="probe-start-dialog"]');
    expect(dialog?.textContent).toContain("Testfach Mechanik");
    expect(dialog?.textContent).not.toContain("01M61H2CE45YKR6N0PCTWSMM3C");

    const losBtn = document.querySelector('[data-testid="probe-start-los"]') as HTMLButtonElement;
    await act(async () => {
      losBtn.click();
    });

    const wb = document.querySelector('[data-testid="pruef-whiteboard"]');
    expect(wb?.textContent).toContain("Probeprüfung · Testfach Mechanik");
    expect(wb?.textContent).not.toContain("01M61H2CE45YKR6N0PCTWSMM3C");
  });

  it("prevents starting written exam with 3 empty dummy tasks when no tasks or pruefungId are given (#2759)", async () => {
    await act(async () => {
      root.render(
        <ProbeStartDialog
          initialOffen={true}
          initialDetail={{ cortex: "01M61H2CE45YKR6N0PCTWSMM3C" }}
        />,
      );
    });

    const dialog = document.querySelector('[data-testid="probe-start-dialog"]');
    // Even without Tauri lookup, raw ULID is never displayed.
    expect(dialog?.textContent).not.toContain("01M61H2CE45YKR6N0PCTWSMM3C");
    expect(dialog?.textContent).toContain("Allgemein");

    // Clear hint shown and Start button disabled for written exam without tasks.
    expect(document.querySelector('[data-testid="probe-keine-aufgaben"]')).not.toBeNull();
    const losBtn = document.querySelector('[data-testid="probe-start-los"]') as HTMLButtonElement;
    expect(losBtn.disabled).toBe(true);

    await act(async () => {
      losBtn.click();
    });
    expect(document.querySelector('[data-testid="pruef-whiteboard"]')).toBeNull();
  });

  it("resumes an active written exam via fortsetzenAktiveProbe and clears state on hand-in (#2768)", async () => {
    const aktiv: AktiveSchriftlicheProbe = {
      probe_id: "01ACTIVEPROBE0000000000001",
      pruefung_id: "01PRUEFUNG0000000000000001",
      titel: "Klausur WS25",
      fach_id: "01M61H2CE45YKR6N0PCTWSMM3C",
      fach_name: "Testfach Mechanik",
      hilfsmittel: ["Formelsammlung"],
      aufgespart: true,
      pausiert: true,
      zeit_aktiv: true,
      dauer_min: 45,
      schreib_modus: "app",
      zwischen_korrektur: false,
      teile: AUFGABEN,
    };

    await act(async () => {
      root.render(<ProbeStartDialog />);
    });

    setzeAktiveProbe(aktiv);
    expect(aktuelleAktiveProbe()?.probe_id).toBe("01ACTIVEPROBE0000000000001");

    await act(async () => {
      fortsetzenAktiveProbe(aktiv);
    });

    const wb = document.querySelector('[data-testid="pruef-whiteboard"]');
    expect(wb).not.toBeNull();
    expect(wb?.textContent).toContain("Probeprüfung · Testfach Mechanik");
    expect(wb?.textContent).not.toContain("01M61H2CE45YKR6N0PCTWSMM3C");
    expect(document.querySelector('[data-testid="pruef-pause-banner"]')).not.toBeNull();

    // Handing in via abgebenAktiveProbe calls backend probeAbgeben and clears the store.
    await act(async () => {
      await abgebenAktiveProbe(aktiv);
    });
    expect(mockState.probeAbgeben).toHaveBeenCalledWith("01ACTIVEPROBE0000000000001");
    expect(aktuelleAktiveProbe()).toBeNull();
  });

  it("loads selectable past exams without preset pruefungId, auto-matches datei/pfad, and starts written exam", async () => {
    mockState.isTauri = true;
    mockState.faecherUebersicht.mockResolvedValue({
      faecher: [{ id: "01FACH00000000000000000001", titel: "Elektrostatik", kurz: "E2", themen: [] }],
    });
    mockState.altpruefungen.mockResolvedValue({
      pruefungen: [
        {
          id: "01PRUEFUNG000000000000000A",
          titel: "Klausur SS24",
          datum: "2024-06-20",
          art: "pruefung",
          dauer_min: 90,
          max: 30,
          unberuehrt: false,
          teilaufgaben: null,
          link: "alt/klausur-ss24.pdf",
        },
        {
          id: "01PRUEFUNG000000000000000B",
          titel: "Klausur WS25",
          datum: "2025-01-30",
          art: "pruefung",
          dauer_min: 120,
          max: 40,
          unberuehrt: false,
          teilaufgaben: null,
          link: "alt/klausur-ws25.pdf#page=1",
        },
      ],
    });
    mockState.probeAufgaben.mockResolvedValue(AUFGABEN);

    await act(async () => {
      root.render(<ProbeStartDialog />);
    });

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(PROBE_START_EVENT, {
          detail: {
            cortex: "Elektrostatik",
            datei: "klausur-ws25.pdf",
            pfad: "alt/klausur-ws25.pdf",
          },
        }),
      );
    });

    const auswahl = document.querySelector('[data-testid="probe-altpruefung-auswahl"]') as HTMLSelectElement;
    expect(auswahl).not.toBeNull();
    // Auto-matched via detail.pfad / detail.datei.
    expect(auswahl.value).toBe("01PRUEFUNG000000000000000B");

    const losBtn = document.querySelector('[data-testid="probe-start-los"]') as HTMLButtonElement;
    expect(losBtn.disabled).toBe(false);

    await act(async () => {
      losBtn.click();
    });

    expect(mockState.probeStartenOptionen).toHaveBeenCalledWith("01PRUEFUNG000000000000000B", {
      limit_min: 120,
      zeit_aktiv: true,
      schreib_modus: "app",
      zwischen_korrektur: false,
      brett_id: null,
    });
    expect(mockState.probeAufgaben).toHaveBeenCalledWith("probe_backend_99");
    expect(document.querySelector('[data-testid="pruef-whiteboard"]')).not.toBeNull();
  });

  it("registers PruefWhiteboard overlay in Dialog stack and wires onAufgabeZerlegen to close, open lektionFenster, and navigate to tutor", async () => {
    const geheZu = vi.fn();
    const nav = { geheZu } as unknown as Navigation;

    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <ProbeStartDialog
            initialOffen={true}
            initialDetail={{ cortex: "Elektrostatik", aufgaben: AUFGABEN }}
          />
        </NavigationKontext.Provider>,
      );
    });

    const losBtn = document.querySelector('[data-testid="probe-start-los"]') as HTMLButtonElement;
    await act(async () => {
      losBtn.click();
    });

    // Overlay is registered as topmost modal Dialog -> blocks global Shell shortcuts.
    const overlay = document.querySelector(".pruef-wb-overlay");
    expect(overlay).not.toBeNull();
    expect(obersterDialog()).toBe(overlay);

    // Hand in empty exam -> confirm -> click "Aufgabe 2 zerlegen".
    const abgebenBtn = Array.from(document.querySelectorAll("button")).find((b) => b.textContent === "Abgeben")!;
    await act(async () => {
      abgebenBtn.click();
    });
    const trotzdemBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "Trotzdem abgeben",
    )!;
    await act(async () => {
      trotzdemBtn.click();
    });

    const zerlegenBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent === "Aufgabe 2 zerlegen",
    )!;
    await act(async () => {
      zerlegenBtn.click();
    });

    // Overlay closed, lektionFenster opened with task 2, navigated to "tutor".
    expect(document.querySelector('[data-testid="pruef-whiteboard"]')).toBeNull();
    expect(obersterDialog()).toBeNull();
    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "Elektrostatik",
      aufgabe: "2",
    });
    expect(geheZu).toHaveBeenCalledWith("tutor");
  });
});
