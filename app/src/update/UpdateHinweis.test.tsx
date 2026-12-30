// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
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
import { check, type DownloadEvent } from "@tauri-apps/plugin-updater";
import { updateSichern } from "./sicherung";
import { NEUSTART_FRIST_MS, neustartErwarten, resetNeustart } from "./neustart";
import UpdateHinweis, { UpdateKnopf, fehlerUebersetzen, resetUpdateLauf } from "./UpdateHinweis";

const install = vi.fn(async (_melde?: (e: DownloadEvent) => void) => undefined);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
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
  resetUpdateLauf();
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
    expect(b.textContent).toBe("Update installieren");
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

  it("shares lock and progress across parallel UpdateKnopf instances and prevents duplicate installs", async () => {
    let sichernFertig!: () => void;
    vi.mocked(updateSichern).mockImplementationOnce(
      () => new Promise((r) => { sichernFertig = () => r({} as never); }),
    );
    let melde!: (e: DownloadEvent) => void;
    let installFertig!: () => void;
    install.mockImplementationOnce((m) => {
      melde = m!;
      return new Promise((r) => { installFertig = () => r(undefined); });
    });

    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(<><UpdateHinweis /><UpdateKnopf /><UpdateKnopf /></>));
    aufraeumen = () => {
      act(() => root.unmount());
      wurzel.remove();
    };
    const [b1, b2] = Array.from(wurzel.querySelectorAll<HTMLButtonElement>(".update-hinweis"));

    await act(async () => {
      b1.click();
      b2.click();
    });
    expect(updateSichern).toHaveBeenCalledTimes(1);
    expect(b1.disabled).toBe(true);
    expect(b2.disabled).toBe(true);
    expect(b1.textContent).toBe("Sichere den Vault …");
    expect(b2.textContent).toBe("Sichere den Vault …");

    await act(async () => {
      sichernFertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(install).toHaveBeenCalledTimes(1);
    expect(b1.textContent).toBe("Lade …");
    expect(b2.textContent).toBe("Lade …");

    act(() => melde({ event: "Started", data: { contentLength: 100 } }));
    act(() => melde({ event: "Progress", data: { chunkLength: 50 } }));
    const prozentTexte = Array.from(wurzel.querySelectorAll(".update-prozent")).map((el) => el.textContent);
    expect(prozentTexte).toEqual(["50 %", "50 %"]);

    await act(async () => {
      b2.click();
    });
    expect(install).toHaveBeenCalledTimes(1);

    await act(async () => {
      installFertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(updateSichern).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledExactlyOnceWith("update-neustart");
  });

  it("keeps an active update running for a sibling instance when the initiating instance unmounts", async () => {
    let sichernFertig!: () => void;
    vi.mocked(updateSichern).mockImplementationOnce(
      () => new Promise((r) => { sichernFertig = () => r({} as never); }),
    );
    let installFertig!: () => void;
    install.mockImplementationOnce(() => new Promise((r) => { installFertig = () => r(undefined); }));

    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(<><UpdateHinweis /><UpdateKnopf key="a" /><UpdateKnopf key="b" /></>));
    aufraeumen = () => {
      act(() => root.unmount());
      wurzel.remove();
    };
    const [b1] = Array.from(wurzel.querySelectorAll<HTMLButtonElement>(".update-hinweis"));

    await act(async () => {
      b1.click();
    });
    // Unmount instance 1 while backup is running; instance 2 stays mounted.
    await act(async () => root.render(<><UpdateHinweis /><UpdateKnopf key="b" /></>));
    const b2 = wurzel.querySelector<HTMLButtonElement>(".update-hinweis")!;
    expect(b2.disabled).toBe(true);
    expect(b2.textContent).toBe("Sichere den Vault …");

    await act(async () => {
      sichernFertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(install).toHaveBeenCalledTimes(1);
    expect(b2.textContent).toBe("Lade …");

    await act(async () => {
      installFertig();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith("update-neustart");
  });

  it("releases the shared lock on failure so a sibling instance can retry", async () => {
    vi.mocked(updateSichern).mockRejectedValueOnce("kein Platz");

    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(<><UpdateHinweis /><UpdateKnopf /><UpdateKnopf /></>));
    aufraeumen = () => {
      act(() => root.unmount());
      wurzel.remove();
    };
    const [b1, b2] = Array.from(wurzel.querySelectorAll<HTMLButtonElement>(".update-hinweis"));

    await klick(b1);
    expect(install).not.toHaveBeenCalled();
    expect(b1.disabled).toBe(false);
    expect(b2.disabled).toBe(false);
    expect(b1.textContent).toContain("Sicherung unvollständig");
    expect(b2.textContent).toContain("Sicherung unvollständig");

    await klick(b2);
    expect(updateSichern).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledExactlyOnceWith("update-neustart");
  });
});

describe("UpdateKnopf: versions, progress and Später", () => {
  const gruppe = () => document.querySelector<HTMLElement>(".update-gruppe")!;
  const balken = () => document.querySelector('[role="progressbar"]');
  const spaeter = () => document.querySelector<HTMLButtonElement>(".update-spaeter");

  it("shows from which version to which, also for a screen reader", async () => {
    const b = await zeige();
    expect(document.querySelector(".update-vergleich")?.textContent).toBe("v0.4.9 → v0.5.0");
    expect(b.getAttribute("aria-label")).toBe("Update installieren (v0.4.9 → v0.5.0)");
  });

  it("names only the new version when the running one is unknown", async () => {
    vi.mocked(getVersion).mockRejectedValue(new Error("no shell"));
    expect((await zeige()).textContent).toBe("Update verfügbar: v0.5.0");
    expect(document.querySelector(".update-vergleich")).toBeNull();
  });

  it("fills a progress bar during the download, open-ended while the size is unknown", async () => {
    let melde!: (e: DownloadEvent) => void;
    let fertig!: () => void;
    install.mockImplementationOnce((m) => {
      melde = m!;
      return new Promise((r) => { fertig = () => r(undefined); });
    });
    const b = await zeige();
    expect(balken()).toBeNull();
    await klick(b);
    expect(b.textContent).toBe("Lade …");
    expect(balken()?.hasAttribute("aria-valuenow")).toBe(false);
    act(() => melde({ event: "Started", data: {} }));
    act(() => melde({ event: "Progress", data: { chunkLength: 50 } }));
    expect(balken()?.hasAttribute("aria-valuenow")).toBe(false);

    act(() => melde({ event: "Started", data: { contentLength: 200 } }));
    expect(balken()?.getAttribute("aria-valuenow")).toBe("0");
    act(() => melde({ event: "Progress", data: { chunkLength: 50 } }));
    act(() => melde({ event: "Progress", data: { chunkLength: 35 } }));
    expect(balken()?.getAttribute("aria-valuenow")).toBe("42");
    expect(gruppe().textContent).toContain("42 %");
    act(() => melde({ event: "Progress", data: { chunkLength: 900 } }));
    expect(balken()?.getAttribute("aria-valuenow")).toBe("100");
    expect(spaeter()).toBeNull();
    await act(async () => fertig());
    expect(balken()).toBeNull();
  });

  it("puts the notice away with one click, across a remount, until a newer version", async () => {
    await zeige();
    expect(gruppe().hasAttribute("data-spaeter")).toBe(false);
    await klick(spaeter()!);
    expect(gruppe().hasAttribute("data-spaeter")).toBe(true);
    aufraeumen!();
    await zeige();
    expect(gruppe().hasAttribute("data-spaeter")).toBe(true);
    aufraeumen!();
    sessionStorage.setItem("update-spaeter", "0.4.99");
    await zeige();
    expect(gruppe().hasAttribute("data-spaeter")).toBe(false);
  });

  it("brings the put-away notice back for a missing restart", async () => {
    sessionStorage.setItem("update-spaeter", "0.5.0");
    await zeige();
    expect(gruppe().hasAttribute("data-spaeter")).toBe(true);
    await act(async () => neustartErwarten());
    expect(gruppe().hasAttribute("data-spaeter")).toBe(false);
  });

  it("keeps the reason of a failed link in the tooltip, a narrow header hides the text", async () => {
    vi.mocked(check).mockResolvedValueOnce(null);
    vi.mocked(linkOeffnen).mockRejectedValueOnce(new Error("kein Browser"));
    const b = await zeige();
    await klick(b);
    expect(b.title).toBe("Link ging nicht auf: kein Browser");
  });

  // Both broke in the first attempt: buttons squeezed to a sliver, focus ring clipped.
  it("lets the comparison give way, never the buttons, and clips no focus ring", () => {
    const css = readFileSync("src/update/update.css", "utf8");
    const regel = (selektor: string) => css.split(`\n${selektor} {`)[1]?.split("}")[0] ?? "";
    expect(regel(".update-gruppe > button")).toContain("flex: none");
    expect(css).toMatch(/:is\(\.kopf-orte, \.kopf-rechts\) \{\s*flex: none/);
    expect(css).toMatch(/@media \(max-width: 1599px\) \{\s*\.kopf-mitte:has\(> :not\(:empty\)\) ~ \.kopf-rechts \.update-vergleich \{\s*display: none/);
    // The ring stays inside the window, the marks keep a click target of 24 px (D18) and an ellipsis (D9).
    expect(regel(".kopf-update button:focus-visible")).toContain("outline-offset: -3px");
    expect(css).toMatch(/\.kopf-marke-platz \{\s*min-width: 24px/);
    expect(css).toMatch(/\.kopf-marke \{[^}]*text-overflow: ellipsis/);
    expect(regel(".update-gruppe")).not.toContain("overflow");
    expect(css).not.toMatch(/\.kopf-update \{[^}]*overflow/);
    // Only the header can put it away; Einstellungen and Bau always offer the update.
    expect(regel(".update-spaeter")).toContain("display: none");
    expect(css).toMatch(/\.kopf-update:has\([^{]*\[data-spaeter\]\) \{\s*display: none/);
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

  it("translates error prefixes and UpdateKnopf labels to English when app language is EN", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      expect(fehlerUebersetzen(new Error("request timed out"))).toBe("Timed out: request timed out");
      expect(fehlerUebersetzen(new Error("signature verification failed"))).toBe(
        "Signature mismatch: signature verification failed",
      );
      expect(fehlerUebersetzen(new Error("failed to connect to host"))).toBe(
        "No connection: failed to connect to host",
      );
      const b = await zeige();
      expect(b.getAttribute("aria-label")).toBe("Install update (v0.4.9 → v0.5.0)");
      expect(document.querySelector(".update-spaeter")?.textContent).toBe("Later");
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });
});
