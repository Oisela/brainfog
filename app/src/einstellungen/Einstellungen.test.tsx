// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Einstellungen, einstellungenSuche } from "../ansichten/Einstellungen";
import { leseKontext } from "../feedback/kontext";
import { VaultContext } from "../vault";
import type { FeedbackEintrag } from "./befehle";
import { BackupAnzeige, SyncAnzeige } from "./SeiteDaten";
import { FeedbackListe } from "../bau/SeiteFeedback";
import { LernzeitAnzeige } from "./SeiteLernen";
import { setzeAppSprache } from "./appSprache";
import { AKZENTE, GRUND_DUNKEL, GRUND_HELL, STANDARD, wendeDarstellungAn } from "./darstellung";
import { SEITE_KEY } from "./seiten";

const FEEDBACKS: FeedbackEintrag[] = [
  {
    id: "01JD0000000000000000000002",
    titel: "Abstände in der Seitenleiste",
    art: "aussehen",
    erstellt: "2026-10-30T09:15:00+01:00",
    ansicht: "einstellungen/darstellung",
    status: "in-arbeit",
    antwort: "Ist dran, kommt mit 0.5.",
    antwort_am: "2026-10-30",
  },
  {
    id: "01JD0000000000000000000001",
    titel: "Knopf zu hoch",
    art: "fehler",
    erstellt: "2026-10-28T10:00:00+01:00",
    ansicht: "lernen",
    status: "erledigt",
    antwort: "Behoben.",
    antwort_am: "2026-10-29",
  },
];

const ANTWORTEN: Record<string, unknown> = {
  feedback_liste: FEEDBACKS,
  tagesgrenze_lesen: 60,
  lernzeit_heute: { minuten: 35, grenze_min: 60, erreicht: false },
  faecher_uebersicht: { faecher: [], kaputt: [] },
  tutor_key_da: false,
  backup_status: {
    ordner: "C:/b",
    letztes: null,
    anzahl: 0,
    warnung: true,
    uncommitted: null,
  },
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string) => {
    if (befehl === "sync_status") throw "Git ist nicht installiert oder nicht im PATH.";
    if (befehl in ANTWORTEN) return ANTWORTEN[befehl];
    throw `unbekannter Befehl ${befehl}`;
  }),
}));
vi.mock("../update/VersionInfo", () => ({ default: () => <p>Version v0.0.0</p> }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const JETZT = new Date(2026, 9, 30, 15, 0);

describe("FeedbackListe", () => {
  it("shows open feedback with kind, date, status and answer; done ones in a closed archive", () => {
    const html = renderToString(<FeedbackListe liste={FEEDBACKS} jetzt={JETZT} />);
    const [offen, archiv] = html.split('<details class="feedback-archiv"');
    expect(offen).toContain("Abstände in der Seitenleiste");
    expect(offen).toContain("Aussehen");
    expect(offen).toContain("In Arbeit");
    expect(offen).toContain("heute 09:15");
    expect(offen).toContain("Ist dran, kommt mit 0.5.");
    expect(offen).toContain("Antwort der Leitung");
    expect(offen).not.toContain("Knopf zu hoch");
    expect(archiv).toContain("Knopf zu hoch");
    expect(archiv).toContain("Erledigt");
    expect(archiv).not.toMatch(/^[^>]*\bopen\b/);
  });

  it("says when everything is done and when there is nothing yet", () => {
    const fertig = renderToString(<FeedbackListe liste={[FEEDBACKS[1]]} jetzt={JETZT} />);
    expect(fertig).toContain("Alles abgehakt");
    expect(renderToString(<FeedbackListe liste={[]} jetzt={JETZT} />)).toContain("Noch keine Feedbacks");
  });
});

describe("Anzeigen", () => {
  it("shows today's learning time quietly", () => {
    const html = renderToString(<LernzeitAnzeige l={{ minuten: 35, grenze_min: 60, erreicht: false }} />);
    expect(html).toContain("heute 35 von 60 min");
    expect(html).toContain('role="meter"');
    expect(html).not.toContain("Obergrenze erreicht");
    const ohne = renderToString(<LernzeitAnzeige l={{ minuten: 5, grenze_min: null, erreicht: false }} />);
    expect(ohne).not.toContain("meter");
  });

  it("explains backup and sync state", () => {
    const b = renderToString(
      <BackupAnzeige s={{ ordner: "C:/b", letztes: null, anzahl: 0, warnung: true, uncommitted: 2 }} jetzt={JETZT} />,
    );
    expect(b).toContain("Noch kein Backup");
    expect(b).toContain("status-hilfe");
    expect(b).toContain("C:/b");
    const s = renderToString(<SyncAnzeige s={{ git: false, remote: false, status: null, konflikte: [] }} />);
    expect(s).toContain("kein Git-Repository");
  });
});

describe("Einstellungen als Seiten", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    history.replaceState(null, "", "/");
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  async function zeige() {
    await act(async () => {
      root.render(
        <VaultContext.Provider
          value={{ vault: { root: "C:/vault", id: "v", schema: 1, device: "pc", devices: [], stats: {} }, wechsle: () => {}, fehler: null }}
        >
          <Einstellungen />
        </VaultContext.Provider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  const reiter = () => [...ziel.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const gewaehlt = () => reiter().find((r) => r.getAttribute("aria-selected") === "true")?.textContent;

  it("opens the first page, remembers the chosen one in storage and address", async () => {
    await zeige();
    expect(reiter().map((r) => r.textContent)).toEqual([
      "Darstellung",
      "Lernen & Schreiben",
      "Tutor & Stimme",
      "Tutor-Werkstatt",
      "Verbindungen & MCP",
      "Dateien & Daten",
      "Feedback",
      "Über & Updates",
    ]);
    expect(gewaehlt()).toBe("Darstellung");
    expect(ziel.textContent).toContain("Farbschema");
    expect(ziel.querySelector('[role="switch"]')).not.toBeNull();

    await act(async () => reiter()[5].click());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(gewaehlt()).toBe("Dateien & Daten");
    expect(localStorage.getItem(SEITE_KEY)).toBe("dateien");
    expect(location.hash).toBe("#einstellungen/dateien");
    expect(leseKontext().ansicht).toBe("einstellungen/dateien");
    expect(ziel.textContent).toContain("Git ist nicht installiert");
    expect(ziel.textContent).not.toContain("Farbschema");
  });

  it("offers one look: scheme, the switch „Weniger Bewegung“ (off by default) and the reading font (0.8.20, A1)", async () => {
    await zeige();
    const text = ziel.textContent!;
    expect(text).not.toContain("Farbwelt");
    expect(text).not.toContain("Lichtbank");
    const knoepfe = (gruppe: string) =>
      [...ziel.querySelectorAll(`[role="group"][aria-label="${gruppe}"] button`)].map((b) => b.textContent);
    expect(knoepfe("Farbschema")).toEqual(["System", "Hell", "Dunkel"]);
    expect(knoepfe("Textschrift")).toEqual(["Inter", "Atkinson", "Mit Serifen"]);

    const schalter = [...ziel.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((b) => b.textContent === "Weniger Bewegung")!;
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    await act(async () => schalter.click());
    expect(schalter.getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.anim).toBe("aus");
    expect(JSON.parse(localStorage.getItem("lern.darstellung")!).wenigerBewegung).toBe(true);
    await act(async () => schalter.click());
    expect(document.documentElement.dataset.anim).toBe("an");
  });

  it("starts on the page named in the address and is keyboard operable", async () => {
    history.replaceState(null, "", "/#einstellungen/lernen");
    await zeige();
    expect(gewaehlt()).toBe("Lernen & Schreiben");
    expect(ziel.textContent).toContain("heute 35 von 60 min");
    expect((ziel.querySelector("#tagesgrenze") as HTMLInputElement).value).toBe("60");
    // Only the chosen tab is in the tab order.
    expect(reiter().map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1, -1, -1, -1, -1]);

    const liste = ziel.querySelector('[role="tablist"]')!;
    await act(async () => {
      reiter()[1].focus();
      liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(gewaehlt()).toBe("Tutor & Stimme");
    expect(document.activeElement?.textContent).toBe("Tutor & Stimme");

    await act(async () => {
      liste.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }));
    });
    expect(gewaehlt()).toBe("Über & Updates");
    expect(ziel.querySelector('[data-testid="vault-pfad"]')?.textContent).toBe("C:/vault");
  });

  it("forgets the page in the address when the settings close", async () => {
    await zeige();
    expect(location.hash).toBe("#einstellungen/darstellung");
    act(() => root.unmount());
    root = createRoot(ziel);
    expect(location.hash).toBe("");
  });

  it("filters tabs when searching in the settings index while keeping the chosen page", async () => {
    await zeige();
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;
    expect(suche).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(suche, "Daten");
      suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    });
    // "Darstellung" bleibt als gewählte Seite, "Dateien & Daten" als Suchtreffer
    expect(reiter().map((r) => r.textContent)).toEqual(["Darstellung", "Dateien & Daten"]);
  });

  it("keeps tabIndex 0 and aria-selected on the active page even when search filters others", async () => {
    await zeige();
    expect(gewaehlt()).toBe("Darstellung");
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(suche, "Daten");
      suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    });

    const sichtbare = reiter();
    expect(sichtbare.map((r) => r.textContent)).toEqual(["Darstellung", "Dateien & Daten"]);
    expect(sichtbare[0].tabIndex).toBe(0);
    expect(sichtbare[0].getAttribute("aria-selected")).toBe("true");
  });

  it("cycles arrow keys only through visible filtered tabs without opening hidden ones", async () => {
    await zeige();
    expect(gewaehlt()).toBe("Darstellung");
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;

    // Filter to "Vault" which matches only "Dateien & Daten" and "Über & Updates"
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(suche, "Vault");
      suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    });

    const sichtbare = reiter();
    // "Darstellung" bleibt als gewählte Seite sichtbar neben den Treffern
    expect(sichtbare.map((r) => r.textContent)).toEqual(["Darstellung", "Dateien & Daten", "Über & Updates"]);
    expect(sichtbare[0].tabIndex).toBe(0);

    const liste = ziel.querySelector('[role="tablist"]')!;
    await act(async () => {
      sichtbare[0].focus();
      liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(gewaehlt()).toBe("Dateien & Daten");
    expect(document.activeElement?.textContent).toBe("Dateien & Daten");

    await act(async () => {
      liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(gewaehlt()).toBe("Über & Updates");
    expect(document.activeElement?.textContent).toBe("Über & Updates");

    await act(async () => {
      liste.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    expect(gewaehlt()).toBe("Dateien & Daten");
    expect(document.activeElement?.textContent).toBe("Dateien & Daten");
  });

  it("keeps the chosen page in seiten when filtered out by search, keeping aria-selected and aria-labelledby valid", async () => {
    await zeige();
    expect(gewaehlt()).toBe("Darstellung");
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;

    // Filter auf "Stimme", was nur "Tutor & Stimme" trifft
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(suche, "Stimme");
      suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    });

    const sichtbare = reiter();
    expect(sichtbare.map((r) => r.textContent)).toEqual(["Darstellung", "Tutor & Stimme"]);

    // Genau ein Reiter hat aria-selected="true"
    const ausgewaehlt = sichtbare.find((r) => r.getAttribute("aria-selected") === "true");
    expect(ausgewaehlt?.id).toBe("tab-darstellung");

    // Das Tabpanel verweist auf die vorhandene Reiter-ID
    const panel = ziel.querySelector("#einstellungen-seite")!;
    expect(panel.getAttribute("aria-labelledby")).toBe("tab-darstellung");
    expect(ziel.querySelector("#tab-darstellung")).toBe(ausgewaehlt);
  });

  it("shows hint 'Keine Treffer' when search matches nothing", async () => {
    await zeige();
    expect(ziel.textContent).not.toContain("Keine Treffer");
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(suche, "UnbekannterBegriff123");
      suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    });

    expect(ziel.textContent).toContain("Keine Treffer");
    const status = ziel.querySelector('[role="status"]');
    expect(status?.textContent).toBe("Keine Treffer");
    // Keine Treffer zeigt links keine nicht-treffende Seite mehr (#1701)
    expect(reiter()).toEqual([]);
    const panel = ziel.querySelector("#einstellungen-seite")!;
    expect(panel.getAttribute("aria-labelledby")).toBeNull();
    expect(panel.getAttribute("aria-label")).toBe("Darstellung");

    // Suche leeren entfernt Hinweis wieder und zeigt gewählte Seite
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(suche, "");
      suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    });
    expect(ziel.textContent).not.toContain("Keine Treffer");
    expect(gewaehlt()).toBe("Darstellung");
  });

  it("does not render the vault states list on page 'Über & Updates'", async () => {
    history.replaceState(null, "", "/#einstellungen/ueber");
    await zeige();
    expect(gewaehlt()).toBe("Über & Updates");
    expect(ziel.querySelector(".ub-liste")).toBeNull();
    expect(ziel.textContent).toContain("Zu den Vault-Ständen unter Dateien & Daten …");
  });

  it("scrolls to #e-update and focuses it when clicking the link button on 'Über & Updates'", async () => {
    history.replaceState(null, "", "/#einstellungen/ueber");
    await zeige();
    expect(gewaehlt()).toBe("Über & Updates");

    const knopf = [...ziel.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.includes("Zu den Vault-Ständen unter Dateien & Daten"),
    );
    expect(knopf).toBeDefined();

    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});

    try {
      await act(async () => {
        knopf?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      expect(gewaehlt()).toBe("Dateien & Daten");
      const updateSection = ziel.querySelector("#e-update");
      expect(updateSection).not.toBeNull();
      expect(document.activeElement).toBe(updateSection);
      expect(scrollSpy).toHaveBeenCalled();

      // When sections above #e-update expand asynchronously later, #e-update is re-scrolled into view (#1712).
      const vorher = scrollSpy.mock.calls.length;
      const spalten = ziel.querySelector(".einstellungen-spalten")!;
      await act(async () => {
        const spacer = document.createElement("div");
        spacer.textContent = "Asynchron geladene Vault-Liste";
        spalten.insertBefore(spacer, spalten.firstChild);
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(scrollSpy.mock.calls.length).toBeGreaterThan(vorher);

      // User scrolling cancels automatic adjustment immediately.
      const vorRad = scrollSpy.mock.calls.length;
      await act(async () => {
        window.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
        const spacer2 = document.createElement("div");
        spacer2.textContent = "Weitere Änderung";
        spalten.insertBefore(spacer2, spalten.firstChild);
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(scrollSpy.mock.calls.length).toBe(vorRad);
    } finally {
      scrollSpy.mockRestore();
    }
  });

  it("does not render the removed fake v0.9.0 Update-Pop-up-Vorschau under Einstellungen › Über (#2735)", async () => {
    history.replaceState(null, "", "/#einstellungen/ueber");
    await zeige();
    expect(gewaehlt()).toBe("Über & Updates");
    expect(ziel.querySelector(".upv-banner")).toBeNull();
    expect(ziel.textContent).not.toContain("Update-Pop-up-Vorschau");
    expect(ziel.textContent).not.toContain("Version 0.9.0");
  });

  it("labels the search input with a label element without duplicate aria-label", async () => {
    await zeige();
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;
    expect(suche).not.toBeNull();
    expect(suche.getAttribute("aria-label")).toBeNull();
    const label = ziel.querySelector('label[for="esuche"]');
    expect(label?.textContent).toContain("Einstellungen durchsuchen");
  });

  it("shows the default model and effort section on Einstellungen › Tutor & Stimme (0.8.22, VB1)", async () => {
    history.replaceState(null, "", "/#einstellungen/tutor");
    await zeige();
    expect(gewaehlt()).toBe("Tutor & Stimme");
    expect(ziel.querySelector('[data-testid="tutor-modelle"]')).not.toBeNull();
  });

  it("uses aufAkzent contrast for the custom accent preview button in both Hell and Dunkel modes (#1737)", async () => {
    await zeige();
    expect(gewaehlt()).toBe("Darstellung");

    const farbwahl = () => ziel.querySelector<HTMLInputElement>('input[type="color"][aria-label="Eigene Akzentfarbe"]')!;
    const vorschauKnopf = () => ziel.querySelector<HTMLElement>(".farben-vorschau-knopf")!;
    const setzeFarbe = async (hex: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(farbwahl(), hex);
        farbwahl().dispatchEvent(new Event("input", { bubbles: true }));
        farbwahl().dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    const waehleBearbeiteModus = async (modus: "Hell" | "Dunkel") => {
      const btn = [...ziel.querySelectorAll<HTMLButtonElement>('[aria-label="Modus für Farben"] button')].find(
        (b) => b.textContent?.trim() === modus,
      )!;
      await act(async () => {
        btn.click();
      });
    };

    try {
      // Hell: zu helles Gelb wird für Lesbarkeit abgedunkelt (→ weiße Schrift + Hinweis), dunkles Blau bleibt (#ffffff)
      await waehleBearbeiteModus("Hell");
      await setzeFarbe("#ffee00");
      expect(vorschauKnopf().style.color).toBe("#ffffff");
      expect(ziel.querySelector(".farben-vorschau")?.textContent).toContain("für Lesbarkeit angepasst");
      await setzeFarbe("#102a5c");
      expect(vorschauKnopf().style.color).toBe("#ffffff");
      expect(ziel.querySelector(".farben-vorschau")?.textContent).not.toContain("für Lesbarkeit angepasst");

      // Dunkel: zu dunkles Blau wird für Lesbarkeit aufgehellt (→ dunkle Schrift + Hinweis), Gelb bleibt (#16181a)
      await waehleBearbeiteModus("Dunkel");
      await setzeFarbe("#102a5c");
      expect(vorschauKnopf().style.color).toBe("#16181a");
      expect(ziel.querySelector(".farben-vorschau")?.textContent).toContain("für Lesbarkeit angepasst");
      await setzeFarbe("#ffee00");
      expect(vorschauKnopf().style.color).toBe("#16181a");
      expect(ziel.querySelector(".farben-vorschau")?.textContent).not.toContain("für Lesbarkeit angepasst");
    } finally {
      // Zustand zurücksetzen, damit Folgetests Standard-Darstellung behalten
      await waehleBearbeiteModus("Hell");
      await act(async () => {
        ziel.querySelector<HTMLButtonElement>('button[aria-label="Salbei"]')?.click();
      });
      await waehleBearbeiteModus("Dunkel");
      await act(async () => {
        ziel.querySelector<HTMLButtonElement>('button[aria-label="Salbei"]')?.click();
      });
    }
  });

  it("resets 'Gespeichert HH:MM' header status when switching tabs to read-only pages (#1709)", async () => {
    await zeige();
    expect(gewaehlt()).toBe("Darstellung");
    const kopf = () => ziel.querySelector<HTMLElement>('[data-testid="gespeichert-kopf"]')!;
    expect(kopf().textContent).toBe("Änderungen werden sofort gespeichert");

    // Einstellung ändern -> zeigt "Gespeichert HH:MM"
    const schalter = ziel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => {
      schalter.click();
    });
    expect(kopf().textContent).toMatch(/^Gespeichert \d{2}:\d{2}$/);

    // Wechsel auf Über & Updates -> setzt "Gespeichert HH:MM" zurück
    const ueberTab = reiter().find((r) => r.textContent === "Über & Updates")!;
    await act(async () => {
      ueberTab.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(gewaehlt()).toBe("Über & Updates");
    expect(kopf().textContent).toBe("Änderungen werden sofort gespeichert");
  });

  it("resets edit color mode and preview back to light defaults after Optik when resetting appearance (#1759)", async () => {
    await zeige();
    expect(gewaehlt()).toBe("Darstellung");

    const optik = [...ziel.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Farbthema"] button')].find(
      (b) => b.textContent?.includes("Optik"),
    )!;
    const modusKnoepfe = () => [...ziel.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Modus für Farben"] button')];
    const vorschau = () => ziel.querySelector<HTMLElement>(".farben-vorschau")!;

    await act(async () => optik.click());
    expect(document.documentElement.dataset.theme).toBe("dunkel");
    expect(modusKnoepfe().find((b) => b.textContent?.trim() === "Dunkel")?.getAttribute("aria-pressed")).toBe("true");
    expect(vorschau().textContent).toContain("Vorschau (Dunkel)");

    const reset = [...ziel.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      b.textContent?.includes("Darstellung zurücksetzen"),
    )!;
    await act(async () => reset.click());
    expect(document.documentElement.dataset.theme).toBe("hell");
    expect(modusKnoepfe().find((b) => b.textContent?.trim() === "Hell")?.getAttribute("aria-pressed")).toBe("true");
    expect(modusKnoepfe().find((b) => b.textContent?.trim() === "Dunkel")?.getAttribute("aria-pressed")).toBe("false");
    expect(vorschau().textContent).toContain("Vorschau (Hell)");
  });

  it("resets only reading sliders when clicking Standard inside #e-schrift (0.9, FL3A)", async () => {
    await zeige();
    const section = () => ziel.querySelector<HTMLElement>("#e-schrift")!;
    const setzeRegler = async (label: string, wert: string) => {
      const input = section().querySelector<HTMLInputElement>(`input[type="range"][aria-label="${label}"]`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, wert);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };
    const standardKnopf = () =>
      section().querySelector<HTMLButtonElement>('button[aria-label="Lese-Regler auf Standard zurücksetzen"]')!;
    try {
      expect(standardKnopf().disabled).toBe(true);
      await act(async () => {
        [...ziel.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Farbschema"] button')]
          .find((b) => b.textContent === "Dunkel")!
          .click();
        [...section().querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Textschrift"] button')]
          .find((b) => b.textContent === "Atkinson")!
          .click();
      });
      await setzeRegler("Schriftgröße", "22");
      await setzeRegler("Zeichen- und Wortabstand", "10");
      await setzeRegler("Zeilenbreite", "54");

      expect(standardKnopf().disabled).toBe(false);
      expect(document.documentElement.style.getPropertyValue("--lesetext")).toBe("22px");
      expect(document.documentElement.style.getPropertyValue("--lese-zeichenabstand")).toBe("0.10em");
      expect(document.documentElement.style.getPropertyValue("--lese-wortabstand")).toBe("0.20em");
      expect(document.documentElement.style.getPropertyValue("--zeile-max")).toBe("54ch");

      await act(async () => standardKnopf().click());
      expect(standardKnopf().disabled).toBe(true);
      expect(document.documentElement.dataset.theme).toBe("dunkel");
      expect(document.documentElement.dataset.schrift).toBe("atkinson");
      expect(document.documentElement.style.getPropertyValue("--lesetext")).toBe("16px");
      expect(document.documentElement.style.getPropertyValue("--lese-zeichenabstand")).toBe("normal");
      expect(document.documentElement.style.getPropertyValue("--lese-wortabstand")).toBe("normal");
      expect(document.documentElement.style.getPropertyValue("--zeile-max")).toBe("68ch");
      const gespeichert = JSON.parse(localStorage.getItem("lern.darstellung")!);
      expect(gespeichert.thema).toBe("dunkel");
      expect(gespeichert.schrift).toBe("atkinson");
      expect(gespeichert.lesetext).toBe(16);
      expect(gespeichert.leseabstand).toBe(0);
      expect(gespeichert.zeilenbreite).toBe(68);
    } finally {
      localStorage.clear();
      wendeDarstellungAn(STANDARD);
    }
  });
  it("shows hit count, clears via × button with focus return, and handles Esc stopPropagation only when non-empty (Karte 2806)", async () => {
    await zeige();
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;
    const setze = async (wert: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(suche, wert);
        suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
      });
    };

    // Empty input: no clear button, no hit counter, Esc propagates.
    expect(ziel.querySelector(".einstellungen-suche-leeren")).toBeNull();
    expect(ziel.querySelector(".einstellungen-suche-status")).toBeNull();
    let parentEsc = 0;
    const onParentKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") parentEsc++;
    };
    window.addEventListener("keydown", onParentKey);
    try {
      await act(async () => {
        suche.focus();
        suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(parentEsc).toBe(1);

      // Single match ("OpenRouter") -> "1 Abschnitt" and × button clears + restores focus.
      await setze("OpenRouter");
      expect(ziel.querySelector(".einstellungen-suche-status")?.textContent).toBe("1 Abschnitt");
      expect(reiter().map((r) => r.textContent)).toEqual(["Darstellung", "Verbindungen & MCP"]);
      const leeren = ziel.querySelector<HTMLButtonElement>(".einstellungen-suche-leeren");
      expect(leeren).not.toBeNull();
      expect(leeren?.getAttribute("aria-label")).toBe("Suche leeren");
      await act(async () => {
        leeren?.click();
      });
      expect(suche.value).toBe("");
      expect(document.activeElement).toBe(suche);
      expect(reiter()).toHaveLength(8);
      expect(ziel.querySelector(".einstellungen-suche-status")).toBeNull();

      // Multiple matches ("Vault") -> "2 Abschnitte", Esc clears and stops propagation.
      await setze("Vault");
      expect(ziel.querySelector(".einstellungen-suche-status")?.textContent).toBe("2 Abschnitte");
      await act(async () => {
        suche.focus();
        suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(suche.value).toBe("");
      expect(parentEsc).toBe(1);
      expect(reiter()).toHaveLength(8);
    } finally {
      window.removeEventListener("keydown", onParentKey);
    }
  });

  it("keeps Escape from native window listeners while clearing the search, and leaves it to a running IME (Karte 2885)", async () => {
    await zeige();
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;
    const setze = (wert: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(suche, wert);
        suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
      });
    const esc = async (ime: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...ime });
      await act(async () => void suche.dispatchEvent(e));
      return e;
    };
    const fenster = vi.fn();
    window.addEventListener("keydown", fenster);
    try {
      await setze("Vault");
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        expect((await esc(ime)).defaultPrevented).toBe(false);
        expect(suche.value).toBe("Vault");
      }
      expect(fenster).not.toHaveBeenCalled();
      // Other keys of the composition still travel on.
      await esc({ key: "Enter", isComposing: true });
      expect(fenster).toHaveBeenCalledTimes(1);
      fenster.mockClear();

      expect((await esc()).defaultPrevented).toBe(true);
      expect(suche.value).toBe("");
      expect(fenster).not.toHaveBeenCalled();

      expect((await esc()).defaultPrevented).toBe(false);
      expect(fenster).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", fenster);
    }
  });

  it("shows empty state with query hint and 'Suche leeren' button that restores focus (Karte 2806)", async () => {
    await zeige();
    const suche = ziel.querySelector("#esuche") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(suche, "Quantenbanane");
      suche.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    });

    const leer = ziel.querySelector(".einstellungen-suche-leer");
    expect(leer).not.toBeNull();
    expect(leer?.textContent).toContain("Keine Einstellung für „Quantenbanane“.");
    const resetBtn = leer?.querySelector<HTMLButtonElement>("button");
    expect(resetBtn?.textContent).toBe("Suche leeren");

    await act(async () => {
      resetBtn?.click();
    });
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(ziel.querySelector(".einstellungen-suche-leer")).toBeNull();
    expect(reiter()).toHaveLength(8);
  });

  it("exposes language-independent data-testid selectors in Darstellung for both DE and EN (Karte 3241)", async () => {
    try {
      await zeige();
      for (const sprache of ["de", "en"] as const) {
        await act(async () => {
          setzeAppSprache(sprache);
        });
        const btn = (id: string) => ziel.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);

        expect(btn("darstellung-sprache-de")).not.toBeNull();
        expect(btn("darstellung-sprache-en")).not.toBeNull();
        expect(btn(`darstellung-sprache-${sprache}`)?.getAttribute("aria-pressed")).toBe("true");

        for (const id of [
          "darstellung-thema-system",
          "darstellung-thema-hell",
          "darstellung-thema-dunkel",
          "darstellung-standard",
          "darstellung-optik",
          "darstellung-modus-hell",
          "darstellung-modus-dunkel",
          "darstellung-dichte-normal",
          "darstellung-dichte-kompakt",
        ]) {
          expect(btn(id), `missing ${id} in ${sprache}`).not.toBeNull();
        }
        expect(btn("darstellung-thema-dunkel")?.textContent).toBe(sprache === "en" ? "Dark" : "Dunkel");
        expect(btn("darstellung-dichte-kompakt")?.textContent).toBe(sprache === "en" ? "Compact" : "Kompakt");

        // Light background buttons and all accent buttons
        await act(async () => {
          btn("darstellung-modus-hell")!.click();
        });
        for (const g of GRUND_HELL) {
          expect(btn(`darstellung-grund-${g.id}`), `missing hell ground ${g.id} in ${sprache}`).not.toBeNull();
        }
        for (const a of AKZENTE) {
          expect(btn(`darstellung-akzent-${a.id}`), `missing accent ${a.id} in ${sprache}`).not.toBeNull();
        }

        // Dark background buttons after switching edit mode via data-testid
        await act(async () => {
          btn("darstellung-modus-dunkel")!.click();
        });
        for (const g of GRUND_DUNKEL) {
          expect(btn(`darstellung-grund-${g.id}`), `missing dunkel ground ${g.id} in ${sprache}`).not.toBeNull();
        }
      }
    } finally {
      await act(async () => {
        setzeAppSprache("de");
      });
      localStorage.clear();
      wendeDarstellungAn(STANDARD);
    }
  });
});

describe("einstellungenSuche", () => {
  it.each<[string, string[]]>([
    ["Gemini", ["tutor", "verbindungen"]],
    ["gemini", ["tutor", "verbindungen"]],
    ["OpenRouter", ["verbindungen"]],
    ["openrouter", ["verbindungen"]],
    ["Sync", ["dateien"]],
    ["Stimme", ["tutor"]],
    ["Update", ["ueber"]],
    ["Gefahrenzone", ["dateien"]],
    ["Transcribe", ["tutor"]],
    ["Whisper", ["tutor"]],
    ["Fachbegriffe", ["tutor"]],
    ["Custom Vocabulary", ["tutor"]],
    ["ElevenLabs", ["tutor", "verbindungen"]],
    ["Diktat", ["tutor"]],
    ["Sprache", ["darstellung", "tutor"]],
    ["Live", ["tutor", "werkstatt"]],
    ["API", ["verbindungen"]],
    ["MCP", ["verbindungen"]],
    ["Abo", ["verbindungen"]],
  ])("finds expected settings pages for %s", (begriff, erwartet) => {
    const { treffer, seiten } = einstellungenSuche("darstellung", begriff, "de");
    const ids = treffer.map((s) => s.id);
    for (const id of erwartet) {
      expect(ids).toContain(id);
    }
    expect(seiten.length).toBeGreaterThan(0);
  });

  it("matches keywords case-insensitively in English UI too", () => {
    expect(einstellungenSuche("darstellung", "  WHISPER ", "en").treffer.map((s) => s.id)).toContain("tutor");
    expect(einstellungenSuche("darstellung", "gemini", "en").treffer.map((s) => s.id)).toEqual(
      expect.arrayContaining(["tutor", "verbindungen"]),
    );
    expect(einstellungenSuche("darstellung", "abo", "en").treffer.map((s) => s.id)).toContain("verbindungen");
  });

  it("still returns no hits for unknown search terms", () => {
    const res = einstellungenSuche("darstellung", "UnbekannterBegriff123", "de");
    expect(res.treffer).toEqual([]);
    expect(res.seiten).toEqual([]);
  });
});
