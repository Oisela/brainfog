// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ORTE } from "../layout/ansichten";
import {
  APP_SPRACHE_KEY,
  APP_WOERTERBUCH,
  EINSTELLUNGEN_EN,
  leseAppSprache,
  type OberflaechenSprache,
  ORTE_EN,
  setzeAppSprache,
  t,
  uebersetze,
  useAppSprache,
  WOERTERBUCH_DE,
  WOERTERBUCH_EN,
} from "./appSprache";
import { SEITEN } from "./seiten";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function SprachProbe() {
  const [sprache, setze] = useAppSprache();
  return createElement(
    "div",
    null,
    createElement("span", { "data-testid": "sprache" }, sprache),
    createElement(
      "button",
      { type: "button", onClick: () => setze(sprache === "de" ? "en" : "de") },
      "wechseln",
    ),
  );
}

describe("appSprache", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.lang = "de";
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("defaults to 'de' when storage is empty or contains an unknown value", () => {
    expect(leseAppSprache()).toBe("de");
    localStorage.setItem(APP_SPRACHE_KEY, "fr");
    expect(leseAppSprache()).toBe("de");
  });

  it("switches to 'en', persists in localStorage, and updates document.documentElement.lang", () => {
    setzeAppSprache("en");
    expect(leseAppSprache()).toBe("en");
    expect(localStorage.getItem(APP_SPRACHE_KEY)).toBe("en");
    expect(document.documentElement.lang).toBe("en");

    setzeAppSprache("de");
    expect(leseAppSprache()).toBe("de");
    expect(localStorage.getItem(APP_SPRACHE_KEY)).toBe("de");
    expect(document.documentElement.lang).toBe("de");
  });

  it("notifies useAppSprache subscribers live across components", async () => {
    await act(async () => {
      root.render(createElement(SprachProbe));
    });
    expect(ziel.querySelector('[data-testid="sprache"]')?.textContent).toBe("de");

    await act(async () => {
      ziel.querySelector("button")!.click();
    });
    expect(ziel.querySelector('[data-testid="sprache"]')?.textContent).toBe("en");
    expect(document.documentElement.lang).toBe("en");

    await act(async () => {
      setzeAppSprache("de");
    });
    expect(ziel.querySelector('[data-testid="sprache"]')?.textContent).toBe("de");
    expect(document.documentElement.lang).toBe("de");
  });

  it("translates every settings page in SEITEN completely", () => {
    for (const seite of SEITEN) {
      const eintrag = EINSTELLUNGEN_EN[seite.id];
      expect(eintrag, `missing EINSTELLUNGEN_EN for ${seite.id}`).toBeDefined();
      expect(eintrag.titel.trim().length).toBeGreaterThan(0);
      expect(eintrag.kurz.trim().length).toBeGreaterThan(0);
    }
    expect(Object.keys(EINSTELLUNGEN_EN)).toHaveLength(SEITEN.length);
  });

  it("translates all header/rail places and uebersetze helper", () => {
    for (const ort of ORTE) {
      expect(ORTE_EN[ort.id]?.trim().length, `missing ORTE_EN for ${ort.id}`).toBeGreaterThan(0);
    }
    expect(ORTE_EN.wiederholen).toBe("Review");
    expect(ORTE_EN.schluss).toBe("Done for today");
    expect(ORTE_EN.feedback).toBe("Feedback");
    expect(uebersetze("de", "Einstellungen", "Settings")).toBe("Einstellungen");
    expect(uebersetze("en", "Einstellungen", "Settings")).toBe("Settings");
  });

  it("normalizes invalid runtime values passed to setzeAppSprache back to 'de'", () => {
    setzeAppSprache("en");
    expect(leseAppSprache()).toBe("en");

    setzeAppSprache("fr" as OberflaechenSprache);
    expect(leseAppSprache()).toBe("de");
    expect(localStorage.getItem(APP_SPRACHE_KEY)).toBe("de");
    expect(document.documentElement.lang).toBe("de");
  });

  it("translates typed dictionary keys in DE by default and EN when selected", () => {
    expect(t("startseite")).toBe("Startseite");
    expect(t("dateien")).toBe("Dateien");
    expect(t("einstellungen")).toBe("Einstellungen");
    expect(t("speichern")).toBe("Speichern");
    expect(t("abbrechen")).toBe("Abbrechen");
    expect(t("zurueck")).toBe("Zurück");

    setzeAppSprache("en");
    expect(t("startseite")).toBe("Home");
    expect(t("dateien")).toBe("Files");
    expect(t("einstellungen")).toBe("Settings");
    expect(t("speichern")).toBe("Save");
    expect(t("abbrechen")).toBe("Cancel");
    expect(t("zurueck")).toBe("Back");

    // Explicit language override ignores current storage value.
    expect(t("speichern", undefined, "de")).toBe("Speichern");
    expect(APP_WOERTERBUCH.einstellungen.de).toBe(WOERTERBUCH_DE.einstellungen);
    expect(APP_WOERTERBUCH.einstellungen.en).toBe(WOERTERBUCH_EN.einstellungen);
  });

  it("falls back to German when an English dictionary entry is missing or empty", () => {
    const en = WOERTERBUCH_EN as Record<string, string | undefined>;
    const vorher = en.speichern;
    try {
      delete en.speichern;
      expect(t("speichern", undefined, "en")).toBe("Speichern");

      en.speichern = "";
      expect(t("speichern", undefined, "en")).toBe("Speichern");
    } finally {
      en.speichern = vorher;
    }
  });

  it("interpolates {name} placeholders safely and keeps unknown or prototype keys intact", () => {
    expect(t("schrittVon", { nr: 2, gesamt: 5 }, "de")).toBe("Schritt 2 von 5");
    expect(t("schrittVon", { nr: 2, gesamt: 5 }, "en")).toBe("Step 2 of 5");
    expect(t("schrittVon", { nr: 0, gesamt: "" }, "de")).toBe("Schritt 0 von ");
    expect(t("schrittVon", { nr: 1 }, "de")).toBe("Schritt 1 von {gesamt}");
    expect(t("schrittVon", { nr: "toString" }, "de")).toBe("Schritt toString von {gesamt}");

    const de = WOERTERBUCH_DE as Record<string, string>;
    const vorher = de.schrittVon;
    try {
      de.schrittVon = "Hallo {toString}";
      expect(t("schrittVon", {}, "de")).toBe("Hallo {toString}");
    } finally {
      de.schrittVon = vorher;
    }
  });
});
