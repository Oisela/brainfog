// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STANDARD, wendeDarstellungAn } from "../einstellungen/darstellung";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, type FeedbackAnfrage } from "../feedback/anfrage";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { GESEHEN_KEY, medienUrl, sollPopupZeigen, teileNachArt } from "./logik";
import type { Neuigkeit } from "./neuigkeiten";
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

const app = vi.hoisted(() => ({ version: "0.8.47" as string | null }));
vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => {
    if (app.version === null) throw new Error("keine Version");
    return app.version;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("NeuPopup logik", () => {
  it("shows popup only on a real update when a prior version is known and has entries", () => {
    expect(sollPopupZeigen("0.8.48", null, DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.48", "0.8.47", DATEN)?.version).toBe("0.8.48");
    expect(sollPopupZeigen("0.8.48", "0.8.48", DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.47", null, DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.47", "0.8.46", DATEN)?.version).toBe("0.8.47");
    expect(sollPopupZeigen("0.8.47", "0.8.47", DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.46", "0.8.47", DATEN)).toBeNull();
    expect(sollPopupZeigen("0.8.99", "0.8.46", DATEN)).toBeNull();
    expect(sollPopupZeigen(null, null, DATEN)).toBeNull();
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

  async function zeige(props: { gesperrt?: boolean } = {}) {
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

  it("shows the update popup on first start after update with features separated from bugs", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();

    const dialog = box.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Neu in v0.8.47");

    const features = box.querySelector('[data-testid="neu-popup-features"]');
    const bugs = box.querySelector('[data-testid="neu-popup-bugs"]');
    expect(features?.textContent).toContain("Update-Vorschau");
    expect(features?.textContent).toContain("Animierte Demo");
    expect(features?.textContent).not.toContain("Fokus nach Dialog-Schließen");
    expect(bugs?.textContent).toContain("Fokus nach Dialog-Schließen");
    expect(bugs?.textContent).not.toContain("Update-Vorschau");

    // Static preview image renders inside feature card.
    const img = features?.querySelector('img[src="/neu/vorschau.png"]');
    expect(img).not.toBeNull();
  });

  it("does not show again on second start with the same version", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.47");
    await zeige();
    expect(box.querySelector('[role="dialog"]')).toBeNull();
  });

  it("suppresses the popup on fresh install without prior version and remembers it for the next update", async () => {
    await zeige();
    expect(box.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");

    // Simulate a subsequent update to 0.8.48.
    act(() => root.unmount());
    root = createRoot(box);
    app.version = "0.8.48";
    await zeige();
    const dialog = box.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("Neu in v0.8.48");
  });

  it("closes cleanly via Schließen button and stores the seen version", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();

    const knopf = box.querySelector<HTMLButtonElement>('[data-testid="neu-popup-schliessen"]')!;
    await act(async () => knopf.click());

    expect(box.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
  });

  it("closes cleanly via Escape and stores the seen version", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    await zeige();
    expect(box.querySelector('[role="dialog"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });

    expect(box.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
  });

  it("navigates on Probier das / Zeigen, closes the popup, and forwards Feedback", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    const anfragen: FeedbackAnfrage[] = [];
    const abbestellen = hoereFeedbackAnfragen((a) => anfragen.push(a));
    await zeige();

    const fb = box.querySelector<HTMLButtonElement>('button[aria-label="Feedback zu: Update-Vorschau"]')!;
    await act(async () => fb.click());
    expect(anfragen).toHaveLength(1);
    expect(anfragen[0].neuerung).toBe("feature-mit-art");

    const probier = box.querySelector<HTMLButtonElement>('button[aria-label="Probier das: Update-Vorschau"]')!;
    expect(probier.textContent).toBe("Probier das");
    await act(async () => probier.click());

    expect(geheZu).toHaveBeenCalledWith("einstellungen");
    expect(box.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBe("0.8.47");
    abbestellen();
  });

  it("respects Weniger Bewegung for GIF previews", async () => {
    localStorage.setItem(GESEHEN_KEY, "0.8.46");
    wendeDarstellungAn({ ...STANDARD, wenigerBewegung: true });
    await zeige();

    // Static PNG still shows, animated GIF is paused behind a button.
    expect(box.querySelector('img[src="/neu/vorschau.png"]')).not.toBeNull();
    expect(box.querySelector('img[src="/neu/demo.gif"]')).toBeNull();
    const platzhalter = box.querySelector<HTMLButtonElement>('[data-testid="neu-medien-platzhalter-feature-legacy-gif"]');
    expect(platzhalter).not.toBeNull();

    await act(async () => platzhalter!.click());
    expect(box.querySelector('img[src="/neu/demo.gif"]')).not.toBeNull();
  });

  it("does not overlay first-time onboarding while gesperrt is true", async () => {
    await zeige({ gesperrt: true });
    expect(box.querySelector('[role="dialog"]')).toBeNull();
    expect(localStorage.getItem(GESEHEN_KEY)).toBeNull();
  });
});
