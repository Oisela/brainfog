// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn<(...a: unknown[]) => Promise<unknown>>(async () => undefined);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...a: unknown[]) => invoke(...a),
  isTauri: () => false,
}));

import { appSpracheSetzen, pdfSchreiben, pdfVersion, uebersetzeIpcFehler, vaultOpen } from "./api";
import { setzeAppSprache } from "./einstellungen/appSprache";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  setzeAppSprache("de");
});

describe("pdfSchreiben", () => {
  it("sends the PDF raw and its name with umlauts as base64 in a header (audit 0.6, finding 30)", async () => {
    const daten = new Uint8Array([37, 80, 68, 70]);
    await pdfSchreiben("Optik/Störung.pdf", daten, "abc");
    // The shell decodes the same (`pruefungsbereich::kopf`, test with "Störung.pdf").
    expect(invoke).toHaveBeenCalledWith("pdf_schreiben", daten, { headers: { datei: btoa("Optik/StÃ¶rung.pdf"), stand: btoa("abc") } });
  });

  it("names the version as the core does, the SHA-256 in hex (0.7, C2)", async () => {
    // `pdf_anmerkungen::stand(b"%PDF")`, the same as `sha256sum`.
    expect(await pdfVersion(new Uint8Array([37, 80, 68, 70]))).toBe("315d429b7714cedb6ad04ac31240145257692630457f3c88253c5beceac76027");
  });
});

describe("appSpracheSetzen & uebersetzeIpcFehler", () => {
  it("forwards appSpracheSetzen to app_sprache_setzen IPC command", async () => {
    invoke.mockResolvedValueOnce("en");
    await expect(appSpracheSetzen("en")).resolves.toBe("en");
    expect(invoke).toHaveBeenCalledWith("app_sprache_setzen", { sprache: "en" });
  });

  it("maps known error codes in both de and en", () => {
    expect(uebersetzeIpcFehler("NO_VAULT", "de")).toBe("Es ist kein Vault geöffnet.");
    expect(uebersetzeIpcFehler("NO_VAULT", "en")).toBe("No vault is open.");
    expect(uebersetzeIpcFehler("ABLAUF_NICHT_GESTARTET", "de")).toBe("Keine Lektion läuft.");
    expect(uebersetzeIpcFehler("ABLAUF_NICHT_GESTARTET", "en")).toBe("No lesson is running.");
  });

  it("translates German core IPC errors into English while preserving technical details", () => {
    expect(uebersetzeIpcFehler("Es ist kein Vault geöffnet.", "en")).toBe("No vault is open.");
    expect(uebersetzeIpcFehler("Es ist kein Vault geöffnet.", "de")).toBe("Es ist kein Vault geöffnet.");
    expect(uebersetzeIpcFehler("Ungültige Lektions-ID.", "en")).toBe("Invalid lesson ID.");
    expect(
      uebersetzeIpcFehler("Ungültige A/B-Datei im Vault: expected value at line 1", "en"),
    ).toBe("Invalid A/B file in vault: expected value at line 1");
    expect(
      uebersetzeIpcFehler("E/A-Fehler bei /vault/notiz.md: permission denied", "en"),
    ).toBe("I/O error at /vault/notiz.md: permission denied");
    expect(uebersetzeIpcFehler('Unbekannte Stufe "x".', "en")).toBe('Unknown level "x".');
  });

  it("translates rejected invoke errors according to the active app language", async () => {
    setzeAppSprache("en");
    invoke.mockRejectedValueOnce("Es ist kein Vault geöffnet.");
    await expect(vaultOpen("/tmp/missing")).rejects.toBe("No vault is open.");
  });
});
