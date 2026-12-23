// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { notizOeffnen } from "../ansichten/notiz-offen";
import { Gefahrenzone } from "./Gefahrenzone";
import { LOKALE_KEYS, LOKALE_PREFIXE } from "./lokalZuruecksetzen";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => false }));

// Work, bookkeeping and the vault itself: a reset must never take these.
const BLEIBT = [
  "lern.letzterVault",
  "lern.arbeitsort",
  "lern.tutorSitzung",
  "lern.sprachFeedbackEntwurf",
  "lern.transkriptionFachbegriffe",
  "lern.syncV2.pausiert",
  "lern.verlauf.pins",
  "lern.brain.lage.v1",
  "brainfog.brett.schreibblatt.b1",
  "brainfog.brett.raster.b1",
  "brainfog.g2.kalibrierung.v1",
  "brainfog.ab.conf.ind.v1",
  "etwas.unbekanntes",
];
const WEG = [...LOKALE_KEYS, ...LOKALE_PREFIXE.map((p) => `${p}x`)];

let root: Root;
let ziel: HTMLElement;
let neuladen: ReturnType<typeof vi.spyOn>;

const knopf = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text)!;
const klick = (text: string) => act(async () => knopf(text).click());
const dialog = () => document.querySelector('[role="dialog"]');
const inhalt = () => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));

async function tippe(text: string) {
  const feld = document.querySelector<HTMLInputElement>("#gz-wort")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  invoke.mockReset();
  neuladen = vi.spyOn(location, "reload").mockImplementation(() => {});
  for (const k of [...WEG, ...BLEIBT]) localStorage.setItem(k, "x");
  ziel = document.createElement("div");
  document.body.append(ziel);
  root = createRoot(ziel);
  await act(async () => root.render(<Gefahrenzone />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  ziel.remove();
  neuladen.mockRestore();
});

describe("Gefahrenzone", () => {
  it("runs the first start again and leaves everything else as it is", async () => {
    location.hash = "#einstellungen/dateien";
    const vorher = inhalt();
    await klick("Einrichtung (Onboarding) erneut starten");
    expect(inhalt()).toEqual({ ...vorher, "lern.onboardingNeu": "1" });
    expect(location.hash).toBe("");
    expect(neuladen).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("changes nothing when the window is cancelled, closed with Esc or the word is wrong", async () => {
    const vorher = inhalt();
    await klick("Lokale App-Einstellungen zurücksetzen …");
    await tippe("ZURÜCKSETZEN");
    await klick("Abbrechen");
    expect(dialog()).toBeNull();

    await klick("Lokale App-Einstellungen zurücksetzen …");
    // The word of the last time is gone, so a second visit asks again.
    expect(knopf("Zurücksetzen").disabled).toBe(true);
    await tippe("zurück");
    expect(knopf("Zurücksetzen").disabled).toBe(true);
    await act(async () =>
      document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(dialog()).toBeNull();

    expect(inhalt()).toEqual(vorher);
    expect(neuladen).not.toHaveBeenCalled();
  });

  it("removes exactly the documented keys after the word, calls no command and opens the first start", async () => {
    await klick("Lokale App-Einstellungen zurücksetzen …");
    await tippe("ZURÜCKSETZEN");
    await klick("Zurücksetzen");
    expect(Object.keys(localStorage).sort()).toEqual([...BLEIBT, "lern.onboardingNeu"].sort());
    expect(neuladen).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("removes nothing when open notes cannot be saved, and says so", async () => {
    const vorher = inhalt();
    const zu = notizOeffnen("n1", { sofort: () => Promise.reject(new Error("Platte voll")) });
    await klick("Lokale App-Einstellungen zurücksetzen …");
    await tippe("ZURÜCKSETZEN");
    await klick("Zurücksetzen");
    zu();
    expect(inhalt()).toEqual(vorher);
    expect(neuladen).not.toHaveBeenCalled();
    expect(ziel.querySelector('[role="alert"]')?.textContent).toContain("Platte voll");
  });

  it("names only keys the app really uses, so a renamed setting does not slip out of the reset", () => {
    const quelle = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && !f.endsWith("lokalZuruecksetzen.ts"))
      .map((f) => readFileSync(join("src", f), "utf8"))
      .join("\n");
    const fehlt = [...LOKALE_KEYS, ...LOKALE_PREFIXE.map((p) => p.replace(/\.$/, ""))].filter((k) => !quelle.includes(k));
    expect(fehlt).toEqual([]);
  });
});
