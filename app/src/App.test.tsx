// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_OFFEN_KEY, ONBOARDING_NEU_KEY } from "./ansichten/ersterStartLogik";
import { ladeDarstellung, STANDARD, wendeDarstellungAn } from "./einstellungen/darstellung";
import { standardKonfig } from "./sync/befehle";
import { syncV2Store } from "./sync/store";
import { VERBINDUNGEN_GEAENDERT } from "./tutor/verbindungen";

const tauri = vi.hoisted(() => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage: (m: unknown) => void = () => {};
  },
}));
vi.mock("@tauri-apps/api/core", () => tauri);
const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);
const shellTest = vi.hoisted(() => ({ wirf: false }));
// The shell and its pages have tests of their own; here only what App puts around them counts.
vi.mock("./layout/Shell", async () => {
  const { useVault } = await import("./vault");
  return {
    Shell: function Shell({ start, erststart }: { start?: string; erststart?: boolean }) {
      if (shellTest.wirf) throw new Error("shell-absturz");
      const { wechsle } = useVault();
      return (
        <div data-testid="shell" data-start={start} data-erststart={erststart ? "1" : "0"}>
          <button type="button" onClick={wechsle}>
            Vault wechseln
          </button>
        </div>
      );
    },
  };
});

import App from "./App";

const vault = { root: "/v", id: "01X", schema: 1, device: null, devices: [], stats: {} };
const modelle = { normal: "m", schnell: "m" };
function verbindungen(keyDa: boolean) {
  return {
    daten: {
      schema: "1",
      verbindungen: [{ id: "api", name: "API", art: "anthropic-api", modelle, schluessel: "anthropic-api-key" }],
      tutoren: { frei: "api" },
    },
    arten: [{ art: "anthropic-api", name: "API", modelle: [] }],
    schluessel_da: { api: keyDa },
  };
}

let root: Root;
let wurzel: HTMLElement;
let befehle: Record<string, (args: Record<string, unknown>) => unknown>;

const finde = (id: string) => wurzel.querySelector(`[data-testid=${id}]`);
const klick = (text: string) =>
  act(async () => [...wurzel.querySelectorAll("button")].find((b) => b.textContent === text)!.click());

async function starte() {
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  await act(async () => root.render(<App />));
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  shellTest.wirf = false;
  location.hash = "";
  localStorage.clear();
  syncV2Store.resetFuerTest();
  befehle = {
    vault_info: () => vault,
    dateien_vaults: () => [],
    verbindungen_lesen: () => verbindungen(false),
    sync_v2_konfig_lesen: () => ({
      konfig: standardKonfig(),
      hat_geheimnis: false,
      hat_e2e_schluessel: false,
    }),
  };
  tauri.invoke.mockReset();
  tauri.invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => befehle[cmd]?.(args));
});

afterEach(async () => {
  await act(async () => root.unmount());
  syncV2Store.resetFuerTest();
  wurzel.remove();
});

describe("App", () => {
  it("plays the start animation over the loading app, and not at all with „Weniger Bewegung“ (test 28)", async () => {
    await starte();
    // Shown by default, whatever the system says about motion; the app loads beneath it.
    expect(wurzel.querySelector(".startbild")).not.toBeNull();
    expect(finde("erster-start-1")).not.toBeNull();
    await act(async () => (wurzel.querySelector(".startbild") as HTMLElement).click());
    expect(wurzel.querySelector(".startbild")).toBeNull();
    await act(async () => root.unmount());
    wurzel.remove();

    localStorage.setItem("lern.darstellung", JSON.stringify({ wenigerBewegung: true }));
    wendeDarstellungAn(ladeDarstellung());
    await starte();
    expect(wurzel.querySelector(".startbild")).toBeNull();
    expect(finde("erster-start-1")).not.toBeNull();
    wendeDarstellungAn(STANDARD);
  });

  it("starts with the first start without a Datei-Vault, then opens the Explorer and counts files while reading in (test 5)", async () => {
    let fertig = () => {};
    let kanal: { onmessage: (m: { fertig: number; gesamt: number }) => void } | undefined;
    befehle.dateien_einrichten = ({ pfad }) => ({ id: pfad, schon_bekannt: false });
    befehle.dateien_ordner = () => [];
    befehle.dateien_einlesen = (args) => {
      kanal = args.kanal as typeof kanal;
      return new Promise<void>((r) => (fertig = r));
    };
    await starte();
    expect(finde("erster-start-1")).not.toBeNull();
    expect(finde("shell")).toBeNull();

    dialog.open.mockResolvedValueOnce("/uni");
    await klick("Ordner hinzufügen");
    await klick("Weiter");
    await klick("Weiter");
    await klick("Fertig");
    expect(finde("shell")?.getAttribute("data-start")).toBe("dateien");
    expect(finde("shell")?.getAttribute("data-erststart")).toBe("1");
    expect(finde("einlesen-band")?.textContent).toContain("Dateien werden eingelesen");
    expect(finde("claude-hinweis")).not.toBeNull();
    expect(tauri.invoke).toHaveBeenCalledWith("dateien_einlesen", expect.objectContaining({ vault: "/uni" }));

    await act(async () => kanal!.onmessage({ fertig: 2274, gesamt: 2274 }));
    // All files stat'ed, but the command still runs: the band stays.
    expect(finde("einlesen-band")?.textContent).toContain("2274 von 2274 Dateien");
    await act(async () => fertig());
    expect(finde("einlesen-band")).toBeNull();
  });

  it("drops the Claude hint as soon as a connection is ready in the settings, without a restart", async () => {
    localStorage.setItem(CLAUDE_OFFEN_KEY, "1");
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    await starte();
    expect(finde("shell")).not.toBeNull();
    expect(finde("claude-hinweis")).not.toBeNull();

    befehle.verbindungen_lesen = () => verbindungen(true);
    await act(async () => window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT)));
    expect(finde("claude-hinweis")).toBeNull();
    expect(localStorage.getItem(CLAUDE_OFFEN_KEY)).toBeNull();
  });

  it("syncs on its own at the start once a Datei-Vault is set up, as unattended, and opens on Home", async () => {
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    await starte();
    expect(finde("shell")?.getAttribute("data-start")).toBe("heute");
    expect(tauri.invoke).toHaveBeenCalledWith("dateien_abgleichen", expect.objectContaining({ beimStart: true }));
  });

  it("opens the first start again on the mark from the settings, with the known vault, until it is finished", async () => {
    localStorage.setItem(ONBOARDING_NEU_KEY, "1");
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    await starte();
    expect(finde("erster-start-1")?.textContent).toContain("/uni");
    expect(finde("shell")).toBeNull();

    // Known folders keep their Cortex choice, so page 2 is skipped and nothing is set up anew.
    await klick("Weiter");
    await klick("Fertig");
    expect(finde("shell")?.getAttribute("data-start")).toBe("dateien");
    expect(localStorage.getItem(ONBOARDING_NEU_KEY)).toBeNull();
    for (const cmd of ["dateien_einrichten", "dateien_entfernen", "dateien_schalter_setzen"])
      expect(tauri.invoke).not.toHaveBeenCalledWith(cmd, expect.anything());
  });

  it("does not sync at the start before the first start is done", async () => {
    await starte();
    expect(tauri.invoke).not.toHaveBeenCalledWith("dateien_abgleichen", expect.anything());
  });

  it("starts over after opening another vault, so nothing of the old one stays (audit 19. 11.)", async () => {
    const neuladen = vi.spyOn(location, "reload").mockImplementation(() => {});
    localStorage.setItem("lern.notizen.tabs", JSON.stringify({ tabs: ["01ALT"], aktiv: "01ALT" }));
    localStorage.setItem("lern.pdfLeisteZuletzt", JSON.stringify({ datei: "alt.pdf", seite: 3 }));
    localStorage.setItem("lern.arbeitsort", JSON.stringify({ schema: 1, zeit: 1, vaultRoot: "/v", ansicht: "dateien" }));
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    befehle.vault_open = ({ path }) => ({ ...vault, root: path });
    await starte();

    dialog.open.mockResolvedValueOnce("/v");
    await klick("Vault wechseln");
    expect(neuladen).not.toHaveBeenCalled();

    dialog.open.mockResolvedValueOnce("/anderer");
    await klick("Vault wechseln");
    expect(neuladen).toHaveBeenCalledOnce();
    expect(localStorage.getItem("lern.letzterVault")).toBe("/anderer");
    expect(localStorage.getItem("lern.notizen.tabs")).toBeNull();
    expect(localStorage.getItem("lern.pdfLeisteZuletzt")).toBeNull();
    expect(localStorage.getItem("lern.arbeitsort")).toBeNull();
    neuladen.mockRestore();
  });

  it("restores the saved workspace view after restart/update without marking it as erststart (keeps NeuPopup)", async () => {
    localStorage.setItem(
      "lern.arbeitsort",
      JSON.stringify({ schema: 1, zeit: 1, vaultRoot: "/v", ansicht: "dateien" }),
    );
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    await starte();
    expect(finde("shell")?.getAttribute("data-start")).toBe("dateien");
    expect(finde("shell")?.getAttribute("data-erststart")).toBe("0");
  });

  it("falls back safely to heute when saved workspace data is corrupt", async () => {
    localStorage.setItem("lern.arbeitsort", "{kaputt");
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    await starte();
    expect(finde("shell")?.getAttribute("data-start")).toBe("heute");
  });

  it("opens Verbindungen from the Claude banner without unmounting Shell or resetting start/erststart (VF-25)", async () => {
    localStorage.setItem(CLAUDE_OFFEN_KEY, "1");
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    await starte();
    const shellVorher = finde("shell");
    expect(shellVorher).not.toBeNull();
    expect(shellVorher?.getAttribute("data-start")).toBe("heute");
    expect(shellVorher?.getAttribute("data-erststart")).toBe("0");

    await klick("Claude verbinden");
    expect(location.hash).toBe("#einstellungen/verbindungen");
    expect(finde("shell")).toBe(shellVorher);
    expect(finde("shell")?.getAttribute("data-start")).toBe("heute");
    expect(finde("shell")?.getAttribute("data-erststart")).toBe("0");
  });

  it("catches render errors in a real vault via FehlerGrenze (VF-25)", async () => {
    const fehlerLog = vi.spyOn(console, "error").mockImplementation(() => {});
    shellTest.wirf = true;
    befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
    await starte();
    const meldung = wurzel.querySelector('[role="alert"]');
    expect(meldung).not.toBeNull();
    expect(meldung?.textContent).toContain("Etwas ist schiefgelaufen");
    expect(meldung?.textContent).toContain("shell-absturz");
    const knoepfe = [...meldung!.querySelectorAll("button")];
    expect(knoepfe.map((b) => b.textContent)).toEqual(["Neu laden"]);
    expect(knoepfe[0].className).toBe("primaer");
    fehlerLog.mockRestore();
  });

  it("starts Sync v2 periodic auto-sync at app start independent of Shell/focus mode and triggers on online (VF-24)", async () => {
    vi.useFakeTimers();
    try {
      befehle.dateien_vaults = () => [{ id: "a", name: "Uni", pfad: "/uni" }];
      befehle.sync_v2_konfig_lesen = () => ({
        konfig: {
          ziel: "s3",
          endpoint: "https://acct.r2.cloudflarestorage.com",
          bucket: "vault",
          region: "auto",
          prefix: "",
          zugang: "AKIA",
          webdav_bearer: false,
          selektiv: {
            logs: true,
            notizen_latex: true,
            pdfs: true,
            podcasts_audio: true,
            bilder: true,
          },
          e2e_aktiv: true,
          takt_s: 12,
        },
        hat_geheimnis: true,
        hat_e2e_schluessel: true,
      });
      befehle.sync_v2_abgleichen = () => ({
        hochgeladen: [],
        heruntergeladen: [],
        zusammengefuehrt: [],
        lokal_geloescht: [],
        remote_geloescht: [],
        uebersprungen: [],
        konflikte: [],
        papierkorb_snapshots: [],
      });

      await starte();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_000);
      });
      expect(
        tauri.invoke.mock.calls.filter(([cmd]) => cmd === "sync_v2_abgleichen"),
      ).toEqual([["sync_v2_abgleichen", { automatisch: true }]]);

      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(
        tauri.invoke.mock.calls.filter(([cmd]) => cmd === "sync_v2_abgleichen"),
      ).toEqual([
        ["sync_v2_abgleichen", { automatisch: true }],
        ["sync_v2_abgleichen", { automatisch: true }],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
