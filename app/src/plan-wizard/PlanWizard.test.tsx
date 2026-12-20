// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile, TutorBrainUebersicht } from "../api";
import type { PlanSeiteDaten, PlanVorschlag } from "../tag/planApi";
import type { PlanWizardApi } from "./api";
import { ABGLEICH_KEY, PlanWizard } from "./PlanWizard";

const invokes = vi.hoisted(() => [] as [string, unknown][]);
// Steps 1, 3 and 4 reuse settings parts (time per day, source order, exam details) that call the shell directly.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: unknown) => {
    invokes.push([cmd, args]);
    if (cmd === "grenze_je_tag_lesen") return [120, null, null, null, null, 0, null];
    if (cmd === "quellen_rang") return { fach: "F-T3", hauptskriptum: null, hat_leseplan: false, quellen: ["skript.pdf"] };
  }),
}));

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  localStorage.clear();
  invokes.length = 0;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  wurzel?.remove();
});

const T3: FachZeile = { id: "F-T3", titel: "Theoretische Physik 3", kurz: "T3", datum: "2027-01-27", tage_bis: 12, themen: [], prio: "hoch" };
const OPTIK: FachZeile = { id: "F-OP", titel: "Optik", kurz: null, datum: null, tage_bis: null, themen: [], pausiert: true };

const VORSCHLAG: PlanVorschlag = {
  id: "V1",
  quelle: "tutor",
  grund: "Prüfung T3 rückt näher",
  bedacht: ["Blatt 3 jetzt, weil es auf Kapitel 2 aufbaut"],
  vergleich: {
    neu: false,
    wochen: [],
    posten: [{ art: "hinzugefuegt", woche: "2026-12-21", fach: "F-T3", posten: { id: "p1", text: "Blatt 3" } }],
  },
};

function seite(vorschlaege: PlanVorschlag[] = []): PlanSeiteDaten {
  return {
    tag: "2026-12-20",
    plan: { id: "P", titel: "Semesterplan", wochen: [{ ab: "2026-12-14", tage: {}, faecher: [{ fach: "F-T3", lerntage: 2 }] }] },
    auslastung: null,
    fortschritt: null,
    rest: null,
    vorschlaege,
    titel: {},
  };
}

function fake(start: { vorschlaege?: PlanVorschlag[]; rest?: PlanSeiteDaten["rest"] } = {}) {
  const log: string[] = [];
  let vorschlaege = start.vorschlaege ?? [];
  const brain: TutorBrainUebersicht = {
    haupt_brain: { begleitung_version: 1, begleitung_ueberschrieben: false, didaktik_module: [], skills_version: 1, modus_prompts: [] },
    nutzer_gedaechtnis: {
      profil_vorhanden: true,
      profil_vorschau: "Lernt am liebsten mit Skizzen.",
      globale_erfahrungen: [{ id: "E1", regel: "Kurze Schritte", grund: "zu lang", seit: "2026-12-20" }],
      cortex_erfahrungen: {},
      cortex_lernregeln: {
        T3: [
          { id: "R1", cortex: "T3", text: "Erst Skizze, dann Formel", seit: "2026-12-01" },
          { id: "R2", cortex: "T3", text: "Lernmodus: Mix", seit: "2026-12-20" },
          { id: "R3", cortex: "T3", text: "Lernmodus: Altklausuren", seit: "2026-12-20" },
        ],
      },
      max_regeln_je_bereich: 20,
    },
  };
  const api: PlanWizardApi = {
    faecher: async () => [T3, OPTIK],
    brain: async () => brain,
    plan: async () => ({ ...seite(vorschlaege), rest: start.rest ?? null }),
    regelSpeichern: async (cortex, text, quelle) => {
      log.push(`regel+ ${cortex} ${text} (${quelle})`);
      return { id: "R9", cortex, text, seit: "2026-12-20" };
    },
    regelEntfernen: async (id) => log.push(`regel- ${id}`),
    erfahrungZurueck: async (id) => log.push(`erfahrung- ${id}`),
    pauseSetzen: async (f, an) => void log.push(`pause ${f} ${an}`),
    prioSetzen: async (f, p) => void log.push(`prio ${f} ${p}`),
    lernmittel: async (f) =>
            f === "F-T3"
        ? [
            { datei: "skript.pdf", titel: "Skript", art: "datei", entscheidung: null, text: null },
            { datei: "blatt1.pdf", titel: "Blatt 1", art: "blatt", entscheidung: "nicht", text: null },
          ]
        : [],
    lernmittelSetzen: async (f, d, e) => void log.push(`lernmittel ${f} ${d} ${e}`),
    tutorFragen: async (text) => {
      log.push(`tutor ${text}`);
      vorschlaege = [VORSCHLAG];
      return "Ich habe einen Vorschlag hinterlegt.";
    },
    restVorschlagen: async () => {
      vorschlaege = [{ ...VORSCHLAG, id: "V2", quelle: "app" }];
      return "V2";
    },
    entscheiden: async (id, ja) => void log.push(`entscheiden ${id} ${ja}`),
  };
  return { api, log };
}

const knopf = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);
const klick = async (text: string) => {
  const b = knopf(text);
  if (!b) throw new Error(`no button ${text}: ${document.body.textContent}`);
  await act(async () => b.click());
};
const titel = () => document.querySelector("[data-testid='plan-wizard'] h2")?.textContent;
async function waehle(el: HTMLSelectElement | HTMLInputElement, wert: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!;
    setter.call(el, wert);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  });
}

async function oeffne(api: PlanWizardApi, onSchliessen = () => {}) {
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  await act(async () => root!.render(<PlanWizard api={api} onSchliessen={onSchliessen} />));
}

describe("PlanWizard", () => {
  it("starts with the choice and walks five steps with back, next and skip", async () => {
    const { api } = fake();
    await oeffne(api);
    expect(knopf("Alles neu planen")).toBeTruthy();
    await klick("Bestehenden Stand updaten");
    expect(titel()).toContain("Was weiß Brainfog über mich?");
    expect(document.body.textContent).toContain("Schritt 1 von 5");
    await klick("Weiter");
    expect(titel()).toContain("Cortices & Fächer");
    await klick("Zurück");
    expect(titel()).toContain("Was weiß Brainfog über mich?");
    await klick("Überspringen");
    await klick("Überspringen");
    await klick("Überspringen");
    expect(titel()).toContain("Lernmodus & Prüfungswissen");
    await klick("Weiter");
    expect(titel()).toContain("Plan-Vorschau");
  });

  it("step 1 shows profile, rules, memory and time budget and deletes and adds rules", async () => {
    const { api, log } = fake();
    await oeffne(api);
    await klick("Alles neu planen");
    const text = document.body.textContent!;
    expect(text).toContain("Lernt am liebsten mit Skizzen.");
    expect(text).toContain("Erst Skizze, dann Formel");
    expect(text).toContain("Kurze Schritte");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Lernzeit am Montag in Minuten']")!.value).toBe("120");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Lernzeit am Samstag in Minuten']")!.value).toBe("0");
    await act(async () => document.querySelector<HTMLButtonElement>("[aria-label='Lernregel „Erst Skizze, dann Formel“ löschen']")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>("[aria-label='Erinnerung „Kurze Schritte“ löschen']")!.click());
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Neue Lernregel für T3']")!;
    await waehle(feld, "Beispiele vor Theorie");
    await klick("Regel merken");
    expect(log).toEqual(["regel- R1", "erfahrung- E1", "regel+ T3 Beispiele vor Theorie (Plan-Assistent)"]);
  });

  it("update mode marks what is new since the last check and prefills the week budget", async () => {
    // R3 and E1 came today, after the check: only the IDs tell, `seit` is a bare date.
    localStorage.setItem(ABGLEICH_KEY, JSON.stringify(["R1", "R2"]));
    const { api } = fake({ vorschlaege: [VORSCHLAG] });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    const neu = document.querySelector("[data-testid='plan-wizard-neu']")!.textContent!;
    expect(neu).toContain("1 neue Lernregel");
    expect(neu).toContain("1 neue Erinnerung");
    expect(neu).toContain("1 offener Plan-Vorschlag");
    await klick("Weiter");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!.value).toBe("2");
  });

  it("new mode starts with an empty budget", async () => {
    const { api } = fake();
    await oeffne(api);
    await klick("Alles neu planen");
    expect(document.querySelector("[data-testid='plan-wizard-neu']")).toBeNull();
    await klick("Weiter");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!.value).toBe("");
  });

  it("step 2 and 3 set pause, priority and source priority over existing commands", async () => {
    const { api, log } = fake();
    await oeffne(api);
    await klick("Alles neu planen");
    await klick("Weiter");
    expect(document.body.textContent).toContain("pausiert");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-pause-F-OP'] button")!.click());
    await waehle(document.querySelector<HTMLSelectElement>("[aria-label='Priorität T3']")!, "niedrig");
    await klick("Weiter");
    expect(titel()).toContain("Quellen & Prio 1");
    expect(document.querySelector("[data-testid='quellen-priorisierung']")!.textContent).toContain("Prio 1");
    await waehle(document.querySelector<HTMLSelectElement>("[aria-label='Skript']")!, "durcharbeiten");
    expect(log).toEqual(["pause F-OP false", "prio F-T3 niedrig", "lernmittel F-T3 skript.pdf durcharbeiten"]);
  });

  it("step 4 sets the learning mode and examiner focus as rules and shows the exam details", async () => {
    const { api, log } = fake();
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    for (let i = 0; i < 3; i++) await klick("Weiter");
    expect(knopf("Altklausuren")!.getAttribute("aria-pressed")).toBe("true");
    await klick("Übungen");
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Prüfer-Schwerpunkt T3']")!;
    await waehle(feld, "Fourier-Optik");
    await klick("Schwerpunkt merken");
    expect(log).toEqual(["regel- R2", "regel- R3", "regel+ T3 Lernmodus: Übungen (Plan-Assistent)", "regel+ T3 Prüfer-Schwerpunkt: Fourier-Optik (Plan-Assistent)"]);
    expect(document.body.textContent).toContain("Prüfungstermin");
    await waehle(document.querySelector<HTMLSelectElement>("[aria-label='Form der Prüfung']")!, "muendlich");
    expect(invokes.some(([c]) => c === "form_setzen")).toBe(true);
  });

  it("step 5 gets a proposal with reasons and writes only on Plan übernehmen", async () => {
    const { api, log } = fake();
    const zu = vi.fn();
    await oeffne(api, zu);
    await klick("Alles neu planen");
    for (let i = 0; i < 4; i++) await klick("Weiter");
    expect(knopf("Plan übernehmen")!.disabled).toBe(true);
    await klick("Vorschlag holen");
    expect(log.at(-1)).toContain("ganz neuen Plan");
    // Step 3 was skipped: the sources are read now and go along with the rules.
    expect(log.at(-1)).toContain("Regeln: Erst Skizze, dann Formel");
    expect(log.at(-1)).toContain("Ignorieren: Blatt 1");
    const text = document.body.textContent!;
    expect(text).toContain("Blatt 3");
    expect(text).toContain("Prüfung in 12 Tagen · Priorität hoch · Lernmodus Altklausuren");
    expect(text).toContain("Blatt 3 jetzt, weil es auf Kapitel 2 aufbaut");
    expect(log.some((l) => l.startsWith("entscheiden"))).toBe(false);
    await klick("Plan übernehmen");
    expect(log.at(-1)).toBe("entscheiden V1 true");
    expect(JSON.parse(localStorage.getItem(ABGLEICH_KEY)!)).toEqual(["R1", "R2", "R3", "E1"]);
    expect(zu).toHaveBeenCalled();
  });

  it("update mode offers moving the rest only when there is a rest proposal", async () => {
    const { api } = fake();
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    for (let i = 0; i < 4; i++) await klick("Weiter");
    expect(knopf("Rest der Woche verschieben")).toBeUndefined();
  });

  it("update mode can move the rest of the week without AI", async () => {
    const { api, log } = fake({ rest: { woche: "2026-12-14", rest_lerntage: 1, faecher: [], empfehlung: "verschieben", verschieben: {} } });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    for (let i = 0; i < 4; i++) await klick("Weiter");
    await klick("Rest der Woche verschieben");
    expect(document.body.textContent).toContain("Vorschlag der App");
    await klick("Plan übernehmen");
    expect(log.at(-1)).toBe("entscheiden V2 true");
  });
});
