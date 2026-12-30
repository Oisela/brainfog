// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Einstellungen } from "../ansichten/Einstellungen";
import { BAU_SEITE_KEY } from "../bau/seiten";
import { SEITE_KEY } from "../einstellungen/seiten";
import { setzeAnfragenZurueck } from "../feedback/anfrage";
import { FeedbackOverlay } from "../feedback/FeedbackOverlay";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { parseVersion } from "../update/version";
import paket from "../../package.json";
import { VaultContext } from "../vault";
import { OFFEN_KEY, alleAusgaben, offeneAusgaben, zielAuf } from "./logik";
import type { Neuigkeit } from "./neuigkeiten";

/** Synthetic releases, so the tests do not change with every release text. */
const DATEN = vi.hoisted(() => ({
  "0.4.0": [
    { id: "feedback", titel: "Feedback überall", satz: "Rundes Symbol unten rechts.", ziel: "einstellungen/daten" },
    { id: "notiz", titel: "Notiz pro Thema", satz: "Im Fach.", ziel: "faecher" },
    { id: "ohne-ort", titel: "Ohne Ort", satz: "Nur ein Satz." },
  ],
  "0.2.0": [{ id: "aelteres", titel: "Älteres", satz: "Von früher.", ziel: "bau/feedback" }],
}));
vi.mock("./neuigkeiten", async (orig) => ({
  ...(await orig<typeof import("./neuigkeiten")>()),
  NEUIGKEITEN: DATEN,
}));

const app = vi.hoisted(() => ({
  version: "0.4.0",
  /** Stands in for `neuigkeiten.json` in the vault. */
  abgehakt: [] as string[],
  abhakenScheitert: false,
  lesenScheitert: false,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: { id?: string }) => {
    if (befehl === "update_start")
      return {
        version: app.version,
        schema: 1,
        neue_version: true,
        vorige: null,
        befund: null,
        schema_sprung: false,
      };
    if (befehl === "feedback_liste") return [];
    if (befehl === "neu_abgehakt") {
      if (app.lesenScheitert) throw "Vault weg";
      return [...app.abgehakt];
    }
    if (befehl === "neu_abhaken") {
      if (app.abhakenScheitert) throw "Platte voll";
      app.abgehakt = [...new Set([...app.abgehakt, args!.id!])].sort();
      return [...app.abgehakt];
    }
    throw `unbekannter Befehl ${befehl}`;
  }),
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => app.version) }));
vi.mock("../update/VersionInfo", () => ({ default: () => <p>Version</p> }));
vi.mock("../update/UpdateBereich", () => ({ default: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nichts: ReadonlySet<string> = new Set();

describe("which entries the list shows", () => {
  it("everything the running version contains, newest first", () => {
    expect(alleAusgaben(DATEN).map((a) => a.version)).toEqual(["0.4.0", "0.2.0"]);
    expect(offeneAusgaben("0.4.0", nichts, DATEN).map((a) => a.version)).toEqual(["0.4.0", "0.2.0"]);
    expect(offeneAusgaben("0.4.3", nichts, DATEN).map((a) => a.version)).toEqual(["0.4.0", "0.2.0"]);
    expect(offeneAusgaben("0.3.0", nichts, DATEN).map((a) => a.version)).toEqual(["0.2.0"]);
    expect(offeneAusgaben("0.1.0", nichts, DATEN)).toEqual([]);
  });

  it("a ticked entry is gone, the others of its release and older ones stay", () => {
    const offen = offeneAusgaben("0.4.0", new Set(["notiz"]), DATEN);
    expect(offen[0].eintraege.map((n) => n.id)).toEqual(["feedback", "ohne-ort"]);
    expect(offen[1].eintraege.map((n) => n.id)).toEqual(["aelteres"]);
  });

  it("a release with everything ticked drops out; ids it does not know change nothing", () => {
    const offen = offeneAusgaben("0.4.0", new Set(["aelteres", "aus-einer-neueren-version"]), DATEN);
    expect(offen.map((a) => a.version)).toEqual(["0.4.0"]);
  });

  it("a new release adds its entries to what is still open, ticks stay ticked", () => {
    const abgehakt = new Set(["notiz"]);
    const spaeter = { "0.5.0": [{ id: "neu-dabei", titel: "Neu dabei", satz: "Kam später." }], ...DATEN };
    const ids = offeneAusgaben("0.5.0", abgehakt, spaeter).flatMap((a) => a.eintraege.map((n) => n.id));
    expect(ids).toEqual(["neu-dabei", "feedback", "ohne-ort", "aelteres"]);
  });

  it("holds nothing back when the version is unknown", () => {
    expect(offeneAusgaben(null, nichts, DATEN).map((a) => a.version)).toEqual(["0.4.0", "0.2.0"]);
  });

  it("knows views and settings pages as targets (including legacy aliases), nothing else", () => {
    expect(zielAuf("einstellungen/mcp")).toEqual({ ansicht: "einstellungen", seite: "verbindungen" });
    expect(zielAuf("bau/ideen")).toEqual({ ansicht: "bau", bauSeite: "ideen" });
    expect(zielAuf("einstellungen/feedback")).toEqual({ ansicht: "einstellungen", seite: "feedback" });
    expect(zielAuf("#einstellungen/daten")).toEqual({ ansicht: "einstellungen", seite: "dateien" });
    expect(zielAuf("faecher")).toEqual({ ansicht: "faecher" });
    expect(zielAuf(undefined)).toBeNull();
    expect(zielAuf("einstellungen/gibtsnicht")).toBeNull();
    expect(zielAuf("faecher/feedback")).toBeNull();
    expect(zielAuf("nirgends")).toBeNull();
  });
});

describe("the release texts", () => {
  it("are valid versions, one sentence each, every id is unique and every target leads somewhere", async () => {
    const { NEUIGKEITEN } = await vi.importActual<typeof import("./neuigkeiten")>("./neuigkeiten");
    const ausgaben = alleAusgaben(NEUIGKEITEN);
    expect(ausgaben.length).toBe(Object.keys(NEUIGKEITEN).length);
    const ids = ausgaben.flatMap((a) => a.eintraege.map((n: Neuigkeit) => n.id));
    // Ticks are stored by id across releases, so ids are unique across releases too.
    expect(new Set(ids).size).toBe(ids.length);
    for (const { eintraege } of ausgaben) {
      const titel = eintraege.map((n: Neuigkeit) => n.titel);
      expect(new Set(titel).size).toBe(titel.length);
      for (const n of eintraege) {
        // Stay within `lern_core::neuigkeiten::ID_MAX`.
        expect(n.id).toMatch(/^[a-z0-9-]{1,80}$/);
        expect(n.titel.trim()).not.toBe("");
        expect(n.satz.endsWith("."), n.satz).toBe(true);
        expect(n.satz, "ein Satz").not.toMatch(/[.!?][“"]?\s+[A-ZÄÖÜ]/);
        if (n.ziel !== undefined) expect(zielAuf(n.ziel), n.ziel).not.toBeNull();
      }
    }
  });

  it("belong to the app version: none ahead of it, the newest from the same minor release", async () => {
    const { NEUIGKEITEN } = await vi.importActual<typeof import("./neuigkeiten")>("./neuigkeiten");
    const laufend = parseVersion(paket.version)!;
    const neueste = alleAusgaben(NEUIGKEITEN)[0];
    // A key above the version would never appear.
    expect(offeneAusgaben(paket.version, nichts, NEUIGKEITEN)[0].version).toBe(neueste.version);
    const v = parseVersion(neueste.version)!;
    expect([v.major, v.minor], `Neuigkeiten für v${paket.version}?`).toEqual([laufend.major, laufend.minor]);
  });
});

/** The dialog as the shell keeps it: closed until something asks for it. */
function DialogProbe() {
  const [offen, setOffen] = useState(false);
  return (
    <FeedbackOverlay
      offen={offen}
      onOeffne={() => setOffen(true)}
      onSchliesse={() => setOffen(false)}
      aufnahme={() => Promise.reject(new Error("kein Bild im Test"))}
    />
  );
}

describe("Was ist neu under Einstellungen › Über", () => {
  let ziel: HTMLDivElement;
  let root: Root;
  const geheZu = vi.fn();
  const nav = { geheZu } as unknown as Navigation;
  const eigeneVault = { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} };

  beforeEach(() => {
    localStorage.clear();
    setzeAnfragenZurueck();
    geheZu.mockReset();
    app.version = "0.4.0";
    app.abgehakt = [];
    app.abhakenScheitert = false;
    app.lesenScheitert = false;
    history.replaceState(null, "", "/");
    localStorage.setItem(SEITE_KEY, "ueber");
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  async function warte() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function einstellungen(mitDialog = false) {
    await act(async () => {
      root.render(
        <VaultContext.Provider value={{ vault: eigeneVault, wechsle: () => {}, fehler: null }}>
          <NavigationKontext.Provider value={nav}>
            <Einstellungen />
            {mitDialog && <DialogProbe />}
          </NavigationKontext.Provider>
        </VaultContext.Provider>,
      );
    });
    await warte();
  }

  /** A fresh start of the app: nothing of the page survives, only what was stored. */
  async function neuStart() {
    act(() => root.unmount());
    root = createRoot(ziel);
    await einstellungen();
  }

  const klappKnopf = () => ziel.querySelector<HTMLButtonElement>('[data-testid="was-ist-neu"]')!;
  const klappeAuf = async () => act(async () => klappKnopf().click());
  const haken = (titel: string) => ziel.querySelector<HTMLInputElement>(`[aria-label="Abhaken: ${titel}"]`)!;
  const zeigen = (titel: string) => ziel.querySelector<HTMLButtonElement>(`[aria-label="Zeigen: ${titel}"]`)!;

  it("starts folded and remembers open or closed across a start", async () => {
    await einstellungen();
    expect(klappKnopf().getAttribute("aria-expanded")).toBe("false");
    expect(klappKnopf().textContent).toContain("(4)");
    expect(ziel.textContent).not.toContain("Rundes Symbol unten rechts.");

    await klappeAuf();
    expect(klappKnopf().getAttribute("aria-expanded")).toBe("true");
    expect(ziel.textContent).toContain("Rundes Symbol unten rechts.");
    expect(localStorage.getItem(OFFEN_KEY)).toBe("1");

    await neuStart();
    expect(klappKnopf().getAttribute("aria-expanded")).toBe("true");
    expect(ziel.textContent).toContain("Rundes Symbol unten rechts.");

    await klappeAuf();
    expect(localStorage.getItem(OFFEN_KEY)).toBe("0");
    await neuStart();
    expect(klappKnopf().getAttribute("aria-expanded")).toBe("false");
  });

  it("shows every release, newest first; each row has its own controls", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    await einstellungen();
    const versionen = [...ziel.querySelectorAll(".neu-version")].map((h) => h.textContent);
    expect(versionen).toEqual(["Neu in v0.4.0", "Neu in v0.2.0"]);
    expect(ziel.textContent).toContain("Von früher.");
    expect(ziel.querySelectorAll('input[type="checkbox"]')).toHaveLength(4);
    expect(ziel.querySelectorAll('[aria-label^="Feedback zu: "]')).toHaveLength(4);
    // Three places known, one entry without a place.
    expect(ziel.querySelectorAll('[aria-label^="Zeigen: "]')).toHaveLength(3);
  });

  it("a tick removes the entry for good and keeps the rest, also after a start", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    await einstellungen();
    await act(async () => haken("Notiz pro Thema").click());
    await warte();
    expect(app.abgehakt).toEqual(["notiz"]);
    expect(ziel.textContent).not.toContain("Notiz pro Thema");
    expect(ziel.textContent).toContain("Feedback überall");
    expect(klappKnopf().textContent).toContain("(3)");
    // The checkbox went with the row; the keyboard stays on the next one.
    expect(document.activeElement).toBe(haken("Ohne Ort"));

    await neuStart();
    expect(ziel.textContent).not.toContain("Notiz pro Thema");
    expect(ziel.textContent).toContain("Von früher.");
  });

  it("says so when everything is ticked off", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    app.abgehakt = ["feedback", "notiz", "ohne-ort"];
    await einstellungen();
    await act(async () => haken("Älteres").click());
    await warte();
    expect(ziel.querySelector('[data-testid="was-ist-neu"]')).toBeNull();
    expect(ziel.querySelector('[data-testid="was-ist-neu-leer"]')!.textContent).toContain("alles abgehakt");
  });

  it("marks all open entries as ticked off when clicking 'Alle abhaken'", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    await einstellungen();
    const alleKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="was-ist-neu-alle"]')!;
    expect(alleKnopf).not.toBeNull();
    expect(alleKnopf.textContent).toBe("Alle abhaken");

    await act(async () => alleKnopf.click());
    await warte();

    expect(app.abgehakt).toEqual(["aelteres", "feedback", "notiz", "ohne-ort"]);
    expect(ziel.querySelector('[data-testid="was-ist-neu"]')).toBeNull();
    expect(ziel.querySelector('[data-testid="was-ist-neu-leer"]')!.textContent).toContain("alles abgehakt");
  });

  it("keeps remaining entries and shows error when 'Alle abhaken' fails", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    app.abhakenScheitert = true;
    await einstellungen();
    const alleKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="was-ist-neu-alle"]')!;
    await act(async () => alleKnopf.click());
    await warte();

    expect(ziel.textContent).toContain("Nicht abgehakt: Platte voll");
    expect(ziel.querySelectorAll('input[type="checkbox"]')).toHaveLength(4);
  });

  it("keeps the entry and tells why when ticking fails", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    app.abhakenScheitert = true;
    await einstellungen();
    await act(async () => haken("Notiz pro Thema").click());
    await warte();
    expect(ziel.textContent).toContain("Notiz pro Thema");
    expect(ziel.textContent).toContain("Nicht abgehakt: Platte voll");
  });

  it("still lists everything when the ticks cannot be read", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    app.lesenScheitert = true;
    await einstellungen();
    expect(ziel.textContent).toContain("Feedback überall");
    expect(ziel.textContent).toContain("ließen sich nicht lesen: Vault weg");
  });

  it("Feedback opens the dialog with the entry as a mark", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    await einstellungen(true);
    expect(ziel.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => ziel.querySelector<HTMLButtonElement>('[aria-label="Feedback zu: Älteres"]')!.click());
    await warte();
    // The dialog hangs on document.body through a portal (4. 12.).
    const kommentar = document.querySelector<HTMLInputElement>('[aria-label="Kommentar zu Markierung 1"]');
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    // The release of the entry, not the running one.
    expect(kommentar!.placeholder).toBe("„Neu in v0.2.0: Älteres“");
    expect(geheZu).not.toHaveBeenCalled();
  });

  it("Zeigen switches the settings page in place or leads to the view or the Bau page", async () => {
    localStorage.setItem(OFFEN_KEY, "1");
    await einstellungen();
    await act(async () => zeigen("Feedback überall").click());
    await warte();
    expect(ziel.querySelector('[role="tabpanel"]')!.getAttribute("data-seite")).toBe("dateien");
    expect(geheZu).not.toHaveBeenCalled();

    await act(async () => ziel.querySelector<HTMLButtonElement>('[data-testid="einstellungen-ueber"]')!.click());
    await warte();
    await act(async () => zeigen("Notiz pro Thema").click());
    expect(geheZu).toHaveBeenLastCalledWith("faecher");
    await act(async () => zeigen("Älteres").click());
    expect(geheZu).toHaveBeenLastCalledWith("bau");
    expect(localStorage.getItem(BAU_SEITE_KEY)).toBe("feedback");
  });

  it("renders English labels when app language is EN", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      localStorage.setItem(OFFEN_KEY, "1");
      await einstellungen();
      expect(ziel.querySelector('[data-testid="was-ist-neu"]')?.textContent).toContain("Collapse what's new");
      expect(ziel.querySelector('[data-testid="was-ist-neu-alle"]')?.textContent).toBe("Dismiss all");
      expect(ziel.textContent).toContain("New in v0.4.0");
      expect(ziel.textContent).toContain("Show");
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });
});
