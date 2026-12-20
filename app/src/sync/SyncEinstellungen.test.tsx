// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncEinstellungen } from "./SyncEinstellungen";
import { syncV2Store } from "./store";
import type { SyncV2KonfigAntwort, SyncV2KonfigEingabe } from "./befehle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let konfigAntwort: SyncV2KonfigAntwort;
let lesenFehler: string | null = null;
let letzteEingabe: SyncV2KonfigEingabe | null = null;
let konflikteBeiAbgleich: unknown[] = [];
let befehle: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: { eingabe?: SyncV2KonfigEingabe }) => {
    befehle.push(befehl);
    if (befehl === "sync_v2_konfig_lesen") {
      if (lesenFehler) throw lesenFehler;
      return konfigAntwort;
    }
    if (befehl === "sync_v2_konfig_speichern") {
      letzteEingabe = args?.eingabe ?? null;
      konfigAntwort = {
        konfig: args!.eingabe!.konfig,
        hat_geheimnis: args!.eingabe!.geheimnis_loeschen ? false : konfigAntwort.hat_geheimnis,
        hat_e2e_schluessel: args!.eingabe!.e2e_schluessel_loeschen
          ? false
          : konfigAntwort.hat_e2e_schluessel,
      };
      return konfigAntwort;
    }
    if (befehl === "sync_v2_abgleichen") {
      return {
        hochgeladen: ["notizen/a.md"],
        heruntergeladen: [],
        zusammengefuehrt: [],
        lokal_geloescht: [],
        remote_geloescht: [],
        uebersprungen: [],
        konflikte: konflikteBeiAbgleich,
        papierkorb_snapshots: [],
      };
    }
    throw `unbekannter Befehl ${befehl}`;
  }),
}));

const STANDARD_AUS: SyncV2KonfigAntwort = {
  konfig: {
    ziel: "aus",
    endpoint: "",
    bucket: "",
    region: "auto",
    prefix: "",
    zugang: "",
    webdav_bearer: false,
    selektiv: {
      logs: true,
      notizen_latex: true,
      pdfs: true,
      podcasts_audio: true,
      bilder: true,
    },
    e2e_aktiv: true,
    takt_s: 30,
  },
  hat_geheimnis: false,
  hat_e2e_schluessel: false,
};

const AKTIV_S3: SyncV2KonfigAntwort = {
  konfig: {
    ziel: "s3",
    endpoint: "https://acct.r2.cloudflarestorage.com",
    bucket: "mein-vault",
    region: "auto",
    prefix: "prod",
    zugang: "AKIA123",
    webdav_bearer: false,
    selektiv: {
      logs: true,
      notizen_latex: true,
      pdfs: true,
      podcasts_audio: false,
      bilder: true,
    },
    e2e_aktiv: true,
    takt_s: 30,
  },
  hat_geheimnis: true,
  hat_e2e_schluessel: true,
};

function klickKnopf(container: HTMLElement, text: string) {
  const knopf = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes(text),
  );
  if (!knopf) throw new Error(`Knopf "${text}" nicht gefunden in: ${container.textContent}`);
  knopf.click();
}

describe("SyncEinstellungen", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    syncV2Store.resetFuerTest();
    konfigAntwort = STANDARD_AUS;
    lesenFehler = null;
    letzteEingabe = null;
    konflikteBeiAbgleich = [];
    befehle = [];
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("shows empty state and opens setup wizard portalled to document.body when Sync v2 is off", async () => {
    await act(async () => {
      root.render(<SyncEinstellungen />);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(ziel.textContent).toContain("Noch nicht eingerichtet");
    await act(async () => klickKnopf(ziel, "Sync einrichten"));
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(ziel.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows error state with retry button when reading config fails", async () => {
    lesenFehler = "Konfigurationsdatei beschädigt.";
    await act(async () => {
      root.render(<SyncEinstellungen />);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(ziel.textContent).toContain("Konfigurationsdatei beschädigt.");
    lesenFehler = null;
    await act(async () => {
      klickKnopf(ziel, "Erneut versuchen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(ziel.textContent).toContain("Noch nicht eingerichtet");
  });

  it("renders configured overview, toggles selective sync, pauses, and disconnects", async () => {
    konfigAntwort = AKTIV_S3;
    await act(async () => {
      root.render(<SyncEinstellungen />);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(ziel.textContent).toContain("S3 / Cloudflare R2");
    expect(ziel.textContent).toContain("mein-vault");
    expect(ziel.textContent).toContain("E2E-Verschlüsselung");

    // Toggle PDFs selective sync.
    const pdfSchalter = [...ziel.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((b) =>
      b.textContent?.includes("PDFs"),
    )!;
    expect(pdfSchalter.getAttribute("aria-checked")).toBe("true");
    await act(async () => {
      pdfSchalter.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(letzteEingabe?.konfig.selektiv.pdfs).toBe(false);

    // Pause / Resume.
    await act(async () => klickKnopf(ziel, "Pause"));
    expect(ziel.textContent).toContain("Pausiert");
    await act(async () => klickKnopf(ziel, "Fortsetzen"));
    expect(ziel.textContent).not.toContain("Pausiert");

    // Run manual sync.
    await act(async () => {
      klickKnopf(ziel, "Jetzt abgleichen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(befehle).toContain("sync_v2_abgleichen");

    // Disconnect (2-step confirmation).
    await act(async () => klickKnopf(ziel, "Trennen"));
    await act(async () => {
      klickKnopf(ziel, "Wirklich trennen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(letzteEingabe?.konfig.ziel).toBe("aus");
    expect(letzteEingabe?.geheimnis_loeschen).toBe(true);
    expect(ziel.textContent).toContain("Noch nicht eingerichtet");
  });

  it("clears previous conflicts, files, timestamp, and pause state when disconnecting", async () => {
    konfigAntwort = AKTIV_S3;
    konflikteBeiAbgleich = [
      {
        pfad: "notizen/konflikt.md",
        lokal: "L",
        remote: "R",
        markiert: "M",
        bloecke: [],
        ist_binaer: false,
      },
    ];
    await act(async () => {
      root.render(<SyncEinstellungen />);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    await act(async () => {
      klickKnopf(ziel, "Jetzt abgleichen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(syncV2Store.zustand().stand).toBe("konflikt");
    expect(syncV2Store.zustand().konflikte).toHaveLength(1);
    expect(syncV2Store.zustand().letzteDateien).toHaveLength(1);
    expect(syncV2Store.zustand().zuletzt).not.toBeNull();
    await act(async () => klickKnopf(ziel, "Pause"));
    expect(syncV2Store.zustand().pausiert).toBe(true);

    await act(async () => klickKnopf(ziel, "Trennen"));
    await act(async () => {
      klickKnopf(ziel, "Wirklich trennen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(syncV2Store.zustand().stand).toBe("synchron");
    expect(syncV2Store.zustand().fehler).toBeNull();
    expect(syncV2Store.zustand().konflikte).toEqual([]);
    expect(syncV2Store.zustand().letzteDateien).toEqual([]);
    expect(syncV2Store.zustand().zuletzt).toBeNull();
    expect(syncV2Store.zustand().pausiert).toBe(false);
    expect(localStorage.getItem("lern.syncV2.pausiert")).toBe("0");
  });

  it("keeps a newer config from syncV2Store when toggling selective sync", async () => {
    konfigAntwort = AKTIV_S3;
    await act(async () => {
      root.render(<SyncEinstellungen />);
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    const neuereAntwort: SyncV2KonfigAntwort = {
      konfig: {
        ziel: "webdav",
        endpoint: "https://dav.example.org/vault",
        bucket: "",
        region: "",
        prefix: "",
        zugang: "nutzer",
        webdav_bearer: true,
        selektiv: {
          logs: true,
          notizen_latex: true,
          pdfs: true,
          podcasts_audio: false,
          bilder: true,
        },
        e2e_aktiv: false,
        takt_s: 30,
      },
      hat_geheimnis: true,
      hat_e2e_schluessel: false,
    };
    await act(async () => {
      syncV2Store.setzeKonfigAntwort(neuereAntwort);
    });

    const pdfSchalter = [...ziel.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((b) =>
      b.textContent?.includes("PDFs"),
    )!;
    await act(async () => {
      pdfSchalter.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });

    expect(letzteEingabe?.konfig.ziel).toBe("webdav");
    expect(letzteEingabe?.konfig.endpoint).toBe("https://dav.example.org/vault");
    expect(letzteEingabe?.konfig.webdav_bearer).toBe(true);
    expect(letzteEingabe?.konfig.e2e_aktiv).toBe(false);
    expect(letzteEingabe?.konfig.selektiv.pdfs).toBe(false);
  });
});
