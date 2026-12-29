// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Heute } from "../api";
import { ansichtCache } from "../layout/ansichtCache";
import type { TagApi, VorschlagPunkt } from "./api";
import { HomeGruss, HomeHeute, resetHomeGrussFuerTest } from "./Home";
import type { PlanApi, PlanSeiteDaten } from "./planApi";
import { FAECHER, fakeApi } from "./testhilfe";

const navMock = {
  oeffneFach: vi.fn(),
  lernpfad: vi.fn(),
  geheZu: vi.fn(),
};
vi.mock("../layout/navigation", () => ({ useNavigation: () => navMock }));
vi.mock("./UebungenWiederholen", () => ({ UebungenWiederholen: () => null }));

let root: Root | null = null;
let box: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  box?.remove();
  box = null;
  ansichtCache.leere();
  resetHomeGrussFuerTest();
  navMock.oeffneFach.mockClear();
  navMock.lernpfad.mockClear();
  navMock.geheZu.mockClear();
  vi.restoreAllMocks();
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function heuteDaten(lerntag: string): Heute {
  return {
    lerntag,
    datum: lerntag,
    dein_tag: [],
    fristen: [],
    karten: 0,
    vorschlaege: 0,
    checkin_erledigt: true,
    checkout_erledigt: false,
    letzte_notiz: null,
  } as unknown as Heute;
}

function planDaten(tag: string, titel: string): PlanSeiteDaten {
  return {
    tag,
    plan: {
      id: "P",
      titel: "Plan",
      wochen: [
        {
          ab: "2026-12-14",
          tage: { "2026-12-14": "ganz", "2026-12-15": "ganz", "2026-12-16": "ganz" },
          faecher: [{ fach: "F-T3", lerntage: 2, posten: [{ id: "p1" }, { id: "p2" }] }],
        },
      ],
      meilensteine: [],
      streichen: [],
      hintergrund: {},
    },
    auslastung: null,
    fortschritt: null,
    rest: null,
    vorschlaege: [],
    titel: { p1: titel, p2: "Zweiter Posten" },
  };
}

describe("HomeHeute & HomeGruss race-guard and cleanup (#2689)", () => {
  it("discards stale out-of-order plan.seite and api.ziel responses on rapid day switch", async () => {
    const p1 = deferred<PlanSeiteDaten>();
    const p2 = deferred<PlanSeiteDaten>();
    const z1 = deferred<VorschlagPunkt | null>();
    const z2 = deferred<VorschlagPunkt | null>();
    let seiteCalls = 0;
    let zielCalls = 0;

    const plan: PlanApi = {
      seite: () => (++seiteCalls === 1 ? p1.promise : p2.promise),
      entscheiden: async () => {},
      restVorschlagen: async () => "V1",
    };
    const { api } = fakeApi();
    const tagApi: TagApi = {
      ...api,
      ziel: () => (++zielCalls === 1 ? z1.promise : z2.promise),
    };

    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    const renderMit = (heute: Heute) => (
      <HomeHeute
        heute={heute}
        faecher={FAECHER}
        bereit={{}}
        karten={0}
        vorschlaege={0}
        onGeaendert={async () => {}}
        onPlan={() => {}}
        api={tagApi}
        plan={plan}
      />
    );

    await act(async () => root!.render(renderMit(heuteDaten("2026-12-15"))));
    await act(async () => root!.render(renderMit(heuteDaten("2026-12-16"))));

    // Newer day resolves first
    await act(async () => {
      p2.resolve(planDaten("2026-12-16", "Neuer Tag Posten"));
      z2.resolve(null);
    });
    expect(box.querySelector('.lk-licht[aria-label*="Neuer Tag Posten"]')).not.toBeNull();

    // Stale day resolves afterwards and must be discarded
    await act(async () => {
      p1.resolve(planDaten("2026-12-15", "Alter Tag Posten"));
      z1.resolve({
        punkt_id: "alt",
        grund: "woche_posten",
        titel: "Alter Weiter-Punkt",
        fach: "F-T3",
        erklaerung: "",
        ziel: { art: "posten", plan: "P", posten: "alt" },
      });
    });
    expect(box.querySelector('.lk-licht[aria-label*="Neuer Tag Posten"]')).not.toBeNull();
    expect(box.querySelector('.lk-licht[aria-label*="Alter Tag Posten"]')).toBeNull();
    expect(box.textContent).not.toContain("Alter Weiter-Punkt");
  });

  it("says why: on the card of a posten and next to Weiter (SZLP)", async () => {
    const warum = "Prüfung in 5 T. · Grundlage zuerst";
    const punkt: VorschlagPunkt = { punkt_id: "p1", grund: "woche_posten", titel: "Fourier", fach: "F-T3", erklaerung: warum, ziel: { art: "posten", plan: "P", posten: "p1" } };
    const seite = planDaten("2026-12-15", "Fourier");
    const zeige = async (s: PlanSeiteDaten) => {
      box = document.body.appendChild(document.createElement("div"));
      root = createRoot(box);
      const plan: PlanApi = { seite: async () => s, entscheiden: async () => {}, restVorschlagen: async () => "V1" };
      await act(async () =>
        root!.render(
          <HomeHeute
            heute={heuteDaten("2026-12-15")}
            faecher={FAECHER}
            bereit={{}}
            karten={0}
            vorschlaege={0}
            onGeaendert={async () => {}}
            onPlan={() => {}}
            api={{ ...fakeApi().api, ziel: async () => punkt }}
            plan={plan}
          />,
        ),
      );
    };
    await zeige(seite);
    await act(async () => box!.querySelector('.lk-licht[aria-label*="Fourier"]')!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(box!.querySelector(".lk-karte-info")!.textContent).toContain(`Warum diese Woche${warum}`);

    act(() => root!.unmount());
    box!.remove();
    await zeige({ ...seite, plan: null });
    expect(box!.querySelector(".home-weiter")!.textContent).toContain(warum);
  });

  it("clears the HomeGruss typing timeout on unmount", () => {
    const clearSpy = vi.spyOn(window, "clearTimeout");
    resetHomeGrussFuerTest();
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    act(() => root!.render(<HomeGruss />));
    act(() => root!.unmount());
    root = null;
    expect(clearSpy).toHaveBeenCalled();
  });

  it("keeps the deadline form open on Escape during IME composition and closes on regular Escape", async () => {
    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    const plan: PlanApi = { seite: async () => planDaten("2026-12-15", "Fourier"), entscheiden: async () => {}, restVorschlagen: async () => "V1" };
    await act(async () =>
      root!.render(
        <HomeHeute
          heute={heuteDaten("2026-12-15")}
          faecher={FAECHER}
          bereit={{}}
          karten={0}
          vorschlaege={0}
          onGeaendert={async () => {}}
          onPlan={() => {}}
          api={fakeApi().api}
          plan={plan}
        />,
      ),
    );

    const oeffnen = box.querySelector<HTMLButtonElement>(".home-frist-neu button")!;
    await act(async () => oeffnen.click());
    const feld = box.querySelector<HTMLInputElement>('[data-testid="frist-eingabe"]')!;
    expect(feld).not.toBeNull();

    const windowEsc = vi.fn();
    window.addEventListener("keydown", windowEsc);
    try {
      const imeEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      await act(async () => {
        feld.dispatchEvent(imeEsc);
      });
      expect(box.querySelector(".home-frist-form")).not.toBeNull();
      expect(imeEsc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      const ime229Esc = new KeyboardEvent("keydown", {
        key: "Escape",
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        feld.dispatchEvent(ime229Esc);
      });
      expect(box.querySelector(".home-frist-form")).not.toBeNull();
      expect(ime229Esc.defaultPrevented).toBe(false);
      expect(windowEsc).not.toHaveBeenCalled();

      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        feld.dispatchEvent(esc);
      });
      expect(box.querySelector(".home-frist-form")).toBeNull();
      expect(esc.defaultPrevented).toBe(true);
      expect(windowEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", windowEsc);
    }
  });

  it("routes a sheet deadline click through oeffneUebungEinstieg instead of Cortex Aufgaben (VF-09)", async () => {
    const einstieg = await import("../tutor/einstieg");
    const spy = vi.spyOn(einstieg, "oeffneUebungEinstieg").mockResolvedValue();
    const plan: PlanApi = { seite: async () => planDaten("2026-12-15", "Fourier"), entscheiden: async () => {}, restVorschlagen: async () => "V1" };
    const heute: Heute = {
      ...heuteDaten("2026-12-15"),
      fristen: [
        {
          id: "B-7",
          art: "blatt",
          titel: "Blatt 7",
          tag: "2026-12-16",
          ab: null,
          bis: null,
          tage: 1,
          fach: FAECHER[0].id,
          fach_titel: FAECHER[0].titel,
          abhakbar: false,
          fertig: 1,
          gesamt: 4,
        },
      ],
    };
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await act(async () =>
      root!.render(
        <HomeHeute
          heute={heute}
          faecher={FAECHER}
          bereit={{}}
          karten={0}
          vorschlaege={0}
          onGeaendert={async () => {}}
          onPlan={() => {}}
          api={fakeApi().api}
          plan={plan}
        />,
      ),
    );

    // Select the deadline day via "Nächste:" button, then click the sheet deadline in the detail list.
    const naechste = box.querySelector<HTMLButtonElement>(".home-frist-naechste")!;
    expect(naechste).not.toBeNull();
    await act(async () => naechste.click());

    const blattBtn = box.querySelector<HTMLButtonElement>('[data-testid="frist-detail"] .home-liste button.verweis')!;
    expect(blattBtn).not.toBeNull();
    await act(async () => blattBtn.click());

    expect(navMock.oeffneFach).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        titel: "Blatt 7",
        fachId: FAECHER[0].id,
        pruefung: "B-7",
        geheZu: navMock.geheZu,
      }),
    );
  });

  it("does not re-fetch Stage 2 when heute gets a new object reference with the same lerntag (BF-P19)", async () => {
    const seiteSpy = vi.fn(async () => planDaten("2026-12-15", "Fourier"));
    const zielSpy = vi.fn(async () => null as VorschlagPunkt | null);
    const plan: PlanApi = { seite: seiteSpy, entscheiden: async () => {}, restVorschlagen: async () => "V1" };
    const api: TagApi = { ...fakeApi().api, ziel: zielSpy };

    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    const renderMit = (heute: Heute) => (
      <HomeHeute
        heute={heute}
        faecher={FAECHER}
        bereit={{}}
        karten={0}
        vorschlaege={0}
        vaultRoot="/vault"
        onGeaendert={async () => {}}
        onPlan={() => {}}
        api={api}
        plan={plan}
      />
    );

    await act(async () => root!.render(renderMit(heuteDaten("2026-12-15"))));
    expect(seiteSpy).toHaveBeenCalledTimes(1);
    expect(zielSpy).toHaveBeenCalledTimes(1);

    // New object reference, identical lerntag -> no redundant Stage-2 IPC.
    await act(async () => root!.render(renderMit(heuteDaten("2026-12-15"))));
    expect(seiteSpy).toHaveBeenCalledTimes(1);
    expect(zielSpy).toHaveBeenCalledTimes(1);

    // Different lerntag -> Stage-2 refreshes.
    await act(async () => root!.render(renderMit(heuteDaten("2026-12-16"))));
    expect(seiteSpy).toHaveBeenCalledTimes(2);
    expect(zielSpy).toHaveBeenCalledTimes(2);
  });

  it("serves cached seite/weiter on Frame 1 across remount and clears on vault switch (BF-P19)", async () => {
    const weiterPunkt: VorschlagPunkt = {
      punkt_id: "p1",
      grund: "woche_posten",
      titel: "Fourier",
      fach: "F-T3",
      erklaerung: "Grundlage zuerst",
      ziel: { art: "posten", plan: "P", posten: "p1" },
    };
    const planInitial: PlanApi = {
      seite: async () => planDaten("2026-12-15", "Fourier"),
      entscheiden: async () => {},
      restVorschlagen: async () => "V1",
    };
    const apiInitial: TagApi = { ...fakeApi().api, ziel: async () => weiterPunkt };

    box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    await act(async () =>
      root!.render(
        <HomeHeute
          heute={heuteDaten("2026-12-15")}
          faecher={FAECHER}
          bereit={{}}
          karten={0}
          vorschlaege={0}
          vaultRoot="/vault"
          onGeaendert={async () => {}}
          onPlan={() => {}}
          api={apiInitial}
          plan={planInitial}
        />,
      ),
    );
    expect(box.querySelector('.lk-licht[aria-label*="Fourier"]')).not.toBeNull();

    // Remount with pending Stage-2 promises: cached plan renders immediately on Frame 1.
    act(() => root!.unmount());
    root = createRoot(box);
    const pendingSeite = deferred<PlanSeiteDaten>();
    const pendingZiel = deferred<VorschlagPunkt | null>();
    const planPending: PlanApi = {
      seite: () => pendingSeite.promise,
      entscheiden: async () => {},
      restVorschlagen: async () => "V1",
    };
    const apiPending: TagApi = { ...fakeApi().api, ziel: () => pendingZiel.promise };

    const renderPending = (vaultRoot: string) => (
      <HomeHeute
        heute={heuteDaten("2026-12-15")}
        faecher={FAECHER}
        bereit={{}}
        karten={0}
        vorschlaege={0}
        vaultRoot={vaultRoot}
        onGeaendert={async () => {}}
        onPlan={() => {}}
        api={apiPending}
        plan={planPending}
      />
    );

    act(() => root!.render(renderPending("/vault")));
    expect(box.querySelector('.lk-licht[aria-label*="Fourier"]')).not.toBeNull();

    // Switching vault drops the previous vault's cached Stage-2 state.
    act(() => root!.render(renderPending("/vault-b")));
    expect(box.querySelector('.lk-licht[aria-label*="Fourier"]')).toBeNull();
  });
});
