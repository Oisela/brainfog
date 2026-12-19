// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import type { FachZeile, PdfStand, PruefungKurz } from "../api";
import { BildKontext } from "../bild/BildDialog";
import { FachAnsicht } from "./Faecher";
import { PdfFenster } from "./PdfFenster";
import { Probepruefung } from "./Probepruefung";
import { appZustand } from "../buehne/zustand";
import { abwurfBei } from "./themen-ziehen";

const dokument = vi.hoisted(() => ({
  zeichne: vi.fn(async () => {}),
  stuecke: vi.fn(async () => [
    { str: "Der Brewster-", x: 0.1, y: 0.5, b: 0.4, h: 0.02 },
    { str: "winkel", x: 0.1, y: 0.52, b: 0.2, h: 0.02 },
  ]),
  schliesse: vi.fn(),
  seiten: 49,
}));
const stand = vi.hoisted(() => ({ pdf: null as PdfStand | null }));

vi.mock("./pdf-laden", () => ({ ladePdf: vi.fn(async () => dokument) }));
vi.mock("./Altpruefungen", () => ({ Altpruefungen: () => <p>Liste</p> }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => "G:\\Drive\\Pruefungen") }));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  appletsListe: vi.fn(async () => []),
  altpruefungen: vi.fn(async () => ({
    pruefungen: [],
    heatmap: { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 },
    vorschlag: null,
    kaputt: [],
  })),
  steuerungLage: vi.fn(async () => null),
  pdfStand: vi.fn(async () => stand.pdf),
  pdfLesen: vi.fn(async () => new ArrayBuffer(8)),
  pdfOrdnerHinzufuegen: vi.fn(async () => {}),
  probeStarten: vi.fn(async () => "PR1"),
  probeUhr: vi.fn(async () => ({
    gerechnet_s: 10,
    pausiert_s: 0,
    limit_s: 5400,
    rest_s: 5390,
    ueberzogen_s: 0,
    laeuft: true,
    abgegeben: false,
  })),
  themaVerschieben: vi.fn(async () => {}),
  themaAnlegen: vi.fn(async () => ({ id: "T-NEU", kapitel: 3 })),
  prueferSetzen: vi.fn(async () => {}),
  hilfsmittelSetzen: vi.fn(async () => {}),
  termineSetzen: vi.fn(async () => {}),
}));

async function zeige(el: ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  await act(async () => {});
  return { wurzel, ende: () => act(async () => root.unmount()) };
}

const knopf = (w: HTMLElement, text: string) => {
  const b = [...w.querySelectorAll("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}`);
  return b;
};

function tippe(el: HTMLInputElement | HTMLSelectElement, wert: string) {
  const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, wert);
  el.dispatchEvent(new Event(el instanceof HTMLInputElement ? "input" : "change", { bubbles: true }));
}

beforeEach(() => {
  localStorage.clear();
  dokument.zeichne.mockClear();
  stand.pdf = null;
});

const pruefung: PruefungKurz = {
  id: "P1",
  titel: "Altprüfung 2023",
  datum: null,
  art: "pruefung",
  dauer_min: 90,
  max: 20,
  unberuehrt: false,
  link: "alt.pdf#page=47",
  prof: "Beispiel",
  einschaetzung: { prof: "aktuell", aktueller_prof: "Beispiel", alter_jahre: null, gewicht: null },
  teilaufgaben: [
    {
      nr: "1",
      punkte: 20,
      typ: null,
      familie: null,
      hauptknoten: null,
      themen: [],
      titel: "Kette",
      altaufgaben: [{ lektion: "L1", titel: "Kette", aufgabe: "Leite her.", loesung: null }],
    },
  ],
};

const probe = (erlaubt: string | null = null, p = pruefung) => (
  <BildKontext.Provider value={async () => new ArrayBuffer(0)}>
    <Probepruefung ziel={{ art: "neu", pruefung: p, erlaubt }} onEnde={() => {}} />
  </BildKontext.Provider>
);

describe("before the clock", () => {
  it("says what is allowed, whose exam it is and that the date is missing", async () => {
    const { wurzel, ende } = await zeige(probe("A4 handschriftlich, Taschenrechner"));
    expect(wurzel.querySelector(".probe-erlaubt")?.textContent).toContain("A4 handschriftlich, Taschenrechner");
    expect(wurzel.textContent).toContain("Vom aktuellen Prof (Beispiel)");
    expect(wurzel.textContent).toContain("Datum fehlt, Alter unbekannt");
    await ende();
  });

  it("explains the flow until the first start, then keeps it folded", async () => {
    const erste = await zeige(probe());
    const ablauf = erste.wurzel.querySelector<HTMLDetailsElement>("details.probe-ablauf")!;
    expect(ablauf.open).toBe(true);
    expect(ablauf.textContent).toContain("noch bevor du korrigierst");
    await act(async () => knopf(erste.wurzel, "Uhr starten").click());
    await erste.ende();

    const zweite = await zeige(probe());
    expect(zweite.wurzel.querySelector<HTMLDetailsElement>("details.probe-ablauf")!.open).toBe(false);
    await zweite.ende();
  });
});

describe("the PDF of the exam", () => {
  it("says clearly when it is missing, shows the task text and can take a folder", async () => {
    stand.pdf = { datei: "alt.pdf", seite: 47, vorhanden: false, ordner: null };
    const { wurzel, ende } = await zeige(probe());
    expect(wurzel.textContent).toContain("alt.pdf liegt nicht auf diesem Gerät, du siehst den Aufgabentext");

    await act(async () => knopf(wurzel, "Uhr starten").click());
    expect(wurzel.textContent).toContain("alt.pdf liegt nicht auf diesem Gerät");
    expect(wurzel.textContent).toContain("Leite her.");
    expect(wurzel.querySelector(".pdf-fenster")).toBeNull();
    expect(wurzel.querySelector('.auswahl[aria-label="Aufgaben ansehen als"]')).toBeNull();

    stand.pdf = { ...stand.pdf, vorhanden: true };
    await act(async () => knopf(wurzel, "Ordner wählen").click());
    await act(async () => {});
    expect(api.pdfOrdnerHinzufuegen).toHaveBeenCalledWith("G:\\Drive\\Pruefungen");
    expect(wurzel.textContent).not.toContain("liegt nicht auf diesem Gerät");
    await ende();
  });

  it("switches between text and PDF, which opens at the page of the link", async () => {
    stand.pdf = { datei: "alt.pdf", seite: 47, vorhanden: true, ordner: null };
    const { wurzel, ende } = await zeige(probe());
    await act(async () => knopf(wurzel, "Uhr starten").click());
    expect(wurzel.textContent).toContain("Leite her.");
    expect(wurzel.querySelector(".pdf-fenster")).toBeNull();

    await act(async () => knopf(wurzel, "PDF").click());
    await act(async () => {});
    expect(wurzel.querySelector(".pdf-fenster")).not.toBeNull();
    expect(wurzel.querySelector<HTMLInputElement>('input[aria-label="Seite"]')?.value).toBe("47");
    // The clock stays beside it.
    expect(wurzel.querySelector(".probe-kopf .rest")).not.toBeNull();
    await ende();
  });

  it("falls back to the task text when the PDF cannot be opened", async () => {
    stand.pdf = { datei: "alt.pdf", seite: 47, vorhanden: true, ordner: null };
    localStorage.setItem("probe-aufgaben-als", "pdf");
    vi.mocked(api.pdfLesen).mockRejectedValueOnce("kaputt");
    const { wurzel, ende } = await zeige(probe());
    await act(async () => knopf(wurzel, "Uhr starten").click());
    await act(async () => {});
    expect(wurzel.querySelector(".pdf-fenster")).toBeNull();
    expect(wurzel.textContent).toContain("alt.pdf ließ sich nicht öffnen");
    expect(wurzel.textContent).toContain("Leite her.");
    await ende();
  });

  it("goes straight to the PDF when an exam has no task text", async () => {
    stand.pdf = { datei: "alt.pdf", seite: 3, vorhanden: true, ordner: null };
    const ohne = { ...pruefung, teilaufgaben: [{ ...pruefung.teilaufgaben![0], altaufgaben: [] }] };
    const { wurzel, ende } = await zeige(probe(null, ohne));
    await act(async () => knopf(wurzel, "Uhr starten").click());
    await act(async () => {});
    expect(wurzel.querySelector(".pdf-fenster")).not.toBeNull();
    await ende();
  });

  it("shows each part only as the cut-out of its task, the whole PDF one click away (PP1)", async () => {
    stand.pdf = { datei: "alt.pdf", seite: 3, vorhanden: true, ordner: null };
    const bereich = { x: 0.1, y: 0.2, b: 0.8, h: 0.3 };
    const teil = { ...pruefung.teilaufgaben![0], altaufgaben: [], link: "alt.pdf#page=3", ausschnitt: bereich };
    const { wurzel, ende } = await zeige(probe(null, { ...pruefung, teilaufgaben: [teil] }));
    await act(async () => knopf(wurzel, "Uhr starten").click());
    await act(async () => {});
    expect(wurzel.querySelector(".pdf-fenster")).toBeNull();
    expect(wurzel.querySelector('canvas[aria-label="Aufgabe 1 aus dem PDF"]')).not.toBeNull();
    expect(dokument.zeichne).toHaveBeenCalledWith(3, expect.anything(), expect.any(Number), bereich);
    expect(dokument.schliesse).toHaveBeenCalled();

    await act(async () => knopf(wurzel, "Ganzes PDF").click());
    await act(async () => {});
    expect(wurzel.querySelector(".pdf-fenster")).not.toBeNull();
    await act(async () => knopf(wurzel, "Nur die Aufgaben").click());
    expect(wurzel.querySelector(".pdf-fenster")).toBeNull();
    await ende();
  });

  it("without a cut-out the PDF stays as it was", async () => {
    stand.pdf = { datei: "alt.pdf", seite: 3, vorhanden: true, ordner: null };
    const teil = { ...pruefung.teilaufgaben![0], altaufgaben: [], link: "alt.pdf#page=3" };
    const { wurzel, ende } = await zeige(probe(null, { ...pruefung, teilaufgaben: [teil] }));
    await act(async () => knopf(wurzel, "Uhr starten").click());
    await act(async () => {});
    expect(wurzel.querySelector(".pdf-fenster")).not.toBeNull();
    expect(wurzel.textContent).not.toContain("Ganzes PDF");
    await ende();
  });

  it("leafs through the pages within the document and follows jumps", async () => {
    const { wurzel, ende } = await zeige(
      <PdfFenster datei="alt.pdf" seite={48} sprung={{ seite: 3, nr: 1 }} onFehler={() => {}} />,
    );
    const seite = () => wurzel.querySelector<HTMLInputElement>('input[aria-label="Seite"]')!.value;
    expect(seite()).toBe("3");
    await act(async () => knopf(wurzel, "›").click());
    expect(seite()).toBe("4");
    await act(async () => tippe(wurzel.querySelector<HTMLInputElement>('input[aria-label="Seite"]')!, "400"));
    await act(async () => {
      wurzel
        .querySelector<HTMLInputElement>('input[aria-label="Seite"]')!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(seite()).toBe("49");
    await ende();
  });

  it("highlights the text and draws the frame the tutor points at, and reports it (BUEHNE-9)", async () => {
    const bereich = { x: 0.5, y: 0.1, b: 0.25, h: 0.5 };
    const zeigt = (text: string, nr: number) => (
      <PdfFenster datei="alt.pdf" seite={1} sprung={{ seite: 3, nr, markiere: { text, bereich } }} onFehler={() => {}} />
    );
    const { wurzel, ende } = await zeige(zeigt("Brewster Winkel", 1));
    const marken = () => [...wurzel.querySelectorAll<HTMLElement>(".pdf-marke")];
    // One box per line the text runs over, and the frame.
    expect(marken()).toHaveLength(3);
    expect(marken()[2].className).toContain("pdf-rahmen");
    expect(marken()[2].style.left).toBe("50%");
    expect(appZustand().pdf).toEqual({ datei: "alt.pdf", seite: 3, markierung: { text: "Brewster Winkel", bereich, gefunden: true } });

    await ende();
    const zwei = await zeige(zeigt("Brechung", 2));
    expect(zwei.wurzel.querySelectorAll(".pdf-marke")).toHaveLength(1);
    expect(appZustand().pdf?.markierung?.gefunden).toBe(false);
    // On another page the mark is gone, in the state as well.
    await act(async () => knopf(zwei.wurzel, "›").click());
    expect(zwei.wurzel.querySelectorAll(".pdf-marke")).toHaveLength(0);
    expect(appZustand().pdf).toEqual({ datei: "alt.pdf", seite: 4 });
    await zwei.ende();
  });

  it("drops the old mark as soon as a new command comes, before its search is done", async () => {
    const zeigt = (nr: number) => (
      <PdfFenster datei="alt.pdf" seite={1} sprung={{ seite: 3, nr, markiere: { text: "Brewster Winkel" } }} onFehler={() => {}} />
    );
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(zeigt(1)));
    await act(async () => {});
    // Two lines found, and one frame around both (0.7, A5).
    expect(wurzel.querySelectorAll(".pdf-marke:not(.pdf-rahmen)")).toHaveLength(2);
    expect(wurzel.querySelectorAll(".pdf-rahmen")).toHaveLength(1);
    // The search of the next command does not end.
    dokument.stuecke.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => root.render(zeigt(2)));
    expect(wurzel.querySelectorAll(".pdf-marke")).toHaveLength(0);
    expect(appZustand().pdf).toEqual({ datei: "alt.pdf", seite: 3 });
    await act(async () => root.unmount());
  });
});

const leer = { c: 0, h: 0, a_vorlaeufig: 0, a: 0, offen: 1 };
const thema = (id: string, kapitel: number | null, nr: string | null) => ({
  id,
  titel: id,
  kapitel,
  kapitel_titel: kapitel === 1 ? "Gitter" : null,
  nr,
  verteilung: leer,
  stufe: null,
});
const fach: FachZeile = {
  id: "F1",
  titel: "E4",
  kurz: null,
  datum: null,
  tage_bis: null,
  themen: [thema("T1", 1, "1"), thema("T2", 1, "2"), thema("T3", 2, "1")],
};
const ansicht = (f: FachZeile) => (
  <FachAnsicht
    fach={f}
    index={0}
    start={{ fach: f.id, reiter: "stufen", kapitel: "1" }}
    onZurueck={() => {}}
    onLernpfad={() => {}}
    onProbe={() => {}}
    version={0}
  />
);

describe("the subject", () => {
  it("shows no exam details for a subject that has none", async () => {
    const { wurzel, ende } = await zeige(ansicht({ ...fach, themen: [] }));
    expect(wurzel.querySelector(".fach-angaben")).toBeNull();
    // Since 0.8.20 (S5) the tab "Prüfung" stands for every exam subject; nothing else says "Prüf".
    expect(wurzel.textContent!.replace("Prüfung2", "")).not.toContain("Prüf");
    await act(async () => knopf(wurzel, "Bearbeiten").click());
    expect(wurzel.querySelector<HTMLDetailsElement>("details.pruefungsangaben")!.open).toBe(false);
    await ende();
  });

  it("shows the details it has and lets them be edited", async () => {
    const mit: FachZeile = {
      ...fach,
      angaben: {
        prof: "Beispiel",
        hilfsmittel: { modus: "eigene", text: "A4 handschriftlich" },
        termine: [{ datum: "2027-01-20", text: "2. Antritt" }],
        taschenrechner: null,
        form: null,
      },
    };
    const { wurzel, ende } = await zeige(ansicht(mit));
    const kopf = wurzel.querySelector(".fach-angaben")!.textContent;
    expect(kopf).toContain("Beispiel");
    expect(kopf).toContain("A4 handschriftlich");
    expect(kopf).toContain("Mi 20. 1. 2027, 2. Antritt");

    await act(async () => knopf(wurzel, "Bearbeiten").click());
    expect(wurzel.querySelector<HTMLDetailsElement>("details.pruefungsangaben")!.open).toBe(true);
    const modus = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Art der Hilfsmittel"]')!;
    await act(async () => tippe(modus, "keine"));
    expect(api.hilfsmittelSetzen).toHaveBeenCalledWith("F1", "keine", "A4 handschriftlich");
    await act(async () => knopf(wurzel, "Entfernen").click());
    expect(api.termineSetzen).toHaveBeenCalledWith("F1", []);
    await ende();
  });

  it("shows Keine Hilfsmittel when modus is keine even if custom words are preserved", async () => {
    const mit: FachZeile = {
      ...fach,
      angaben: {
        prof: null,
        hilfsmittel: { modus: "keine", text: "1 Blatt A4 beidseitig" },
        termine: [],
        taschenrechner: null,
        form: null,
      },
    };
    const { wurzel, ende } = await zeige(ansicht(mit));
    expect(wurzel.querySelector(".fach-zeile")?.textContent).toContain("Keine Hilfsmittel");
    expect(wurzel.querySelector(".fach-zeile")?.textContent).not.toContain("1 Blatt A4 beidseitig");
    expect(wurzel.querySelector(".fach-angaben")?.textContent).toContain("Keine Hilfsmittel");
    expect(wurzel.querySelector(".fach-angaben")?.textContent).not.toContain("1 Blatt A4 beidseitig");
    await ende();
  });

  it("moves a topic to another chapter without the mouse", async () => {
    const { wurzel, ende } = await zeige(ansicht(fach));
    await act(async () => knopf(wurzel, "Bearbeiten").click());
    const wahl = wurzel.querySelector<HTMLSelectElement>('select[aria-label="Kapitel von T1"]')!;
    expect([...wahl.options].map((o) => o.textContent)).toEqual(["Gitter", "Kapitel 2", "Ohne Kapitel", "Neues Kapitel"]);
    await act(async () => tippe(wahl, "2"));
    expect(api.themaVerschieben).toHaveBeenLastCalledWith("T1", { kapitel: 2 }, null);
    await act(async () =>
      tippe(wurzel.querySelector<HTMLSelectElement>('select[aria-label="Kapitel von T2"]')!, "neu"),
    );
    expect(api.themaVerschieben).toHaveBeenLastCalledWith("T2", { kapitel: null, neu: "" }, null);
    await ende();
  });

  it("drops a dragged topic where the pointer lets go, and Esc cancels", async () => {
    vi.mocked(api.themaVerschieben).mockClear();
    const { wurzel, ende } = await zeige(ansicht(fach));
    await act(async () => knopf(wurzel, "Bearbeiten").click());
    const griff = wurzel.querySelector<HTMLButtonElement>('[data-thema="T2"] .griff')!;
    const ziel = wurzel.querySelector('[data-thema="T1"]')!;
    const punkt = vi.fn(() => ziel);
    document.elementFromPoint = punkt as never;
    const zeiger = (art: string) =>
      griff.dispatchEvent(new MouseEvent(art, { bubbles: true, button: 0, clientX: 5, clientY: -5 }));

    await act(async () => zeiger("pointerdown"));
    await act(async () => zeiger("pointermove"));
    expect(ziel.classList.contains("abwurf-vor")).toBe(true);
    expect(griff.closest("li")?.classList.contains("zieht")).toBe(true);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    await act(async () => zeiger("pointerup"));
    expect(api.themaVerschieben).not.toHaveBeenCalled();

    await act(async () => zeiger("pointerdown"));
    await act(async () => zeiger("pointermove"));
    await act(async () => zeiger("pointerup"));
    expect(api.themaVerschieben).toHaveBeenCalledWith("T2", { kapitel: 1 }, "T1");
    await ende();
  });

  it("creates a topic, also in a subject that has none yet", async () => {
    const { wurzel, ende } = await zeige(ansicht({ ...fach, themen: [] }));
    await act(async () => knopf(wurzel, "Bearbeiten").click());
    const form = wurzel.querySelector<HTMLFormElement>("form.thema-neu")!;
    const titel = form.querySelector<HTMLInputElement>('input[aria-label="Titel des neuen Themas"]')!;
    expect(knopf(wurzel, "Thema anlegen").disabled).toBe(true);
    await act(async () => tippe(titel, "Bragg"));
    await act(async () => tippe(form.querySelector("select")!, "neu"));
    const name = [...form.querySelectorAll("input")].at(-1)!;
    await act(async () => tippe(name, "Streuung"));
    await act(async () => knopf(wurzel, "Thema anlegen").click());
    await act(async () => {});
    expect(api.themaAnlegen).toHaveBeenCalledWith("F1", "Bragg", { kapitel: null, neu: "Streuung" });
    expect(form.textContent).toContain("„Bragg“ ist angelegt.");
    await ende();
  });
});

describe("abwurfBei", () => {
  function liste() {
    document.body.innerHTML = `
      <div class="reiter"><button data-reiter="2"><span id="innen">Kapitel 2</span></button></div>
      <ol class="themen-liste">
        <li data-thema="A"><span id="a"></span></li>
        <li data-thema="B"><span id="b"></span></li>
      </ol>
      <p id="draussen"></p>`;
    for (const li of document.querySelectorAll("li")) {
      li.getBoundingClientRect = () => ({ top: 100, height: 40 }) as DOMRect;
    }
  }
  const el = (id: string) => document.getElementById(id);

  it("reads a tab, the half of a row and the list", () => {
    liste();
    expect(abwurfBei(el("innen"), 0, "1")).toEqual({ kapitel: "2", vor: null });
    expect(abwurfBei(el("a"), 110, "1")).toEqual({ kapitel: "1", vor: "A" });
    expect(abwurfBei(el("a"), 130, "1")).toEqual({ kapitel: "1", vor: "B" });
    expect(abwurfBei(el("b"), 130, "1")).toEqual({ kapitel: "1", vor: null });
    expect(abwurfBei(document.querySelector("ol"), 0, "1")).toEqual({ kapitel: "1", vor: null });
  });

  it("knows no place outside the list", () => {
    liste();
    expect(abwurfBei(el("draussen"), 0, "1")).toBeNull();
    expect(abwurfBei(null, 0, "1")).toBeNull();
  });
});
