// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { datumText, kapitelVon, stufenWort, wirkungSatz } from "../ansichten/faecher-darstellung";
import {
  guthabenText,
  kurzDatum,
  planText,
  skalaText,
  spanneText,
  standText,
  tageText,
  terminLage,
} from "../ansichten/infofeld-text";
import { ORTE, titelVon } from "../layout/ansichten";
import { formatiereKurzUsd, formatiereUsd as formatiereApiUsd } from "../layout/apiVerbrauch";
import { FehlerGrenze, zeigeStartFehler } from "../layout/FehlerGrenze";
import { fehlerText, starteVault } from "../vaultStart";
import {
  APP_SPRACHE_KEY,
  APP_WOERTERBUCH,
  appLocale,
  EINSTELLUNGEN_EN,
  formatiereDatum,
  formatiereUsd,
  formatiereZahl,
  formatiereZeit,
  leseAppSprache,
  type OberflaechenSprache,
  ORTE_EN,
  pl,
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

  it("tells the shell the new language, so its errors come back in it", () => {
    const invoke = vi.fn(async () => "en");
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    try {
      setzeAppSprache("en");
      expect(invoke).toHaveBeenCalledWith("app_sprache_setzen", { sprache: "en" }, undefined);
    } finally {
      vi.unstubAllGlobals();
    }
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

  it("formats locales, dates, times, numbers, USD, and plurals in DE and EN", () => {
    expect(appLocale("de")).toBe("de-AT");
    expect(appLocale("en")).toBe("en-US");
    setzeAppSprache("en");
    expect(appLocale()).toBe("en-US");
    setzeAppSprache("de");

    expect(
      formatiereDatum(
        "2027-01-15",
        { weekday: "short", month: "short", day: "numeric", year: "numeric" },
        "en",
      ),
    ).toBe("Fri, Jan 15, 2027");
    expect(formatiereDatum("ungueltig", undefined, "en")).toBe("ungueltig");

    const zeitDe = formatiereZeit("2027-01-15T14:05:00Z", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }, "de");
    const zeitEn = formatiereZeit("2027-01-15T14:05:00Z", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" }, "en");
    expect(zeitDe).toBe("14:05");
    expect(zeitEn).toContain("2:05");

    expect(formatiereZahl(1.23, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, "de")).toBe("1,23");
    expect(formatiereZahl(1.23, { minimumFractionDigits: 2, maximumFractionDigits: 2 }, "en")).toBe("1.23");

    expect(formatiereUsd(1.23, "de")).toBe("1,23 $");
    expect(formatiereUsd(1.23, "en")).toBe("$1.23");
    expect(formatiereUsd(5, "de", true)).toBe("5 $");
    expect(formatiereUsd(5, "en", true)).toBe("$5");
    expect(formatiereUsd(-1.23, "en")).toBe("-$1.23");

    expect(pl("de", 1, "Tag", "Tage", "day", "days")).toBe("Tag");
    expect(pl("de", 3, "Tag", "Tage", "day", "days")).toBe("Tage");
    expect(pl("en", 1, "Tag", "Tage", "day", "days")).toBe("day");
    expect(pl("en", 0, "Tag", "Tage", "day", "days")).toBe("days");
    expect(pl("en", 3, "Tag", "Tage", "day", "days")).toBe("days");
  });

  it("localizes titelVon, datumText, faecher-darstellung, infofeld-text, apiVerbrauch, and vaultStart", async () => {
    expect(titelVon("dateien", "de")).toBe("Dateien");
    expect(titelVon("dateien", "en")).toBe("Files");
    expect(titelVon("gehirn", "en")).toBe("Brain");
    expect(titelVon("einstellungen", "en")).toBe("Settings");
    expect(titelVon("wiederholen", "en")).toBe("Review");
    expect(titelVon("notizen", "en")).toBe("Notes");

    expect(datumText("2027-01-15", "de")).toBe("Fr 15. 1. 2027");
    expect(datumText("2027-01-15", "en")).toBe("Fri, Jan 15, 2027");
    expect(wirkungSatz("Optik", "A", "en")).toBe("Topic Optik moves up to A");
    expect(stufenWort(null, "en")).toBe("still open");
    expect(kapitelVon([{ kapitel: 2, kapitel_titel: null }], "en")[0].titel).toBe("Chapter 2");

    expect(kurzDatum("2027-01-15", "de")).toBe("15. 1.");
    expect(kurzDatum("2027-01-15", "en")).toBe("Jan 15");
    expect(tageText(0, "en")).toBe("today");
    expect(tageText(1, "en")).toBe("tomorrow");
    expect(tageText(3, "en")).toBe("in 3 days");
    expect(planText("im_plan", null, "en")).toBe("On track");
    expect(planText("hinten", null, "en")).toBe("Slightly behind schedule");
    expect(planText("startet", "2027-01-15", "en")).toBe("Study starts Jan 15");
    expect(
      guthabenText(
        {
          budget_usd: 5,
          ausgegeben_usd: 3.77,
          rest_usd: 1.23,
          zeitraum: "monat",
          zeitraum_start: 1,
          erneuert_am: null,
          budget_je_verbindung: {},
          ausgegeben_je_verbindung: {},
        },
        "en",
      ),
    ).toBe("$1.23 of $5 this month");
    expect(spanneText({ grad: 12, text: "cloudy", tief: 8, hoch: 14, art: "wolken", stunden: [], stand_tage: 0 }, "en")).toBe(
      "8 to 14°",
    );
    expect(standText(1, "en")).toBe("As of yesterday");
    expect(standText(3, "en")).toBe("As of 3 days ago");
    expect(terminLage([], "en").leer).toBe("No events today");
    expect(skalaText({ fach: "F", titel: "F", kurz: null, datum: "2027-01-15", start: "2027-01-01", tage_bis: 3, anteil: 0.5, lage: null }, "en")).toBe(
      "Timeline from Jan 1 to Jan 15: 50 percent of the time has passed.",
    );

    expect(formatiereApiUsd(1.23, "en")).toBe("$1.23");
    expect(formatiereKurzUsd(5, "en")).toBe("$5");
    setzeAppSprache("en");
    expect(formatiereApiUsd(1.23)).toBe("$1.23");
    expect(formatiereKurzUsd(5)).toBe("$5");
    expect(datumText("2027-01-15")).toBe("Fri, Jan 15, 2027");
    expect(titelVon("dateien")).toBe("Files");
    expect(fehlerText("disk full")).toBe("Could not open vault: disk full");
    const startErg = await starteVault({
      info: async () => null,
      open: async () => {
        throw new Error("missing");
      },
      letzterPfad: () => "/missing",
      vergiss: () => {},
    });
    expect(startErg?.hinweis).toBe("Last opened vault not found: /missing");
  });

  it("renders FehlerGrenze and zeigeStartFehler in English when app language is 'en'", async () => {
    const fehlerLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      setzeAppSprache("en");
      function Boom(): never {
        throw new Error("boom");
      }
      await act(async () => {
        root.render(
          createElement(FehlerGrenze, { onHome: () => {}, children: createElement(Boom) }),
        );
      });
      const text = ziel.textContent ?? "";
      expect(text).toContain("Something went wrong");
      expect(text).toContain("This view could not be displayed. Your saved data remains unchanged.");
      expect(text).toContain("Back to Home");
      expect(text).toContain("Reload");
      expect(text).not.toContain("Etwas ist schiefgelaufen");
      expect(text).not.toContain("Neu laden");

      const startEl = document.createElement("div");
      zeigeStartFehler(startEl, new Error("boot-fail"), () => {});
      expect(startEl.textContent).toContain("App could not be started");
      expect(startEl.textContent).toContain("An error occurred while loading the interface. Please reload the app.");
      expect(startEl.textContent).toContain("Reload");
      expect(startEl.textContent).not.toContain("App konnte nicht gestartet werden");
    } finally {
      fehlerLog.mockRestore();
    }
  });
});
