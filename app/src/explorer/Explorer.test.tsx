// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Datei } from "../../../typen/Datei";
import type { Abgleich } from "../../../typen/Abgleich";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import type { Vorschlag } from "../../../typen/Vorschlag";
import type { Baum, ExplorerApi } from "./api";
import type { Sortierplan } from "./sortieren/api";
import { Explorer, EXPLORER_SUCH_DEBOUNCE_MS, endung, gruppiereVorschlaege } from "./Explorer";
import * as artZeichenMod from "./ArtZeichen";
import { sendeDateiEditEreignis } from "./dateiEdit";
import { offeneDatei } from "../tutor/frei/api";
import { lektionFenster } from "../brett/lektion";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { setzeAppSprache } from "../einstellungen/appSprache";
// The editor comes in lazily; loaded here, with the file, it does not eat into one test's 5 s on a busy PC.
import "../notizen/SeitenEditor";

// pdf.js does not run in happy-dom; the stand-in shows which file it got and reads its bytes.
vi.mock("../ansichten/PdfFenster", () => ({
  PdfFenster: ({
    datei,
    lesen,
    schreiben,
    kopf,
  }: {
    datei: string;
    lesen: (d: string) => Promise<ArrayBuffer>;
    schreiben?: (d: string, daten: Uint8Array, stand: string) => Promise<void>;
    kopf?: React.ReactNode;
  }) => {
    void lesen(datei);
    return (
      <>
        <section data-testid="pdf">{datei}</section>
        {kopf}
        {schreiben && (
          <button
            type="button"
            data-testid="pdf-speichern"
            onClick={() => void schreiben(datei, new Uint8Array([37, 80, 68, 70]), "s1")}
          >
            speichern
          </button>
        )}
      </>
    );
  },
}));

// The LaTeX commands of the core (L3), answered here like a project with one built PDF.
const latex = vi.hoisted(() => ({
  latexApi: {
    anlegen: vi.fn(),
    status: vi.fn(),
    laden: vi.fn(async (pfad: string) => ({
      projekt_id: "p",
      projekt_ordner: pfad.replace(/\/[^/]*$/, ""),
      hauptdatei: "main.tex",
      aktive_datei: "main.tex",
      inhalt: "\\section{Messung}\n",
      dateien: ["main.tex"],
      gliederung: [],
      pdf_pfad: "/x/main.pdf",
    })),
    kompilieren: vi.fn(),
    pdfLesen: vi.fn(async () => new ArrayBuffer(1)),
    exportieren: vi.fn(),
    vorwaerts: vi.fn(),
    rueckwaerts: vi.fn(),
    einlesen: vi.fn(async () => null),
  },
}));
vi.mock("../schreiben/latex/api", async (original) => ({ ...(await original<object>()), ...latex }));

// The file sorting commands of the core (D2).
const sortieren = vi.hoisted(() => ({
  sortierenApi: {
    planLesen: vi.fn<() => Promise<Sortierplan | null>>(async () => null),
    planVerwerfen: vi.fn(async () => {}),
    planErstellen: vi.fn(async () => ({ lauf_id: "l1", vault: "a", erstellt_am: "", eintraege: [] })),
    anwenden: vi.fn(async () => ({ lauf_id: "l1", verschoben: 0, angelegte_ordner: [] })),
    rueckgaengig: vi.fn(async () => ({ lauf_id: "l1", zurueckgeschoben: 0, entfernte_ordner: [] })),
    regelnLaden: vi.fn(async () => []),
    regelSpeichern: vi.fn(async () => ({ id: "r1", vault: "a", muster: "x", ziel_ordner: "", aktiv: true })),
    regelLoeschen: vi.fn(async () => {}),
  },
}));
vi.mock("./sortieren/api", async (original) => ({ ...(await original<object>()), ...sortieren }));

let root: Root;
let wurzel: HTMLElement;

afterEach(() => {
  if (root) act(() => root.unmount());
  wurzel?.remove();
  sessionStorage.clear();
});

const datei = (pfad: string, da = true): Datei => ({ kennung: `id-${pfad}`, pfad, art: null, cortex: null, herkunft: null, da });

function api(texte: Record<string, string> = {}) {
  const baum: Baum = {
    dateien: [datei("T3/Blatt 5.pdf"), datei("T3/alt.md"), datei("T3/fehlt.pdf", false)],
    ordner: ["T3", "00_Inbox"],
    cortex: ["T3"],
    verschieben: ["T3"],
  };
  let vorschlaege: Vorschlag[] = [];
  const fang = { abwurf: null as ((pfade: string[], x: number, y: number) => void) | null };
  const a = {
    fang,
    vaults: vi.fn(async () => [
      { id: "a", name: "Studium", pfad: "/uni" },
      { id: "b", name: "anderswo", pfad: null },
    ]),
    baum: vi.fn(async () => baum),
    lesen: vi.fn(async () => new ArrayBuffer(1)),
    pdfSchreiben: vi.fn(async () => {}),
    pdfNotizen: vi.fn(async () => []),
    pdfNotizSetzen: vi.fn(async () => [{ notiz: "N1", seite: 1, x: 0.5, y: 0.5, text: "", wer: "ich" as const }, null as string | null]),
    pdfNotizBearbeiten: vi.fn(async () => [{ notiz: "N1", seite: 1, x: 0.5, y: 0.5, text: "", wer: "ich" as const }, null as string | null]),
    pdfNotizLoeschen: vi.fn(async () => {}),
    textLesen: vi.fn(async (_v: string, d: string) => texte[d] ?? ""),
    lektion: vi.fn(async (_v: string, d: string) => ({ id: d, titel: "Lektion", text: texte[d] ?? "" })),
    whiteboards: vi.fn(async () => [{ id: "B1", titel: "Gauß", cortex: "T3", zuletzt: "2026-12-01T10:00:00" }]),
    brettOeffnen: vi.fn(async (_id: string) => {}),
    textSchreiben: vi.fn(async () => {}),
    notizAnlegen: vi.fn(async (_v: string, pfad: string) => {
      baum.dateien = [...baum.dateien, datei(pfad)];
      return `id-${pfad}`;
    }),
    ordnerAnlegen: vi.fn(async (_v: string, pfad: string) => {
      if (!baum.ordner.includes(pfad)) baum.ordner = [...baum.ordner, pfad];
    }),
    geoeffnet: vi.fn(async () => {}),
    externOeffnen: vi.fn(async () => {}),
    imOrdnerAnzeigen: vi.fn(async () => {}),
    abgleichen: vi.fn(async (): Promise<Abgleich> => {
      // The test's Drive brings a new file.
      baum.dateien = [...baum.dateien.filter((d) => d.pfad !== "00_Inbox/Blatt 5.pdf"), datei("00_Inbox/Blatt 5.pdf")];
      vorschlaege = [{ vault: "a", kennung: "id-00_Inbox/Blatt 5.pdf", pfad: "00_Inbox/Blatt 5.pdf", art: "uebungsblatt", cortex: "T3" }];
      // Local wall time like the core (chrono::Local); toISOString alone is UTC and says "gestern" around midnight.
      const zeit = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19);
      return { zeit, neu: vorschlaege, fehler: [], gedaechtnis_aus: null, zeiten: [] };
    }),
    vorschlaege: vi.fn(async () => vorschlaege),
    uebernehmen: vi.fn(async (_v: string, kennung: string, art: string, cortex: string | null) => {
      vorschlaege = [];
      baum.dateien = baum.dateien.map((d) => (d.kennung === kennung ? { ...d, art, cortex } : d));
    }),
    einordnen: vi.fn(async (_v: string, kennung: string, art: string, cortex: string | null) => {
      baum.dateien = baum.dateien.map((d) => (d.kennung === kennung ? { ...d, art, cortex } : d));
    }),
    alleZustimmen: vi.fn(async (_v: string, _ordner: string | null) => 0),
    verschieben: vi.fn(async (_v: string, kennung: string, nach: string) => {
      baum.dateien = baum.dateien.map((d) => (d.kennung === kennung ? { ...d, pfad: nach } : d));
    }),
    verweis: vi.fn(async (_v: string, _von: string, ziel: string): Promise<string | null> =>
      baum.dateien.find((d) => d.pfad.endsWith(`/${ziel}.md`))?.kennung ?? null,
    ),
    rueckverweise: vi.fn(async (_v: string, _d: string): Promise<Datei[]> => []),
    cortexLage: vi.fn(async (_v: string, o: string) => ({ ist_cortex: baum.cortex.includes(o), in_cortex: null, kann_cortex: !o.includes("/") && !baum.cortex.includes(o) })),
    cortexDurchsehen: vi.fn(async (_v: string, o: string): Promise<CortexDurchsicht> => ({
      dateien: [
        { kennung: `id-${o}/Skript.pdf`, pfad: `${o}/Skript.pdf`, art: "skript" },
        { kennung: `id-${o}/Klausur 2023.pdf`, pfad: `${o}/Klausur 2023.pdf`, art: "altpruefung" },
      ],
      angaben: {
        art: "fach",
        hauptskriptum: `id-${o}/Skript.pdf`,
        relevant: [`id-${o}/Skript.pdf`, `id-${o}/Klausur 2023.pdf`],
        altpruefungen: [{ datei: `id-${o}/Klausur 2023.pdf`, jahr: 2023, von: "unbekannt", aufgaben: [] }],
      },
      gespeichert: false,
      hinweise: [],
    })),
    cortexEinrichten: vi.fn(async (_v: string, _o: string, _a: unknown) => ({})),
    cortexEntfernen: vi.fn(async (_v: string, _o: string) => {}),
    quellenRangSetzen: vi.fn(async (fach: string, quellen: string[], hauptskriptum: string | null) => {
      const eintrag = Object.entries(baum.quellen_rang ?? {}).find(([, r]) => r.fach === fach);
      const stand = { fach, hauptskriptum, hat_leseplan: eintrag?.[1].hat_leseplan ?? true, quellen: [...quellen] };
      if (eintrag) {
        baum.quellen_rang = { ...(baum.quellen_rang ?? {}), [eintrag[0]]: stand };
      }
      return stand;
    }),
    cortexHauptskriptumSetzen: vi.fn(async (_v: string, ordner: string, datei: string | null) => {
      const pfad = datei ? (baum.dateien.find((d) => d.kennung === datei)?.pfad ?? null) : null;
      const stand = { fach: "", hauptskriptum: pfad, hat_leseplan: false, quellen: pfad ? [pfad] : [] };
      baum.quellen_rang = { ...(baum.quellen_rang ?? {}), [ordner]: stand };
      return stand;
    }),
    hineinlegen: vi.fn(async (_v: string, quelle: string, ordner: string) => {
      const pfad = `${ordner ? `${ordner}/` : ""}${quelle.slice(quelle.lastIndexOf("/") + 1)}`;
      baum.dateien = [...baum.dateien, datei(pfad)];
      return `id-${pfad}`;
    }),
    herunterladen: vi.fn(async (_v: string, kennung: string) => {
      const gefunden = baum.dateien.find((d) => d.kennung === kennung);
      if (gefunden && /\.(gdoc|gsheet|gslides)$/i.test(gefunden.pfad)) {
        const pdfPfad = gefunden.pfad.replace(/\.(gdoc|gsheet|gslides)$/i, ".pdf");
        const pdf = datei(pdfPfad);
        baum.dateien = [...baum.dateien.filter((d) => d.pfad !== pdfPfad), pdf];
        return pdf.kennung;
      }
      baum.dateien = baum.dateien.map((d) => (d.kennung === kennung ? { ...d, da: true } : d));
      return kennung;
    }),
    // Tauri's drop of files from outside, with the point in CSS pixels.
    abwurf: vi.fn((melde: (pfade: string[], x: number, y: number) => void) => {
      fang.abwurf = melde;
      return () => {};
    }),
  };
  return a as typeof a & ExplorerApi;
}

async function render(a: ExplorerApi) {
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  await act(async () => root.render(<Explorer api={a} />));
}

const knopf = (text: string) => {
  const alle = [...wurzel.querySelectorAll("button")];
  return (
    alle.find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text) ??
    alle.find((b) => b.textContent?.startsWith(text))!
  );
};

async function klick(el: Element) {
  await act(async () => (el as HTMLElement).click());
}

const warte = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

/** The editor comes in lazily. */
async function editor(): Promise<HTMLElement> {
  for (let i = 0; i < 100 && !wurzel.querySelector(".cm-editor"); i++) await warte(20);
  return wurzel.querySelector(".cm-editor") as HTMLElement;
}

describe("Explorer", () => {
  it("puts app things first, shows a whiteboard as a preview on click and opens its board on double click (EX2)", async () => {
    const a = api({ "id-T3/Whiteboards/Gauß.whiteboard": '{"brett":"B1","schema":1}' });
    const b = await a.baum("a");
    b.dateien = [
      ...b.dateien,
      { ...datei("T3/Whiteboards/Gauß.whiteboard"), kennung: "id-T3/Whiteboards/Gauß.whiteboard", art: "whiteboard", cortex: "T3" },
    ];
    b.ordner = [...b.ordner, "T3/Whiteboards", "T3/Skripte"];
    a.baum.mockResolvedValue(b);
    const geheZu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <NavigationKontext.Provider value={{ geheZu } as unknown as Navigation}>
          <Explorer api={a} />
        </NavigationKontext.Provider>,
      ),
    );
    await klick(knopf("T3"));
    const namen = [...wurzel.querySelectorAll(".explorer-vault li > div > button:first-of-type")].map((x) => x.textContent ?? "");
    const ort = (n: string) => namen.findIndex((t) => t.includes(n));
    expect(ort("Whiteboards")).toBeLessThan(ort("Skripte"));
    expect(ort("Skripte")).toBeLessThan(ort("alt.md"));

    await klick(knopf("Whiteboards"));
    await klick(knopf("Gauß.whiteboard"));
    expect(wurzel.querySelector("[aria-label='Vorschau Whiteboard']")?.textContent).toContain("Gauß");
    expect(a.brettOeffnen).not.toHaveBeenCalled();
    await act(async () => {
      knopf("Gauß.whiteboard").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await warte(10);
    expect(a.brettOeffnen).toHaveBeenCalledWith("B1");
    expect(geheZu).toHaveBeenCalledWith("tutor");
  });

  it("starts a lesson or exercise from an open file in Dateien without jumping to Tutor (VR1821)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, cortex: "T3" } : d));
    const geheZu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <NavigationKontext.Provider value={{ geheZu } as unknown as Navigation}>
          <Explorer api={a} />
        </NavigationKontext.Provider>,
      ),
    );
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    // Markdown files keep the compact writing coach free of redundant Lektion/Übung buttons (available via right-click).
    expect(knopf("Lektion daraus")).toBeUndefined();
    await klick(knopf("Blatt 5.pdf"));
    // In the PDF's bar they are symbols only, the name is the label.
    expect(knopf("Lektion daraus").textContent).toBe("");
    expect(knopf("Übung daraus")).toBeTruthy();
    await klick(knopf("Lektion daraus"));
    expect(lektionFenster.zustand()).toEqual({ datei: "id-T3/Blatt 5.pdf" });
    expect(geheZu).not.toHaveBeenCalled();
    // Beside it the exercise, this file the sheet (0.7, A7, test point 31).
    await klick(knopf("Übung daraus"));
    expect(lektionFenster.zustand()).toEqual({ datei: "id-T3/Blatt 5.pdf", uebung: true });
    expect(geheZu).not.toHaveBeenCalled();
    lektionFenster.schliesse();
  });

  it("allows Lektion daraus and Übung daraus in the PDF header for non-Cortex PDFs just like the right-click menu (#1879)", async () => {
    const a = api();
    let angenommen = false;
    a.vorschlaege = vi.fn(async () =>
      angenommen ? [] : [{ vault: "a", kennung: "id-T3/Blatt 5.pdf", pfad: "T3/Blatt 5.pdf", art: "blatt", cortex: "T3" }],
    );
    a.baum = vi.fn(async () => ({
      dateien: [
        { kennung: "id-T3/Blatt 5.pdf", pfad: "T3/Blatt 5.pdf", art: angenommen ? "blatt" : null, cortex: angenommen ? "T3" : null, herkunft: null, da: true },
        { kennung: "id-00_Inbox/frei.pdf", pfad: "00_Inbox/frei.pdf", art: null, cortex: null, herkunft: null, da: true },
      ],
      ordner: ["T3", "00_Inbox"],
      cortex: ["T3"],
      verschieben: [],
    }));
    a.alleZustimmen = vi.fn(async () => {
      angenommen = true;
      return 1;
    });
    await render(a);
    // Even before accepting Neu or outside any Cortex, PDF header buttons work with cortex: null.
    await klick(knopf("00_Inbox"));
    await klick(knopf("frei.pdf"));
    expect(knopf("Lektion daraus").disabled).toBe(false);
    expect(knopf("Übung daraus").disabled).toBe(false);
    await klick(knopf("Lektion daraus"));
    expect(lektionFenster.zustand()).toEqual({ datei: "id-00_Inbox/frei.pdf", cortex: null });
    await klick(knopf("Übung daraus"));
    expect(lektionFenster.zustand()).toEqual({ datei: "id-00_Inbox/frei.pdf", cortex: null, uebung: true });
    lektionFenster.schliesse();

    await klick(knopf("T3"));
    await klick(knopf("Blatt 5.pdf"));
    expect(knopf("Lektion daraus").disabled).toBe(false);
    expect(knopf("Übung daraus").disabled).toBe(false);
    await klick(knopf("Neu (1)"));
    await klick(knopf("Alle zustimmen"));
    expect(knopf("Lektion daraus").disabled).toBe(false);
  });

  it("shows each vault on this device as a tree with Cortex, folds folders and opens a PDF", async () => {
    const a = api();
    await render(a);
    expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
    expect(wurzel.textContent).not.toContain("anderswo");
    expect(knopf("T3").textContent).toContain("Cortex");
    expect(knopf("00_Inbox").textContent).not.toContain("Cortex");
    expect(wurzel.textContent).not.toContain("Blatt 5.pdf");

    await klick(knopf("T3"));
    expect(knopf("T3").getAttribute("aria-expanded")).toBe("true");
    expect(knopf("fehlt.pdf").textContent).toContain("kommt noch");
    // Clicking it is harmless: it says so, reads nothing and logs no opening.
    await klick(knopf("fehlt.pdf"));
    expect(wurzel.querySelector(".explorer-inhalt")?.textContent).toContain("kommt noch");
    expect(a.lesen).not.toHaveBeenCalled();
    expect(a.geoeffnet).not.toHaveBeenCalled();

    await klick(knopf("Blatt 5.pdf"));
    expect(wurzel.querySelector("[data-testid=pdf]")?.textContent).toBe("T3/Blatt 5.pdf");
    expect(a.lesen).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf");
    expect(a.geoeffnet).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf");

    await klick(knopf("T3"));
    expect(wurzel.querySelector("[data-testid=explorer-baum]")?.textContent).not.toContain("Blatt 5.pdf");
  });

  it("downloads a pending normal file on clicking Jetzt laden and opens it", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("fehlt.pdf"));

    const ladenKnopf = knopf("Jetzt laden");
    expect(ladenKnopf).toBeTruthy();
    await klick(ladenKnopf);

    expect(a.herunterladen).toHaveBeenCalledWith("a", "id-T3/fehlt.pdf");
    expect(wurzel.querySelector("[data-testid=pdf]")?.textContent).toBe("T3/fehlt.pdf");
    expect(a.lesen).toHaveBeenCalledWith("a", "id-T3/fehlt.pdf");
  });

  it("shows Google-Dokument · Jetzt laden als PDF for .gdoc/.gsheet/.gslides and opens the exported PDF on click", async () => {
    const a = api();
    const altBaum = await a.baum("a");
    altBaum.dateien.push(
      datei("T3/Protokoll.gdoc", false),
      datei("T3/Tabelle.gsheet", false),
      datei("T3/Vortrag.gslides", false),
    );
    await render(a);
    await klick(knopf("T3"));

    expect(knopf("Protokoll.gdoc").textContent).toContain("Google-Dokument · Jetzt laden als PDF");
    expect(knopf("Protokoll.gdoc").textContent).not.toContain("kommt noch");
    expect(knopf("Tabelle.gsheet").textContent).toContain("Google-Dokument · Jetzt laden als PDF");
    expect(knopf("Vortrag.gslides").textContent).toContain("Google-Dokument · Jetzt laden als PDF");

    await klick(knopf("Protokoll.gdoc"));
    expect(a.herunterladen).toHaveBeenCalledWith("a", "id-T3/Protokoll.gdoc");
    expect(wurzel.querySelector("[data-testid=pdf]")?.textContent).toBe("T3/Protokoll.pdf");
  });

  it("shows a classified error when downloading a pending file fails", async () => {
    const a = api();
    a.herunterladen.mockRejectedValueOnce({
      schritt: "drive",
      text: "Kein Google-Drive-Befehl eingerichtet.",
      ursache: "unbekannt",
      grund: "Auf diesem Gerät ist kein Google-Drive-Befehl eingerichtet.",
      schritt_danach: "In Einstellungen › Dateien prüfen oder die Datei direkt über Google Drive laden.",
    });
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("fehlt.pdf"));
    await klick(knopf("Jetzt laden"));

    const inhalt = wurzel.querySelector(".explorer-inhalt")!;
    expect(inhalt.textContent).toContain("Auf diesem Gerät ist kein Google-Drive-Befehl eingerichtet.");
    const link = inhalt.querySelector<HTMLAnchorElement>("a[href='#einstellungen/dateien']")!;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe("Einstellungen › Dateien");
    const details = inhalt.querySelector<HTMLDetailsElement>("details.explorer-abgleich-details")!;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector("pre")?.textContent).toContain("Kein Google-Drive-Befehl eingerichtet.");
  });

  it("opens a plain Markdown file in the editor and saves exactly what was typed", async () => {
    const a = api({ "id-T3/alt.md": "# Spin\n$x$ und [[Verweis]]\n" });
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    const cm = await editor();
    expect(cm).not.toBeNull();
    const view = EditorView.findFromDOM(cm)!;
    expect(view.state.doc.toString()).toBe("# Spin\n$x$ und [[Verweis]]\n");
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "neu" } }));
    await warte(900);
    expect(a.textSchreiben).toHaveBeenCalledWith(
      "a",
      "id-T3/alt.md",
      "# Spin\n$x$ und [[Verweis]]\n",
      "# Spin\n$x$ und [[Verweis]]\nneu",
    );
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } }));
    await warte(900);
    // The next write names the text just saved, so the core can spot a change from outside.
    expect(a.textSchreiben).toHaveBeenLastCalledWith(
      "a",
      "id-T3/alt.md",
      "# Spin\n$x$ und [[Verweis]]\nneu",
      "# Spin\n$x$ und [[Verweis]]\nneu!",
    );
    expect(a.geoeffnet).toHaveBeenCalledWith("a", "id-T3/alt.md");
  });

  /** A disk like the core's: a write whose `vorher` is not what the file holds is refused. */
  function platte(a: ReturnType<typeof api>, anfang: string) {
    const p: Record<string, string> = { "id-T3/alt.md": anfang };
    a.textLesen.mockImplementation(async (_v: string, d: string) => p[d] ?? "");
    (a.textSchreiben as ReturnType<typeof vi.fn>).mockImplementation(async (_v: string, d: string, vorher: string, text: string) => {
      if ((p[d] ?? "") !== vorher) throw "wurde außerhalb der App geändert";
      p[d] = text;
    });
    return p;
  }

  async function tippeNachAenderungVonAussen(a: ReturnType<typeof api>) {
    const p = platte(a, "alt");
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    const view = EditorView.findFromDOM(await editor())!;
    p["id-T3/alt.md"] = "von Drive";
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: " meins" } }));
    return { p, view };
  }

  it("asks when the file changed outside the app, and keeping the own text makes saving work again", async () => {
    const a = api();
    const { p, view } = await tippeNachAenderungVonAussen(a);
    await warte(900);
    const frage = wurzel.querySelector("[data-testid=md-konflikt]")!;
    expect(frage.getAttribute("role")).toBe("alert");
    expect(p["id-T3/alt.md"]).toBe("von Drive");

    await klick(knopf("Meine Fassung behalten"));
    expect(p["id-T3/alt.md"]).toBe("alt meins");
    expect(wurzel.querySelector("[data-testid=md-konflikt]")).toBeNull();
    // Not stuck: the next keystroke is saved like any other.
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } }));
    await warte(900);
    expect(p["id-T3/alt.md"]).toBe("alt meins!");
  });

  it("loads the other text on request and saves on top of it afterwards", async () => {
    const a = api();
    const { p, view } = await tippeNachAenderungVonAussen(a);
    await warte(900);
    await klick(knopf("Andere Fassung laden"));
    expect(view.state.doc.toString()).toBe("von Drive");
    expect(wurzel.querySelector("[data-testid=md-konflikt]")).toBeNull();
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: "!" } }));
    await warte(900);
    expect(p["id-T3/alt.md"]).toBe("von Drive!");
  });

  it("keeps the typed text in a copy when the file changed outside and the user clicks away", async () => {
    const a = api();
    const { p } = await tippeNachAenderungVonAussen(a);
    await klick(knopf("Blatt 5.pdf"));
    await warte(50);
    expect(p["id-T3/alt.md"]).toBe("von Drive");
    const kopie = a.notizAnlegen.mock.calls[0][1];
    expect(kopie).toMatch(/^T3\/alt \(Konfliktkopie [^/]+\)\.md$/);
    expect(p[`id-${kopie}`]).toBe("alt meins");
    // The tree shows the copy, so the user finds it.
    expect(knopf(kopie.slice(3))).toBeDefined();
  });

  it("makes a note in a folder through its plus and opens it", async () => {
    const a = api();
    await render(a);
    await klick(knopf("Neu in 00_Inbox"));
    await klick(knopf("Notiz"));
    const feld = wurzel.querySelector("[data-testid=baum-name]") as HTMLInputElement;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, "Idee");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    await warte(50);
    expect(a.notizAnlegen).toHaveBeenCalledWith("a", "00_Inbox/Idee.md");
    expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("Idee.md");
    expect(await editor()).not.toBeNull();
  });

  it("makes a folder from the symbol at the top, in the vault's top level", async () => {
    const a = api();
    await render(a);
    await klick(knopf("Neuer Ordner"));
    const feld = wurzel.querySelector("[data-testid=baum-name]") as HTMLInputElement;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, "Neu");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    expect(a.ordnerAnlegen).toHaveBeenCalledWith("a", "Neu");
  });

  it("says so when the memory cannot be read, and tries again", async () => {
    const a = api();
    a.vaults.mockRejectedValueOnce("kaputt");
    await render(a);
    expect(wurzel.querySelector("[role=alert]")?.textContent).toContain("kaputt");
    await klick(knopf("Erneut versuchen"));
    expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
  });

  it("syncs on a click, shows the new file with its proposal and a dot, and files it", async () => {
    const a = api();
    await render(a);
    expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).toBeNull();
    await klick(knopf("Abgleich"));
    expect(a.abgleichen).toHaveBeenCalledWith(false, expect.any(Function));
    expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).not.toBeNull();
    // 4. 12.: the sync line only shows up on an error.
    expect(wurzel.querySelector("[data-testid=abgleich-zeile]")).toBeNull();
    const neu = wurzel.querySelector("[aria-label='Neue Dateien']")!;
    const spalten = neu.querySelector(".explorer-neu-spalten")!;
    expect(spalten.textContent).toContain("Datei");
    expect(spalten.textContent).toContain("Fach / Cortex");
    expect(spalten.textContent).toContain("Typ");
    const ordner = neu.querySelector(".explorer-neu-ordner")!;
    expect(ordner.textContent).toContain("00_Inbox (1)");
    const zeile = neu.querySelector(".explorer-vorschlag")!;
    expect(zeile.querySelector(".explorer-vorschlag-name")?.textContent).toBe("Blatt 5.pdf");
    expect(zeile.querySelector(".explorer-vorschlag-pfeil")?.textContent).toBe("→");
    expect(zeile.querySelector(".explorer-vorschlag-fach")?.textContent).toBe("T3");
    expect(zeile.querySelector(".explorer-vorschlag-typ")?.textContent).toBe("Übung");
    expect(zeile.textContent).not.toContain("in 00_Inbox");

    await klick(knopf("Zustimmen"));
    expect(a.uebernehmen).toHaveBeenCalledWith("a", "id-00_Inbox/Blatt 5.pdf", "uebungsblatt", "T3");
    expect(wurzel.querySelector("[aria-label='Neue Dateien']")).toBeNull();
    expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).toBeNull();
    await klick(knopf("00_Inbox"));
    expect(knopf("Blatt 5.pdf").textContent).toBe("Blatt 5.pdf");
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=uebungsblatt]")?.getAttribute("aria-label")).toBe("Übung");
  });

  it("marks unassigned proposals clearly as kein Cortex in the sync overview (#2618)", async () => {
    const a = api();
    a.vorschlaege.mockResolvedValue([
      { vault: "a", kennung: "id-00_Inbox/frei.pdf", pfad: "00_Inbox/frei.pdf", art: "skript", cortex: null },
    ]);
    await render(a);
    await klick(knopf("Neu (1)"));
    const fach = wurzel.querySelector(".explorer-vorschlag-fach")!;
    expect(fach.textContent).toBe("kein Cortex");
    expect(fach.classList.contains("explorer-vorschlag-fach-leer")).toBe(true);
    expect(wurzel.querySelector(".explorer-vorschlag-typ")?.textContent).toBe("Skript");
  });

  it("agrees to all proposals of one folder, or to all, and the dot goes", async () => {
    const a = api();
    const p = (pfad: string): Vorschlag => ({ vault: "a", kennung: `id-${pfad}`, pfad, art: "skript", cortex: null });
    let offen = [p("00_Inbox/a.pdf"), p("00_Inbox/b.pdf"), p("T3/c.pdf")];
    a.vorschlaege.mockImplementation(async () => offen);
    a.alleZustimmen.mockImplementation(async (_v: string, ordner: string | null) => {
      offen = offen.filter((x) => ordner !== null && x.pfad.slice(0, x.pfad.lastIndexOf("/")) !== ordner);
      return 0;
    });
    await render(a);
    await klick(knopf("Neu (3)"));

    await klick(knopf("Alle in 00_Inbox zustimmen"));
    expect(a.alleZustimmen).toHaveBeenCalledWith("a", "00_Inbox");
    expect(knopf("Neu (1)")).toBeTruthy();
    expect(wurzel.querySelector("[aria-label='Neue Dateien']")?.textContent).not.toContain("a.pdf");

    await klick(knopf("Allen neuen Dateien zustimmen"));
    expect(a.alleZustimmen).toHaveBeenLastCalledWith("a", null);
    expect(wurzel.querySelector("[aria-label='Neue Dateien']")).toBeNull();
    expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).toBeNull();
  });

  /** Two open proposals in `T3`, filed by a core that answers only when the test says so (FB2737). */
  function langsamerKern() {
    const a = api();
    const p = (name: string): Vorschlag => ({ vault: "a", kennung: `id-T3/${name}`, pfad: `T3/${name}`, art: "skript", cortex: "T3" });
    const stand = { offen: [p("Blatt 5.pdf"), p("alt.md")] };
    const antworten: { ok: () => void; fehler: (e: string) => void }[] = [];
    const warteAufKern = () => new Promise<void>((ok, fehler) => antworten.push({ ok, fehler }));
    a.vorschlaege.mockImplementation(async () => stand.offen);
    a.uebernehmen.mockImplementation(async (_v: string, kennung: string) => {
      await warteAufKern();
      stand.offen = stand.offen.filter((x) => x.kennung !== kennung);
    });
    a.alleZustimmen.mockImplementation(async () => {
      await warteAufKern();
      stand.offen = [];
      return 2;
    });
    return { a, stand, antworten };
  }
  const zeilenNamen = () => [...wurzel.querySelectorAll(".explorer-vorschlag-name")].map((e) => e.textContent);
  const dialogFehler = () => wurzel.querySelector(".explorer-neu [role=alert]")?.textContent;

  it("reacts to Zustimmen at once while the core still works, also for two quick clicks (FB2737)", async () => {
    const { a, antworten } = langsamerKern();
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("Neu (2)"));
    await klick(knopf("Zustimmen"));
    expect(zeilenNamen()).toEqual(["alt.md"]);
    await klick(knopf("Zustimmen"));
    expect(wurzel.querySelector(".explorer-neu")).toBeNull();
    expect(a.uebernehmen.mock.calls.map((c) => c[1])).toEqual(["id-T3/Blatt 5.pdf", "id-T3/alt.md"]);

    // The first is done and the tree read again: the second, still running, must not come back.
    // The tree shows the kind before that slow read ends.
    a.baum.mockImplementationOnce(() => new Promise(() => {}));
    await act(async () => antworten[0].ok());
    expect(wurzel.querySelector(".explorer-neu")).toBeNull();
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=skript]")).not.toBeNull();
    await act(async () => antworten[1].ok());
    expect(wurzel.querySelector("[data-testid=abgleich-punkt]")).toBeNull();
    expect(wurzel.querySelector("[role=alert]")).toBeNull();
  });

  it("reacts to Alle in … at once, and on an error brings the files back with the reason in the dialog (FB2737)", async () => {
    const { a, antworten } = langsamerKern();
    await render(a);
    await klick(knopf("Neu (2)"));
    await klick(knopf("Alle in T3 zustimmen"));
    expect(wurzel.querySelector(".explorer-neu")).toBeNull();
    await act(async () => antworten[0].fehler("Platte voll"));
    expect(zeilenNamen()).toEqual(["Blatt 5.pdf", "alt.md"]);
    expect(dialogFehler()).toContain("Platte voll");
    expect(wurzel.querySelectorAll("[data-testid=explorer-fehler]")).toHaveLength(1);
  });

  it("keeps a changed proposal open with its values when saving fails (FB2737)", async () => {
    const { a, antworten } = langsamerKern();
    await render(a);
    await klick(knopf("Neu (2)"));
    await klick(knopf("Ändern"));
    const art = wurzel.querySelector("[aria-label='Art von Blatt 5.pdf']") as HTMLSelectElement;
    await act(async () => {
      art.value = "buch";
      art.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await klick(knopf("Speichern"));
    await act(async () => antworten[0].fehler("Platte voll"));
    expect((wurzel.querySelector("[aria-label='Art von Blatt 5.pdf']") as HTMLSelectElement).value).toBe("buch");
    expect(dialogFehler()).toContain("Platte voll");
  });

  it("says so when the core reports success but the files are still open (FB2737)", async () => {
    const { a } = langsamerKern();
    a.alleZustimmen.mockImplementation(async () => 0);
    await render(a);
    await klick(knopf("Neu (2)"));
    await klick(knopf("Allen neuen Dateien zustimmen"));
    expect(zeilenNamen()).toHaveLength(2);
    expect(dialogFehler()).toContain("Dateien noch offen: 2");
  });

  it("shows the origin of a filed file beside its kind", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", herkunft: "Prof. Huber" } : d));
    a.baum.mockResolvedValue(b);
    await render(a);
    await klick(knopf("T3"));
    expect(knopf("Blatt 5.pdf").textContent).toBe("Blatt 5.pdf Prof. Huber");
    expect(knopf("Blatt 5.pdf").querySelector("[role=img]")?.getAttribute("aria-label")).toBe("Skript");
  });

  it("files a proposal as changed", async () => {
    const a = api();
    await render(a);
    await klick(knopf("Abgleich"));
    await klick(knopf("Ändern"));
    const art = wurzel.querySelector("[aria-label='Art von Blatt 5.pdf']") as HTMLSelectElement;
    const cortex = wurzel.querySelector("[aria-label='Cortex von Blatt 5.pdf']") as HTMLSelectElement;
    await act(async () => {
      art.value = "altpruefung";
      art.dispatchEvent(new Event("change", { bubbles: true }));
      cortex.value = "";
      cortex.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await klick(knopf("Speichern"));
    expect(a.uebernehmen).toHaveBeenCalledWith("a", "id-00_Inbox/Blatt 5.pdf", "altpruefung", null);
  });

  it("shows a failed step with plain reason, next step, collapsed Details and retry button, keeping the tree", async () => {
    const a = api();
    a.abgleichen.mockResolvedValueOnce({
      zeit: "2026-11-13T10:00:00",
      neu: [],
      fehler: [
        {
          schritt: "drive",
          text: "dial tcp: lookup www.googleapis.com: no such host",
          ursache: "kein_netz",
          grund: "Keine Verbindung zum Internet.",
          schritt_danach: "Verbindung prüfen und erneut versuchen.",
        },
      ],
      gedaechtnis_aus: null,
      zeiten: [],
    });
    await render(a);
    await klick(knopf("Abgleich"));
    const zeile = wurzel.querySelector("[data-testid=abgleich-zeile]")!;
    expect(zeile.textContent).toBe("Fehler: Google Drive");
    expect(zeile.className).toContain("fehler");
    expect(zeile.getAttribute("title")).toBe("Google Drive: dial tcp: lookup www.googleapis.com: no such host");
    const box = wurzel.querySelector("[data-testid=abgleich-fehler]")!;
    expect(box.querySelector(".explorer-abgleich-grund")?.textContent).toBe("Keine Verbindung zum Internet.");
    expect(box.querySelector(".explorer-abgleich-schritt")?.textContent).toBe("Verbindung prüfen und erneut versuchen.");
    const details = box.querySelector<HTMLDetailsElement>("details")!;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector("pre")?.textContent).toContain("dial tcp");
    expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
    await klick(knopf("Erneut versuchen"));
    expect(a.abgleichen).toHaveBeenCalledTimes(2);
    expect(wurzel.querySelector("[data-testid=abgleich-fehler]")).toBeNull();
  });

  it("links to Einstellungen › Dateien when Google sign-in expired and keeps Details available", async () => {
    const a = api();
    a.abgleichen.mockResolvedValueOnce({
      zeit: "2026-11-13T10:00:00",
      neu: [],
      fehler: [
        {
          schritt: "drive",
          text: "invalid_grant",
          ursache: "anmeldung_abgelaufen",
          grund: "Anmeldung bei Google abgelaufen.",
          schritt_danach: "In Einstellungen › Dateien neu verbinden.",
        },
      ],
      gedaechtnis_aus: null,
      zeiten: [],
    });
    await render(a);
    await klick(knopf("Abgleich"));
    const box = wurzel.querySelector("[data-testid=abgleich-fehler]")!;
    expect(box.querySelector(".explorer-abgleich-grund")?.textContent).toBe("Anmeldung bei Google abgelaufen.");
    const link = box.querySelector<HTMLAnchorElement>("a[href='#einstellungen/dateien']")!;
    expect(link).not.toBeNull();
    expect(link.textContent).toBe("Einstellungen › Dateien");
    const authDetails = box.querySelector<HTMLDetailsElement>("details")!;
    expect(authDetails).not.toBeNull();
    expect(authDetails.open).toBe(false);
    expect(authDetails.querySelector("pre")?.textContent).toContain("invalid_grant");

    a.abgleichen.mockResolvedValueOnce({
      zeit: "2026-11-13T10:01:00",
      neu: [],
      fehler: [
        {
          schritt: "drive",
          text: "Job for rclone-gdrive-bisync.service failed",
          ursache: "unbekannt",
          grund: "Google Drive konnte nicht abgeglichen werden.",
          schritt_danach: "Erneut versuchen oder Details ansehen.",
        },
      ],
      gedaechtnis_aus: null,
      zeiten: [],
    });
    await klick(knopf("Erneut versuchen"));
    const unbekannt = wurzel.querySelector("[data-testid=abgleich-fehler]")!;
    expect(unbekannt.querySelector(".explorer-abgleich-grund")?.textContent).toBe("Google Drive konnte nicht abgeglichen werden.");
    expect(unbekannt.querySelector(".explorer-abgleich-schritt")?.textContent).toBe("Erneut versuchen oder Details ansehen.");
    const details = unbekannt.querySelector<HTMLDetailsElement>("details")!;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toBe("Details");
    expect(details.querySelector("pre")?.textContent).toContain("Job for rclone-gdrive-bisync.service failed");

    a.abgleichen.mockResolvedValueOnce({
      zeit: "2026-11-13T10:02:00",
      neu: [],
      fehler: [
        {
          schritt: "drive",
          text: "Befehl „systemctl“ nicht gefunden",
          ursache: "unbekannt",
          grund: "Der eingestellte Google-Drive-Befehl wurde auf diesem Gerät nicht gefunden.",
          schritt_danach: "In Einstellungen › Dateien prüfen oder das Feld leeren.",
        },
      ],
      gedaechtnis_aus: null,
      zeiten: [],
    });
    await klick(knopf("Erneut versuchen"));
    const befehlFehlt = wurzel.querySelector("[data-testid=abgleich-fehler]")!;
    expect(befehlFehlt.querySelector(".explorer-abgleich-grund")?.textContent).toBe(
      "Der eingestellte Google-Drive-Befehl wurde auf diesem Gerät nicht gefunden.",
    );
    expect(befehlFehlt.querySelector<HTMLAnchorElement>("a[href='#einstellungen/dateien']")?.textContent).toBe(
      "Einstellungen › Dateien",
    );
    const befehlDetails = befehlFehlt.querySelector<HTMLDetailsElement>("details.explorer-abgleich-details")!;
    expect(befehlDetails.open).toBe(false);
    expect(befehlDetails.querySelector("pre")?.textContent).toContain("Befehl „systemctl“ nicht gefunden");
  });

  /** Opens the right-click menu of the tree row holding `name`. */
  async function rechtsklick(name: string) {
    await act(async () => {
      knopf(name).closest(".baum-zeile")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    });
    return wurzel.querySelector<HTMLElement>(".explorer-kontext")!;
  }

  async function tippeName(name: string) {
    const feld = wurzel.querySelector("[data-testid=baum-name]") as HTMLInputElement;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, name);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
  }

  it("opens the same menu on a right click on a folder, with what its plus offers (NO4)", async () => {
    const a = api();
    await render(a);
    const m = await rechtsklick("00_Inbox");
    expect(m.getAttribute("aria-label")).toBe("Menü für 00_Inbox");
    expect([...m.querySelectorAll("[role=menuitem]")].map((b) => b.textContent?.trim())).toEqual([
      "Neue Notiz",
      "Neuer Ordner",
      "Neues LaTeX-Projekt",
      "Ordner einsortieren lassen",
      "Zum Cortex machen",
    ]);
    await klick([...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")][1]);
    expect(wurzel.querySelector(".explorer-kontext")).toBeNull();
    await tippeName("Blätter");
    expect(a.ordnerAnlegen).toHaveBeenCalledWith("a", "00_Inbox/Blätter");
  });

  it("makes a top-level folder a Cortex and takes a Cortex away from its right-click menu (NO6)", async () => {
    const a = api();
    await render(a);
    const eintraege = (m: HTMLElement) => [...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
    await klick(eintraege(await rechtsklick("00_Inbox")).find((b) => b.textContent?.includes("Zum Cortex machen"))!);
    // The unified 5-step Steckbrief wizard: 1 Fach & Ordner, 2 Quellen & Altprüfungen, 3 Prüfung & Hilfsmittel, 4 Notation & Vorwissen, 5 Abschluss.
    const fenster = () => document.querySelector<HTMLElement>("[aria-label='Cortex einrichten: 00_Inbox']")!;
    expect(fenster().textContent).toContain("Ordner gelesen: 2 Dateien");
    const weiter = () => [...fenster().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Weiter" || b.textContent === "Cortex anlegen")!;
    // Step 1 -> Step 2 (Quellen & Altprüfungen)
    await klick(weiter());
    const rolleWahl = fenster().querySelector<HTMLSelectElement>("select[aria-label='Rolle für Klausur 2023.pdf']")!;
    await act(async () => {
      rolleWahl.value = "altpruefung_prof";
      rolleWahl.dispatchEvent(new Event("change", { bubbles: true }));
    });
    // Step 2 -> Step 3 (Prüfungsregeln & Hilfsmittel)
    await klick(weiter());
    await klick([...fenster().querySelectorAll<HTMLButtonElement>("[role=checkbox]")].find((b) => b.textContent === "Taschenrechner")!);
    await klick([...fenster().querySelectorAll<HTMLButtonElement>("[role=radio]")].find((b) => b.textContent === "Mündlich")!);
    // Step 3 -> Step 4 (Notation & Vorwissen) -> Step 5 (Abschluss)
    await klick(weiter());
    await klick(weiter());
    expect(weiter().textContent).toBe("Cortex anlegen");
    await klick(weiter());
    expect(a.cortexEinrichten).toHaveBeenCalledWith(
      "a",
      "00_Inbox",
      expect.objectContaining({
        art: "fach",
        hauptskriptum: "id-00_Inbox/Skript.pdf",
        hilfsmittel: ["taschenrechner"],
        form: "muendlich",
        altpruefungen: [expect.objectContaining({ datei: "id-00_Inbox/Klausur 2023.pdf", jahr: 2023, von: "gleich" })],
        entwurf: false,
      }),
    );
    expect(document.querySelector("[aria-label='Cortex einrichten: 00_Inbox']")).toBeNull();
    // T3 is a Cortex: its menu takes it away, the files stay.
    const t3 = eintraege(await rechtsklick("T3")).map((b) => b.textContent?.trim());
    expect(t3).toContain("Cortex entfernen");
    expect(t3).toContain("Cortex neu einrichten");
    expect(t3).not.toContain("Zum Cortex machen");
    await klick(eintraege(await rechtsklick("T3")).find((b) => b.textContent?.includes("Cortex entfernen"))!);
    expect(a.cortexEntfernen).toHaveBeenCalledWith("a", "T3");
  });

  it("collects exam style, prior knowledge, and linked Cortices during onboarding (CX1)", async () => {
    const a = api();
    a.cortexDurchsehen.mockResolvedValueOnce({
      dateien: [{ kennung: "id-00_Inbox/Skript.pdf", pfad: "00_Inbox/Skript.pdf", art: "skript" }],
      angaben: {
        art: "fach",
        hauptskriptum: "id-00_Inbox/Skript.pdf",
        relevant: ["id-00_Inbox/Skript.pdf"],
        altpruefungen: [],
      },
      gespeichert: false,
      hinweise: [],
      andere_cortexe: ["T3"],
    });
    await render(a);
    const eintraege = (m: HTMLElement) => [...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
    await klick(eintraege(await rechtsklick("00_Inbox")).find((b) => b.textContent?.includes("Zum Cortex machen"))!);
    const fenster = () => document.querySelector<HTMLElement>("[aria-label='Cortex einrichten: 00_Inbox']")!;
    const weiter = () => [...fenster().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Weiter" || b.textContent === "Cortex anlegen")!;
    const tippe = async (placeholder: string, text: string) => {
      const feld = fenster().querySelector<HTMLInputElement>(`input[placeholder*="${placeholder}"]`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    // Step 1 -> Step 2 -> Step 3 (Prüfungsstil)
    await klick(weiter());
    await klick(weiter());
    await tippe("viel Rechnen", "Rechnungen + Verständnisfragen");
    // Step 3 -> Step 4 (Vorwissen + verknüpfte Cortexe)
    await klick(weiter());
    await tippe("Mathe 1", "Mathe 1-2 sicher");
    await klick([...fenster().querySelectorAll<HTMLButtonElement>("[role=checkbox]")].find((b) => b.textContent === "T3")!);
    // Step 4 -> Step 5 -> Save
    await klick(weiter());
    await klick(weiter());
    expect(a.cortexEinrichten).toHaveBeenCalledWith(
      "a",
      "00_Inbox",
      expect.objectContaining({
        art: "fach",
        hauptskriptum: "id-00_Inbox/Skript.pdf",
        pruefungsstil: "Rechnungen + Verständnisfragen",
        vorwissen: "Mathe 1-2 sicher",
        verknuepft: ["T3"],
        relevant: ["id-00_Inbox/Skript.pdf"],
        altpruefungen: [],
      }),
    );
  });

  it("renames a file from its right-click menu, in place in the tree (NO4)", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    const m = await rechtsklick("Blatt 5.pdf");
    // Every entry that does something; nothing stands there that does nothing yet.
    expect(m.textContent).not.toContain("Löschen");
    await klick([...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent?.includes("Umbenennen"))!);
    expect((wurzel.querySelector("[data-testid=baum-name]") as HTMLInputElement).value).toBe("Blatt 5.pdf");
    await tippeName("Blatt 6.pdf");
    await warte(20);
    expect(a.verschieben).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf", "T3/Blatt 6.pdf");
    expect(knopf("Blatt 6.pdf")).toBeDefined();
  });

  it("puts Verlinkt von at the very bottom of article.explorer-md, below editor and compact writing coach (#2412)", async () => {
    const a = api({ "id-T3/alt.md": "Ein Satz." });
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/alt.md" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    await editor();
    const md = wurzel.querySelector("article.explorer-md")!;
    const coach = md.querySelector(":scope > .explorer-md-coach")!;
    const zurueck = md.querySelector(":scope > section.notiz-info-abschnitt.explorer-md-zurueck")!;
    expect(coach.querySelector(".coach-zeile")).not.toBeNull();
    // #2412: "Verlinkt von" stands at the very end of article.explorer-md, below editor and coach.
    expect(md.lastElementChild).toBe(zurueck);
    expect(md.querySelector(".explorer-md-editor")!.compareDocumentPosition(zurueck) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(coach.compareDocumentPosition(zurueck) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Lektion/Übung are triggered via right-click menu, not duplicated inside the compact coach bar.
    expect(coach.querySelector(".explorer-md-coach-rechts")).toBeNull();
    expect(md.querySelector(".explorer-md-kopf")?.textContent).not.toContain("Lektion");
  });

  it("offers no move button or menu item on files; dragging moves them", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    expect(knopf("alt.md verschieben")).toBeUndefined();
    expect(knopf("Blatt 5.pdf verschieben")).toBeUndefined();
    expect(knopf("Verschieben")).toBeUndefined();
  });

  it("changes the kind of an already filed file among the six kinds", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = [
      ...b.dateien.map((d) => (d.pfad === "T3/alt.md" ? { ...d, art: "notiz", cortex: "T3" } : d)),
      { ...datei("T3/Lektionen/intro.md"), art: "lektion", cortex: "T3" },
      { ...datei("T3/Whiteboards/skizze.json"), art: "whiteboard", cortex: "T3" },
      { ...datei("T3/Applets/welle.html"), art: "applet", cortex: "T3" },
    ];
    a.baum.mockResolvedValue(b);
    await render(a);
    await klick(knopf("T3"));
    expect(knopf("alt.md").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");
    // 7. 12.: the kind changes in the right-click menu; unfiled files and app kinds have no kinds there.
    const menue = async (name: string) => {
      await act(async () => {
        knopf(name).closest(".baum-zeile")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      });
      return wurzel.querySelector<HTMLElement>(".explorer-kontext")!;
    };
    const arten = (m: HTMLElement) => [...m.querySelectorAll("[role=menuitemradio]")].map((o) => o.textContent);
    expect(arten(await menue("Blatt 5.pdf"))).toEqual([]);
    await klick(knopf("Lektionen"));
    expect(arten(await menue("intro.md"))).toEqual([]);

    const m = await menue("alt.md");
    expect(arten(m)).toEqual(["Skript", "Übung", "Prüfung", "✓Notiz", "Buch", "Sonstiges"]);
    await klick([...m.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")][0]);
    expect(a.einordnen).toHaveBeenCalledWith("a", "id-T3/alt.md", "skript", "T3");
    expect(wurzel.querySelector(".explorer-kontext")).toBeNull();
    expect(knopf("alt.md").querySelector("[data-art=skript]")?.getAttribute("aria-label")).toBe("Skript");
  });

  it("shows a changed file kind immediately before the backend call resolves and skips full reloads", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    let fertig!: () => void;
    a.einordnen.mockImplementation(
      (_v: string, kennung: string, art: string, cortex: string | null) =>
        new Promise<void>((resolve) => {
          fertig = () => {
            b.dateien = b.dateien.map((d) => (d.kennung === kennung ? { ...d, art, cortex } : d));
            resolve();
          };
        }),
    );

    await render(a);
    await klick(knopf("T3"));
    const vaultsVorher = a.vaults.mock.calls.length;
    const vorschlaegeVorher = a.vorschlaege.mock.calls.length;
    const baumVorher = a.baum.mock.calls.length;

    const m = await rechtsklick("Blatt 5.pdf");
    const buch = [...m.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!;
    await klick(buch);

    expect(a.einordnen).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf", "buch", "T3");
    expect(wurzel.querySelector(".explorer-kontext")).toBeNull();
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=buch]")?.getAttribute("aria-label")).toBe("Buch");
    expect(knopf("Blatt 5.pdf").title).toBe("Blatt 5.pdf · Buch");
    // Reopening the menu before the backend resolves already reflects the new kind.
    const m2 = await rechtsklick("Blatt 5.pdf");
    expect(m2.querySelector('[role="menuitemradio"][aria-checked="true"]')?.textContent).toContain("Buch");

    await act(async () => {
      fertig();
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=buch]")?.getAttribute("aria-label")).toBe("Buch");
    expect(a.baum.mock.calls.length).toBe(baumVorher + 1);
    expect(a.vaults.mock.calls.length).toBe(vaultsVorher);
    expect(a.vorschlaege.mock.calls.length).toBe(vorschlaegeVorher);
  });

  it("rolls back the file kind and shows an error when einordnen fails", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    let scheitern!: (e: Error) => void;
    a.einordnen.mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          scheitern = reject;
        }),
    );

    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("Blatt 5.pdf"));
    const m = await rechtsklick("Blatt 5.pdf");
    const buch = [...m.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!;
    await klick(buch);
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=buch]")?.getAttribute("aria-label")).toBe("Buch");
    expect(JSON.parse(sessionStorage.getItem("lern.explorer")!).offen.datei.art).toBe("buch");

    await act(async () => {
      scheitern(new Error("Speichern fehlgeschlagen"));
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=skript]")?.getAttribute("aria-label")).toBe("Skript");
    expect(knopf("Blatt 5.pdf").title).toBe("Blatt 5.pdf · Skript");
    expect(JSON.parse(sessionStorage.getItem("lern.explorer")!).offen.datei.art).toBe("skript");
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("Speichern fehlgeschlagen");
  });

  it("shows subject quellen_rang badges and reorders or pins hauptskriptum via right-click without reloading the tree (FB3102)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = [
      { ...datei("T3/Skript.pdf"), art: "skript", cortex: "T3" },
      { ...datei("T3/Folien.pdf"), art: "folien", cortex: "T3" },
      { ...datei("T3/Klausur 2024.pdf"), art: "altpruefung", cortex: "T3" },
      { ...datei("T3/Backup.original.pdf"), art: "skript", cortex: "T3" },
      { ...datei("T3/Whiteboards/Board.whiteboard"), art: "whiteboard", cortex: "T3" },
      datei("00_Inbox/Notiz.md"),
      datei("00_Inbox/Lose.pdf"),
    ];
    b.quellen_rang = {
      T3: {
        fach: "fach-t3",
        hauptskriptum: "T3/Skript.pdf",
        hat_leseplan: true,
        quellen: ["T3/Skript.pdf", "T3/Folien.pdf", "T3/Klausur 2024.pdf"],
      },
    };
    a.baum.mockResolvedValue(b);

    await render(a);
    await klick(knopf("T3"));
    const baumVorher = a.baum.mock.calls.length;

    const zeile = (name: string) => knopf(name).closest(".baum-zeile");
    const art = (name: string) => zeile(name)?.querySelector(".explorer-art");
    const artSvg = (name: string) => art(name)?.querySelector("svg");
    expect(zeile("Skript.pdf")?.querySelector(".explorer-prio-badge")).toBeNull();
    expect(zeile("Skript.pdf")?.querySelectorAll("svg")).toHaveLength(1);
    expect(art("Skript.pdf")?.getAttribute("data-rang")).toBe("1");
    expect(art("Skript.pdf")?.getAttribute("data-haupt")).toBe("");
    expect(art("Skript.pdf")?.getAttribute("title")).toBe("Priorität 1 · Hauptskriptum");
    expect(artSvg("Skript.pdf")?.getAttribute("aria-label")).toBe("Skript · Priorität 1 · Hauptskriptum");
    expect(art("Folien.pdf")?.getAttribute("data-rang")).toBe("2");
    expect(art("Folien.pdf")?.getAttribute("data-haupt")).toBeNull();
    expect(art("Folien.pdf")?.getAttribute("title")).toBe("Priorität 2");
    expect(art("Klausur 2024.pdf")?.getAttribute("data-rang")).toBe("3");
    expect(art("Klausur 2024.pdf")?.getAttribute("title")).toBe("Priorität 3");

    // Promote Klausur 2024.pdf to Hauptskriptum (Prio 1).
    const m1 = await rechtsklick("Klausur 2024.pdf");
    const hauptKnopf = [...m1.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Als Hauptskriptum (Prio 1)"),
    )!;
    await klick(hauptKnopf);
    expect(a.quellenRangSetzen).toHaveBeenCalledWith(
      "fach-t3",
      ["T3/Klausur 2024.pdf", "T3/Skript.pdf", "T3/Folien.pdf"],
      "T3/Klausur 2024.pdf",
    );
    expect(wurzel.querySelector(".explorer-kontext")).toBeNull();
    expect(art("Klausur 2024.pdf")?.getAttribute("data-rang")).toBe("1");
    expect(art("Klausur 2024.pdf")?.getAttribute("data-haupt")).toBe("");
    expect(art("Skript.pdf")?.getAttribute("data-rang")).toBe("2");
    expect(art("Skript.pdf")?.getAttribute("data-haupt")).toBeNull();
    expect(art("Folien.pdf")?.getAttribute("data-rang")).toBe("3");
    expect(a.baum.mock.calls.length).toBe(baumVorher);

    // Move Skript.pdf up: pins Skript.pdf as hauptskriptum on slot 1 (matching CortexEinstellungen).
    const m2 = await rechtsklick("Skript.pdf");
    const hochKnopf = [...m2.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Nach oben"),
    )!;
    await klick(hochKnopf);
    expect(a.quellenRangSetzen).toHaveBeenLastCalledWith(
      "fach-t3",
      ["T3/Skript.pdf", "T3/Klausur 2024.pdf", "T3/Folien.pdf"],
      "T3/Skript.pdf",
    );
    expect(art("Skript.pdf")?.getAttribute("data-rang")).toBe("1");
    expect(art("Skript.pdf")?.getAttribute("data-haupt")).toBe("");

    // Move Klausur 2024.pdf down.
    const m3 = await rechtsklick("Klausur 2024.pdf");
    const runterKnopf = [...m3.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Nach unten"),
    )!;
    await klick(runterKnopf);
    expect(a.quellenRangSetzen).toHaveBeenLastCalledWith(
      "fach-t3",
      ["T3/Skript.pdf", "T3/Folien.pdf", "T3/Klausur 2024.pdf"],
      "T3/Skript.pdf",
    );

    // Clear hauptskriptum keeps the explicit order.
    const m4 = await rechtsklick("Skript.pdf");
    const loeschKnopf = [...m4.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Hauptskriptum entfernen"),
    )!;
    await klick(loeschKnopf);
    expect(a.quellenRangSetzen).toHaveBeenLastCalledWith(
      "fach-t3",
      ["T3/Skript.pdf", "T3/Folien.pdf", "T3/Klausur 2024.pdf"],
      null,
    );
    expect(art("Skript.pdf")?.getAttribute("data-rang")).toBe("1");
    expect(art("Skript.pdf")?.getAttribute("data-haupt")).toBeNull();
    expect(art("Skript.pdf")?.getAttribute("title")).toBe("Priorität 1");

    // Backup `.original.pdf`, app files, non-PDF files, and files outside a Cortex have no rank menu.
    const mOrig = await rechtsklick("Backup.original.pdf");
    expect(mOrig.textContent).not.toContain("Quellen-Rangfolge");
    await klick(knopf("Whiteboards"));
    const mApp = await rechtsklick("Board.whiteboard");
    expect(mApp.textContent).not.toContain("Quellen-Rangfolge");
    await klick(knopf("00_Inbox"));
    expect(art("Notiz.md")?.getAttribute("data-rang")).toBeNull();
    expect(art("Lose.pdf")?.getAttribute("data-rang")).toBeNull();
    const mLose = await rechtsklick("Lose.pdf");
    expect(mLose.textContent).not.toContain("Quellen-Rangfolge");
  });

  it("handles subjects without leseplan and files assigned to another Cortex (FB3102)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.ordner = ["OrdnerA", "OrdnerB"];
    b.cortex = ["OrdnerA", "OrdnerB"];
    b.dateien = [
      { ...datei("OrdnerA/Skript.pdf"), art: "skript", cortex: "OrdnerB" },
      { ...datei("OrdnerB/Alt.pdf"), art: "altpruefung", cortex: "OrdnerB" },
    ];
    b.quellen_rang = {
      OrdnerA: { fach: "fach-a", hauptskriptum: "OrdnerA/Skript.pdf", hat_leseplan: true, quellen: ["OrdnerA/Skript.pdf"] },
      OrdnerB: { fach: "fach-b", hauptskriptum: null, hat_leseplan: false, quellen: [] },
    };
    a.baum.mockResolvedValue(b);

    await render(a);
    await klick(knopf("OrdnerA"));
    // Uses Cortex OrdnerB (d.cortex), not folder OrdnerA!
    expect(knopf("Skript.pdf").closest(".baum-zeile")?.querySelector(".explorer-art")?.getAttribute("data-rang")).toBeNull();
    const m = await rechtsklick("Skript.pdf");
    expect(m.textContent).not.toContain("Nach oben");
    expect(m.textContent).not.toContain("Nach unten");
    const hauptKnopf = [...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Als Hauptskriptum (Prio 1)"),
    )!;
    await klick(hauptKnopf);
    expect(a.quellenRangSetzen).toHaveBeenCalledWith("fach-b", ["OrdnerA/Skript.pdf"], "OrdnerA/Skript.pdf");
    const skriptArt = knopf("Skript.pdf").closest(".baum-zeile")?.querySelector(".explorer-art");
    expect(skriptArt?.getAttribute("data-rang")).toBe("1");
    expect(skriptArt?.getAttribute("data-haupt")).toBe("");

    // Clearing hauptskriptum without leseplan sends an empty quellen list.
    const m2 = await rechtsklick("Skript.pdf");
    const loeschKnopf = [...m2.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Hauptskriptum entfernen"),
    )!;
    await klick(loeschKnopf);
    expect(a.quellenRangSetzen).toHaveBeenLastCalledWith("fach-b", [], null);
  });

  it("allows setting and clearing Hauptskriptum for PDFs in a Cortex without matching Fach and in subfolders (FB3468)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.ordner = ["09-Theoretische Physik III", "09-Theoretische Physik III/Vorlesungsskript", "10-Theoretische Physik IV"];
    b.cortex = ["09-Theoretische Physik III", "10-Theoretische Physik IV"];
    b.dateien = [
      { ...datei("09-Theoretische Physik III/Vorlesungsskript/TIII__Quantenmechanik.pdf"), art: "skript", cortex: "09-Theoretische Physik III" },
      { ...datei("10-Theoretische Physik IV/Skriptum Dellago (Version 2026-03-16).pdf"), art: "skript", cortex: "10-Theoretische Physik IV" },
    ];
    b.quellen_rang = {
      "09-Theoretische Physik III": { fach: "", hauptskriptum: null, hat_leseplan: false, quellen: [] },
    };
    a.baum.mockResolvedValue(b);

    await render(a);
    await klick(knopf("09-Theoretische Physik III"));
    await klick(knopf("Vorlesungsskript"));
    const m1 = await rechtsklick("TIII__Quantenmechanik.pdf");
    const hauptKnopf = [...m1.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Als Hauptskriptum (Prio 1)"),
    )!;
    expect(hauptKnopf).toBeTruthy();
    await klick(hauptKnopf);
    expect(a.cortexHauptskriptumSetzen).toHaveBeenCalledWith(
      "a",
      "09-Theoretische Physik III",
      "id-09-Theoretische Physik III/Vorlesungsskript/TIII__Quantenmechanik.pdf",
    );
    expect(a.quellenRangSetzen).not.toHaveBeenCalled();
    const qmArt = () => knopf("TIII__Quantenmechanik.pdf").closest(".baum-zeile")?.querySelector(".explorer-art");
    expect(qmArt()?.getAttribute("data-rang")).toBe("1");
    expect(qmArt()?.getAttribute("data-haupt")).toBe("");

    // Re-opening context menu clearly marks it as ✓ Hauptskriptum (Prio 1) and offers clearing it.
    const m2 = await rechtsklick("TIII__Quantenmechanik.pdf");
    const aktivKnopf = [...m2.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) =>
      x.textContent?.includes("Hauptskriptum (Prio 1)"),
    )!;
    expect(aktivKnopf).toBeTruthy();
    expect(aktivKnopf.getAttribute("aria-checked")).toBe("true");
    expect(aktivKnopf.disabled).toBe(true);
    expect(aktivKnopf.textContent).toContain("✓");
    const loeschKnopf = [...m2.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Hauptskriptum entfernen"),
    )!;
    await klick(loeschKnopf);
    expect(a.cortexHauptskriptumSetzen).toHaveBeenLastCalledWith("a", "09-Theoretische Physik III", null);
    expect(qmArt()?.getAttribute("data-rang")).toBeNull();
    expect(qmArt()?.getAttribute("data-haupt")).toBeNull();

    // Even when `quellen_rang` has no entry for an active Cortex at all, fallback still offers Prio 1.
    await klick(knopf("10-Theoretische Physik IV"));
    const m3 = await rechtsklick("Skriptum Dellago (Version 2026-03-16).pdf");
    const t4Knopf = [...m3.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) =>
      x.textContent?.includes("Als Hauptskriptum (Prio 1)"),
    )!;
    expect(t4Knopf).toBeTruthy();
    await klick(t4Knopf);
    expect(a.cortexHauptskriptumSetzen).toHaveBeenLastCalledWith(
      "a",
      "10-Theoretische Physik IV",
      "id-10-Theoretische Physik IV/Skriptum Dellago (Version 2026-03-16).pdf",
    );
  });

  it("rolls back quellen_rang when saving fails and keeps a newer change intact (FB3102)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = [
      { ...datei("T3/Skript.pdf"), art: "skript", cortex: "T3" },
      { ...datei("T3/Folien.pdf"), art: "folien", cortex: "T3" },
    ];
    b.quellen_rang = {
      T3: {
        fach: "fach-t3",
        hauptskriptum: "T3/Skript.pdf",
        hat_leseplan: true,
        quellen: ["T3/Skript.pdf", "T3/Folien.pdf"],
      },
    };
    a.baum.mockResolvedValue(b);
    let scheiternErster!: (e: Error) => void;
    let resolveZweiter!: (r: { fach: string; hauptskriptum: string | null; hat_leseplan: boolean; quellen: string[] }) => void;
    let aufruf = 0;
    a.quellenRangSetzen.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          aufruf += 1;
          if (aufruf === 1) scheiternErster = reject;
          else resolveZweiter = resolve;
        }),
    );

    await render(a);
    await klick(knopf("T3"));
    const istHaupt = (name: string) => {
      const el = knopf(name).closest(".baum-zeile")?.querySelector(".explorer-art");
      return el?.getAttribute("data-rang") === "1" && el?.getAttribute("data-haupt") === "";
    };
    expect(istHaupt("Skript.pdf")).toBe(true);

    // 1. Failing change rolls back and shows an error.
    const m1 = await rechtsklick("Folien.pdf");
    await klick([...m1.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) => x.textContent?.includes("Als Hauptskriptum (Prio 1)"))!);
    expect(istHaupt("Folien.pdf")).toBe(true);

    await act(async () => {
      scheiternErster(new Error("Rangfolge konnte nicht gespeichert werden"));
      await Promise.resolve();
    });
    expect(istHaupt("Skript.pdf")).toBe(true);
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("Rangfolge konnte nicht gespeichert werden");

    // 2. Rapid newer change survives an older failure.
    aufruf = 0;
    const m2 = await rechtsklick("Folien.pdf");
    await klick([...m2.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) => x.textContent?.includes("Als Hauptskriptum (Prio 1)"))!);
    const m3 = await rechtsklick("Skript.pdf");
    await klick([...m3.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((x) => x.textContent?.includes("Als Hauptskriptum (Prio 1)"))!);
    expect(istHaupt("Skript.pdf")).toBe(true);

    await act(async () => {
      scheiternErster(new Error("alter Fehler"));
      await Promise.resolve();
    });
    expect(istHaupt("Skript.pdf")).toBe(true);

    await act(async () => {
      resolveZweiter({
        fach: "fach-t3",
        hauptskriptum: "T3/Skript.pdf",
        hat_leseplan: true,
        quellen: ["T3/Skript.pdf", "T3/Folien.pdf"],
      });
      await Promise.resolve();
    });
    expect(istHaupt("Skript.pdf")).toBe(true);
  });

  it("shows priority via single icon color and DE/EN labels even without file kind (Karte 3472)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = [
      { ...datei("T3/OhneArt.pdf"), art: null, cortex: "T3" },
      { ...datei("T3/Folien.pdf"), art: "skript", cortex: "T3" },
    ];
    b.quellen_rang = {
      T3: {
        fach: "fach-t3",
        hauptskriptum: "T3/OhneArt.pdf",
        hat_leseplan: true,
        quellen: ["T3/OhneArt.pdf", "T3/Folien.pdf"],
      },
    };
    a.baum.mockResolvedValue(b);

    try {
      await act(async () => setzeAppSprache("en"));
      await render(a);
      await klick(knopf("T3"));

      const ohneArtZeile = knopf("OhneArt.pdf").closest(".baum-zeile")!;
      expect(ohneArtZeile.querySelector(".explorer-prio-badge")).toBeNull();
      expect(ohneArtZeile.querySelectorAll("svg")).toHaveLength(1);
      const ohneArtSpan = ohneArtZeile.querySelector(".explorer-art")!;
      expect(ohneArtSpan.getAttribute("data-rang")).toBe("1");
      expect(ohneArtSpan.getAttribute("data-haupt")).toBe("");
      expect(ohneArtSpan.getAttribute("title")).toBe("Priority 1 · Main script");
      expect(ohneArtSpan.querySelector("svg")?.getAttribute("aria-label")).toBe("Priority 1 · Main script");

      const folienSpan = knopf("Folien.pdf").closest(".baum-zeile")!.querySelector(".explorer-art")!;
      expect(folienSpan.getAttribute("data-rang")).toBe("2");
      expect(folienSpan.getAttribute("data-haupt")).toBeNull();
      expect(folienSpan.getAttribute("title")).toBe("Priority 2");
      expect(folienSpan.querySelector("svg")?.getAttribute("aria-label")).toBe("Skript · Priority 2");
    } finally {
      setzeAppSprache("de");
    }
  });

  it("does not roll back a newer file kind when an earlier request fails", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    let scheiternErster!: (e: Error) => void;
    let fertigZweiter!: () => void;
    a.einordnen
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            scheiternErster = reject;
          }),
      )
      .mockImplementationOnce(
        (_v: string, kennung: string, art: string, cortex: string | null) =>
          new Promise<void>((resolve) => {
            fertigZweiter = () => {
              b.dateien = b.dateien.map((d) => (d.kennung === kennung ? { ...d, art, cortex } : d));
              resolve();
            };
          }),
      );

    await render(a);
    await klick(knopf("T3"));
    const m1 = await rechtsklick("Blatt 5.pdf");
    await klick([...m1.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!);
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=buch]")?.getAttribute("aria-label")).toBe("Buch");

    const m2 = await rechtsklick("Blatt 5.pdf");
    await klick([...m2.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Notiz"))!);
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");

    await act(async () => {
      scheiternErster(new Error("alter Fehler"));
      await Promise.resolve();
    });
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("alter Fehler");
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");

    await act(async () => {
      fertigZweiter();
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");
  });

  it("rolls back to the last confirmed kind when both overlapping requests fail (first then second)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    let scheiternErster!: (e: Error) => void;
    let scheiternZweiter!: (e: Error) => void;
    a.einordnen
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (scheiternErster = reject)))
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (scheiternZweiter = reject)));

    await render(a);
    await klick(knopf("T3"));
    a.baum.mockRejectedValue(new Error("baum weg"));
    const m1 = await rechtsklick("Blatt 5.pdf");
    await klick([...m1.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!);
    const m2 = await rechtsklick("Blatt 5.pdf");
    await klick([...m2.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Notiz"))!);

    await act(async () => {
      scheiternErster(new Error("erster Fehler"));
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");

    await act(async () => {
      scheiternZweiter(new Error("zweiter Fehler"));
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=skript]")?.getAttribute("aria-label")).toBe("Skript");
    expect(knopf("Blatt 5.pdf").title).toBe("Blatt 5.pdf · Skript");
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("zweiter Fehler");
  });

  it("rolls back to the last confirmed kind when the newer overlapping request fails first", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    let scheiternErster!: (e: Error) => void;
    let scheiternZweiter!: (e: Error) => void;
    a.einordnen
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (scheiternErster = reject)))
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (scheiternZweiter = reject)));

    await render(a);
    await klick(knopf("T3"));
    a.baum.mockRejectedValue(new Error("baum weg"));
    const m1 = await rechtsklick("Blatt 5.pdf");
    await klick([...m1.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!);
    const m2 = await rechtsklick("Blatt 5.pdf");
    await klick([...m2.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Notiz"))!);

    await act(async () => {
      scheiternZweiter(new Error("zweiter Fehler"));
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=skript]")?.getAttribute("aria-label")).toBe("Skript");

    await act(async () => {
      scheiternErster(new Error("erster Fehler"));
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=skript]")?.getAttribute("aria-label")).toBe("Skript");
  });

  it("rolls back to the newly confirmed kind when an earlier overlapping request succeeded", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    let fertigErster!: () => void;
    let scheiternZweiter!: (e: Error) => void;
    a.einordnen
      .mockImplementationOnce(() => new Promise<void>((resolve) => (fertigErster = resolve)))
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (scheiternZweiter = reject)));

    await render(a);
    await klick(knopf("T3"));
    a.baum.mockRejectedValue(new Error("baum weg"));
    const m1 = await rechtsklick("Blatt 5.pdf");
    await klick([...m1.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!);
    const m2 = await rechtsklick("Blatt 5.pdf");
    await klick([...m2.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Notiz"))!);

    await act(async () => {
      fertigErster();
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");

    await act(async () => {
      scheiternZweiter(new Error("zweiter Fehler"));
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=buch]")?.getAttribute("aria-label")).toBe("Buch");
  });

  it("shows the confirmed earlier kind if the newer request failed first and background refresh fails", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);
    let fertigErster!: () => void;
    let scheiternZweiter!: (e: Error) => void;
    a.einordnen
      .mockImplementationOnce(() => new Promise<void>((resolve) => (fertigErster = resolve)))
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (scheiternZweiter = reject)));

    await render(a);
    await klick(knopf("T3"));
    a.baum.mockRejectedValue(new Error("baum weg"));
    const m1 = await rechtsklick("Blatt 5.pdf");
    await klick([...m1.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!);
    const m2 = await rechtsklick("Blatt 5.pdf");
    await klick([...m2.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Notiz"))!);

    await act(async () => {
      scheiternZweiter(new Error("zweiter Fehler"));
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=skript]")?.getAttribute("aria-label")).toBe("Skript");

    await act(async () => {
      fertigErster();
      await Promise.resolve();
    });
    expect(knopf("Blatt 5.pdf").querySelector("[data-art=buch]")?.getAttribute("aria-label")).toBe("Buch");
  });

  it("reconciles all affected vaults when overlapping kind changes span multiple vaults", async () => {
    const a = api();
    a.vaults.mockResolvedValue([
      { id: "a", name: "Vault-A", pfad: "/a" },
      { id: "b", name: "Vault-B", pfad: "/b" },
    ]);
    const baeumeDaten: Record<string, Baum> = {
      a: { dateien: [{ kennung: "id-a", pfad: "A.pdf", art: "skript", cortex: null, herkunft: null, da: true }], ordner: [], cortex: [], verschieben: [] },
      b: { dateien: [{ kennung: "id-b", pfad: "B.pdf", art: "skript", cortex: null, herkunft: null, da: true }], ordner: [], cortex: [], verschieben: [] },
    };
    a.baum.mockImplementation(async (vault?: string): Promise<Baum> => baeumeDaten[vault ?? "a"]);
    let fertigA!: () => void;
    let fertigB!: () => void;
    a.einordnen
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            fertigA = () => {
              // Backend reports a different final state for vault A to prove it is reconciled.
              baeumeDaten.a = { ...baeumeDaten.a, dateien: [{ ...baeumeDaten.a.dateien[0], art: "uebungsblatt" }] };
              resolve();
            };
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            fertigB = () => {
              baeumeDaten.b = { ...baeumeDaten.b, dateien: [{ ...baeumeDaten.b.dateien[0], art: "notiz" }] };
              resolve();
            };
          }),
      );

    await render(a);
    const baumVorher = a.baum.mock.calls.length;
    const mA = await rechtsklick("A.pdf");
    await klick([...mA.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Buch"))!);
    const mB = await rechtsklick("B.pdf");
    await klick([...mB.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]")].find((x) => x.textContent?.includes("Notiz"))!);

    await act(async () => {
      fertigA();
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(a.baum.mock.calls.length).toBe(baumVorher);

    await act(async () => {
      fertigB();
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
    const nachherAufrufe = (a.baum.mock.calls as unknown as [string][]).slice(baumVorher).map((c) => c[0]);
    expect(nachherAufrufe).toEqual(expect.arrayContaining(["a", "b"]));
    expect(knopf("A.pdf").querySelector("[data-art=uebungsblatt]")?.getAttribute("aria-label")).toBe("Übung");
    expect(knopf("B.pdf").querySelector("[data-art=notiz]")?.getAttribute("aria-label")).toBe("Notiz");
  });

  it("names a file with its kind and origin in the tooltip, as long names are cut", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, art: "skript", herkunft: "Prof. Huber" } : d));
    a.baum.mockResolvedValue(b);
    await render(a);
    await klick(knopf("T3"));
    expect(knopf("Blatt 5.pdf").title).toBe("Blatt 5.pdf · Skript · Prof. Huber");
    expect(knopf("fehlt.pdf").title).toBe("fehlt.pdf · kommt noch");
    expect(knopf("T3").title).toBe("T3 · Cortex");
  });

  it("marks the folders the app fills in a Cortex, and only there", async () => {
    const a = api();
    const b = await a.baum("a");
    b.ordner = [...b.ordner, "T3/Lektionen", "T3/Skriptum", "00_Inbox/Lektionen"];
    a.baum.mockResolvedValue(b);
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("00_Inbox"));
    const [sonst, imCortex] = [...wurzel.querySelectorAll("button")].filter((k) => k.textContent?.startsWith("Lektionen"));
    expect(sonst.textContent).toBe("Lektionen");
    expect(imCortex.textContent).toBe("LektionenApp");
    expect(imCortex.title).toBe("Lektionen · von der App verwaltet");
    expect(imCortex.querySelector(".explorer-app-zeichen [data-art='lektion']")).toBeTruthy();
    expect(sonst.querySelector(".explorer-app-zeichen")).toBeNull();
    expect(knopf("Skriptum").querySelector(".explorer-app-zeichen")).toBeNull();
  });

  it("lets the tree column be made wider", async () => {
    await render(api());
    const griff = wurzel.querySelector("[aria-label='Breite des Baums anpassen']") as HTMLElement;
    const breite = () => (wurzel.querySelector(".explorer") as HTMLElement).style.getPropertyValue("--baum-breite");
    expect(breite()).toBe("320px");
    await act(async () => griff.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
    expect(breite()).toBe("340px");
  });

  it("drags the tree column wider with the pointer and sets it back with a double click", async () => {
    await render(api());
    const griff = wurzel.querySelector("[aria-label='Breite des Baums anpassen']") as HTMLElement;
    const breite = () => (wurzel.querySelector(".explorer") as HTMLElement).style.getPropertyValue("--baum-breite");
    const zeiger = (art: string, x: number) => griff.dispatchEvent(new MouseEvent(art, { clientX: x, button: 0, bubbles: true }));
    // The width of the test before is kept on this device: start from the default.
    await act(async () => griff.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    await act(async () => {
      zeiger("pointerdown", 320);
      zeiger("pointermove", 420);
      zeiger("pointerup", 420);
    });
    expect(breite()).toBe("420px");
    await act(async () => griff.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(breite()).toBe("320px");
  });

  it("resizes the tree column without a dead zone on a narrow window when a wider width was stored (Karte 3442)", async () => {
    localStorage.setItem("lern.explorerBaumBreite", "540");
    await render(api());
    const explorer = wurzel.querySelector(".explorer") as HTMLElement;
    // Simulate a 1280x800 window with nav rail + tutor sidebar leaving 680px for .explorer (45% = 306px).
    Object.defineProperty(explorer, "clientWidth", { configurable: true, value: 680 });
    const griff = wurzel.querySelector("[aria-label='Breite des Baums anpassen']") as HTMLElement;
    const breite = () => explorer.style.getPropertyValue("--baum-breite");
    const zeiger = (art: string, x: number) => griff.dispatchEvent(new MouseEvent(art, { clientX: x, button: 0, bubbles: true }));

    // Dragging left by 40px must immediately narrow from the 45% cap (306px -> 266px), not chew through 540px.
    await act(async () => {
      zeiger("pointerdown", 306);
      zeiger("pointermove", 266);
      zeiger("pointerup", 266);
    });
    expect(breite()).toBe("266px");

    // Dragging right must stop at 45% of .explorer (306px), not window.innerWidth / 2.
    await act(async () => {
      zeiger("pointerdown", 266);
      zeiger("pointermove", 500);
      zeiger("pointerup", 500);
    });
    expect(breite()).toBe("306px");

    // Keyboard ArrowLeft after a wider stored width must also step down from the clamped cap.
    localStorage.setItem("lern.explorerBaumBreite", "540");
    await render(api());
    const explorer2 = wurzel.querySelector(".explorer") as HTMLElement;
    Object.defineProperty(explorer2, "clientWidth", { configurable: true, value: 680 });
    const griff2 = wurzel.querySelector("[aria-label='Breite des Baums anpassen']") as HTMLElement;
    await act(async () => griff2.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
    expect(explorer2.style.getPropertyValue("--baum-breite")).toBe("286px");

    // Reset stored width for subsequent tests.
    await act(async () => griff2.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  });

  it("keeps open folders and the open file over a change of page", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("Blatt 5.pdf"));
    act(() => root.unmount());
    root = createRoot(wurzel);
    await act(async () => root.render(<Explorer api={a} />));
    expect(knopf("T3").getAttribute("aria-expanded")).toBe("true");
    expect(wurzel.querySelector("[data-testid=pdf]")?.textContent).toBe("T3/Blatt 5.pdf");
  });

  it("shows the new files behind a small symbol with their number, in a pop-up", async () => {
    const a = api();
    await render(a);
    expect(knopf("Neu (1)")).toBeUndefined();
    await klick(knopf("Abgleich"));
    const neu = knopf("Neu (1)");
    expect(neu.closest(".explorer-symbole")).not.toBeNull();
    expect(neu.textContent).toBe("1");
    const dialog = wurzel.querySelector("[role=dialog][aria-label='Neue Dateien']")!;
    expect(dialog).not.toBeNull();
    expect(dialog.closest(".explorer-baum")).toBeNull();
    await act(async () => dialog.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    expect(wurzel.querySelector("[role=dialog][aria-label='Neue Dateien']")).not.toBeNull();
    // Esc closes it even when focus stays on the trigger button or document (#1751).
    await act(async () => neu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(wurzel.querySelector("[role=dialog]")).toBeNull();
    await klick(neu);
    expect(wurzel.querySelector("[role=dialog]")?.textContent).toContain("Blatt 5.pdf");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(wurzel.querySelector("[role=dialog]")).toBeNull();
    await klick(neu);
    expect(wurzel.querySelector("[role=dialog]")?.textContent).toContain("Blatt 5.pdf");
    await klick(knopf("Zustimmen"));
    expect(knopf("Neu (1)")).toBeUndefined();
  });

  it("moves a file by dragging it onto another folder or the vault's top", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("00_Inbox"));
    const zieh = async (von: Element, auf: Element) => {
      await act(async () => {
        von.dispatchEvent(new Event("dragstart", { bubbles: true }));
        auf.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
        auf.dispatchEvent(new Event("drop", { bubbles: true, cancelable: true }));
      });
    };
    expect(knopf("alt.md").getAttribute("draggable")).toBe("true");
    expect(knopf("fehlt.pdf").getAttribute("draggable")).toBe("false");
    await zieh(knopf("alt.md"), knopf("00_Inbox"));
    expect(a.verschieben).toHaveBeenCalledWith("a", "id-T3/alt.md", "00_Inbox/alt.md");
    await zieh(knopf("alt.md"), wurzel.querySelector(".explorer-vault-name")!);
    // The ID stays when a file moves.
    expect(a.verschieben).toHaveBeenLastCalledWith("a", "id-T3/alt.md", "alt.md");
    // Dropped where it lies: nothing happens.
    await zieh(knopf("Blatt 5.pdf"), knopf("T3"));
    expect(a.verschieben).toHaveBeenCalledTimes(2);
  });

  it("copies files dropped from outside into the folder under the pointer", async () => {
    const a = api();
    await render(a);
    const unter = vi.fn((): Element | null => knopf("00_Inbox"));
    document.elementFromPoint = unter;
    await act(async () => a.fang.abwurf!(["/home/a/Downloads/Skript.pdf"], 10, 20));
    expect(unter).toHaveBeenCalledWith(10, 20);
    expect(a.hineinlegen).toHaveBeenCalledWith("a", "/home/a/Downloads/Skript.pdf", "00_Inbox");
    expect(knopf("00_Inbox").getAttribute("aria-expanded")).toBe("true");
    expect(knopf("Skript.pdf")).toBeDefined();
    // Outside the tree a drop does nothing.
    unter.mockReturnValue(wurzel.querySelector(".explorer-inhalt"));
    await act(async () => a.fang.abwurf!(["/x.pdf"], 900, 20));
    expect(a.hineinlegen).toHaveBeenCalledTimes(1);
  });

  it("dispatches DATEIEN_GEAENDERT when a multi-file drop copies the first file and fails on the second", async () => {
    const a = api();
    await render(a);
    const unter = vi.fn((): Element | null => knopf("00_Inbox"));
    document.elementFromPoint = unter;
    const geaendert = vi.fn();
    window.addEventListener("lern:dateien-geaendert", geaendert);
    try {
      const orig = a.hineinlegen.getMockImplementation()!;
      a.hineinlegen
        .mockImplementationOnce(orig)
        .mockRejectedValueOnce(new Error("Platte voll"));
      await act(async () => a.fang.abwurf!(["/a/Erste.pdf", "/a/Zweite.pdf"], 10, 20));
      expect(geaendert).toHaveBeenCalledTimes(1);

      // Failing on the very first file copies nothing, so no change event is fired.
      a.hineinlegen.mockRejectedValueOnce(new Error("Platte voll"));
      await act(async () => a.fang.abwurf!(["/a/Keine.pdf"], 10, 20));
      expect(geaendert).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("lern:dateien-geaendert", geaendert);
    }
  });

  it("renames a Markdown file from its name above the editor, shown without .md", async () => {
    const a = api({ "id-T3/alt.md": "Text\n" });
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    await editor();
    const name = () => wurzel.querySelector(".explorer-md-name button") as HTMLElement;
    const feld = () => wurzel.querySelector(".explorer-md [data-testid=baum-name]") as HTMLInputElement;
    expect(name().textContent).toBe("alt");
    await klick(name());
    expect(feld().value).toBe("alt");
    // Esc keeps the name.
    await act(async () => feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(a.verschieben).not.toHaveBeenCalled();
    await klick(name());
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld(), "Spin");
      feld().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld().form!.requestSubmit());
    expect(a.verschieben).toHaveBeenCalledWith("a", "id-T3/alt.md", "T3/Spin.md");
    expect(name().textContent).toBe("Spin");
    expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("Spin.md");
  });

  it("follows a [[link]] to the file of that name and shows the links back", async () => {
    const a = api({ "id-T3/alt.md": "Siehe [[Ziel]] und [[Fehlt]].\n" });
    const b = await a.baum("a");
    b.dateien = [...b.dateien, datei("T3/Ziel.md")];
    a.rueckverweise.mockImplementation(async (_v: string, d: string) => (d === "id-T3/Ziel.md" ? [datei("T3/alt.md")] : []));
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    await editor();
    expect(wurzel.querySelector(".explorer-md")?.textContent).toContain("Keine Rückverweise");
    const link = (text: string) => [...wurzel.querySelectorAll(".cm-verweis")].find((l) => l.textContent === text) as HTMLElement;

    await klick(link("Fehlt"));
    expect(a.verweis).toHaveBeenLastCalledWith("a", "id-T3/alt.md", "Fehlt");
    expect(wurzel.querySelector(".explorer-md [role=status].fehler")?.textContent).toBe("„Fehlt“ gibt es in diesem Vault nicht.");

    await klick(link("Ziel"));
    expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("Ziel.md");
    await warte(20);
    const zurueck = wurzel.querySelector("[data-testid=md-rueckverweis]") as HTMLElement;
    expect(zurueck.textContent).toBe("alt.md");
    await klick(zurueck);
    expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("alt.md");
  });

  it("suggests vault files on [[ and inserts the link on Enter", async () => {
    const a = api({ "id-T3/alt.md": "Siehe " });
    const b = await a.baum("a");
    b.dateien = [...b.dateien, { ...datei("T3/Gauss.md"), art: "skript" }];
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    const cm = await editor();
    const view = EditorView.findFromDOM(cm)!;
    const tippe = (text: string) => {
      for (const z of text) {
        const { from, to } = view.state.selection.main;
        const einfuegen = () =>
          view.state.update({ changes: { from, to, insert: z }, selection: { anchor: from + z.length }, userEvent: "input.type" });
        if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, from, to, z, einfuegen))) view.dispatch(einfuegen());
      }
    };
    act(() => {
      view.dispatch({ selection: { anchor: view.state.doc.length } });
      tippe("[[Gau");
    });
    for (let i = 0; i < 40 && !wurzel.querySelector(".cm-tooltip-autocomplete [role=option]"); i++) await warte(20);
    const optionen = [...wurzel.querySelectorAll(".cm-tooltip-autocomplete [role=option]")].map((o) => o.textContent);
    expect(optionen.some((o) => o?.includes("Gauss"))).toBe(true);
    // CodeMirror ignores Enter within `interactionDelay` (75 ms) after the popup opens.
    await warte(100);
    await act(async () => {
      const e = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      Object.defineProperty(e, "keyCode", { value: 13 });
      view.contentDOM.dispatchEvent(e);
    });
    expect(view.state.doc.toString()).toBe("Siehe [[Gauss]]");
  });

  it("reports the open Markdown file to the tutor and clears it for a PDF or on unmount", async () => {
    const a = api({ "id-T3/alt.md": "Inhalt\n" });
    await render(a);
    expect(offeneDatei()).toBeNull();
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    expect(offeneDatei()).toBe("id-T3/alt.md");
    await klick(knopf("Blatt 5.pdf"));
    expect(offeneDatei()).toBeNull();
    await klick(knopf("alt.md"));
    expect(offeneDatei()).toBe("id-T3/alt.md");
    act(() => root.unmount());
    expect(offeneDatei()).toBeNull();
  });

  it("writes PDF annotations through the opened Datei-Vault and file ID when two vaults share a name", async () => {
    const a = api();
    a.vaults.mockResolvedValue([
      { id: "a", name: "Vault-A", pfad: "/a" },
      { id: "b", name: "Vault-B", pfad: "/b" },
    ]);
    a.baum.mockImplementation(async (vault?: string): Promise<Baum> => ({
      dateien: [{ kennung: `id-${vault}-Uebung.pdf`, pfad: "Uebung.pdf", art: null, cortex: null, herkunft: null, da: true }],
      ordner: [],
      cortex: [],
      verschieben: [],
    }));
    await render(a);
    const knoepfe = [...wurzel.querySelectorAll("button")].filter((b) => b.textContent?.startsWith("Uebung.pdf"));
    expect(knoepfe).toHaveLength(2);
    await klick(knoepfe[1]);
    await klick(wurzel.querySelector("[data-testid='pdf-speichern']") as HTMLElement);
    expect(a.lesen).toHaveBeenLastCalledWith("b", "id-b-Uebung.pdf");
    expect(a.pdfSchreiben).toHaveBeenCalledTimes(1);
    expect(a.pdfSchreiben).toHaveBeenLastCalledWith("b", "id-b-Uebung.pdf", new Uint8Array([37, 80, 68, 70]), "s1");
  });

  it("opens a lesson in LektionDatei and plain markdown in MdDatei", async () => {
    const a = api({ "id-T3/Notiz.md": "Freier Notiztext" });
    const lektionDatei: Datei = {
      kennung: "id-T3/Lektionen/Gaußsches Gesetz.md",
      pfad: "T3/Lektionen/Gaußsches Gesetz.md",
      art: "lektion",
      cortex: "T3",
      herkunft: null,
      da: true,
    };
    const ohneKopf: Datei = {
      kennung: "id-T3/Lektionen/Ohne Kopf.md",
      pfad: "T3/Lektionen/Ohne Kopf.md",
      art: "lektion",
      cortex: "T3",
      herkunft: null,
      da: true,
    };
    a.baum.mockResolvedValue({
      dateien: [lektionDatei, ohneKopf, datei("T3/Notiz.md")],
      ordner: ["T3", "T3/Lektionen"],
      cortex: ["T3"],
      verschieben: ["T3"],
    });
    a.lektion.mockImplementation(async (_v: string, d: string) => {
      if (d === lektionDatei.kennung) {
        return {
          id: "01M7FC1Z788ZHBFX87S7E5DDQB",
          titel: "Gaußsches Gesetz",
          text: "## Kugeloberfläche und Fluss\n\nKernaussage sichtbar.",
        };
      }
      throw new Error("Lektions-Kopf fehlt");
    });

    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("Lektionen"));
    await klick(knopf("Gaußsches Gesetz.md"));
    expect(a.lektion).toHaveBeenCalledWith("a", lektionDatei.kennung);
    expect(wurzel.querySelector(".explorer-md-name")?.textContent).toBe("Gaußsches Gesetz");
    expect(wurzel.textContent).toContain("Kernaussage sichtbar.");
    expect(wurzel.querySelector(".cm-editor")).toBeNull();

    await klick(knopf("Notiz.md"));
    expect(a.textLesen).toHaveBeenCalledWith("a", "id-T3/Notiz.md");
    expect(wurzel.querySelector(".cm-editor")).not.toBeNull();

    // Missing lesson header falls back cleanly to MdDatei
    a.textLesen.mockResolvedValue("Ohne YAML-Kopf");
    await klick(knopf("Ohne Kopf.md"));
    expect(a.lektion).toHaveBeenCalledWith("a", ohneKopf.kennung);
    expect(a.textLesen).toHaveBeenCalledWith("a", ohneKopf.kennung);
    expect(wurzel.querySelector(".cm-editor")).not.toBeNull();
  });

  it("shows a real error instead of 'kein Whiteboard' when textLesen fails and opens .whiteboard on dblclick even before art is set (#1691)", async () => {
    const a = api({ "id-T3/Whiteboards/Ungeordnet.whiteboard": '{"brett":"B1","schema":1}' });
    const b = await a.baum("a");
    b.dateien = [
      ...b.dateien,
      {
        ...datei("T3/Whiteboards/Ungeordnet.whiteboard"),
        kennung: "id-T3/Whiteboards/Ungeordnet.whiteboard",
        art: null,
        cortex: "T3",
      },
      {
        ...datei("T3/Whiteboards/Defekt.whiteboard"),
        kennung: "id-T3/Whiteboards/Defekt.whiteboard",
        art: "whiteboard",
        cortex: "T3",
      },
    ];
    b.ordner = [...b.ordner, "T3/Whiteboards"];
    a.baum.mockResolvedValue(b);
    a.textLesen.mockImplementation(async (_v: string, d: string) => {
      if (d === "id-T3/Whiteboards/Defekt.whiteboard") throw new Error("Lesen fehlgeschlagen");
      return '{"brett":"B1","schema":1}';
    });
    const geheZu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <NavigationKontext.Provider value={{ geheZu } as unknown as Navigation}>
          <Explorer api={a} />
        </NavigationKontext.Provider>,
      ),
    );
    await klick(knopf("T3"));
    await klick(knopf("Whiteboards"));

    await klick(knopf("Defekt.whiteboard"));
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Lesen fehlgeschlagen");
    expect(wurzel.textContent).not.toContain("kein Whiteboard");

    await act(async () => {
      knopf("Ungeordnet.whiteboard").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    await warte(10);
    expect(a.brettOeffnen).toHaveBeenCalledWith("B1");
    expect(geheZu).toHaveBeenCalledWith("tutor");
  });

  it("flips and clamps the right-click context menu inside the viewport near the bottom/right edge (#1704)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/alt.md" ? { ...d, art: "notiz", cortex: "T3" } : d));
    a.baum.mockResolvedValue(b);

    const origW = Object.getOwnPropertyDescriptor(window, "innerWidth");
    const origH = Object.getOwnPropertyDescriptor(window, "innerHeight");
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1000 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList?.contains("explorer-kontext")) {
        const height = this.querySelector('[role="menuitemradio"]') ? 360 : 140;
        return { x: 0, y: 0, left: 0, top: 0, right: 190, bottom: height, width: 190, height, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    });

    try {
      await render(a);
      await klick(knopf("T3"));

      // Right-click near bottom-right corner on a filed note (with Art radios + Umbenennen): menu flips upward inside [8, 792].
      await act(async () => {
        knopf("alt.md")
          .closest(".baum-zeile")!
          .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 920, clientY: 740 }));
      });
      const m = wurzel.querySelector<HTMLElement>(".explorer-kontext")!;
      expect(Number.parseFloat(m.style.top)).toBe(740 - 360);
      expect(Number.parseFloat(m.style.top) + 360).toBeLessThanOrEqual(800 - 8);
      expect(Number.parseFloat(m.style.left)).toBe(1000 - 190 - 8);

      // Rename entry remains clickable after clamping.
      await klick([...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((btn) => btn.textContent?.includes("Umbenennen"))!);
      expect(wurzel.querySelector("[data-testid=baum-name]")).not.toBeNull();
    } finally {
      vi.restoreAllMocks();
      if (origW) Object.defineProperty(window, "innerWidth", origW);
      if (origH) Object.defineProperty(window, "innerHeight", origH);
    }
  });

  it("shows filename errors as a dismissible banner without hiding the open file editor (#1708)", async () => {
    const a = api({ "id-T3/alt.md": "Offener Inhalt bleibt sichtbar.\n" });
    a.verschieben.mockRejectedValue(new Error("Ungültiger Dateiname: Pfad außerhalb des Vaults"));
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    const cm = await editor();
    expect(cm.textContent).toContain("Offener Inhalt bleibt sichtbar.");

    // Rename open file to an invalid path; error banner must appear above the kept editor.
    const nameBtn = wurzel.querySelector<HTMLButtonElement>(".explorer-md-name button")!;
    await klick(nameBtn);
    const feld = wurzel.querySelector<HTMLInputElement>(".explorer-md [data-testid=baum-name]")!;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, "../boese_traversal");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());

    const banner = wurzel.querySelector<HTMLElement>('[data-testid="explorer-fehler"][role="alert"]');
    expect(banner?.textContent).toContain("Ungültiger Dateiname");
    expect(wurzel.querySelector(".explorer-md .cm-editor")?.textContent).toContain("Offener Inhalt bleibt sichtbar.");

    // Closing the banner keeps the open file intact.
    await klick(banner!.querySelector<HTMLButtonElement>('button[aria-label="Fehlermeldung schließen"]')!);
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')).toBeNull();
    expect(wurzel.querySelector(".explorer-md .cm-editor")?.textContent).toContain("Offener Inhalt bleibt sichtbar.");
  });

  it("stops Escape once when clearing the search field, and lets a second Escape bubble (#1765)", async () => {
    const a = api();
    await render(a);
    const suche = wurzel.querySelector<HTMLInputElement>('input[aria-label="Dateien suchen"]')!;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(suche, "alt");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(suche.value).toBe("alt");

    const fensterEsc = vi.fn();
    window.addEventListener("keydown", fensterEsc);
    try {
      const erster = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        suche.dispatchEvent(erster);
      });
      expect(suche.value).toBe("");
      expect(erster.defaultPrevented).toBe(true);
      expect(fensterEsc).not.toHaveBeenCalled();

      const zweiter = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        suche.dispatchEvent(zweiter);
      });
      expect(zweiter.defaultPrevented).toBe(false);
      expect(fensterEsc).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", fensterEsc);
    }
  });

  it("leaves the search field alone when Escape belongs to an IME composition", async () => {
    await render(api());
    const suche = wurzel.querySelector<HTMLInputElement>('input[aria-label="Dateien suchen"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(suche, "alt");
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const fensterEsc = vi.fn();
    window.addEventListener("keydown", fensterEsc);
    try {
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...ime });
        await act(async () => void suche.dispatchEvent(esc));
        expect(suche.value).toBe("alt");
        expect(esc.defaultPrevented).toBe(false);
      }
      expect(fensterEsc).not.toHaveBeenCalled();
      // Other keys of the composition still travel on.
      await act(async () => void suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true })));
      expect(fensterEsc).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", fensterEsc);
    }
  });

  it("handles extensionless files and dots in folder names properly (#1807)", async () => {
    expect(endung("1. Semester/README")).toBe("");
    expect(endung("md")).toBe("");
    expect(endung("pdf")).toBe("");
    expect(endung("T3/Blatt 5.PDF")).toBe("pdf");
    expect(endung(".hidden")).toBe("");

    const a = api();
    await render(a);
    await klick(knopf("Neue Notiz"));
    const feld = wurzel.querySelector<HTMLInputElement>('[data-testid="baum-name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "md");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    expect(a.notizAnlegen).toHaveBeenCalledWith("a", "md.md");
  });

  it("falls back when remembered folder/vault is gone and clears deleted open files (#1807)", async () => {
    sessionStorage.setItem(
      "lern.explorer",
      JSON.stringify({
        auf: [],
        offen: { vault: "a", datei: datei("T3/geloescht.md") },
        hier: { vault: "a", pfad: "Weg/Ordner" },
      }),
    );
    const a = api();
    await render(a);

    // Deleted file is cleared instead of staying open in a broken state.
    expect(wurzel.querySelector(".explorer-leer")?.textContent).toContain("Wähle links eine Datei.");

    // Top-bar "Neue Notiz" falls back to the vault root instead of opening an invisible input.
    await klick(knopf("Neue Notiz"));
    expect(wurzel.querySelector('[data-testid="baum-name"]')).not.toBeNull();
  });

  it("stops Escape propagation when closing the right-click context menu (#1807)", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    await act(async () => {
      knopf("alt.md").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 }));
    });
    expect(wurzel.querySelector(".explorer-kontext")).not.toBeNull();

    const fensterEsc = vi.fn();
    window.addEventListener("keydown", fensterEsc);
    try {
      const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      await act(async () => {
        document.dispatchEvent(esc);
      });
      expect(wurzel.querySelector(".explorer-kontext")).toBeNull();
      expect(esc.defaultPrevented).toBe(true);
      expect(fensterEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", fensterEsc);
    }
  });

  it("stays in Dateien when starting a lesson or exercise via right-click context menu (VR1821)", async () => {
    const a = api();
    const b = await a.baum("a");
    b.dateien = b.dateien.map((d) => (d.pfad === "T3/Blatt 5.pdf" ? { ...d, cortex: "T3" } : d));
    const geheZu = vi.fn();
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <NavigationKontext.Provider value={{ geheZu } as unknown as Navigation}>
          <Explorer api={a} />
        </NavigationKontext.Provider>,
      ),
    );
    await klick(knopf("T3"));

    const menueKnopf = (text: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((b) =>
        b.textContent?.includes(text),
      )!;

    await act(async () => {
      knopf("Blatt 5.pdf").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 }));
    });
    await klick(menueKnopf("Übung erstellen"));
    expect(lektionFenster.zustand()).toEqual({ datei: "id-T3/Blatt 5.pdf", cortex: "T3", uebung: true });
    expect(geheZu).not.toHaveBeenCalled();
    lektionFenster.schliesse();

    await act(async () => {
      knopf("Blatt 5.pdf").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 }));
    });
    await klick(menueKnopf("Lektion erstellen"));
    expect(lektionFenster.zustand()).toEqual({ datei: "id-T3/Blatt 5.pdf", cortex: "T3" });
    expect(geheZu).not.toHaveBeenCalled();
    lektionFenster.schliesse();
  });

  it("lets the learner type a 4-digit year digit by digit in CortexEinrichten", async () => {
    const a = api();
    await render(a);
    const eintraege = (m: HTMLElement) => [...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
    await klick(eintraege(await rechtsklick("00_Inbox")).find((b) => b.textContent?.includes("Zum Cortex machen"))!);
    const fenster = () => document.querySelector<HTMLElement>("[aria-label='Cortex einrichten: 00_Inbox']")!;
    const weiter = () =>
      [...fenster().querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent === "Weiter" || b.textContent === "Cortex anlegen",
      )!;
    // Step 1 -> Step 2 (Quellen & Altprüfungen)
    await klick(weiter());

    const jahrFeld = fenster().querySelector<HTMLInputElement>("input.cortex-start-jahr")!;
    const tippe = async (wert: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(jahrFeld, wert);
        jahrFeld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    await tippe("2");
    expect(jahrFeld.value).toBe("2");
    await tippe("20");
    expect(jahrFeld.value).toBe("20");
    await tippe("2024");
    expect(jahrFeld.value).toBe("2024");

    // Step 2 -> 3 -> 4 -> 5 -> Save
    await klick(weiter());
    await klick(weiter());
    await klick(weiter());
    await klick(weiter());
    expect(a.cortexEinrichten).toHaveBeenCalledWith(
      "a",
      "00_Inbox",
      expect.objectContaining({
        altpruefungen: [expect.objectContaining({ jahr: 2024 })],
      }),
    );
  });

  it("ignores stale laden() responses when a newer tree finished earlier", async () => {
    const a = api();
    let ersterBaum!: (b: Baum) => void;
    const altBaum: Baum = { dateien: [datei("T3/alt.md")], ordner: ["T3"], cortex: ["T3"], verschieben: ["T3"] };
    const neuBaum: Baum = {
      dateien: [datei("T3/alt.md"), datei("T3/neu.md")],
      ordner: ["T3"],
      cortex: ["T3"],
      verschieben: ["T3"],
    };
    a.baum
      .mockImplementationOnce(() => new Promise<Baum>((resolve) => (ersterBaum = resolve)))
      .mockImplementationOnce(async () => neuBaum);

    await render(a);
    // Trigger a second load (e.g. DATEIEN_GEAENDERT) that finishes before the first one.
    await act(async () => {
      window.dispatchEvent(new Event("lern:dateien-geaendert"));
      await Promise.resolve();
      await Promise.resolve();
    });
    await klick(knopf("T3"));
    await klick(knopf("neu.md"));
    expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("neu.md");

    // Now the older response resolves and must not overwrite the newer tree or close neu.md.
    await act(async () => {
      ersterBaum(altBaum);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("neu.md");
    expect(knopf("neu.md")).toBeDefined();
  });

  it("does not create a conflict copy on a plain write error when navigating away", async () => {
    const a = api({ "id-T3/alt.md": "alt" });
    a.textSchreiben.mockRejectedValue(new Error("Kein Schreibzugriff"));
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("alt.md"));
    const view = EditorView.findFromDOM(await editor())!;
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: " neu" } }));
    await klick(knopf("Blatt 5.pdf"));
    await warte(50);
    expect(a.notizAnlegen).not.toHaveBeenCalled();
  });

  it("does not write back immediately or on unmount after loading the external version", async () => {
    const a = api();
    await tippeNachAenderungVonAussen(a);
    await warte(900);
    a.textSchreiben.mockClear();
    await klick(knopf("Andere Fassung laden"));
    await warte(900);
    expect(a.textSchreiben).not.toHaveBeenCalled();
    await klick(knopf("Blatt 5.pdf"));
    await warte(50);
    expect(a.textSchreiben).not.toHaveBeenCalled();
  });

  it("shows the cached file tree immediately on remount and refreshes silently without flickering or resetting UI (#2406)", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    expect(knopf("Blatt 5.pdf")).toBeDefined();

    // Switch away (unmount), then return while the background refresh is still pending.
    act(() => root.unmount());
    let loeseVaults!: (v: { id: string; name: string; pfad: string | null }[]) => void;
    let loeseBaum!: (b: Baum) => void;
    a.vaults.mockImplementationOnce(() => new Promise((r) => (loeseVaults = r)));
    a.baum.mockImplementationOnce(() => new Promise((r) => (loeseBaum = r)));

    root = createRoot(wurzel);
    await act(async () => root.render(<Explorer api={a} />));

    // Cached tree is visible right away with no loading flicker even past 200 ms.
    expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
    expect(knopf("T3").getAttribute("aria-expanded")).toBe("true");
    expect(knopf("Blatt 5.pdf")).toBeDefined();
    await warte(220);
    expect(wurzel.textContent).not.toContain("Die Dateien werden gelesen");

    // Silent background refresh brings a new file incrementally without collapsing T3.
    await act(async () => {
      loeseVaults([{ id: "a", name: "Studium", pfad: "/uni" }]);
      await Promise.resolve();
    });
    await act(async () => {
      loeseBaum({
        dateien: [datei("T3/Blatt 5.pdf"), datei("T3/alt.md"), datei("T3/fehlt.pdf", false), datei("T3/frisch.md")],
        ordner: ["T3", "00_Inbox"],
        cortex: ["T3"],
        verschieben: ["T3"],
      });
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(knopf("T3").getAttribute("aria-expanded")).toBe("true");
    expect(knopf("frisch.md")).toBeDefined();

    // A failing silent background refresh keeps the cached tree visible instead of replacing it with an error screen.
    act(() => root.unmount());
    a.vaults.mockRejectedValueOnce(new Error("kurz weg"));
    root = createRoot(wurzel);
    await act(async () => root.render(<Explorer api={a} />));
    expect(wurzel.querySelector("h2")?.textContent).toBe("Studium");
    expect(knopf("frisch.md")).toBeDefined();
    expect(wurzel.querySelector('[role="alert"]')).toBeNull();
  });

  it("comes back to the same place in the tree (3051)", async () => {
    const a = api();
    await render(a);
    const baum = () => wurzel.querySelector<HTMLElement>("[data-testid=explorer-baum]")!;
    act(() => {
      baum().scrollTop = 240;
      baum().dispatchEvent(new Event("scroll"));
    });
    act(() => root.unmount());
    root = createRoot(wurzel);
    await act(async () => root.render(<Explorer api={a} />));
    expect(baum().scrollTop).toBe(240);
  });

  it("shows newly created notes and folders in the tree immediately before the background refresh finishes (#2411)", async () => {
    const a = api();
    await render(a);

    // Defer the tree refresh after creation so we prove optimistic immediate visibility.
    let loeseBaumNotiz!: (b: Baum) => void;
    a.baum.mockImplementationOnce(() => new Promise((r) => (loeseBaumNotiz = r)));

    await klick(knopf("Neu in 00_Inbox"));
    await klick(knopf("Notiz"));
    await tippeName("Sofort");

    expect(a.notizAnlegen).toHaveBeenCalledWith("a", "00_Inbox/Sofort.md");
    expect(knopf("00_Inbox").getAttribute("aria-expanded")).toBe("true");
    expect(knopf("Sofort.md")).toBeDefined();
    expect(wurzel.querySelector("[aria-current=page]")?.textContent).toBe("Sofort.md");

    await act(async () => {
      loeseBaumNotiz({
        dateien: [
          datei("T3/Blatt 5.pdf"),
          datei("T3/alt.md"),
          datei("T3/fehlt.pdf", false),
          { ...datei("00_Inbox/Sofort.md"), art: "notiz" },
        ],
        ordner: ["T3", "00_Inbox"],
        cortex: ["T3"],
        verschieben: ["T3"],
      });
      await Promise.resolve();
    });

    // Now create a subfolder via „Neu in 00_Inbox“ → „Ordner“ with a deferred tree refresh.
    let loeseBaumOrdner!: (b: Baum) => void;
    a.baum.mockImplementationOnce(() => new Promise((r) => (loeseBaumOrdner = r)));

    await klick(knopf("Neu in 00_Inbox"));
    await klick(knopf("Ordner"));
    await tippeName("Unterordner");

    expect(a.ordnerAnlegen).toHaveBeenCalledWith("a", "00_Inbox/Unterordner");
    expect(knopf("00_Inbox").getAttribute("aria-expanded")).toBe("true");
    expect(knopf("Unterordner")).toBeDefined();

    await act(async () => {
      loeseBaumOrdner({
        dateien: [
          datei("T3/Blatt 5.pdf"),
          datei("T3/alt.md"),
          datei("T3/fehlt.pdf", false),
          { ...datei("00_Inbox/Sofort.md"), art: "notiz" },
        ],
        ordner: ["T3", "00_Inbox", "00_Inbox/Unterordner"],
        cortex: ["T3"],
        verschieben: ["T3"],
      });
      await Promise.resolve();
    });
    expect(knopf("Unterordner")).toBeDefined();
  });

  it("dispatches DATEIEN_GEAENDERT on note creation and rename without self-reloading (#3030)", async () => {
    const a = api();
    await render(a);
    const geaendert = vi.fn();
    window.addEventListener("lern:dateien-geaendert", geaendert);
    try {
      const vorNotizVaults = a.vaults.mock.calls.length;
      await klick(knopf("Neu in 00_Inbox"));
      await klick(knopf("Notiz"));
      await tippeName("Kurze Meinung");
      expect(a.notizAnlegen).toHaveBeenCalledWith("a", "00_Inbox/Kurze Meinung.md");
      expect(geaendert).toHaveBeenCalledTimes(1);
      // Explorer itself skips its own event and only refreshes the affected vault.
      expect(a.vaults.mock.calls.length).toBe(vorNotizVaults);

      const menue = await rechtsklick("Kurze Meinung.md");
      await klick([...menue.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent?.includes("Umbenennen"))!);
      await tippeName("Kruze Meinung.md");
      expect(a.verschieben).toHaveBeenCalledWith("a", "id-00_Inbox/Kurze Meinung.md", "00_Inbox/Kruze Meinung.md");
      expect(geaendert).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener("lern:dateien-geaendert", geaendert);
    }
  });

  it("clears cached tree on external DATEIEN_GEAENDERT while unmounted so new .md files load fresh (#3030)", async () => {
    const a = api();
    await render(a);
    act(() => root.unmount());

    // Simulate a new .md note created from the whiteboard while Explorer is closed.
    window.dispatchEvent(new Event("lern:dateien-geaendert"));
    let loeseBaum!: (b: Baum) => void;
    a.baum.mockImplementationOnce(() => new Promise((r) => (loeseBaum = r)));
    root = createRoot(wurzel);
    await act(async () => root.render(<Explorer api={a} />));
    // Must not render the stale cached tree before the fresh one resolves.
    expect(wurzel.textContent).not.toContain("T3");
    await act(async () => {
      loeseBaum({
        dateien: [datei("T3/alt.md"), datei("T3/Whiteboards/Kruze Meinung.md")],
        ordner: ["T3", "T3/Whiteboards"],
        cortex: ["T3"],
        verschieben: ["T3"],
      });
      await Promise.resolve();
    });
    expect(knopf("T3")).toBeDefined();
    await klick(knopf("T3"));
    await klick(knopf("Whiteboards"));
    expect(knopf("Kruze Meinung.md")).toBeDefined();
  });

  it("offers 'In anderem Programm öffnen' in a file's right-click menu (not on folders) and reports opener errors (#2417)", async () => {
    const a = api();
    await render(a);

    // Folders must not show 'In anderem Programm öffnen'.
    const ordnerMenue = await rechtsklick("00_Inbox");
    expect(ordnerMenue.textContent).not.toContain("In anderem Programm öffnen");

    await klick(knopf("T3"));
    const dateiMenue = await rechtsklick("Blatt 5.pdf");
    const externKnopf = [...dateiMenue.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) =>
      b.textContent?.includes("In anderem Programm öffnen"),
    );
    expect(externKnopf).toBeDefined();
    await klick(externKnopf!);
    expect(a.externOeffnen).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf");
    expect(wurzel.querySelector(".explorer-kontext")).toBeNull();

    // If the OS opener fails, the dismissible error banner shows the error.
    a.externOeffnen.mockRejectedValueOnce(new Error("Kein Programm zugeordnet"));
    const nochmal = await rechtsklick("Blatt 5.pdf");
    const knopfNochmal = [...nochmal.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) =>
      b.textContent?.includes("In anderem Programm öffnen"),
    )!;
    await klick(knopfNochmal);
    await warte(10);
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("Kein Programm zugeordnet");
  });

  it("offers 'Im Ordner anzeigen' directly below 'In anderem Programm öffnen' on files (not folders), adapts to Windows and EN, and reports errors (FB2549)", async () => {
    const uaSpy = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64)");
    try {
      const a = api();
      await render(a);

      // Folders must not show reveal entries.
      const ordnerMenue = await rechtsklick("00_Inbox");
      expect(ordnerMenue.textContent).not.toContain("Im Ordner anzeigen");
      expect(ordnerMenue.textContent).not.toContain("Im Explorer anzeigen");

      await klick(knopf("T3"));
      const dateiMenue = await rechtsklick("Blatt 5.pdf");
      const items = [...dateiMenue.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
      const externIdx = items.findIndex((b) => b.textContent?.includes("In anderem Programm öffnen"));
      const ordnerIdx = items.findIndex((b) => b.textContent?.includes("Im Ordner anzeigen"));
      expect(externIdx).toBeGreaterThanOrEqual(0);
      expect(ordnerIdx).toBe(externIdx + 1);
      await klick(items[ordnerIdx]);
      expect(a.imOrdnerAnzeigen).toHaveBeenCalledWith("a", "id-T3/Blatt 5.pdf");
      expect(wurzel.querySelector(".explorer-kontext")).toBeNull();

      // If revealing fails, the dismissible error banner shows the error.
      a.imOrdnerAnzeigen.mockRejectedValueOnce(new Error("Dateimanager nicht gefunden"));
      const nochmal = await rechtsklick("Blatt 5.pdf");
      const knopfNochmal = [...nochmal.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) =>
        b.textContent?.includes("Im Ordner anzeigen"),
      )!;
      await klick(knopfNochmal);
      await warte(10);
      expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("Dateimanager nicht gefunden");

      // Windows shows "Im Explorer anzeigen" in German.
      uaSpy.mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
      const winMenue = await rechtsklick("Blatt 5.pdf");
      expect([...winMenue.querySelectorAll("[role=menuitem]")].some((b) => b.textContent?.includes("Im Explorer anzeigen"))).toBe(true);

      // English shows "Show in folder".
      await act(async () => setzeAppSprache("en"));
      const enMenue = await rechtsklick("Blatt 5.pdf");
      expect([...enMenue.querySelectorAll("[role=menuitem]")].some((b) => b.textContent?.includes("Show in folder"))).toBe(true);
    } finally {
      setzeAppSprache("de");
      uaSpy.mockRestore();
    }
  });

  it("shows file-type badges in the tree and previews DOCX, PPTX and code files (FB2416)", async () => {
    const a = api({
      "id-T3/Skript.docx": "# Kapitel\n\nText im Skript",
      "id-T3/rechnung.py": "print('hi')\n",
    });
    const original = await a.baum("a");
    a.baum.mockResolvedValue({
      ...original,
      dateien: [
        ...original.dateien,
        { ...datei("T3/Skript.docx"), cortex: "T3" },
        datei("T3/rechnung.py"),
      ],
    });
    await render(a);
    await klick(knopf("T3"));

    expect(wurzel.querySelector('.explorer-typ-badge[data-typ="pdf"]')?.textContent).toBe("pdf");
    expect(wurzel.querySelector('.explorer-typ-badge[data-typ="docx"]')?.textContent).toBe("docx");
    expect(wurzel.querySelector('.explorer-typ-badge[data-typ="py"]')?.textContent).toBe("py");
    expect(wurzel.querySelector('.explorer-typ-badge[data-typ="md"]')).toBeNull();

    await klick(wurzel.querySelector<HTMLElement>('.explorer-typ-badge[data-typ="docx"]')!);
    await warte(10);
    expect(a.textLesen).toHaveBeenCalledWith("a", "id-T3/Skript.docx");
    expect(wurzel.querySelector(".explorer-dokument-fliesstext h3")?.textContent).toBe("Kapitel");
    expect(
      [...wurzel.querySelectorAll(".explorer-dokument-aktionen button")].some((b) =>
        b.textContent?.includes("Lektion") || b.textContent?.includes("Übung"),
      ),
    ).toBe(false);

    await klick(knopf("rechnung.py"));
    await warte(10);
    expect(a.textLesen).toHaveBeenCalledWith("a", "id-T3/rechnung.py");
    expect(wurzel.querySelector(".explorer-dokument-code code")?.textContent).toBe("print('hi')\n");

    const extern = [...wurzel.querySelectorAll<HTMLButtonElement>(".explorer-dokument-aktionen button")].find((b) =>
      b.textContent?.includes("Extern öffnen"),
    );
    expect(extern).toBeDefined();
    await klick(extern!);
    expect(a.externOeffnen).toHaveBeenCalledWith("a", "id-T3/rechnung.py");
  });

  it("opens a .tex file in the LaTeX workspace, not in the document preview (L3)", async () => {
    const a = api();
    const b = await a.baum("a");
    a.baum.mockResolvedValue({ ...b, dateien: [...b.dateien, datei("T3/Pendel/main.tex")], ordner: [...b.ordner, "T3/Pendel"] });
    await render(a);
    await klick(knopf("T3"));
    await klick(knopf("Pendel"));
    await klick(knopf("main.tex"));
    await warte(10);
    expect(latex.latexApi.laden).toHaveBeenCalledWith("/uni/T3/Pendel/main.tex");
    expect(wurzel.querySelector(".latex-flaeche")).not.toBeNull();
    expect(wurzel.querySelector(".explorer-dokument")).toBeNull();
  });

  it("makes a new LaTeX project from the folder's plus, reads it in and opens main.tex (L3)", async () => {
    const a = api();
    const b = await a.baum("a");
    latex.latexApi.anlegen.mockImplementation(async () => {
      a.baum.mockResolvedValue({ ...b, dateien: [...b.dateien, datei("00_Inbox/Pendel/main.tex")], ordner: [...b.ordner, "00_Inbox/Pendel"] });
      return { hauptdatei: "main.tex" };
    });
    await render(a);
    // Without any .tex yet the right side offers the first project (empty state).
    expect(wurzel.textContent).toContain("Noch keine LaTeX-Projekte");
    await klick(knopf("Neu in 00_Inbox"));
    await klick(knopf("Neues LaTeX-Projekt"));
    const feld = document.body.querySelector<HTMLInputElement>(".latex-neu input[type='text']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "Pendel");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await klick(document.body.querySelector(".latex-neu button[type='submit']")!);
    await warte(10);
    expect(latex.latexApi.anlegen).toHaveBeenCalledWith("/uni/00_Inbox/Pendel", "Pendel", "laborprotokoll");
    expect(latex.latexApi.einlesen).toHaveBeenCalledWith("a");
    expect(latex.latexApi.laden).toHaveBeenCalledWith("/uni/00_Inbox/Pendel/main.tex");
    expect(document.body.querySelector(".latex-neu")).toBeNull();
  });

  it("opens the cleanup view from the top Aufräumen button and folder context menu (D2)", async () => {
    const a = api();
    await render(a);
    await klick(knopf("Aufräumen"));
    await warte(10);
    expect(wurzel.querySelector(".sortieren-ansicht")).not.toBeNull();
    expect(wurzel.textContent).toContain("Keine offenen Sortier-Vorschläge");

    // Folder context menu opens cleanup scoped to that folder
    const m = await rechtsklick("00_Inbox");
    const punkt = [...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) =>
      b.textContent?.includes("Ordner einsortieren lassen"),
    )!;
    await klick(punkt);
    await warte(10);
    expect(wurzel.querySelector(".sortieren-kopf-titel")?.textContent).toContain("00_Inbox/");
  });

  it("keeps the undo banner when opening a file or switching folders in the same vault (D2)", async () => {
    sortieren.sortierenApi.planLesen
      .mockResolvedValueOnce({
        lauf_id: "l1",
        vault: "a",
        erstellt_am: "",
        eintraege: [
          {
            datei: "id-00_Inbox/Blatt.pdf",
            quelle: "00_Inbox/Blatt.pdf",
            ziel: "T3/Blatt.pdf",
            art: "uebungsblatt",
            herkunft: null,
            begruendung: "Regel",
            neuer_ordner: false,
            duplikat_von: null,
            freigabe_fehler: null,
            kollision_vorschlag: null,
          },
        ],
      })
      .mockResolvedValue(null);
    sortieren.sortierenApi.anwenden.mockResolvedValueOnce({
      lauf_id: "lauf-undo-1",
      verschoben: 1,
      angelegte_ordner: [],
    });
    const a = api();
    await render(a);

    await klick(knopf("Aufräumen"));
    await warte(10);
    const anwendenBtn = [...wurzel.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Ausgewählte anwenden (1)"),
    )!;
    await klick(anwendenBtn);
    await warte(10);
    expect(wurzel.querySelector('[data-testid="sortieren-undo"]')?.textContent).toContain("Alles rückgängig machen");

    // Open a file in the tree, which closes the cleanup view.
    await klick(knopf("T3"));
    await klick(knopf("Blatt 5.pdf"));
    await warte(10);
    expect(wurzel.querySelector(".sortieren-ansicht")).toBeNull();

    // Reopen cleanup view via top button -> undo banner is still reachable.
    await klick(knopf("Aufräumen"));
    await warte(10);
    expect(wurzel.querySelector('[data-testid="sortieren-undo"]')?.textContent).toContain("Alles rückgängig machen");

    // Switch to another folder via context menu -> undo banner still stays visible.
    const m = await rechtsklick("00_Inbox");
    const punkt = [...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) =>
      b.textContent?.includes("Ordner einsortieren lassen"),
    )!;
    await klick(punkt);
    await warte(10);
    const undoBtn = [...wurzel.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Alles rückgängig machen",
    )!;
    expect(undoBtn).toBeTruthy();

    await klick(undoBtn);
    await warte(10);
    expect(sortieren.sortierenApi.rueckgaengig).toHaveBeenCalledWith("a", "lauf-undo-1");
    expect(wurzel.querySelector('[data-testid="sortieren-undo"]')?.textContent).toContain("rückgängig gemacht");
  });

  it("debounces rapid tree search typing and resets immediately when cleared (#2642)", async () => {
    const a = api();
    await render(a);
    vi.useFakeTimers();
    try {
      const suche = wurzel.querySelector<HTMLInputElement>('input[aria-label="Dateien suchen"]')!;
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      const zeilenTexte = () => [...wurzel.querySelectorAll(".explorer-baum .baum-titel, .explorer-baum .baum-notiz")].map((n) => n.textContent);

      // Before debounce expires, rapid keystrokes do not refilter the tree yet.
      await act(async () => {
        setze.call(suche, "b");
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(EXPLORER_SUCH_DEBOUNCE_MS - 30);
      });
      await act(async () => {
        setze.call(suche, "blatt");
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(zeilenTexte()).not.toContain("Blatt 5.pdf");

      // After debounce expires, only matching files and their ancestor folders are shown.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(EXPLORER_SUCH_DEBOUNCE_MS);
      });
      expect(zeilenTexte()).toContain("Blatt 5.pdf");
      expect(zeilenTexte()).not.toContain("Skript.pdf");

      // Clearing resets immediately without waiting for the debounce timer.
      await act(async () => {
        setze.call(suche, "");
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(zeilenTexte()).toContain("T3");
      expect(zeilenTexte()).not.toContain("Blatt 5.pdf");
    } finally {
      vi.useRealTimers();
    }
  });

  it("blocks invalid Windows filenames when creating notes or folders and shows a clear hint (#2666)", async () => {
    const a = api();
    await render(a);
    const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    await klick(knopf("Neue Notiz"));
    let feld = wurzel.querySelector("[data-testid=baum-name]") as HTMLInputElement;
    await act(async () => {
      setze.call(feld, "CON");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    expect(a.notizAnlegen).not.toHaveBeenCalled();
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("reserviert");

    await klick(knopf("Neuer Ordner"));
    feld = wurzel.querySelector("[data-testid=baum-name]") as HTMLInputElement;
    await act(async () => {
      setze.call(feld, "Ordner:Test");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    expect(a.ordnerAnlegen).not.toHaveBeenCalled();
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("nicht erlaubt");
  });

  it("blocks invalid filenames during tree inline rename without calling verschieben (#2666)", async () => {
    const a = api();
    await render(a);
    await klick(knopf("T3"));
    const blatt = knopf("Blatt 5.pdf")!;
    await act(async () => {
      blatt.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 40, clientY: 40 }));
    });
    const m = document.body.querySelector("[role=menu]")!;
    await klick([...m.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((b) => b.textContent?.includes("Umbenennen"))!);
    const feld = wurzel.querySelector("[data-testid=baum-name]") as HTMLInputElement;
    await act(async () => {
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setze.call(feld, "Blatt 6.");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    expect(a.verschieben).not.toHaveBeenCalled();
    expect(wurzel.querySelector('[data-testid="explorer-fehler"]')?.textContent).toContain("Leerzeichen oder Punkt");
  });

  describe("split view (EXP-SPLIT)", () => {
    const spalten = () => [...wurzel.querySelectorAll<HTMLElement>(".explorer-spalte")];
    const namen = () => spalten().map((s) => s.querySelector(".explorer-spalte-name")?.textContent);
    const aktiv = () => spalten().findIndex((s) => s.getAttribute("aria-current") === "true");
    const beruehre = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    const eintrag = (m: HTMLElement, text: string) => [...m.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;

    /** Blatt 5.pdf on the left, alt.md on the right and active. */
    async function geteilt(a = api({ "id-T3/alt.md": "Inhalt\n" })) {
      await render(a);
      await klick(knopf("T3"));
      await klick(knopf("Blatt 5.pdf"));
      await klick(eintrag(await rechtsklick("alt.md"), "Nebeneinander öffnen"));
      return a;
    }

    it("opens and closes the split from the button in the head, the open file stays", async () => {
      await render(api());
      await klick(knopf("T3"));
      await klick(knopf("Blatt 5.pdf"));
      expect(wurzel.querySelector(".explorer-spalte-kopf")).toBeNull();
      const pdf = wurzel.querySelector("[data-testid=pdf]");
      expect(knopf("Nebeneinander").title).toBe("Nebeneinander");
      await klick(knopf("Nebeneinander"));
      expect(namen()).toEqual(["Blatt 5.pdf", "Leer"]);
      expect(aktiv()).toBe(1);
      // The empty column is closed; the PDF is never loaded again.
      await klick(knopf("Split schließen"));
      expect(spalten()).toHaveLength(1);
      expect(wurzel.querySelector(".explorer-spalte-kopf")).toBeNull();
      expect(wurzel.querySelector("[data-testid=pdf]")).toBe(pdf);
    });

    it("opens a file beside the open one from its right-click menu", async () => {
      await geteilt();
      await editor();
      expect(namen()).toEqual(["Blatt 5.pdf", "alt.md"]);
      expect(spalten()[0].querySelector("[data-testid=pdf]")).not.toBeNull();
      expect(spalten()[1].querySelector(".explorer-md")).not.toBeNull();
      expect(aktiv()).toBe(1);
    });

    it("leaves a free column beside when nothing or the same file is open", async () => {
      await render(api());
      await klick(knopf("T3"));
      await klick(eintrag(await rechtsklick("Blatt 5.pdf"), "Nebeneinander öffnen"));
      expect(namen()).toEqual(["Blatt 5.pdf", "Leer"]);
      expect(aktiv()).toBe(1);
      await klick(knopf("Split schließen"));
      await klick(eintrag(await rechtsklick("Blatt 5.pdf"), "Nebeneinander öffnen"));
      expect(namen()).toEqual(["Blatt 5.pdf", "Leer"]);
      expect(aktiv()).toBe(1);
    });

    it("opens a file from the tree in the active column; pointer or focus in a column makes it active", async () => {
      const a = api();
      const b = await a.baum("a");
      b.dateien = [...b.dateien, datei("T3/zwei.pdf"), datei("T3/drei.pdf")];
      await geteilt(a);
      await beruehre(spalten()[0].querySelector("[data-testid=pdf]")!);
      expect(aktiv()).toBe(0);
      expect(spalten()[0].textContent).toContain("aktiv");
      expect(spalten()[1].querySelector(".explorer-spalte-kopf")!.textContent).not.toContain("aktiv");
      await klick(knopf("zwei.pdf"));
      expect(namen()).toEqual(["zwei.pdf", "alt.md"]);
      await act(async () => void spalten()[1].querySelector("button")!.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
      expect(aktiv()).toBe(1);
      await klick(knopf("drei.pdf"));
      expect(namen()).toEqual(["zwei.pdf", "drei.pdf"]);
    });

    it("never shows one file twice: opening it again makes its column active", async () => {
      await geteilt();
      await klick(knopf("Blatt 5.pdf"));
      expect(namen()).toEqual(["Blatt 5.pdf", "alt.md"]);
      expect(aktiv()).toBe(0);
    });

    it("closes either column with its own button and keeps the other file open and reported to the tutor", async () => {
      await geteilt();
      const text = await editor();
      await beruehre(knopf("Spalte schließen: Blatt 5.pdf"));
      await klick(knopf("Spalte schließen: Blatt 5.pdf"));
      expect(spalten()).toHaveLength(1);
      expect(wurzel.querySelector("[data-testid=pdf]")).toBeNull();
      // The same editor, not a fresh one: nothing typed is lost.
      expect(wurzel.querySelector(".cm-editor")).toBe(text);
      expect(offeneDatei()).toBe("id-T3/alt.md");
      // And it can be split again, with the kept file on the left.
      await klick(eintrag(await rechtsklick("Blatt 5.pdf"), "Nebeneinander öffnen"));
      expect(namen()).toEqual(["alt.md", "Blatt 5.pdf"]);
    });

    it("reports the Markdown file of the active column to the tutor", async () => {
      await geteilt();
      expect(offeneDatei()).toBe("id-T3/alt.md");
      await beruehre(spalten()[0]);
      expect(offeneDatei()).toBeNull();
      await beruehre(spalten()[1]);
      expect(offeneDatei()).toBe("id-T3/alt.md");
    });

    it("keeps reporting the active file when the Markdown file in the other column is deleted", async () => {
      const a = api();
      const b = await a.baum("a");
      b.dateien = [...b.dateien, datei("T3/b.md")];
      await geteilt(a);
      await beruehre(spalten()[0]);
      await klick(knopf("b.md"));
      expect(namen()).toEqual(["b.md", "alt.md"]);
      expect(offeneDatei()).toBe("id-T3/b.md");
      b.dateien = b.dateien.filter((d) => d.pfad !== "T3/alt.md");
      await act(async () => void window.dispatchEvent(new Event("lern:dateien-geaendert")));
      expect(namen()).toEqual(["b.md", "Leer"]);
      expect(offeneDatei()).toBe("id-T3/b.md");
    });

    it("reports an active lesson, and not one in the other column that falls back to the editor", async () => {
      const a = api();
      const b = await a.baum("a");
      b.dateien = [...b.dateien, { ...datei("T3/intro.md"), art: "lektion" }];
      let ohneKopf = () => {};
      a.lektion = vi.fn(() => new Promise<never>((_, nein) => (ohneKopf = () => nein(new Error("Lektions-Kopf fehlt")))));
      await geteilt(a);
      await klick(eintrag(await rechtsklick("intro.md"), "Nebeneinander öffnen"));
      const lektion = namen().indexOf("intro.md");
      expect(aktiv()).toBe(lektion);
      expect(offeneDatei()).toBe("id-T3/intro.md");
      await klick(knopf("alt.md"));
      expect(namen()).toContain("intro.md");
      expect(offeneDatei()).toBe("id-T3/alt.md");
      await act(async () => ohneKopf());
      expect(spalten()[lektion].querySelector(".explorer-md")).not.toBeNull();
      expect(offeneDatei()).toBe("id-T3/alt.md");
    });

    it("keeps both files and the active side over a change of page", async () => {
      const a = await geteilt();
      await beruehre(spalten()[0]);
      act(() => root.unmount());
      root = createRoot(wurzel);
      await act(async () => root.render(<Explorer api={a} />));
      expect(namen()).toEqual(["Blatt 5.pdf", "alt.md"]);
      expect(aktiv()).toBe(0);
    });

    it("keeps a rename and a deletion of the file in the other column up to date", async () => {
      const a = await geteilt();
      await beruehre(spalten()[0]);
      await klick(eintrag(await rechtsklick("alt.md"), "Umbenennen"));
      await tippeName("neu.md");
      expect(namen()).toEqual(["Blatt 5.pdf", "neu.md"]);
      const b = await a.baum("a");
      b.dateien = b.dateien.filter((d) => d.pfad !== "T3/neu.md");
      await act(async () => void window.dispatchEvent(new Event("lern:dateien-geaendert")));
      expect(namen()).toEqual(["Blatt 5.pdf", "Leer"]);
      expect(wurzel.querySelector("[data-testid=pdf]")).not.toBeNull();
    });

    it("moves the divider with the keys and remembers it on this device", async () => {
      await geteilt();
      const griff = wurzel.querySelector("[aria-label='Breite der Spalten anpassen']") as HTMLElement;
      const anteil = () => (wurzel.querySelector(".explorer-spalten") as HTMLElement).style.getPropertyValue("--split-rechts");
      expect(anteil()).toBe("50%");
      await act(async () => griff.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })));
      expect(anteil()).toBe("55%");
      expect(localStorage.getItem("lern.explorerSplit")).toBe("55");
      await act(async () => griff.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
      expect(anteil()).toBe("50%");
    });

    it("reloads a .tex file the tutor changed in the column that is not active, with its undo bar", async () => {
      const a = api();
      const b = await a.baum("a");
      b.dateien = [...b.dateien, datei("T3/main.tex")];
      await render(a);
      await klick(knopf("T3"));
      await klick(knopf("main.tex"));
      await klick(eintrag(await rechtsklick("Blatt 5.pdf"), "Nebeneinander öffnen"));
      await warte(10);
      const vorher = latex.latexApi.laden.mock.calls.length;
      await act(async () =>
        sendeDateiEditEreignis({
          art: "bearbeitet",
          neu_angelegt: false,
          token: "t1",
          pfad: "T3/main.tex",
          datei_vault: "a",
          kennung: "id-T3/main.tex",
          zusammenfassung: "Titel ergänzt",
          zeit: "2026-12-20T10:00:00",
        } as Parameters<typeof sendeDateiEditEreignis>[0]),
      );
      await warte(10);
      expect(latex.latexApi.laden.mock.calls.length).toBeGreaterThan(vorher);
      expect(spalten()[0].querySelector(".tutor-edit-leiste")?.textContent).toContain("Titel ergänzt");
      expect(spalten()[1].querySelector(".tutor-edit-leiste")).toBeNull();
    });
  });

  describe("Dateityp-Filter-Pills und Treffer-Reset", () => {
    function gemischteApi() {
      const a = api();
      a.baum.mockResolvedValue({
        dateien: [
          datei("T3/Blatt 5.pdf"),
          datei("T3/Skript.pdf"),
          datei("T3/Labor/main.tex"),
          datei("T3/alt.md"),
          datei("T3/Skizze.png"),
        ],
        ordner: ["T3", "T3/Labor", "00_Inbox"],
        cortex: ["T3"],
        verschieben: ["T3"],
      });
      return a;
    }

    it("renders file-type filter pills with dynamic counts and aria-pressed", async () => {
      await render(gemischteApi());
      const gruppe = wurzel.querySelector('[data-testid="explorer-typ-filter"]');
      expect(gruppe).not.toBeNull();
      expect(gruppe?.classList.contains("auswahl")).toBe(true);

      const alle = wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-alle"]')!;
      const pdf = wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-pdf"]')!;
      const latex = wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-latex"]')!;
      const notiz = wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-notiz"]')!;
      const bild = wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-bild"]')!;

      expect(alle.textContent).toContain("Alle");
      expect(alle.textContent).toContain("5");
      expect(alle.getAttribute("aria-pressed")).toBe("true");
      expect(pdf.textContent).toContain("PDF");
      expect(pdf.textContent).toContain("2");
      expect(pdf.getAttribute("aria-pressed")).toBe("false");
      expect(latex.textContent).toContain("LaTeX");
      expect(latex.textContent).toContain("1");
      expect(notiz.textContent).toContain("Notizen");
      expect(notiz.textContent).toContain("1");
      expect(bild.textContent).toContain("Bilder");
      expect(bild.textContent).toContain("1");

      await klick(pdf);
      expect(pdf.getAttribute("aria-pressed")).toBe("true");
      expect(alle.getAttribute("aria-pressed")).toBe("false");
      const dateiNamen = () => [...wurzel.querySelectorAll(".explorer-baum .baum-notiz")].map((n) => n.textContent?.trim());
      expect(dateiNamen()).toEqual(["Blatt 5.pdf", "Skript.pdf"]);

      await klick(latex);
      expect(dateiNamen()).toEqual(["main.tex"]);

      await klick(bild);
      expect(dateiNamen()).toEqual(["Skizze.png"]);
    });

    it("combines type filter and live search, shows empty state and resets both", async () => {
      await render(gemischteApi());
      vi.useFakeTimers();
      try {
        const suche = wurzel.querySelector<HTMLInputElement>('input[aria-label="Dateien suchen"]')!;
        const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

        await klick(wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-pdf"]')!);
        await act(async () => {
          setze.call(suche, "skript");
          suche.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(EXPLORER_SUCH_DEBOUNCE_MS);
        });

        expect(wurzel.querySelector('[data-testid="explorer-typ-alle"]')?.textContent).toContain("1");
        expect(wurzel.querySelector('[data-testid="explorer-typ-pdf"]')?.textContent).toContain("1");
        expect(wurzel.querySelector('[data-testid="explorer-typ-notiz"]')?.textContent).toContain("0");
        expect([...wurzel.querySelectorAll(".explorer-baum .baum-notiz")].map((n) => n.textContent?.trim())).toEqual(["Skript.pdf"]);

        // Switching to a type with 0 search hits shows the empty state with reset.
        await klick(wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-notiz"]')!);
        const leer = wurzel.querySelector('[data-testid="explorer-filter-leer"]');
        expect(leer).not.toBeNull();
        expect(leer?.textContent).toContain("Keine Treffer für");
        expect(leer?.textContent).toContain("skript");

        const reset = wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-filter-reset"]')!;
        expect(reset.textContent).toContain("Filter zurücksetzen");
        await klick(reset);

        expect(suche.value).toBe("");
        expect(wurzel.querySelector('[data-testid="explorer-typ-alle"]')?.getAttribute("aria-pressed")).toBe("true");
        expect(wurzel.querySelector('[data-testid="explorer-filter-leer"]')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("clears search via clear button with tooltip and returns focus to input", async () => {
      await render(gemischteApi());
      const suche = wurzel.querySelector<HTMLInputElement>('input[aria-label="Dateien suchen"]')!;
      const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

      expect(wurzel.querySelector('[data-testid="explorer-suche-leeren"]')).toBeNull();

      await act(async () => {
        setze.call(suche, "blatt");
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const leeren = wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-suche-leeren"]');
      expect(leeren).not.toBeNull();
      expect(leeren?.getAttribute("aria-label")).toBe("Suche leeren");
      expect(leeren?.getAttribute("title")).toBe("Suche leeren");

      await klick(leeren!);
      expect(suche.value).toBe("");
      expect(wurzel.querySelector('[data-testid="explorer-suche-leeren"]')).toBeNull();
      expect(document.activeElement).toBe(suche);
    });

    it("hides the file-type filter bar when the explorer has no files", async () => {
      const a = api();
      a.baum.mockResolvedValue({ dateien: [], ordner: ["00_Inbox"], cortex: [], verschieben: [] });
      await render(a);
      expect(wurzel.querySelector('[data-testid="explorer-typ-filter"]')).toBeNull();
    });
  });

  describe("Große Vaults und Virtualisierung (BF-P06)", () => {
    it("virtualizes a 2,000-file vault under active PDF filter to <= 80 <li> nodes and updates window on scroll", async () => {
      const dateien: Datei[] = [];
      const ordner: string[] = [];
      for (let f = 0; f < 20; f++) {
        const o = `Fach_${String(f).padStart(2, "0")}`;
        ordner.push(o);
        for (let i = 0; i < 100; i++) {
          const nr = f * 100 + i;
          dateien.push(datei(`${o}/Skript_${String(nr).padStart(4, "0")}.pdf`));
        }
      }
      dateien.push(datei("Fach_00/Notiz.md"));
      const a = api();
      a.baum.mockResolvedValue({ dateien, ordner, cortex: [], verschieben: [] });

      await render(a);
      await klick(wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-pdf"]')!);

      const knotenAnfang = wurzel.querySelectorAll(".explorer-vault li");
      expect(knotenAnfang.length).toBeGreaterThan(0);
      expect(knotenAnfang.length).toBeLessThanOrEqual(80);
      expect(wurzel.textContent).toContain("Skript_0000.pdf");
      expect(wurzel.textContent).not.toContain("Skript_1999.pdf");

      const nav = wurzel.querySelector<HTMLElement>('[data-testid="explorer-baum"]')!;
      Object.defineProperty(nav, "scrollTop", { value: 30000, writable: true, configurable: true });
      await act(async () => {
        nav.dispatchEvent(new Event("scroll"));
      });

      const knotenUnten = wurzel.querySelectorAll(".explorer-vault li");
      expect(knotenUnten.length).toBeGreaterThan(0);
      expect(knotenUnten.length).toBeLessThanOrEqual(80);
      expect(wurzel.textContent).not.toContain("Skript_0000.pdf");
    });

    it("clamps scrollTop and window start when filtering shrinks a scrolled 2,000-file tree to ~100 rows", async () => {
      const dateien: Datei[] = [];
      const ordner: string[] = [];
      for (let f = 0; f < 20; f++) {
        const o = `Fach_${String(f).padStart(2, "0")}`;
        ordner.push(o);
        for (let i = 0; i < 100; i++) {
          const nr = f * 100 + i;
          dateien.push(datei(`${o}/Skript_${String(nr).padStart(4, "0")}.pdf`));
        }
      }
      for (let i = 0; i < 100; i++) {
        dateien.push(datei(`Fach_00/Notiz_${String(i).padStart(3, "0")}.md`));
      }
      const a = api();
      a.baum.mockResolvedValue({ dateien, ordner, cortex: [], verschieben: [] });

      await render(a);
      await klick(wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-pdf"]')!);

      const nav = wurzel.querySelector<HTMLElement>('[data-testid="explorer-baum"]')!;
      Object.defineProperty(nav, "scrollTop", { value: 30000, writable: true, configurable: true });
      await act(async () => {
        nav.dispatchEvent(new Event("scroll"));
      });
      expect(wurzel.querySelectorAll(".explorer-vault li").length).toBeGreaterThan(0);

      // Switch to Notizen (~100 rows): must immediately render > 0 <li> nodes and clamp scrollTop.
      await klick(wurzel.querySelector<HTMLButtonElement>('[data-testid="explorer-typ-notiz"]')!);
      const nachFilter = wurzel.querySelectorAll(".explorer-vault li");
      expect(nachFilter.length).toBeGreaterThan(0);
      expect(nachFilter.length).toBeLessThanOrEqual(80);
      expect(nav.scrollTop).toBeLessThan(30000);
    });

    it("triggers 0 tree re-renders on keystrokes in explorer-suche before debounce finishes", async () => {
      vi.useFakeTimers();
      try {
        const a = api();
        a.baum.mockResolvedValue({
          dateien: [
            { ...datei("T3/Blatt 5.pdf"), art: "uebungsblatt" },
            { ...datei("T3/Skript.pdf"), art: "skript" },
          ],
          ordner: ["T3"],
          cortex: ["T3"],
          verschieben: ["T3"],
        });

        await render(a);
        await klick(knopf("T3"));

        const artSpy = vi.spyOn(artZeichenMod, "ArtZeichen");
        artSpy.mockClear();

        const suche = wurzel.querySelector<HTMLInputElement>(".explorer-suche")!;
        const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

        for (const text of ["b", "bl", "bla"]) {
          await act(async () => {
            setze.call(suche, text);
            suche.dispatchEvent(new Event("input", { bubbles: true }));
          });
          await act(async () => {
            await vi.advanceTimersByTimeAsync(30);
          });
        }

        // Before the 120 ms debounce expires, the memoized tree must not re-render at all.
        expect(artSpy).toHaveBeenCalledTimes(0);

        await act(async () => {
          await vi.advanceTimersByTimeAsync(EXPLORER_SUCH_DEBOUNCE_MS);
        });
        expect(artSpy.mock.calls.length).toBeGreaterThan(0);
        artSpy.mockRestore();
      } finally {
        vi.useRealTimers();
      }
    });

    it("groups 2,000 proposals in O(N) and paginates the Neu dialog with a Mehr anzeigen button", async () => {
      const viele: Vorschlag[] = Array.from({ length: 2000 }, (_, i) => ({
        vault: "a",
        kennung: `p-${i}`,
        pfad: `00_Inbox/Datei_${String(i).padStart(4, "0")}.pdf`,
        art: "skript",
        cortex: "T3",
      }));

      const gr = gruppiereVorschlaege(viele);
      expect(gr).toHaveLength(1);
      expect(gr[0][1]).toHaveLength(2000);
      expect(gr[0][1][0].kennung).toBe("p-0");
      expect(gr[0][1][1999].kennung).toBe("p-1999");

      const a = api();
      a.vorschlaege.mockResolvedValue(viele);
      await render(a);

      await klick(wurzel.querySelector<HTMLButtonElement>(".explorer-neu-knopf")!);
      const dialog = wurzel.querySelector(".explorer-neu")!;
      expect(dialog).not.toBeNull();
      expect(dialog.querySelector(".explorer-neu-ordner")?.textContent).toContain("(2000)");

      const initialZeilen = dialog.querySelectorAll(".explorer-vorschlag").length;
      expect(initialZeilen).toBe(60);

      const mehrKnopf = dialog.querySelector<HTMLButtonElement>('[data-testid="explorer-neu-mehr"]')!;
      expect(mehrKnopf).not.toBeNull();
      await klick(mehrKnopf);
      expect(dialog.querySelectorAll(".explorer-vorschlag").length).toBe(120);
    });

    it("reconciles vault trees without calling JSON.stringify on Baum objects", async () => {
      const a = api();
      const stringifySpy = vi.spyOn(JSON, "stringify");
      try {
        await render(a);
        // Trigger a silent background refresh via DATEIEN_GEAENDERT
        await act(async () => {
          window.dispatchEvent(new Event("lern:dateien-geaendert"));
          await Promise.resolve();
          await Promise.resolve();
        });
        const baumCalls = stringifySpy.mock.calls.filter(
          ([arg]) => arg !== null && typeof arg === "object" && "dateien" in (arg as Record<string, unknown>),
        );
        expect(baumCalls).toHaveLength(0);
      } finally {
        stringifySpy.mockRestore();
      }
    });
  });
});

describe("Neue Dateien layout CSS", () => {
  it("shares one subgrid across header and rows in the sync overview (#2618)", () => {
    const stil = document.createElement("style");
    stil.textContent = readFileSync("src/explorer/explorer.css", "utf8");
    document.head.appendChild(stil);
    const box = document.createElement("div");
    box.innerHTML = `<section class="explorer-neu">
      <div class="explorer-neu-koerper">
        <div class="explorer-neu-spalten"></div>
        <ul class="explorer-neu-liste">
          <li class="explorer-neu-ordner"></li>
          <li class="explorer-vorschlag"></li>
        </ul>
      </div>
    </section>`;
    document.body.appendChild(box);
    try {
      const stilVon = (s: string) => getComputedStyle(box.querySelector(s)!);
      expect(stilVon(".explorer-neu").getPropertyValue("--neu-spalten").trim()).toMatch(/\bminmax\([^)]+,\s*auto\)$/);
      expect(stilVon(".explorer-neu-koerper").display).toBe("grid");
      for (const s of [".explorer-neu-spalten", ".explorer-neu-liste", ".explorer-vorschlag"]) {
        expect(stilVon(s).gridTemplateColumns).toBe("subgrid");
        expect(stilVon(s).gridColumn).toBe("1 / -1");
      }
      expect(stilVon(".explorer-neu-ordner").gridColumn).toBe("1 / -1");
    } finally {
      stil.remove();
      box.remove();
    }
  });

  it("layers .explorer-neu on --z-dialog with isolation so explorer divider/scrollbar cannot bleed through (#2761)", () => {
    const css = readFileSync("src/explorer/explorer.css", "utf8");
    expect(css).toMatch(/\.explorer-neu\s*\{[^}]*z-index:\s*var\(--z-dialog\);[^}]*isolation:\s*isolate;/s);
  });
});
