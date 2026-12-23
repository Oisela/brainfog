// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../link/oeffnen", () => ({ linkOeffnen: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "0.4.9") }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("./sicherung", () => ({ updateSichern: vi.fn(async () => ({})) }));
vi.mock("./StartHinweis", () => ({ default: () => null }));
vi.mock("./RueckfallHinweis", () => ({ default: () => null }));
vi.mock("./useUpdateCheck", () => ({
  useUpdateCheck: () => ({ version: "0.5.0", url: "https://github.com/Oisela/lernplattform-releases/releases/x" }),
}));

import { getVersion } from "@tauri-apps/api/app";
import { linkOeffnen } from "../link/oeffnen";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import { GESEHEN_KEY, VOR_UPDATE_KEY } from "../neu/logik";
import { emit } from "@tauri-apps/api/event";
import { check } from "@tauri-apps/plugin-updater";
import { updateSichern } from "./sicherung";
import { NEUSTART_FRIST_MS, resetNeustart } from "./neustart";
import UpdateHinweis, { UpdateKnopf, fehlerUebersetzen } from "./UpdateHinweis";

const install = vi.fn(async () => undefined);

beforeEach(() => {
  localStorage.clear();
  vi.mocked(getVersion).mockReset();
  vi.mocked(getVersion).mockResolvedValue("0.4.9");
  vi.mocked(check).mockReset();
  vi.mocked(check).mockResolvedValue({ downloadAndInstall: install } as never);
  vi.mocked(updateSichern).mockReset();
  vi.mocked(updateSichern).mockResolvedValue({} as never);
  install.mockClear();
  vi.mocked(emit).mockReset();
  vi.mocked(emit).mockResolvedValue(undefined);
  vi.mocked(linkOeffnen).mockClear();
});

let aufraeumen: (() => void) | null = null;
afterEach(() => {
  aufraeumen?.();
  aufraeumen = null;
  resetNeustart();
  vi.useRealTimers();
});

async function zeige() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(<><UpdateHinweis /><UpdateKnopf /></>));
  aufraeumen = () => {
    act(() => root.unmount());
    wurzel.remove();
  };
  return wurzel.querySelector<HTMLButtonElement>(".update-hinweis")!;
}

async function klick(b: HTMLButtonElement) {
  await act(async () => {
    b.click();
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

describe("UpdateHinweis", () => {
  it("saves the vault, installs the signed update, flushes workspace and restarts", async () => {
    const flushSpy = vi.spyOn(arbeitsort, "sofortSpeichern");
    const b = await zeige();
    expect(b.textContent).toBe("Update verfügbar: v0.5.0");
    await klick(b);
    expect(updateSichern).toHaveBeenCalledWith("0.5.0");
    expect(check).toHaveBeenCalledWith({ timeout: 30_000 });
    expect(install).toHaveBeenCalledWith(undefined, { timeout: 900_000 });
    expect(flushSpy).toHaveBeenCalledTimes(2);
    expect(emit).toHaveBeenCalledExactlyOnceWith("update-neustart");
    expect(linkOeffnen).not.toHaveBeenCalled();
    expect(vi.mocked(updateSichern).mock.invocationCallOrder[0]).toBeLessThan(install.mock.invocationCallOrder[0]);
    expect(flushSpy.mock.invocationCallOrder[0]).toBeLessThan(install.mock.invocationCallOrder[0]);
    expect(flushSpy.mock.invocationCallOrder[1]).toBeGreaterThan(install.mock.invocationCallOrder[0]);
    expect(flushSpy.mock.invocationCallOrder[1]).toBeLessThan(vi.mocked(emit).mock.invocationCallOrder[0]);
    flushSpy.mockRestore();
  });

  it("says that it restarts, and offers the manual way when the app is still here", async () => {
    vi.useFakeTimers();
    const b = await zeige();
    const hinweis = () => document.querySelector("[data-testid=neustart-hinweis]");
    expect(hinweis()).toBeNull();
    await klick(b);
    expect(b.textContent).toBe("Starte neu …");
    expect(b.disabled).toBe(true);
    expect(hinweis()?.getAttribute("role")).toBe("status");
    expect(hinweis()?.textContent).toContain("startet neu");

    await act(async () => vi.advanceTimersByTime(NEUSTART_FRIST_MS - 1));
    expect(hinweis()?.getAttribute("role")).toBe("status");
    await act(async () => vi.advanceTimersByTime(1));
    expect(hinweis()?.getAttribute("role")).toBe("alert");
    expect(hinweis()?.textContent).toContain("App bitte manuell neu öffnen");
    expect(b.textContent).toBe("Jetzt neu starten");

    // Both buttons only restart, nothing is installed twice, and the wait begins again.
    await klick(hinweis()!.querySelector("button")!);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(hinweis()?.getAttribute("role")).toBe("status");
    await act(async () => vi.advanceTimersByTime(NEUSTART_FRIST_MS));
    await klick(b);
    expect(emit).toHaveBeenCalledTimes(3);
    expect(install).toHaveBeenCalledOnce();
  });

  it("offers the manual way at once when the shell cannot be asked", async () => {
    vi.mocked(emit).mockRejectedValueOnce(new Error("no ipc"));
    const b = await zeige();
    await klick(b);
    expect(document.querySelector("[data-testid=neustart-hinweis]")?.getAttribute("role")).toBe("alert");
    expect(b.textContent).toBe("Jetzt neu starten");
  });

  it("installs nothing when the backup fails, and updates on the second click", async () => {
    vi.mocked(updateSichern).mockRejectedValueOnce("kein Platz");
    const b = await zeige();
    await klick(b);
    expect(install).not.toHaveBeenCalled();
    expect(b.textContent).toContain("Sicherung unvollständig");
    await klick(b);
    expect(updateSichern).toHaveBeenCalledOnce();
    expect(install).toHaveBeenCalledOnce();
  });

  it("opens the download page when the feed offers nothing for this app", async () => {
    vi.mocked(check).mockResolvedValue(null);
    await klick(await zeige());
    expect(linkOeffnen).toHaveBeenCalledWith("https://github.com/Oisela/lernplattform-releases/releases/x");
    expect(emit).not.toHaveBeenCalled();
  });

  it("offers the download page after a non-signature failed install", async () => {
    install.mockRejectedValueOnce(new Error("failed to connect to host"));
    const b = await zeige();
    await klick(b);
    expect(emit).not.toHaveBeenCalled();
    expect(b.textContent).toContain("Download-Seite öffnen");
    expect(b.title).toContain("Keine Verbindung");
    await klick(b);
    expect(linkOeffnen).toHaveBeenCalledOnce();
    expect(install).toHaveBeenCalledOnce();
  });

  it("blocks the unsigned download fallback after a signature verification failure", async () => {
    install.mockRejectedValueOnce(new Error("minisign verification failed"));
    const b = await zeige();
    await klick(b);
    expect(emit).not.toHaveBeenCalled();
    expect(linkOeffnen).not.toHaveBeenCalled();
    expect(b.disabled).toBe(true);
    expect(b.textContent).toContain("Signatur ungültig");
    expect(b.title).toContain("Signatur passt nicht");
    await klick(b);
    expect(linkOeffnen).not.toHaveBeenCalled();
  });

  it("prepends a German explanation to raw updater errors", async () => {
    install.mockRejectedValueOnce(new Error("request timed out"));
    const b = await zeige();
    await klick(b);
    expect(b.title).toContain("Zeitüberschreitung: request timed out");
  });

  it("records the current version before downloadAndInstall when seen key is missing", async () => {
    let vorInstall: string | null = null;
    let gesehenInstall: string | null = null;
    install.mockImplementationOnce(async () => {
      vorInstall = localStorage.getItem(VOR_UPDATE_KEY);
      gesehenInstall = localStorage.getItem(GESEHEN_KEY);
    });
    await klick(await zeige());
    expect(vorInstall).toBe("0.4.9");
    expect(gesehenInstall).toBe("0.4.9");
  });

  it("keeps an older seen version while still recording the pre-update marker", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.4.5");
    await klick(await zeige());
    expect(localStorage.getItem(VOR_UPDATE_KEY)).toBe("0.4.9");
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.4.5");
  });

  it("clears the pre-update marker when downloadAndInstall fails", async () => {
    install.mockRejectedValueOnce(new Error("failed to connect to host"));
    await klick(await zeige());
    expect(localStorage.getItem(VOR_UPDATE_KEY)).toBeNull();
  });

  it("ignores a rapid double-click while saving the vault (#2688)", async () => {
    let fertig!: () => void;
    vi.mocked(updateSichern).mockImplementationOnce(
      () => new Promise((r) => { fertig = () => r({} as never); }),
    );
    const b = await zeige();
    await act(async () => {
      b.click();
      b.click();
    });
    expect(updateSichern).toHaveBeenCalledTimes(1);
    expect(b.disabled).toBe(true);
    await act(async () => {
      fertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(install).toHaveBeenCalledTimes(1);
  });

  it("does not run install after unmounting during backup (#2688)", async () => {
    let fertig!: () => void;
    vi.mocked(updateSichern).mockImplementationOnce(
      () => new Promise((r) => { fertig = () => r({} as never); }),
    );
    const b = await zeige();
    await act(async () => {
      b.click();
    });
    aufraeumen?.();
    aufraeumen = null;
    await act(async () => {
      fertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(check).not.toHaveBeenCalled();
    expect(install).not.toHaveBeenCalled();
  });
});

describe("fehlerUebersetzen", () => {
  it("translates timeout, signature and connection errors", () => {
    expect(fehlerUebersetzen(new Error("request timed out"))).toBe("Zeitüberschreitung: request timed out");
    expect(fehlerUebersetzen(new Error("signature verification failed"))).toBe(
      "Signatur passt nicht: signature verification failed",
    );
    expect(fehlerUebersetzen(new Error("signed version mismatch"))).toBe(
      "Signatur passt nicht: signed version mismatch",
    );
    expect(fehlerUebersetzen(new Error("missing signed version"))).toBe(
      "Signatur passt nicht: missing signed version",
    );
    expect(fehlerUebersetzen(new Error("invalid pubkey"))).toBe("Signatur passt nicht: invalid pubkey");
    expect(fehlerUebersetzen(new Error("public key does not match"))).toBe(
      "Signatur passt nicht: public key does not match",
    );
    expect(fehlerUebersetzen(new Error("key id mismatch"))).toBe("Signatur passt nicht: key id mismatch");
    expect(fehlerUebersetzen(new Error("failed to connect to host"))).toBe(
      "Keine Verbindung: failed to connect to host",
    );
    expect(fehlerUebersetzen(new Error("Signatur passt nicht"))).toBe("Signatur passt nicht");
  });
});
