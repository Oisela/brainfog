import { describe, expect, it } from "vitest";
import { abgleichText } from "./abgleich";

const jetzt = new Date("2026-11-13T15:00:00");
const ergebnis = { zeit: "2026-11-13T14:02:00+01:00", neu: [], fehler: [], gedaechtnis_aus: null, zeiten: [] };

describe("abgleichText", () => {
  it("shows nothing before the first sync, then its time", () => {
    expect(abgleichText({ laeuft: false, ergebnis: null, fehler: null }, jetzt)).toBeNull();
    expect(abgleichText({ laeuft: false, ergebnis, fehler: null }, jetzt)).toMatchObject({
      text: "Abgeglichen heute 14:02",
      fehler: false,
    });
  });

  it("names a guarded memory step without calling it an error", () => {
    const s = { laeuft: false, ergebnis: { ...ergebnis, gedaechtnis_aus: "live_kopie" as const }, fehler: null };
    expect(abgleichText(s, jetzt)).toMatchObject({ fehler: false, titel: "Gedächtnis nicht abgeglichen: Kopie des Vaults" });
  });

  it("is red for failed steps and for a sync that could not start", () => {
    const zwei = {
      ...ergebnis,
      fehler: [
        {
          schritt: "drive",
          text: "x",
          ursache: "unbekannt" as const,
          grund: "Google Drive konnte nicht abgeglichen werden.",
          schritt_danach: "Erneut versuchen oder Details ansehen.",
        },
        {
          schritt: "gedaechtnis",
          text: "y",
          ursache: "unbekannt" as const,
          grund: "Das Gedächtnis konnte nicht abgeglichen werden.",
          schritt_danach: "Erneut versuchen oder Details ansehen.",
        },
      ],
    };
    expect(abgleichText({ laeuft: false, ergebnis: zwei, fehler: null }, jetzt)).toMatchObject({
      text: "Fehler: Google Drive, Gedächtnis",
      fehler: true,
      gruende: ["Google Drive konnte nicht abgeglichen werden.", "Das Gedächtnis konnte nicht abgeglichen werden."],
      details: "Google Drive: x\nGedächtnis: y",
    });
    expect(abgleichText({ laeuft: false, ergebnis: null, fehler: "Kein Vault" }, jetzt)).toMatchObject({
      fehler: true,
      titel: "Kein Vault",
      gruende: ["Der Abgleich konnte nicht gestartet werden."],
      details: "Kein Vault",
    });
    expect(abgleichText({ laeuft: true, ergebnis: null, fehler: "alt" }, jetzt)?.text).toBe("Gleicht ab …");
  });

  it("exposes plain reasons, settings target, and Details whenever raw text is present", () => {
    const offline = {
      ...ergebnis,
      fehler: [
        {
          schritt: "drive",
          text: "no such host",
          ursache: "kein_netz" as const,
          grund: "Keine Verbindung zum Internet.",
          schritt_danach: "Verbindung prüfen und erneut versuchen.",
        },
        {
          schritt: "gedaechtnis",
          text: "Could not resolve host",
          ursache: "kein_netz" as const,
          grund: "Keine Verbindung zum Internet.",
          schritt_danach: "Verbindung prüfen und erneut versuchen.",
        },
      ],
    };
    const rOffline = abgleichText({ laeuft: false, ergebnis: offline, fehler: null }, jetzt);
    expect(rOffline).toMatchObject({
      text: "Fehler: Google Drive, Gedächtnis",
      fehler: true,
      gruende: ["Keine Verbindung zum Internet."],
      schritt: "Verbindung prüfen und erneut versuchen.",
      details: "Google Drive: no such host\nGedächtnis: Could not resolve host",
    });
    expect(rOffline?.einstellungen).toBeUndefined();

    const authDrive = {
      ...ergebnis,
      fehler: [
        {
          schritt: "drive",
          text: "invalid_grant",
          ursache: "anmeldung_abgelaufen" as const,
          grund: "Anmeldung bei Google abgelaufen.",
          schritt_danach: "In Einstellungen › Dateien neu verbinden.",
        },
      ],
    };
    const rAuthDrive = abgleichText({ laeuft: false, ergebnis: authDrive, fehler: null }, jetzt);
    expect(rAuthDrive).toMatchObject({
      gruende: ["Anmeldung bei Google abgelaufen."],
      schritt: "In Einstellungen › Dateien neu verbinden.",
      einstellungen: "dateien",
      details: "Google Drive: invalid_grant",
    });

    const authGit = {
      ...ergebnis,
      fehler: [
        {
          schritt: "gedaechtnis",
          text: "Authentication failed",
          ursache: "anmeldung_abgelaufen" as const,
          grund: "Anmeldung für das Gedächtnis abgelaufen.",
          schritt_danach: "In Einstellungen › Daten neu anmelden.",
        },
      ],
    };
    expect(abgleichText({ laeuft: false, ergebnis: authGit, fehler: null }, jetzt)?.einstellungen).toBe("daten");

    const ordner = {
      ...ergebnis,
      fehler: [
        {
          schritt: "drive",
          text: "directory not found",
          ursache: "ordner_fehlt" as const,
          grund: "Ein eingerichteter Ordner wurde nicht gefunden.",
          schritt_danach: "In Einstellungen › Dateien prüfen.",
        },
      ],
    };
    expect(abgleichText({ laeuft: false, ergebnis: ordner, fehler: null }, jetzt)?.einstellungen).toBe("dateien");

    const ohneText = {
      ...ergebnis,
      fehler: [
        {
          schritt: "drive",
          text: "   ",
          ursache: "unbekannt" as const,
          grund: "Google Drive konnte nicht abgeglichen werden.",
          schritt_danach: "Erneut versuchen oder Details ansehen.",
        },
      ],
    };
    expect(abgleichText({ laeuft: false, ergebnis: ohneText, fehler: null }, jetzt)?.details).toBeUndefined();

    const befehlFehlt = {
      ...ergebnis,
      fehler: [
        {
          schritt: "drive",
          text: "Befehl „systemctl“ nicht gefunden",
          ursache: "unbekannt" as const,
          grund: "Der eingestellte Google-Drive-Befehl wurde auf diesem Gerät nicht gefunden.",
          schritt_danach: "In Einstellungen › Dateien prüfen oder das Feld leeren.",
        },
      ],
    };
    expect(abgleichText({ laeuft: false, ergebnis: befehlFehlt, fehler: null }, jetzt)).toMatchObject({
      einstellungen: "dateien",
      details: "Google Drive: Befehl „systemctl“ nicht gefunden",
    });
  });

  it("shows the running step and how many files are read", () => {
    const lauf = (schritt: string, fertig = 0, gesamt = 0) =>
      abgleichText({ laeuft: true, ergebnis: null, fehler: null, schritt: { schritt, fertig, gesamt } }, jetzt)?.text;
    expect(lauf("drive")).toBe("Gleicht ab: Google Drive und Gedächtnis …");
    expect(lauf("gedaechtnis")).toBe("Gleicht ab: Gedächtnis …");
    expect(lauf("einlesen", 0, 0)).toBe("Gleicht ab: Einlesen …");
    expect(lauf("einlesen", 120, 800)).toBe("Abgleich: 120 von 800 Dateien");
  });
});
