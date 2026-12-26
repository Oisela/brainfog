// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile, TutorBrainUebersicht } from "../api";
import type { Entscheidung } from "../cortex/fachApi";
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

function fake(
  start: {
    vorschlaege?: PlanVorschlag[];
    rest?: PlanSeiteDaten["rest"];
    tutorAntwort?: string;
    tutorBeratenFehler?: string;
    lernmittelFehler?: string;
    aenderungen?: Awaited<ReturnType<PlanWizardApi["aenderungen"]>>;
  } = {},
) {
  const log: string[] = [];
  let vorschlaege = start.vorschlaege ?? [];
  let aenderungenStand = start.aenderungen ?? {
    hinweis: false,
    gruende: [],
    schritte: [],
    letzter_abgleich: null,
    snooze_bis: null,
    gesnoozt: false,
  };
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
    pruefungsdatumSetzen: async (f, d) => void log.push(`datum ${f} ${d}`),
    lernmittel: async (f) =>
      f === "F-T3"
        ? [
            { datei: "skript.pdf", titel: "Skript", art: "datei", entscheidung: null, text: null },
            { datei: "blatt1.pdf", titel: "Blatt 1", art: "blatt", entscheidung: "nicht", text: null },
          ]
        : [],
    lernmittelSetzen: async (f, d, e) => {
      if (start.lernmittelFehler) throw new Error(start.lernmittelFehler);
      log.push(`lernmittel ${f} ${d} ${e}`);
    },
    tutorFragen: async (text) => {
      log.push(`tutor ${text}`);
      vorschlaege = [VORSCHLAG];
      return "Ich habe einen Vorschlag hinterlegt.";
    },
    tutorBeraten: async (text) => {
      log.push(`beraten ${text}`);
      if (start.tutorBeratenFehler) throw new Error(start.tutorBeratenFehler);
      return start.tutorAntwort ?? "Verstanden.";
    },
    restVorschlagen: async () => {
      vorschlaege = [{ ...VORSCHLAG, id: "V2", quelle: "app" }];
      return "V2";
    },
    entscheiden: async (id, ja) => void log.push(`entscheiden ${id} ${ja}`),
    aenderungen: async () => structuredClone(aenderungenStand),
    snoozeSetzen: async (tage) => {
      log.push(`snooze ${tage}`);
      aenderungenStand = { ...aenderungenStand, gesnoozt: tage !== null, snooze_bis: tage === null ? null : "2026-12-27", hinweis: tage === null && aenderungenStand.gruende.length > 0 };
    },
    aufgabenSuchen: async (fach, begriff) => {
      log.push(`aufgaben ${fach} ${begriff}`);
      return begriff.toLowerCase().includes("interferenz")
        ? [
            {
              quelle: "Optik/Blatt2.pdf",
              art: "uebungsblatt",
              aufgabe: { nr: "3", seite: 2, titel: "Doppelspalt", themen: ["Interferenz"] },
            },
          ]
        : [];
    },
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
  it("keeps both dialog widths clear of the floating feedback button (#2861)", () => {
    const css = readFileSync("src/plan-wizard/plan-wizard.css", "utf8");
    for (const [selektor, breite] of [[".dialog.plan-wizard", 760], [".dialog.plan-wizard.mit-tutor", 1060]] as const) {
      const regel = css.split(`\n${selektor} {`)[1].split("}")[0];
      const wert = `min(${breite}px, calc(100vw - 2 * (var(--s4) + var(--knopf-h) + var(--s2))));`;
      expect(regel).toContain(`\n  width: ${wert}`);
      expect(regel).toContain(`\n  max-width: ${wert}`);
    }
  });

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

  describe("source priority in step 3 while the shell takes its time", () => {
    const skript = () => document.querySelector<HTMLSelectElement>("[aria-label='Skript']")!;

    /** Step 3 over a store that `lernmittelSetzen` changes only once `fertig` is called. */
    async function schrittDrei() {
      const { api } = fake();
      const datei = { datei: "skript.pdf", titel: "Skript", art: "datei" as const, text: null };
      let gespeichert: Entscheidung | null = null;
      let fertig!: () => void;
      let scheitern!: (e: Error) => void;
      api.lernmittel = vi.fn(async () => [{ ...datei, entscheidung: gespeichert }]);
      api.lernmittelSetzen = async (_f, _d, wert) => {
        await new Promise<void>((ja, nein) => {
          fertig = ja;
          scheitern = nein;
        });
        gespeichert = wert;
      };
      await oeffne(api);
      await klick("Alles neu planen");
      await klick("Weiter");
      await klick("Weiter");
      return { api, datei, fertig: () => act(async () => fertig()), scheitern: (e: Error) => act(async () => scheitern(e)) };
    }

    it.each(["durcharbeiten", "nachschlagen", "nicht"])("keeps %s after saving and after coming back to the step", async (wert) => {
      const { api, fertig } = await schrittDrei();
      await waehle(skript(), wert);
      expect(skript().disabled).toBe(true);
      await fertig();
      expect(skript().disabled).toBe(false);
      expect(skript().value).toBe(wert);

      await klick("Zurück");
      await klick("Weiter");
      expect(api.lernmittel).toHaveBeenCalledTimes(2);
      expect(skript().value).toBe(wert);
    });

    it("shows the error and the stored value when saving fails", async () => {
      const { fertig, scheitern } = await schrittDrei();
      await waehle(skript(), "nachschlagen");
      await fertig();
      await waehle(skript(), "durcharbeiten");
      await scheitern(new Error("Platte voll"));
      expect(document.querySelector("[role='alert']")!.textContent).toContain("Platte voll");
      expect(skript().value).toBe("nachschlagen");
      expect(skript().disabled).toBe(false);
    });

    it("is not overwritten by a read that began before the choice was stored", async () => {
      const { api, datei, fertig } = await schrittDrei();
      let alterStand!: () => void;
      api.lernmittel = () => new Promise((r) => (alterStand = () => r([{ ...datei, entscheidung: null }])));
      await klick("Tutor-Begleitung");
      await waehle(skript(), "durcharbeiten");
      await fertig();
      await act(async () => alterStand());
      expect(skript().value).toBe("durcharbeiten");
    });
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

  it("shows the blocks in learning order, each with its reasons", async () => {
    const { api } = fake();
    const block = (id: string, text: string, woche = "2026-12-21") => ({ art: "hinzugefuegt" as const, woche, fach: "F-T3", posten: { id, text } });
    const posten = [block("p3", "Später", "2026-12-28"), { ...block("p0", "Altlast"), art: "entfernt" as const }, block("p1", "Blatt 3"), block("p2", "Kapitel 2")];
    api.plan = async () => ({
      ...seite([{ ...VORSCHLAG, vergleich: { ...VORSCHLAG.vergleich, posten } }]),
      begruendung: {
        V1: [
          { posten: "p2", gruende: ["Prüfung in 12 T.", "Grundlage zuerst"] },
          { posten: "p1", gruende: ["Wiederholung"] },
          { posten: "p3", gruende: [] },
        ],
      },
    });
    await oeffne(api);
    await klick("Alles neu planen");
    for (let i = 0; i < 4; i++) await klick("Weiter");
    const bloecke = [...document.querySelectorAll(".plan-wizard-block")];
    expect(bloecke.map((b) => ["Kapitel 2", "Blatt 3", "Altlast", "Später"].find((t) => b.textContent!.includes(t)))).toEqual(["Kapitel 2", "Blatt 3", "Altlast", "Später"]);
    expect(bloecke.map((b) => [...b.querySelectorAll(".chip")].map((c) => c.textContent))).toEqual([["Prüfung in 12 T.", "Grundlage zuerst"], ["Wiederholung"], [], []]);
    // The chip names the exam, so the line below does not say it again.
    expect(bloecke[0].textContent).toContain("Wieso: Priorität hoch");
    expect(bloecke[1].textContent).toContain("Wieso: Prüfung in 12 Tagen");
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

  it("tutor sidebar proposes structured diffs and never overwrites silently", async () => {
    const antwort = [
      "Klar, ich schlage die neue Termin- und Prio-Wahl vor.",
      "```wizard-vorschlag",
      JSON.stringify([
        { art: "datum", fachId: "F-T3", nachher: "2027-02-15" },
        { art: "quelle", fachId: "F-T3", datei: "skript.pdf", nachher: "durcharbeiten" },
      ]),
      "```",
    ].join("\n");
    const { api, log } = fake({ tutorAntwort: antwort });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    await klick("Tutor-Begleitung");
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Nachricht an Tutor-Begleitung']")!;
    await waehle(feld, "Prüfung T3 verschoben und Skript Prio 1");
    await klick("Fragen");

    // Nothing was written before explicit confirmation.
    expect(log.some((l) => l.startsWith("datum") || l.startsWith("lernmittel"))).toBe(false);
    const vorschlaege = [...document.querySelectorAll("[data-testid='plan-wizard-diff']")];
    expect(vorschlaege).toHaveLength(2);
    expect(vorschlaege[0].textContent).toContain("2027-01-27");
    expect(vorschlaege[0].textContent).toContain("2027-02-15");
    expect(vorschlaege[1].textContent).toContain("noch offen");
    expect(vorschlaege[1].textContent).toContain("Prio 1");

    // Dismissing the first proposal writes nothing.
    await act(async () => vorschlaege[0].querySelector<HTMLButtonElement>("button.verweis")!.click());
    expect(log.some((l) => l.startsWith("datum"))).toBe(false);

    // One-click apply executes only the remaining proposal.
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-diff'] button.diff-uebernehmen")!.click());
    expect(log).toContain("lernmittel F-T3 skript.pdf durcharbeiten");
    expect(document.querySelectorAll("[data-testid='plan-wizard-diff']")).toHaveLength(0);
    // Sidebar uses the tool-less beraten command, never the free tutor command.
    expect(log.some((l) => l.startsWith("beraten "))).toBe(true);
    expect(log.some((l) => l.startsWith("tutor "))).toBe(false);
  });

  it("does not run local fallback matcher when the tutor replied without a JSON block", async () => {
    const { api, log } = fake({ tutorAntwort: "Soll ich T3 oder OP pausieren?" });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    await klick("Tutor-Begleitung");
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Nachricht an Tutor-Begleitung']")!;
    await waehle(feld, "OP pausieren");
    await klick("Fragen");
    expect(document.querySelectorAll("[data-testid='plan-wizard-diff']")).toHaveLength(0);
    expect(document.body.textContent).toContain("Soll ich T3 oder OP pausieren?");
    expect(log.some((l) => l.startsWith("pause "))).toBe(false);
  });

  it("falls back to local matcher only when the tutor call fails", async () => {
    const { api } = fake({ tutorBeratenFehler: "offline" });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    await klick("Tutor-Begleitung");
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Nachricht an Tutor-Begleitung']")!;
    await waehle(feld, "T3 Priorität niedrig");
    await klick("Fragen");
    const diffs = document.querySelectorAll("[data-testid='plan-wizard-diff']");
    expect(diffs).toHaveLength(1);
    expect(diffs[0].textContent).toContain("niedrig");
  });

  it("removes already applied proposals immediately when Alle übernehmen fails partway through", async () => {
    const antwort = [
      "Zwei Änderungen.",
      "```wizard-vorschlag",
      JSON.stringify([
        { art: "regel", cortex: "T3", text: "Erst rechnen" },
        { art: "quelle", fachId: "F-T3", datei: "skript.pdf", nachher: "durcharbeiten" },
      ]),
      "```",
    ].join("\n");
    const { api, log } = fake({ tutorAntwort: antwort, lernmittelFehler: "Platte voll" });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    await klick("Tutor-Begleitung");
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Nachricht an Tutor-Begleitung']")!;
    await waehle(feld, "Regel und Skript");
    await klick("Fragen");
    expect(document.querySelectorAll("[data-testid='plan-wizard-diff']")).toHaveLength(2);
    await klick("Alle übernehmen");
    expect(log).toContain("regel+ T3 Erst rechnen (Plan-Assistent)");
    // First proposal is gone; only the failing second proposal stays visible.
    const rest = document.querySelectorAll("[data-testid='plan-wizard-diff']");
    expect(rest).toHaveLength(1);
    expect(rest[0].textContent).toContain("Skript");
    expect(document.body.textContent).toContain("Platte voll");
  });

  it("opens directly on changed steps in update mode and resets snooze cleanly", async () => {
    const { api, log } = fake({
      aenderungen: {
        hinweis: false,
        gruende: [{ art: "neue_quellen", schritt: 2, fach: "F-T3", titel: "1 neue Quelle in T3" }],
        schritte: [2],
        letzter_abgleich: "2026-12-01",
        snooze_bis: "2026-12-27",
        gesnoozt: true,
      },
    });
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(<PlanWizard api={api} startModus="update" startSchritt={2} geaenderteSchritte={[2]} onSchliessen={() => {}} />),
    );
    expect(titel()).toContain("Quellen & Prio 1");
    expect(document.querySelector("[data-testid='plan-wizard-geaendert-2']")).not.toBeNull();
    // Jump back to Step 1 and reset the active snooze.
    await klick("Zurück");
    await klick("Zurück");
    expect(document.body.textContent).toContain("2026-12-27");
    await klick("Wieder anzeigen");
    expect(log).toContain("snooze null");
  });

  it("#2715: groups the lists, folds all but the first group and filters by subject or text", async () => {
    const { api } = fake();
    await oeffne(api);
    await klick("Alles neu planen");
    const filter = () => document.querySelector<HTMLInputElement>("[aria-label='Liste filtern']")!;
    const gruppen = () =>
      [...document.querySelectorAll<HTMLDetailsElement>(".plan-wizard-gruppe")].map((d) => [d.querySelector("summary")!.textContent, d.open]);
    expect(gruppen()).toEqual([["Lernprofil", false], ["T3 · 3", true], ["Allgemein · 1", true]]);
    await waehle(filter(), "skizze");
    expect(gruppen()).toEqual([["T3 · 1", true]]);
    expect(document.body.textContent).toContain("Nichts passt zu „skizze“.");

    // The next step starts unfiltered; a match in a folded group opens it.
    await klick("Weiter");
    expect(filter().value).toBe("");
    expect(gruppen()).toEqual([["Aktiv · 1", true], ["Pausiert · 1", false]]);
    await waehle(filter(), "optik");
    expect(gruppen()).toEqual([["Pausiert · 1", true]]);

    await klick("Weiter");
    expect(gruppen()).toEqual([["T3 · 2", true]]);
    await waehle(filter(), "blatt");
    expect(gruppen()).toEqual([["T3 · 1", true]]);
    expect(document.querySelector("[aria-label='Skript']")).toBeNull();
    await waehle(filter(), "gibt es nicht");
    expect(gruppen()).toEqual([]);
    expect(document.body.textContent).toContain("Nichts passt");

    await klick("Weiter");
    await klick("Weiter");
    await klick("Vorschlag holen");
    expect(gruppen()).toHaveLength(1);
    expect(gruppen()[0][1]).toBe(true);
    await waehle(filter(), "blatt 9");
    expect(gruppen()).toEqual([]);
  });

  it("filters subjects and sources ignoring umlauts, ß and ae/oe/ue digraphs", async () => {
    const { api } = fake();
    api.faecher = async () => [
      { ...T3, id: "F-W", kurz: "WL", titel: "Wärmelehre" },
      { ...OPTIK, id: "F-G", kurz: "GR", titel: "Größenordnung" },
    ];
    api.lernmittel = async (f) =>
      f === "F-W"
        ? [
            { datei: "uebung1.pdf", titel: "Übungsblatt 1", art: "blatt", entscheidung: null, text: null },
            { datei: "groesse.pdf", titel: "Größentabelle", art: "datei", entscheidung: null, text: null },
          ]
        : [];
    await oeffne(api);
    await klick("Alles neu planen");
    await klick("Weiter");
    const filter = () => document.querySelector<HTMLInputElement>("[aria-label='Liste filtern']")!;
    const gruppen = () =>
      [...document.querySelectorAll<HTMLDetailsElement>(".plan-wizard-gruppe")].map((d) => [d.querySelector("summary")!.textContent, d.open]);

    await waehle(filter(), "warme");
    expect(gruppen()).toEqual([["Aktiv · 1", true]]);
    await waehle(filter(), "groesse");
    expect(gruppen()).toEqual([["Pausiert · 1", true]]);

    await klick("Weiter");
    await waehle(filter(), "uebung");
    expect(gruppen()).toEqual([["WL · 1", true]]);
    await waehle(filter(), "grosse");
    expect(gruppen()).toEqual([["WL · 1", true]]);
  });

  it("clears the filter on Escape without closing the dialog, and closes on Escape when empty", async () => {
    const { api } = fake();
    const geschlossen = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} onSchliessen={geschlossen} />));
    await klick("Alles neu planen");

    const feld = document.querySelector<HTMLInputElement>("[aria-label='Liste filtern']")!;
    await waehle(feld, "skizze");
    expect(feld.value).toBe("skizze");

    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(feld.value).toBe("");
    expect(geschlossen).not.toHaveBeenCalled();

    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(geschlossen).toHaveBeenCalledTimes(1);
  });

  it("searches cached tasks in step 4 without scanning PDFs", async () => {
    const { api, log } = fake();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(<PlanWizard api={api} startModus="update" startSchritt={3} onSchliessen={() => {}} />),
    );
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Aufgaben suchen T3']")!;
    await waehle(feld, "Interferenz");
    await klick("Aufgaben suchen");
    expect(log).toContain("aufgaben F-T3 Interferenz");
    const treffer = document.querySelector("[data-testid='aufgaben-treffer-F-T3']");
    expect(treffer?.textContent).toContain("Aufgabe 3");
    expect(treffer?.textContent).toContain("Doppelspalt");
    expect(treffer?.textContent).toContain("Optik/Blatt2.pdf, S. 2");
  });

  it("blocks double-submit on Plan übernehmen, locks navigation while busy, and resets after error", async () => {
    const { api } = fake({ vorschlaege: [VORSCHLAG] });
    let rejectEntscheiden!: (err: unknown) => void;
    const entscheidenMock = vi.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectEntscheiden = reject;
        }),
    );
    api.entscheiden = entscheidenMock;
    const zu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={4} onSchliessen={zu} />));

    const uebernehmenBtn = knopf("Plan übernehmen")!;
    await act(async () => {
      uebernehmenBtn.click();
      uebernehmenBtn.click();
    });
    expect(entscheidenMock).toHaveBeenCalledTimes(1);
    expect(knopf("Plan übernehmen")!.disabled).toBe(true);
    expect(knopf("Zurück")!.disabled).toBe(true);

    // Escape minimizes instead of closing or trapping the user while a write is in flight.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(zu).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>("[data-testid='dialog-schleier']")?.hidden).toBe(true);
    expect(document.querySelector("[data-testid='plan-wizard-chip']")?.textContent).toContain("Plan-Assistent denkt");

    await act(async () => {
      rejectEntscheiden(new Error("Speichern fehlgeschlagen"));
    });
    expect(document.querySelector("[data-testid='plan-wizard-chip']")?.textContent).toContain("Fehler");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")!.click());
    expect(document.querySelector<HTMLElement>("[data-testid='dialog-schleier']")?.hidden).toBe(false);
    const alert = document.querySelector("[data-testid='plan-wizard'] [role='alert']");
    expect(alert?.textContent).toContain("Speichern fehlgeschlagen");
    expect(knopf("Plan übernehmen")!.disabled).toBe(false);
    expect(knopf("Zurück")!.disabled).toBe(false);
  });

  it("ignores stale out-of-order task search responses", async () => {
    const { api } = fake();
    type Treffer = Awaited<ReturnType<PlanWizardApi["aufgabenSuchen"]>>;
    let resolveAlt!: (v: Treffer) => void;
    let resolveNeu!: (v: Treffer) => void;
    api.aufgabenSuchen = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Treffer>((r) => (resolveAlt = r)))
      .mockImplementationOnce(() => new Promise<Treffer>((r) => (resolveNeu = r)));

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={3} onSchliessen={() => {}} />));

    const feld = document.querySelector<HTMLInputElement>("[aria-label='Aufgaben suchen T3']")!;
    const form = feld.closest("form")!;
    await waehle(feld, "Alt");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await waehle(feld, "Neu");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    await act(async () => {
      resolveNeu([{ quelle: "Neu.pdf", art: "uebungsblatt", aufgabe: { nr: "9", seite: 4, titel: "Aktuell" } }]);
    });
    await act(async () => {
      resolveAlt([{ quelle: "Alt.pdf", art: "uebungsblatt", aufgabe: { nr: "1", seite: 1, titel: "Veraltet" } }]);
    });
    const treffer = document.querySelector("[data-testid='aufgaben-treffer-F-T3']");
    expect(treffer?.textContent).toContain("Aktuell");
    expect(treffer?.textContent).not.toContain("Veraltet");
  });

  it("ignores Escape during IME composition and cleans up pending loads on unmount", async () => {
    const { api } = fake();
    const zu = vi.fn();
    await oeffne(api, zu);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
    });
    expect(zu).not.toHaveBeenCalled();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 229, bubbles: true, cancelable: true }));
    });
    expect(zu).not.toHaveBeenCalled();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: false, bubbles: true, cancelable: true }));
    });
    expect(zu).toHaveBeenCalledWith(false);

    // Unmount while initial faecher() is still pending must not throw on late resolve.
    let resolveFaecher!: (v: FachZeile[]) => void;
    const { api: api2 } = fake();
    api2.faecher = vi.fn(() => new Promise<FachZeile[]>((r) => (resolveFaecher = r)));
    await act(async () => root!.unmount());
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api2} onSchliessen={() => {}} />));
    await act(async () => root!.unmount());
    root = null;
    await act(async () => {
      resolveFaecher([T3]);
    });
  });

  it("shows step progress bar with aria-current, lets completed steps jump back without losing input, and locks future steps", async () => {
    const { api } = fake();
    await oeffne(api);
    await klick("Alles neu planen");

    const schrittKnopf = (i: number) => document.querySelector<HTMLButtonElement>(`[data-testid='plan-wizard-schritt-${i}']`);
    expect(document.body.textContent).toContain("Schritt 1 von 5");
    expect(document.querySelectorAll("[data-testid^='plan-wizard-schritt-']")).toHaveLength(5);
    expect(schrittKnopf(0)!.getAttribute("aria-current")).toBe("step");
    expect(schrittKnopf(0)!.disabled).toBe(false);
    for (const i of [1, 2, 3, 4]) {
      expect(schrittKnopf(i)!.getAttribute("aria-current")).toBeNull();
      expect(schrittKnopf(i)!.disabled).toBe(true);
    }

    // Enter unsaved input in step 1, advance to step 2, enter budget, advance to step 3.
    await waehle(document.querySelector<HTMLInputElement>("[aria-label='Neue Lernregel für T3']")!, "Erst Skizze");
    await klick("Weiter");
    await waehle(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!, "3");
    await klick("Weiter");

    expect(document.body.textContent).toContain("Schritt 3 von 5");
    expect(schrittKnopf(2)!.getAttribute("aria-current")).toBe("step");
    expect(schrittKnopf(0)!.disabled).toBe(false);
    expect(schrittKnopf(1)!.disabled).toBe(false);
    expect(schrittKnopf(3)!.disabled).toBe(true);
    expect(schrittKnopf(4)!.disabled).toBe(true);

    // Clicking a completed earlier step jumps directly back and keeps entered values.
    await act(async () => schrittKnopf(0)!.click());
    expect(titel()).toContain("Was weiß Brainfog über mich?");
    expect(document.body.textContent).toContain("Schritt 1 von 5");
    expect(schrittKnopf(0)!.getAttribute("aria-current")).toBe("step");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Neue Lernregel für T3']")!.value).toBe("Erst Skizze");

    // Already visited step 2 stays reachable and keeps its budget; unvisited step 4 stays locked.
    expect(schrittKnopf(1)!.disabled).toBe(false);
    expect(schrittKnopf(3)!.disabled).toBe(true);
    await act(async () => schrittKnopf(1)!.click());
    expect(titel()).toContain("Cortices & Fächer");
    expect(document.body.textContent).toContain("Schritt 2 von 5");
    expect(schrittKnopf(1)!.getAttribute("aria-current")).toBe("step");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!.value).toBe("3");
  });

  it("disables all step progress buttons while an action is running", async () => {
    const { api } = fake({ vorschlaege: [VORSCHLAG] });
    let resolveEntscheiden!: () => void;
    api.entscheiden = vi.fn(() => new Promise<void>((r) => (resolveEntscheiden = r)));
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={4} onSchliessen={() => {}} />));

    const schritte = () => [...document.querySelectorAll<HTMLButtonElement>("[data-testid^='plan-wizard-schritt-']")];
    expect(schritte()).toHaveLength(5);
    expect(schritte()[0].disabled).toBe(false);

    await act(async () => knopf("Plan übernehmen")!.click());
    expect(schritte().every((b) => b.disabled)).toBe(true);

    await act(async () => resolveEntscheiden());
  });

  it("lets the user minimize while Vorschlag holen is running, keeps the request alive, and restores the finished proposal (#2996)", async () => {
    const { api } = fake();
    let resolveVorschlag!: (antwort: string) => void;
    let fertigeVorschlaege: PlanVorschlag[] = [];
    api.plan = async () => seite(fertigeVorschlaege);
    api.tutorFragen = vi.fn(
      () =>
        new Promise<string>((r) => {
          resolveVorschlag = (antwort) => {
            fertigeVorschlaege = [VORSCHLAG];
            r(antwort);
          };
        }),
    );
    const zu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="neu" startSchritt={4} onSchliessen={zu} />));

    await act(async () => knopf("Vorschlag holen")!.click());
    const minKnopf = document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-minimieren']");
    expect(minKnopf).not.toBeNull();
    expect(minKnopf!.disabled).toBe(false);

    // Clicking Minimieren hides the blocking modal veil without closing or cancelling the request.
    await act(async () => minKnopf!.click());
    expect(zu).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLElement>("[data-testid='dialog-schleier']")?.hidden).toBe(true);
    const chip = document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']");
    expect(chip).not.toBeNull();
    expect(chip!.dataset.stand).toBe("laeuft");
    expect(chip!.textContent).toContain("Plan-Assistent denkt");

    // Background request resolves while minimized -> chip switches to ready state.
    await act(async () => resolveVorschlag("Vorschlag erstellt."));
    expect(document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")?.dataset.stand).toBe("bereit");
    expect(document.querySelector("[data-testid='plan-wizard-chip']")?.textContent).toContain("Plan-Vorschlag bereit");

    // Clicking the floating chip restores the dialog with the completed proposal intact.
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")!.click());
    expect(document.querySelector("[data-testid='plan-wizard-chip']")).toBeNull();
    expect(document.querySelector<HTMLElement>("[data-testid='dialog-schleier']")?.hidden).toBe(false);
    expect(document.body.textContent).toContain("Blatt 3");
    expect(document.body.textContent).toContain("Vorschlag erstellt.");
  });

  it("minimizes on backdrop click while thinking and during tutor sidebar thinking without losing the reply (#2996)", async () => {
    const { api } = fake();
    let resolveBeraten!: (antwort: string) => void;
    api.tutorBeraten = vi.fn(() => new Promise<string>((r) => (resolveBeraten = r)));
    const zu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={0} onSchliessen={zu} />));

    await klick("Tutor-Begleitung");
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Nachricht an Tutor-Begleitung']")!;
    await waehle(feld, "T3 Priorität hoch");
    await act(async () => knopf("Fragen")!.click());

    // Clicking the backdrop while the tutor thinks minimizes instead of closing or blocking.
    const schleier = document.querySelector<HTMLElement>("[data-testid='dialog-schleier']")!;
    await act(async () => {
      schleier.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    });
    expect(zu).not.toHaveBeenCalled();
    expect(schleier.hidden).toBe(true);
    expect(document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")?.dataset.stand).toBe("laeuft");

    await act(async () => resolveBeraten("Alles klar, ich schaue mir T3 an."));
    expect(document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")?.dataset.stand).toBe("bereit");

    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")!.click());
    expect(schleier.hidden).toBe(false);
    expect(document.body.textContent).toContain("Alles klar, ich schaue mir T3 an.");
  });

  it("leaves no orphaned floating chip when closing after completion or when offen turns false (#2996)", async () => {
    const { api } = fake({ vorschlaege: [VORSCHLAG] });
    let resolveEntscheiden!: () => void;
    api.entscheiden = vi.fn(() => new Promise<void>((r) => (resolveEntscheiden = r)));
    const zu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={4} onSchliessen={zu} />));

    await act(async () => knopf("Plan übernehmen")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-minimieren']")!.click());
    expect(document.querySelector("[data-testid='plan-wizard-chip']")).not.toBeNull();

    // Completing Plan übernehmen while minimized clears the chip and notifies the caller.
    await act(async () => resolveEntscheiden());
    expect(zu).toHaveBeenCalledWith(true);
    expect(document.querySelector("[data-testid='plan-wizard-chip']")).toBeNull();

    // Re-open, minimize, then switch offen to false from outside -> chip disappears cleanly.
    await act(async () => root!.render(<PlanWizard api={api} offen startModus="update" startSchritt={0} onSchliessen={zu} />));
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-minimieren']")!.click());
    expect(document.querySelector("[data-testid='plan-wizard-chip']")).not.toBeNull();

    await act(async () => root!.render(<PlanWizard api={api} offen={false} startModus="update" startSchritt={0} onSchliessen={zu} />));
    expect(document.querySelector("[data-testid='plan-wizard-chip']")).toBeNull();
    expect(document.querySelector("[data-testid='dialog-schleier']")).toBeNull();
  });

  it("renders tutor sidebar replies as safe Markdown and keeps learner messages plain text (#3065)", async () => {
    const antwort = [
      "**Wichtiger Hinweis** zu `skript.pdf`  ",
      "Zweite Zeile im selben Absatz.",
      "",
      "- Erster Punkt",
      "- Zweiter Punkt",
      "",
      "<script>alert(1)</script> und <img src=\"x\" onerror=\"alert(2)\">",
    ].join("\n");
    const { api } = fake({ tutorAntwort: antwort });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    await klick("Tutor-Begleitung");

    const feld = document.querySelector<HTMLInputElement>("[aria-label='Nachricht an Tutor-Begleitung']")!;
    expect(feld.placeholder).toBe("Was anpassen?");
    await waehle(feld, "**Nutzertext** bleibt roh");
    await klick("Fragen");

    const ichBlase = document.querySelector(".plan-wizard-blase-ich")!;
    expect(ichBlase.tagName).toBe("P");
    expect(ichBlase.textContent).toBe("**Nutzertext** bleibt roh");
    expect(ichBlase.querySelector("strong")).toBeNull();

    const tutorBlase = document.querySelector(".plan-wizard-blase-tutor")!;
    expect(tutorBlase.tagName).toBe("DIV");
    expect(tutorBlase.querySelector(".lesetext")).not.toBeNull();
    expect(tutorBlase.querySelector("strong")?.textContent).toBe("Wichtiger Hinweis");
    expect(tutorBlase.querySelector("code")?.textContent).toBe("skript.pdf");
    expect(tutorBlase.querySelector("br")).not.toBeNull();
    expect([...tutorBlase.querySelectorAll("ul > li")].map((li) => li.textContent)).toEqual(["Erster Punkt", "Zweiter Punkt"]);
    expect(tutorBlase.querySelector("script")).toBeNull();
    expect(tutorBlase.querySelector("img")).toBeNull();
    expect(tutorBlase.textContent).toContain("<script>alert(1)</script>");
    expect(tutorBlase.textContent).toContain("Zweite Zeile im selben Absatz.");
  });
});
