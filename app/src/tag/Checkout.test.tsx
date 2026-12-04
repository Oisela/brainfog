// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { BisMorgen, Checkout } from "./Checkout";
import { FAECHER, fakeApi, punkt } from "./testhilfe";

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
  await act(async () =>
    root!.render(<Checkout datum="Freitag, 11. Dezember" faecher={FAECHER} onFertig={onFertig} onAbbrechen={() => {}} api={api} />),
  );
}

async function tippe(feld: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Check-out (0.8.20, S1)", () => {
  it("shows only what was done, one tick each, and the week's bar (Testpunkt 15)", async () => {
    const { api } = fakeApi(
      {},
      {
        geschafft: [punkt("A", "Blatt 2 · 2.3")],
        dazugekommen: { anfaenge_allein: 0, durchgerechnet_allein: 0, karten: 12, themen_neu: 0, lektionen_fertig: 0 },
      },
    );
    await zeige(api);
    const liste = wurzel.querySelector('[data-testid="checkout-geschafft"]')!;
    expect(liste.querySelectorAll("li")).toHaveLength(2);
    expect(liste.querySelectorAll("svg.haken.zieht")).toHaveLength(2);
    expect(liste.textContent).toContain("Blatt 2 · 2.3");
    expect(liste.textContent).toContain("12 Karten");
    expect(wurzel.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(wurzel.textContent).not.toContain("offen");
  });

  it("says a quiet day is fine when nothing was done", async () => {
    const { api } = fakeApi();
    await zeige(api);
    expect(wurzel.textContent).toContain("Heute war ruhig.");
  });

  it("keeps a note, plans tomorrow from the suggestion and writes both (Testpunkt 16)", async () => {
    const { api, geschrieben } = fakeApi(
      {},
      {
        morgen_auswahl: [punkt("F", "Blatt 9 fertig", "F-OP"), punkt("B", "Blatt 4 · 4.2"), punkt("E", "Energiefluktuationen")],
        morgen_vorschlag: ["F", "B"],
      },
    );
    let fertig = 0;
    await zeige(api, () => (fertig += 1));
    await act(async () => knopf("Weiter").click());
    expect(wurzel.textContent).toContain("Willst du dir etwas vormerken?");
    expect(wurzel.querySelector('[data-testid="diktat-knopf"]')).not.toBeNull();
    await tippe(wurzel.querySelector<HTMLInputElement>('[data-testid="checkout-notiz"]')!, "  Kommutator ansehen ");
    await act(async () => knopf("Weiter").click());

    const kaesten = [...wurzel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(kaesten.map((k) => k.checked)).toEqual([true, true, false]);
    const kastenFuer = (text: string) =>
      [...wurzel.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.includes(text))!.querySelector("input")!;
    await act(async () => kastenFuer("Blatt 4 · 4.2").click());
    await act(async () => kastenFuer("Energiefluktuationen").click());
    await act(async () => knopf("Fertig, bis morgen").click());
    expect(geschrieben.checkout).toEqual([["Kommutator ansehen", ["F", "E"]]]);
    expect(fertig).toBe(1);
  });

  it("writes no note when the field stays empty", async () => {
    const { api, geschrieben } = fakeApi();
    await zeige(api);
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());
    expect(wurzel.textContent).toContain("Für morgen ist nichts offen.");
    await act(async () => knopf("Fertig, bis morgen").click());
    expect(geschrieben.checkout).toEqual([[null, []]]);
  });

  it("goes dark and still afterwards", async () => {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<BisMorgen />));
    expect(wurzel.querySelector(".tag-nacht")).not.toBeNull();
    expect(wurzel.textContent).toContain("Bis morgen.");
    expect(wurzel.querySelector("button")).toBeNull();
  });
});
