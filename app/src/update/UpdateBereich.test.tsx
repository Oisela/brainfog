// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../link/oeffnen", () => ({ linkOeffnen: vi.fn(async () => undefined) }));
vi.mock("./useUpdateCheck", () => ({ useReleases: () => [] }));

import { invoke } from "@tauri-apps/api/core";
import { linkOeffnen } from "../link/oeffnen";
import NeustartHinweis from "./NeustartHinweis";
import { resetNeustart } from "./neustart";
import StartHinweis from "./StartHinweis";
import UpdateBereich from "./UpdateBereich";
import { istAelter, resetStartBericht, vorigeUrl, type StartBericht, type Wiederherstellbar } from "./sicherheit";
import type { ReleaseInfo } from "./release";

const base = "https://github.com/Oisela/brainfog/releases";

const bericht = (extra: Partial<StartBericht> = {}): StartBericht => ({
  version: "0.5.0",
  schema: 1,
  neue_version: false,
  vorige: { version: "0.4.0", bis: "2026-10-30T08:00:00+01:00", schema: 1 },
  befund: null,
  schema_sprung: false,
  ...extra,
});

const backup = (name: string, extra: Partial<Wiederherstellbar> = {}): Wiederherstellbar => ({
  pfad: `C:\\daten\\backups\\v\\${name}`,
  art: "taeglich",
  version: null,
  datum: "2026-10-29",
  zeit: "2026-10-29T08:12:00+01:00",
  groesse: 4096,
  ...extra,
});

let antworten: Record<string, unknown>;

beforeEach(() => {
  resetStartBericht();
  antworten = {
    update_start: bericht(),
    backups_liste: [
      backup("vor-update-0.5.0-2026-10-30.bundle", { art: "vor_update", version: "0.5.0", datum: "2026-10-30" }),
      backup("lern-2026-10-29.bundle"),
    ],
    backup_wiederherstellen: { sicherung: "x", tag: "vor-wiederherstellen-1", commit: "abc", hinweis: null },
    update_sichern: { tag: "vor-update-0.4.0", pfad: "p", ohne_stand: null },
    update_befund_quittieren: null,
    zurueck_zu: null,
  };
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    const a = antworten[cmd];
    if (typeof a === "function") return (a as () => unknown)();
    if (a instanceof Error) throw a;
    return a;
  });
  vi.mocked(linkOeffnen).mockClear();
});

let aufraeumen: (() => void) | null = null;
afterEach(() => {
  aufraeumen?.();
  aufraeumen = null;
  resetNeustart();
});

async function warte() {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

async function zeige(el: ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  await warte();
  aufraeumen = () => {
    act(() => root.unmount());
    wurzel.remove();
  };
  return wurzel;
}

function knopf(wurzel: HTMLElement, text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`kein Knopf „${text}“ in: ${wurzel.textContent}`);
  return b;
}

async function klick(wurzel: HTMLElement, text: string) {
  await act(async () => knopf(wurzel, text).click());
  await warte();
}

const aufrufe = (cmd: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === cmd);

describe("vorigeUrl and istAelter", () => {
  const releases: ReleaseInfo[] = [
    { version: "0.4.0", date: null, pageUrl: `${base}/tag/v0.4.0`, assets: { windows: `${base}/download/v0.4.0/s.exe` } },
  ];

  it("takes the installer of that release, else its page", () => {
    expect(vorigeUrl("0.4.0", releases, "windows")).toBe(`${base}/download/v0.4.0/s.exe`);
    expect(vorigeUrl("0.4.0", releases, "linux")).toBe(`${base}/tag/v0.4.0`);
    expect(vorigeUrl("0.3.1", releases, "windows")).toBe(`${base}/tag/v0.3.1`);
  });

  it("refuses anything that is no version", () => {
    for (const bad of ["", "latest", "../../x", "0.4.0/../../evil", "0.4.0?x=1"]) {
      expect(vorigeUrl(bad, releases, "windows"), bad).toBeNull();
    }
  });

  it("offers only older versions", () => {
    expect(istAelter("0.4.0", "0.5.0")).toBe(true);
    expect(istAelter("0.6.0", "0.5.0")).toBe(false);
    expect(istAelter("0.5.0", "0.5.0")).toBe(false);
    expect(istAelter("kaputt", "0.5.0")).toBe(false);
  });
});

describe("UpdateBereich", () => {
  it("restores a vault state only after the second click", async () => {
    const w = await zeige(<UpdateBereich />);
    expect(w.textContent).toContain("Vor dem Update auf v0.5.0");
    expect(w.textContent).toContain("Tägliches Backup");

    await klick(w, "Diesen Stand wiederherstellen");
    expect(aufrufe("backup_wiederherstellen")).toHaveLength(0);
    expect(w.textContent).toContain("Vorher wird der jetzige Stand gesichert");

    await klick(w, "Abbrechen");
    expect(aufrufe("backup_wiederherstellen")).toHaveLength(0);

    await klick(w, "Diesen Stand wiederherstellen");
    await klick(w, "Ja, diesen Stand wiederherstellen");
    const neuestes = (antworten.backups_liste as Wiederherstellbar[])[0];
    expect(aufrufe("backup_wiederherstellen")).toEqual([["backup_wiederherstellen", { pfad: neuestes.pfad }]]);
    expect(w.textContent).toContain("Wiederhergestellt.");
    expect(aufrufe("backups_liste").length).toBeGreaterThanOrEqual(2);
  });

  it("shows why a restore failed and keeps the question open", async () => {
    antworten.backup_wiederherstellen = new Error("Dieses Backup gehört zu einem anderen Vault; nichts geändert.");
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Diesen Stand wiederherstellen");
    await klick(w, "Ja, diesen Stand wiederherstellen");
    expect(w.textContent).toContain("anderen Vault");
    expect(knopf(w, "Ja, diesen Stand wiederherstellen")).toBeTruthy();
  });

  it("goes back to the previous version: confirm, save the vault, then install it", async () => {
    const w = await zeige(<><UpdateBereich /><NeustartHinweis /></>);
    expect(w.textContent).toContain("v0.4.0");
    await klick(w, "Vorige Version wiederherstellen");
    expect(aufrufe("update_sichern")).toHaveLength(0);
    expect(aufrufe("zurueck_zu")).toHaveLength(0);
    expect(w.textContent).toContain("prüft die Signatur");

    await klick(w, "Ja, zurück zu v0.4.0");
    const reihe = vi.mocked(invoke).mock.calls.map((c) => c[0]);
    expect(reihe.indexOf("update_sichern")).toBeGreaterThanOrEqual(0);
    expect(reihe.indexOf("update_sichern")).toBeLessThan(reihe.indexOf("zurueck_zu"));
    expect(aufrufe("update_sichern")).toEqual([["update_sichern", { version: "0.4.0" }]]);
    expect(aufrufe("zurueck_zu")).toEqual([["zurueck_zu", { version: "0.4.0" }]]);
    expect(w.querySelector("[data-testid=neustart-hinweis]")?.textContent).toContain("startet neu");
    expect(knopf(w, "Vorige Version wiederherstellen").disabled).toBe(true);
    expect(linkOeffnen).not.toHaveBeenCalled();
  });

  it("opens the download page when installing fails for non-signature reasons", async () => {
    antworten.zurueck_zu = new Error("installer not supported");
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Vorige Version wiederherstellen");
    await klick(w, "Ja, zurück zu v0.4.0");
    expect(linkOeffnen).toHaveBeenCalledWith(`${base}/tag/v0.4.0`);
    expect(w.textContent).toContain("installer not supported");
    expect(w.textContent).toContain("Download ist im Browser geöffnet");
  });

  it("never opens the browser download after a signature verification failure", async () => {
    antworten.zurueck_zu = new Error("signature mismatch");
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Vorige Version wiederherstellen");
    await klick(w, "Ja, zurück zu v0.4.0");
    expect(linkOeffnen).not.toHaveBeenCalled();
    expect(w.textContent).toContain("Signaturprüfung fehlgeschlagen");
    expect(w.textContent).toContain("signature mismatch");
    expect(w.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("asks again before installing when the snapshot failed", async () => {
    antworten.update_sichern = new Error("Es ist kein Vault geöffnet.");
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Vorige Version wiederherstellen");
    await klick(w, "Ja, zurück zu v0.4.0");
    expect(aufrufe("zurueck_zu")).toHaveLength(0);
    expect(w.textContent).toContain("kein Vault geöffnet");
    await klick(w, "Trotzdem zurück zu v0.4.0");
    expect(aufrufe("update_sichern")).toHaveLength(1);
    expect(aufrufe("zurueck_zu")).toHaveLength(1);
  });

  it("asks again before installing when the snapshot lacks the uncommitted changes", async () => {
    antworten.update_sichern = { tag: "vor-update-0.4.0", pfad: "p", ohne_stand: "x.md gesperrt" };
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Vorige Version wiederherstellen");
    await klick(w, "Ja, zurück zu v0.4.0");
    expect(aufrufe("zurueck_zu")).toHaveLength(0);
    expect(w.textContent).toContain("x.md gesperrt");
    await klick(w, "Trotzdem zurück zu v0.4.0");
    expect(aufrufe("zurueck_zu")).toHaveLength(1);
  });

  it("shows the note of a restore that fell back to the last commit", async () => {
    antworten.backup_wiederherstellen = {
      sicherung: "x",
      tag: "vor-wiederherstellen-1",
      commit: "abc",
      hinweis: "Der gesicherte Arbeitsstand war nicht brauchbar.",
    };
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Diesen Stand wiederherstellen");
    await klick(w, "Ja, diesen Stand wiederherstellen");
    expect(w.textContent).toContain("Wiederhergestellt.");
    expect(w.textContent).toContain("Der gesicherte Arbeitsstand war nicht brauchbar.");
  });

  it("offers no way back without a known older version", async () => {
    antworten.update_start = bericht({ vorige: null });
    antworten.backups_liste = [];
    const w = await zeige(<UpdateBereich />);
    expect(() => knopf(w, "Vorige Version wiederherstellen")).toThrow();
    expect(w.textContent).toContain("Noch keine bekannt");
    expect(w.textContent).toContain("Noch keine Backups");

    resetStartBericht();
    antworten.update_start = bericht({ vorige: { version: "0.6.0", bis: "2026-10-30T08:00:00+01:00", schema: 1 } });
    aufraeumen?.();
    const w2 = await zeige(<UpdateBereich />);
    expect(() => knopf(w2, "Vorige Version wiederherstellen")).toThrow();
  });

  it("warns when there is a schema jump that the state before update must be restored", async () => {
    antworten.update_start = bericht({ schema_sprung: true });
    const w = await zeige(<UpdateBereich />);
    expect(w.textContent).toContain("Das Datenformat hat sich geändert");
    expect(w.textContent).toContain("vor Update“ einspielen, statt einfach zu installieren");

    await klick(w, "Vorige Version wiederherstellen");
    expect(w.textContent).toContain("Mit v0.5.0 hat sich das Datenformat geändert");
    expect(w.textContent).toContain("Die ältere Version kann neuere Daten sonst nicht lesen");
  });

  it("clears a previous error when reopening the question", async () => {
    antworten.update_sichern = new Error("Sicherung fehlgeschlagen");
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Vorige Version wiederherstellen");
    await klick(w, "Ja, zurück zu v0.4.0");
    expect(w.textContent).toContain("Sicherung unvollständig: Error: Sicherung fehlgeschlagen");

    await klick(w, "Abbrechen");
    expect(w.querySelector(".ub-frage")).toBeNull();

    // Reopen question: error should be cleared
    await klick(w, "Vorige Version wiederherstellen");
    expect(w.textContent).not.toContain("Sicherung unvollständig");
    expect(w.textContent).toContain("Ja, zurück zu v0.4.0");
  });

  it("shows only the newest 3 backups initially, and can expand to all", async () => {
    antworten.backups_liste = [
      backup("lern-2026-11-04.bundle", { zeit: "2026-11-04T08:00:00+01:00" }),
      backup("lern-2026-11-03.bundle", { zeit: "2026-11-03T08:00:00+01:00" }),
      backup("lern-2026-11-02.bundle", { zeit: "2026-11-02T08:00:00+01:00" }),
      backup("lern-2026-11-01.bundle", { zeit: "2026-11-01T08:00:00+01:00" }),
    ];
    const w = await zeige(<UpdateBereich />);
    expect(w.textContent).toContain("4.11.2026");
    expect(w.textContent).toContain("3.11.2026");
    expect(w.textContent).toContain("2.11.2026");
    expect(w.textContent).not.toContain("1.11.2026");
    expect(w.textContent).toContain("Alle 4 zeigen");

    await klick(w, "Alle 4 zeigen");
    expect(w.textContent).toContain("1.11.2026");
    expect(w.textContent).toContain("Weniger zeigen");
  });

  it("links to data instead of rendering the list when mitStaenden=false", async () => {
    const onDaten = vi.fn();
    const w = await zeige(<UpdateBereich mitStaenden={false} onSeiteDaten={onDaten} />);
    expect(w.textContent).toContain("Zu den Vault-Ständen unter Dateien & Daten …");
    expect(w.textContent).not.toContain("unter Daten");
    expect(w.querySelector(".ub-liste")).toBeNull();

    await klick(w, "Zu den Vault-Ständen unter Dateien & Daten …");
    expect(onDaten).toHaveBeenCalledOnce();
  });
});

describe("StartHinweis", () => {
  it("stays hidden without a finding", async () => {
    const w = await zeige(<StartHinweis />);
    expect(w.querySelector("[data-testid=start-hinweis]")).toBeNull();
  });

  it("names the new errors, brings both ways back and can be dismissed", async () => {
    antworten.update_start = bericht({
      neue_version: true,
      befund: { version: "0.5.0", vault_fehler: null, neue_fehler: ["lektionen/a.md: kaputt", "lektionen/b.md: auch"] },
    });
    const w = await zeige(<StartHinweis />);
    const hinweis = w.querySelector("[data-testid=start-hinweis]");
    expect(hinweis?.getAttribute("role")).toBe("alert");
    expect(w.textContent).toContain("2 neue Fehler");
    expect(w.textContent).toContain("lektionen/a.md: kaputt");
    expect(knopf(w, "Vorige Version wiederherstellen")).toBeTruthy();
    expect(knopf(w, "Diesen Stand wiederherstellen")).toBeTruthy();

    await klick(w, "Passt so, nicht mehr zeigen");
    expect(aufrufe("update_befund_quittieren")).toHaveLength(1);
    expect(w.querySelector("[data-testid=start-hinweis]")).toBeNull();
  });

  it("explains a vault that does not open", async () => {
    antworten.update_start = bericht({
      befund: { version: "0.5.0", vault_fehler: "vault schema 9 is newer", neue_fehler: [] },
    });
    const w = await zeige(<StartHinweis />);
    expect(w.textContent).toContain("Der Vault lässt sich nicht öffnen");
    expect(w.textContent).toContain("schema 9");
    await klick(w, "Später");
    expect(w.querySelector("[data-testid=start-hinweis]")).toBeNull();
    expect(aufrufe("update_befund_quittieren")).toHaveLength(0);
  });

  it("ignores rapid double-click on 'Passt so, nicht mehr zeigen' (#2688)", async () => {
    let fertig!: () => void;
    antworten.update_start = bericht({
      befund: { version: "0.5.0", vault_fehler: null, neue_fehler: ["x"] },
    });
    antworten.update_befund_quittieren = () => new Promise<void>((r) => { fertig = r; });
    const w = await zeige(<StartHinweis />);
    const b = knopf(w, "Passt so, nicht mehr zeigen")!;
    await act(async () => {
      b.click();
      b.click();
    });
    expect(aufrufe("update_befund_quittieren")).toHaveLength(1);
    expect(b.disabled).toBe(true);
    await act(async () => {
      fertig();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  });

  it("ignores stale out-of-order backupsListe responses and reports errors with role=alert (#2688)", async () => {
    let loeseAlt!: (v: unknown) => void;
    let loeseNeu!: (v: unknown) => void;
    let runde = 0;
    antworten.backups_liste = () => {
      runde += 1;
      if (runde === 1) return new Promise((r) => { loeseAlt = r; });
      return new Promise((r) => { loeseNeu = r; });
    };
    const w = await zeige(<UpdateBereich />);
    await act(async () => {
      window.dispatchEvent(new Event("lern-backup"));
    });
    await act(async () => {
      loeseNeu([
        { pfad: "/neu.bundle", art: "vor_update", version: "0.9.0", datum: "2026-12-22", zeit: null, groesse: 2048 },
      ]);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    await act(async () => {
      loeseAlt([
        { pfad: "/alt.bundle", art: "taeglich", version: null, datum: "2026-01-01", zeit: null, groesse: 1024 },
      ]);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(w.textContent).toContain("Vor dem Update auf v0.9.0");
    expect(w.textContent).not.toContain("Tägliches Backup");

    antworten.backups_liste = () => Promise.reject("Platte voll");
    await act(async () => {
      window.dispatchEvent(new Event("lern-backup"));
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    const alert = w.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Platte voll");
  });

  it("prevents double-click on vault backup restore (#2688)", async () => {
    let fertig!: (v: unknown) => void;
    antworten.backups_liste = [
      { pfad: "/b1.bundle", art: "taeglich", version: null, datum: "2026-12-20", zeit: null, groesse: 1024 },
    ];
    antworten.backup_wiederherstellen = () => new Promise((r) => { fertig = r; });
    const w = await zeige(<UpdateBereich />);
    await klick(w, "Diesen Stand wiederherstellen");
    const bestaetigen = knopf(w, "Ja, diesen Stand wiederherstellen")!;
    await act(async () => {
      bestaetigen.click();
      bestaetigen.click();
    });
    expect(aufrufe("backup_wiederherstellen")).toHaveLength(1);
    expect(bestaetigen.disabled).toBe(true);
    await act(async () => {
      fertig({ commit: "abc", hinweis: null });
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  });

  it("renders English labels and en-US dates when app language is EN", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      antworten.backups_liste = [
        backup("lern-2026-11-04.bundle", { zeit: "2026-11-04T08:00:00+01:00" }),
        backup("lern-2026-11-03.bundle", { zeit: "2026-11-03T08:00:00+01:00" }),
        backup("lern-2026-11-02.bundle", { zeit: "2026-11-02T08:00:00+01:00" }),
        backup("lern-2026-11-01.bundle", { zeit: "2026-11-01T08:00:00+01:00" }),
      ];
      const w = await zeige(<UpdateBereich />);
      expect(w.textContent).toContain("Previous version");
      expect(w.textContent).toContain("Restore vault snapshot");
      expect(w.textContent).toContain("Daily backup");
      expect(w.textContent).toContain("11/4/2026");
      expect(w.textContent).toContain("Show all 4");
      await klick(w, "Show all 4");
      expect(w.textContent).toContain("Show less");
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });
});
