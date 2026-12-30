import { describe, expect, it } from "vitest";
import { zeichenFuer } from "./syncZeichenText";

const jetzt = new Date(2026, 10, 3, 14, 0);

describe("zeichenFuer", () => {
  it("shows nothing before a vault is open or without any sync set up", () => {
    expect(zeichenFuer(null, jetzt)).toBeNull();
    expect(zeichenFuer({ art: "aus", grund: "kein_git" }, jetzt)).toBeNull();
    expect(zeichenFuer({ art: "aus", grund: "kein_remote" }, jetzt)).toBeNull();
  });

  it("says why it is off for the switch, test instances and the live copy", () => {
    expect(zeichenFuer({ art: "aus", grund: "schalter" }, jetzt)?.text).toBe("Auto-Sync aus");
    expect(zeichenFuer({ art: "aus", grund: "schalter" }, jetzt)?.titel).toContain("Einstellungen › Dateien & Daten");
    expect(zeichenFuer({ art: "aus", grund: "testinstanz" }, jetzt)?.text).toBe("Kein Auto-Sync · Test");
    const kopie = zeichenFuer({ art: "aus", grund: "live_kopie" }, jetzt);
    expect(kopie?.text).toBe("Kein Auto-Sync · Kopie");
    expect(kopie?.art).toBe("ruhig");
  });

  it("names the last sync and waiting changes", () => {
    expect(zeichenFuer({ art: "synchron", zuletzt: "2026-11-03T13:20:00+01:00", offen: false }, jetzt)?.text).toBe(
      "Abgeglichen heute 13:20",
    );
    expect(zeichenFuer({ art: "synchron", zuletzt: null, offen: false }, jetzt)?.text).toBe("Abgeglichen");
    expect(zeichenFuer({ art: "synchron", zuletzt: null, offen: true }, jetzt)?.text).toBe("Änderungen warten");
  });

  it("runs, waits quietly when busy or offline", () => {
    expect(zeichenFuer({ art: "laeuft" }, jetzt)).toMatchObject({ text: "Gleicht ab …", art: "laeuft" });
    const offline = zeichenFuer({ art: "wartet", grund: "offline", text: "Der Server ist gerade nicht erreichbar." }, jetzt);
    expect(offline).toMatchObject({ text: "Offline · gleicht später ab", art: "ruhig" });
    expect(offline?.titel).toBe("Der Server ist gerade nicht erreichbar.");
    expect(zeichenFuer({ art: "wartet", grund: "beschaeftigt", text: "x" }, jetzt)?.text).toBe("Wartet kurz");
  });

  it("warns about a conflict with its files and marks errors", () => {
    const eins = zeichenFuer({ art: "konflikt", dateien: ["notiz.md"] }, jetzt);
    expect(eins).toMatchObject({ text: "Konflikt in 1 Datei", art: "warnung" });
    expect(eins?.titel).toContain("notiz.md");
    expect(eins?.titel).toContain("Jetzt abgleichen");
    expect(zeichenFuer({ art: "konflikt", dateien: ["a.md", "b.md"] }, jetzt)?.text).toBe("Konflikt in 2 Dateien");
    const fehler = zeichenFuer({ art: "fehler", text: "Kein Zugang." }, jetzt);
    expect(fehler).toMatchObject({ text: "Sync-Fehler", art: "fehler" });
    expect(fehler?.titel).toContain("Kein Zugang.");
  });

  it("localizes all states and settings references in EN mode", () => {
    const schalter = zeichenFuer({ art: "aus", grund: "schalter" }, jetzt, "en");
    expect(schalter?.text).toBe("Auto-sync off");
    expect(schalter?.titel).toContain("Settings › Files & Data");
    expect(zeichenFuer({ art: "aus", grund: "testinstanz" }, jetzt, "en")?.text).toBe("No auto-sync · Test");
    expect(zeichenFuer({ art: "aus", grund: "live_kopie" }, jetzt, "en")?.text).toBe("No auto-sync · Copy");
    expect(zeichenFuer({ art: "synchron", zuletzt: "2026-11-03T13:20:00+01:00", offen: false }, jetzt, "en")?.text).toBe(
      "Synced today 13:20",
    );
    expect(zeichenFuer({ art: "synchron", zuletzt: null, offen: false }, jetzt, "en")?.text).toBe("Synced");
    expect(zeichenFuer({ art: "synchron", zuletzt: null, offen: true }, jetzt, "en")?.text).toBe("Changes waiting");
    expect(zeichenFuer({ art: "laeuft" }, jetzt, "en")).toMatchObject({ text: "Syncing …", art: "laeuft" });
    expect(zeichenFuer({ art: "wartet", grund: "offline", text: "Offline." }, jetzt, "en")?.text).toBe(
      "Offline · will sync later",
    );
    expect(zeichenFuer({ art: "wartet", grund: "beschaeftigt", text: "x" }, jetzt, "en")?.text).toBe("Waiting briefly");
    const eins = zeichenFuer({ art: "konflikt", dateien: ["note.md"] }, jetzt, "en");
    expect(eins).toMatchObject({ text: "Conflict in 1 file", art: "warnung" });
    expect(eins?.titel).toContain("Settings › Files & Data");
    expect(zeichenFuer({ art: "konflikt", dateien: ["a.md", "b.md"] }, jetzt, "en")?.text).toBe("Conflict in 2 files");
    expect(zeichenFuer({ art: "fehler", text: "No access." }, jetzt, "en")).toMatchObject({
      text: "Sync error",
      art: "fehler",
    });
  });
});
