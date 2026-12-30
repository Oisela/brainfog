// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STANDARD, wendeDarstellungAn } from "../einstellungen/darstellung";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, type FeedbackAnfrage } from "../feedback/anfrage";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { GESEHEN_KEY, VOR_UPDATE_KEY, fordereNeuPopupAn, medienUrl, sollPopupZeigen, teileNachArt } from "./logik";
import { NEUIGKEITEN, type Neuigkeit } from "./neuigkeiten";
import { NeuPopup } from "./NeuPopup";

const DATEN: Readonly<Record<string, readonly Neuigkeit[]>> = {
  "0.8.48": [
    {
      id: "neu-0848",
      titel: "Nächstes Update",
      satz: "Erscheint nach einem echten Update.",
    },
  ],
  "0.8.47": [
    {
      id: "feature-mit-art",
      titel: "Update-Vorschau",
      satz: "Zeigt neue Funktionen beim ersten Start.",
      ziel: "einstellungen/ueber",
      probier: "Schau dir die neuen Einträge an.",
      art: "feature",
      medien: "neu/vorschau.png",
    },
    {
      id: "feature-legacy-gif",
      titel: "Animierte Demo",
      satz: "Ein bestehender Eintrag ohne art-Feld bleibt Feature.",
      ziel: "faecher",
      medien: "neu/demo.gif",
    },
    {
      id: "bug-fix-1",
      titel: "Fokus nach Dialog-Schließen",
      satz: "Der Fokus springt sauber zurück.",
      art: "bug",
    },
  ],
  "0.8.46": [
    {
      id: "alt-0846",
      titel: "Älteres Feature",
      satz: "Aus der Vorversion.",
    },
  ],
};

const SPRUNG_DATEN: Readonly<Record<string, readonly Neuigkeit[]>> = {
  "0.8.53": [],
  "0.8.52": [
    {
      id: "feat-0852",
      titel: "Feature 52",
      satz: "Neu in 0.8.52.",
      art: "feature",
    },
    {
      id: "bug-0852",
      titel: "Bugfix 52",
      satz: "Behoben in 0.8.52.",
      art: "bug",
    },
    {
      id: "dup-id",
      titel: "Neuerer Eintrag",
      satz: "Aus 0.8.52.",
      art: "feature",
    },
  ],
  "0.8.51": [
    {
      id: "feat-0851",
      titel: "Feature 51",
      satz: "Neu in 0.8.51.",
      art: "feature",
    },
    {
      id: "bug-0851",
      titel: "Bugfix 51",
      satz: "Behoben in 0.8.51.",
      art: "bug",
    },
    {
      id: "dup-id",
      titel: "Älterer Eintrag",
      satz: "Duplikat aus 0.8.51.",
      art: "feature",
    },
  ],
  "0.8.50": [
    {
      id: "alt-0850",
      titel: "Alt 50",
      satz: "Schon gesehen.",
    },
  ],
};

const app = vi.hoisted(() => ({ version: "0.8.47" as string | null }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => {
    if (app.version === null) throw new Error("keine Version");
    return app.version;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const neuCss = readFileSync("src/neu/neu.css", "utf8");
const tokensCss = readFileSync("src/design/tokens.css", "utf8");

function regelBlock(css: string, selektor: string): string {
  const escaped = selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bloecke = [...css.matchAll(new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "g"))].map((m) => m[1]);
  if (bloecke.length === 0) throw new Error(`Regel nicht gefunden: ${selektor}`);
  return bloecke.join("\n");
}

function tokenPx(block: string, name: string): number {
  const treffer = new RegExp(`${name}:\\s*([0-9.]+)px;`).exec(block);
  if (!treffer) throw new Error(`Token nicht gefunden: ${name}`);
  return Number(treffer[1]);
}

function berechneCssPx(ausdruck: string, vw: number, tokens: Record<string, number>): number {
  const ersetzt = ausdruck
    .replace(/var\((--[\w-]+)\)/g, (_, name: string) => {
      if (!(name in tokens)) throw new Error(`Unbekanntes Token: ${name}`);
      return `${tokens[name]}`;
    })
    .replace(/100vw/g, `${vw}`)
    .replace(/min\(/g, "Math.min(")
    .replace(/max\(/g, "Math.max(")
    .replace(/calc\(/g, "(")
    .replace(/px/g, "");
  return Function(`"use strict"; return (${ersetzt});`)() as number;
}

describe("NeuPopup logik", () => {
  it("shows popup only on a real update when a prior version is known and has entries", () => {
    expect(sollPopupZeigen("0.8.48", null, DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.48", "0.8.47", DATEN)?.version).toBe("0.8.48");
    expect(sollPopupZeigen("0.8.48", "0.8.48", DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.47", null, DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.47", "0.8.46", DATEN)?.version).toBe("0.8.47");
    expect(sollPopupZeigen("0.8.47", "0.8.47", DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.46", "0.8.47", DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.99", "0.8.46", DATEN)?.versionen).toEqual(["0.8.48", "0.8.47"]);
    expect(sollPopupZeigen(null, null, DATEN)).toBeNull();
  });

  it("shows running release for existing users without seen key, and never dumps history", () => {
    const ausgabe = sollPopupZeigen("0.8.47", null, DATEN, { bestandsspur: true });
    expect(ausgabe?.version).toBe("0.8.47");
    expect(ausgabe?.versionen).toEqual(["0.8.47"]);
    expect(ausgabe?.eintraege.map((n) => n.version)).toEqual(["0.8.47", "0.8.47", "0.8.47"]);
    expect(sollPopupZeigen("0.8.99", null, DATEN, { bestandsspur: true })).toBeNull();
  });

  it("collects skipped releases newest first, deduplicates IDs, and includes empty target versions", () => {
    const ausgabe = sollPopupZeigen("0.8.53", "0.8.50", SPRUNG_DATEN);
    expect(ausgabe?.version).toBe("0.8.53");
    expect(ausgabe?.versionen).toEqual(["0.8.52", "0.8.51"]);
    expect(ausgabe?.eintraege.map((n) => `${n.version}:${n.id}`)).toEqual([
      "0.8.52:feat-0852",
      "0.8.52:bug-0852",
      "0.8.52:dup-id",
      "0.8.51:feat-0851",
      "0.8.51:bug-0851",
    ]);

    const ueberMarker = sollPopupZeigen("0.8.53", null, SPRUNG_DATEN, { vorUpdate: "0.8.50" });
    expect(ueberMarker?.versionen).toEqual(["0.8.52", "0.8.51"]);

    // An older seen version takes precedence over a newer pre-update marker so unseen entries are not skipped.
    const mitBeiden = sollPopupZeigen("0.8.53", "0.8.50", SPRUNG_DATEN, { vorUpdate: "0.8.52" });
    expect(mitBeiden?.versionen).toEqual(["0.8.52", "0.8.51"]);

    // Semver ordering rather than string ordering (0.8.9 < 0.8.10 < 0.8.11).
    const semverDaten: Readonly<Record<string, readonly Neuigkeit[]>> = {
      "0.8.9": [{ id: "v9", titel: "Neun", satz: "Alt." }],
      "0.8.10": [{ id: "v10", titel: "Zehn", satz: "Mitte." }],
      "0.8.11": [{ id: "v11", titel: "Elf", satz: "Neu." }],
    };
    expect(sollPopupZeigen("0.8.11", "0.8.9", semverDaten)?.versionen).toEqual(["0.8.11", "0.8.10"]);
  });

  it("splits features (explicit and legacy without art) from bugs", () => {
    const { features, bugs } = teileNachArt(DATEN["0.8.47"]);
    expect(features.map((n) => n.id)).toEqual(["feature-mit-art", "feature-legacy-gif"]);
    expect(bugs.map((n) => n.id)).toEqual(["bug-fix-1"]);
  });

  it("allows only safe relative asset paths for medien", () => {
    expect(medienUrl("neu/vorschau.png")).toBe("/neu/vorschau.png");
    expect(medienUrl("/neu/demo.gif")).toBe("/neu/demo.gif");
    expect(medienUrl("https://example.com/a.png")).toBeNull();
    expect(medienUrl("javascript:alert(1)")).toBeNull();
    expect(medienUrl("../geheim.png")).toBeNull();
    expect(medienUrl("")).toBeNull();
  });
});

describe("NeuPopup", () => {
  let box: HTMLDivElement;
  let root: Root;
  let geheZu: ReturnType<typeof vi.fn<Navigation["geheZu"]>>;
  let nav: Navigation;

  beforeEach(() => {
    app.version = "0.8.47";
    localStorage.clear();
    setzeAnfragenZurueck();
    wendeDarstellungAn(STANDARD);
    geheZu = vi.fn<Navigation["geheZu"]>();
    nav = {
      lernZiel: null,
      lernpfad: vi.fn(),
      alleLektionen: vi.fn(),
      fachZiel: null,
      oeffneFach: vi.fn(),
      meldeFachOffen: vi.fn(),
      knotenZiel: null,
      oeffneKnoten: vi.fn(),
      geheZu,
      leisteNurSymbole: true,
      leistenKlick: 0,
    };
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    wendeDarstellungAn(STANDARD);
    act(() => root.unmount());
    box.remove();
  });

  async function zeige(
    props: {
      gesperrt?: boolean;
      erststart?: boolean;
      daten?: Readonly<Record<string, readonly Neuigkeit[]>>;
    } = {},
  ) {
    await act(async () => {
      root.render(
        <NavigationKontext.Provider value={nav}>
          <NeuPopup daten={DATEN} {...props} />
        </NavigationKontext.Provider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it("mounts the dialog via portal directly under document.body outside the view container", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();

    expect(box.querySelector(".neu-popup")).toBeNull();
    expect(box.querySelector('[role="dialog"]')).toBeNull();

    const dialog = document.body.querySelector<HTMLElement>(".neu-popup");
    expect(dialog).not.toBeNull();
    expect(box.contains(dialog)).toBe(false);
    expect(dialog?.closest(".dialog-schleier")?.parentElement).toBe(document.body);
  });

  it("shows the update popup on first start after update with features separated from bugs", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Neu in v0.8.47");

    const features = document.body.querySelector('[data-testid="neu-popup-features"]');
    const bugs = document.body.querySelector('[data-testid="neu-popup-bugs"]');
    expect(features?.textContent).toContain("Update-Vorschau");
    expect(features?.textContent).toContain("Animierte Demo");
    expect(features?.textContent).not.toContain("Fokus nach Dialog-Schließen");
    expect(bugs?.textContent).toContain("Fokus nach Dialog-Schließen");
    expect(bugs?.textContent).not.toContain("Update-Vorschau");

    // Static preview image renders inside feature card; single-version popup omits version chips.
    const img = features?.querySelector('img[src="/neu/vorschau.png"]');
    expect(img).not.toBeNull();
    expect(dialog?.querySelector(".neu-popup-version")).toBeNull();
  });

  it("does not show again on second start with the same version", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.47");
    await zeige();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("suppresses the popup on fresh install without prior version and remembers it for the next update", async () => {
    await zeige();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");

    // Simulate a subsequent update to 0.8.48.
    act(() => root.unmount());
    root = createRoot(box);
    app.version = "0.8.48";
    await zeige();
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Neu in v0.8.48");
  });

  it("closes cleanly via Schließen button and stores the seen version", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    const knopf = document.body.querySelector<HTMLButtonElement>('[data-testid="neu-popup-schliessen"]')!;
    await act(async () => knopf.click());

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
  });

  it("closes cleanly via Escape and stores the seen version", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
  });

  it("navigates on Probier das / Zeigen, closes the popup, and forwards Feedback", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    const anfragen: FeedbackAnfrage[] = [];
    const abbestellen = hoereFeedbackAnfragen((a) => anfragen.push(a));
    await zeige();

    const fb = document.body.querySelector<HTMLButtonElement>('button[aria-label="Feedback zu: Update-Vorschau"]')!;
    await act(async () => fb.click());
    expect(anfragen).toHaveLength(1);
    expect(anfragen[0].neuerung).toBe("feature-mit-art");

    const probier = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="Probier das: Update-Vorschau"]',
    )!;
    expect(probier.textContent).toBe("Probier das");
    await act(async () => probier.click());

    expect(geheZu).toHaveBeenCalledWith("einstellungen");
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
    abbestellen();
  });

  it("respects Weniger Bewegung for GIF previews", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    wendeDarstellungAn({ ...STANDARD, wenigerBewegung: true });
    await zeige();

    // First tab shows static PNG.
    expect(document.body.querySelector('img[src="/neu/vorschau.png"]')).not.toBeNull();

    // Switching to second tab pauses animated GIF behind a button while keeping a fallback preview visible.
    const zweiterTab = document.body.querySelector<HTMLButtonElement>('[role="tab"][data-id="feature-legacy-gif"]')!;
    await act(async () => zweiterTab.click());

    expect(document.body.querySelector('img[src="/neu/demo.gif"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="neu-popup-buehne"] svg.neu-popup-svg')).not.toBeNull();
    const platzhalter = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="neu-medien-platzhalter-feature-legacy-gif"]',
    );
    expect(platzhalter).not.toBeNull();

    await act(async () => platzhalter!.click());
    expect(document.body.querySelector('img[src="/neu/demo.gif"]')).not.toBeNull();
  });

  it("falls back cleanly to a themed SVG preview when a medien image fails to load", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();

    const img = document.body.querySelector<HTMLImageElement>('img[src="/neu/vorschau.png"]')!;
    expect(img).not.toBeNull();

    await act(async () => {
      img.dispatchEvent(new Event("error"));
    });

    expect(document.body.querySelector('img[src="/neu/vorschau.png"]')).toBeNull();
    const fallbackSvg = document.body.querySelector('[data-testid="neu-popup-buehne"] svg.neu-popup-svg');
    expect(fallbackSvg).not.toBeNull();
    expect(fallbackSvg?.getAttribute("role")).toBe("img");

    // Switching tabs resets the image error state so the next entry still loads its own asset.
    const zweiterTab = document.body.querySelector<HTMLButtonElement>('[role="tab"][data-id="feature-legacy-gif"]')!;
    await act(async () => zweiterTab.click());
    expect(document.body.querySelector('img[src="/neu/demo.gif"]')).not.toBeNull();
  });

  it("derives preview SVGs from ziel only when grafik is omitted, keeps explicit allgemein, and animates every grafik", async () => {
    const fälle: ReadonlyArray<{ eintrag: Neuigkeit; erwartet: string }> = [
      { eintrag: { id: "g-stift", titel: "Stift", satz: "Test.", grafik: "stift", ziel: "tutor" }, erwartet: "stift" },
      { eintrag: { id: "g-explizit-allg", titel: "Explizit", satz: "Test.", grafik: "allgemein", ziel: "faecher" }, erwartet: "allgemein" },
      { eintrag: { id: "g-wb", titel: "WB", satz: "Test.", ziel: "tutor" }, erwartet: "whiteboard" },
      { eintrag: { id: "g-gehirn", titel: "Gehirn", satz: "Test.", ziel: "gehirn" }, erwartet: "gehirn" },
      { eintrag: { id: "g-wdh", titel: "Wdh", satz: "Test.", ziel: "wiederholen" }, erwartet: "wiederholen" },
      { eintrag: { id: "g-dateien", titel: "Dateien", satz: "Test.", ziel: "dateien" }, erwartet: "dokument" },
      { eintrag: { id: "g-notizen", titel: "Notizen", satz: "Test.", ziel: "notizen" }, erwartet: "dokument" },
      { eintrag: { id: "g-allg", titel: "Allgemein", satz: "Test." }, erwartet: "allgemein" },
    ];

    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige({ daten: { "0.8.47": fälle.map((f) => f.eintrag) } });

    for (const f of fälle) {
      const tab = document.body.querySelector<HTMLButtonElement>(`[role="tab"][data-id="${f.eintrag.id}"]`)!;
      await act(async () => tab.click());
      const svg = document.body.querySelector<SVGSVGElement>('[data-testid="neu-popup-buehne"] svg.neu-popup-svg');
      expect(svg, f.eintrag.id).not.toBeNull();
      expect(svg?.getAttribute("role"), f.eintrag.id).toBe("img");
      expect(svg?.getAttribute("data-grafik"), f.eintrag.id).toBe(f.erwartet);
      expect(svg?.getAttribute("aria-label")?.trim().length, f.eintrag.id).toBeGreaterThan(0);
      expect(svg?.querySelectorAll('[class*="neu-anim-"]').length, `${f.eintrag.id} animiert`).toBeGreaterThan(0);
    }
  });

  it("renders animated previews for real 0.8.81, 0.8.83 and 0.8.86 release entries", async () => {
    app.version = "0.8.81";
    localStorage.setItem(GESEHEN_KEY, "0.8.80");
    await zeige({ daten: { "0.8.81": NEUIGKEITEN["0.8.81"] } });

    const svg81 = document.body.querySelector<SVGSVGElement>('[data-testid="neu-popup-buehne"] svg.neu-popup-svg');
    expect(svg81?.getAttribute("data-grafik")).toBe("dokument");
    expect(svg81?.querySelectorAll('[class*="neu-anim-"]').length).toBeGreaterThan(0);

    act(() => root.unmount());
    root = createRoot(box);
    app.version = "0.8.83";
    localStorage.setItem(GESEHEN_KEY, "0.8.82");
    await zeige({ daten: { "0.8.83": NEUIGKEITEN["0.8.83"] } });

    const svg83 = document.body.querySelector<SVGSVGElement>('[data-testid="neu-popup-buehne"] svg.neu-popup-svg');
    expect(svg83?.getAttribute("data-grafik")).toBe("whiteboard");
    expect(svg83?.querySelectorAll('[class*="neu-anim-"]').length).toBeGreaterThan(0);

    const zweiterTab83 = document.body.querySelector<HTMLButtonElement>('[role="tab"][data-id="lektion-fenster-minimieren-0883"]')!;
    await act(async () => zweiterTab83.click());
    const svg83b = document.body.querySelector<SVGSVGElement>('[data-testid="neu-popup-buehne"] svg.neu-popup-svg');
    expect(svg83b?.getAttribute("data-grafik")).toBe("allgemein");

    act(() => root.unmount());
    root = createRoot(box);
    app.version = "0.8.86";
    localStorage.setItem(GESEHEN_KEY, "0.8.85");
    await zeige({ daten: { "0.8.86": NEUIGKEITEN["0.8.86"] } });

    const tabs86 = [...document.body.querySelectorAll<HTMLButtonElement>('[data-testid="neu-popup-features"] [role="tab"]')];
    expect(tabs86.length).toBeGreaterThan(0);
    for (const tab of tabs86) {
      await act(async () => tab.click());
      const svg = document.body.querySelector<SVGSVGElement>('[data-testid="neu-popup-buehne"] svg.neu-popup-svg');
      expect(svg, tab.getAttribute("data-id") ?? "").not.toBeNull();
      expect(svg?.querySelectorAll('[class*="neu-anim-"]').length, tab.getAttribute("data-id") ?? "").toBeGreaterThan(0);
    }
  });

  it("does not overlay focus mode while gesperrt is true", async () => {
    await zeige({ gesperrt: true });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBeNull();
  });

  it("records the baseline silently on erststart even when lern.letzterVault is already set", async () => {
    localStorage.setItem("lern.letzterVault", "/vault");
    await zeige({ erststart: true });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");

    // Second start on the same version stays silent despite lern.letzterVault.
    act(() => root.unmount());
    root = createRoot(box);
    await zeige();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    // A later update still triggers the popup.
    act(() => root.unmount());
    root = createRoot(box);
    app.version = "0.8.48";
    await zeige();
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Neu in v0.8.48");
  });

  it("preserves an existing pre-update marker during erststart without writing a baseline", async () => {
    localStorage.setItem(VOR_UPDATE_KEY, "0.8.46");
    await zeige({ erststart: true });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(VOR_UPDATE_KEY)).toBe("0.8.46");
    expect(localStorage.getItem(GESEHEN_KEY)).toBeNull();
  });

  it("shows popup for existing users without seen key when another lern.* key exists", async () => {
    localStorage.setItem("lern.letzterVault", "/vault");
    await zeige();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Neu in v0.8.47");

    await act(async () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="neu-popup-schliessen"]')!.click(),
    );
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
  });

  it("shows popup when pre-update marker is set without seen key and clears marker on dismiss", async () => {
    localStorage.setItem(VOR_UPDATE_KEY, "0.8.46");
    await zeige();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Neu in v0.8.47");

    await act(async () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="neu-popup-schliessen"]')!.click(),
    );
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
    expect(localStorage.getItem(VOR_UPDATE_KEY)).toBeNull();
  });

  it("clears stale pre-update marker when no newer entries exist", async () => {
    localStorage.setItem(VOR_UPDATE_KEY, "0.8.47");
    await zeige();

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(VOR_UPDATE_KEY)).toBeNull();
  });

  it("renders skipped intermediate releases newest first with version chips and range heading", async () => {
    app.version = "0.8.53";
    localStorage.setItem(GESEHEN_KEY, "0.8.50");
    localStorage.setItem(VOR_UPDATE_KEY, "0.8.50");
    const anfragen: FeedbackAnfrage[] = [];
    const abbestellen = hoereFeedbackAnfragen((a) => anfragen.push(a));
    await zeige({ daten: SPRUNG_DATEN });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector(".neu-popup-titel")?.textContent).toBe("Neu in v0.8.51 – v0.8.52");

    const featureIds = [...document.body.querySelectorAll('[data-testid="neu-popup-features"] [role="tab"]')].map(
      (el) => el.getAttribute("data-id"),
    );
    expect(featureIds).toEqual(["feat-0852", "dup-id", "feat-0851"]);
    const bugIds = [...document.body.querySelectorAll('[data-testid="neu-popup-bugs"] li')].map((el) =>
      el.getAttribute("data-id"),
    );
    expect(bugIds).toEqual(["bug-0852", "bug-0851"]);

    expect(document.body.querySelector('[data-testid="neu-popup-version-feat-0852"]')?.textContent).toBe("v0.8.52");
    expect(document.body.querySelector('[data-testid="neu-popup-version-feat-0851"]')?.textContent).toBe("v0.8.51");
    expect(document.body.querySelector('[data-testid="neu-popup-version-bug-0852"]')?.textContent).toBe("v0.8.52");
    expect(document.body.querySelector('[data-testid="neu-popup-version-bug-0851"]')?.textContent).toBe("v0.8.51");

    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('[role="tab"][data-id="feat-0851"]')!.click();
    });
    await act(async () => {
      document.body.querySelector<HTMLButtonElement>('button[aria-label="Feedback zu: Feature 51"]')!.click();
    });
    expect(anfragen[0].markierung?.zitat).toContain("Neu in v0.8.51: Feature 51");

    await act(async () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="neu-popup-schliessen"]')!.click(),
    );
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.53");
    expect(localStorage.getItem(VOR_UPDATE_KEY)).toBeNull();
    abbestellen();
  });

  it("renders English chrome, EN entry texts, and DE fallback when app language is EN", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      app.version = "0.8.90";
      localStorage.setItem(GESEHEN_KEY, "0.8.89");
      await zeige({
        daten: {
          "0.8.90": [
            {
              id: "feat-en",
              titel: "Deutscher Titel",
              titel_en: "English Title",
              kurz: "Kurz DE",
              kurz_en: "Short EN",
              satz: "Deutscher Satz.",
              satz_en: "English sentence.",
              probier: "Probier DE",
              probier_en: "Try EN",
              ziel: "tutor",
              art: "feature",
            },
            {
              id: "bug-fallback",
              titel: "Nur DE Bugfix",
              satz: "Fallback-Text.",
              art: "bug",
            },
          ],
        },
      });
      const dialog = document.body.querySelector('[role="dialog"]')!;
      expect(dialog.querySelector(".neu-popup-titel")?.textContent).toBe("New in v0.8.90");
      expect(dialog.querySelector('[data-testid="neu-popup-schliessen"]')?.textContent).toBe("× Close");
      expect(dialog.textContent).toContain("English Title");
      expect(dialog.textContent).toContain("English sentence.");
      expect(dialog.textContent).toContain("Try it");
      expect(dialog.textContent).toContain("Bug fixes & improvements");
      expect(dialog.textContent).toContain("Nur DE Bugfix");
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });

  it("opens all releases newest first on manual request and keeps seen version on close", async () => {
    app.version = "0.8.53";
    localStorage.setItem(GESEHEN_KEY, "0.8.53");
    await zeige({ daten: SPRUNG_DATEN });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => fordereNeuPopupAn());
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.querySelector(".neu-popup-titel")?.textContent).toBe("Neu in v0.8.50 – v0.8.52");

    const featureIds = [...document.body.querySelectorAll('[data-testid="neu-popup-features"] [role="tab"]')].map(
      (el) => el.getAttribute("data-id"),
    );
    expect(featureIds).toEqual(["feat-0852", "dup-id", "feat-0851", "alt-0850"]);
    const bugIds = [...document.body.querySelectorAll('[data-testid="neu-popup-bugs"] li')].map((el) =>
      el.getAttribute("data-id"),
    );
    expect(bugIds).toEqual(["bug-0852", "bug-0851"]);
    expect(document.body.querySelector('[data-testid="neu-popup-version-alt-0850"]')?.textContent).toBe("v0.8.50");

    await act(async () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="neu-popup-schliessen"]')!.click(),
    );
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.53");
  });

  it("preserves pending update markers when closing a manually opened popup", async () => {
    app.version = "0.8.53";
    localStorage.setItem(GESEHEN_KEY, "0.8.50");
    localStorage.setItem(VOR_UPDATE_KEY, "0.8.51");
    await zeige({ daten: SPRUNG_DATEN });

    await act(async () => fordereNeuPopupAn());
    expect(document.body.querySelector(".neu-popup-titel")?.textContent).toBe("Neu in v0.8.50 – v0.8.52");

    await act(async () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="neu-popup-schliessen"]')!.click(),
    );
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.50");
    expect(localStorage.getItem(VOR_UPDATE_KEY)).toBe("0.8.51");
    // The pending automatic update popup stays active until dismissed itself.
    expect(document.body.querySelector(".neu-popup-titel")?.textContent).toBe("Neu in v0.8.51 – v0.8.52");
  });

  it("switches numbered feature tabs via click and keyboard (ArrowDown, ArrowUp, Home, End)", async () => {
    app.version = "0.8.53";
    localStorage.setItem(GESEHEN_KEY, "0.8.50");
    await zeige({ daten: SPRUNG_DATEN });

    const tablist = document.body.querySelector<HTMLElement>('[role="tablist"]')!;
    const tabs = [...tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((t) => t.querySelector(".neu-popup-tab-nr")?.textContent)).toEqual(["01", "02", "03"]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(document.body.querySelector('[role="tabpanel"]')?.getAttribute("data-id")).toBe("feat-0852");

    // Click tab 02
    await act(async () => tabs[1].click());
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(document.body.querySelector('[role="tabpanel"]')?.getAttribute("data-id")).toBe("dup-id");

    // ArrowDown -> tab 03
    await act(async () => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(tabs[2].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[2]);
    expect(document.body.querySelector('[role="tabpanel"]')?.getAttribute("data-id")).toBe("feat-0851");

    // ArrowDown wraps -> tab 01
    await act(async () => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[0]);

    // ArrowUp wraps -> tab 03
    await act(async () => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    });
    expect(tabs[2].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[2]);

    // Home -> tab 01, End -> tab 03
    await act(async () => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }));
    });
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[0]);

    await act(async () => {
      tablist.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    });
    expect(tabs[2].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[2]);
  });

  it("renders themed fallback SVG for legacy entries without grafik/medien and handles bug-only releases", async () => {
    const legacyDaten: Readonly<Record<string, readonly Neuigkeit[]>> = {
      "0.8.47": [
        {
          id: "legacy-ohne-grafik",
          titel: "Altes Feature ohne Grafik",
          satz: "Kein art-, kurz-, grafik- oder medien-Feld gesetzt.",
        },
      ],
    };
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige({ daten: legacyDaten });

    const buehne = document.body.querySelector('[data-testid="neu-popup-buehne"]');
    expect(buehne?.querySelector('svg[data-grafik="allgemein"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="neu-popup-bugs"]')).toBeNull();

    // Every button inside NeuPopup exposes both aria-label and title.
    const buttons = [...document.body.querySelectorAll<HTMLButtonElement>(".neu-popup button")];
    expect(buttons.length).toBeGreaterThan(0);
    for (const btn of buttons) {
      expect(btn.getAttribute("aria-label")?.trim().length).toBeGreaterThan(0);
      expect(btn.getAttribute("title")?.trim().length).toBeGreaterThan(0);
    }

    // Bug-only release omits empty feature showcase and renders bugfix list.
    const nurBugs: Readonly<Record<string, readonly Neuigkeit[]>> = {
      "0.8.47": [
        { id: "bug-a", titel: "Fehler A behoben", satz: "Kurz erklärt.", art: "bug" },
        { id: "bug-b", titel: "Fehler B behoben", satz: "Auch behoben.", art: "bug" },
      ],
    };
    await zeige({ daten: nurBugs });
    expect(document.body.querySelector('[data-testid="neu-popup-features"]')).toBeNull();
    expect(document.body.querySelectorAll('[data-testid="neu-popup-bugs"] li')).toHaveLength(2);
  });

  it("keeps .neu-popup clear of the floating feedback button at 800x720, 1280x720 and 1920x1080 (#2834)", () => {
    const dialogRegel = regelBlock(neuCss, ".neu-popup");
    const widthExpr = /(?:^|\n)\s*width:\s*([^;]+);/.exec(dialogRegel)?.[1]?.trim();
    const maxWidthExpr = /(?:^|\n)\s*max-width:\s*([^;]+);/.exec(dialogRegel)?.[1]?.trim();
    expect(widthExpr).toBeTruthy();
    expect(maxWidthExpr).toBe(widthExpr);

    const rootBlock = regelBlock(tokensCss, ":root");
    const kompaktBlock = regelBlock(tokensCss, ':root[data-dichte="kompakt"]');
    const normalTokens = {
      "--s2": tokenPx(rootBlock, "--s2"),
      "--s4": tokenPx(rootBlock, "--s4"),
      "--knopf-h": tokenPx(rootBlock, "--knopf-h"),
    };
    const kompaktTokens = {
      "--s2": tokenPx(kompaktBlock, "--s2"),
      "--s4": tokenPx(kompaktBlock, "--s4"),
      "--knopf-h": tokenPx(kompaktBlock, "--knopf-h"),
    };

    for (const [dichte, tokens] of [
      ["normal", normalTokens],
      ["kompakt", kompaktTokens],
    ] as const) {
      for (const vw of [800, 1280, 1920]) {
        const breite = berechneCssPx(widthExpr!, vw, tokens);
        const dialogRechts = (vw + breite) / 2;
        const feedbackLinks = vw - tokens["--s4"] - tokens["--knopf-h"];
        expect(
          dialogRechts,
          `${dichte} @ ${vw}px: Dialog rechts (${dialogRechts}) überlappt Feedback-Symbol links (${feedbackLinks})`,
        ).toBeLessThanOrEqual(feedbackLinks - tokens["--s2"]);

        if (vw >= 1280) {
          expect(breite, `${dichte} @ ${vw}px sollte volle Breite behalten`).toBe(860);
        }
      }
    }
  });
});
