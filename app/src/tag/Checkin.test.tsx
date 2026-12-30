// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { hoereFeedbackAnfragen } from "../feedback/anfrage";
import { Checkin } from "./Checkin";
import { FAECHER, fakeApi, punkt, WOCHE } from "./testhilfe";

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  wurzel?.remove();
});

const knopf = (text: string) => [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;

async function zeige(api: ReturnType<typeof fakeApi>["api"], onFertig = () => {}) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () => root!.render(<Checkin datum="Freitag, 11. Dezember" faecher={FAECHER} onFertig={onFertig} api={api} />));
}

describe("Check-in (0.8.20, S1)", () => {
  it("shows this week, the deadlines and yesterday's note first (Testpunkte 2, 17)", async () => {
    const { api } = fakeApi({
      notiz: "Kommutator noch einmal ansehen.",
      fristen: [
        { id: "B9", art: "blatt", titel: "Blatt 9 abgeben", tag: "2026-12-15", tage: 4, bis: null, ab: null, fach: "F-OP", fach_titel: "Optik", fertig: 2, gesamt: 4, abhakbar: false },
        { id: "alt", art: "todo", titel: "Längst vorbei", tag: "2026-12-01", tage: -10, bis: null, ab: null, fach: null, fach_titel: null, fertig: null, gesamt: null, abhakbar: true },
      ],
    });
    await zeige(api);
    expect(wurzel.textContent).toContain("Guten Morgen.");
    expect(wurzel.textContent).toContain("T3");
    expect(wurzel.textContent).toContain("1 von 2,5 Tagen");
    expect(wurzel.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("40");
    expect(wurzel.textContent).toContain("Blatt 9 abgeben · 2 von 4 Aufgaben fertig");
    expect(wurzel.textContent).not.toContain("Längst vorbei");
    expect(wurzel.querySelector('[data-testid="checkin-notiz"]')!.textContent).toContain("Kommutator noch einmal ansehen.");
  });

  it("writes half learning days with a comma, as on Home (UI3)", async () => {
    const { api } = fakeApi();
    api.woche = async () => ({ ...WOCHE, verfuegbar_lerntage: 5.5 });
    await zeige(api);
    expect(wurzel.textContent).toContain("5,5 Lerntage");
    expect(wurzel.textContent).not.toContain("5.5");
  });

  it("pre-ticks yesterday's plan, lets the choice change and writes exactly that (Testpunkt 3)", async () => {
    const { api, geschrieben } = fakeApi({
      vorgewaehlt: ["A", "B"],
      auswahl: [punkt("A", "Blatt 2 · 2.3"), punkt("B", "Blatt 3 · 3.1"), punkt("C", "Blatt 4 · 4.2", "F-OP")],
    });
    let fertig = 0;
    await zeige(api, () => (fertig += 1));
    await act(async () => knopf("Weiter").click());
    expect(wurzel.textContent).toContain("Das hast du gestern geplant.");
    const kaesten = [...wurzel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(kaesten.map((k) => k.checked)).toEqual([true, true, false]);

    await act(async () => kaesten[0].click());
    await act(async () => kaesten[2].click());
    await act(async () => knopf("Passt so").click());
    const tag = wurzel.querySelector('[data-testid="checkin-tag"]')!;
    expect(tag.textContent).toContain("Blatt 3 · 3.1");
    expect(tag.textContent).toContain("Blatt 4 · 4.2");
    expect(tag.textContent).not.toContain("Blatt 2");

    const startKnoepfe = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Tag starten");
    expect(startKnoepfe).toHaveLength(2);
    await act(async () => startKnoepfe[0].click());
    expect(geschrieben.checkin).toEqual([["B", "C"]]);
    expect(fertig).toBe(1);
  });

  it("keeps the page and says why when saving fails", async () => {
    const { api } = fakeApi();
    api.checkinAbschliessen = async () => {
      throw "Vault nicht beschreibbar";
    };
    let fertig = 0;
    await zeige(api, () => (fertig += 1));
    await act(async () => knopf("Weiter").click());
    expect(wurzel.textContent).toContain("Diese Woche ist nichts offen.");
    await act(async () => knopf("Passt so").click());
    await act(async () => knopf("Tag starten").click());
    expect(wurzel.querySelector('[role="alert"]')!.textContent).toContain("Vault nicht beschreibbar");
    expect(fertig).toBe(0);
  });

  it("shows open weekly subjects honestly without a placebo plan-accept button (#2613)", async () => {
    const { api } = fakeApi();
    await zeige(api);
    expect(wurzel.textContent).toContain("T3");
    expect(wurzel.textContent).toContain("1½ Tage offen");
    expect(knopf("Macht Sinn, übernehmen")).toBeUndefined();
    expect(wurzel.textContent).not.toContain("Neuer Plan übernommen");
  });

  it("discards stale out-of-order checkinVorschau responses on rapid day switch (#2689)", async () => {
    const { api } = fakeApi();
    let resolveAlt!: (v: Awaited<ReturnType<typeof api.checkinVorschau>>) => void;
    let resolveNeu!: (v: Awaited<ReturnType<typeof api.checkinVorschau>>) => void;
    let calls = 0;
    api.checkinVorschau = () =>
      new Promise((r) => {
        if (++calls === 1) resolveAlt = r;
        else resolveNeu = r;
      });

    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<Checkin datum="Donnerstag, 10. Dezember" faecher={FAECHER} onFertig={() => {}} api={api} />));
    await act(async () => root!.render(<Checkin datum="Freitag, 11. Dezember" faecher={FAECHER} onFertig={() => {}} api={api} />));

    await act(async () =>
      resolveNeu({ lerntag: "2026-12-11", erledigt: false, notiz: "Neue Notiz", vorgewaehlt: [], auswahl: [], fristen: [] }),
    );
    expect(wurzel.textContent).toContain("Neue Notiz");

    await act(async () =>
      resolveAlt({ lerntag: "2026-12-10", erledigt: false, notiz: "Alte Notiz", vorgewaehlt: [], auswahl: [], fristen: [] }),
    );
    expect(wurzel.textContent).toContain("Neue Notiz");
    expect(wurzel.textContent).not.toContain("Alte Notiz");
  });

  it("does not invoke onFertig if unmounted while checkinAbschliessen is pending (#2689)", async () => {
    const { api } = fakeApi();
    let resolveSave!: () => void;
    api.checkinAbschliessen = () => new Promise<[]>((r) => (resolveSave = () => r([])));
    let fertig = 0;
    await zeige(api, () => (fertig += 1));
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Passt so").click());
    await act(async () => {
      knopf("Tag starten").click();
    });
    act(() => root!.unmount());
    root = null;
    await act(async () => resolveSave());
    expect(fertig).toBe(0);
  });

  it("shows one feedback button in the top action bar and wires click/right-click (AT0886-TAG-FEEDBACK)", async () => {
    const anfrage = vi.fn();
    const weg = hoereFeedbackAnfragen(anfrage);
    try {
      const { api } = fakeApi();
      await zeige(api);
      for (const schrittText of [null, "Weiter", "Passt so"]) {
        if (schrittText) await act(async () => knopf(schrittText).click());
        const knoepfe = wurzel.querySelectorAll<HTMLButtonElement>(".tag-oben .tag-aktionen button[data-aktion='feedback'][data-testid='feedback-symbol']");
        expect(knoepfe).toHaveLength(1);
        expect(wurzel.querySelectorAll('[data-testid="feedback-symbol"]')).toHaveLength(1);
      }
      const fb = wurzel.querySelector<HTMLButtonElement>(".tag-oben .tag-aktionen [data-testid='feedback-symbol']")!;
      expect(fb.getAttribute("aria-label")).toBe("Feedback");
      expect(fb.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+M");
      act(() => fb.focus());
      await act(async () => fb.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
      expect(anfrage).toHaveBeenLastCalledWith({});
      expect(document.activeElement).not.toBe(fb);
      await act(async () => fb.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
      expect(anfrage).toHaveBeenLastCalledWith({ markieren: true });
      expect(anfrage).toHaveBeenCalledTimes(2);
    } finally {
      weg();
    }
  });

  it("shows one feedback button while loading and when checkinVorschau fails (AT0886-TAG-FEEDBACK)", async () => {
    let ablehnen!: (e: unknown) => void;
    const { api } = fakeApi();
    api.checkinVorschau = () => new Promise((_, r) => (ablehnen = r));
    await zeige(api);
    expect(wurzel.textContent).toContain("Dein Tag wird vorbereitet …");
    expect(wurzel.querySelectorAll(".tag-oben .tag-aktionen button[data-aktion='feedback'][data-testid='feedback-symbol']")).toHaveLength(1);
    expect(wurzel.querySelectorAll('[data-testid="feedback-symbol"]')).toHaveLength(1);
    await act(async () => ablehnen(new Error("Vorschau fehlgeschlagen")));
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Vorschau fehlgeschlagen");
    expect(wurzel.querySelectorAll(".tag-oben .tag-aktionen button[data-aktion='feedback'][data-testid='feedback-symbol']")).toHaveLength(1);
    expect(wurzel.querySelectorAll('[data-testid="feedback-symbol"]')).toHaveLength(1);
  });

  it("offers retry and skip when checkinVorschau fails (VF-29)", async () => {
    const { api } = fakeApi({ notiz: "Nach Retry da" });
    const erfolg = api.checkinVorschau;
    let versuch = 0;
    api.checkinVorschau = async () => {
      if (++versuch === 1) throw new Error("Vorschau defekt");
      return erfolg();
    };
    const uebersprungen = vi.fn();
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <Checkin datum="Freitag, 11. Dezember" faecher={FAECHER} onFertig={() => {}} onUeberspringen={uebersprungen} api={api} />,
      ),
    );
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Vorschau defekt");
    expect(knopf("Erneut versuchen")).toBeTruthy();
    expect(knopf("Überspringen")).toBeTruthy();

    await act(async () => knopf("Überspringen").click());
    expect(uebersprungen).toHaveBeenCalledTimes(1);

    await act(async () => knopf("Erneut versuchen").click());
    expect(wurzel.textContent).toContain("Guten Morgen.");
    expect(wurzel.textContent).toContain("Nach Retry da");
    expect(wurzel.querySelector('[role="alert"]')).toBeNull();
  });

  it("renders English steps and copy when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const { api } = fakeApi();
      wurzel = document.createElement("div");
      document.body.appendChild(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root!.render(<Checkin datum="Friday, Dec 11" faecher={FAECHER} onFertig={() => {}} api={api} />),
      );
      expect(wurzel.textContent).toContain("Good morning.");
      expect(wurzel.textContent).toContain("This week");
      await act(async () => knopf("Next").click());
      expect(wurzel.textContent).toContain("What are you tackling today?");
      expect(wurzel.textContent).toContain("Nothing open this week.");
      await act(async () => knopf("Looks good").click());
      expect(wurzel.textContent).toContain("Your day.");
      expect(wurzel.textContent).toContain("Start day");
    } finally {
      await act(async () => setzeAppSprache("de"));
    }
  });
});
