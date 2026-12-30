// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Frist } from "./api";
import type { FreiApi } from "../tutor/frei/api";
import { besondereTage, datum, iso, MONATE, MONATE_EN, PlanSeite, wochenName } from "./Plan";
import { lageText, PlanTutor } from "./PlanTutor";
import type { PlanApi, PlanSeiteDaten, PlanVorschlag, WochenAuslastung } from "./planApi";
import type { AufnahmeApi } from "../sprache/api";
import { neueAufnahme } from "../sprache/aufnahme";
import { FAECHER } from "./testhilfe";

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

const knopf = (text: string) => [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text);

const ganz = (tage: string[]) => Object.fromEntries(tage.map((t) => [t, "ganz" as const]));

function last(ab: string, verfuegbar: number, verplant: number, lage: WochenAuslastung["lage"]): WochenAuslastung {
  return {
    ab,
    verfuegbar,
    verplant,
    puffer: Math.max(0, verfuegbar - verplant),
    zu_viel: Math.max(0, verplant - verfuegbar),
    lage,
    faecher: [{ fach: "F-T3", lerntage: verplant, posten: 1 }],
  };
}

function daten(extra: Partial<PlanSeiteDaten> = {}): PlanSeiteDaten {
  return {
    tag: "2026-12-16",
    plan: {
      id: "P",
      titel: "Semesterplan",
      wochen: [
        { ab: "2026-12-07", tage: ganz(["2026-12-07"]), faecher: [{ fach: "F-T3", lerntage: 1, posten: [{ id: "a" }] }] },
        {
          ab: "2026-12-14",
          tage: { ...ganz(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]), "2026-12-18": "halb" },
          faecher: [{ fach: "F-T3", lerntage: 2.5, posten: [{ id: "b" }, { id: "c" }] }],
        },
        { ab: "2027-01-04", titel: "Erste Jännerwoche", tage: ganz(["2027-01-04"]), faecher: [{ fach: "F-OP", lerntage: 1, posten: [{ id: "d" }] }] },
      ],
      meilensteine: [{ tag: "2026-12-23", titel: "Check", bedingung: "T3 Kapitel 1–5 einmal durch" }],
      streichen: [{ text: "T4 Stufe 3" }, { text: "T3 B-Teile" }],
      hintergrund: { nicht_im_plan: ["Optik Stoff von Test 1"], beruht_auf: ["Ein Lerntag sind 5 bis 6 Stunden."], regeln: ["Fehlt etwas, geht es auf Kosten von T4."] },
    },
    auslastung: { verfuegbar: 7.5, verplant: 4.5, puffer: 3, zu_viel: 0, je_fach: [{ fach: "F-T3", lerntage: 3.5, posten: 3 }, { fach: "F-OP", lerntage: 1, posten: 1 }] },
    fortschritt: {
      wochen: [
        { ab: "2026-12-07", status: "geschafft", faecher: [{ fach: "F-T3", soll_lerntage: 1, ist_lerntage: 1, posten: [{ id: "a", stand: "allein", abgehakt: false }] }] },
        {
          ab: "2026-12-14",
          status: "laeuft",
          faecher: [{ fach: "F-T3", soll_lerntage: 2.5, ist_lerntage: 1, posten: [{ id: "b", stand: "allein", abgehakt: false }, { id: "c", stand: "offen", abgehakt: false }] }],
        },
        { ab: "2027-01-04", status: "geplant", faecher: [{ fach: "F-OP", soll_lerntage: 1, ist_lerntage: 0, posten: [{ id: "d", stand: "offen", abgehakt: false }] }] },
      ],
      pausierte_faecher: ["F-E4"],
    },
    rest: null,
    vorschlaege: [],
    titel: { a: "Kapitel 1", b: "Kapitel 2", c: "Blatt 4 · 4.2", d: "Blatt 10" },
    ...extra,
  };
}

const VORSCHLAG: PlanVorschlag = {
  id: "V1",
  quelle: "tutor",
  grund: "Du fährst schon am Freitag, 18., heim.",
  bedacht: ["Fristen bleiben."],
  nachteile: ["Die erste Jännerwoche ist danach voll."],
  vergleich: {
    neu: false,
    wochen: [
      {
        ab: "2026-12-14",
        art: "geaendert",
        vorher: last("2026-12-14", 3.5, 3.5, "voll"),
        ohne_aenderung: last("2026-12-14", 2.5, 3.5, "ueberbucht"),
        nachher: last("2026-12-14", 2.5, 2.5, "voll"),
        tage_geaendert: [{ tag: "2026-12-18", vorher: "halb", nachher: "frei" }],
      },
    ],
    posten: [{ art: "verschoben", von_woche: "2026-12-14", nach_woche: "2027-01-04", nach_fach: "F-T3", posten: { id: "c" } }],
  },
};

const FRISTEN: Frist[] = [
  { id: "W", art: "todo", titel: "WSP-Vortrag", tag: "2026-12-14", tage: -2, bis: null, ab: null, fach: null, fach_titel: null, fertig: null, gesamt: null, abhakbar: true },
  { id: null, art: "termin", titel: "Prüfung", tag: "2027-01-27", tage: 42, bis: null, ab: null, fach: "F-T3", fach_titel: "T3", fertig: null, gesamt: null, abhakbar: false },
];

function fakePlanApi(seiten: PlanSeiteDaten[]) {
  const aufrufe = { entscheiden: [] as [string, boolean][], rest: [] as string[], seite: 0 };
  const api: PlanApi = {
    seite: async () => seiten[Math.min(aufrufe.seite++, seiten.length - 1)],
    entscheiden: async (id, u) => void aufrufe.entscheiden.push([id, u]),
    restVorschlagen: async (art) => {
      aufrufe.rest.push(art);
      return "V1";
    },
  };
  return { api, aufrufe };
}

async function zeige(api: PlanApi, frei?: Partial<FreiApi>) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  const bereit = { "F-T3": { muss: 41, bereit: 10, gesehen: 12, tage_bis: 47 } };
  await act(async () => root!.render(<PlanSeite faecher={FAECHER} fristen={FRISTEN} bereit={bereit} api={api} frei={frei as FreiApi} />));
}

async function klick(el: Element | undefined | null) {
  await act(async () => (el as HTMLElement).click());
}

describe("Plan helpers (0.8.20, S3)", () => {
  it("names weeks by where they stand from today", () => {
    expect(wochenName("2026-12-14", "2026-12-16")).toBe("Diese Woche");
    expect(wochenName("2026-12-07", "2026-12-16")).toBe("Letzte Woche");
    expect(wochenName("2026-12-21", "2026-12-16")).toBe("Nächste Woche");
    expect(wochenName("2027-01-04", "2026-12-16")).toBe("In 3 Wochen");
    expect(wochenName("2026-11-30", "2026-12-16")).toBe("Vor 2 Wochen");
  });

  it("lists half, travel and free days of a week; unlisted days are free", () => {
    expect(
      besondereTage({ ab: "2026-12-14", tage: { ...ganz(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17"]), "2026-12-18": "halb" }, faecher: [] }),
    ).toBe("halb: Fr 18. · frei: Sa 19., So 20.");
    expect(besondereTage({ ab: "2026-12-28", tage: { "2026-12-29": "reise" }, faecher: [] })).toContain("Reisetag: Di 29.");
  });

  it("says how full a week is in words, calmly", () => {
    expect(lageText(last("x", 3.5, 3.5, "voll"))).toBe("voll · 3,5 von 3,5");
    expect(lageText(last("x", 2.5, 3.5, "ueberbucht"))).toBe("1 Tag zu viel · 3,5 von 2,5");
    expect(lageText(last("x", 3, 2.5, "puffer"))).toBe("½ Tag Puffer · 2,5 von 3");
  });
});

describe("Seite Plan (0.8.20, S3)", () => {
  it("shows per subject what the plan aims at: exam, examiner and its share of the plan", async () => {
    const { api } = fakePlanApi([daten()]);
    await zeige(api);
    expect(wurzel.querySelector(".plan-warum h2")!.textContent).toBe("Semesterplan");
    const faecher = [...wurzel.querySelectorAll<HTMLElement>(".plan-fach")];
    expect(faecher.map((f) => f.querySelector("b")!.textContent)).toEqual(FAECHER.filter((f) => ["F-T3", "F-OP"].includes(f.id)).map((f) => f.kurz ?? f.titel));
    const t3 = faecher.find((f) => f.textContent!.includes("3 Posten"))!;
    expect(t3.textContent).toContain("3 Posten · 3,5 Lerntage");
    expect(t3.textContent).toContain("10 von 41 Themen allein gekonnt");
  });

  it("marks free days, deadlines and exams in the calendar (Testpunkt 11)", async () => {
    const { api } = fakePlanApi([daten()]);
    await zeige(api);
    const tag = (label: string) => wurzel.querySelector<HTMLElement>(`.plan-kalender [aria-label^="${label}"]`)!;
    expect(wurzel.querySelectorAll(".plan-monat").length).toBe(2);
    expect(tag("19. 12.").className).toContain("frei");
    expect(tag("18. 12.").className).toContain("halb");
    expect(tag("14. 12.").getAttribute("aria-label")).toContain("WSP-Vortrag");
    expect(tag("14. 12.").className).toContain("frist");
    expect(tag("16. 12.").className).toContain("heute");
    expect(tag("23. 12.").getAttribute("aria-label")).toContain("Check");
  });

  it("shows the reasons: what it rests on, the rules and what was left out", async () => {
    const { api } = fakePlanApi([daten()]);
    await zeige(api);
    const t = wurzel.textContent!;
    expect(t).toContain("Optik Stoff von Test 1");
    expect(t).toContain("pausiert");
    expect(t).toContain("7,5 Lerntage, 4,5 verplant: 3 Tage Puffer.");
    expect(t).toContain("Ein Lerntag sind 5 bis 6 Stunden.");
    expect(t).toContain("23. 12.: T3 Kapitel 1–5 einmal durch");
    expect(t).toContain("Fehlt etwas, geht es auf Kosten von T4.");
    expect(t).toContain("Wenn es eng wird, fällt in dieser Reihenfolge weg: T4 Stufe 3, T3 B-Teile");
  });

  it("shows a waiting proposal with before and after; Übernehmen takes it (Testpunkte 1, 12)", async () => {
    const { api, aufrufe } = fakePlanApi([daten({ vorschlaege: [VORSCHLAG], begruendung: { V1: [{ posten: "c", gruende: ["Prüfung in 5 T."] }] } }), daten()]);
    await zeige(api);
    expect(wurzel.textContent).toContain("Ein Vorschlag wartet");
    await klick(knopf("Ansehen"));
    const t = wurzel.textContent!;
    expect(t).toContain("Du fährst schon am Freitag, 18., heim.");
    expect(t).toContain("bisher");
    expect(t).toContain("1 Tag zu viel · 3,5 von 2,5");
    expect(t).toContain("Fr 18. 12.: halb → frei");
    expect(t).toContain("Blatt 4 · 4.2");
    expect(wurzel.querySelector(".plan-aenderungen .chip")?.textContent).toBe("Prüfung in 5 T.");
    expect(t).toContain("Fristen bleiben.");
    expect(t).toContain("Die erste Jännerwoche ist danach voll.");
    await klick(knopf("Übernehmen"));
    expect(aufrufe.entscheiden).toEqual([["V1", true]]);
    expect(wurzel.textContent).toContain("Plan geändert");
    expect(wurzel.textContent).not.toContain("Ein Vorschlag wartet");
  });

  it("lists the changes week by week in the order the reasons speak of (SZLP)", async () => {
    const neu = (id: string, woche: string) => ({ art: "hinzugefuegt" as const, woche, fach: "F-T3", posten: { id } });
    const vorschlag: PlanVorschlag = {
      ...VORSCHLAG,
      vergleich: {
        ...VORSCHLAG.vergleich,
        wochen: [],
        posten: [neu("d", "2027-01-04"), { ...neu("a", "2026-12-14"), art: "entfernt" }, neu("b", "2026-12-14"), neu("c", "2026-12-14")],
      },
    };
    const begruendung = { V1: [{ posten: "c", gruende: ["Grundlage zuerst"] }, { posten: "b", gruende: ["Wiederholung"] }, { posten: "d", gruende: [] }] };
    await zeige(fakePlanApi([daten({ vorschlaege: [vorschlag], begruendung })]).api);
    await klick(knopf("Ansehen"));
    const zeilen = [...wurzel.querySelectorAll(".plan-aenderungen li")].map((li) => li.textContent!);
    expect(zeilen.map((z) => ["Blatt 4 · 4.2", "Kapitel 2", "Kapitel 1", "Blatt 10"].findIndex((t) => z.includes(t)))).toEqual([0, 1, 2, 3]);
    expect(zeilen[0]).toContain("Grundlage zuerst");
    expect(zeilen[1]).toContain("Wiederholung");
  });

  it("Lassen leaves the plan as it is (Testpunkt 13)", async () => {
    const { api, aufrufe } = fakePlanApi([daten({ vorschlaege: [VORSCHLAG] }), daten()]);
    await zeige(api);
    await klick(knopf("Ansehen"));
    await klick(knopf("Lassen"));
    expect(aufrufe.entscheiden).toEqual([["V1", false]]);
    expect(wurzel.textContent).toContain("Nichts geändert");
  });

  it("sends what he writes to the tutor, shows the answer and reads the plan anew (Testpunkt 12)", async () => {
    const { api, aufrufe } = fakePlanApi([daten(), daten({ vorschlaege: [VORSCHLAG] })]);
    const frage = vi.fn(async (_f: string, _k: unknown, stueck: (t: string) => void) => {
      stueck("Ich schiebe zwei Themen.");
      return { text: "Ich schiebe zwei Themen.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
    });
    await zeige(api, { frage });
    await klick(knopf("Mit dem Tutor ändern"));
    expect(knopf("Übernehmen")!.disabled).toBe(true);
    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="plan-tutor-eingabe"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, "Ich fahre schon am Freitag, 18., heim.");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await klick(knopf("Senden"));
    expect(frage.mock.calls[0][0]).toBe("Ich fahre schon am Freitag, 18., heim.");
    expect(frage.mock.calls[0][1]).toMatchObject({ ansicht: "plan" });
    expect(wurzel.textContent).toContain("Ich schiebe zwei Themen.");
    expect(aufrufe.seite).toBe(2);
    expect(knopf("Übernehmen")!.disabled).toBe(false);
    // The bar has the microphone for dictation.
    expect(wurzel.querySelector(".plan-leiste button[aria-label*='iktat'], .plan-leiste .diktat-knopf")).not.toBeNull();
  });

  it("removes both the failed user and tutor bubbles on send error so retry does not duplicate messages (#2622)", async () => {
    const { api } = fakePlanApi([daten(), daten()]);
    const frage = vi
      .fn()
      .mockRejectedValueOnce(new Error("Netzwerkfehler"))
      .mockResolvedValueOnce({ text: "Klappt jetzt.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await zeige(api, { frage });
    await klick(knopf("Mit dem Tutor ändern"));
    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="plan-tutor-eingabe"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, "Bitte Woche schieben");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await klick(knopf("Senden"));
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Netzwerkfehler");
    expect(feld.value).toBe("Bitte Woche schieben");
    expect(wurzel.querySelectorAll(".plan-blase")).toHaveLength(0);

    await klick(knopf("Senden"));
    expect(wurzel.querySelectorAll(".plan-blase-ich")).toHaveLength(1);
    expect(wurzel.querySelectorAll(".plan-blase-er")).toHaveLength(1);
    expect(wurzel.textContent).toContain("Klappt jetzt.");
  });

  it("offers the rest of the week as a proposal, never drops it by itself (Testpunkt 14)", async () => {
    const rest = {
      woche: "2026-12-14",
      rest_lerntage: 0.5,
      faecher: [{ fach: "F-T3", offen_lerntage: 0.5, posten: [{ id: "c" }] }],
      empfehlung: "verschieben" as const,
      verschieben: {},
    };
    const { api, aufrufe } = fakePlanApi([daten({ rest }), daten({ vorschlaege: [VORSCHLAG] })]);
    await zeige(api);
    expect(wurzel.querySelector(".plan-rest")!.textContent).toContain("½ Tag offen");
    expect(knopf("Nach deiner Streichreihenfolge weglassen")).toBeUndefined();
    expect(wurzel.querySelector(".plan-kalender")!.innerHTML).not.toContain("rot");
    await klick(knopf("In die nächste Woche verschieben"));
    expect(aufrufe.rest).toEqual(["verschieben"]);
    expect(knopf("Übernehmen")).toBeDefined();
  });

  it("without a plan invites to plan with the tutor", async () => {
    const { api } = fakePlanApi([{ ...daten(), plan: null, auslastung: null, fortschritt: null }]);
    await zeige(api);
    expect(wurzel.textContent).toContain("Noch kein Plan");
    await klick(knopf("Mit dem Tutor planen"));
    expect(wurzel.querySelector('[data-testid="plan-tutor-eingabe"]')).not.toBeNull();
  });

  it("exposes shared date helpers datum, iso and month names for tag views (#2094)", () => {
    const d = datum("2026-01-05");
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(0);
    expect(d.getDate()).toBe(5);
    expect(iso(d)).toBe("2026-01-05");
    expect(MONATE).toHaveLength(12);
    expect(MONATE_EN).toHaveLength(12);
    expect(MONATE[0]).toBe("Jänner");
    expect(MONATE_EN[0]).toBe("January");
  });

  it("discards stale out-of-order api.seite responses on rapid reload (#2689)", async () => {
    let resolveAlt!: (v: PlanSeiteDaten) => void;
    let resolveNeu!: (v: PlanSeiteDaten) => void;
    const altApi: PlanApi = {
      seite: () => new Promise<PlanSeiteDaten>((r) => (resolveAlt = r)),
      entscheiden: async () => {},
      restVorschlagen: async () => "V1",
    };
    const neuApi: PlanApi = {
      seite: () => new Promise<PlanSeiteDaten>((r) => (resolveNeu = r)),
      entscheiden: async () => {},
      restVorschlagen: async () => "V1",
    };

    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanSeite faecher={FAECHER} fristen={FRISTEN} api={altApi} />));
    await act(async () => root!.render(<PlanSeite faecher={FAECHER} fristen={FRISTEN} api={neuApi} />));

    await act(async () => resolveNeu(daten({ plan: { ...daten().plan!, titel: "Neuer Plan" } })));
    expect(wurzel.querySelector(".plan-warum h2")?.textContent).toBe("Neuer Plan");

    await act(async () => resolveAlt(daten({ plan: { ...daten().plan!, titel: "Alter Plan" } })));
    expect(wurzel.querySelector(".plan-warum h2")?.textContent).toBe("Neuer Plan");
  });

  it("ignores pending api.seite resolution after unmount (#2689)", async () => {
    let resolveSeite!: (v: PlanSeiteDaten) => void;
    const api: PlanApi = {
      seite: () => new Promise<PlanSeiteDaten>((r) => (resolveSeite = r)),
      entscheiden: async () => {},
      restVorschlagen: async () => "V1",
    };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await zeige(api);
      act(() => root!.unmount());
      root = null;
      await act(async () => resolveSeite(daten()));
      expect(errSpy).not.toHaveBeenCalled();
    } finally {
      errSpy.mockRestore();
    }
  });

  it("dictates plan adjustments into PlanTutor without blocking keyboard input (#2786)", async () => {
    let sage = (_t: string) => {};
    const diktatApi: AufnahmeApi = {
      start: vi.fn(async () => {}),
      abbruch: vi.fn(async () => {}),
      stopp: vi.fn(() => new Promise<string>((res) => (sage = res))),
    };
    const aufnahme = neueAufnahme(diktatApi);
    const { api } = fakePlanApi([daten()]);
    const frage = vi.fn(async () => ({
      text: "Wird verschoben.",
      abgelehnt: false,
      kosten_usd: 0,
      warnungen: [],
      karten: [],
      vorhaben: [],
    }));
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);

    await act(async () =>
      root!.render(
        <PlanTutor
          seite={daten()}
          faecher={FAECHER}
          api={api}
          frei={{ frage } as unknown as FreiApi}
          aufnahme={aufnahme}
          onNeu={async () => {}}
          onZurueck={vi.fn()}
        />,
      ),
    );

    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="plan-tutor-eingabe"]')!;
    const mikro = wurzel.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!;
    expect(mikro.getAttribute("aria-label")).toBe("Diktieren (Alt+D)");
    expect(mikro.getAttribute("title")).toBe("Diktieren (Alt+D)");

    // Type first, then dictate appended text.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, "Freitag frei,");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
      feld.setSelectionRange(feld.value.length, feld.value.length);
    });

    await act(async () => mikro.click());
    expect(mikro.getAttribute("aria-pressed")).toBe("true");
    await act(async () => mikro.click());
    await act(async () => sage("bitte T3 schieben."));

    expect(feld.value).toBe("Freitag frei, bitte T3 schieben.");
    expect(feld.disabled).toBe(false);

    // Keyboard editing still works seamlessly after dictation.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(feld, `${feld.value} Danke`);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(feld.value).toBe("Freitag frei, bitte T3 schieben. Danke");

    await klick(knopf("Senden"));
    expect(frage).toHaveBeenCalledWith(
      "Freitag frei, bitte T3 schieben. Danke",
      expect.objectContaining({ ansicht: "plan" }),
      expect.any(Function),
    );
  });

  it("renders English copy and EN number formatting in PlanSeite and PlanTutor when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const { api } = fakePlanApi([daten()]);
      wurzel = document.createElement("div");
      document.body.appendChild(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root!.render(<PlanSeite faecher={FAECHER} fristen={[]} api={api} />),
      );
      expect(wurzel.textContent).toContain("What it's based on");
      expect(wurzel.textContent).toContain("Your rules");
      expect(wurzel.textContent).toContain("Intentionally left out");
      expect(wurzel.textContent).toContain("In plan");

      await act(async () =>
        root!.render(
          <PlanTutor
            seite={daten()}
            faecher={FAECHER}
            api={api}
            frei={{ frage: vi.fn() } as unknown as FreiApi}
            onNeu={async () => {}}
            onZurueck={vi.fn()}
          />,
        ),
      );
      expect(wurzel.textContent).toContain("← Back to plan");
      expect(wurzel.textContent).toContain("Plan with tutor");
      expect(wurzel.textContent).toContain("Keep as is");
      expect(wurzel.textContent).toContain("Apply");
    } finally {
      setzeAppSprache("de");
    }
  });
});
