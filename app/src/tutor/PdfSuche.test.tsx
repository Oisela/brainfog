// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pdfLeiste } from "../brett/pdf-leiste";
import type { Datei } from "../../../typen/Datei";
import type { DateiVault } from "../../../typen/DateiVault";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { PdfLeiste } from "./PdfLeiste";
import { DateiBaum, waehleDateien, type SuchDatei } from "./DateiBaum";
import { PdfNotiz, PdfSuche } from "./PdfSuche";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
}));

vi.mock("../ansichten/PdfFenster", () => ({
  PdfFenster: ({ datei, seite, kopf }: { datei: string; seite: number; kopf?: React.ReactNode }) => (
    <>
      <p data-testid="pdf">{datei} S. {seite}</p>
      {kopf}
    </>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const eintrag = (vault: string, pfad: string, cortex: string | null, da = true): SuchDatei => ({
  vault,
  datei: { kennung: `K:${pfad}`, pfad, art: null, cortex, herkunft: null, da },
});

const QM = "10-Quantenmechanik";
const T3 = "09-Theoretische Physik III";

const BEISPIELE: SuchDatei[] = [
  eintrag("V1", `${QM}/Skriptum/Näherungsverfahren.pdf`, QM),
  eintrag("V1", `${T3}/Skriptum/Elektrostatik.pdf`, T3),
  eintrag("V1", `${T3}/Notizen/Gaußsches Gesetz.md`, T3),
  eintrag("V1", `${T3}/Notizen/Entwurf.MD`, T3),
  eintrag("V1", `${T3}/Übungen/Blatt 1.PDF`, T3),
  eintrag("V1", `${T3}/Bilder/Feld.png`, T3),
  eintrag("V1", `${T3}/Skriptum/Kommt noch.pdf`, T3, false),
  eintrag("V2", `${QM}/Notizen/Störung.md`, QM),
];

function tippe(feld: HTMLInputElement, wert: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(feld, wert);
  feld.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("waehleDateien (0.7, I3)", () => {
  it("keeps the present PDFs and notes of the own cortex (or all of them) when the search is empty", () => {
    const eigene = [`${T3}/Skriptum/Elektrostatik.pdf`, `${T3}/Notizen/Gaußsches Gesetz.md`, `${T3}/Notizen/Entwurf.MD`, `${T3}/Übungen/Blatt 1.PDF`];
    expect(waehleDateien(BEISPIELE, "", T3).map((e) => e.datei.pfad)).toEqual(eigene);
    // Without a cortex (or with one that has no files), everything readable, never pictures or da: false.
    const alle = BEISPIELE.filter((e) => e.datei.da && /\.(pdf|md)$/i.test(e.datei.pfad)).map((e) => e.datei.pfad);
    expect(alle).toHaveLength(6);
    expect(waehleDateien(BEISPIELE, "   ", null).map((e) => e.datei.pfad)).toEqual(alle);
    expect(waehleDateien(BEISPIELE, "", "Optik").map((e) => e.datei.pfad)).toEqual(alle);
  });

  it("counts a file not filed yet by its folder", () => {
    const neu = [eintrag("V1", "Optik/Neu.pdf", null), eintrag("V1", "Optika/Fremd.pdf", null), ...BEISPIELE];
    expect(waehleDateien(neu, "", "Optik").map((e) => e.datei.pfad)).toEqual(["Optik/Neu.pdf"]);
  });

  it("leaves out every other cortex when only this one is wanted", () => {
    expect(waehleDateien(BEISPIELE, "näherung", T3, true)).toEqual([]);
    expect(waehleDateien(BEISPIELE, "gauß", T3, true)).toHaveLength(1);
  });

  it("matches words in any order, case-insensitively with German umlauts, across .pdf and .md with da only", () => {
    expect(waehleDateien(BEISPIELE, "gesetz gauß", T3).map((e) => e.datei.pfad)).toEqual([
      `${T3}/Notizen/Gaußsches Gesetz.md`,
    ]);
    expect(waehleDateien(BEISPIELE, "NÄHERUNG", T3).map((e) => e.datei.pfad)).toEqual([
      `${QM}/Skriptum/Näherungsverfahren.pdf`,
    ]);
    // Non-pdf/non-md and da: false are excluded, case-insensitive extensions stay in.
    expect(waehleDateien(BEISPIELE, "theoretische", T3).map((e) => e.datei.pfad)).toEqual([
      `${T3}/Skriptum/Elektrostatik.pdf`,
      `${T3}/Notizen/Gaußsches Gesetz.md`,
      `${T3}/Notizen/Entwurf.MD`,
      `${T3}/Übungen/Blatt 1.PDF`,
    ]);
  });

  it("finds umlauts and ß typed plain or spelled out, and still what it found before", () => {
    const namen = ["Übung 1.pdf", "Größe und Einheit.md", "Wärmelehre.pdf", "Aktuelles.md"];
    const dateien = namen.map((n) => eintrag("V1", `Optik/${n}`, "Optik"));
    const finde = (suche: string) => waehleDateien(dateien, suche, "Optik").map((e) => e.datei.pfad.slice("Optik/".length));
    for (const s of ["Übung", "ubung", "uebung", "UEBUNG 1"]) expect(finde(s), s).toEqual(["Übung 1.pdf"]);
    for (const s of ["größe", "grosse", "groesse", "einheit groesse"]) expect(finde(s), s).toEqual(["Größe und Einheit.md"]);
    for (const s of ["warme", "waerme"]) expect(finde(s), s).toEqual(["Wärmelehre.pdf"]);
    expect(finde("ell")).toEqual(["Aktuelles.md"]);
    expect(finde(" ")).toEqual(namen);
    expect(finde("uebung groesse")).toEqual([]);
  });

  it("puts the own cortex first and caps results at 20", () => {
    const viele: SuchDatei[] = [
      ...Array.from({ length: 15 }, (_, i) => eintrag("V1", `Anderes/Treffer-${i}.pdf`, "Anderes")),
      ...Array.from({ length: 10 }, (_, i) => eintrag("V1", `${T3}/Treffer-${i}.md`, T3)),
    ];
    const ergebnis = waehleDateien(viele, "treffer", T3);
    expect(ergebnis).toHaveLength(20);
    expect(ergebnis.slice(0, 10).every((e) => e.datei.cortex === T3)).toBe(true);
    expect(ergebnis.slice(10).every((e) => e.datei.cortex === "Anderes")).toBe(true);
  });
});

describe("PdfSuche und PdfNotiz (0.7, I3)", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    pdfLeiste.leere();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
  });

  afterEach(() => {
    act(() => root?.unmount());
    ziel.remove();
  });

  const vaults = vi.fn<() => Promise<DateiVault[]>>(async () => [
    { id: "V1", name: "Drive", pfad: "/drive" },
    { id: "V2", name: "Sync", pfad: "/sync" },
    { id: "V3", name: "Cloud", pfad: null },
  ]);
  const baum = vi.fn(async (v: string) => ({
    dateien: BEISPIELE.filter((e) => e.vault === v).map((e) => e.datei),
  }));
  const whiteboards = vi.fn<() => Promise<Whiteboard[]>>(async () => [
    { id: "B1", titel: "Gauß und Coulomb", cortex: T3, zuletzt: "" },
  ]);

  const suchfeld = () => ziel.querySelector<HTMLInputElement>('input[type="search"]');
  const wahl = () => [...ziel.querySelectorAll<HTMLButtonElement>(".wb-pdf-wahl button")];

  it("focuses the search field on open, reads files only once, shows empty notice and opens first hit on Enter", async () => {
    vaults.mockClear();
    baum.mockClear();
    whiteboards.mockClear();
    const onWaehle = vi.fn();

    root = createRoot(ziel);
    await act(async () =>
      root.render(
        <PdfSuche brett="B1" gleich={false} onWaehle={onWaehle} vaults={vaults} baum={baum} whiteboards={whiteboards} />,
      ),
    );
    await act(() => vi.waitFor(() => expect(wahl().length).toBe(4)));

    const feld = suchfeld()!;
    expect(feld).not.toBeNull();
    expect(feld.getAttribute("aria-label")).toBe("PDF oder Notiz suchen");
    expect(feld.placeholder).toBe("PDF oder Notiz suchen");
    expect(document.activeElement).toBe(feld);

    // "Dieses Fach · Alle Dateien" is there from the start and stays while he types (WBB3).
    const umfang = (name: string) => [...ziel.querySelectorAll<HTMLButtonElement>(".wb-pdf-umfang button")].find((b) => b.textContent === name)!;
    expect(umfang("Dieses Fach").getAttribute("aria-pressed")).toBe("true");
    await act(async () => umfang("Alle Dateien").click());
    expect(wahl()).toHaveLength(6);
    await act(async () => umfang("Dieses Fach").click());
    await act(async () => tippe(feld, "näherung"));
    expect(ziel.textContent).toContain("Nichts gefunden.");
    await act(async () => umfang("Alle Dateien").click());
    expect(wahl().map((b) => b.textContent)).toEqual([`${QM}/Skriptum/Näherungsverfahren.pdf`]);

    await act(async () => tippe(feld, "gibt-es-nicht"));
    expect(wahl()).toEqual([]);
    expect(ziel.textContent).toContain("Nichts gefunden.");

    await act(async () => tippe(feld, "gauß"));
    expect(wahl().map((b) => b.textContent)).toEqual([`${T3}/Notizen/Gaußsches Gesetz.md`]);
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(onWaehle).toHaveBeenCalledTimes(1);
    expect(onWaehle.mock.calls[0][0]).toEqual(eintrag("V1", `${T3}/Notizen/Gaußsches Gesetz.md`, T3));

    // Files were read once per open, not on every keystroke.
    expect(vaults).toHaveBeenCalledTimes(1);
    expect(baum).toHaveBeenCalledTimes(2);
    expect(whiteboards).toHaveBeenCalledTimes(1);
  });

  it("opens a PDF hit via pdfLeiste.zeige with kennung, and shows a Markdown hit via textLesen without Tauri", async () => {
    const textLesen = vi.fn(async (vault: string, kennung: string) => `# ${vault}\n\nGeladen: ${kennung}`);
    const zeigeSpy = vi.spyOn(pdfLeiste, "zeige");

    pdfLeiste.oeffne();
    root = createRoot(ziel);
    await act(async () =>
      root.render(<PdfLeiste brett="B1" api={{ vaults, baum, whiteboards, textLesen }} />),
    );
    await act(() => vi.waitFor(() => expect(wahl().length).toBe(4)));

    // Search and choose a PDF from another cortex.
    await act(async () => tippe(suchfeld()!, "näherung"));
    await act(async () => wahl()[0].click());
    expect(zeigeSpy).toHaveBeenCalledWith(
      `${QM}/Skriptum/Näherungsverfahren.pdf`,
      1,
      "ich",
      undefined,
      { kennung: `K:${QM}/Skriptum/Näherungsverfahren.pdf`, cortex: QM },
    );

    // Open search again and choose a Markdown file from V2.
    await act(async () => {
      const knopf = [...ziel.querySelectorAll<HTMLButtonElement>(".wb-pdf button")].find(
        (b) => b.getAttribute("aria-label") === "Anderes PDF",
      )!;
      knopf.click();
    });
    await act(() => vi.waitFor(() => expect(suchfeld()).not.toBeNull()));
    await act(async () => tippe(suchfeld()!, "störung"));
    await act(async () => wahl()[0].click());

    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-pdf-md")?.textContent).toContain(`Geladen: K:${QM}/Notizen/Störung.md`)));
    expect(textLesen).toHaveBeenCalledWith("V2", `K:${QM}/Notizen/Störung.md`);
    expect(ziel.querySelector(".wb-pdf-name")?.textContent).toBe("Störung.md");
    zeigeSpy.mockRestore();
  });

  it("renders a read error in PdfNotiz as one sentence", async () => {
    const d: Datei = { kennung: "K:kaputt", pfad: "T3/Kaputt.md", art: null, cortex: T3, herkunft: null, da: true };
    const textLesen = vi.fn(async () => {
      throw new Error("ENOENT: missing");
    });
    root = createRoot(ziel);
    await act(async () => root.render(<PdfNotiz vault="V1" datei={d} textLesen={textLesen} />));
    await act(() => vi.waitFor(() => expect(ziel.querySelector('[role="alert"]')).not.toBeNull()));
    const meldung = ziel.querySelector('[role="alert"]')!.textContent!;
    expect(meldung).toMatch(/^[^.!?]+[.!?]$/);
  });

  it("strips YAML frontmatter when showing a note in PdfNotiz (0.7, Z4-A)", async () => {
    const d: Datei = { kennung: "K:notiz", pfad: "T3/Notiz.md", art: null, cortex: T3, herkunft: null, da: true };
    const textLesen = vi.fn(async () => "---\ntags:\n  - physik\nschema: 1\n---\n\n# Gaußsches Gesetz\n\nDer Fluss ist proportional zur Ladung.");
    root = createRoot(ziel);
    await act(async () => root.render(<PdfNotiz vault="V1" datei={d} textLesen={textLesen} />));
    await act(() => vi.waitFor(() => expect(ziel.querySelector(".wb-pdf-notiz")).not.toBeNull()));
    const inhalt = ziel.querySelector(".wb-pdf-notiz")!.textContent!;
    expect(inhalt).toContain("Gaußsches Gesetz");
    expect(inhalt).not.toContain("tags:");
    expect(inhalt).not.toContain("schema:");
  });

  it("marks the section of a title with umlauts, ß or digraphs", async () => {
    const d: Datei = { kennung: "K:sprung", pfad: "T3/Sprung.md", art: null, cortex: T3, herkunft: null, da: true };
    // "Umgebung" and "Messung" hold the ASCII rests "bung" and "sung" and stand first on purpose.
    const notiz = [
      "Umgebung und Messung",
      "## Übung",
      "## 3.2 Größe",
      "## Lösung",
      "## Waermeleitung",
      // Decomposed, as text copied out of a PDF often is.
      `## ${"Störung".normalize("NFD")}`,
    ].join("\n\n");
    const textLesen = async () => notiz;
    root = createRoot(ziel);
    const marken = async (abschnitt: string) => {
      await act(async () => root.render(<PdfNotiz vault="V1" datei={d} abschnitt={abschnitt} textLesen={textLesen} />));
      return [...ziel.querySelectorAll(".wb-notiz-marke")].map((n) => n.textContent?.normalize("NFC"));
    };
    for (const [abschnitt, ueberschrift] of [
      ["Übung", "Übung"],
      ["UEBUNG", "Übung"],
      ["Größe", "3.2 Größe"],
      ["3.2 Größe", "3.2 Größe"],
      ["Groesse", "3.2 Größe"],
      ["Lösung", "Lösung"],
      ["Loesung", "Lösung"],
      ["Wärmeleitung", "Waermeleitung"],
      ["Störung", "Störung"],
    ]) {
      expect(await marken(abschnitt), abschnitt).toEqual([ueberschrift]);
    }
    // Nothing to look for: the mark of the jump before goes, none takes its place.
    for (const leer of ["", "  ", "… – (?)", "3.2"]) expect(await marken(leer), leer).toEqual([]);
  });

  it.each([
    // The near miss stands first, the section that is meant after it.
    ["Kraft", "Kräfte im Überblick", "Kraft"],
    ["Kraft", "Kräfte im Überblick", "2.1 Kraft"],
    ["Zahlen", "Wir zählen Zustände", "Zahlen"],
    ["Freier Fall", "Ein freier Körper fällt", "Freier Fall"],
    ["Masse", "Maße und Einheiten", "2.1 Masse"],
    ["Zählen", "Zahlen", "2.1 Zählen"],
    ["Zaehlen", "Zahlen", "2.1 Zählen"],
    ["Oel", "Daraus folgt", "2.1 Öl"],
    ["Prüfen (lern pruefe)", "Lernen und Prüfen", "2.1 Prüfen (lern pruefe)"],
    ["Groesse der Kraft", "Der Betrag der Kraft", "2.1 Größe der Kraft"],
  ])("jumps to the section spelled like %s, not to %s before it", async (abschnitt, davor, gemeint) => {
    const d: Datei = { kennung: "K:nah", pfad: "T3/Nah.md", art: null, cortex: T3, herkunft: null, da: true };
    const textLesen = async () => `## ${davor}\n\n## ${gemeint}`;
    root = createRoot(ziel);
    await act(async () => root.render(<PdfNotiz vault="V1" datei={d} abschnitt={abschnitt} textLesen={textLesen} />));
    expect([...ziel.querySelectorAll(".wb-notiz-marke")].map((n) => n.textContent)).toEqual([gemeint]);
  });

  it("keeps folded folders over a new opening, but shows every hit of a search (3051)", async () => {
    const viele = Array.from({ length: 70 }, (_, i) => eintrag("V1", `Klapp${i % 2}/Datei ${i}.pdf`, null));
    const zeige = async () => {
      root = createRoot(ziel);
      await act(async () => root.render(<DateiBaum alle={viele} onWaehle={() => {}} />));
    };
    const ordner = () => [...ziel.querySelectorAll<HTMLDetailsElement>("details")];
    const klappe = (d: HTMLDetailsElement, auf: boolean) =>
      act(async () => {
        d.open = auf;
        d.dispatchEvent(new Event("toggle"));
      });
    await zeige();
    expect(ordner().map((d) => d.open)).toEqual([false, false]);
    await klappe(ordner()[1], true);
    act(() => root.unmount());
    await zeige();
    expect(ordner().map((d) => d.open)).toEqual([false, true]);
    await act(async () => tippe(ziel.querySelector<HTMLInputElement>(".wb-pdf-suche")!, "datei 2"));
    expect(ordner().every((d) => d.open)).toBe(true);
  });

  it("shows the list last read at once and refreshes it in the background (3051)", async () => {
    const vaults = async (): Promise<DateiVault[]> => [{ id: "V1", name: "V", pfad: "/v" }];
    const baum = vi.fn(async () => ({ dateien: BEISPIELE.map((e) => e.datei) }));
    const zeige = async () => {
      root = createRoot(ziel);
      await act(async () => root.render(<PdfSuche brett={null} gleich={false} onWaehle={() => {}} vaults={vaults} baum={baum} />));
    };
    await zeige();
    act(() => root.unmount());
    let fertig!: (b: { dateien: Datei[] }) => void;
    baum.mockImplementationOnce(() => new Promise((r) => (fertig = r)));
    await zeige();
    expect(ziel.textContent).toContain("Elektrostatik.pdf");
    await act(async () => fertig({ dateien: [eintrag("V1", "Neu/Frisch.pdf", null).datei] }));
    expect(ziel.textContent).toContain("Frisch.pdf");
    expect(ziel.textContent).not.toContain("Elektrostatik.pdf");
  });

  it("refreshes open picker and invalidates cache on DATEIEN_GEAENDERT for new .md files (#3030)", async () => {
    const vaults = async (): Promise<DateiVault[]> => [{ id: "V1", name: "V", pfad: "/v" }];
    let stand: Datei[] = [eintrag("V1", "T3/Elektrostatik.pdf", T3).datei];
    const baum = vi.fn(async () => ({ dateien: stand }));
    const onWaehle = vi.fn();
    root = createRoot(ziel);
    await act(async () => root.render(<PdfSuche brett={null} gleich={false} onWaehle={onWaehle} vaults={vaults} baum={baum} />));
    expect(ziel.textContent).toContain("Elektrostatik.pdf");
    expect(ziel.textContent).not.toContain("Kruze Meinung.md");

    // A new note is created while the picker is open; it appears at once without auto-opening the single PDF.
    stand = [...stand, eintrag("V1", "T3/Whiteboards/Kruze Meinung.md", null).datei];
    await act(async () => {
      window.dispatchEvent(new Event("lern:dateien-geaendert"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(ziel.textContent).toContain("Kruze Meinung.md");
    expect(onWaehle).not.toHaveBeenCalled();

    // Another note arrives while the picker is closed; reopening must not flash the stale cached list.
    act(() => root.unmount());
    stand = [...stand, eintrag("V1", "T3/Whiteboards/Noch eine.md", null).datei];
    window.dispatchEvent(new Event("lern:dateien-geaendert"));
    let fertig!: (b: { dateien: Datei[] }) => void;
    baum.mockImplementationOnce(() => new Promise((r) => (fertig = r)));
    root = createRoot(ziel);
    await act(async () => root.render(<PdfSuche brett={null} gleich={false} onWaehle={onWaehle} vaults={vaults} baum={baum} />));
    expect(ziel.textContent).not.toContain("Elektrostatik.pdf");
    await act(async () => fertig({ dateien: stand }));
    expect(ziel.textContent).toContain("Noch eine.md");
  });

  it("does not auto-select a single PDF when refreshing an open picker on DATEIEN_GEAENDERT (#3030)", async () => {
    const vaults = async (): Promise<DateiVault[]> => [{ id: "V1", name: "V", pfad: "/v" }];
    let stand: Datei[] = [eintrag("V1", "T3/Eins.pdf", T3).datei, eintrag("V1", "T3/Zwei.pdf", T3).datei];
    const baum = vi.fn(async () => ({ dateien: stand }));
    const onWaehle = vi.fn();
    root = createRoot(ziel);
    await act(async () => root.render(<PdfSuche brett={null} gleich onWaehle={onWaehle} vaults={vaults} baum={baum} />));
    expect(onWaehle).not.toHaveBeenCalled();

    stand = [eintrag("V1", "T3/Eins.pdf", T3).datei, eintrag("V1", "T3/Whiteboards/Kruze Meinung.md", null).datei];
    await act(async () => {
      window.dispatchEvent(new Event("lern:dateien-geaendert"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onWaehle).not.toHaveBeenCalled();
    expect(ziel.textContent).toContain("Kruze Meinung.md");
  });

  it("still auto-selects a single PDF when DATEIEN_GEAENDERT arrives during the first load", async () => {
    const vaults = async (): Promise<DateiVault[]> => [{ id: "V1", name: "V", pfad: "/v" }];
    const loeser: ((b: { dateien: Datei[] }) => void)[] = [];
    const baum = vi.fn(() => new Promise<{ dateien: Datei[] }>((r) => loeser.push(r)));
    const onWaehle = vi.fn();
    root = createRoot(ziel);
    await act(async () => root.render(<PdfSuche brett={null} gleich onWaehle={onWaehle} vaults={vaults} baum={baum} />));
    await act(() => vi.waitFor(() => expect(loeser).toHaveLength(1)));

    // Start-sync finishes before the first read resolves and fires DATEIEN_GEAENDERT.
    await act(async () => {
      window.dispatchEvent(new Event("lern:dateien-geaendert"));
    });
    await act(() => vi.waitFor(() => expect(loeser).toHaveLength(2)));
    const einzeln = [eintrag("V1", "T3/Eins.pdf", T3).datei];
    await act(async () => {
      loeser[0]({ dateien: einzeln });
      loeser[1]({ dateien: einzeln });
      await Promise.resolve();
    });
    expect(onWaehle).toHaveBeenCalledTimes(1);
    expect(onWaehle).toHaveBeenCalledWith(eintrag("V1", "T3/Eins.pdf", T3));
  });

  it("keeps the visible list when a background refresh on DATEIEN_GEAENDERT fails without cache", async () => {
    const vaults = async (): Promise<DateiVault[]> => [{ id: "V1", name: "V", pfad: "/v" }];
    const baum = vi.fn(async () => ({ dateien: [eintrag("V1", "T3/Ungecached.pdf", T3).datei] }));
    root = createRoot(ziel);
    await act(async () => root.render(<PdfSuche brett={null} gleich={false} onWaehle={() => {}} vaults={vaults} baum={baum} />));
    await act(() => vi.waitFor(() => expect(ziel.textContent).toContain("Ungecached.pdf")));

    baum.mockRejectedValueOnce(new Error("Lesefehler"));
    await act(async () => {
      window.dispatchEvent(new Event("lern:dateien-geaendert"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(ziel.textContent).toContain("Ungecached.pdf");
    expect(ziel.querySelector('[role="alert"]')).toBeNull();
  });

  it("clears DateiBaum search on Escape and stops propagation only while non-empty", async () => {
    const elternEsc = vi.fn();
    root = createRoot(ziel);
    await act(async () =>
      root.render(
        <div onKeyDown={(e) => e.key === "Escape" && elternEsc()}>
          <DateiBaum cortex={T3} alle={BEISPIELE} onWaehle={() => {}} />
        </div>,
      ),
    );
    await act(() => vi.waitFor(() => expect(ziel.querySelector<HTMLInputElement>(".wb-pdf-suche")).not.toBeNull()));
    const feld = ziel.querySelector<HTMLInputElement>(".wb-pdf-suche")!;

    await act(async () => tippe(feld, "elektro"));
    expect(feld.value).toBe("elektro");
    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(feld.value).toBe("");
    expect(elternEsc).not.toHaveBeenCalled();

    await act(async () => {
      feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(elternEsc).toHaveBeenCalledTimes(1);
  });
});
