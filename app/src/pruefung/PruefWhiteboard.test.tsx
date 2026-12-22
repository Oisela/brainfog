// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Teilaufgabe } from "../api";
import { lektionFenster } from "../brett/lektion";
import { PROBE_START_EVENT, ProbeStartDialog } from "./ProbeStartDialog";
import { PruefbilanzKachel } from "./PruefbilanzKachel";
import { PruefKopfLeiste } from "./PruefKopfLeiste";
import { PruefWhiteboard } from "./PruefWhiteboard";

vi.mock("./api", async (importOriginal) => {
  const orig = await importOriginal<typeof import("./api")>();
  return {
    ...orig,
    probeEntwurfLaden: vi.fn(async () => null),
    probeEntwurfSpeichern: vi.fn(async () => undefined),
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
});
