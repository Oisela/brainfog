// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import paket from "../../package.json";
import cargo from "../../src-tauri/Cargo.toml?raw";
import konfig from "../../src-tauri/tauri.conf.json";
import installer from "../../src-tauri/windows/installer-version.nsh?raw";

const app = vi.hoisted(() => ({ version: "1.2.3" as string | null }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => {
    if (app.version === null) throw new Error("keine Hülle");
    return app.version;
  }),
}));
vi.mock("./useUpdateCheck", () => ({ usePrivateRepo: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the version number has one source", () => {
  it("tauri reads it from package.json", () => {
    expect(konfig.version).toBe("../package.json");
    expect(paket.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("the shell crate keeps no second number", () => {
    expect(cargo).toMatch(/^version = "0\.0\.0"$/m);
  });

  it("the installer title reads it from package.json too", () => {
    expect(konfig.bundle.windows.nsis.installerHooks).toBe("windows/installer-version.nsh");
    expect(installer).toContain("package.json");
    expect(installer).not.toMatch(/\d+\.\d+\.\d+/);
  });
});

describe("what the app shows", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    app.version = "1.2.3";
    vi.resetModules();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    vi.unstubAllEnvs();
  });

  async function zeige(pfad: "./VersionMarke" | "./VersionInfo", live: boolean, stand = "") {
    // Read when the module loads, like in the real build.
    vi.stubEnv("DEV", live);
    vi.stubEnv("VITE_STAND", stand);
    const { default: Teil } = await import(pfad);
    await act(async () => {
      root.render(<Teil />);
      await new Promise((r) => setTimeout(r, 0));
    });
    return ziel;
  }

  it("sidebar: only the number in the installed app", async () => {
    const z = await zeige("./VersionMarke", false);
    const knopf = z.querySelector("button.version-marke");
    expect(knopf).not.toBeNull();
    expect(knopf?.getAttribute("type")).toBe("button");
    expect(knopf?.getAttribute("aria-label")).toBe("Was ist neu anzeigen");
    expect(z.textContent).toBe("v1.2.3");
    expect(z.querySelector(".version-marke.live")).toBeNull();
  });

  it("sidebar: triggers the manual changelog popup on click", async () => {
    const { hoereNeuPopupAnfragen } = await import("../neu/logik");
    const onOeffne = vi.fn();
    const abbestellen = hoereNeuPopupAnfragen(onOeffne);
    try {
      const z = await zeige("./VersionMarke", false);
      const knopf = z.querySelector<HTMLButtonElement>('button[data-testid="version-marke"]')!;
      await act(async () => knopf.click());
      expect(onOeffne).toHaveBeenCalledOnce();
    } finally {
      abbestellen();
    }
  });

  it("sidebar: says LIVE in the live mode", async () => {
    const z = await zeige("./VersionMarke", true);
    expect(z.textContent).toBe("v1.2.3 · LIVE");
    expect(z.querySelector(".version-marke.live")).not.toBeNull();
  });

  it("sidebar: names the commit in the live mode, since the number is the last release's (F11)", async () => {
    const z = await zeige("./VersionMarke", true, "6b5e0f8");
    expect(z.textContent).toBe("Stand 6b5e0f8 · LIVE");
    expect(z.querySelector(".version-marke")!.getAttribute("title")).toContain("nach v1.2.3");
    act(() => root.unmount());
    vi.resetModules();
    root = createRoot(ziel);
    // The installed app shows its number, whatever was built.
    expect((await zeige("./VersionMarke", false, "6b5e0f8")).textContent).toBe("v1.2.3");
  });

  it("sidebar: stays away when the shell cannot say", async () => {
    app.version = null;
    const z = await zeige("./VersionMarke", false);
    expect(z.querySelector('[data-testid="version-marke"]')).toBeNull();
  });

  it("settings: the same number, and it says what the live version is", async () => {
    expect((await zeige("./VersionInfo", false)).textContent).toBe("Version v1.2.3");
    act(() => root.unmount());
    vi.resetModules();
    root = createRoot(ziel);
    const live = await zeige("./VersionInfo", true);
    expect(live.textContent).toContain("Version v1.2.3 · LIVE");
    expect(live.textContent).toContain("Live-Version nach v1.2.3, nicht die installierte App");
  });

  it("settings: says so when the version is unknown", async () => {
    app.version = null;
    expect((await zeige("./VersionInfo", false)).textContent).toContain("unbekannt");
  });
});
