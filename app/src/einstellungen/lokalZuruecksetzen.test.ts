// @vitest-environment happy-dom
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDING_NEU_KEY } from "../ansichten/ersterStartLogik";
import { notizOeffnen } from "../ansichten/notiz-offen";
import { LOKALE_KEYS, LOKALE_PREFIXE, lokaleEinstellungenZuruecksetzen, onboardingNeuStarten } from "./lokalZuruecksetzen";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => false }));

// Learner's work and bookkeeping as the app stores it. A trailing dot means one key per sheet or vault.
const GESCHUETZT = [
  "brainfog.brett.schreibblatt.",
  "brainfog.brett.raster.",
  "brainfog.g2.kalibrierung.v1",
  "brainfog.g3.ab.persoenlich.v1",
  "brainfog.ab.bg.bereit.v1",
  "brainfog.ab.conf.admin.v1",
  "brainfog.ab.conf.ind.v1",
  "brainfog:nachrichten:gelesen",
  "lern.brain.lage",
  "lern.brain.besuch",
  "lern.letzterVault",
  "lern.arbeitsort",
  "lern.tutorSitzung",
  "lern.sprachFeedbackEntwurf",
  "lern.feedback.antworten.gelesen",
  "lern.transkriptionFachbegriffe",
  "lern.syncV2.pausiert",
  "lern.verlauf.pins",
  "lern.plan-wizard.abgleich",
];
// Real keys, plus look-alikes that only an exact match of the key or the dot of the prefix keeps apart.
const BLEIBT = [
  ...GESCHUETZT.map((k) => (k.endsWith(".") ? `${k}blatt-1` : k)),
  "lern.brain.lage.vault-1",
  "lern.brain.besuch.vault-1",
  "lern.themaEigen",
  "lern.fensterEigen",
  "brett.coachEigen",
  "eigen.lern.fenster.x",
  "etwas.unbekanntes",
];
const WEG = [...LOKALE_KEYS, ...LOKALE_PREFIXE.map((p) => `${p}x`)];

const inhalt = () => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));
const bestand = (keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, `wert:${k}`]));

let neuladen: ReturnType<typeof vi.spyOn>;
let zu: (() => void) | undefined;

beforeEach(() => {
  localStorage.clear();
  for (const [k, w] of Object.entries(bestand([...WEG, ...BLEIBT]))) localStorage.setItem(k, w);
  location.hash = "#einstellungen/dateien";
  neuladen = vi.spyOn(location, "reload").mockImplementation(() => {});
});

afterEach(() => {
  zu?.();
  zu = undefined;
  vi.unstubAllGlobals();
  neuladen.mockRestore();
  location.hash = "";
});

describe("lokaleEinstellungenZuruecksetzen", () => {
  it("removes the listed keys and prefixes and leaves work, vault, sync pause and unknown keys as they are", async () => {
    let beimNeuladen: unknown;
    neuladen.mockImplementation(() => void (beimNeuladen = { inhalt: inhalt(), hash: location.hash }));
    await lokaleEinstellungenZuruecksetzen();
    // Taken at the reload: whatever comes after it would be lost.
    expect(beimNeuladen).toEqual({ inhalt: { ...bestand(BLEIBT), [ONBOARDING_NEU_KEY]: "1" }, hash: "" });
    expect(neuladen).toHaveBeenCalledOnce();
  });

  // The folded state is kept per page (ReiterLinks, HansLeiste), the split by the explorer.
  it.each(["lern.reiter.zu.tutor", "lern.reiter.zu.start", "lern.dateienTutorZu.gehirn", "lern.explorerSplit", "lern.feedback.fenster"])(
    "also resets %s",
    async (key) => {
      localStorage.setItem(key, "1");
      await lokaleEinstellungenZuruecksetzen();
      expect(localStorage.getItem(key)).toBeNull();
    },
  );

  it("still removes the fixed keys, and nothing else, when the storage cannot be enumerated", async () => {
    const echt = localStorage;
    vi.stubGlobal(
      "localStorage",
      new Proxy(
        {
          setItem: (k: string, w: string) => echt.setItem(k, w),
          removeItem: (k: string) => echt.removeItem(k),
        },
        {
          ownKeys: () => {
            throw new Error("SecurityError");
          },
        },
      ),
    );
    await lokaleEinstellungenZuruecksetzen();
    vi.unstubAllGlobals();
    const rest = [...BLEIBT, ...LOKALE_PREFIXE.map((p) => `${p}x`)];
    expect(inhalt()).toEqual({ ...bestand(rest), [ONBOARDING_NEU_KEY]: "1" });
    expect(neuladen).toHaveBeenCalledOnce();
  });
});

describe("onboardingNeuStarten", () => {
  it("removes nothing, marks the first start, empties the address and reloads", async () => {
    await onboardingNeuStarten();
    expect(inhalt()).toEqual({ ...bestand([...WEG, ...BLEIBT]), [ONBOARDING_NEU_KEY]: "1" });
    expect(location.hash).toBe("");
    expect(neuladen).toHaveBeenCalledOnce();
  });
});

describe.each([
  ["lokaleEinstellungenZuruecksetzen", lokaleEinstellungenZuruecksetzen],
  ["onboardingNeuStarten", onboardingNeuStarten],
])("%s saves open work first", (_name, aktion) => {
  it("touches nothing until the open note is written", async () => {
    const vorher = inhalt();
    let geschrieben!: () => void;
    const schreiben = new Promise<void>((ok) => (geschrieben = ok));
    const sofort = vi.fn(() => schreiben);
    zu = notizOeffnen("n1", { sofort });
    const lauf = aktion();
    await new Promise((r) => setTimeout(r, 0));
    expect(sofort).toHaveBeenCalledOnce();
    expect(inhalt()).toEqual(vorher);
    expect(neuladen).not.toHaveBeenCalled();
    geschrieben();
    await lauf;
    expect(neuladen).toHaveBeenCalledOnce();
  });

  it("changes nothing and passes the error on when saving fails", async () => {
    const vorher = inhalt();
    zu = notizOeffnen("n1", { sofort: () => Promise.reject(new Error("Platte voll")) });
    await expect(aktion()).rejects.toThrow("Platte voll");
    expect(inhalt()).toEqual(vorher);
    expect(location.hash).toBe("#einstellungen/dateien");
    expect(neuladen).not.toHaveBeenCalled();
  });
});

describe("LOKALE_KEYS and LOKALE_PREFIXE", () => {
  it("have no duplicates and no empty entry, which as a prefix would match everything", () => {
    const alle = [...LOKALE_KEYS, ...LOKALE_PREFIXE];
    expect(alle.filter((k, i) => alle.indexOf(k) !== i)).toEqual([]);
    expect(alle.filter((k) => !k.trim())).toEqual([]);
  });

  it("never reach a protected key, in either direction", () => {
    const treffer = GESCHUETZT.filter(
      (g) => LOKALE_KEYS.some((k) => k === g || k.startsWith(g)) || LOKALE_PREFIXE.some((p) => g.startsWith(p) || p.startsWith(g)),
    );
    expect(treffer).toEqual([]);
  });

  it("are checked against protected keys the app really uses, so a rename does not hollow out this test", () => {
    const quelle = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.") && !f.endsWith("lokalZuruecksetzen.ts"))
      .map((f) => readFileSync(join("src", f), "utf8"))
      .join("\n");
    expect(GESCHUETZT.filter((k) => !quelle.includes(`"${k}"`))).toEqual([]);
  });
});
