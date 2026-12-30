// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoStand } from "../api";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { syncV2Store } from "../sync/store";
import { SyncZeichen } from "./SyncZeichen";

const m = vi.hoisted(() => ({
  stand: null as AutoStand | null,
  autoSyncCb: null as ((s: AutoStand) => void) | null,
  syncJetzt: vi.fn(),
  syncV2Abgleichen: vi.fn(),
  syncV2KonfigLesen: vi.fn(),
  meldeAppFehler: vi.fn(),
}));

vi.mock("../api", () => ({
  autoSyncStand: async () => m.stand,
  beiAutoSync: async (cb: (s: AutoStand) => void) => {
    m.autoSyncCb = cb;
    return () => {};
  },
}));
vi.mock("../einstellungen/befehle", () => ({ syncJetzt: m.syncJetzt }));
vi.mock("../feedback/konsole", () => ({ meldeAppFehler: m.meldeAppFehler }));
vi.mock("../sync/befehle", async (orig) => ({
  ...(await orig<typeof import("../sync/befehle")>()),
  syncV2Abgleichen: m.syncV2Abgleichen,
  syncV2KonfigLesen: m.syncV2KonfigLesen,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SyncZeichen: sync-now button in the header (#3119)", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    syncV2Store.resetFuerTest();
    m.stand = null;
    m.autoSyncCb = null;
    m.syncJetzt.mockReset();
    m.syncV2Abgleichen.mockReset();
    m.meldeAppFehler.mockReset();
    m.syncV2KonfigLesen.mockReset().mockRejectedValue(new Error("kein vault"));
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  const zeige = async () => {
    await act(async () => root.render(<SyncZeichen schmal />));
  };
  const jetzt = () => ziel.querySelector<HTMLButtonElement>('[data-testid="sync-jetzt"]');

  it("is hidden while no sync is set up", async () => {
    await zeige();
    expect(jetzt()).toBeNull();
  });

  it("shows the git status with last sync and pending changes in the tooltip and syncs on click", async () => {
    m.stand = { art: "synchron", offen: true, zuletzt: null } as AutoStand;
    let fertig!: () => void;
    m.syncJetzt.mockImplementation(() => new Promise<void>((r) => (fertig = r)));
    await zeige();
    const k = jetzt()!;
    expect(k.title).toContain("Änderungen warten");
    expect(k.title).toContain("Klicken: jetzt abgleichen");
    expect(k.className).not.toContain("laeuft");

    await act(async () => k.click());
    expect(m.syncJetzt).toHaveBeenCalledTimes(1);
    expect(jetzt()!.className).toContain("laeuft");
    expect(jetzt()!.disabled).toBe(true);

    await act(async () => fertig());
    expect(jetzt()!.className).not.toContain("laeuft");
  });

  it("uses Sync v2 when it is set up and names the last sync", async () => {
    m.syncV2KonfigLesen.mockResolvedValue({ konfig: { ziel: "s3" }, hat_geheimnis: true, hat_e2e_schluessel: false });
    m.syncV2Abgleichen.mockResolvedValue({
      konflikte: [],
      hochgeladen: [],
      heruntergeladen: [],
      zusammengefuehrt: [],
      lokal_geloescht: [],
      remote_geloescht: [],
    });
    await zeige();
    await act(async () => jetzt()!.click());
    expect(m.syncV2Abgleichen).toHaveBeenCalledTimes(1);
    expect(m.syncJetzt).not.toHaveBeenCalled();
    expect(jetzt()!.title).toMatch(/Zuletzt abgeglichen/);
  });

  it("shows an error state in colour and tooltip", async () => {
    m.stand = { art: "fehler", text: "Netz weg." } as AutoStand;
    await zeige();
    expect(jetzt()!.className).toContain("fehler");
    expect(jetzt()!.title).toContain("Sync-Fehler");
  });

  it("shows a failed click visibly without double-logging while auto-sync is off", async () => {
    m.stand = { art: "aus", grund: "schalter" } as AutoStand;
    m.syncJetzt.mockRejectedValue(new Error("Keine Verbindung zum Remote."));
    await zeige();
    await act(async () => jetzt()!.click());
    expect(jetzt()!.className).toContain("fehler");
    expect(jetzt()!.title).toContain("Sync-Fehler");
    expect(jetzt()!.title).toContain("Keine Verbindung zum Remote.");
    expect(ziel.querySelector('[data-testid="sync-zeichen"]')!.className).toContain("fehler");
    expect(m.meldeAppFehler).not.toHaveBeenCalled();

    // An auto-sync event with art !== "aus" clears the local error.
    await act(async () => m.autoSyncCb?.({ art: "synchron", offen: false, zuletzt: null } as AutoStand));
    expect(jetzt()!.className).not.toContain("fehler");
  });

  it("leaves a failed click to the auto-sync event while auto-sync is on", async () => {
    m.stand = { art: "synchron", offen: false, zuletzt: null } as AutoStand;
    m.syncJetzt.mockRejectedValue(new Error("Netz weg."));
    await zeige();
    await act(async () => jetzt()!.click());
    expect(jetzt()!.className).not.toContain("fehler");
    expect(jetzt()!.title).not.toContain("Netz weg.");
    expect(m.meldeAppFehler).not.toHaveBeenCalled();
  });

  it("starts only one git sync on a double click", async () => {
    m.stand = { art: "synchron", offen: true, zuletzt: null } as AutoStand;
    m.syncJetzt.mockImplementation(() => new Promise<void>(() => {}));
    await zeige();
    const k = jetzt()!;
    await act(async () => {
      k.click();
      k.click();
    });
    expect(m.syncJetzt).toHaveBeenCalledTimes(1);
  });

  it("is disabled and promises no click while Sync v2 is paused", async () => {
    m.syncV2KonfigLesen.mockResolvedValue({ konfig: { ziel: "s3" }, hat_geheimnis: true, hat_e2e_schluessel: false });
    syncV2Store.setzePausiert(true);
    await zeige();
    const k = jetzt()!;
    expect(k.disabled).toBe(true);
    expect(k.title).toContain("Sync pausiert");
    expect(k.title).not.toContain("Klicken: jetzt abgleichen");
  });

  it("opens the conflict dialog instead of syncing again on a Sync v2 conflict", async () => {
    m.syncV2KonfigLesen.mockResolvedValue({ konfig: { ziel: "s3" }, hat_geheimnis: true, hat_e2e_schluessel: false });
    m.syncV2Abgleichen.mockResolvedValue({
      konflikte: [{ pfad: "notizen/a.md", lokal: "a\n", remote: "b\n", markiert: "", bloecke: [], ist_binaer: false }],
      hochgeladen: [],
      heruntergeladen: [],
      zusammengefuehrt: [],
      lokal_geloescht: [],
      remote_geloescht: [],
    });
    await zeige();
    await act(async () => jetzt()!.click());
    const k = jetzt()!;
    expect(k.className).toContain("warnung");
    expect(k.getAttribute("aria-label")).toBe("Sync-Konflikte lösen");
    expect(k.title).toContain("Sync-Konflikte zu lösen");
    expect(k.title).not.toContain("Klicken: jetzt abgleichen");
    expect(document.querySelector('[aria-labelledby="konflikt-dialog-titel"]')).toBeNull();

    await act(async () => k.click());
    expect(m.syncV2Abgleichen).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[aria-labelledby="konflikt-dialog-titel"]')).not.toBeNull();
  });

  it("promises no click while a sync runs", async () => {
    m.stand = { art: "synchron", offen: true, zuletzt: null } as AutoStand;
    m.syncJetzt.mockImplementation(() => new Promise<void>(() => {}));
    await zeige();
    await act(async () => jetzt()!.click());
    expect(jetzt()!.title).not.toContain("Klicken: jetzt abgleichen");
  });

  it("waits for konfigLaden before opening SyncAssistent so the wizard receives fresh config", async () => {
    let fertigLaden!: (v: unknown) => void;
    m.syncV2KonfigLesen
      .mockResolvedValueOnce({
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
      })
      .mockImplementationOnce(() => new Promise((res) => { fertigLaden = res; }));

    await zeige();

    // Open popover and click "Sync einrichten".
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="sync-zeichen"]')!.click();
    });
    const einrichten = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="sync-popover"] button')].find(
      (b) => b.textContent?.includes("einrichten"),
    )!;
    await act(async () => {
      einrichten.click();
    });

    // Wizard must NOT mount while konfigLaden is still pending.
    expect(document.querySelector("#sync-assistent-titel")).toBeNull();

    await act(async () => {
      fertigLaden({
        konfig: {
          ziel: "webdav",
          endpoint: "https://dav.example.com/vault",
          bucket: "",
          region: "auto",
          prefix: "",
          zugang: "alice",
          webdav_bearer: false,
          selektiv: { logs: true, notizen_latex: true, pdfs: true, podcasts_audio: true, bilder: true },
          e2e_aktiv: false,
          takt_s: 15,
        },
        hat_geheimnis: true,
        hat_e2e_schluessel: false,
      });
      await Promise.resolve();
    });

    // Wizard mounts only after konfigLaden resolved and shows the freshly loaded WebDAV target.
    expect(document.querySelector("#sync-assistent-titel")).not.toBeNull();
    const webdavBtn = [...document.querySelectorAll<HTMLButtonElement>(".sync-ziel-knopf")].find((b) =>
      b.textContent?.includes("WebDAV"),
    )!;
    expect(webdavBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("shows an error in the popover instead of opening SyncAssistent with null when konfigLaden fails", async () => {
    await zeige();

    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="sync-zeichen"]')!.click();
    });
    const einrichten = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="sync-popover"] button')].find(
      (b) => b.textContent?.includes("einrichten"),
    )!;
    await act(async () => {
      einrichten.click();
      await Promise.resolve();
    });

    expect(document.querySelector("#sync-assistent-titel")).toBeNull();
    const alert = document.querySelector('[data-testid="sync-popover"] [role="alert"]');
    expect(alert?.textContent).toContain("ließ sich nicht laden");
  });

  it("localizes status text and sync-now button labels in EN mode", async () => {
    setzeAppSprache("en");
    try {
      await zeige();
      expect(ziel.querySelector('[data-testid="sync-zeichen"]')?.getAttribute("aria-label")).toBe("Set up sync");

      m.stand = { art: "synchron", zuletzt: null, offen: false };
      await act(async () => {
        m.autoSyncCb?.(m.stand!);
      });
      expect(ziel.querySelector('[data-testid="sync-zeichen"]')?.getAttribute("aria-label")).toBe("Synced");
      expect(ziel.querySelector('[data-testid="sync-jetzt"]')?.getAttribute("aria-label")).toBe("Sync now");
    } finally {
      setzeAppSprache("de");
    }
  });
});
