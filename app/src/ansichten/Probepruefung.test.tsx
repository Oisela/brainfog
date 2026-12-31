// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import * as api from "../api";
import type { Auswertung, PruefungKurz } from "../api";
import type { BildLader } from "../bild/bild";
import { BildKontext } from "../bild/BildDialog";
import { Probepruefung } from "./Probepruefung";

const auswertung: Auswertung = {
  probe: "PR1",
  pruefung: "P1",
  max: 20,
  erwartet: 12,
  erreicht: 12,
  differenz: 0,
  minuten: 0.3,
  pause_min: 0,
  ueberzogen_min: 0,
  minuten_pro_punkt: 0.03,
  soll_minuten_pro_punkt: 4.5,
  teilaufgaben: [
    { nr: "7", max: 10, erreicht: 6, erwartet: null, familie: null, fehler: null, notiz: null },
    { nr: "8", max: 10, erreicht: 6, erwartet: null, familie: null, fehler: null, notiz: null },
  ],
  offen: [],
  vollstaendig: true,
  pro_familie: [],
  fehler: {},
  ignoriert: [],
  note: { note: 4, bis_besser: 1 },
};

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  probeStarten: vi.fn(async () => "PR1"),
  probeUhr: vi.fn(async () => ({
    gerechnet_s: 10,
    pausiert_s: 0,
    limit_s: 5400,
    rest_s: 5390,
    ueberzogen_s: 0,
    laeuft: true,
    abgegeben: false,
  })),
  probePausieren: vi.fn(async () => undefined),
  probeWeiter: vi.fn(async () => undefined),
  probeAbgeben: vi.fn(async () => undefined),
  probeAuswertung: vi.fn(async () => auswertung),
  // Like the core: the solutions only after the hand-in.
  probeAufgaben: vi.fn(async () =>
    (pruefung.teilaufgaben ?? []).map((t) => ({
      ...t,
      altaufgaben: (t.altaufgaben ?? []).map((a) => ({ ...a, loesung: abgegeben ? a.loesung : null })),
    })),
  ),
}));

let abgegeben = false;
vi.mocked(api.probeAbgeben).mockImplementation(async () => {
  abgegeben = true;
});

const pruefung: PruefungKurz = {
  id: "P1",
  titel: "Altprüfung 2023",
  datum: null,
  art: "pruefung",
  dauer_min: null,
  max: 20,
  unberuehrt: false,
  link: "alt.pdf#page=47",
  teilaufgaben: [
    {
      nr: "7",
      punkte: 10,
      typ: null,
      familie: null,
      hauptknoten: null,
      themen: [],
      titel: "Einatomige lineare Kette",
      lektionen: ["L7"],
      altaufgaben: [
        { lektion: "L7", titel: "Kette: Aufgabe 7", aufgabe: "Leite die Dispersion her.", loesung: "Geheime Lösung" },
      ],
    },
    {
      nr: "8",
      punkte: 10,
      typ: null,
      familie: null,
      hauptknoten: null,
      themen: [],
      titel: "Madelung",
      altaufgaben: [
        { lektion: "L8a", titel: "Gitter $a_0$: Altprüfung 2023, Aufgabe 8(a)", aufgabe: "Teil a.", loesung: "Lösung a" },
        { lektion: "L8b", titel: "Freie Notiz", aufgabe: "Teil b.", loesung: "Lösung b" },
      ],
    },
  ],
};

async function zeige(p: PruefungKurz = pruefung, lader: BildLader = async () => new ArrayBuffer(0)) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () =>
    root.render(
      <BildKontext.Provider value={lader}>
        <Probepruefung ziel={{ art: "neu", pruefung: p }} onEnde={() => {}} />
      </BildKontext.Provider>,
    ),
  );
  return wurzel;
}

const knopf = (w: HTMLElement, text: string) =>
  [...w.querySelectorAll("button")].find((b) => b.textContent?.includes(text));

describe("Probepruefung", () => {
  it("shows the tasks while the clock runs, the solutions only in the correction", async () => {
    const w = await zeige();
    expect(w.textContent).toContain("Die Uhr startet mit „Uhr starten“.");
    expect(w.querySelector("input")?.value).toBe("90");

    await act(async () => knopf(w, "Uhr starten")!.click());
    expect(w.textContent).toContain("Einatomige lineare Kette");
    expect(w.textContent).toContain("Leite die Dispersion her.");
    // Several linked tasks: sub-part number first, exam suffix dropped, formula set.
    const kopf = [...w.querySelectorAll("summary")].map((s) => (s.textContent ?? "").trim());
    expect(kopf.some((k) => k.startsWith("8(a)") && k.includes("Gitter"))).toBe(true);
    expect(kopf).toContain("Freie Notiz");
    expect(w.textContent).not.toContain("Altprüfung 2023, Aufgabe");
    expect(w.querySelector("summary .katex")).not.toBeNull();
    expect(w.textContent).not.toContain("Geheime Lösung");

    await act(async () => knopf(w, "Abgeben")!.click());
    expect(w.textContent).toContain("Lösung ansehen");
    expect(w.textContent).toContain("Geheime Lösung");
    // UI2: the correction itself shows the task, open, above the folded solution.
    const zeile = w.querySelector(".korrektur-zeile")!;
    const angabe = zeile.querySelector<HTMLDetailsElement>("details.korrektur-angabe");
    expect(angabe?.open).toBe(true);
    expect(angabe?.textContent).toContain("Leite die Dispersion her.");
    expect(angabe?.textContent).not.toContain("Geheime Lösung");
    expect(zeile.querySelector("details.korrektur-loesung")?.textContent).toContain("Geheime Lösung");
    expect(w.textContent).toContain("Note 4 · 1 Punkt bis zur 3");
    expect(w.textContent).not.toContain("Min. pro Punkt");
  });

  it("structures the exam: parts as sheets, topic above detail, sub-parts under their part", async () => {
    abgegeben = false;
    const [erste, zweite] = pruefung.teilaufgaben!;
    const w = await zeige({
      ...pruefung,
      teilaufgaben: [{ ...erste, titel: "Kette: Dispersion, $\\omega_{max}$" }, zweite],
    });
    await act(async () => knopf(w, "Uhr starten")!.click());

    const blaetter = [...w.querySelectorAll("ol.probe-aufgaben > li.probe-teil")];
    expect(blaetter.map((b) => b.querySelector(".probe-nr")?.textContent)).toEqual(["7", "8"]);
    expect(blaetter[0].querySelector(".probe-kopftext")?.firstElementChild?.textContent).toContain("Kette");
    expect(blaetter[0].querySelector(".probe-teil-rest .katex")).not.toBeNull();
    expect(blaetter[0].querySelector(".probe-punkte")?.textContent).toBe("10 Punkte");
    expect(blaetter[1].querySelectorAll(".probe-unterpunkte > details.probe-text")).toHaveLength(2);
    // Clock and actions sit in the head, so they stay in sight while the tasks scroll.
    const kopf = w.querySelector(".probe-kopf")!;
    expect(kopf.querySelector(".rest")?.textContent).toContain("noch");
    expect(kopf.textContent).toContain("Abgeben");
    expect(kopf.querySelector<HTMLElement>(".probe-zeit i")?.style.transform).toMatch(/^scaleX\(0\.99/);
  });

  it("fetches the hidden parts of an untouched exam through the started mock exam", async () => {
    abgegeben = false;
    vi.mocked(api.probeAufgaben).mockClear();
    const w = await zeige({ ...pruefung, unberuehrt: true, teilaufgaben: null });
    expect(api.probeAufgaben).not.toHaveBeenCalled();
    expect(w.textContent).not.toContain("Leite die Dispersion her.");

    await act(async () => knopf(w, "Uhr starten")!.click());
    expect(api.probeAufgaben).toHaveBeenCalledWith("PR1");
    expect(w.textContent).toContain("Einatomige lineare Kette");
    expect(w.textContent).toContain("Leite die Dispersion her.");
    expect(w.textContent).not.toContain("Aufgabenblatt");
    expect(w.textContent).not.toContain("Geheime Lösung");

    await act(async () => knopf(w, "Abgeben")!.click());
    expect(w.textContent).toContain("Einatomige lineare Kette");
    expect(w.textContent).toContain("Lösung ansehen");
    expect(w.textContent).toContain("Geheime Lösung");
  });

  it("shows the images of a task above its text, the enlarged one keeps Space to itself", async () => {
    abgegeben = false;
    vi.mocked(api.probePausieren).mockClear();
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';
    const lader = vi.fn<BildLader>(async () => new TextEncoder().encode(SVG).buffer as ArrayBuffer);
    const [erste, zweite] = pruefung.teilaufgaben!;
    const w = await zeige(
      {
        ...pruefung,
        teilaufgaben: [
          {
            ...erste,
            altaufgaben: [
              { ...erste.altaufgaben![0], bilder: [{ pfad: "anhang/e4/detektor.svg", text: "Beugungsbild" }] },
            ],
          },
          zweite,
        ],
      },
      lader,
    );
    expect(lader).not.toHaveBeenCalled();

    await act(async () => knopf(w, "Uhr starten")!.click());
    expect(lader).toHaveBeenCalledWith("anhang/e4/detektor.svg");
    const aufgabe = w.querySelector("details.probe-text")!;
    const bild = aufgabe.querySelector<HTMLImageElement>("figure.abbildung img")!;
    expect(bild.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
    expect(aufgabe.querySelector("figcaption")?.textContent).toContain("Beugungsbild");
    expect(aufgabe.innerHTML.indexOf("<figure")).toBeLessThan(aufgabe.innerHTML.indexOf("Leite die Dispersion"));
    expect(w.textContent).not.toContain("Geheime Lösung");

    await act(async () => aufgabe.querySelector<HTMLButtonElement>(".abbildung-knopf")!.click());
    const zu = document.querySelector<HTMLButtonElement>(".bild-dialog-zu")!;
    await act(async () => {
      zu.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    });
    expect(api.probePausieren).not.toHaveBeenCalled();
    await act(async () => zu.click());
    expect(document.querySelector(".bild-dialog")).toBeNull();
  });

  it("disables Pause and Abgeben buttons while an action is running", async () => {
    let aufloesen: () => void = () => {};
    vi.mocked(api.probePausieren).mockImplementationOnce(() => new Promise((resolve) => { aufloesen = resolve; }));
    const w = await zeige(pruefung);
    await act(async () => knopf(w, "Uhr starten")!.click());

    const pauseKnopf = knopf(w, "Pause")!;
    const abgebenKnopf = knopf(w, "Abgeben")!;
    expect(pauseKnopf.disabled).toBe(false);
    expect(abgebenKnopf.disabled).toBe(false);

    await act(async () => {
      pauseKnopf.click();
    });
    expect(pauseKnopf.disabled).toBe(true);
    expect(abgebenKnopf.disabled).toBe(true);

    await act(async () => {
      aufloesen();
    });
    expect(pauseKnopf.disabled).toBe(false);
    expect(abgebenKnopf.disabled).toBe(false);
  });

  it("keeps validation errors inside the centered card on start and expectation screens (AT1678)", async () => {
    abgegeben = false;
    const w = await zeige();
    const tippe = async (feld: HTMLInputElement, wert: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };

    // Start card: invalid limit renders inside .probe-mitte, not outside at the window edge.
    await tippe(w.querySelector<HTMLInputElement>(".probe-mitte input")!, "0");
    await act(async () => knopf(w, "Uhr starten")!.click());
    const startFehler = w.querySelectorAll(".fehler");
    expect(startFehler).toHaveLength(1);
    expect(startFehler[0].closest(".probe-mitte")).not.toBeNull();
    expect(startFehler[0].textContent).toContain("Das Limit braucht ganze Minuten, mindestens 1.");

    // Fix limit and hand in with missing expectation: invalid expectation also stays inside .probe-mitte.
    vi.mocked(api.probeAuswertung).mockResolvedValueOnce({
      ...auswertung,
      erwartet: null,
      vollstaendig: false,
      teilaufgaben: auswertung.teilaufgaben.map((t) => ({ ...t, erreicht: null })),
    });
    await tippe(w.querySelector<HTMLInputElement>(".probe-mitte input")!, "60");
    await act(async () => knopf(w, "Uhr starten")!.click());
    await act(async () => knopf(w, "Abgeben")!.click());

    await tippe(w.querySelector<HTMLInputElement>(".probe-mitte input")!, "-1");
    await act(async () => knopf(w, "Weiter zur Korrektur")!.click());
    const erwFehler = w.querySelectorAll(".fehler");
    expect(erwFehler).toHaveLength(1);
    expect(erwFehler[0].closest(".probe-mitte")).not.toBeNull();
    expect(erwFehler[0].textContent).toContain("Bitte 0 bis 20 in halben Punkten.");
  });

  it("shows paused text instead of 'Die Uhr läuft.' while the mock exam clock is paused (#1732)", async () => {
    abgegeben = false;
    let laufend = true;
    vi.mocked(api.probeUhr).mockImplementation(async () => ({
      gerechnet_s: 10,
      pausiert_s: laufend ? 0 : 5,
      limit_s: 5400,
      rest_s: 5390,
      ueberzogen_s: 0,
      laeuft: laufend,
      abgegeben: false,
    }));
    vi.mocked(api.probePausieren).mockImplementationOnce(async () => {
      laufend = false;
    });
    vi.mocked(api.probeWeiter).mockImplementationOnce(async () => {
      laufend = true;
    });
    const w = await zeige(pruefung);
    await act(async () => knopf(w, "Uhr starten")!.click());
    expect(w.textContent).toContain("Rechne auf Papier. Die Uhr läuft.");

    await act(async () => knopf(w, "Pause")!.click());
    expect(w.textContent).toContain("pausiert");
    expect(w.textContent).toContain("Pausiert. Die Uhr steht still.");
    expect(w.textContent).not.toContain("Rechne auf Papier. Die Uhr läuft.");

    await act(async () => knopf(w, "Weiter")!.click());
    expect(w.textContent).toContain("Rechne auf Papier. Die Uhr läuft.");
  });

  it("clears stale validation error on input change in self-correction and provides clickable Fertig button (#1763)", async () => {
    abgegeben = true;
    vi.mocked(api.probeUhr).mockResolvedValueOnce({
      gerechnet_s: 10,
      pausiert_s: 0,
      limit_s: 5400,
      rest_s: 5390,
      ueberzogen_s: 0,
      laeuft: false,
      abgegeben: true,
    });
    const onEnde = vi.fn();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const w = document.createElement("div");
    document.body.appendChild(w);
    const root = createRoot(w);
    await act(async () =>
      root.render(
        <BildKontext.Provider value={async () => new ArrayBuffer(0)}>
          <Probepruefung ziel={{ art: "weiter", probe: "PR1", titel: "Altprüfung 2023" }} onEnde={onEnde} />
        </BildKontext.Provider>,
      ),
    );
    await act(async () => {});

    const feld = w.querySelector<HTMLInputElement>('input[aria-label="Punkte für Teilaufgabe 7"]')!;
    const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setze.call(feld, "12");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(w.textContent).toContain("0 bis 10 in halben Punkten");

    await act(async () => {
      setze.call(feld, "6");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(w.textContent).not.toContain("0 bis 10 in halben Punkten");

    const fertig = w.querySelector<HTMLButtonElement>('[data-testid="probe-schliessen"]')!;
    expect(fertig.textContent).toBe("Fertig");
    await act(async () => fertig.click());
    expect(onEnde).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    w.remove();
  });

  it("limits probeUhr IPCs to <= 21 over 10 minutes while ticking locally every second and syncing at 0 (BF-P26)", async () => {
    vi.useFakeTimers();
    const startMs = Date.parse("2026-12-31T10:00:00Z");
    vi.setSystemTime(startMs);
    abgegeben = false;
    vi.mocked(api.probeUhr).mockClear();
    const limitS = 605;
    vi.mocked(api.probeUhr).mockImplementation(async () => {
      const vergangen = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
      const rest = Math.max(0, limitS - vergangen);
      const ueberzogen = Math.max(0, vergangen - limitS);
      return {
        gerechnet_s: vergangen,
        pausiert_s: 0,
        limit_s: limitS,
        rest_s: rest,
        ueberzogen_s: ueberzogen,
        laeuft: true,
        abgegeben: false,
      };
    });

    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const w = document.createElement("div");
    document.body.appendChild(w);
    const root = createRoot(w);
    try {
      await act(async () =>
        root.render(
          <BildKontext.Provider value={async () => new ArrayBuffer(0)}>
            <Probepruefung ziel={{ art: "weiter", probe: "PR1", titel: "Altprüfung 2023" }} onEnde={() => {}} />
          </BildKontext.Provider>,
        ),
      );
      expect(api.probeUhr).toHaveBeenCalledTimes(1);

      // Advance 10 full minutes (600 s): at most 1 initial + 20 drift-sync calls = 21 IPCs.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600_000);
      });
      const callsNach10Min = vi.mocked(api.probeUhr).mock.calls.length;
      expect(callsNach10Min).toBeLessThanOrEqual(21);
      expect(w.querySelector(".rest")?.textContent).toBe("noch 5 s");

      // Next 3 seconds tick down second-by-second locally without any probeUhr IPC.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(w.querySelector(".rest")?.textContent).toBe("noch 4 s");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(w.querySelector(".rest")?.textContent).toBe("noch 2 s");
      expect(vi.mocked(api.probeUhr).mock.calls.length).toBe(callsNach10Min);

      // Reaching 0 locally triggers one immediate sync without waiting 30 s.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(w.querySelector(".rest")?.textContent).toBe("Zeit um");
      expect(vi.mocked(api.probeUhr).mock.calls.length).toBe(callsNach10Min + 1);
      expect(w.textContent).toContain("Zeit um. Weiterrechnen ist erlaubt und wird vermerkt.");
    } finally {
      act(() => root.unmount());
      w.remove();
      vi.useRealTimers();
    }
  });
});
