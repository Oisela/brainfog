// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  quellenRang,
  quellenRangSetzen,
  skriptCacheLesen,
  skriptCacheStatus,
  skriptNotationsDeltaSetzen,
  skriptVorverarbeiten,
  type QuellenRang,
  type SkriptCache,
  type SkriptVorverarbeitungStatus,
} from "./befehle";
import { QuellenPriorisierung } from "./CortexEinstellungen";

const store = vi.hoisted(() => ({
  rang: {
    fach: "optik",
    hauptskriptum: "Optik/Kurs.pdf",
    hat_leseplan: true,
    quellen: ["Optik/Kurs.pdf", "Folien.pdf", "Uebung.pdf"],
  } as QuellenRang,
  caches: {} as Record<string, SkriptCache>,
  status: {} as Record<string, SkriptVorverarbeitungStatus>,
}));

vi.mock("./befehle", async (original) => ({
  ...(await original<typeof import("./befehle")>()),
  quellenRang: vi.fn(async () => ({ ...store.rang, quellen: [...store.rang.quellen] })),
  quellenRangSetzen: vi.fn(async (fach: string, quellen: string[], hauptskriptum: string | null) => {
    store.rang = { fach, hauptskriptum, hat_leseplan: true, quellen: [...quellen] };
    return { ...store.rang, quellen: [...store.rang.quellen] };
  }),
  skriptCacheStatus: vi.fn(async (quelle: string): Promise<SkriptVorverarbeitungStatus> => {
    const s = store.status[quelle];
    if (s) return { ...s };
    return {
      quelle,
      status: "fehlt",
      stempel_aktuell: "1-2",
      stempel_cache: null,
      hat_notations_delta: false,
      hat_toc: false,
      toc_eintraege: 0,
      formeln_anzahl: 0,
    };
  }),
  skriptCacheLesen: vi.fn(async (quelle: string) => store.caches[quelle] ?? null),
  skriptNotationsDeltaSetzen: vi.fn(async (quelle: string, zeilen: string[]) => {
    const sauber = zeilen.map((z) => z.trim()).filter(Boolean);
    store.status[quelle] = {
      quelle,
      status: "aktuell",
      stempel_aktuell: "1-2",
      stempel_cache: "1-2",
      hat_notations_delta: sauber.length > 0,
      hat_toc: (store.caches[quelle]?.toc?.length ?? 0) > 0,
      toc_eintraege: store.caches[quelle]?.toc?.length ?? 0,
      formeln_anzahl: store.caches[quelle]?.formeln?.length ?? 0,
    };
    store.caches[quelle] = {
      schema: 1,
      quelle,
      stempel: "1-2",
      seiten: 10,
      notations_delta: sauber,
      toc: store.caches[quelle]?.toc ?? [],
      toc_herkunft: "lesezeichen",
      formeln: store.caches[quelle]?.formeln ?? [],
    };
    return sauber;
  }),
  skriptVorverarbeiten: vi.fn(async (quelle: string): Promise<SkriptCache> => {
    const cache: SkriptCache = {
      schema: 1,
      quelle,
      stempel: "1-2",
      seiten: 10,
      notations_delta: ["U statt V"],
      toc: [{ titel: "1 Grundlagen", ebene: 1, von: 1, bis: 10 }],
      toc_herkunft: "lesezeichen",
      formeln: [{ art: "formel", titel: "Gleichung (1)", seite: 2 }],
    };
    store.caches[quelle] = cache;
    store.status[quelle] = {
      quelle,
      status: "aktuell",
      stempel_aktuell: "1-2",
      stempel_cache: "1-2",
      hat_notations_delta: true,
      hat_toc: true,
      toc_eintraege: 1,
      formeln_anzahl: 1,
    };
    return cache;
  }),
  kapitelGraphLesen: vi.fn(async (quelle: string) => ({
    schema: 1,
    quelle,
    stempel: "1-2",
    toc_stempel: "abc",
    herkunft: "toc_regel",
    knoten: [],
    kanten: [{ von: "k1", nach: "k2", grund: "vorheriges Hauptkapitel" }],
  })),
  sitzungSteckbriefLesen: vi.fn(async () => null),
}));

async function zeige(el: React.ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  return {
    wurzel,
    weg: async () => {
      await act(async () => root.unmount());
      wurzel.remove();
    },
  };
}

describe("QuellenPriorisierung", () => {
  beforeEach(() => {
    store.rang = {
      fach: "optik",
      hauptskriptum: "Optik/Kurs.pdf",
      hat_leseplan: true,
      quellen: ["Optik/Kurs.pdf", "Folien.pdf", "Uebung.pdf"],
    };
    store.caches = {
      "Optik/Kurs.pdf": {
        schema: 1,
        quelle: "Optik/Kurs.pdf",
        stempel: "1-2",
        seiten: 20,
        notations_delta: ["Phi statt V"],
        toc: [
          { titel: "1 Strahlen", ebene: 1, von: 1, bis: 8 },
          { titel: "2 Wellen", ebene: 1, von: 9, bis: 20 },
        ],
        toc_herkunft: "lesezeichen",
        formeln: [{ art: "satz", titel: "Fermat", seite: 3 }],
      },
    };
    store.status = {
      "Optik/Kurs.pdf": {
        quelle: "Optik/Kurs.pdf",
        status: "aktuell",
        stempel_aktuell: "1-2",
        stempel_cache: "1-2",
        hat_notations_delta: true,
        hat_toc: true,
        toc_eintraege: 2,
        formeln_anzahl: 1,
      },
    };
    vi.mocked(quellenRang).mockClear();
    vi.mocked(quellenRangSetzen).mockClear();
    vi.mocked(skriptCacheStatus).mockClear();
    vi.mocked(skriptCacheLesen).mockClear();
    vi.mocked(skriptNotationsDeltaSetzen).mockClear();
    vi.mocked(skriptVorverarbeiten).mockClear();
  });

  it("shows assigned PDF sources in priority order with Hauptskriptum on Prio 1", async () => {
    const { wurzel, weg } = await zeige(<QuellenPriorisierung fachId="optik" />);
    const zeilen = [...wurzel.querySelectorAll<HTMLLIElement>("li.cortex-quelle")];
    expect(zeilen).toHaveLength(3);
    expect(zeilen[0].textContent).toContain("Prio 1 · Hauptskriptum");
    expect(zeilen[0].textContent).toContain("Kurs.pdf");
    expect(zeilen[0].textContent).toContain("Optik/Kurs.pdf");
    expect(zeilen[1].textContent).toContain("Prio 2");
    expect(zeilen[1].textContent).toContain("Folien.pdf");
    expect(zeilen[2].textContent).toContain("Prio 3");
    expect(zeilen[2].textContent).toContain("Uebung.pdf");
    expect(zeilen[0].querySelector<HTMLButtonElement>('button[aria-label="Kurs.pdf nach oben (Alt+↑)"]')!.disabled).toBe(true);
    expect(zeilen[2].querySelector<HTMLButtonElement>('button[aria-label="Uebung.pdf nach unten (Alt+↓)"]')!.disabled).toBe(true);
    expect(zeilen[0].textContent).not.toContain("Als Hauptskriptum (Prio 1) setzen");
    expect(zeilen[1].textContent).toContain("Als Hauptskriptum (Prio 1) setzen");
    await weg();
  });

  it("moves sources up and down via button and Alt+Arrow keyboard and keeps Prio 1 consistent", async () => {
    const onGeaendert = vi.fn();
    const { wurzel, weg } = await zeige(<QuellenPriorisierung fachId="optik" onGeaendert={onGeaendert} />);

    // Move Folien.pdf up to Prio 1: pinned Hauptskriptum moves with Prio 1 so reload keeps the order.
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="Folien.pdf nach oben (Alt+↑)"]')!.click());
    expect(quellenRangSetzen).toHaveBeenCalledWith("optik", ["Folien.pdf", "Optik/Kurs.pdf", "Uebung.pdf"], "Folien.pdf");
    expect(onGeaendert).toHaveBeenCalledTimes(1);
    expect(wurzel.textContent).toContain("Rangfolge gespeichert.");

    // Alt+ArrowDown on Folien.pdf moves it back down to Prio 2.
    const erste = wurzel.querySelector<HTMLLIElement>('li.cortex-quelle[data-quelle="Folien.pdf"]')!;
    await act(async () => {
      erste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
    });
    expect(quellenRangSetzen).toHaveBeenLastCalledWith("optik", ["Optik/Kurs.pdf", "Folien.pdf", "Uebung.pdf"], "Optik/Kurs.pdf");
    expect(onGeaendert).toHaveBeenCalledTimes(2);
    await weg();
  });

  it("promotes a source to Hauptskriptum (Prio 1)", async () => {
    const { wurzel, weg } = await zeige(<QuellenPriorisierung fachId="optik" />);
    const zeile = wurzel.querySelector<HTMLLIElement>('li.cortex-quelle[data-quelle="Uebung.pdf"]')!;
    const knopf = [...zeile.querySelectorAll("button")].find((b) => b.textContent === "Als Hauptskriptum (Prio 1) setzen")!;
    await act(async () => knopf.click());
    expect(quellenRangSetzen).toHaveBeenCalledWith("optik", ["Uebung.pdf", "Optik/Kurs.pdf", "Folien.pdf"], "Uebung.pdf");
    expect(wurzel.querySelector<HTMLLIElement>("li.cortex-quelle")!.textContent).toContain("Prio 1 · Hauptskriptum");
    expect(wurzel.querySelector<HTMLLIElement>("li.cortex-quelle")!.textContent).toContain("Uebung.pdf");
    expect(wurzel.textContent).toContain("Hauptskriptum gespeichert.");
    await weg();
  });

  it("does not overwrite order and shows alert when saving fails", async () => {
    vi.mocked(quellenRangSetzen).mockRejectedValueOnce("Leseplan konnte nicht geschrieben werden.");
    const { wurzel, weg } = await zeige(<QuellenPriorisierung fachId="optik" />);
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="Folien.pdf nach oben (Alt+↑)"]')!.click());
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Leseplan konnte nicht geschrieben werden.");
    expect(wurzel.querySelector<HTMLLIElement>("li.cortex-quelle")!.textContent).toContain("Kurs.pdf");
    await weg();
  });

  it("shows empty and load-error states", async () => {
    store.rang = { fach: "optik", hauptskriptum: null, hat_leseplan: false, quellen: [] };
    const leer = await zeige(<QuellenPriorisierung fachId="optik" />);
    expect(leer.wurzel.textContent).toContain("Noch keine PDF-Quellen zugeordnet");
    await leer.weg();

    vi.mocked(quellenRang).mockRejectedValueOnce("Vault fehlt.");
    const kaputt = await zeige(<QuellenPriorisierung fachId="optik" />);
    expect(kaputt.wurzel.querySelector('[role="alert"]')?.textContent).toContain("Vault fehlt.");
    await kaputt.weg();
  });

  it("keeps hauptskriptum null when reordering without a pinned Hauptskriptum", async () => {
    store.rang = { fach: "optik", hauptskriptum: null, hat_leseplan: true, quellen: ["A.pdf", "B.pdf"] };
    const { wurzel, weg } = await zeige(<QuellenPriorisierung fachId="optik" />);
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="B.pdf nach oben (Alt+↑)"]')!.click());
    expect(quellenRangSetzen).toHaveBeenCalledWith("optik", ["B.pdf", "A.pdf"], null);
    expect(skriptVorverarbeiten).not.toHaveBeenCalled();
    await weg();
  });

  it("shows script cache status, auto-triggers preprocessing on new Hauptskriptum, and saves corrected notation delta", async () => {
    const { wurzel, weg } = await zeige(<QuellenPriorisierung fachId="optik" />);
    expect(wurzel.querySelector('[data-testid="skript-cache-status"]')?.textContent).toContain(
      "Skript-Cache aktuell (2 Kap., 1 Formeln, 1 Voraussetzungen)",
    );
    expect(skriptVorverarbeiten).not.toHaveBeenCalled();

    // Promoting a script without a cache automatically triggers `skript_vorverarbeiten`.
    const zeile = wurzel.querySelector<HTMLLIElement>('li.cortex-quelle[data-quelle="Uebung.pdf"]')!;
    const setzen = [...zeile.querySelectorAll("button")].find((b) => b.textContent === "Als Hauptskriptum (Prio 1) setzen")!;
    await act(async () => setzen.click());
    expect(skriptVorverarbeiten).toHaveBeenCalledWith("Uebung.pdf", undefined, undefined);
    expect(wurzel.querySelector('[data-testid="skript-cache-status"]')?.textContent).toContain(
      "Skript-Cache aktuell (1 Kap., 1 Formeln, 1 Voraussetzungen)",
    );

    // Moving back to an already-current script does not re-run preprocessing.
    vi.mocked(skriptVorverarbeiten).mockClear();
    const kursZeile = wurzel.querySelector<HTMLLIElement>('li.cortex-quelle[data-quelle="Optik/Kurs.pdf"]')!;
    const zurueck = [...kursZeile.querySelectorAll("button")].find((b) => b.textContent === "Als Hauptskriptum (Prio 1) setzen")!;
    await act(async () => zurueck.click());
    expect(skriptVorverarbeiten).not.toHaveBeenCalled();

    // Open notation editor, edit lines, fail once, then succeed.
    const knopf = (text: string) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent === text)!;
    await act(async () => knopf("Notation korrigieren").click());
    const formular = wurzel.querySelector<HTMLFormElement>("form")!;
    expect(formular.classList.contains("cortex-notations-delta")).toBe(true);
    expect(formular.classList.contains("stapel")).toBe(false);
    const cortexCss = readFileSync("src/cortex/cortex.css", "utf8");
    expect(cortexCss).toMatch(/\.cortex-notations-delta\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/);
    expect(cortexCss).toMatch(/\.cortex-notations-delta\s+textarea\s*\{[^}]*width:\s*100%;/);
    const feld = wurzel.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(feld.value).toBe("Phi statt V");
    const tippe = async (wert: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, wert);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await tippe("U statt V\n\nGauß-Einheiten");
    vi.mocked(skriptNotationsDeltaSetzen).mockRejectedValueOnce("Maximal 12 Zeilen.");
    await act(async () => knopf("Notation speichern").click());
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Maximal 12 Zeilen.");
    expect(wurzel.querySelector("textarea")).not.toBeNull();

    await act(async () => knopf("Notation speichern").click());
    expect(skriptNotationsDeltaSetzen).toHaveBeenLastCalledWith("Optik/Kurs.pdf", ["U statt V", "Gauß-Einheiten"], undefined, undefined);
    expect(wurzel.querySelector("textarea")).toBeNull();
    expect(wurzel.textContent).toContain("Notations-Delta gespeichert.");
    await weg();

    // Stale cache shows status and runs preprocessing when clicked manually.
    store.status["Optik/Kurs.pdf"] = {
      quelle: "Optik/Kurs.pdf",
      status: "veraltet",
      stempel_aktuell: "3-4",
      stempel_cache: "1-2",
      hat_notations_delta: true,
      hat_toc: true,
      toc_eintraege: 2,
      formeln_anzahl: 1,
    };
    const veraltet = await zeige(<QuellenPriorisierung fachId="optik" />);
    expect(veraltet.wurzel.querySelector('[data-testid="skript-cache-status"]')?.textContent).toContain("Skript-Cache veraltet");
    expect(skriptVorverarbeiten).not.toHaveBeenCalled();
    const vorb = [...veraltet.wurzel.querySelectorAll("button")].find((b) => b.textContent === "Vorbereiten")!;
    await act(async () => vorb.click());
    expect(skriptVorverarbeiten).toHaveBeenCalledWith("Optik/Kurs.pdf", undefined, undefined);
    expect(veraltet.wurzel.querySelector('[data-testid="skript-cache-status"]')?.textContent).toContain(
      "Skript-Cache aktuell (1 Kap., 1 Formeln, 1 Voraussetzungen)",
    );
    await veraltet.weg();
  });

  it("forwards dateiVault and cortexOrdner to skriptVorverarbeiten and skriptNotationsDeltaSetzen", async () => {
    const { wurzel, weg } = await zeige(
      <QuellenPriorisierung fachId="optik" dateiVault="vault-1" cortexOrdner="Optik" />,
    );
    const knopf = (text: string) => [...wurzel.querySelectorAll("button")].find((b) => b.textContent === text)!;

    // Auto-triggered preprocessing on promoting a new Hauptskriptum forwards vault and folder.
    const zeile = wurzel.querySelector<HTMLLIElement>('li.cortex-quelle[data-quelle="Uebung.pdf"]')!;
    const setzen = [...zeile.querySelectorAll("button")].find((b) => b.textContent === "Als Hauptskriptum (Prio 1) setzen")!;
    await act(async () => setzen.click());
    expect(skriptVorverarbeiten).toHaveBeenCalledWith("Uebung.pdf", "vault-1", "Optik");

    // Manual re-analysis forwards vault and folder as well.
    vi.mocked(skriptVorverarbeiten).mockClear();
    await act(async () => knopf("Neu analysieren").click());
    expect(skriptVorverarbeiten).toHaveBeenCalledWith("Uebung.pdf", "vault-1", "Optik");

    // Saving a manual notation correction forwards vault and folder so mathe_kontext.notations_delta updates.
    await act(async () => knopf("Notation korrigieren").click());
    const feld = wurzel.querySelector<HTMLTextAreaElement>("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Phi statt U");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Notation speichern").click());
    expect(skriptNotationsDeltaSetzen).toHaveBeenLastCalledWith("Uebung.pdf", ["Phi statt U"], "vault-1", "Optik");
    await weg();
  });
});
