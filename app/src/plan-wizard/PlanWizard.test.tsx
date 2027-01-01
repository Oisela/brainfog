// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuellenRang } from "../../../typen/QuellenRang";
import type { FachZeile, TutorBrainUebersicht } from "../api";
import type { Entscheidung } from "../cortex/fachApi";
import type { PlanSeiteDaten, PlanVorschlag } from "../tag/planApi";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { Statusleiste } from "../layout/Statusleiste";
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
  setzeAppSprache("de");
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
    quellenRaenge?: Record<string, QuellenRang>;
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
  let raengeStand: Record<string, QuellenRang> = start.quellenRaenge ? structuredClone(start.quellenRaenge) : {};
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
    quellenRang: async (fach) =>
      structuredClone(raengeStand[fach] ?? { fach, hauptskriptum: null, hat_leseplan: false, quellen: [] }),
    quellenRangSetzen: async (fach, quellen, hauptskriptum) => {
      log.push(`hauptskriptum ${fach} ${hauptskriptum ?? "-"} [${quellen.join(",")}]`);
      const alt = raengeStand[fach] ?? { fach, hauptskriptum: null, hat_leseplan: false, quellen: [] };
      const neu: QuellenRang = { ...alt, quellen: [...quellen], hauptskriptum };
      raengeStand = { ...raengeStand, [fach]: neu };
      return structuredClone(neu);
    },
    tutorFragen: async (text) => {
      log.push(`tutor ${text}`);
      vorschlaege = [VORSCHLAG];
      return "Ich habe einen Vorschlag hinterlegt.";
    },
    tutorAbbrechen: async () => void log.push("abbrechen"),
    lernzeit: async () => ({ jeTag: [120, null, null, null, null, 0, null], grenze: 60 }),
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

  it("uses the 4-step progress header, starts on subjects first, and walks all steps with back, next and 1-click skip from step 2 (3466)", async () => {
    const { api } = fake();
    await oeffne(api);
    expect(knopf("Alles neu planen")).toBeTruthy();
    await klick("Bestehenden Stand updaten");

    const schritte = [...document.querySelectorAll<HTMLButtonElement>("[data-testid^='plan-wizard-schritt-']")];
    expect(schritte).toHaveLength(4);
    expect(schritte.map((b) => b.textContent)).toEqual([
      expect.stringContaining("Stoff Fach für Fach"),
      expect.stringContaining("Planungs-Chat"),
      expect.stringContaining("Zeit & Lerntage"),
      expect.stringContaining("Plan-Vorschlag"),
    ]);
    expect(document.body.textContent).toContain("Schritt 1 von 4");
    expect(titel()).toContain("Stoff Fach für Fach");

    await klick("Weiter");
    expect(titel()).toContain("Planungs-Chat");
    expect(document.body.textContent).toContain("Schritt 2 von 4");

    // 1-click skip jumps straight from Step 2 (Planungs-Chat) to Step 3 (Zeit & Lerntage)
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-skip-chat']")!.click());
    expect(titel()).toContain("Zeit & Lerntage");
    expect(document.body.textContent).toContain("Schritt 3 von 4");

    await klick("Zurück");
    expect(titel()).toContain("Planungs-Chat");
    await klick("Zurück");
    expect(titel()).toContain("Stoff Fach für Fach");

    await klick("Weiter");
    expect(titel()).toContain("Planungs-Chat");
    await klick("Weiter");
    expect(titel()).toContain("Zeit & Lerntage");
    await klick("Weiter");
    expect(titel()).toContain("Plan-Vorschlag");
  });

  it("starts Alles neu planen directly on subjects and material before planning chat (3466)", async () => {
    const { api } = fake({ faecher: [T3, MATHE, OPTIK] });
    await oeffne(api);
    await klick("Alles neu planen");

    expect(document.body.textContent).toContain("Schritt 1 von 4");
    expect(titel()).toBe("Stoff Fach für Fach");
    expect(document.querySelector("[data-testid='fach-fortschritt']")?.textContent).toContain("Fach 1 von 2");
    expect(document.querySelector("[data-testid='fach-fortschritt']")?.textContent).toContain("T3");
    expect(document.querySelector("[aria-label='Planungs-Chat Nachricht']")).toBeNull();

    // Step 2 still offers the planning chat (and 1-click skip to Zeit & Lerntage)
    await klick("Weiter");
    expect(titel()).toBe("Planungs-Chat");
    expect(document.querySelector("[aria-label='Planungs-Chat Nachricht']")).not.toBeNull();
  });

  it("step 2 carries planning chat wishes as structured context into step 4 plan proposal prompt", async () => {
    const { api, log } = fake({ tutorAntwort: "Notiert, wir entlasten die Woche und legen den Fokus auf Grundlagen." });
    await oeffne(api);
    await klick("Alles neu planen");
    await klick("Weiter");

    const chatFeld = document.querySelector<HTMLInputElement>("[aria-label='Planungs-Chat Nachricht']")!;
    await waehle(chatFeld, "Ich habe starken Prüfungsdruck in T3 und brauche erst Grundlagen.");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chat-senden']")!.click());

    expect(log.some((l) => l.startsWith("beraten "))).toBe(true);
    expect(document.body.textContent).toContain("Notiert, wir entlasten die Woche");

    await klick("Weiter");
    expect(document.querySelector("[data-testid='plan-wizard-kontext-hinweis']")?.textContent).toContain("1 Hinweis");

    await klick("Weiter");
    expect(document.querySelector("[data-testid='plan-wizard-kontext-hinweis']")?.textContent).toContain("1 Hinweis");

    await klick("Vorschlag holen");
    const tutorAufruf = log.find((l) => l.startsWith("tutor "))!;
    expect(tutorAufruf).toContain("Planungs-Chat-Kontext:");
    expect(tutorAufruf).toContain("Ich habe starken Prüfungsdruck in T3 und brauche erst Grundlagen.");
  });

  it("step 2 shows folded rules, memory and profile and lets users add/delete rules", async () => {
    const { api, log } = fake();
    await oeffne(api);
    await klick("Alles neu planen");
    await klick("Weiter");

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

  it("step 1 navigates subject by subject, shows all Cortex documents with status badges, and persists type dropdown", async () => {
    const dateien: PlanWizardDatei[] = [
      { vaultId: "V1", kennung: "skript.pdf", pfad: "T3/Skript.pdf", art: "skript", cortex: "T3", herkunft: null, da: true },
      { vaultId: "V1", kennung: "notiz.md", pfad: "T3/Notizen.md", art: "notiz", cortex: "T3", herkunft: null, da: false },
      { vaultId: "V1", kennung: "ma2-klausur.pdf", pfad: "MA2/Klausur2024.pdf", art: "altpruefung", cortex: "MA2", herkunft: null, da: true },
    ];
    const { api, log } = fake({ faecher: [T3, MATHE, OPTIK], dateien });
    await oeffne(api);
    await klick("Alles neu planen");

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

  it("step 1 keeps source priority safe while saving and on error or stale read", async () => {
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

  it("step 1 shows an alert when persisting document type fails", async () => {
    const { api } = fake({ dateiArtFehler: "Schreibschutz aktiv" });
    await oeffne(api);
    await klick("Alles neu planen");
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
    await klick("Weiter");
    const neu = document.querySelector("[data-testid='plan-wizard-neu']")!.textContent!;
    expect(neu).toContain("1 neue Lernregel");
    expect(neu).toContain("1 neue Erinnerung");
    expect(neu).toContain("1 offener Plan-Vorschlag");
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
      root!.render(<PlanWizard api={api} startModus="update" startSchritt={0} geaenderteSchritte={[0]} onSchliessen={() => {}} />),
    );
    expect(titel()).toContain("Stoff Fach für Fach");
    expect(document.querySelector("[data-testid='plan-wizard-geaendert-0']")).not.toBeNull();
    await klick("Weiter");
    expect(document.body.textContent).toContain("2026-12-27");
    await klick("Wieder anzeigen");
    expect(log).toContain("snooze null");
  });

  it("filters documents in step 1 ignoring umlauts and ß", async () => {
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
    await act(async () => root!.render(<PlanWizard api={api} startModus="update" startSchritt={0} onSchliessen={geschlossen} />));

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

    await klick("Weiter");
    await waehle(document.querySelector<HTMLInputElement>("[aria-label='Planungs-Chat Nachricht']")!, "Entwurf bleibt");
    await klick("Weiter");
    await waehle(document.querySelector<HTMLInputElement>("[aria-label='Wochen-Budget T3']")!, "3");

    expect(schrittKnopf(2)!.getAttribute("aria-current")).toBe("step");
    expect(schrittKnopf(0)!.disabled).toBe(false);
    expect(schrittKnopf(1)!.disabled).toBe(false);
    expect(schrittKnopf(3)!.disabled).toBe(true);

    await act(async () => schrittKnopf(1)!.click());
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

  it("mounts the minimized chip inside Statusleiste (.kopf-mitte) instead of a floating overlay and reopens on click (3470)", async () => {
    const { api } = fake();
    let resolveVorschlag!: (antwort: string) => void;
    api.tutorFragen = vi.fn(() => new Promise<string>((r) => (resolveVorschlag = r)));
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <>
          <Statusleiste onWaehle={() => {}} />
          <PlanWizard api={api} startModus="neu" startSchritt={3} onSchliessen={() => {}} />
        </>,
      ),
    );

    await act(async () => knopf("Vorschlag holen")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-minimieren']")!.click());

    const kopfMitte = wurzel.querySelector(".kopf-mitte")!;
    const chip = kopfMitte.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']");
    expect(chip).not.toBeNull();
    expect(chip!.closest(".kopf-lauf")).not.toBeNull();
    expect(chip!.dataset.stand).toBe("laeuft");
    expect(chip!.textContent).toContain("Plan-Assistent denkt");
    expect(document.querySelector(".plan-wizard-chip-wrap")).toBeNull();

    await act(async () => chip!.click());
    expect(kopfMitte.querySelector("[data-testid='plan-wizard-chip']")).toBeNull();
    expect(document.querySelector<HTMLElement>("[data-testid='dialog-schleier']")?.hidden).toBe(false);

    await act(async () => resolveVorschlag("Fertig."));
  });

  it("cancels a running plan proposal from Statusleiste and ignores a late-resolving response (3471)", async () => {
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
    const abbrechenMock = vi.fn(async () => {});
    api.tutorAbbrechen = abbrechenMock;

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <>
          <Statusleiste onWaehle={() => {}} />
          <PlanWizard api={api} startModus="neu" startSchritt={3} onSchliessen={() => {}} />
        </>,
      ),
    );

    await act(async () => knopf("Vorschlag holen")!.click());
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-minimieren']")!.click());

    const kopfMitte = wurzel.querySelector(".kopf-mitte")!;
    const abbruchKnopf = kopfMitte.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-status-abbrechen']");
    expect(abbruchKnopf).not.toBeNull();

    await act(async () => abbruchKnopf!.click());
    expect(abbrechenMock).toHaveBeenCalledTimes(1);
    expect(kopfMitte.querySelector("[data-testid='plan-wizard-status-abbrechen']")).toBeNull();
    const chip = kopfMitte.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chip']")!;
    expect(chip.dataset.stand).toBe("abgebrochen");
    expect(chip.textContent).toContain("Planung abgebrochen");

    // Late answer from the cancelled request must be completely discarded.
    await act(async () => resolveVorschlag("Verspätete Antwort"));
    expect(chip.dataset.stand).toBe("abgebrochen");

    await act(async () => chip.click());
    expect(document.body.textContent).toContain("Abgebrochen. Deine Angaben sind alle noch da.");
    expect(document.body.textContent).not.toContain("Verspätete Antwort");
    expect(knopf("Vorschlag holen")!.disabled).toBe(false);
  });

  it("cancels a running planning chat request in the dialog and ignores a late response, with EN labels (3471)", async () => {
    setzeAppSprache("en");
    const { api } = fake();
    let resolveBeraten!: (antwort: string) => void;
    api.tutorBeraten = vi.fn(() => new Promise<string>((r) => (resolveBeraten = r)));

    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <>
          <Statusleiste onWaehle={() => {}} />
          <PlanWizard api={api} startModus="neu" startSchritt={1} onSchliessen={() => {}} />
        </>,
      ),
    );

    const feld = document.querySelector<HTMLInputElement>("[aria-label='Planning chat message']")!;
    await waehle(feld, "Less time this week");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chat-senden']")!.click());
    expect(feld.disabled).toBe(true);

    const abbruch = document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-abbrechen']");
    expect(abbruch).not.toBeNull();
    expect(abbruch!.textContent).toBe("Cancel");

    await act(async () => abbruch!.click());
    expect(feld.disabled).toBe(false);
    expect(document.body.textContent).toContain("Cancelled. All your settings are still here.");

    // Late tutor reply must not be appended after cancellation.
    await act(async () => resolveBeraten("Stale late reply"));
    expect(document.querySelector(".plan-wizard-blase-tutor")).toBeNull();
    expect(document.body.textContent).not.toContain("Stale late reply");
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

  it("shows only one chat/dictation input in Planungs-Chat when Tutor-Begleitung is toggled (3463)", async () => {
    const { api } = fake();
    await oeffne(api);
    await klick("Alles neu planen");
    await klick("Weiter");
    expect(titel()).toBe("Planungs-Chat");

    expect(document.querySelector("[aria-label='Planungs-Chat Nachricht']")).not.toBeNull();
    expect(document.querySelector("[aria-label='Nachricht an Tutor-Begleitung']")).toBeNull();

    await klick("Tutor-Begleitung");
    expect(document.querySelector("[aria-label='Planungs-Chat Nachricht']")).toBeNull();
    expect(document.querySelector("[data-testid='plan-wizard-chat-senden']")).toBeNull();
    const tutorFeld = document.querySelector<HTMLInputElement>("[aria-label='Nachricht an Tutor-Begleitung']")!;
    expect(tutorFeld).not.toBeNull();

    await klick("Prüfung rückt näher");
    expect(tutorFeld.value).toBe("Prüfung rückt näher");

    await klick("Ausblenden");
    expect(document.querySelector("[aria-label='Planungs-Chat Nachricht']")).not.toBeNull();
    expect(document.querySelector("[aria-label='Nachricht an Tutor-Begleitung']")).toBeNull();
  });

  it("hides the list filter input in Planungs-Chat and shows it in Stoff Fach für Fach (3463)", async () => {
    const { api } = fake();
    await oeffne(api);
    await klick("Alles neu planen");

    expect(titel()).toBe("Stoff Fach für Fach");
    expect(document.querySelector("[aria-label='Liste filtern']")).not.toBeNull();

    await klick("Weiter");
    expect(titel()).toBe("Planungs-Chat");
    expect(document.querySelector("[aria-label='Liste filtern']")).toBeNull();

    await klick("Weiter");
    expect(titel()).toBe("Zeit & Lerntage");
    expect(document.querySelector("[aria-label='Liste filtern']")).not.toBeNull();

    await klick("Weiter");
    expect(titel()).toBe("Plan-Vorschlag");
    expect(document.querySelector("[aria-label='Liste filtern']")).not.toBeNull();
  });

  it("keeps explicit flex gap between step number and title in step tabs (3463)", () => {
    const css = readFileSync("src/plan-wizard/plan-wizard.css", "utf8");
    const regel = css.match(/\.plan-wizard-schritte\s+\.chip\s*\{([^}]+)\}/);
    expect(regel).not.toBeNull();
    expect(regel![1]).toMatch(/display:\s*inline-flex;/);
    expect(regel![1]).toMatch(/align-items:\s*center;/);
    expect(regel![1]).toMatch(/gap:\s*var\(--s[12]\);/);
  });
});

describe("PlanWizard Schritt 3 und 4 (PA2-02)", () => {
  const V2: PlanVorschlag = {
    ...VORSCHLAG,
    id: "V2",
    grund: "Freitag bleibt frei",
    vergleich: { ...VORSCHLAG.vergleich, posten: [{ art: "hinzugefuegt", woche: "2026-12-21", fach: "F-T3", posten: { id: "p2", text: "Kapitel 4" } }] },
  };
  const in4 = async (api: PlanWizardApi, modus = "Alles neu planen") => {
    await oeffne(api);
    await klick(modus);
    for (let i = 0; i < 3; i++) await klick("Weiter");
  };
  const bereich = (id: string) => document.querySelector(`[data-testid='${id}']`);
  const feld = (label: string) => document.querySelector<HTMLInputElement>(`[aria-label='${label}']`)!;
  /** Every tutor answer leaves the next proposal; dismissed ones leave the list, as in the core. */
  function mitFolge(folge: PlanVorschlag[]) {
    const { api, log } = fake();
    let offen: PlanVorschlag[] = [];
    api.plan = async () => seite(offen);
    api.tutorFragen = async (text) => {
      log.push(`tutor ${text}`);
      const naechster = folge.shift();
      if (naechster) offen = [...offen, naechster];
      return "Fertig.";
    };
    api.entscheiden = async (id, ja) => {
      log.push(`entscheiden ${id} ${ja}`);
      offen = offen.filter((v) => v.id !== id);
    };
    return { api, log };
  }

  it("step 3 shows the scope of step 1 before any time is handed out", async () => {
    const { api } = fake({ faecher: [T3, MATHE, OPTIK] });
    await oeffne(api);
    await klick("Alles neu planen");
    await waehle(feld("Skript") as unknown as HTMLSelectElement, "durcharbeiten");
    // The read on the next step answers like the core would: with the saved choice.
    const vorher = api.lernmittel;
    api.lernmittel = async (f) => (await vorher(f)).map((l) => (l.datei === "skript.pdf" ? { ...l, entscheidung: "durcharbeiten" as const } : l));
    await klick("Weiter");
    await klick("Weiter");
    const umfang = bereich("plan-wizard-umfang")!;
    expect(umfang.textContent).toContain("2 Fächer · 3 Dokumente · 0 Schwerpunkte");
    expect(umfang.textContent).toContain("3 Dokumente · 1 Prio 1 · 1 ignoriert · 1 noch offen");
    expect(umfang.textContent).not.toContain("Optik");
    const zeit = feld("Wochen-Budget T3");
    expect(umfang.compareDocumentPosition(zeit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await klick("Stoff ändern");
    expect(titel()).toBe("Stoff Fach für Fach");
  });

  it("step 3 adds the budgets up to hours per week and until the exam, live while typing", async () => {
    const { api } = fake({ faecher: [T3, MATHE] });
    await oeffne(api);
    await klick("Alles neu planen");
    await klick("Weiter");
    await klick("Weiter");
    const zeit = () => bereich("plan-wizard-zeit")!.textContent!;
    expect(zeit()).toContain("Ohne Angabe teilt der Tutor selbst auf");
    await waehle(feld("Wochen-Budget T3"), "3,5");
    await waehle(feld("Wochen-Budget MA2"), "1");
    // 120 + 5 x 60 min on six days: 7 h, 70 min a day.
    expect(zeit()).toContain("Pro Woche: 4,5 Lerntage ≈ 5,3 h");
    expect(zeit()).toContain("von 7 h Lernzeit");
    expect(zeit()).toContain("bis zur Prüfung: 6 Lerntage ≈ 7 h"); // 3.5 x 12/7
    await waehle(feld("Lernzeit am Montag in Minuten"), "420");
    expect(zeit()).toContain("von 12 h Lernzeit");
    await waehle(feld("Wochen-Budget MA2"), "4");
    expect(zeit()).toContain("1,5 Lerntage mehr verplant, als deine Woche hat (6 Lerntage)");
    await waehle(feld("Wochen-Budget MA2"), "viel");
    expect(feld("Wochen-Budget MA2").getAttribute("aria-invalid")).toBe("true");
    expect(document.body.textContent).toContain("Bitte eine Zahl von 0 bis 7");
    expect(zeit()).toContain("Pro Woche: 3,5 Lerntage");
  });

  it("step 4 asks with chat, material and time, and applies the proposal once on a double click", async () => {
    const { api, log } = mitFolge([VORSCHLAG]);
    const zu = vi.fn();
    await oeffne(api, zu);
    await klick("Alles neu planen");
    await klick("Weiter");
    await waehle(feld("Planungs-Chat Nachricht"), "Erst Grundlagen");
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-chat-senden']")!.click());
    await klick("Weiter");
    await waehle(feld("Wochen-Budget T3"), "3");
    await klick("Weiter");
    await klick("Vorschlag holen");
    const auftrag = log.find((l) => l.startsWith("tutor "))!;
    for (const teil of ["- Erst Grundlagen", "Ignorieren: Blatt 1", "Mo 120 min, Di 60 min", "Sa frei", "Wochen-Budget: T3: 3 Lerntage"]) expect(auftrag).toContain(teil);
    expect(bereich("plan-wizard-veraltet")).toBeNull();
    const knopfUe = knopf("Plan übernehmen")!;
    await act(async () => {
      knopfUe.click();
      knopfUe.click();
    });
    expect(log.filter((l) => l.startsWith("entscheiden"))).toEqual(["entscheiden V1 true"]);
    expect(zu).toHaveBeenCalledTimes(1);
  });

  it("step 4 refines the proposal with a wish and replaces the old one", async () => {
    const { api, log } = mitFolge([VORSCHLAG, V2]);
    await in4(api);
    expect(document.querySelector("[aria-label='Feinschliff-Wunsch an den Tutor']")).toBeNull();
    await klick("Vorschlag holen");
    await waehle(feld("Feinschliff-Wunsch an den Tutor"), "Freitag frei");
    await klick("Vorschlag anpassen");
    const auftrag = log.filter((l) => l.startsWith("tutor ")).at(-1)!;
    expect(auftrag).toContain("Überarbeite den letzten Vorschlag");
    expect(auftrag).toContain("- Woche 2026-12-21, T3: Blatt 3 (neu)");
    expect(auftrag).toContain("Wunsch: Freitag frei");
    expect(log.at(-1)).toBe("entscheiden V1 false");
    expect(document.body.textContent).toContain("Kapitel 4");
    expect(document.body.textContent).not.toContain("Blatt 3 neu");
    expect(bereich("plan-wizard-veraltet")).toBeNull();
    expect(feld("Feinschliff-Wunsch an den Tutor").value).toBe("");
    await klick("Plan übernehmen");
    expect(log.at(-1)).toBe("entscheiden V2 true");
  });

  it("step 4 jumps back without losing anything and says when the proposal is out of date", async () => {
    const { api } = mitFolge([VORSCHLAG, V2]);
    await in4(api);
    await klick("Vorschlag holen");
    await waehle(feld("Feinschliff-Wunsch an den Tutor"), "Entwurf");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button.verweis")].find((b) => b.textContent === "Zeit & Lerntage")!.click());
    await waehle(feld("Wochen-Budget T3"), "3");
    await klick("Weiter");
    expect(document.body.textContent).toContain("Blatt 3");
    expect(feld("Feinschliff-Wunsch an den Tutor").value).toBe("Entwurf");
    expect(bereich("plan-wizard-veraltet")!.textContent).toContain("etwas geändert");
    await klick("Neuen Vorschlag holen");
    expect(bereich("plan-wizard-veraltet")).toBeNull();
    // All the way back to the first choice and the same way again.
    for (let i = 0; i < 4; i++) await klick("Zurück");
    await klick("Alles neu planen");
    await klick("Weiter");
    await klick("Weiter");
    expect(feld("Wochen-Budget T3").value).toBe("3");
  });

  it("step 4 marks a proposal that was already there", async () => {
    const { api } = fake({ vorschlaege: [VORSCHLAG] });
    await in4(api);
    expect(bereich("plan-wizard-veraltet")!.textContent).toContain("lag schon vor");
  });

  it("step 4 says so when the tutor leaves no proposal and when a proposal is empty", async () => {
    const { api, log } = mitFolge([]);
    await in4(api);
    await klick("Vorschlag holen");
    expect(document.body.textContent).toContain("keinen neuen Vorschlag hinterlegt");
    expect(knopf("Plan übernehmen")!.disabled).toBe(true);
    expect(log.some((l) => l.startsWith("entscheiden"))).toBe(false);
    act(() => root!.unmount());
    wurzel.remove();
    const leer = mitFolge([{ ...VORSCHLAG, vergleich: { neu: false, wochen: [], posten: [] } }]);
    await in4(leer.api);
    await klick("Vorschlag holen");
    expect(document.body.textContent).toContain("ändert keine Woche und keine Aufgabe");
  });

  it("step 4 cancels a running answer and keeps proposal and wish; a real error stays an error", async () => {
    const { api, log } = mitFolge([VORSCHLAG]);
    await in4(api);
    await klick("Vorschlag holen");
    let nein!: (e: unknown) => void;
    api.tutorFragen = () => new Promise((_, r) => (nein = r));
    api.tutorAbbrechen = async () => nein("Abgebrochen.");
    await waehle(feld("Feinschliff-Wunsch an den Tutor"), "Freitag frei");
    await klick("Vorschlag anpassen");
    expect(knopf("Plan übernehmen")!.disabled).toBe(true);
    await klick("Abbrechen");
    expect(document.body.textContent).toContain("Abgebrochen. Deine Angaben sind alle noch da.");
    expect(document.querySelector("[role='alert']")).toBeNull();
    expect(feld("Feinschliff-Wunsch an den Tutor").value).toBe("Freitag frei");
    expect(document.body.textContent).toContain("Blatt 3");
    expect(knopf("Plan übernehmen")!.disabled).toBe(false);

    await klick("Vorschlag anpassen");
    await act(async () => nein("Kein Netz"));
    expect(document.querySelector("[role='alert']")!.textContent).toContain("Kein Netz");
    expect(feld("Feinschliff-Wunsch an den Tutor").value).toBe("Freitag frei");
    expect(log.some((l) => l.startsWith("entscheiden"))).toBe(false);
  });

  it("drops a proposal the core no longer accepts", async () => {
    const { api } = mitFolge([VORSCHLAG]);
    await in4(api);
    await klick("Vorschlag holen");
    api.entscheiden = async () => {
      throw "Der Plan wurde seit diesem Vorschlag geändert.";
    };
    api.plan = async () => seite([]);
    await klick("Plan übernehmen");
    expect(document.querySelector("[role='alert']")!.textContent).toContain("seit diesem Vorschlag geändert");
    expect(knopf("Plan übernehmen")!.disabled).toBe(true);
  });

  it("speaks English in steps 3 and 4", async () => {
    setzeAppSprache("en");
    const { api } = mitFolge([VORSCHLAG]);
    await oeffne(api);
    await klick("Plan everything anew");
    await klick("Next");
    await klick("Next");
    await waehle(feld("Weekly budget T3"), "1.5");
    expect(bereich("plan-wizard-umfang")!.textContent).toContain("1 subject · 3 documents");
    expect(bereich("plan-wizard-zeit")!.textContent).toContain("Per week: 1.5 study days ≈ 1.8 h");
    await klick("Next");
    await klick("Get proposal");
    expect(document.body.textContent).toContain("Why: Exam in 12 days · Priority high · Learning mode Past exams");
    expect(knopf("Apply plan")!.disabled).toBe(false);
  });

  it("speaks English in steps 1 and 2 (EN-07)", async () => {
    setzeAppSprache("en");
    const { api } = mitFolge([VORSCHLAG]);
    await oeffne(api);
    await klick("Plan everything anew");
    expect(document.body.textContent).toContain("Material by subject");
    expect(document.body.textContent).toContain("Subject 1 of 1");
    expect(document.body.textContent).toContain("All documents in Cortex");
    await klick("Next");
    expect(document.body.textContent).toContain("Planning chat");
    expect(document.body.textContent).toContain("Exam is getting closer");
    expect(document.body.textContent).toContain("Skip");
    await klick("Skip");
    expect(titel()).toBe("Time & study days");
  });

  it("lets step 1 pin and clear hauptskriptum directly in the document list and forwards it to planAuftrag (3469)", async () => {
    const T4: FachZeile = {
      id: "F-T4",
      titel: "Theoretische Physik IV",
      kurz: "T4",
      datum: "2027-02-20",
      tage_bis: 30,
      themen: [],
      prio: "hoch",
    };
    const pfad = "10-Theoretische Physik IV/Skriptum Theorie IV (Version 2026-03-16).pdf";
    const { api, log } = fake({
      faecher: [T4],
      dateien: [
        { vaultId: "V1", kennung: "t4-skript", pfad, art: "skript", cortex: "10-Theoretische Physik IV", herkunft: null, da: true },
        { vaultId: "V1", kennung: "t4-fehlt", pfad: "10-Theoretische Physik IV/Fehlt.pdf", art: "skript", cortex: "10-Theoretische Physik IV", herkunft: null, da: false },
        { vaultId: "V1", kennung: "t4-notiz", pfad: "10-Theoretische Physik IV/Notizen.md", art: "notiz", cortex: "10-Theoretische Physik IV", herkunft: null, da: true },
      ],
    });
    await oeffne(api);
    await klick("Alles neu planen");

    // Only present PDFs offer the Hauptskriptum action; missing PDFs and non-PDFs do not.
    const setzenBtn = document.querySelector<HTMLButtonElement>("[data-testid='dok-haupt-setzen-t4-skript']");
    expect(setzenBtn).not.toBeNull();
    expect(document.querySelector("[data-testid='dok-haupt-setzen-t4-fehlt']")).toBeNull();
    expect(document.querySelector("[data-testid='dok-haupt-setzen-t4-notiz']")).toBeNull();
    expect(document.querySelector("[data-testid='dok-haupt-t4-skript']")).toBeNull();

    // Pinning updates quellenRangSetzen, shows the Hauptskriptum badge and switches to the clear button.
    await act(async () => setzenBtn!.click());
    expect(log).toContain(`hauptskriptum F-T4 ${pfad} [${pfad}]`);
    expect(document.querySelector("[data-testid='dok-haupt-t4-skript']")?.textContent).toContain("Hauptskriptum");
    expect(document.querySelector("[data-testid='dok-haupt-entfernen-t4-skript']")).not.toBeNull();

    // Stepping to proposal creation forwards the pinned Hauptskriptum into the tutor prompt.
    await klick("Weiter");
    await klick("Überspringen");
    await klick("Weiter");
    await klick("Vorschlag holen");
    const tutorAufruf = log.find((e) => e.startsWith("tutor "));
    expect(tutorAufruf).toContain("Hauptskriptum (Prio 1): Skriptum Theorie IV (Version 2026-03-16).pdf");

    // Jumping back to step 1 and clearing Hauptskriptum removes the badge and persists null.
    await act(async () => document.querySelector<HTMLButtonElement>("[data-testid='plan-wizard-schritt-0']")!.click());
    const entfernenBtn = document.querySelector<HTMLButtonElement>("[data-testid='dok-haupt-entfernen-t4-skript']")!;
    await act(async () => entfernenBtn.click());
    expect(log).toContain("hauptskriptum F-T4 - []");
    expect(document.querySelector("[data-testid='dok-haupt-t4-skript']")).toBeNull();
    expect(document.querySelector("[data-testid='dok-haupt-setzen-t4-skript']")).not.toBeNull();
  });

  it("preserves existing leseplan rangfolge when pinning hauptskriptum before initial quellenRang loaded (3469)", async () => {
    const { api, log } = fake({
      dateien: [
        { vaultId: "V1", kennung: "skript.pdf", pfad: "T3/Skript.pdf", art: "skript", cortex: "T3", herkunft: null, da: true },
        { vaultId: "V1", kennung: "folien.pdf", pfad: "T3/Folien.pdf", art: "folien", cortex: "T3", herkunft: null, da: true },
      ],
    });
    let aufrufe = 0;
    api.quellenRang = async (fach) => {
      aufrufe += 1;
      // Simulate initial background read failing so quellenRaenge[fach] stays undefined on click.
      if (aufrufe === 1) throw new Error("voruebergehend");
      return { fach, hauptskriptum: null, hat_leseplan: true, quellen: ["T3/Folien.pdf", "T3/Skript.pdf"] };
    };
    await oeffne(api);
    await klick("Alles neu planen");

    const setzenBtn = document.querySelector<HTMLButtonElement>("[data-testid='dok-haupt-setzen-skript.pdf']")!;
    await act(async () => setzenBtn.click());
    expect(log).toContain("hauptskriptum F-T3 T3/Skript.pdf [T3/Skript.pdf,T3/Folien.pdf]");
  });
});
