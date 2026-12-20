// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VaultContext } from "../vault";
import type { SyncStand } from "./befehle";
import { SeiteDaten, SyncAbschnitt } from "./SeiteDaten";

vi.mock("../update/useUpdateCheck", () => ({
  useUpdateCheck: () => ({ version: "0.5.0", url: "https://github.com/Oisela/lernplattform-releases/releases/x" }),
  useReleases: () => [],
}));

const MIT_REMOTE: SyncStand = {
  git: true,
  remote: true,
  status: { branch: "main", changed: [], ahead: 0, behind: 0 },
  konflikte: [],
};

let sync = MIT_REMOTE;
let auto = true;
let bilderSync = false;
let uncommitted: number | null = 0;
let backupOrdner = "C:/b";
let setzenFehler: string | null = null;
let bilderSyncFehler: string | null = null;
const befehle: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: { an?: boolean }) => {
    befehle.push(befehl);
    if (befehl === "sync_status") return sync;
    if (befehl === "auto_sync_an") return auto;
    if (befehl === "auto_sync_setzen") {
      if (setzenFehler) throw setzenFehler;
      auto = args?.an === true;
      return auto;
    }
    if (befehl === "feedback_bilder_sync_an") return bilderSync;
    if (befehl === "feedback_bilder_sync_setzen") {
      if (bilderSyncFehler) throw bilderSyncFehler;
      bilderSync = args?.an === true;
      return bilderSync;
    }
    if (befehl === "backup_status") return { ordner: backupOrdner, letztes: null, anzahl: 0, warnung: false, uncommitted };
    if (befehl === "backups_liste") return [];
    if (befehl === "start_bericht") return null;
    if (befehl === "backup_jetzt") return { eintrag: { groesse: 100 }, uncommitted: 0, aufgeraeumt: 0 };
    if (befehl === "sync_jetzt") return { committet: false, geholt: { art: "up_to_date" }, hochgeladen: false };
    if (befehl === "sync_v2_konfig_lesen") {
      return {
        konfig: {
          ziel: "aus",
          endpoint: "",
          bucket: "",
          region: "auto",
          prefix: "",
          zugang: "",
          webdav_bearer: false,
          selektiv: { logs: true, notizen_latex: true, pdfs: true, podcasts_audio: true, bilder: true },
          e2e_aktiv: true,
          takt_s: 30,
        },
        hat_geheimnis: false,
        hat_e2e_schluessel: false,
      };
    }
    throw `unbekannter Befehl ${befehl}`;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SyncAbschnitt: Automatisch synchronisieren", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    sync = MIT_REMOTE;
    auto = true;
    bilderSync = false;
    setzenFehler = null;
    bilderSyncFehler = null;
    befehle.length = 0;
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  const zeige = async () => {
    await act(async () => root.render(<SyncAbschnitt />));
  };
  const schalter = () => ziel.querySelector<HTMLButtonElement>('[role="switch"]');

  it("is on by default and switches off through the shell", async () => {
    await zeige();
    expect(ziel.textContent).toContain("Automatisch synchronisieren");
    expect(schalter()?.getAttribute("aria-checked")).toBe("true");
    await act(async () => schalter()!.click());
    expect(befehle).toContain("auto_sync_setzen");
    expect(auto).toBe(false);
    expect(schalter()?.getAttribute("aria-checked")).toBe("false");
  });

  it("shows a refused switch and keeps the stored state", async () => {
    setzenFehler = "Kein Schreibzugriff auf .lern/";
    await zeige();
    await act(async () => schalter()!.click());
    expect(ziel.textContent).toContain("Kein Schreibzugriff");
    expect(schalter()?.getAttribute("aria-checked")).toBe("true");
  });

  it("is not offered without git or a remote", async () => {
    sync = { ...MIT_REMOTE, remote: false };
    await zeige();
    expect(schalter()).toBeNull();
    expect(befehle).not.toContain("auto_sync_an");
    expect(befehle).not.toContain("feedback_bilder_sync_an");
    act(() => root.unmount());
    root = createRoot(ziel);
    sync = { git: false, remote: false, status: null, konflikte: [] };
    await zeige();
    expect(schalter()).toBeNull();
  });
});

describe("SyncAbschnitt: Feedback-Screenshots mitsyncen", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    sync = MIT_REMOTE;
    auto = true;
    bilderSync = false;
    setzenFehler = null;
    bilderSyncFehler = null;
    befehle.length = 0;
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  const zeige = async () => {
    await act(async () => root.render(<SyncAbschnitt />));
  };
  const bilderSchalter = () =>
    [...ziel.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((b) =>
      b.textContent?.includes("Mitsyncen"),
    ) ?? null;

  it("is off by default and toggles on and off through the shell", async () => {
    await zeige();
    expect(ziel.textContent).toContain("Feedback-Screenshots mitsyncen");
    expect(bilderSchalter()?.getAttribute("aria-checked")).toBe("false");

    await act(async () => bilderSchalter()!.click());
    expect(befehle).toContain("feedback_bilder_sync_setzen");
    expect(bilderSync).toBe(true);
    expect(bilderSchalter()?.getAttribute("aria-checked")).toBe("true");

    await act(async () => bilderSchalter()!.click());
    expect(bilderSync).toBe(false);
    expect(bilderSchalter()?.getAttribute("aria-checked")).toBe("false");
  });

  it("shows an error and keeps the stored state when toggling fails", async () => {
    bilderSyncFehler = ".gitignore nicht schreibbar";
    await zeige();
    await act(async () => bilderSchalter()!.click());
    expect(ziel.textContent).toContain(".gitignore nicht schreibbar");
    expect(bilderSchalter()?.getAttribute("aria-checked")).toBe("false");
  });
});

describe("SeiteDaten: Update und Backups", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    befehle.length = 0;
    uncommitted = 0;
    backupOrdner = "C:/b";
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("renders update section with data-testid='update-bereich' and update button", async () => {
    await act(async () =>
      root.render(
        <VaultContext.Provider
          value={{
            vault: { root: "C:/vault", id: "v1", schema: 1, device: "g", devices: ["g"], stats: {} },
            wechsle: vi.fn(),
            fehler: null,
            setVault: vi.fn(),
          }}
        >
          <SeiteDaten />
        </VaultContext.Provider>,
      ),
    );
    expect(ziel.querySelector('[data-testid="update-bereich"]')).not.toBeNull();
    const updateKnopf = Array.from(ziel.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Update verfügbar: v0.5.0"),
    );
    expect(updateKnopf).toBeDefined();
    // Not the same word as the Datei-Vaults of Settings › Dateien (14. 11.).
    expect(ziel.querySelector("#h-vault")?.textContent).toBe("Lern-Vault (alt)");
    expect(ziel.textContent).toContain("Einstellungen › Dateien & Daten");
    expect(ziel.textContent).not.toContain("Mit 0.6");
  });

  it("reloads the backups list when 'Jetzt sichern' runs", async () => {
    await act(async () =>
      root.render(
        <VaultContext.Provider
          value={{
            vault: { root: "C:/vault", id: "v1", schema: 1, device: "g", devices: ["g"], stats: {} },
            wechsle: vi.fn(),
            fehler: null,
            setVault: vi.fn(),
          }}
        >
          <SeiteDaten />
        </VaultContext.Provider>,
      ),
    );
    const anzahlVorher = befehle.filter((b) => b === "backups_liste").length;
    expect(anzahlVorher).toBeGreaterThanOrEqual(1);

    const sichernKnopf = Array.from(ziel.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Jetzt sichern"),
    );
    expect(sichernKnopf).toBeDefined();

    await act(async () => {
      sichernKnopf!.click();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });

    const anzahlNachher = befehle.filter((b) => b === "backups_liste").length;
    expect(anzahlNachher).toBeGreaterThan(anzahlVorher);
  });

  it("does not fire lern-backup event when 'Jetzt abgleichen' runs", async () => {
    let backupEreignis = false;
    const handler = () => {
      backupEreignis = true;
    };
    window.addEventListener("lern-backup", handler);
    try {
      await act(async () =>
        root.render(
          <VaultContext.Provider
            value={{
              vault: { root: "C:/vault", id: "v1", schema: 1, device: "g", devices: ["g"], stats: {} },
              wechsle: vi.fn(),
              fehler: null,
              setVault: vi.fn(),
            }}
          >
            <SeiteDaten />
          </VaultContext.Provider>,
        ),
      );
      const syncKnopf = Array.from(ziel.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Jetzt abgleichen"),
      );
      expect(syncKnopf).toBeDefined();

      await act(async () => {
        syncKnopf!.click();
        for (let i = 0; i < 8; i++) await Promise.resolve();
      });

      expect(backupEreignis).toBe(false);
    } finally {
      window.removeEventListener("lern-backup", handler);
    }
  });

  it("disables 'Jetzt sichern' with tooltip when vault is not a Git repository (#1712)", async () => {
    uncommitted = null;
    await act(async () =>
      root.render(
        <VaultContext.Provider
          value={{
            vault: { root: "C:/vault", id: "v1", schema: 1, device: "g", devices: ["g"], stats: {} },
            wechsle: vi.fn(),
            fehler: null,
            setVault: vi.fn(),
          }}
        >
          <SeiteDaten />
        </VaultContext.Provider>,
      ),
    );
    const sichernKnopf = Array.from(ziel.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Jetzt sichern"),
    );
    expect(sichernKnopf).toBeDefined();
    expect(sichernKnopf!.disabled).toBe(true);
    expect(sichernKnopf!.title).toContain("kein Git-Repository");

    await act(async () => {
      sichernKnopf!.click();
    });
    expect(befehle).not.toContain("backup_jetzt");
  });

  it("renders Sync v2 alongside Git sync and strips verbatim prefixes from displayed paths", async () => {
    backupOrdner = "\\\\?\\G:\\Backups";
    await act(async () =>
      root.render(
        <VaultContext.Provider
          value={{
            vault: { root: "\\\\?\\G:\\Vault", id: "v1", schema: 1, device: "g", devices: ["g"], stats: {} },
            wechsle: vi.fn(),
            fehler: null,
            setVault: vi.fn(),
          }}
        >
          <SeiteDaten />
        </VaultContext.Provider>,
      ),
    );
    expect(ziel.querySelector("#e-sync-v2")).not.toBeNull();
    expect(ziel.querySelector("#h-sync-v2")?.textContent).toContain("Sync v2");
    expect(ziel.textContent).toContain("Sync einrichten");
    expect(ziel.querySelector("#h-sync")?.textContent).toContain("Sync");
    expect(befehle).toContain("sync_v2_konfig_lesen");
    expect(befehle).toContain("sync_status");
    expect(ziel.querySelector("#e-vault .pfad")?.textContent).toBe("G:\\Vault");
    expect(ziel.textContent).toContain("G:\\Backups");
    expect(ziel.textContent).not.toContain("\\\\?\\");
  });
});
