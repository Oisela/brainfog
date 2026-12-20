// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { kontext, plan } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { UebungKopfKnoepfe } from "../brett/uebung.platz";
import { tauriFreiApi, type FreiKontext } from "../tutor/frei/api";
import type { PlanStand } from "../../../typen/PlanStand";
import type { LiveStand, Quelle, QuelleInfo } from "./api";
import { LiveBlickAnschluss, type LiveBlickApi } from "./LiveBlickAnschluss";
import { mitUebungLiveBlick, uebungAufgabeAusPlan, uebungLiveBlick } from "./uebungBruecke";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  Channel: class {
    onmessage?: (m: unknown) => void;
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);

function fakeApi(mehr: Partial<LiveBlickApi> = {}): LiveBlickApi {
  return {
    quellen: vi.fn<() => Promise<QuelleInfo[]>>(async () => [
      { quelle: "fenster", verfuegbar: false, hinweis: "Noch nicht verfügbar." },
      { quelle: "bereich", verfuegbar: false, hinweis: "Noch nicht verfügbar." },
      { quelle: "blatt", verfuegbar: true, hinweis: null },
      { quelle: "boox", verfuegbar: true, hinweis: null },
    ]),
    starten: vi.fn<(quelle: Quelle) => Promise<LiveStand>>(async (quelle) => ({
      quelle,
      status: "still",
      pausiert: false,
    })),
    stoppen: vi.fn(async () => {}),
    status: vi.fn<() => Promise<LiveStand>>(async () => ({
      quelle: "boox",
      status: "still",
      pausiert: false,
    })),
    pause: vi.fn<(pausiert: boolean) => Promise<LiveStand>>(async (pausiert) => ({
      quelle: "boox",
      status: pausiert ? "pause" : "still",
      pausiert,
    })),
    frame: vi.fn<(pngBase64: string, vertikalDrehen?: boolean) => Promise<LiveStand>>(async () => ({
      quelle: "blatt",
      status: "schreibt",
      pausiert: false,
    })),
    schauen: vi.fn(async () => ({ png_base64: "AAAA", zeile: "unterer Bereich" })),
    fensterOeffnen: vi.fn(async () => {}),
    ...mehr,
  };
}

const uebungPlan = (
  aktiv = true,
  fertig = false,
  titel = "Aufgabe 2: Reflexionsgrad",
  teil = "a) Grenzfall",
): PlanStand => ({
  plan: "P1",
  ablauf: "uebung",
  fertig,
  selbst: true,
  schritte: [
    { titel: "Aufgabe 1: Snellius", stand: "besucht", teile: [] },
    {
      titel,
      stand: aktiv ? "aktuell" : "kommend",
      teile: [{ titel: teil, stand: aktiv ? "aktuell" : "kommend", teile: [] }],
    },
  ],
});

const knopf = (wurzel: ParentNode, text: string) =>
  [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim().includes(text) || b.getAttribute("aria-label") === text,
  );

describe("uebungLiveBlick bridge (0.9, SW1889)", () => {
  beforeEach(() => {
    uebungLiveBlick.leere();
    plan.leere();
    tutorBrett.setze(null);
    ruf.mockReset();
  });

  afterEach(() => {
    uebungLiveBlick.leere();
    plan.leere();
    tutorBrett.setze(null);
    vi.restoreAllMocks();
  });

  it("leaves FreiKontext untouched when Live-Blick is off", () => {
    const basis: FreiKontext = {
      ansicht: "tutor",
      fach: null,
      blatt: null,
      brett: { id: "B1", schritt: 0, schritte: 1 },
      datei: null,
      stift: null,
      tafel_offen: false,
      vorlesen_an: false,
    };
    expect(mitUebungLiveBlick(basis)).toBe(basis);
    expect("uebung_liveblick" in mitUebungLiveBlick(basis)).toBe(false);
  });

  it("returns false when no host is registered and does not set active context", () => {
    expect(uebungLiveBlick.oeffne({ brett: "B1", aufgabe: "2", titel: "Aufgabe 2" })).toBe(false);
    expect(uebungLiveBlick.stand()).toBeNull();
  });

  it("binds only after a source starts and clears on cancel, stop, or mismatched board/view", () => {
    const host = vi.fn();
    const weg = uebungLiveBlick.registriereHost(host);
    try {
      expect(
        uebungLiveBlick.oeffne({ brett: "B1", aufgabe: "2", titel: "Aufgabe 2: Reflexionsgrad" }),
      ).toBe(true);
      expect(host).toHaveBeenCalledTimes(1);
      // Pending until a source actually starts.
      expect(uebungLiveBlick.stand()).toBeNull();

      // Canceling clears pending state.
      uebungLiveBlick.verwerfeVorgemerkt();
      uebungLiveBlick.bindeQuelle("blatt");
      expect(uebungLiveBlick.stand()).toBeNull();

      // Opening and starting promotes pending -> active.
      uebungLiveBlick.oeffne({ brett: "B1", aufgabe: "2", titel: "Aufgabe 2: Reflexionsgrad" });
      uebungLiveBlick.bindeQuelle("blatt");
      expect(uebungLiveBlick.stand()).toEqual({
        brett: "B1",
        aufgabe: "2",
        titel: "Aufgabe 2: Reflexionsgrad",
        quelle: "blatt",
      });

      const matching: FreiKontext = {
        ansicht: "tutor",
        fach: null,
        blatt: null,
        brett: { id: "B1", schritt: 0, schritte: 1 },
      };
      expect(mitUebungLiveBlick(matching)).toEqual({
        ...matching,
        uebung_liveblick: {
          brett: "B1",
          aufgabe: "2",
          titel: "Aufgabe 2: Reflexionsgrad",
          quelle: "blatt",
        },
      });

      // Different board or view never receives stale exercise Live-Blick context.
      const anderesBrett: FreiKontext = { ...matching, brett: { id: "B2", schritt: 0, schritte: 1 } };
      expect(mitUebungLiveBlick(anderesBrett)).toBe(anderesBrett);
      const andereAnsicht: FreiKontext = { ...matching, ansicht: "dateien" };
      expect(mitUebungLiveBlick(andereAnsicht)).toBe(andereAnsicht);

      // Explicit caller value wins.
      const explizit: FreiKontext = { ...matching, uebung_liveblick: null };
      expect(mitUebungLiveBlick(explizit)).toBe(explizit);

      // Advancing task updates metadata while keeping the source.
      uebungLiveBlick.aktualisiereUebung("B1", "3", "Aufgabe 3: Brewster");
      expect(uebungLiveBlick.stand()?.aufgabe).toBe("3");
      expect(uebungLiveBlick.stand()?.quelle).toBe("blatt");

      // Detaching another board keeps B1 active; detaching B1 clears it.
      uebungLiveBlick.loeseUebung("B2");
      expect(uebungLiveBlick.stand()).not.toBeNull();
      uebungLiveBlick.loeseUebung("B1");
      expect(uebungLiveBlick.stand()).toBeNull();

      // Unregistering a superseded host leaves the active host and its binding untouched.
      uebungLiveBlick.oeffne({ brett: "B1", aufgabe: "2", titel: "Aufgabe 2: Reflexionsgrad" });
      uebungLiveBlick.bindeQuelle("blatt");
      const neuerHost = vi.fn();
      const wegNeu = uebungLiveBlick.registriereHost(neuerHost);
      weg();
      expect(uebungLiveBlick.stand()?.brett).toBe("B1");

      // Unregistering the active host clears both pending and active state.
      const lauscher = vi.fn();
      const abmelden = uebungLiveBlick.abonniere(lauscher);
      uebungLiveBlick.oeffne({ brett: "B1", aufgabe: "3", titel: "Aufgabe 3: Brewster" });
      wegNeu();
      abmelden();
      expect(uebungLiveBlick.stand()).toBeNull();
      expect(lauscher).toHaveBeenCalledTimes(1);
      uebungLiveBlick.bindeQuelle("blatt");
      expect(uebungLiveBlick.stand()).toBeNull();
    } finally {
      weg();
    }
  });

  it("extracts active task number and title from running exercise PlanStand only", () => {
    expect(uebungAufgabeAusPlan(null)).toBeNull();
    expect(uebungAufgabeAusPlan({ ...uebungPlan(true), ablauf: "lektion" })).toBeNull();
    expect(uebungAufgabeAusPlan(uebungPlan(false))).toBeNull();
    expect(uebungAufgabeAusPlan(uebungPlan(true, true))).toBeNull();
    expect(uebungAufgabeAusPlan(uebungPlan(true))).toEqual({
      aufgabe: "2",
      titel: "Aufgabe 2: Reflexionsgrad · a) Grenzfall",
    });
    expect(uebungAufgabeAusPlan(uebungPlan(true, false, "Aufgabe 9.1: Potentialtopf", ""))).toEqual({
      aufgabe: "1",
      titel: "Aufgabe 9.1: Potentialtopf",
    });
    expect(uebungAufgabeAusPlan(uebungPlan(true, false, "Aufgabe 1.3: Kommutator", ""))).toEqual({
      aufgabe: "3",
      titel: "Aufgabe 1.3: Kommutator",
    });
    expect(uebungAufgabeAusPlan(uebungPlan(true, false, "Aufgabe 9.0: Wiederholung", ""))).toEqual({
      aufgabe: "9",
      titel: "Aufgabe 9.0: Wiederholung",
    });
    expect(uebungAufgabeAusPlan(uebungPlan(true, false, "Aufgabe 01.03: Kommutator", ""))).toEqual({
      aufgabe: "3",
      titel: "Aufgabe 01.03: Kommutator",
    });
    expect(uebungAufgabeAusPlan(uebungPlan(true, false, "Freie Übung", ""))).toEqual({
      aufgabe: "2",
      titel: "Freie Übung",
    });
  });

  it("couples the exercise button with LiveBlickAnschluss end-to-end and handles missing host gracefully", async () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root: Root = createRoot(el);

    try {
      tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 3" });
      ruf.mockImplementation(async (cmd) =>
        cmd === "tutor_lektion_stand" ? uebungPlan(true) : undefined,
      );
      await act(async () => plan.lies("B1"));

      // Without a mounted LiveBlickAnschluss host: calm fallback message, no active context.
      await act(async () => root.render(<UebungKopfKnoepfe brett="B1" />));
      const startKnopf = el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!;
      expect(startKnopf).not.toBeNull();
      expect(startKnopf.textContent?.trim()).toBe("Mit Stift bearbeiten (Live-Blick)");
      expect(startKnopf.getAttribute("aria-pressed")).toBe("false");

      await act(async () => startKnopf.click());
      expect(el.textContent).toContain("Live-Blick ist hier gerade nicht verfügbar.");
      expect(uebungLiveBlick.stand()).toBeNull();

      // With LiveBlickAnschluss mounted: clicking opens QuelleWahlDialog, cancel leaves off, pick activates.
      const api = fakeApi();
      function Schale() {
        const [wahlOffen, setWahlOffen] = useState(false);
        const [streifenOffen, setStreifenOffen] = useState(false);
        return (
          <>
            <UebungKopfKnoepfe brett="B1" />
            <LiveBlickAnschluss
              api={api}
              wahlOffen={wahlOffen}
              streifenOffen={streifenOffen}
              onWahlOeffnen={() => setWahlOffen(true)}
              onWahlSchliessen={() => setWahlOffen(false)}
              onQuelleWechsel={(q) => setStreifenOffen(q !== null)}
              onBeendet={() => setStreifenOffen(false)}
            />
          </>
        );
      }

      await act(async () => root.render(<Schale />));
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(document.body.textContent).toContain("Was soll der Tutor sehen?");
      expect(uebungLiveBlick.stand()).toBeNull();

      // Canceling the dialog leaves Live-Blick inactive.
      await act(async () => {
        knopf(document.body, "Abbrechen")!.click();
      });
      expect(uebungLiveBlick.stand()).toBeNull();
      expect(
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.getAttribute(
          "aria-pressed",
        ),
      ).toBe("false");

      // Opening again and choosing Brainfog-Schreibblatt activates Live-Blick and binds task context.
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        knopf(document.body, "Brainfog-Schreibblatt")!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(api.starten).toHaveBeenCalledWith("blatt");
      expect(uebungLiveBlick.stand()).toEqual({
        brett: "B1",
        aufgabe: "2",
        titel: "Aufgabe 2: Reflexionsgrad · a) Grenzfall",
        quelle: "blatt",
      });
      // Exercise helper `kontext("B1")` and `tauriFreiApi.frage` both carry the active context.
      expect(kontext("B1").uebung_liveblick).toEqual({
        brett: "B1",
        aufgabe: "2",
        titel: "Aufgabe 2: Reflexionsgrad · a) Grenzfall",
        quelle: "blatt",
      });
      expect("uebung_liveblick" in kontext("B2")).toBe(false);
      await tauriFreiApi.frage(
        "Stimmt der Ansatz?",
        {
          ansicht: "tutor",
          fach: null,
          blatt: null,
          brett: { id: "B1", schritt: 0, schritte: 1 },
        },
        () => {},
      );
      const frageCall = ruf.mock.calls.find(([cmd]) => cmd === "tutor_frei_frage");
      expect((frageCall?.[1] as { kontext: FreiKontext }).kontext.uebung_liveblick).toEqual({
        brett: "B1",
        aufgabe: "2",
        titel: "Aufgabe 2: Reflexionsgrad · a) Grenzfall",
        quelle: "blatt",
      });
      expect(
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.getAttribute(
          "aria-pressed",
        ),
      ).toBe("true");

      // Advancing task updates metadata; finishing the exercise detaches context without stopping Live-Blick.
      ruf.mockImplementation(async (cmd) =>
        cmd === "tutor_lektion_stand" ? uebungPlan(true, false, "Aufgabe 3: Brewster", "") : undefined,
      );
      await act(async () => plan.lies("B1"));
      expect(uebungLiveBlick.stand()?.aufgabe).toBe("3");

      ruf.mockImplementation(async (cmd) =>
        cmd === "tutor_lektion_stand" ? uebungPlan(true, true) : undefined,
      );
      await act(async () => plan.lies("B1"));
      expect(uebungLiveBlick.stand()).toBeNull();
      expect(el.querySelector('[data-testid="uebung-stift-liveblick"]')).toBeNull();

      // Re-activate exercise while Live-Blick is still running: one click binds and reveals strip immediately.
      ruf.mockImplementation(async (cmd) =>
        cmd === "tutor_lektion_stand" ? uebungPlan(true, false) : undefined,
      );
      await act(async () => plan.lies("B1"));
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.click();
      });
      expect(document.body.textContent).not.toContain("Was soll der Tutor sehen?");
      expect(uebungLiveBlick.stand()?.quelle).toBe("blatt");
      expect(uebungLiveBlick.stand()?.aufgabe).toBe("2");

      // Stopping Live-Blick clears exercise binding and pressed state.
      await act(async () => {
        knopf(el, "Beenden")!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(api.stoppen).toHaveBeenCalledTimes(1);
      expect(uebungLiveBlick.stand()).toBeNull();
      expect("uebung_liveblick" in kontext("B1")).toBe(false);
      expect(
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.getAttribute(
          "aria-pressed",
        ),
      ).toBe("false");
    } finally {
      act(() => root.unmount());
      el.remove();
    }
  });

  it("clears exercise binding on host unmount (focus mode) and refocuses detached window without reclaiming strip", async () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const root: Root = createRoot(el);

    try {
      tutorBrett.setze({ art: "brett", brett: "B1", titel: "Blatt 3" });
      ruf.mockImplementation(async (cmd) =>
        cmd === "tutor_lektion_stand" ? uebungPlan(true) : undefined,
      );
      await act(async () => plan.lies("B1"));

      const api = fakeApi();
      const onQuelleWechsel = vi.fn();
      function Schale({
        mitHost,
        abgeloest = false,
      }: {
        mitHost: boolean;
        abgeloest?: boolean;
      }) {
        const [wahlOffen, setWahlOffen] = useState(false);
        const [streifenOffen, setStreifenOffen] = useState(false);
        return (
          <>
            <UebungKopfKnoepfe brett="B1" />
            {mitHost && (
              <LiveBlickAnschluss
                api={api}
                wahlOffen={wahlOffen}
                streifenOffen={streifenOffen}
                abgeloest={abgeloest}
                onWahlOeffnen={() => setWahlOffen(true)}
                onWahlSchliessen={() => setWahlOffen(false)}
                onQuelleWechsel={(q) => {
                  onQuelleWechsel(q);
                  if (!abgeloest) setStreifenOffen(q !== null);
                }}
                onBeendet={() => setStreifenOffen(false)}
              />
            )}
          </>
        );
      }

      await act(async () => root.render(<Schale mitHost />));
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      await act(async () => {
        knopf(document.body, "Brainfog-Schreibblatt")!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(uebungLiveBlick.stand()?.quelle).toBe("blatt");

      // Re-clicking while detached (#liveblick) binds the exercise and focuses the window without reclaiming the strip.
      await act(async () => root.render(<Schale mitHost abgeloest />));
      onQuelleWechsel.mockClear();
      vi.mocked(api.fensterOeffnen).mockClear();
      await act(async () => uebungLiveBlick.loeseUebung("B1"));
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.click();
      });
      expect(uebungLiveBlick.stand()?.quelle).toBe("blatt");
      expect(api.fensterOeffnen).toHaveBeenCalledWith("liveblick");
      expect(onQuelleWechsel).not.toHaveBeenCalled();

      // Unmounting LiveBlickAnschluss (e.g. entering focus mode) clears the stale binding immediately.
      await act(async () => root.render(<Schale mitHost={false} />));
      expect(uebungLiveBlick.stand()).toBeNull();
      expect("uebung_liveblick" in kontext("B1")).toBe(false);
      expect(
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.getAttribute(
          "aria-pressed",
        ),
      ).toBe("false");

      // Remounting LiveBlickAnschluss with quelle=null stays in sync: click opens dialog, cancel keeps it off.
      await act(async () => root.render(<Schale mitHost />));
      await act(async () => {
        el.querySelector<HTMLButtonElement>('[data-testid="uebung-stift-liveblick"]')!.click();
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(document.body.textContent).toContain("Was soll der Tutor sehen?");
      await act(async () => {
        knopf(document.body, "Abbrechen")!.click();
      });
      expect(uebungLiveBlick.stand()).toBeNull();
    } finally {
      act(() => root.unmount());
      el.remove();
    }
  });
});
