import { describe, expect, it } from "vitest";
import type { BackupStatus, FeedbackEintrag, SyncStand } from "./befehle";
import {
  ansichtText,
  artName,
  backupMeldungen,
  backupNeuText,
  fehlerText,
  grenzeAusEingabe,
  groesseText,
  lernzeitAnteil,
  lernzeitText,
  ohneVerbatim,
  statusEintrag,
  syncErgebnisText,
  syncMeldung,
  teileFeedbacks,
  zeitpunktText,
} from "./meldungen";
import { hashFuer, SEITEN, seiteAusHash, seiteFuerTaste, startSeite } from "./seiten";

const JETZT = new Date(2026, 9, 30, 15, 0); // 30. 10. 2026, local time

describe("Seiten", () => {
  it("has all 8 consolidated settings pages in order", () => {
    expect(SEITEN.map((s) => s.titel)).toEqual([
      "Darstellung",
      "Lernen & Schreiben",
      "Tutor & Stimme",
      "Tutor-Werkstatt",
      "Verbindungen & MCP",
      "Dateien & Daten",
      "Feedback",
      "Über & Updates",
    ]);
  });

  it("takes the address first, resolves legacy aliases, then remembered page, else the first", () => {
    expect(startSeite("#einstellungen/daten", "sprache")).toBe("dateien");
    expect(startSeite("", "sprache")).toBe("tutor");
    expect(startSeite("#einstellungen/schreiben", "darstellung")).toBe("lernen");
    expect(startSeite("#einstellungen/mcp", "darstellung")).toBe("verbindungen");
    expect(startSeite("#einstellungen/neuerungen", "darstellung")).toBe("ueber");
    expect(startSeite("#einstellungen/feedback", "darstellung")).toBe("feedback");
    expect(startSeite("#bau/feedback", "darstellung")).toBe("feedback");
    expect(startSeite("#bau/neuerungen", "darstellung")).toBe("ueber");
    expect(startSeite("#bau/stand", "darstellung")).toBe("werkstatt");
    expect(startSeite("#einstellungen/gibtsnicht", "auch-nicht")).toBe("darstellung");
    expect(startSeite("#spielwiese", null)).toBe("darstellung");
    expect(seiteAusHash(hashFuer("ueber"))).toBe("ueber");
  });

  it("moves with arrows, Home and End and wraps around", () => {
    expect(seiteFuerTaste("darstellung", "ArrowDown", SEITEN)).toBe("lernen");
    expect(seiteFuerTaste("darstellung", "ArrowUp", SEITEN)).toBe("ueber");
    expect(seiteFuerTaste("ueber", "ArrowDown", SEITEN)).toBe("darstellung");
    expect(seiteFuerTaste("dateien", "Home", SEITEN)).toBe("darstellung");
    expect(seiteFuerTaste("dateien", "End", SEITEN)).toBe("ueber");
    expect(seiteFuerTaste("dateien", "Enter", SEITEN)).toBeNull();
  });

  it("calculates arrow keys over a filtered list of pages", () => {
    const gefiltert = SEITEN.filter((s) => s.id === "dateien" || s.id === "ueber");
    expect(seiteFuerTaste("dateien", "ArrowDown", gefiltert)).toBe("ueber");
    expect(seiteFuerTaste("ueber", "ArrowDown", gefiltert)).toBe("dateien");
    expect(seiteFuerTaste("ueber", "ArrowUp", gefiltert)).toBe("dateien");
    // Falls back to the first visible page when the active one is filtered out
    expect(seiteFuerTaste("darstellung", "ArrowDown", gefiltert)).toBe("ueber");
    expect(seiteFuerTaste("darstellung", "Home", gefiltert)).toBe("dateien");
  });
});

describe("Lernzeit", () => {
  it("reads like a quiet sentence", () => {
    expect(lernzeitText({ minuten: 35, grenze_min: 60, erreicht: false })).toBe("heute 35 von 60 min");
    expect(lernzeitText({ minuten: 12, grenze_min: null, erreicht: false })).toBe("heute 12 min");
    expect(lernzeitAnteil({ minuten: 90, grenze_min: 60, erreicht: true })).toBe(1);
    expect(lernzeitAnteil({ minuten: 12, grenze_min: null, erreicht: false })).toBeNull();
  });

  it("accepts empty or whole minutes up to a day", () => {
    expect(grenzeAusEingabe("  ")).toEqual({ minuten: null });
    expect(grenzeAusEingabe(" 60 ")).toEqual({ minuten: 60 });
    expect(grenzeAusEingabe("1440")).toEqual({ minuten: 1440 });
    for (const falsch of ["0", "1441", "45,5", "-3", "eine Stunde"]) {
      expect(grenzeAusEingabe(falsch)).toHaveProperty("fehler");
    }
  });
});

describe("Zeitpunkte und Größen", () => {
  it("says heute, gestern or the date", () => {
    expect(zeitpunktText("2026-10-30T08:12:00+01:00", JETZT)).toBe("heute 08:12");
    expect(zeitpunktText("2026-10-29T21:03:59+01:00", JETZT)).toBe("gestern 21:03");
    expect(zeitpunktText("2026-10-27", JETZT)).toBe("27. 10. 2026");
    expect(zeitpunktText("2026-10-30", JETZT)).toBe("heute");
    expect(zeitpunktText("irgendwann", JETZT)).toBe("irgendwann");
  });

  it("writes sizes with a German comma", () => {
    expect(groesseText(830 * 1024)).toBe("830 KB");
    expect(groesseText(1.25 * 1024 * 1024)).toBe("1,3 MB");
    expect(groesseText(10)).toBe("1 KB");
  });
});

const BACKUP: BackupStatus = {
  ordner: "C:/daten/backups/v",
  letztes: { pfad: "x.bundle", datum: "2026-10-30", zeit: "2026-10-30T08:12:00+01:00", groesse: 2 * 1024 * 1024 },
  anzahl: 4,
  warnung: false,
  uncommitted: 0,
};

describe("Backup", () => {
  it("names the last backup and what is missing in it", () => {
    expect(backupMeldungen(BACKUP, JETZT)).toEqual([
      { text: "Letztes Backup: heute 08:12 (2,0 MB), 4 Backups insgesamt.", warnung: false },
    ]);
    const alt = backupMeldungen({ ...BACKUP, warnung: true, uncommitted: 3 }, JETZT);
    expect(alt.map((m) => m.text)).toEqual([
      "Letztes Backup: heute 08:12 (2,0 MB), 4 Backups insgesamt.",
      "Das letzte Backup ist älter als drei Tage.",
      "3 Änderungen sind noch nicht committet. Das nächste Backup enthält sie, auf andere Geräte kommen sie mit einem Sync.",
    ]);
    expect(alt[1].warnung).toBe(true);
  });

  it("explains a vault without git or without any backup", () => {
    const m = backupMeldungen({ ...BACKUP, letztes: null, anzahl: 0, warnung: true, uncommitted: null }, JETZT);
    expect(m.map((x) => x.text)).toEqual([
      "Noch kein Backup auf diesem Gerät.",
      "Der Vault ist noch kein Git-Repository. Backups brauchen eins.",
    ]);
    expect(m.every((x) => x.warnung)).toBe(true);
  });

  it("sums up a new backup", () => {
    expect(
      backupNeuText({ eintrag: BACKUP.letztes!, uncommitted: 1, aufgeraeumt: 2, aufraeumen_fehler: null, ohne_stand: null }),
    ).toBe("Backup geschrieben (2,0 MB). Es enthält 1 nicht committete Änderung. 2 alte Backups aufgeräumt.");
  });

  it("says when the uncommitted changes are not in the backup", () => {
    expect(
      backupNeuText({ eintrag: BACKUP.letztes!, uncommitted: 2, aufgeraeumt: 0, aufraeumen_fehler: null, ohne_stand: "x.md gesperrt" }),
    ).toBe("Backup geschrieben (2,0 MB). Nur der letzte Commit ist darin, 2 nicht committete Änderungen fehlen: x.md gesperrt");
  });
});

const SYNC: SyncStand = {
  git: true,
  remote: true,
  status: { branch: "main", changed: [], ahead: 0, behind: 0 },
  konflikte: [],
};

describe("Sync", () => {
  it("says what is set up and what is pending", () => {
    expect(syncMeldung({ ...SYNC, git: false, remote: false, status: null })).toMatchObject({ kannSyncen: false });
    expect(syncMeldung({ ...SYNC, remote: false }).text).toContain("kein Ziel");
    expect(syncMeldung(SYNC)).toEqual({
      text: "Alles abgeglichen (Stand des letzten Abgleichs).",
      warnung: false,
      kannSyncen: true,
    });
    const offen = syncMeldung({ ...SYNC, status: { branch: "main", changed: ["a.md", "b.md"], ahead: 1, behind: 2 } });
    expect(offen.text).toBe(
      "2 Änderungen nicht committet, 1 Commit nicht hochgeladen, 2 Commits vom Server noch nicht geholt.",
    );
    const konflikt = syncMeldung({ ...SYNC, konflikte: [{ path: "lernzeit.json" }] });
    expect(konflikt.warnung).toBe(true);
    expect(konflikt.text).toContain("lernzeit.json");
  });

  it("reports the result of a sync", () => {
    expect(syncErgebnisText({ committet: true, geholt: { art: "merged" }, hochgeladen: true }).text).toBe(
      "Abgeglichen: Neues vom Server geholt, eigene Änderungen committet, hochgeladen.",
    );
    const k = syncErgebnisText({ committet: false, geholt: { art: "conflicts", konflikte: [{ path: "a.md" }] }, hochgeladen: false });
    expect(k.warnung).toBe(true);
    expect(k.text).toContain("Nichts hochgeladen");
  });
});

function fb(teil: Partial<FeedbackEintrag>): FeedbackEintrag {
  return {
    id: "01JD0000000000000000000001",
    titel: "Knopf zu hoch",
    art: null,
    erstellt: null,
    ansicht: null,
    status: "neu",
    antwort: null,
    antwort_am: null,
    ...teil,
  };
}

describe("Meine Feedbacks", () => {
  it("moves done and dropped ones into the archive", () => {
    const liste = [
      fb({ id: "a", status: "neu" }),
      fb({ id: "b", status: "erledigt" }),
      fb({ id: "c", status: "in-arbeit" }),
      fb({ id: "d", status: "verworfen" }),
      fb({ id: "e", status: "geplant" }),
    ];
    const { offen, archiv } = teileFeedbacks(liste);
    expect(offen.map((f) => f.id)).toEqual(["a", "c", "e"]);
    expect(archiv.map((f) => f.id)).toEqual(["b", "d"]);
  });

  it("names the view a feedback came from", () => {
    const titel = (id: string) => ({ einstellungen: "Einstellungen", feedback: "Feedback" })[id];
    expect(ansichtText("einstellungen/feedback", titel)).toBe("Einstellungen / Feedback");
    expect(ansichtText("lernen", titel)).toBe("lernen");
  });
});

describe("ohneVerbatim", () => {
  it("strips Windows verbatim prefixes for drive and UNC paths and leaves normal paths untouched", () => {
    expect(ohneVerbatim("\\\\?\\G:\\Ordner")).toBe("G:\\Ordner");
    expect(ohneVerbatim("\\\\?\\G:\\")).toBe("G:\\");
    expect(ohneVerbatim("\\\\?\\UNC\\server\\share")).toBe("\\\\server\\share");
    expect(ohneVerbatim("\\\\?\\unc\\server\\share\\unter")).toBe("\\\\server\\share\\unter");
    expect(ohneVerbatim("G:\\Ordner")).toBe("G:\\Ordner");
    expect(ohneVerbatim("\\\\server\\share")).toBe("\\\\server\\share");
    expect(ohneVerbatim("/home/user/vault")).toBe("/home/user/vault");
    expect(ohneVerbatim("")).toBe("");
  });
});

describe("EN-03 localization (meldungen & seiten)", () => {
  it("matches key English search terms via seiten.ts stichworte", () => {
    const finde = (wort: string) =>
      SEITEN.filter((s) => s.stichworte?.some((k) => k.toLowerCase().includes(wort.toLowerCase()))).map((s) => s.id);

    expect(finde("backup")).toContain("dateien");
    expect(finde("voice")).toContain("tutor");
    expect(finde("reset")).toEqual(expect.arrayContaining(["lernen", "dateien"]));
    expect(finde("folder")).toContain("dateien");
    expect(finde("deadline")).toContain("lernen");
    expect(finde("microphone")).toContain("tutor");
    expect(finde("latex")).toContain("lernen");
    expect(finde("inspector")).toContain("dateien");
    expect(finde("developer")).toContain("dateien");
  });

  it("formats sizes, timestamps, learning time, backup, sync, and feedback labels in EN", () => {
    expect(groesseText(1.2 * 1024 * 1024, "en")).toBe("1.2 MB");
    expect(groesseText(1.2 * 1024 * 1024, "de")).toBe("1,2 MB");
    expect(zeitpunktText("2026-10-30T08:12:00+01:00", JETZT, "en")).toBe("today 08:12");
    expect(zeitpunktText("2026-10-29T21:03:59+01:00", JETZT, "en")).toBe("yesterday 21:03");
    expect(zeitpunktText("2026-10-27", JETZT, "en")).toBe("Oct 27, 2026");

    expect(lernzeitText({ minuten: 35, grenze_min: 60, erreicht: false }, "en")).toBe("today 35 of 60 min");
    expect(lernzeitText({ minuten: 12, grenze_min: null, erreicht: false }, "en")).toBe("today 12 min");
    expect(grenzeAusEingabe("abc", "en")).toEqual({ fehler: "Please enter whole minutes, for example 60." });
    expect(grenzeAusEingabe("9999", "en")).toEqual({
      fehler: "Between 1 and 1440 minutes, leave empty for no limit.",
    });

    expect(backupMeldungen(BACKUP, JETZT, "en")).toEqual([
      { text: "Last backup: today 08:12 (2.0 MB), 4 backups total.", warnung: false },
    ]);
    expect(
      backupNeuText(
        { eintrag: BACKUP.letztes!, uncommitted: 1, aufgeraeumt: 2, aufraeumen_fehler: null, ohne_stand: null },
        "en",
      ),
    ).toBe("Backup created (2.0 MB). Includes 1 uncommitted change. Cleaned up 2 old backups.");

    expect(syncMeldung(SYNC, "en")).toEqual({
      text: "Everything synced (as of the last sync).",
      warnung: false,
      kannSyncen: true,
    });
    expect(
      syncErgebnisText({ committet: true, geholt: { art: "merged" }, hochgeladen: true }, "en").text,
    ).toBe("Synced: pulled updates from server, committed local changes, pushed.");

    expect(fehlerText("", "en")).toBe("Unknown error.");
    expect(statusEintrag("in-arbeit", "en").name).toBe("In progress");
    expect(statusEintrag("in-arbeit", "de").name).toBe("In Arbeit");
    expect(artName("fehler", "en")).toBe("Bug");
    expect(artName("fehler", "de")).toBe("Fehler");
  });
});
