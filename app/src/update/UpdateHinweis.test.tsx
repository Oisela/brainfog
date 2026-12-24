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
const mockUpdate = vi.hoisted(() => ({
  wert: { version: "0.5.0", url: "https://github.com/Oisela/lernplattform-releases/releases/x" } as {
    version: string;
    url: string;
  } | null,
}));
vi.mock("./useUpdateCheck", () => ({
  useUpdateCheck: () => mockUpdate.wert,
}));

import type { DownloadEvent } from "@tauri-apps/plugin-updater";
import { getVersion } from "@tauri-apps/api/app";
import { linkOeffnen } from "../link/oeffnen";
import { arbeitsort } from "../arbeitsort/arbeitsort";
import { GESEHEN_KEY, VOR_UPDATE_KEY } from "../neu/logik";
import { emit } from "@tauri-apps/api/event";
import { check } from "@tauri-apps/plugin-updater";
import { updateSichern } from "./sicherung";
import { NEUSTART_FRIST_MS, resetNeustart } from "./neustart";
import UpdateHinweis, {
  UpdateKnopf,
  fehlerUebersetzen,
  formatBytes,
  fortschrittProzent,
  resetSpaeter,
} from "./UpdateHinweis";

const install = vi.fn<(_onEvent?: (e: DownloadEvent) => void, _opts?: { timeout?: number }) => Promise<void>>(
  async () => undefined,
);

beforeEach(() => {
  localStorage.clear();
  mockUpdate.wert = { version: "0.5.0", url: "https://github.com/Oisela/lernplattform-releases/releases/x" };
  vi.mocked(getVersion).mockReset();
  vi.mocked(getVersion).mockResolvedValue("0.4.9");
  vi.mocked(check).mockReset();
  vi.mocked(check).mockResolvedValue({ downloadAndInstall: install } as never);
  vi.mocked(updateSichern).mockReset();
  vi.mocked(updateSichern).mockResolvedValue({} as never);
  install.mockReset();
  install.mockResolvedValue(undefined);
  vi.mocked(emit).mockReset();
  vi.mocked(emit).mockResolvedValue(undefined);
  vi.mocked(linkOeffnen).mockClear();
});

let aufraeumen: (() => void) | null = null;
afterEach(() => {
  aufraeumen?.();
  aufraeumen = null;
  resetNeustart();
  resetSpaeter();
  vi.useRealTimers();
});

async function zeige(props: { beschriftung?: string; ausblendbar?: boolean } = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => {
    root.render(
      <>
        <UpdateHinweis />
        <UpdateKnopf {...props} />
      </>,
    );
    for (let i = 0; i < 4; i++) await Promise.resolve();
  });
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
    const b = await zeige({ ausblendbar: true });
    const vergleich = document.querySelector("[data-testid=update-vergleich]");
    expect(vergleich?.textContent).toBe("v0.4.9 → v0.5.0");
    expect(vergleich?.getAttribute("aria-label")).toBe("Version 0.4.9 auf 0.5.0");
    expect(b.getAttribute("aria-label")).toBe("Update installieren");
    expect(b.querySelector(".update-text-lang")?.textContent).toBe("Update installieren");
    expect(b.querySelector(".update-text-kurz")?.textContent).toBe("Update");
    expect(document.querySelector("[data-testid=update-spaeter]")?.textContent).toBe("Später");
    await klick(b);
    expect(updateSichern).toHaveBeenCalledWith("0.5.0");
    expect(check).toHaveBeenCalledWith({ timeout: 30_000 });
    expect(install).toHaveBeenCalledWith(expect.any(Function), { timeout: 900_000 });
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

describe("Versionsvergleich, Fortschrittsbalken und Später (#2828)", () => {
  it("falls back to 'Update verfügbar: v0.5.0' without duplicate comparison when current version is unknown", async () => {
    vi.mocked(getVersion).mockRejectedValueOnce(new Error("no ipc"));
    const b = await zeige({ ausblendbar: true });
    expect(document.querySelector("[data-testid=update-vergleich]")).toBeNull();
    expect(b.getAttribute("aria-label")).toBe("Update verfügbar: v0.5.0");
    expect(b.querySelector(".update-text-lang")?.textContent).toBe("Update v0.5.0");
    expect(b.querySelector(".update-text-kurz")?.textContent).toBe("Update");
    expect(document.querySelector("[data-testid=update-spaeter]")?.textContent).toBe("Später");
  });

  it("hides 'Später' by default (Settings) and when rendered with an explicit label", async () => {
    const bDefault = await zeige();
    expect(document.querySelector("[data-testid=update-vergleich]")?.textContent).toBe("v0.4.9 → v0.5.0");
    expect(bDefault.textContent).toBe("Update installieren");
    expect(document.querySelector("[data-testid=update-spaeter]")).toBeNull();
    aufraeumen?.();
    aufraeumen = null;

    const b = await zeige({ beschriftung: "Aktualisieren" });
    expect(document.querySelector("[data-testid=update-vergleich]")?.textContent).toBe("v0.4.9 → v0.5.0");
    expect(b.textContent).toBe("Aktualisieren");
    expect(document.querySelector("[data-testid=update-spaeter]")).toBeNull();
  });

  it("shows an indeterminate then determinate progressbar during download and hides 'Später'", async () => {
    let senden!: (e: DownloadEvent) => void;
    let fertig!: () => void;
    install.mockImplementationOnce(
      (onEvent) =>
        new Promise<void>((r) => {
          senden = onEvent!;
          fertig = r;
        }),
    );

    const b = await zeige({ ausblendbar: true });
    expect(document.querySelector('[role="progressbar"]')).toBeNull();
    expect(document.querySelector("[data-testid=update-spaeter]")).not.toBeNull();

    await act(async () => {
      b.click();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });

    // Before Started arrives: indeterminate progressbar, no aria-valuenow.
    const bar = () => document.querySelector<HTMLElement>('[role="progressbar"]');
    expect(bar()).not.toBeNull();
    expect(bar()!.getAttribute("aria-valuenow")).toBeNull();
    expect(bar()!.getAttribute("aria-valuetext")).toBe("Startet …");
    expect(document.querySelector(".update-fortschritt-zahl")?.classList.contains("unbestimmt")).toBe(true);
    expect(bar()!.getAttribute("aria-label")).toBe("Download von v0.5.0");
    expect(document.querySelector("[data-testid=update-spaeter]")).toBeNull();
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-label")).toBe("Lade …");
    expect(b.querySelector(".update-text-lang")?.textContent).toBe("Lade …");
    expect(b.querySelector(".update-text-kurz")?.textContent).toBe("Lade");

    // Started with total length -> switches to determinate 0 %.
    await act(async () => {
      senden({ event: "Started", data: { contentLength: 1000 } });
    });
    expect(bar()!.getAttribute("aria-valuemin")).toBe("0");
    expect(bar()!.getAttribute("aria-valuemax")).toBe("100");
    expect(bar()!.getAttribute("aria-valuenow")).toBe("0");
    expect(bar()!.getAttribute("aria-valuetext")).toBe("0 %");
    expect(document.querySelector("[data-testid=update-fortschritt]")?.textContent).toContain("0 %");

    // Progress chunks accumulate and clamp at 100 %.
    await act(async () => {
      senden({ event: "Progress", data: { chunkLength: 420 } });
    });
    expect(bar()!.getAttribute("aria-valuenow")).toBe("42");
    expect(bar()!.getAttribute("aria-valuetext")).toBe("42 %");
    expect(bar()!.querySelector<HTMLElement>(".update-balken-fuellung")?.style.width).toBe("42%");

    await act(async () => {
      senden({ event: "Progress", data: { chunkLength: 700 } });
    });
    expect(bar()!.getAttribute("aria-valuenow")).toBe("100");
    expect(bar()!.style.width).toBe("");

    await act(async () => {
      senden({ event: "Finished" });
      fertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(bar()).toBeNull();
  });

  it("shows downloaded bytes on an indeterminate progressbar when contentLength is missing", async () => {
    let senden!: (e: DownloadEvent) => void;
    let fehlschlagen!: (e: Error) => void;
    install.mockImplementationOnce(
      (onEvent) =>
        new Promise<void>((_r, reject) => {
          senden = onEvent!;
          fehlschlagen = reject;
        }),
    );

    const b = await zeige({ ausblendbar: true });
    await act(async () => {
      b.click();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    await act(async () => {
      senden({ event: "Started", data: {} });
      senden({ event: "Progress", data: { chunkLength: 2 * 1024 * 1024 } });
    });
    const bar = document.querySelector<HTMLElement>('[role="progressbar"]')!;
    expect(bar.getAttribute("aria-valuenow")).toBeNull();
    expect(bar.getAttribute("aria-valuetext")).toBe("2,0 MB");
    expect(document.querySelector("[data-testid=update-fortschritt]")?.textContent).toContain("2,0 MB");

    await act(async () => {
      fehlschlagen(new Error("network lost"));
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(document.querySelector('[role="progressbar"]')).toBeNull();
    expect(document.querySelector("[data-testid=update-spaeter]")).not.toBeNull();
  });

  it("dismisses only dismissible (header) instances on 'Später' and keeps Settings visible", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const w1 = document.createElement("div");
    const w2 = document.createElement("div");
    const w3 = document.createElement("div");
    const w4 = document.createElement("div");
    document.body.append(w1, w2, w3, w4);
    const r1 = createRoot(w1);
    const r2 = createRoot(w2);
    const r3 = createRoot(w3);
    const r4 = createRoot(w4);
    aufraeumen = () => {
      act(() => {
        r1.unmount();
        r2.unmount();
        r3.unmount();
        r4.unmount();
      });
      w1.remove();
      w2.remove();
      w3.remove();
      w4.remove();
    };
    const renderAlle = async () => {
      await act(async () => {
        r1.render(<UpdateKnopf ausblendbar />);
        r2.render(<UpdateKnopf ausblendbar />);
        r3.render(<UpdateKnopf />);
        r4.render(<UpdateKnopf beschriftung="Aktualisieren" />);
        for (let i = 0; i < 4; i++) await Promise.resolve();
      });
    };
    await renderAlle();

    const spaeter = w1.querySelector<HTMLButtonElement>("[data-testid=update-spaeter]")!;
    expect(spaeter).not.toBeNull();
    expect(w3.querySelector("[data-testid=update-spaeter]")).toBeNull();
    expect(w4.querySelector("[data-testid=update-spaeter]")).toBeNull();
    await act(async () => spaeter.click());

    // Dismissed across header (ausblendbar) instances, still shown in Settings and Bau › Neuerungen.
    expect(w1.querySelector("[data-testid=update-hinweis-gruppe]")).toBeNull();
    expect(w2.querySelector("[data-testid=update-hinweis-gruppe]")).toBeNull();
    expect(w3.querySelector("[data-testid=update-hinweis-gruppe]")).not.toBeNull();
    expect(w3.querySelector(".update-hinweis")?.textContent).toBe("Update installieren");
    expect(w4.querySelector(".update-hinweis")?.textContent).toBe("Aktualisieren");

    // A newer release appears again in the header.
    mockUpdate.wert = { version: "0.5.1", url: "https://github.com/Oisela/lernplattform-releases/releases/y" };
    await renderAlle();
    expect(w1.querySelector("[data-testid=update-vergleich]")?.textContent).toBe("v0.4.9 → v0.5.1");
    expect(w2.querySelector("[data-testid=update-hinweis-gruppe]")).not.toBeNull();
  });

  it("supports Escape to dismiss when focused inside the banner, but not while downloading", async () => {
    let fertig!: () => void;
    install.mockImplementationOnce(() => new Promise<void>((r) => { fertig = r; }));

    const b = await zeige({ ausblendbar: true });
    const gruppe = document.querySelector<HTMLElement>("[data-testid=update-hinweis-gruppe]")!;
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    const stopSpy = vi.spyOn(esc, "stopPropagation");
    b.focus();
    await act(async () => {
      b.dispatchEvent(esc);
    });
    expect(stopSpy).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-testid=update-hinweis-gruppe]")).toBeNull();

    // Remount after reset and verify Escape is ignored during download.
    resetSpaeter();
    aufraeumen?.();
    const b2 = await zeige({ ausblendbar: true });
    await act(async () => {
      b2.click();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    await act(async () => {
      document.querySelector("[data-testid=update-hinweis-gruppe]")!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(document.querySelector("[data-testid=update-hinweis-gruppe]")).not.toBeNull();
    expect(gruppe).not.toBeNull();

    await act(async () => {
      fertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
  });

  it("allows dismissing after a signature error", async () => {
    install.mockRejectedValueOnce(new Error("minisign verification failed"));
    const b = await zeige({ ausblendbar: true });
    await klick(b);
    expect(b.disabled).toBe(true);
    expect(b.getAttribute("aria-label")).toBe("Signatur ungültig – Update abgebrochen");
    expect(b.querySelector(".update-text-lang")?.textContent).toBe("Signatur ungültig");
    expect(b.querySelector(".update-text-kurz")?.textContent).toBe("Signatur!");
    const spaeter = document.querySelector<HTMLButtonElement>("[data-testid=update-spaeter]")!;
    expect(spaeter).not.toBeNull();
    expect(spaeter.disabled).toBe(false);
    await act(async () => spaeter.click());
    expect(document.querySelector("[data-testid=update-hinweis-gruppe]")).toBeNull();
  });

  it("uses short unambiguous header labels for error, backup and unknown-version download states", async () => {
    const abraeumen = () => {
      aufraeumen?.();
      aufraeumen = null;
    };
    // Download failure in header.
    install.mockRejectedValueOnce(new Error("failed to connect to host"));
    let b = await zeige({ ausblendbar: true });
    await klick(b);
    expect(b.getAttribute("aria-label")).toBe("Update ging nicht – Download-Seite öffnen");
    expect(b.querySelector(".update-text-lang")?.textContent).toBe("Fehler – Download");
    expect(b.querySelector(".update-text-kurz")?.textContent).toBe("Fehler");
    expect(b.title).toContain("Download-Seite öffnen");
    abraeumen();

    // Backup failure in header.
    vi.mocked(updateSichern).mockRejectedValueOnce("kein Platz");
    b = await zeige({ ausblendbar: true });
    await klick(b);
    expect(b.getAttribute("aria-label")).toBe("Sicherung unvollständig – trotzdem zu v0.5.0");
    expect(b.querySelector(".update-text-lang")?.textContent).toBe("Sicherung fehlt");
    expect(b.querySelector(".update-text-kurz")?.textContent).toBe("Backup?");
    expect(b.title).toContain("Trotzdem zu v0.5.0");
    abraeumen();

    // Unknown current version during download still uses short "Lade …" in header.
    vi.mocked(getVersion).mockRejectedValueOnce(new Error("no ipc"));
    let fertig!: () => void;
    install.mockImplementationOnce(() => new Promise<void>((r) => { fertig = r; }));
    b = await zeige({ ausblendbar: true });
    await act(async () => {
      b.click();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(b.getAttribute("aria-label")).toBe("Lade v0.5.0 …");
    expect(b.querySelector(".update-text-lang")?.textContent).toBe("Lade …");
    expect(b.querySelector(".update-text-kurz")?.textContent).toBe("Lade");
    await act(async () => {
      fertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
  });

  it("throttles indeterminate download progress updates to formatted byte changes", async () => {
    let senden!: (e: DownloadEvent) => void;
    let fertig!: () => void;
    install.mockImplementationOnce(
      (onEvent) =>
        new Promise<void>((r) => {
          senden = onEvent!;
          fertig = r;
        }),
    );
    const b = await zeige({ ausblendbar: true });
    await act(async () => {
      b.click();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    const zahl = () => document.querySelector<HTMLElement>(".update-fortschritt-zahl");
    let aenderungen = 0;
    const observer = new MutationObserver(() => { aenderungen++; });
    observer.observe(zahl()!, { childList: true, characterData: true, subtree: true });
    await act(async () => {
      senden({ event: "Started", data: {} });
    });
    expect(zahl()?.textContent).toBe("Startet …");
    await act(async () => {
      senden({ event: "Progress", data: { chunkLength: 1200 * 1024 } });
    });
    expect(zahl()?.textContent).toBe("1,2 MB");
    expect(zahl()?.classList.contains("unbestimmt")).toBe(true);
    // Three small chunks still round to 1,2 MB -> must not trigger extra DOM mutations.
    await act(async () => {
      senden({ event: "Progress", data: { chunkLength: 100 } });
      senden({ event: "Progress", data: { chunkLength: 100 } });
      senden({ event: "Progress", data: { chunkLength: 100 } });
    });
    expect(zahl()?.textContent).toBe("1,2 MB");
    expect(aenderungen).toBe(1); // "Startet …" -> "1,2 MB"
    observer.disconnect();
    await act(async () => {
      senden({ event: "Finished" });
      fertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
  });

  it("keeps the header restart button visible after dismissing with 'Später' and installing in Settings", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wKopf = document.createElement("div");
    const wDaten = document.createElement("div");
    document.body.append(wKopf, wDaten);
    const rKopf = createRoot(wKopf);
    const rDaten = createRoot(wDaten);
    aufraeumen = () => {
      act(() => {
        rKopf.unmount();
        rDaten.unmount();
      });
      wKopf.remove();
      wDaten.remove();
    };
    await act(async () => {
      rKopf.render(<UpdateKnopf ausblendbar />);
      rDaten.render(<UpdateKnopf />);
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    await act(async () => {
      wKopf.querySelector<HTMLButtonElement>("[data-testid=update-spaeter]")!.click();
    });
    expect(wKopf.querySelector("[data-testid=update-hinweis-gruppe]")).toBeNull();
    await klick(wDaten.querySelector<HTMLButtonElement>(".update-hinweis")!);
    const kopfKnopf = wKopf.querySelector<HTMLButtonElement>(".update-hinweis");
    expect(kopfKnopf).not.toBeNull();
    expect(kopfKnopf!.getAttribute("aria-label")).toBe("Starte neu …");
  });
});

describe("fortschrittProzent und formatBytes", () => {
  it("computes clamped percentages and handles missing totals", () => {
    expect(fortschrittProzent(null)).toBeNull();
    expect(fortschrittProzent({ geladen: 100, gesamt: null })).toBeNull();
    expect(fortschrittProzent({ geladen: 100, gesamt: 0 })).toBeNull();
    expect(fortschrittProzent({ geladen: 0, gesamt: 1000 })).toBe(0);
    expect(fortschrittProzent({ geladen: 424, gesamt: 1000 })).toBe(42);
    expect(fortschrittProzent({ geladen: 1500, gesamt: 1000 })).toBe(100);
    expect(fortschrittProzent({ geladen: -5, gesamt: 1000 })).toBe(0);
  });

  it("formats byte counts concisely in German notation", () => {
    expect(formatBytes(0)).toBe("0 KB");
    expect(formatBytes(512)).toBe("1 KB");
    expect(formatBytes(120 * 1024)).toBe("120 KB");
    expect(formatBytes(12.34 * 1024 * 1024)).toBe("12,3 MB");
  });
});
