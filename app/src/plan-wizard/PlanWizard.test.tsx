// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile, TutorBrainUebersicht } from "../api";
import type { Entscheidung } from "../cortex/fachApi";
import type { PlanSeiteDaten, PlanVorschlag } from "../tag/planApi";
import type { PlanWizardApi, PlanWizardDatei } from "./api";
import { ABGLEICH_KEY, PlanWizard } from "./PlanWizard";

const invokes = vi.hoisted(() => [] as [string, unknown][]);
// Steps 2 and 3 reuse settings parts (time per day, source order, exam details) that call the shell directly.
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
const MATHE: FachZeile = { id: "F-MA", titel: "Mathematik 2", kurz: "MA2", datum: "2027-02-10", tage_bis: 26, themen: [], prio: "mittel" };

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
    faecher?: FachZeile[];
    vorschlaege?: PlanVorschlag[];
    rest?: PlanSeiteDaten["rest"];
    tutorAntwort?: string;
    tutorBeratenFehler?: string;
    lernmittelFehler?: string;
    dateien?: PlanWizardDatei[];
    dateiArtFehler?: string;
    aenderungen?: Awaited<ReturnType<PlanWizardApi["aenderungen"]>>;
  } = {},
) {
  const log: string[] = [];
  let vorschlaege = start.vorschlaege ?? [];
  let dateienStand: PlanWizardDatei[] = start.dateien
    ? structuredClone(start.dateien)
    : [
        { vaultId: "V1", kennung: "skript.pdf", pfad: "T3/Skript.pdf", art: "skript", cortex: "T3", herkunft: null, da: true },
        { vaultId: "V1", kennung: "notiz.md", pfad: "T3/Notizen.md", art: "notiz", cortex: "T3", herkunft: null, da: true },
      ];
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
    faecher: async () => start.faecher ?? [T3, OPTIK],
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
    cortexDateien: async () => structuredClone(dateienStand),
    dateiArtSetzen: async (vaultId, datei, art, cortex) => {
      if (start.dateiArtFehler) throw new Error(start.dateiArtFehler);
      log.push(`datei-art ${vaultId} ${datei} ${art} ${cortex ?? "-"}`);
      dateienStand = dateienStand.map((d) => (d.vaultId === vaultId && d.kennung === datei ? { ...d, art } : d));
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
      aenderungenStand = {
        ...aenderungenStand,
        gesnoozt: tage !== null,
        snooze_bis: tage === null ? null : "2026-12-27",
        hinweis: tage === null && aenderungenStand.gruende.length > 0,
      };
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
async function waehle(el: HTMLSelectElement | HTMLInputElement | HTMLTextAreaElement, wert: string) {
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

describe("PlanWizard (4-Schritte-Assistent, PA2-01)", () => {
  it("keeps both dialog widths clear of the floating feedback button (#2861)", () => {
    const css = readFileSync("src/plan-wizard/plan-wizard.css", "utf8");
    for (const [selektor, breite] of [[".dialog.plan-wizard", 760], [".dialog.plan-wizard.mit-tutor", 1060]] as const) {
      const regel = css.split(`\n${selektor} {`)[1].split("}")[0];
      const wert = `min(${breite}px, calc(100vw - 2 * (var(--s4) + var(--knopf-h) + var(--s2))));`;
      expect(regel).toContain(`\n  width: ${wert}`);
      expect(regel).toContain(`\n  max-width: ${wert}`);
    }
  });

  it("uses the 4-step progress header and walks all steps with back, next and 1-click skip from step 1", async () => {
    const { api } = fake();
    await oeffne(api);
    expect(knopf("Alles neu planen")).toBeTruthy();
    await klick("Bestehenden Stand updaten");

    const schritte = [...document.querySelectorAll<HTMLButtonElement>("[data-testid^='plan-wizard-schritt-']")];
    expect(schritte).toHaveLength(4);
    expect(schritte.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Planungs-Chat"),
      expect.stringContaining("Stoff Fach für Fach"),
      expect.stringContaining("Zeit & Lerntage"),
      expect.stringContaining("Plan-Vorschlag"),
    ]);
    expect(document.body.textContent).toContain("Schritt 1 von 4");
    expect(titel()).toContain("Planungs-Chat");

    // 1-click skip jumps straight to Step 2 (Stoff Fach für Fach)
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-skip-chat']")!.click());
    expect(titel()).toContain("Stoff Fach für Fach");
    expect(document.body.textContent).toContain("Schritt 2 von 4");

    await klick("Zurück");
    expect(titel()).toContain("Planungs-Chat");

    await klick("Weiter");
    expect(titel()).toContain("Stoff Fach für Fach");
    await klick("Weiter");
    expect(titel()).toContain("Zeit & Lerntage");
    await klick("Weiter");
    expect(titel()).toContain("Plan-Vorschlag");
  });

  it("step 1 carries planning chat wishes as structured context into step 4 plan proposal prompt", async () => {
    const { api, log } = fake({ tutorAntwort: "Notiert, wir entlasten die Woche und legen den Fokus auf Grundlagen." });
    await oeffne(api);
    await klick("Alles neu planen");

    const chatFeld = document.querySelector<HTMLInputElement>("[aria-label='Planungs-Chat Nachricht']")!;
    await waehle(chatFeld, "Ich habe starken Prüfungsdruck in T3 und brauche erst Grundlagen.");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chat-senden']")!.click());

    expect(log.some((l) => l.startsWith("beraten "))).toBe(true);
    expect(document.body.textContent).toContain("Notiert, wir entlasten die Woche");

    await klick("Weiter");
    expect(document.querySelector("[data-testid='plan-wizard-kontext-hinweis']")?.textContent).toContain("1 Hinweis");

    await klick("Weiter");
    await klick("Weiter");
    expect(document.querySelector("[data-testid='plan-wizard-kontext-hinweis']")?.textContent).toContain("1 Hinweis");

    await klick("Vorschlag holen");
    const tutorAufruf = log.find((l) => l.startsWith("tutor "))!;
    expect(tutorAufruf).toContain("Planungs-Chat-Kontext:");
    expect(tutorAufruf).toContain("Ich habe starken Prüfungsdruck in T3 und brauche erst Grundlagen.");
  });

  it("step 1 shows folded rules, memory and profile and lets users add/delete rules", async () => {
    const { api, log } = fake();
    await oeffne(api);
    await klick("Alles neu planen");

    const wissenGruppe = [...document.querySelectorAll<HTMLDetailsElement>(".plan-wizard-gruppe")].find((d) =>
      d.querySelector("summary")?.textContent?.includes("Was Brainfog über dich weiß"),
    )!;
    expect(wissenGruppe.open).toBe(false);
    await act(async () => wissenGruppe.querySelector("summary")!.click());

    const text = document.body.textContent!;
    expect(text).toContain("Lernt am liebsten mit Skizzen.");
    expect(text).toContain("Erst Skizze, dann Formel");
    expect(text).toContain("Kurze Schritte");

    await act(async () => document.querySelector<HTMLButtonElement>("[aria-label='Lernregel „Erst Skizze, dann Formel“ löschen']")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>("[aria-label='Erinnerung „Kurze Schritte“ löschen']")!.click());
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Neue Lernregel für T3']")!;
    await waehle(feld, "Beispiele vor Theorie");
    await klick("Regel merken");
    expect(log).toEqual(["regel- R1", "erfahrung- E1", "regel+ T3 Beispiele vor Theorie (Plan-Assistent)"]);
  });

  it("step 2 navigates subject by subject, shows all Cortex documents with status badges, and persists type dropdown", async () => {
    const dateien: PlanWizardDatei[] = [
      { vaultId: "V1", kennung: "skript.pdf", pfad: "T3/Skript.pdf", art: "skript", cortex: "T3", herkunft: null, da: true },
      { vaultId: "V1", kennung: "notiz.md", pfad: "T3/Notizen.md", art: "notiz", cortex: "T3", herkunft: null, da: false },
      { vaultId: "V1", kennung: "ma2-klausur.pdf", pfad: "MA2/Klausur2024.pdf", art: "altpruefung", cortex: "MA2", herkunft: null, da: true },
    ];
    const { api, log } = fake({ faecher: [T3, MATHE, OPTIK], dateien });
    await oeffne(api);
    await klick("Alles neu planen");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-skip-chat']")!.click());

    // First active subject (T3) only — not all subjects in one list.
    expect(document.querySelector("[data-testid='fach-fortschritt']")?.textContent).toContain("Fach 1 von 2");
    expect(document.querySelector("[data-testid='fach-fortschritt']")?.textContent).toContain("T3");
    expect(document.body.textContent).toContain("Skript");
    expect(document.body.textContent).toContain("Notizen.md");
    expect(document.body.textContent).toContain("Blatt 1"); // decided ("nicht") must still be visible!
    expect(document.body.textContent).not.toContain("Klausur2024.pdf");

    // Dedicated heading separates the document list from Quellen-Priorisierung; undecided items avoid a redundant "Offen" badge next to "noch offen".
    expect(document.body.textContent).toContain("Alle Dokumente im Cortex");
    expect(document.querySelector("[data-testid='dok-status-blatt1.pdf']")?.textContent).toContain("Ignoriert");
    expect(document.querySelector("[data-testid='dok-status-skript.pdf']")).toBeNull();
    expect(document.querySelector("[data-testid='dok-da-notiz.md']")?.textContent).toContain("kommt noch");

    // Change document type via dropdown -> persists via dateiArtSetzen.
    const typSelect = document.querySelector<HTMLSelectElement>("[data-testid='dok-typ-notiz.md']")!;
    expect(typSelect.value).toBe("notiz");
    await waehle(typSelect, "uebungsblatt");
    expect(log).toContain("datei-art V1 notiz.md uebungsblatt T3");
    expect(typSelect.value).toBe("uebungsblatt");

    // Change source priority -> persists via lernmittelSetzen.
    await waehle(document.querySelector<HTMLSelectElement>("[aria-label='Skript']")!, "durcharbeiten");
    expect(log).toContain("lernmittel F-T3 skript.pdf durcharbeiten");
    expect(document.querySelector("[data-testid='dok-status-skript.pdf']")?.textContent).toContain("Prio 1");

    // Switch to next subject (MA2).
    const zurueckBtn = document.querySelector<HTMLButtonElement>("[data-testid='fach-zurueck']")!;
    const weiterBtn = document.querySelector<HTMLButtonElement>("[data-testid='fach-weiter']")!;
    expect(zurueckBtn.disabled).toBe(true);
    expect(weiterBtn.disabled).toBe(false);
    await act(async () => weiterBtn.click());

    expect(document.querySelector("[data-testid='fach-fortschritt']")?.textContent).toContain("Fach 2 von 2");
    expect(document.querySelector("[data-testid='fach-fortschritt']")?.textContent).toContain("MA2");
    expect(document.body.textContent).toContain("Klausur2024.pdf");
    expect(document.body.textContent).not.toContain("Notizen.md");
    expect(weiterBtn.disabled).toBe(true);
    expect(zurueckBtn.disabled).toBe(false);

    // Go back to T3 and verify persisted type stayed.
    await act(async () => zurueckBtn.click());
    expect(document.querySelector<HTMLSelectElement>("[data-testid='dok-typ-notiz.md']")!.value).toBe("uebungsblatt");
  });

  it("step 2 keeps source priority safe while saving and on error or stale read", async () => {
    const { api } = fake({ dateien: [] });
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
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-skip-chat']")!.click());

    const skript = () => document.querySelector<HTMLSelectElement>("[aria-label='Skript']")!;
    await waehle(skript(), "durcharbeiten");
    expect(skript().disabled).toBe(true);
    await act(async () => fertig());
    expect(skript().disabled).toBe(false);
    expect(skript().value).toBe("durcharbeiten");

    // Failed save reverts to persisted value and displays alert.
    await waehle(skript(), "nachschlagen");
    await act(async () => scheitern(new Error("Platte voll")));
    expect(document.querySelector("[role='alert']")!.textContent).toContain("Platte voll");
    expect(skript().value).toBe("durcharbeiten");
    expect(skript().disabled).toBe(false);

    // Out-of-order read from before the write must not undo the choice.
    let alterStand!: () => void;
    api.lernmittel = () => new Promise((r) => (alterStand = () => r([{ ...datei, entscheidung: null }])));
    await klick("Tutor-Begleitung");
    await waehle(skript(), "nicht");
    await act(async () => fertig());
    await act(async () => alterStand());
    expect(skript().value).toBe("nicht");
  });

  it("step 2 shows an alert when persisting document type fails", async () => {
    const { api } = fake({ dateiArtFehler: "Schreibschutz aktiv" });
    await oeffne(api);
    await klick("Alles neu planen");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-skip-chat']")!.click());
    const typSelect = document.querySelector<HTMLSelectElement>("[data-testid='dok-typ-notiz.md']")!;
    await waehle(typSelect, "buch");
    expect(document.querySelector("[role='alert']")?.textContent).toContain("Schreibschutz aktiv");
    expect(typSelect.value).toBe("notiz");
  });

  it("update mode marks what is new since the last check and prefills the week budget in step 3", async () => {
    localStorage.setItem(ABGLEICH_KEY, JSON.stringify(["R1", "R2"]));
    const { api } = fake({ vorschlaege: [VORSCHLAG] });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    const neu = document.querySelector("[data-testid='plan-wizard-neu']")!.textContent!;
    expect(neu).toContain("1 neue Lernregel");
    expect(neu).toContain("1 neue Erinnerung");
    expect(neu).toContain("1 offener Plan-Vorschlag");
    await klick("Weiter");
    await klick("Weiter");
    expect(titel()).toContain("Zeit & Lerntage");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Lernzeit am Montag in Minuten']")!.value).toBe("120");
    expect(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!.value).toBe("2");
  });

  it("step 3 sets pause, priority, learning mode, examiner focus and exam details", async () => {
    const { api, log } = fake();
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    await klick("Weiter");
    await klick("Weiter");
    expect(titel()).toContain("Zeit & Lerntage");

    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-pause-F-OP'] button")!.click());
    await waehle(document.querySelector<HTMLSelectElement>("[aria-label='Priorität T3']")!, "niedrig");

    const modusGruppe = document.querySelector<HTMLDetailsElement>("[data-testid='fach-optionen-F-T3']")!;
    if (!modusGruppe.open) await act(async () => modusGruppe.querySelector("summary")!.click());

    expect(knopf("Altklausuren")!.getAttribute("aria-pressed")).toBe("true");
    await klick("Übungen");
    const feld = document.querySelector<HTMLInputElement>("[aria-label='Prüfer-Schwerpunkt T3']")!;
    await waehle(feld, "Fourier-Optik");
    await klick("Schwerpunkt merken");
    expect(log).toEqual([
      "pause F-OP false",
      "prio F-T3 niedrig",
      "regel- R2",
      "regel- R3",
      "regel+ T3 Lernmodus: Übungen (Plan-Assistent)",
      "regel+ T3 Prüfer-Schwerpunkt: Fourier-Optik (Plan-Assistent)",
    ]);
    await waehle(document.querySelector<HTMLSelectElement>("[aria-label='Form der Prüfung']")!, "muendlich");
    expect(invokes.some(([c]) => c === "form_setzen")).toBe(true);
  });

  it("step 4 gets a proposal with reasons and writes only on Plan übernehmen", async () => {
    const { api, log } = fake();
    const zu = vi.fn();
    await oeffne(api, zu);
    await klick("Alles neu planen");
    for (let i = 0; i < 3; i++) await klick("Weiter");
    expect(titel()).toContain("Plan-Vorschlag");
    expect(knopf("Plan übernehmen")!.disabled).toBe(true);
    await klick("Vorschlag holen");
    expect(log.at(-1)).toContain("ganz neuen Plan");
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
    for (let i = 0; i < 3; i++) await klick("Weiter");
    const bloecke = [...document.querySelectorAll(".plan-wizard-block")];
    expect(bloecke.map((b) => ["Kapitel 2", "Blatt 3", "Altlast", "Später"].find((t) => b.textContent!.includes(t)))).toEqual(["Kapitel 2", "Blatt 3", "Altlast", "Später"]);
    expect(bloecke.map((b) => [...b.querySelectorAll(".chip")].map((c) => c.textContent))).toEqual([["Prüfung in 12 T.", "Grundlage zuerst"], ["Wiederholung"], [], []]);
    expect(bloecke[0].textContent).toContain("Wieso: Priorität hoch");
    expect(bloecke[1].textContent).toContain("Wieso: Prüfung in 12 Tagen");
  });

  it("update mode can move the rest of the week without AI", async () => {
    const { api, log } = fake({ rest: { woche: "2026-12-14", rest_lerntage: 1, faecher: [], empfehlung: "verschieben", verschieben: {} } });
    await oeffne(api);
    await klick("Bestehenden Stand updaten");
    for (let i = 0; i < 3; i++) await klick("Weiter");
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

    expect(log.some((l) => l.startsWith("datum") || l.startsWith("lernmittel"))).toBe(false);
    const vorschlaege = [...document.querySelectorAll("[data-testid='plan-wizard-diff']")];
    expect(vorschlaege).toHaveLength(2);
    expect(vorschlaege[0].textContent).toContain("2027-01-27");
    expect(vorschlaege[0].textContent).toContain("2027-02-15");
    expect(vorschlaege[1].textContent).toContain("noch offen");
    expect(vorschlaege[1].textContent).toContain("Prio 1");

    await act(async () => vorschlaege[0].querySelector<HTMLButtonElement>("button.verweis")!.click());
    expect(log.some((l) => l.startsWith("datum"))).toBe(false);

    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-diff'] button.diff-uebernehmen")!.click());
    expect(log).toContain("lernmittel F-T3 skript.pdf durcharbeiten");
    expect(document.querySelectorAll("[data-testid='plan-wizard-diff']")).toHaveLength(0);
    expect(log.some((l) => l.startsWith("beraten "))).toBe(true);
    expect(log.some((l) => l.startsWith("tutor "))).toBe(false);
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
      root!.render(<PlanWizard api={api} startModus="update" startSchritt={1} geaenderteSchritte={[1]} onSchliessen={() => {}} />),
    );
    expect(titel()).toContain("Stoff Fach für Fach");
    expect(document.querySelector("[data-testid='plan-wizard-geaendert-1']")).not.toBeNull();
    await klick("Zurück");
    expect(document.body.textContent).toContain("2026-12-27");
    await klick("Wieder anzeigen");
    expect(log).toContain("snooze null");
  });

  it("filters documents in step 2 ignoring umlauts and ß", async () => {
    const { api } = fake({
      faecher: [{ ...T3, id: "F-W", kurz: "WL", titel: "Wärmelehre" }],
      dateien: [
        { vaultId: "V1", kennung: "uebung1.pdf", pfad: "WL/Übungsblatt 1.pdf", art: "uebungsblatt", cortex: "WL", herkunft: null, da: true },
        { vaultId: "V1", kennung: "groesse.pdf", pfad: "WL/Größentabelle.pdf", art: "skript", cortex: "WL", herkunft: null, da: true },
      ],
    });
    api.lernmittel = async () => [];
    await oeffne(api);
    await klick("Alles neu planen");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-skip-chat']")!.click());
    const filter = () => document.querySelector<HTMLInputElement>("[aria-label='Liste filtern']")!;

    await waehle(filter(), "uebung");
    expect(document.body.textContent).toContain("Übungsblatt 1.pdf");
    expect(document.body.textContent).not.toContain("Größentabelle.pdf");

    await waehle(filter(), "grosse");
    expect(document.body.textContent).toContain("Größentabelle.pdf");
    expect(document.body.textContent).not.toContain("Übungsblatt 1.pdf");
  });

  it("clears the filter on Escape without closing the dialog, and closes on Escape when empty", async () => {
    const { api } = fake();
    const geschlossen = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={1} onSchliessen={geschlossen} />));

    const feld = document.querySelector<HTMLInputElement>("[aria-label='Liste filtern']")!;
    await waehle(feld, "skript");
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

  it("searches cached tasks in step 3 without scanning PDFs", async () => {
    const { api, log } = fake();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(<PlanWizard api={api} startModus="update" startSchritt={2} onSchliessen={() => {}} />),
    );
    const modusGruppe = document.querySelector<HTMLDetailsElement>("[data-testid='fach-optionen-F-T3']")!;
    if (!modusGruppe.open) await act(async () => modusGruppe.querySelector("summary")!.click());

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
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={3} onSchliessen={zu} />));

    const uebernehmenBtn = knopf("Plan übernehmen")!;
    await act(async () => {
      uebernehmenBtn.click();
      uebernehmenBtn.click();
    });
    expect(entscheidenMock).toHaveBeenCalledTimes(1);
    expect(knopf("Plan übernehmen")!.disabled).toBe(true);
    expect(knopf("Zurück")!.disabled).toBe(true);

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
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={2} onSchliessen={() => {}} />));
    const modusGruppe = document.querySelector<HTMLDetailsElement>("[data-testid='fach-optionen-F-T3']")!;
    if (!modusGruppe.open) await act(async () => modusGruppe.querySelector("summary")!.click());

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

  it("lets completed steps jump back without losing input and locks future steps", async () => {
    const { api } = fake();
    await oeffne(api);
    await klick("Alles neu planen");

    const schrittKnopf = (i: number) => document.querySelector<HTMLButtonElement>(`[data-testid='plan-wizard-schritt-${i}']`);
    expect(schrittKnopf(0)!.getAttribute("aria-current")).toBe("step");
    expect(schrittKnopf(0)!.disabled).toBe(false);
    for (const i of [1, 2, 3]) {
      expect(schrittKnopf(i)!.getAttribute("aria-current")).toBeNull();
      expect(schrittKnopf(i)!.disabled).toBe(true);
    }

    await waehle(document.querySelector<HTMLInputElement>("[aria-label='Planungs-Chat Nachricht']")!, "Entwurf bleibt");
    await klick("Weiter");
    await klick("Weiter");
    await waehle(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!, "3");

    expect(schrittKnopf(2)!.getAttribute("aria-current")).toBe("step");
    expect(schrittKnopf(0)!.disabled).toBe(false);
    expect(schrittKnopf(1)!.disabled).toBe(false);
    expect(schrittKnopf(3)!.disabled).toBe(true);

    await act(async () => schrittKnopf(0)!.click());
    expect(document.querySelector<HTMLInputElement>("[aria-label='Planungs-Chat Nachricht']")!.value).toBe("Entwurf bleibt");

    await act(async () => schrittKnopf(2)!.click());
    expect(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!.value).toBe("3");
  });

  it("disables all step progress buttons while an action is running", async () => {
    const { api } = fake({ vorschlaege: [VORSCHLAG] });
    let resolveEntscheiden!: () => void;
    api.entscheiden = vi.fn(() => new Promise<void>((r) => (resolveEntscheiden = r)));
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={3} onSchliessen={() => {}} />));

    const schritte = () => [...document.querySelectorAll<HTMLButtonElement>("[data-testid^='plan-wizard-schritt-']")];
    expect(schritte()).toHaveLength(4);
    expect(schritte()[0].disabled).toBe(false);

    await act(async () => knopf("Plan übernehmen")!.click());
    expect(schritte().every((b) => b.disabled)).toBe(true);

    await act(async () => resolveEntscheiden());
  });

  it("lets the user minimize while Vorschlag holen is running and restores the finished proposal (#2996)", async () => {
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
    await act(async () => root!.render(<PlanWizard api={api} startModus="neu" startSchritt={3} onSchliessen={zu} />));

    await act(async () => knopf("Vorschlag holen")!.click());
    const minKnopf = document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-minimieren']");
    await act(async () => minKnopf!.click());
    expect(zu).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")?.dataset.stand).toBe("laeuft");

    await act(async () => resolveVorschlag("Vorschlag erstellt."));
    expect(document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")?.dataset.stand).toBe("bereit");

    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")!.click());
    expect(document.querySelector("[data-testid='plan-wizard-chip']")).toBeNull();
    expect(document.body.textContent).toContain("Blatt 3");
    expect(document.body.textContent).toContain("Vorschlag erstellt.");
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
    expect(tutorBlase.querySelector("script")).toBeNull();
    expect(tutorBlase.querySelector("img")).toBeNull();
  });
});
