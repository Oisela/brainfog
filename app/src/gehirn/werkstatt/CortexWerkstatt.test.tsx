// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CortexWerkstatt } from "./CortexWerkstatt";
import {
  assembleCortexBriefing,
  FAECHER_THEMEN,
  INITIAL_BAUSTEINE,
  routeTop3Vorlagen,
  VORLAGEN_KATALOG,
} from "./daten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

const klickText = async (muster: RegExp) => {
  const knopf = Array.from(host.querySelectorAll("button")).find((b) => muster.test(b.textContent ?? ""));
  expect(knopf, `Knopf nicht gefunden: ${muster}`).toBeTruthy();
  await act(async () => {
    knopf!.click();
  });
};

describe("CortexWerkstatt Prototyp", () => {
  it("zeigt alle 6 Gedächtnisse und die Zugriffsmatrix in der Übersicht", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt />);
    });
    expect(host.querySelector('[data-testid="cortex-werkstatt"]')).toBeTruthy();
    expect(host.textContent).toContain("Die 6 Gedächtnisse des Cortex");
    expect(host.textContent).toContain("Zugriffsmatrix");
    expect(host.textContent).toContain("Proaktiver Cortex-Trigger");
  });

  it("routet deterministisch Top-3-Vorlagen passend zum Auftrag", () => {
    const top = routeTop3Vorlagen("Konturintegral Polstelle komplexe Ebene Residuensatz", VORLAGEN_KATALOG);
    expect(top).toHaveLength(3);
    expect(top[0].vorlage.key).toBe("komplexe-ebene");
  });

  it("zieht im Live-Assembler nur aktive Bausteine fürs gewählte Fach und Modell ein", () => {
    const optik = assembleCortexBriefing(
      { themaId: "optik-brewster", modus: "lektion", modell: "gemini", wunsch: "Brewster-Winkel" },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
    );
    expect(optik.schichten.fach.every((b) => b.fach === "optik")).toBe(true);
    expect(optik.schichten.modell.some((b) => b.modell === "gemini")).toBe(true);
    expect(optik.schichten.modell.some((b) => b.modell === "claude")).toBe(false);
    expect(optik.tokens.gesamt).toBeLessThan(3000);
  });

  it("übernimmt einen Reflector-Diff live in das Playbook", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt />);
    });
    await klickText(/Reflector & Curator/);
    expect(host.textContent).toContain("Optik: p- vs. s-Polarisation visuell kodieren");

    await klickText(/^In Cortex übernehmen$/);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Optik: p- vs. s-Polarisation");

    await klickText(/Regeln & Playbook/);
    expect(host.textContent).toContain("Optik: p- vs. s-Polarisation visuell kodieren");
  });

  it("startet im Admin-A/B-Training bei Confidence < 75 % automatisch die Nachbesserungs-Runde", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt />);
    });
    await klickText(/A\/B-Training/);
    await klickText(/Direktbeschriftung \+ 90°-Marker/);

    const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(slider, "50");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    });

    await klickText(/Nachbessern/);
    expect(host.textContent).toContain("Runde 2 / 3");
  });

  it("erzeugt im individuellen A/B-Training einen persönlichen Cortex-Baustein", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt />);
    });
    await klickText(/A\/B-Training/);
    await klickText(/Individuell/);
    await klickText(/Variante A hat mir mehr geholfen/);
    await klickText(/In meinen Cortex speichern/);
    expect(host.textContent).toContain("Persönlicher Cortex-Baustein angelegt");
  });

  it("zeigt die 5-Fragen-Denkschleife im Live-Assembler und unterstützt Gold-Reset mit Snapshot-Restore", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt />);
    });
    await klickText(/Live-Assembler/);
    expect(host.textContent).toContain("5-Fragen-Denkschleife des Tutors");
    expect(host.textContent).toContain("1. Diagnose (Was fehlt genau?)");

    await klickText(/Regeln & Playbook/);
    await klickText(/1-Klick-Reset auf Gold-Standard/);
    expect(host.textContent).toContain("Stand vor Reset wiederherstellen");
    await klickText(/Stand vor Reset wiederherstellen/);
    expect(host.querySelector('[role="status"]')?.textContent).toContain("wiederhergestellt");
  });

  it("erzeugt aus dem Abschluss-Feedback im Reflector-Tab einen neuen Diff-Vorschlag", async () => {
    await act(async () => {
      root.render(<CortexWerkstatt />);
    });
    await klickText(/Reflector & Curator/);
    await klickText(/Reflector-Lauf auslösen/);
    expect(host.textContent).toContain("QM: Rückmeldung aus Übung umsetzen");
  });
});
