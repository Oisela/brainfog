// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import * as pruefungApi from "./api";
import { ProbeSchreibAnsicht } from "./ProbeSchreibAnsicht";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  probeEntwurfLaden: vi.fn(),
  probeEntwurfSpeichern: vi.fn(async () => {}),
  probeEntwurfLoeschen: vi.fn(async () => true),
}));

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  korrekturKeyDa: vi.fn(async () => false),
  korrekturVorschlagHolen: vi.fn(),
}));

const teile: api.Teilaufgabe[] = [
  {
    nr: "1",
    punkte: 10,
    typ: null,
    familie: null,
    hauptknoten: null,
    themen: [],
    titel: "Normierung",
    altaufgaben: [{ lektion: "L1", titel: "Aufgabe 1", aufgabe: "Normiere $\\psi(x)$.", loesung: null }],
  },
  {
    nr: "2",
    punkte: 15,
    typ: null,
    familie: null,
    hauptknoten: null,
    themen: [],
    titel: "Erwartungswert",
    altaufgaben: [{ lektion: "L2", titel: "Aufgabe 2", aufgabe: "Berechne $\\langle x \\rangle$.", loesung: null }],
  },
];

let wurzel: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

function setValue(el: HTMLTextAreaElement, wert: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, wert);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("ProbeSchreibAnsicht", () => {
  it("shows empty state when there are no tasks", async () => {
    vi.mocked(pruefungApi.probeEntwurfLaden).mockResolvedValue(null);
    await act(async () =>
      root.render(
        <ProbeSchreibAnsicht probeId="PR1" teile={[]} restText="90:00" onAbgeben={vi.fn()} />,
      ),
    );
    await act(async () => {});
    expect(wurzel.textContent).toContain("Noch keine Teilaufgaben");
  });

  it("loads draft, toggles flag, saves answer and shows link to Verbindungen when no AI key is configured", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(pruefungApi.probeEntwurfLaden).mockResolvedValue({
        probe_id: "PR1",
        antworten: { "1": "Integral = 1" },
        flaggen: [],
        fertig: [],
        gespeichert_am: "2026-12-19T06:00:00+01:00",
      });
      const onAbgeben = vi.fn(async () => {});

      await act(async () =>
        root.render(
          <ProbeSchreibAnsicht probeId="PR1" teile={teile} restText="45:10" onAbgeben={onAbgeben} />,
        ),
      );
      await act(async () => {});

      const feld = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="schreib-antwort"]')!;
      expect(feld.value).toBe("Integral = 1");

      await act(async () => {
        wurzel.querySelector<HTMLButtonElement>('[data-testid="schreib-flagge"]')!.click();
        setValue(feld, "Integral |psi|^2 dx = 1");
      });

      await act(async () => {
        vi.advanceTimersByTime(600);
      });
      expect(pruefungApi.probeEntwurfSpeichern).toHaveBeenCalledWith(
        expect.objectContaining({
          probe_id: "PR1",
          antworten: expect.objectContaining({ "1": "Integral |psi|^2 dx = 1" }),
          flaggen: ["1"],
        }),
      );

      // No AI key configured -> calm error with link to Verbindungen
      await act(async () => {
        wurzel.querySelector<HTMLButtonElement>('[data-testid="schreib-ki-btn"]')!.click();
      });
      const link = wurzel.querySelector<HTMLAnchorElement>('a[href="#einstellungen/verbindungen"]');
      expect(link).not.toBeNull();
      expect(wurzel.textContent).toContain("Kein KI-Zugang");

      await act(async () => {
        wurzel.querySelector<HTMLButtonElement>('[data-testid="schreib-abgeben-btn"]')!.click();
      });
      expect(onAbgeben).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows loading text only after 200 ms", async () => {
    vi.useFakeTimers();
    try {
      let resolveDraft!: (v: pruefungApi.ProbeEntwurf | null) => void;
      vi.mocked(pruefungApi.probeEntwurfLaden).mockImplementation(
        () => new Promise((res) => (resolveDraft = res)),
      );
      await act(async () =>
        root.render(
          <ProbeSchreibAnsicht probeId="PR1" teile={teile} restText="60:00" onAbgeben={vi.fn()} />,
        ),
      );
      expect(wurzel.textContent).not.toContain("Entwurf wird geladen");
      await act(async () => {
        vi.advanceTimersByTime(250);
      });
      expect(wurzel.textContent).toContain("Entwurf wird geladen");
      await act(async () => {
        resolveDraft(null);
      });
      expect(wurzel.textContent).not.toContain("Entwurf wird geladen");
    } finally {
      vi.useRealTimers();
    }
  });
});
