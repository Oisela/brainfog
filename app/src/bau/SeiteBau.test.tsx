// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Baustand } from "../../../typen/Baustand";
import type { BauAgent } from "../../../typen/BauAgent";
import { alterText, BauAnsicht, BauKopf, SeiteBau, wann } from "./SeiteBau";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

const agent = (a: Partial<BauAgent>): BauAgent => ({
  art: "general-purpose",
  aufgabe: null,
  modell: "claude-opus-5-5",
  stufe: "medium",
  start: "2026-11-11T09:19:44.483Z",
  ende: null,
  zustand: "laeuft",
  still_min: 3,
  ...a,
});

const LEER: Baustand = {
  bau: null,
  bau_alter_min: null,
  guthaben: null,
  guthaben_alter_min: null,
  pausiert: false,
  meldungen: [],
};

const GEFUELLT: Baustand = {
  ...LEER,
  bau_alter_min: 12,
  pausiert: true,
  bau: {
    stand: "2026-11-11T09:41:11+00:00",
    agenten: [
      agent({ aufgabe: "Bauer: BUEHNE-8 Claude sieht die Bühne" }),
      agent({ aufgabe: "Prüfer #250", zustand: "unklar", still_min: 52 }),
    ],
    agenten_verlauf: [
      agent({
        aufgabe: "Prüfer #261",
        zustand: "fertig",
        ende: "2026-11-11T09:25:27.618Z",
      }),
    ],
    laeufer: [
      {
        modell: "Standard",
        ordner: "wt-handschrift-1",
        rolle: "Helfer",
        seit_min: 42,
      },
    ],
    in_arbeit: [
      {
        repo: "lernplattform",
        nr: 261,
        titel: "feat(scripts): Ablauf-Skripte",
        url: "https://github.com/Oisela/lernplattform/pull/261",
        branch: "claude/ablauf-skripte",
        entwurf: true,
        urteil: "nachbessern, Test fehlt",
      },
    ],
    gebaut: [
      {
        repo: "lernplattform",
        nr: 256,
        titel: "docs(ablauf): Auto-Merge",
        am: "2026-11-11T09:22:02Z",
        url: "https://github.com/Oisela/lernplattform/pull/256",
      },
    ],
    warteschlange: [{ id: "PRUEFUNG-LINK-VERDECKT", titel: "Link verdeckt die Prüfung" }],
    release: {
      letzte: "v0.4.9",
      naechste: "v0.4.10",
      aenderungen_seit: 4,
      beispiele: ["8021a94 feat(app): Markieren"],
      inhalt_naechste: [{ nr: 182, titel: "feat(app): markierten Text an den Tutor schicken" }],
      hinweis: null,
    },
    antigravity_laeuft: true,
    platte_prozent: 61,
    stuecke: [],
    alarme: [],
  },
  guthaben_alter_min: 30,
  guthaben: {
    stand: "2026-11-11T09:30:00+00:00",
    claude: {
      fuenf_h_verbraucht: 33,
      fuenf_h_reset: "Nov 11, 2:20pm (Europe/Vienna)",
      woche_verbraucht: 92,
      woche_reset: "Nov 13, 3pm (Europe/Vienna)",
    },
    antigravity: {
      argon: {
        fuenf_h_uebrig: null,
        fuenf_h_reset: null,
        woche_uebrig: 0,
        woche_reset: "2026-11-14T14:04:25Z",
      },
      gemini: {
        fuenf_h_uebrig: 100,
        fuenf_h_reset: "2026-11-11T14:41:19Z",
        woche_uebrig: 14,
        woche_reset: "2026-11-14T11:59:00Z",
      },
    },
  },
};

const guthabenZeilen = (ziel: HTMLElement) => [...ziel.querySelectorAll<HTMLElement>("[data-guthaben]")];

describe("alterText", () => {
  it("sagt Minuten und Stunden in Worten", () => {
    expect(alterText(0)).toBe("Stand gerade eben");
    expect(alterText(1)).toBe("Stand vor 1 Minute");
    expect(alterText(59)).toBe("Stand vor 59 Minuten");
    expect(alterText(60)).toBe("Stand vor 1 Stunde");
    expect(alterText(150)).toBe("Stand vor 2 Stunden");
  });
});

describe("wann", () => {
  const JETZT = new Date("2026-11-11T10:00:00Z");

  it("formatiert Claude-Code-Rücksetzzeiten auf Deutsch", () => {
    expect(wann("Nov 11, 2:20pm (Europe/Vienna)", JETZT)).toBe("heute 14:20");
    expect(wann("Nov 13, 3pm (Europe/Vienna)", JETZT)).toBe("13. 11. 2026");
    expect(wann("Nov 12, 11:30am", JETZT)).toBe("12. 11. 2026");
  });

  it("formatiert ISO-Zeitpunkte auf Deutsch", () => {
    expect(wann("2026-11-14T11:59:00Z", JETZT)).toBe("14. 11. 2026");
  });

  it("gibt nicht parsebare Texte unverändert zurück", () => {
    expect(wann("unbekannt", JETZT)).toBe("unbekannt");
  });
});

describe("BauAnsicht", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  const rendere = (stand: Baustand) => act(() => root.render(<BauAnsicht stand={stand} jetzt={new Date("2026-11-11T10:00:00Z")} />));

  it("zeigt ohne Datei einen Satz statt leerer Listen", () => {
    rendere(LEER);
    expect(ziel.querySelectorAll("li")).toHaveLength(0);
    expect(ziel.textContent).toContain("Kein Bau-Stand auf diesem Gerät");
    expect(ziel.textContent).toContain("nur auf dem Bau-PC");
    expect(ziel.querySelector(".fehler, [role=alert]")).toBeNull();
  });

  it("opens a PR link through the shell and shows when that fails (Karte 1343)", async () => {
    rendere(GEFUELLT);
    const link = [...ziel.querySelectorAll("a")].find((a) => a.textContent === "feat(scripts): Ablauf-Skripte")!;
    vi.mocked(invoke).mockClear();
    await act(async () => link.click());
    expect(invoke).toHaveBeenCalledWith("buehne_link_oeffnen", { url: "https://github.com/Oisela/lernplattform/pull/261" });
    expect(ziel.querySelector("[role=alert]")).toBeNull();

    vi.mocked(invoke).mockRejectedValueOnce("kein Browser");
    await act(async () => link.click());
    expect(ziel.querySelector("[role=alert]")?.textContent).toBe("Link ließ sich nicht öffnen: kein Browser");
  });

  it("zeigt laufende, unklare und fertige Agenten, Helfer und offene PRs", () => {
    rendere(GEFUELLT);
    // The age of bau.json moved to the head line (BauKopf).
    expect(ziel.textContent).not.toContain("Stand vor 12 Minuten");
    expect(ziel.textContent).toContain("Bauen pausiert");

    const zeilen = [...ziel.querySelectorAll<HTMLElement>("[data-zustand]")];
    const zustand = (text: string) => zeilen.find((z) => z.textContent?.includes(text))?.dataset.zustand;
    expect(zustand("BUEHNE-8")).toBe("laeuft");
    // No agent type chip ("general-purpose"): the task line already names the role.
    expect(ziel.textContent).not.toContain("general-purpose");
    expect(zustand("Prüfer #250")).toBe("unklar");
    expect(zustand("Helfer")).toBe("laeuft");
    expect(zustand("Prüfer #261")).toBe("fertig");
    expect(ziel.querySelector('[data-zustand="unklar"] .status-hilfe')?.textContent).toBe("unklar");
    expect(ziel.textContent).toContain("still seit 52 min");

    // The 48-hour history starts closed.
    const verlauf = ziel.querySelector("details");
    expect(verlauf?.open).toBe(false);
    expect(verlauf?.textContent).toContain("Prüfer #261");

    const link = ziel.querySelector<HTMLAnchorElement>("a[href='https://github.com/Oisela/lernplattform/pull/261']");
    expect(link?.textContent).toBe("feat(scripts): Ablauf-Skripte");
    expect(ziel.textContent).toContain("Entwurf");
    expect(ziel.textContent).toContain("nachbessern, Test fehlt");
  });

  it("sagt es, wenn nichts läuft und kein PR offen ist", () => {
    rendere({
      ...GEFUELLT,
      pausiert: false,
      bau: {
        ...GEFUELLT.bau!,
        agenten: [],
        laeufer: [],
        agenten_verlauf: [],
        in_arbeit: [],
        gebaut: [],
        warteschlange: [],
      },
    });
    expect(ziel.textContent).toContain("Gerade läuft kein Agent.");
    expect(ziel.textContent).toContain("Keine offenen PRs.");
    expect(ziel.textContent).not.toContain("Bauen pausiert");
    expect(ziel.querySelector("details")).toBeNull();
  });

  it("zeigt Guthaben mit Richtung, Rücksetzzeit und fast leer nur, wo es knapp ist", () => {
    rendere(GEFUELLT);
    const zeilen = guthabenZeilen(ziel);
    const zeile = (name: string) => zeilen.find((z) => z.dataset.guthaben === name);
    expect(zeilen.map((z) => z.dataset.guthaben)).toEqual(["Claude, 5 h", "Claude, Woche", "Argon, Woche", "Gemini, 5 h", "Gemini, Woche"]);
    expect(zeile("Claude, 5 h")?.textContent).toContain("33 % verbraucht");
    expect(zeile("Claude, 5 h")?.textContent).toContain("neu ab heute 14:20");
    expect(zeile("Claude, 5 h")?.textContent).not.toContain("Nov");
    expect(zeile("Claude, Woche")?.textContent).toContain("neu ab 13. 11. 2026");
    expect(zeile("Gemini, Woche")?.textContent).toContain("14 % übrig");
    expect(zeile("Gemini, 5 h")?.textContent).toContain("neu ab heute");
    expect(zeile("Claude, Woche")?.querySelector(".status")?.textContent).toBe("fast leer");
    expect(zeile("Argon, Woche")?.querySelector(".status")?.textContent).toBe("leer");
    expect(zeile("Claude, 5 h")?.querySelector(".status")).toBeNull();
    expect(zeile("Gemini, Woche")?.querySelector(".status")).toBeNull();
    // A missing value shows nothing, not 0 %.
    expect(ziel.textContent).not.toContain("Argon, 5 h");
    // The bar always shows what is left, also for Claude (92 % used = 8 % left).
    const balken = (name: string) => zeile(name)?.querySelector<HTMLElement>("[role=meter]");
    expect(balken("Claude, Woche")?.getAttribute("aria-valuenow")).toBe("8");
    expect(balken("Claude, Woche")?.getAttribute("aria-label")).toBe("Claude, Woche übrig");
    expect(balken("Claude, Woche")?.querySelector("i")?.style.width).toBe("8%");
    expect(balken("Gemini, Woche")?.getAttribute("aria-valuenow")).toBe("14");
    expect(zeile("Claude, Woche")?.textContent).toContain("92 % verbraucht");
    expect(ziel.textContent).toContain("Stand vor 30 Minuten");
  });

  it("trennt das Guthaben in drei Blöcke je Anbieter, auch wenn einer keinen Wert hat", () => {
    rendere(GEFUELLT);
    const block = (id: string) => ziel.querySelector<HTMLElement>(`[data-anbieter=${id}]`)!;
    expect([...ziel.querySelectorAll("[data-anbieter] h4")].map((h) => h.textContent)).toEqual(["Claude", "Gemini (Antigravity)", "OpenAI"]);
    expect(guthabenZeilen(block("claude")).map((z) => z.dataset.guthaben)).toEqual(["Claude, 5 h", "Claude, Woche"]);
    expect(guthabenZeilen(block("gemini")).map((z) => z.dataset.guthaben)).toEqual(["Argon, Woche", "Gemini, 5 h", "Gemini, Woche"]);
    // No source reads OpenAI yet: the block says so instead of vanishing or showing 0 %.
    expect(guthabenZeilen(block("openai"))).toHaveLength(0);
    expect(block("openai").textContent).toContain("Kein Wert lesbar.");
  });

  it("zeigt Warteschlange, zuletzt gebaut, nächste Version und Platte", () => {
    rendere(GEFUELLT);
    expect(ziel.textContent).toContain("Platte 61 % belegt");
    expect(ziel.textContent).toContain("Nächste Version v0.4.10");
    expect(ziel.textContent).toContain("4 Änderungen seit v0.4.9");
    expect(ziel.textContent).toContain("#182 feat(app): markierten Text an den Tutor schicken");
    expect(ziel.textContent).not.toContain("8021a94");
    const zu = [...ziel.querySelectorAll("details")].filter((d) => !d.open).map((d) => d.querySelector("summary")?.textContent);
    expect(zu).toEqual(["Verlauf 48 h 1", "Warteschlange 1", "Zuletzt gebaut 1"]);
    expect(ziel.textContent).toContain("PRUEFUNG-LINK-VERDECKT");
    expect(ziel.querySelector("a[href='https://github.com/Oisela/lernplattform/pull/256']")?.textContent).toBe("docs(ablauf): Auto-Merge");
  });

  it("zeigt ohne bau.json trotzdem das Guthaben", () => {
    rendere({ ...GEFUELLT, bau: null, bau_alter_min: null, pausiert: false });
    expect(ziel.textContent).toContain("Kein Bau-Stand auf diesem Gerät");
    expect(guthabenZeilen(ziel)).toHaveLength(5);
  });

  it("sagt mit einem Halbsatz, wenn guthaben.json fehlt", () => {
    rendere({ ...GEFUELLT, guthaben: null, guthaben_alter_min: null });
    expect(guthabenZeilen(ziel)).toHaveLength(0);
    expect(ziel.textContent).toContain("Guthaben unbekannt, guthaben.json fehlt.");
    expect(ziel.textContent).toContain("Offene PRs");
  });

  it("zeigt ohne beide Dateien nur den einen Satz", () => {
    rendere(LEER);
    expect(ziel.textContent).not.toContain("Guthaben");
  });

  it("nennt das Guthaben-Alter nicht, wenn es dem Kopf gleicht", () => {
    rendere({ ...GEFUELLT, guthaben_alter_min: 12 });
    expect(ziel.textContent).not.toContain("Stand vor 12 Minuten");
  });

  it("nennt ein sehr altes Guthaben in Tagen", () => {
    rendere({ ...GEFUELLT, guthaben_alter_min: 4 * 24 * 60 });
    expect(ziel.textContent).toContain("Stand vor 4 Tagen");
  });
});

describe("BauKopf", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ziel = document.createElement("div");
    root = createRoot(ziel);
  });

  afterEach(() => act(() => root.unmount()));

  // Local times, so the test does not depend on the machine's time zone.
  const JETZT = new Date(2026, 10, 11, 9, 53);
  const rendere = (stand: Baustand | null) => act(() => root.render(<BauKopf stand={stand} jetzt={JETZT} />));
  const mitStand = (b: Partial<NonNullable<Baustand["bau"]>>, alter = 12): Baustand => ({
    ...GEFUELLT,
    bau_alter_min: alter,
    bau: { ...GEFUELLT.bau!, stand: new Date(2026, 10, 11, 9, 41).toISOString(), ...b },
  });

  it("sagt, von wann der Stand ist und dass gerade gearbeitet wird", () => {
    rendere(mitStand({}));
    expect(ziel.textContent).toBe("Stand heute 09:41, vor 12 Minuten · läuft (2)");
    expect(ziel.querySelector(".status-laeuft")).not.toBeNull();
  });

  it("sagt ruht, wenn kein Agent und kein Helfer läuft", () => {
    rendere(mitStand({ agenten: [agent({ zustand: "unklar" })], laeufer: [] }));
    expect(ziel.textContent).toContain("ruht");
    expect(ziel.textContent).not.toContain("läuft");
  });

  it("nennt einen sehr alten Stand mit Datum und in Tagen", () => {
    rendere(mitStand({ stand: new Date(2026, 10, 6, 9, 41).toISOString() }, 5 * 24 * 60));
    expect(ziel.textContent).toContain("Stand 6. 11. 2026, vor 5 Tagen");
  });

  it("zeigt nichts ohne bau.json oder ohne Zeitstempel", () => {
    rendere(LEER);
    expect(ziel.textContent).toBe("");
    rendere(mitStand({ stand: null }, 12));
    expect(ziel.textContent).toBe("");
  });
});

describe("SeiteBau", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("nutzt als Karte die volle Breite", async () => {
    await act(async () => root.render(<SeiteBau />));
    const section = ziel.querySelector("section");
    expect(section?.classList.contains("breit")).toBe(true);
  });
});
