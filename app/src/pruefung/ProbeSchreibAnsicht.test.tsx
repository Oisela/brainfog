// @vitest-environment happy-dom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Auswertung, PruefungKurz, Teilaufgabe } from "../api";
import * as api from "../api";
import { Probepruefung } from "../ansichten/Probepruefung";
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
  probeUhr: vi.fn(async () => ({
    gerechnet_s: 30,
    pausiert_s: 0,
    limit_s: 3600,
    rest_s: 3570,
    ueberzogen_s: 0,
    laeuft: true,
    abgegeben: false,
  })),
  probeAbgeben: vi.fn(async () => {}),
  probeAuswertung: vi.fn(),
  probeAufgaben: vi.fn(async () => teile),
  pdfStand: vi.fn(async () => null),
  korrekturKeyDa: vi.fn(async () => false),
}));

const teile: Teilaufgabe[] = [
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

const pruefung: PruefungKurz = {
  id: "P1",
  titel: "Klausur",
  datum: null,
  art: "pruefung",
  dauer_min: 60,
  max: 25,
  unberuehrt: false,
  link: null,
  teilaufgaben: teile,
};

const auswertung: Auswertung = {
  probe: "PR1",
  pruefung: "P1",
  max: 25,
  erwartet: 15,
  erreicht: 0,
  differenz: null,
  minuten: 1,
  pause_min: 0,
  ueberzogen_min: 0,
  minuten_pro_punkt: null,
  soll_minuten_pro_punkt: null,
  teilaufgaben: [
    { nr: "1", max: 10, erreicht: null, erwartet: null, familie: null, fehler: null, notiz: null },
    { nr: "2", max: 15, erreicht: null, erwartet: null, familie: null, fehler: null, notiz: null },
  ],
  offen: ["1", "2"],
  vollstaendig: false,
  pro_familie: [],
  fehler: {},
  ignoriert: [],
  note: null,
};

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
      root.render(<ProbeSchreibAnsicht probeId="PR1" teile={[]} restText="90:00" />),
    );
    await act(async () => {});
    expect(wurzel.textContent).toContain("Noch keine Teilaufgaben");
  });

  it("loads draft without rewriting, omits AI evaluation and second primary button, and flushes pending edits", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(pruefungApi.probeEntwurfLaden).mockResolvedValue({
        probe_id: "PR1",
        antworten: { "1": "Integral = 1" },
        flaggen: [],
        fertig: [],
        gespeichert_am: "2026-12-19T06:00:00+01:00",
      });
      const speicherRef = createRef<(() => Promise<void>) | null>();

      await act(async () =>
        root.render(
          <ProbeSchreibAnsicht
            probeId="PR1"
            teile={teile}
            restText="45:10"
            speicherRef={speicherRef}
          />,
        ),
      );
      await act(async () => {});

      expect(wurzel.querySelector('[data-testid="schreib-ki-btn"]')).toBeNull();
      expect(wurzel.querySelector('[data-testid="schreib-abgeben-btn"]')).toBeNull();
      expect(wurzel.querySelectorAll("button.primaer").length).toBe(0);

      const feld = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="schreib-antwort"]')!;
      expect(feld.value).toBe("Integral = 1");

      // Untouched loaded draft must not trigger an immediate rewrite.
      await act(async () => {
        vi.advanceTimersByTime(600);
      });
      expect(pruefungApi.probeEntwurfSpeichern).not.toHaveBeenCalled();

      await act(async () => {
        wurzel.querySelector<HTMLButtonElement>('[data-testid="schreib-flagge"]')!.click();
        setValue(feld, "Integral |psi|^2 dx = 1");
      });

      // Explicit flush saves immediately before debounce completes.
      await act(async () => {
        await speicherRef.current?.();
      });
      expect(pruefungApi.probeEntwurfSpeichern).toHaveBeenCalledWith(
        expect.objectContaining({
          probe_id: "PR1",
          antworten: expect.objectContaining({ "1": "Integral |psi|^2 dx = 1" }),
          flaggen: ["1"],
        }),
      );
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
        root.render(<ProbeSchreibAnsicht probeId="PR1" teile={teile} restText="60:00" />),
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

  it("flushes edits made while an auto-save is already in flight", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(pruefungApi.probeEntwurfLaden).mockResolvedValue(null);
      let resolveErsterSave!: () => void;
      vi.mocked(pruefungApi.probeEntwurfSpeichern)
        .mockImplementationOnce(() => new Promise<void>((res) => (resolveErsterSave = res)))
        .mockResolvedValueOnce(undefined);
      const speicherRef = createRef<(() => Promise<void>) | null>();

      await act(async () =>
        root.render(
          <ProbeSchreibAnsicht
            probeId="PR1"
            teile={teile}
            restText="45:00"
            speicherRef={speicherRef}
          />,
        ),
      );
      await act(async () => {});

      const feld = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="schreib-antwort"]')!;
      await act(async () => setValue(feld, "Stand 1"));
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
      expect(pruefungApi.probeEntwurfSpeichern).toHaveBeenCalledTimes(1);

      // Edit again while the first IPC save is still running.
      await act(async () => setValue(feld, "Stand 2"));

      let flushFertig = false;
      const flushPromise = speicherRef.current?.().then(() => {
        flushFertig = true;
      });
      await act(async () => {
        resolveErsterSave();
        await flushPromise;
      });

      expect(flushFertig).toBe(true);
      expect(pruefungApi.probeEntwurfSpeichern).toHaveBeenCalledTimes(2);
      expect(pruefungApi.probeEntwurfSpeichern).toHaveBeenLastCalledWith(
        expect.objectContaining({
          probe_id: "PR1",
          antworten: expect.objectContaining({ "1": "Stand 2" }),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Probepruefung writing-mode draft lifecycle", () => {
  it("keeps a single primary button and preserves the draft when hand-in fails", async () => {
    vi.mocked(pruefungApi.probeEntwurfLaden).mockResolvedValue({
      probe_id: "PR1",
      antworten: { "1": "Mein Ansatz" },
      flaggen: [],
      fertig: [],
      gespeichert_am: "2026-12-19T06:00:00+01:00",
    });
    vi.mocked(api.probeAbgeben).mockRejectedValueOnce(new Error("Speicherfehler"));

    await act(async () =>
      root.render(
        <Probepruefung
          ziel={{ art: "weiter", probe: "PR1", titel: "Klausur", pruefung }}
          onEnde={vi.fn()}
        />,
      ),
    );
    await act(async () => {});

    const modusKnopf = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "In der App schreiben",
    )!;
    await act(async () => modusKnopf.click());
    await act(async () => {});

    expect(document.body.querySelectorAll("button.primaer").length).toBe(1);

    const abgebenKnopf = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button.primaer")).find((b) =>
      b.textContent?.includes("Abgeben"),
    )!;
    await act(async () => abgebenKnopf.click());
    await act(async () => {});

    expect(pruefungApi.probeEntwurfLoeschen).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("Speicherfehler");
    expect(document.body.querySelector('[data-testid="schreib-antwort"]')).not.toBeNull();
  });

  it("shows saved draft answers read-only after hand-in and deletes only on explicit discard", async () => {
    vi.mocked(pruefungApi.probeEntwurfLaden).mockResolvedValue({
      probe_id: "PR1",
      antworten: { "1": "Integral über |psi|^2 gleich 1" },
      flaggen: [],
      fertig: [],
      gespeichert_am: "2026-12-19T06:00:00+01:00",
    });
    vi.mocked(api.probeAbgeben).mockResolvedValueOnce(undefined);
    vi.mocked(api.probeAuswertung).mockResolvedValueOnce(auswertung);

    await act(async () =>
      root.render(
        <Probepruefung
          ziel={{ art: "weiter", probe: "PR1", titel: "Klausur", pruefung }}
          onEnde={vi.fn()}
        />,
      ),
    );
    await act(async () => {});

    const modusKnopf = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "In der App schreiben",
    )!;
    await act(async () => modusKnopf.click());
    await act(async () => {});

    const abgebenKnopf = document.body.querySelector<HTMLButtonElement>("button.primaer")!;
    await act(async () => abgebenKnopf.click());
    await act(async () => {});

    expect(pruefungApi.probeEntwurfLoeschen).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Deine Antwort");
    expect(document.body.textContent).toContain("Integral über |psi|^2 gleich 1");

    const loeschenKnopf = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="probe-entwurf-loeschen"]',
    )!;
    await act(async () => loeschenKnopf.click());
    await act(async () => {});

    expect(pruefungApi.probeEntwurfLoeschen).toHaveBeenCalledWith("PR1");
  });

  it("flushes unsaved draft edits when switching back to Papier within 500 ms", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(pruefungApi.probeEntwurfLaden).mockResolvedValue(null);
      vi.mocked(pruefungApi.probeEntwurfSpeichern).mockResolvedValue(undefined);

      await act(async () =>
        root.render(
          <Probepruefung
            ziel={{ art: "weiter", probe: "PR1", titel: "Klausur", pruefung }}
            onEnde={vi.fn()}
          />,
        ),
      );
      await act(async () => {});

      const schreibKnopf = Array.from(document.body.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "In der App schreiben",
      )!;
      await act(async () => schreibKnopf.click());
      await act(async () => {});

      const feld = document.body.querySelector<HTMLTextAreaElement>('[data-testid="schreib-antwort"]')!;
      await act(async () => setValue(feld, "Kurz vor Wechsel getippt"));

      const papierKnopf = Array.from(document.body.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Papier",
      )!;
      await act(async () => papierKnopf.click());
      await act(async () => {});

      expect(pruefungApi.probeEntwurfSpeichern).toHaveBeenCalledWith(
        expect.objectContaining({
          probe_id: "PR1",
          antworten: expect.objectContaining({ "1": "Kurz vor Wechsel getippt" }),
        }),
      );
      expect(document.body.querySelector('[data-testid="schreib-antwort"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
