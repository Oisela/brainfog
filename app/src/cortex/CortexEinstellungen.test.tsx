// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { quellenRang, quellenRangSetzen, type QuellenRang } from "./befehle";
import { QuellenPriorisierung } from "./CortexEinstellungen";

const store = vi.hoisted(() => ({
  rang: {
    fach: "optik",
    hauptskriptum: "Optik/Kurs.pdf",
    hat_leseplan: true,
    quellen: ["Optik/Kurs.pdf", "Folien.pdf", "Uebung.pdf"],
  } as QuellenRang,
}));

vi.mock("./befehle", async (original) => ({
  ...(await original<typeof import("./befehle")>()),
  quellenRang: vi.fn(async () => ({ ...store.rang, quellen: [...store.rang.quellen] })),
  quellenRangSetzen: vi.fn(async (fach: string, quellen: string[], hauptskriptum: string | null) => {
    store.rang = { fach, hauptskriptum, hat_leseplan: true, quellen: [...quellen] };
    return { ...store.rang, quellen: [...store.rang.quellen] };
  }),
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
    vi.mocked(quellenRang).mockClear();
    vi.mocked(quellenRangSetzen).mockClear();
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
    await weg();
  });
});
