// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppletZeile, FachZeile } from "../api";
import { Applets } from "./Applets";

const FACH = { themen: [] } as unknown as FachZeile;

const applet = (key: string, titel: string, teil: Partial<AppletZeile> = {}): AppletZeile => ({
  key,
  titel,
  version: 1,
  kapitel: null,
  kapitel_titel: null,
  themen: [],
  kaputt: null,
  ...teil,
});
const thema = (kapitel: number, nr: string, titel: string) => ({ id: `T${kapitel}${nr}`, titel, kapitel, nr });

const LISTE = [
  applet("pendel", "Pendel", { kapitel: 2, kapitel_titel: "Schwingungen", themen: [thema(2, "3", "Dämpfung")] }),
  applet("saite", "Saite", { kapitel: 2, kapitel_titel: "Schwingungen", themen: [thema(2, "4", "Stehende Wellen")], kaputt: "index.html fehlt" }),
  applet("spalt", "Doppelspalt", { kapitel: 3, kapitel_titel: "Optik", themen: [thema(3, "1", "Interferenz")] }),
];

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel?.remove();
});

async function zeige(applets: AppletZeile[], onOeffne = vi.fn()) {
  if (!root) {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
  }
  await act(async () => root!.render(<Applets fach={FACH} applets={applets} onOeffne={onOeffne} />));
  return onOeffne;
}

const keys = () => [...wurzel.querySelectorAll<HTMLElement>("[data-applet]")].map((z) => z.dataset.applet);
const koepfe = () => [...wurzel.querySelectorAll("h2")].map((h) => h.textContent);
const feld = () => wurzel.querySelector<HTMLInputElement>('input[type="search"]')!;
const pillen = () => [...wurzel.querySelectorAll<HTMLButtonElement>("[role=group] button")];
const pillenText = () => pillen().map((b) => b.textContent);
const gedrueckt = () => pillen().filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.textContent);
const leer = () => wurzel.querySelector(".applets-leer p")?.textContent;

async function klick(name: string) {
  const b = [...wurzel.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent)!.startsWith(name));
  if (!b) throw new Error(`no button ${name}: ${wurzel.textContent}`);
  await act(async () => b.click());
}
async function tippe(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld(), text);
    feld().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Applets: Suche und Filter", () => {
  it("searches title and topics in any word order, umlauts aside, without empty chapter heads", async () => {
    const onOeffne = await zeige(LISTE);
    expect(keys()).toEqual(["pendel", "saite", "spalt"]);
    expect(koepfe()).toHaveLength(2);

    await tippe("dampfung PENDEL");
    expect(keys()).toEqual(["pendel"]);
    // One group is left, its head stays.
    expect(koepfe()).toEqual(["2Schwingungen1 Applet"]);
    expect(pillenText()).toEqual(["Alle1", "Bereit1", "Defekt0"]);

    await tippe("3.1");
    expect(keys()).toEqual(["spalt"]);
    await klick("Doppelspalt");
    expect(onOeffne).toHaveBeenCalledWith(LISTE[2]);
  });

  it("keeps the head of applets without a chapter while filtering, and shows none for a lone group", async () => {
    await zeige([LISTE[0], applet("frei", "Freies")]);
    await tippe("freies");
    expect(koepfe()).toEqual(["Ohne Thema1 Applet"]);
    await zeige([applet("frei", "Freies")]);
    expect(koepfe()).toEqual([]);
  });

  it("filters by state with counts", async () => {
    await zeige(LISTE);
    expect(pillenText()).toEqual(["Alle3", "Bereit2", "Defekt1"]);
    expect(gedrueckt()).toEqual(["Alle3"]);
    await klick("Bereit");
    expect(keys()).toEqual(["pendel", "spalt"]);
    await klick("Defekt");
    expect(keys()).toEqual(["saite"]);
    expect(gedrueckt()).toEqual(["Defekt1"]);
  });

  it("offers Defekt only with a broken applet and never stays stuck on it", async () => {
    await zeige(LISTE);
    await klick("Defekt");
    await zeige(LISTE.map((a) => ({ ...a, kaputt: null })));
    expect(pillenText()).toEqual(["Alle3", "Bereit3"]);
    expect(gedrueckt()).toEqual(["Alle3"]);
    expect(keys()).toHaveLength(3);
  });

  it("says what found nothing and resets both filters, focus in the search field", async () => {
    await zeige(LISTE);
    await klick("Defekt");
    await tippe(" pendel ");
    expect(keys()).toEqual([]);
    expect(leer()).toBe("Keine Applets für „pendel“ unter „Defekt“.");
    await klick("Filter zurücksetzen");
    expect(keys()).toHaveLength(3);
    expect(feld().value).toBe("");
    expect(gedrueckt()).toEqual(["Alle3"]);
    expect(document.activeElement).toBe(feld());

    await tippe("xyz");
    expect(leer()).toBe("Keine Applets für „xyz“.");
    await zeige([LISTE[1]]);
    await tippe("");
    await klick("Bereit");
    expect(leer()).toBe("Keine Applets unter „Bereit“.");
  });

  it("clears with the button and with Esc, and lets Esc through when the field is empty", async () => {
    await zeige(LISTE);
    const aussen = vi.fn();
    window.addEventListener("keydown", aussen);
    const esc = () => act(async () => void feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    await tippe("saite");
    await esc();
    expect(feld().value).toBe("");
    expect(aussen).not.toHaveBeenCalled();
    await esc();
    expect(aussen).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", aussen);

    expect(wurzel.querySelector("[aria-label='Suche leeren']")).toBeNull();
    await tippe("saite");
    await klick("Suche leeren");
    expect(keys()).toHaveLength(3);
    expect(document.activeElement).toBe(feld());
  });
});
