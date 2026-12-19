// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SyncAssistent } from "./SyncAssistent";
import type { SyncV2KonfigAntwort, SyncV2KonfigEingabe } from "./befehle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let speichernAntwort: SyncV2KonfigAntwort | null = null;
let gespeicherteEingabe: SyncV2KonfigEingabe | null = null;
let testFehler: string | null = null;
let schluesselFehler: string | null = null;
let befehle: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: { eingabe?: SyncV2KonfigEingabe }) => {
    befehle.push(befehl);
    if (befehl === "sync_v2_konfig_speichern") {
      gespeicherteEingabe = args?.eingabe ?? null;
      return (
        speichernAntwort ?? {
          konfig: args!.eingabe!.konfig,
          hat_geheimnis: true,
          hat_e2e_schluessel: args!.eingabe!.konfig.e2e_aktiv,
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
    testFehler = null;
    schluesselFehler = null;
    befehle = [];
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

  it("supports WebDAV setup with Bearer token and shows connection test error cleanly", async () => {
    testFehler = "Server antwortete mit 401 Unauthorized";
    await act(async () => {
      root.render(<SyncAssistent onGespeichert={vi.fn()} onSchliessen={vi.fn()} />);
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
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(gespeicherteEingabe?.konfig.ziel).toBe("webdav");
    expect(gespeicherteEingabe?.konfig.webdav_bearer).toBe(true);
    expect(gespeicherteEingabe?.konfig.e2e_aktiv).toBe(false);
    expect(ziel.textContent).toContain("401 Unauthorized");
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
