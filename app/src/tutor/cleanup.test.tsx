// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GespeichertRahmen } from "../einstellungen/gespeichert";
import { loesche, schreib } from "../einstellungen/speicher";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { AbschlussCheck } from "./AbschlussCheck";
import { BudgetEinstellung } from "./BudgetEinstellung";
import { TutorAntwort } from "./TutorAntwort";
import type { TutorApi } from "./api";
import { HansKachelBuehne } from "./frei/HansKachelBuehne";
import { HansLeiste } from "./frei/HansLeiste";
import { hansKachelBus } from "./frei/hansKachelBus";
import { BUDGET_ZIEL_KEY } from "./gefuehrt/BudgetLink";
import type { GefuehrtApi, GefuehrtStand, SitzungsAnsicht } from "./gefuehrt/api";
import { GefuehrtSteuerung } from "./gefuehrt/steuerung";
import { TutorSteuerung } from "./steuerung";
import { strukturBus } from "./strukturBus";
import type { Budgetstand, PanelAntwort } from "./typen";

const { listenMock, tutorBudgetMock, speichereAbschlussMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
  tutorBudgetMock: vi.fn(),
  speichereAbschlussMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  convertFileSrc: (pfad: string) => pfad,
  Channel: class {
    onmessage?: (v: unknown) => void;
  },
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

vi.mock("./api", async (orig) => {
  const mod = await orig<typeof import("./api")>();
  return {
    ...mod,
    tutorBudget: (...args: unknown[]) => tutorBudgetMock(...args),
  };
});

vi.mock("../sprache/api", async (orig) => {
  const mod = await orig<typeof import("../sprache/api")>();
  return {
    ...mod,
    stimmeKosten: vi.fn(async () => null),
  };
});

vi.mock("./didaktikFeedback", async (orig) => {
  const mod = await orig<typeof import("./didaktikFeedback")>();
  return {
    ...mod,
    speichereAbschlussSignal: (...args: unknown[]) => speichereAbschlussMock(...args),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("tutor cleanup hardening (#2665)", () => {
  let box: HTMLDivElement;
  let root: Root;
  let originalClipboard: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    listenMock.mockReset();
    tutorBudgetMock.mockReset();
    speichereAbschlussMock.mockReset();
    originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    strukturBus.schliesse();
    hansKachelBus.zuruecksetzen();
    loesche(BUDGET_ZIEL_KEY);
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    box.remove();
    hansKachelBus.zuruecksetzen();
    strukturBus.schliesse();
    loesche(BUDGET_ZIEL_KEY);
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    if (originalClipboard) {
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    } else {
      delete (navigator as { clipboard?: unknown }).clipboard;
    }
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("AntwortKopierKnopf does not schedule a timer after unmount while clipboard write is pending", async () => {
    const pending = deferred<void>();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(() => pending.promise) },
      configurable: true,
    });

    await act(async () => {
      root.render(<TutorAntwort text="Antworttext" />);
    });

    const knopf = box.querySelector<HTMLButtonElement>('button[aria-label="Antwort kopieren"]')!;
    act(() => {
      knopf.click();
    });

    // Unmount before clipboard write resolves.
    await act(async () => {
      root.unmount();
    });

    await act(async () => {
      pending.resolve();
      await pending.promise;
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("BudgetEinstellung clears its delayed focus timer on unmount", async () => {
    const budget: Budgetstand = {
      budget_usd: 15,
      zeitraum: "monat",
      ausgegeben_usd: 2,
      rest_usd: 13,
      budget_je_verbindung: {},
      ausgegeben_je_verbindung: {},
      zeitraum_start: 1,
      erneuert_am: null,
    };
    tutorBudgetMock.mockResolvedValue(budget);
    schreib(BUDGET_ZIEL_KEY, "1");

    await act(async () => {
      root.render(
        <GespeichertRahmen>
          <BudgetEinstellung />
        </GespeichertRahmen>,
      );
    });

    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      root.unmount();
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("HansKachelBuehne removes drag window listeners and clears the copied-to-lesson timer on unmount", async () => {
    strukturBus.oeffne("lektion", { titel: "Test-Lektion" });
    hansKachelBus.oeffne(0, { kontext: "tutor" });

    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    await act(async () => {
      root.render(<HansKachelBuehne stand={hansKachelBus.standFuer("tutor")} kontext="tutor" />);
    });

    // Start dragging the resize handle and unmount before pointerup arrives.
    const griff = box.querySelector<HTMLDivElement>(".hans-kachel-trenner")!;
    expect(griff).not.toBeNull();
    act(() => {
      griff.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientY: 100 }));
    });

    const addedMove = addSpy.mock.calls.filter(([t]) => t === "pointermove").length;
    const addedUp = addSpy.mock.calls.filter(([t]) => t === "pointerup").length;
    const addedCancel = addSpy.mock.calls.filter(([t]) => t === "pointercancel").length;
    expect(addedMove).toBeGreaterThanOrEqual(1);
    expect(addedUp).toBeGreaterThanOrEqual(1);
    expect(addedCancel).toBeGreaterThanOrEqual(1);

    // Also trigger the 1800ms "In Lektion" feedback timer.
    const uebernehmen = [...box.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("In Lektion"),
    )!;
    expect(uebernehmen).not.toBeNull();
    act(() => {
      uebernehmen.click();
    });
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(1);

    await act(async () => {
      root.unmount();
    });

    expect(removeSpy.mock.calls.filter(([t]) => t === "pointermove").length).toBeGreaterThanOrEqual(addedMove);
    expect(removeSpy.mock.calls.filter(([t]) => t === "pointerup").length).toBeGreaterThanOrEqual(addedUp);
    expect(removeSpy.mock.calls.filter(([t]) => t === "pointercancel").length).toBeGreaterThanOrEqual(addedCancel);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("AbschlussCheck clears countdown interval and ignores pending save completion after unmount", async () => {
    const pendingSave = deferred<{ id: string }>();
    speichereAbschlussMock.mockReturnValue(pendingSave.promise);
    const onFertig = vi.fn();

    await act(async () => {
      root.render(<AbschlussCheck brettId="b1" titel="Optik" modus="lektion" onFertig={onFertig} />);
    });

    expect(vi.getTimerCount()).toBe(1);

    const speichernBtn = box.querySelector<HTMLButtonElement>('[data-testid="abschluss-check-speichern"]')!;
    act(() => {
      speichernBtn.click();
    });

    await act(async () => {
      root.unmount();
    });

    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      pendingSave.resolve({ id: "sig-1" });
      await pendingSave.promise;
    });

    expect(onFertig).not.toHaveBeenCalled();
  });

  it("TutorSteuerung discards stale question responses after neueLektion()", async () => {
    const pendingFrage = deferred<PanelAntwort>();
    let streamCb: ((t: string) => void) | undefined;
    let standCalls = 0;

    const api: TutorApi = {
      stand: vi.fn(async () => ({
        bereit: true,
        grund: null,
        budget: null,
        verlauf: standCalls++ === 0 ? [] : [{ frage: "neu", antwort: "ok" }],
        laeuft: false,
      })),
      frage: vi.fn((_f, cb) => {
        streamCb = cb;
        return pendingFrage.promise;
      }),
      keyDa: vi.fn(async () => true),
      keySetzen: vi.fn(async () => {}),
      keyEntfernen: vi.fn(async () => {}),
    };

    const st = new TutorSteuerung(api);
    await st.lade();

    const lauf = st.frage("Alte Frage");
    expect(st.zustand().frage).toBe("Alte Frage");

    // Switch lesson before the first question resolves.
    await st.neueLektion();
    expect(st.zustand().frage).toBeNull();
    expect(st.zustand().stand?.verlauf).toEqual([{ frage: "neu", antwort: "ok" }]);

    // Late stream chunk and late response from the old lesson must be ignored.
    streamCb?.("verspaetet");
    pendingFrage.resolve({
      text: "Alte Antwort",
      abgelehnt: false,
      hinweis_angeboten: 1,
      applet_angeboten: null,
      kosten_usd: 0,
      warnungen: ["alt"],
    });
    const ok = await lauf;
    expect(ok).toBe(false);
    expect(st.zustand().live).toBeNull();
    expect(st.zustand().angebot).toBeNull();
    expect(st.zustand().stand?.verlauf).toEqual([{ frage: "neu", antwort: "ok" }]);
  });

  it("TutorSteuerung keeps every streamed piece while the state reloads mid-answer (HOT2710)", async () => {
    const antwort = deferred<PanelAntwort>();
    let streamCb: ((t: string) => void) | undefined;
    const api = {
      stand: vi.fn(async () => ({ bereit: true, grund: null, budget: null, verlauf: [], laeuft: false })),
      frage: vi.fn((_f: string, cb: (t: string) => void) => {
        streamCb = cb;
        return antwort.promise;
      }),
    } as unknown as TutorApi;
    const st = new TutorSteuerung(api);
    await st.lade();
    const lauf = st.frage("Warum?");
    const gesehen: (string | null)[] = [];
    const ab = st.abonniere(() => gesehen.push(st.zustand().live));
    for (const t of ["a", "b", "c"]) {
      streamCb?.(t);
      st.schrittGewechselt();
      await st.lade();
    }
    ab();
    expect([...new Set(gesehen)]).toEqual(["a", "ab", "abc"]);
    antwort.resolve({ text: "abc", abgelehnt: false, hinweis_angeboten: null, applet_angeboten: null, kosten_usd: 0, warnungen: [] });
    expect(await lauf).toBe(true);
    expect(st.laeuft()).toBe(false);
  });

  it("GefuehrtSteuerung: a session that fails to open does not leave the running turn hanging (HOT2710)", async () => {
    const zug = deferred<unknown>();
    let streamCb: ((t: string) => void) | undefined;
    const ansicht = (id: string, zug_offen: boolean) => ({ id, zug_offen, modell: "m" }) as unknown as SitzungsAnsicht;
    const api = {
      stand: vi.fn(async () => ({ bereit: true })),
      laden: vi.fn(async (id: string) => {
        if (id === "weg") throw "Diese Sitzung gibt es nicht.";
        return ansicht(id, true);
      }),
      zug: vi.fn((_id: string, _art: string, cb: (t: string) => void) => {
        streamCb = cb;
        return zug.promise;
      }),
    } as unknown as GefuehrtApi;
    const st = new GefuehrtSteuerung(api);
    await st.oeffne("s1");
    const lauf = st.hole("weiter");
    streamCb?.("Eins ");
    expect(await st.oeffne("weg")).toBe(false);
    streamCb?.("zwei.");
    expect(st.zustand().live).toBe("Eins zwei.");
    zug.resolve({ antwort: { text: "Eins zwei.", abgelehnt: false, warnungen: [] }, ansicht: ansicht("s1", false) });
    await lauf;
    expect(st.laeuft()).toBe(false);
  });

  it("GefuehrtSteuerung ignores stale oeffne() and lade() responses after session switch/close", async () => {
    const stand1 = deferred<GefuehrtStand>();
    const stand2 = deferred<GefuehrtStand>();
    const session1 = deferred<SitzungsAnsicht>();
    const makeAnsicht = (id: string): SitzungsAnsicht =>
      ({ id, thema: id, modus: "lektion", phase: "probe", zug_offen: false, nachrichten: [], plan: [], quellen: [], kosten_usd: 0, seite_moeglich: false }) as unknown as SitzungsAnsicht;

    const api: GefuehrtApi = {
      stand: vi
        .fn()
        .mockReturnValueOnce(stand1.promise)
        .mockReturnValueOnce(stand2.promise),
      laden: vi.fn(() => session1.promise),
      suche: vi.fn(),
      quelleLesen: vi.fn(),
      start: vi.fn(),
      gehirnbild: vi.fn(),
      aktion: vi.fn(),
      zug: vi.fn(),
      abbrechen: vi.fn(),
    } as unknown as GefuehrtApi;

    const st = new GefuehrtSteuerung(api);

    // Overlapping lade(): newer response resolves first, older must not overwrite it.
    const l1 = st.lade();
    const l2 = st.lade();
    stand2.resolve({ bereit: true, grund: null, budget: null, abbrechbar: false, aufwaende: [], sitzungen: [], quellen: [] } as unknown as GefuehrtStand);
    await l2;
    stand1.resolve({ bereit: false, grund: "alt", budget: null, abbrechbar: false, aufwaende: [], sitzungen: [], quellen: [] } as unknown as GefuehrtStand);
    await l1;
    expect(st.zustand().stand?.bereit).toBe(true);

    // oeffne("s1") in flight, then schliesse() before it resolves.
    const o1 = st.oeffne("s1");
    await st.schliesse();
    session1.resolve(makeAnsicht("s1"));
    const opened = await o1;
    expect(opened).toBe(false);
    expect(st.zustand().ansicht).toBeNull();
  });

  it("GefuehrtSteuerung: starte() discards an earlier pending oeffne() and keeps its own turn", async () => {
    const oldSession = deferred<SitzungsAnsicht>();
    const newTurn = deferred<unknown>();
    const makeAnsicht = (id: string, zug_offen = false): SitzungsAnsicht =>
      ({ id, thema: id, modus: "lektion", phase: "probe", zug_offen, nachrichten: [], plan: [], quellen: [], kosten_usd: 0, seite_moeglich: false }) as unknown as SitzungsAnsicht;

    const api = {
      stand: vi.fn(async () => ({ bereit: true, grund: null, budget: null, abbrechbar: false, aufwaende: [], sitzungen: [], quellen: [] })),
      laden: vi.fn(() => oldSession.promise),
      start: vi.fn(async () => makeAnsicht("s3", true)),
      zug: vi.fn(() => newTurn.promise),
    } as unknown as GefuehrtApi;

    const st = new GefuehrtSteuerung(api);
    await st.lade();

    const pendingOpen = st.oeffne("s2");
    const starting = st.starte({ thema: "s3", modus: "lektion" } as never, []);
    await Promise.resolve();
    await Promise.resolve();
    expect(st.zustand().ansicht?.id).toBe("s3");

    oldSession.resolve(makeAnsicht("s2", false));
    expect(await pendingOpen).toBe(false);
    expect(st.zustand().ansicht?.id).toBe("s3");
    expect(st.laeuft()).toBe(true);

    newTurn.resolve({ antwort: { text: "Frage", abgelehnt: false, warnungen: [] }, ansicht: makeAnsicht("s3", false) });
    await starting;
    expect(st.laeuft()).toBe(false);
    expect(st.zustand().ansicht?.id).toBe("s3");
  });

  it("HansLeiste unregisters Tauri liveblick-kuerzel listener immediately when listen() resolves after unmount", async () => {
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const pendingListen = deferred<() => void>();
    const unlisten = vi.fn();
    let capturedHandler: ((ev: { payload: "start" | "schauen" | "mikro" }) => void) | undefined;

    listenMock.mockImplementation((event: string, handler: (ev: { payload: "start" | "schauen" | "mikro" }) => void) => {
      if (event === "liveblick-kuerzel") {
        capturedHandler = handler;
        return pendingListen.promise;
      }
      return Promise.resolve(() => {});
    });

    const nav = {
      geheZu: vi.fn(),
      lernpfad: vi.fn(),
      leistenKlick: 0,
    } as unknown as Navigation;

    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <HansLeiste ansicht="tutor" fach={null} blatt={null} />
        </NavigationKontext.Provider>,
      );
    });

    expect(listenMock).toHaveBeenCalledWith("liveblick-kuerzel", expect.any(Function));

    // Unmount BEFORE listen() resolves.
    await act(async () => {
      root.unmount();
    });

    expect(unlisten).not.toHaveBeenCalled();

    // Now listen() resolves: unlisten must be called immediately.
    await act(async () => {
      pendingListen.resolve(unlisten);
      await pendingListen.promise;
    });

    expect(unlisten).toHaveBeenCalledTimes(1);
    // Calling the captured handler after unmount must be a safe no-op.
    expect(() => capturedHandler?.({ payload: "start" })).not.toThrow();
  });
});
