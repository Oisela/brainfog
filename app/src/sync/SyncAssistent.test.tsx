// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncAssistent } from "./SyncAssistent";
import { syncV2Store } from "./store";
import type { SyncV2KonfigAntwort, SyncV2KonfigEingabe } from "./befehle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let speichernAntwort: SyncV2KonfigAntwort | null = null;
let gespeicherteEingabe: SyncV2KonfigEingabe | null = null;
let gespeicherteEingaben: SyncV2KonfigEingabe[] = [];
let speichernFehlerBeiAufruf: number | null = null;
let testFehler: string | null = null;
let schluesselFehler: string | null = null;
let lesenAntwort: SyncV2KonfigAntwort | null = null;
let befehle: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: { eingabe?: SyncV2KonfigEingabe }) => {
    befehle.push(befehl);
    if (befehl === "sync_v2_konfig_lesen") {
      if (lesenAntwort) return lesenAntwort;
      throw `unbekannter Befehl ${befehl}`;
    }
    if (befehl === "sync_v2_konfig_speichern") {
      if (args?.eingabe) {
        gespeicherteEingabe = args.eingabe;
        gespeicherteEingaben.push(args.eingabe);
      }
      if (speichernFehlerBeiAufruf === gespeicherteEingaben.length) {
        throw "Schlüsselbund nicht erreichbar";
      }
      return (
        speichernAntwort ?? {
          konfig: args!.eingabe!.konfig,
          hat_geheimnis: Boolean(args!.eingabe!.geheimnis) || (!args!.eingabe!.geheimnis_loeschen && args!.eingabe!.konfig.ziel !== "aus"),
          hat_e2e_schluessel:
            Boolean(args!.eingabe!.e2e_schluessel) ||
            (!args!.eingabe!.e2e_schluessel_loeschen && args!.eingabe!.konfig.e2e_aktiv),
        }
      );
    }
    if (befehl === "sync_v2_verbindung_testen") {
      if (testFehler) throw testFehler;
      return;
    }
    if (befehl === "sync_v2_schluessel_erstellen") {
      if (schluesselFehler) throw schluesselFehler;
      return "ABCD-EFGH-IJKL-MNOP-QRST-UVWX";
    }
    throw `unbekannter Befehl ${befehl}`;
  }),
}));

function setzeWert(el: HTMLInputElement, wert: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(el, wert);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function klickKnopf(container: HTMLElement, text: string) {
  const knopf = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes(text),
  );
  if (!knopf) throw new Error(`Knopf "${text}" nicht gefunden in: ${container.textContent}`);
  knopf.click();
}

describe("SyncAssistent", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    speichernAntwort = null;
    gespeicherteEingabe = null;
    gespeicherteEingaben = [];
    speichernFehlerBeiAufruf = null;
    testFehler = null;
    schluesselFehler = null;
    lesenAntwort = null;
    befehle = [];
    localStorage.clear();
    syncV2Store.resetFuerTest();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("guides through S3/R2 setup, creates an E2E recovery key, saves and tests connection", async () => {
    const onGespeichert = vi.fn();
    const onSchliessen = vi.fn();

    await act(async () => {
      root.render(<SyncAssistent onGespeichert={onGespeichert} onSchliessen={onSchliessen} />);
    });

    // Step 1: Ziel wählen — must mention OS keychain clearly.
    expect(ziel.textContent).toContain("System-Schlüsselbund");
    expect(ziel.textContent).toContain("S3 / Cloudflare R2");
    expect(ziel.textContent).toContain("WebDAV");
    await act(async () => klickKnopf(ziel, "Weiter"));

    // Step 2: Verbindung eingeben.
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-endpoint")!, "https://acct.r2.cloudflarestorage.com");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-bucket")!, "mein-vault");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-zugang")!, "AKIA123");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-geheimnis")!, "SECRET456");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));

    // Step 3: E2E encryption — generate recovery key once.
    await act(async () => klickKnopf(ziel, "Schlüssel erzeugen"));
    expect(befehle).toContain("sync_v2_schluessel_erstellen");
    expect(ziel.textContent).toContain("ABCD-EFGH-IJKL-MNOP-QRST-UVWX");
    await act(async () => klickKnopf(ziel, "Weiter"));

    // Step 4: Testen & Speichern.
    await act(async () => {
      klickKnopf(ziel, "Speichern & testen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(befehle).toContain("sync_v2_konfig_speichern");
    expect(befehle).toContain("sync_v2_verbindung_testen");
    expect(gespeicherteEingabe?.konfig.ziel).toBe("s3");
    expect(gespeicherteEingabe?.konfig.bucket).toBe("mein-vault");
    expect(gespeicherteEingabe?.geheimnis).toBe("SECRET456");
    expect(ziel.textContent).toContain("Verbindung erfolgreich");
    expect(onGespeichert).toHaveBeenCalledTimes(1);
  });

  it("supports WebDAV setup with Bearer token and rolls back cleanly on connection test error", async () => {
    const onGespeichert = vi.fn();
    testFehler = "Server antwortete mit 401 Unauthorized";
    await act(async () => {
      root.render(<SyncAssistent onGespeichert={onGespeichert} onSchliessen={vi.fn()} />);
    });

    await act(async () => klickKnopf(ziel, "WebDAV"));
    await act(async () => klickKnopf(ziel, "Weiter"));

    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-endpoint")!, "https://dav.example.com/vault");
      klickKnopf(ziel, "Bearer-Token");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-geheimnis")!, "tok_abc");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));

    // Turn off E2E in step 3.
    const e2eSchalter = ziel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(e2eSchalter.getAttribute("aria-checked")).toBe("true");
    await act(async () => e2eSchalter.click());
    expect(e2eSchalter.getAttribute("aria-checked")).toBe("false");
    await act(async () => klickKnopf(ziel, "Weiter"));

    await act(async () => {
      klickKnopf(ziel, "Speichern & testen");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(gespeicherteEingaben).toHaveLength(2);
    expect(gespeicherteEingaben[0].konfig.ziel).toBe("webdav");
    expect(gespeicherteEingaben[0].konfig.webdav_bearer).toBe(true);
    expect(gespeicherteEingaben[0].konfig.e2e_aktiv).toBe(false);
    // Rollback restores "aus" and deletes the newly written bad credential.
    expect(gespeicherteEingaben[1].konfig.ziel).toBe("aus");
    expect(gespeicherteEingaben[1].geheimnis_loeschen).toBe(true);
    expect(onGespeichert).not.toHaveBeenCalled();
    expect(syncV2Store.zustand().konfigAntwort?.konfig.ziel).toBe("aus");
    expect(ziel.textContent).toContain("401 Unauthorized");
  });

  it("keeps store honest and reports failure when rollback after failed connection test also fails", async () => {
    const onGespeichert = vi.fn();
    testFehler = "403 Forbidden";
    speichernFehlerBeiAufruf = 2;
    await act(async () => {
      root.render(<SyncAssistent onGespeichert={onGespeichert} onSchliessen={vi.fn()} />);
    });

    await act(async () => klickKnopf(ziel, "WebDAV"));
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-endpoint")!, "https://dav.example.com/vault");
      klickKnopf(ziel, "Bearer-Token");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-geheimnis")!, "tok_abc");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => ziel.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    await act(async () => klickKnopf(ziel, "Weiter"));

    await act(async () => {
      klickKnopf(ziel, "Speichern & testen");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(onGespeichert).toHaveBeenCalledTimes(1);
    expect(ziel.textContent).toContain("403 Forbidden");
    expect(ziel.textContent).toContain("Zurücksetzen fehlgeschlagen");
  });

  it("blocks step 2 when E2E is active without generated, entered, or stored key", async () => {
    await act(async () => {
      root.render(<SyncAssistent onGespeichert={vi.fn()} onSchliessen={vi.fn()} />);
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-endpoint")!, "https://acct.r2.cloudflarestorage.com");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-bucket")!, "mein-vault");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-zugang")!, "AKIA123");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-geheimnis")!, "SECRET456");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));

    // Try advancing from step 2 without creating/entering a key.
    await act(async () => klickKnopf(ziel, "Weiter"));
    expect(ziel.textContent).toContain("Bitte erzeuge einen E2E-Schlüssel");
    expect(ziel.querySelector('[aria-current="step"]')?.textContent).toContain("Verschlüsselung");
  });

  it("requires a new secret when switching target from S3 to WebDAV or toggling WebDAV auth", async () => {
    const s3Initial: SyncV2KonfigAntwort = {
      konfig: {
        ziel: "s3",
        endpoint: "https://acct.r2.cloudflarestorage.com",
        bucket: "mein-vault",
        region: "auto",
        prefix: "",
        zugang: "AKIA123",
        webdav_bearer: false,
        selektiv: {
          logs: true,
          notizen_latex: true,
          pdfs: true,
          podcasts_audio: true,
          bilder: true,
        },
        e2e_aktiv: false,
        takt_s: 30,
      },
      hat_geheimnis: true,
      hat_e2e_schluessel: false,
    };
    await act(async () => {
      root.render(
        <SyncAssistent initial={s3Initial} onGespeichert={vi.fn()} onSchliessen={vi.fn()} />,
      );
    });
    // Switch S3 -> WebDAV without entering a new secret.
    await act(async () => klickKnopf(ziel, "WebDAV"));
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => klickKnopf(ziel, "Weiter"));
    expect(ziel.textContent).toContain("Bitte gib dein WebDAV-Passwort ein");
  });

  it("refreshes store keychain state when cancelled after generating an E2E key", async () => {
    const initialAus: SyncV2KonfigAntwort = {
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
    lesenAntwort = { ...initialAus, hat_e2e_schluessel: true };
    syncV2Store.setzeKonfigAntwort(initialAus);

    await act(async () => {
      root.render(
        <SyncAssistent initial={initialAus} onGespeichert={vi.fn()} onSchliessen={vi.fn()} />,
      );
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-endpoint")!, "https://acct.r2.cloudflarestorage.com");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-bucket")!, "mein-vault");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-zugang")!, "AKIA123");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-geheimnis")!, "SECRET456");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      klickKnopf(ziel, "Schlüssel erzeugen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(befehle).toContain("sync_v2_konfig_lesen");
    expect(syncV2Store.zustand().konfigAntwort?.hat_e2e_schluessel).toBe(true);

    // Reopen wizard with updated store state: must not offer "Schlüssel erzeugen" again.
    await act(async () => {
      root.render(
        <SyncAssistent
          key="reopen"
          initial={syncV2Store.zustand().konfigAntwort}
          onGespeichert={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-endpoint")!, "https://acct.r2.cloudflarestorage.com");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-bucket")!, "mein-vault");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-zugang")!, "AKIA123");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-geheimnis")!, "SECRET456");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    expect(ziel.textContent).toContain("bereits ein E2E-Schlüssel gespeichert");
    expect(ziel.textContent).not.toContain("Schlüssel erzeugen");
  });

  it("never deletes an existing E2E key on rollback after disconnect + restart and refreshes status on duplicate key generation", async () => {
    const initialAus: SyncV2KonfigAntwort = {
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
    testFehler = "401 Unauthorized";
    schluesselFehler = "Im Schlüsselbund ist bereits ein E2E-Schlüssel gespeichert.";
    lesenAntwort = { ...initialAus, hat_e2e_schluessel: true };

    await act(async () => {
      root.render(
        <SyncAssistent initial={initialAus} onGespeichert={vi.fn()} onSchliessen={vi.fn()} />,
      );
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-endpoint")!, "https://acct.r2.cloudflarestorage.com");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-bucket")!, "mein-vault");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-zugang")!, "AKIA123");
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-geheimnis")!, "SECRET456");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));

    // Clicking "Schlüssel erzeugen" fails because an E2E key already exists -> refreshes status.
    await act(async () => {
      klickKnopf(ziel, "Schlüssel erzeugen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(ziel.textContent).toContain("bereits ein E2E-Schlüssel gespeichert");

    // Re-entering the recovery key on a failed connection test must NEVER delete the E2E key on rollback.
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-e2e-eingabe")!, "ABCD-EFGH-IJKL-MNOP");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      klickKnopf(ziel, "Speichern & testen");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(gespeicherteEingaben).toHaveLength(2);
    expect(gespeicherteEingaben[1].konfig.ziel).toBe("aus");
    expect(gespeicherteEingaben[1].geheimnis_loeschen).toBe(true);
    expect(gespeicherteEingaben[1].e2e_schluessel_loeschen).toBeFalsy();
  });

  it("warns when a failed connection test overwrote an existing E2E key in the keychain", async () => {
    const s3MitE2e: SyncV2KonfigAntwort = {
      konfig: {
        ziel: "s3",
        endpoint: "https://acct.r2.cloudflarestorage.com",
        bucket: "mein-vault",
        region: "auto",
        prefix: "",
        zugang: "AKIA123",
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
      hat_geheimnis: true,
      hat_e2e_schluessel: true,
    };
    testFehler = "403 Forbidden";
    await act(async () => {
      root.render(
        <SyncAssistent initial={s3MitE2e} onGespeichert={vi.fn()} onSchliessen={vi.fn()} />,
      );
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      setzeWert(ziel.querySelector<HTMLInputElement>("#sync-e2e-eingabe")!, "NEUER-KEY-1234-5678");
    });
    await act(async () => klickKnopf(ziel, "Weiter"));
    await act(async () => {
      klickKnopf(ziel, "Speichern & testen");
      for (let i = 0; i < 10; i++) await Promise.resolve();
    });
    expect(gespeicherteEingaben).toHaveLength(2);
    expect(gespeicherteEingaben[1].e2e_schluessel_loeschen).toBeFalsy();
    expect(ziel.textContent).toContain("403 Forbidden");
    expect(ziel.textContent).toContain("vorherige E2E-Schlüssel im Schlüsselbund wurde bereits überschrieben");
  });

  it("closes on Escape key", async () => {
    const onSchliessen = vi.fn();
    await act(async () => {
      root.render(<SyncAssistent onGespeichert={vi.fn()} onSchliessen={onSchliessen} />);
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });
});
