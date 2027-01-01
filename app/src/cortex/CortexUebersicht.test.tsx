// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FachZeile } from "../api";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { CortexUebersicht, type OrdnerCortex } from "./CortexUebersicht";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../tag/api", () => ({
  tauriTagApi: {
    woche: vi.fn(async () => null),
  },
}));

vi.mock("./fachApi", () => ({
  fachFarbeSetzen: vi.fn(async () => {}),
  fachPauseSetzen: vi.fn(async () => {}),
  fristenLaden: vi.fn(async () => []),
  themenBloecke: vi.fn(async () => []),
}));

vi.mock("./befehle", () => ({
  sitzungSteckbriefLesen: vi.fn(async () => null),
}));

const verteilung = { a: 0, a_vorlaeufig: 0, h: 0, c: 0, offen: 1 };

const FAECHER: FachZeile[] = [
  {
    id: "F-E4",
    titel: "Experimentalphysik 4",
    kurz: "E4",
    datum: "2027-02-10",
    termin: "2027-02-10",
    tage_bis: 25,
    themen: [
      {
        id: "T-OPT",
        titel: "Polarisation & Brewster-Winkel",
        kapitel: 1,
        kapitel_titel: "Wellenoptik",
        nr: "1.1",
        verteilung,
        stufe: null,
      },
    ],
    angaben: { prof: "Prof. Weber", hilfsmittel: null, termine: [], taschenrechner: null, form: null },
    pausiert: false,
  },
  {
    id: "F-ANA",
    titel: "Analysis 2",
    kurz: "Ana 2",
    datum: null,
    tage_bis: null,
    themen: [
      {
        id: "T-INT",
        titel: "Kurvenintegrale",
        kapitel: 2,
        kapitel_titel: "Vektoranalysis",
        nr: "2.1",
        verteilung,
        stufe: null,
      },
    ],
    pausiert: false,
  },
  {
    id: "F-LA",
    titel: "Lineare Algebra",
    kurz: "LA",
    datum: "2027-03-01",
    termin: "2027-03-01",
    tage_bis: 44,
    themen: [
      {
        id: "T-EIG",
        titel: "Eigenwerte und Diagonalisierung",
        kapitel: 3,
        kapitel_titel: "Spektraltheorie",
        nr: "3.1",
        verteilung,
        stufe: null,
      },
    ],
    pausiert: true,
  },
];

const ORDNER: OrdnerCortex[] = [
  {
    id: "ordner:quanten",
    vaultId: "v1",
    ordner: "Quantenmechanik",
    dateien: [{ kennung: "d1", pfad: "Quantenmechanik/Skript_Hilbertraum.pdf", art: "skript", cortex: "Quantenmechanik", herkunft: null, da: true }],
  },
];

let root: Root;
let wurzel: HTMLDivElement;

beforeEach(() => {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

async function zeige(el: ReactElement) {
  await act(async () => root.render(el));
  await act(async () => {});
}

async function tippe(feld: HTMLInputElement, wert: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function zeilenNamen(): string[] {
  return [...wurzel.querySelectorAll<HTMLElement>('[data-testid="cortex-zeile"] b')].map((b) => b.textContent ?? "");
}

describe("CortexUebersicht: Live-Suche & Status-Filter", () => {
  it("hides the filter bar when there are no subjects or folder cortices", async () => {
    await zeige(<CortexUebersicht faecher={[]} alle={[]} ordnerCortexe={[]} onOeffne={() => {}} onGeaendert={() => {}} />);
    expect(wurzel.querySelector('[data-testid="cortex-filter"]')).toBeNull();
  });

  it("renders status filter pills with dynamic counts and aria-pressed", async () => {
    await zeige(
      <CortexUebersicht faecher={FAECHER} alle={FAECHER} ordnerCortexe={ORDNER} onOeffne={() => {}} onGeaendert={() => {}} />,
    );

    const alleBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-filter-alle"]')!;
    const aktivBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-filter-aktiv"]')!;
    const pruefungBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-filter-pruefung"]')!;
    const pausiertBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-filter-pausiert"]')!;

    expect(alleBtn.getAttribute("aria-pressed")).toBe("true");
    expect(aktivBtn.getAttribute("aria-pressed")).toBe("false");
    expect(alleBtn.textContent).toContain("4");
    expect(aktivBtn.textContent).toContain("3");
    expect(pruefungBtn.textContent).toContain("2");
    expect(pausiertBtn.textContent).toContain("1");
    expect(zeilenNamen()).toEqual(["E4", "Ana 2", "LA", "Quantenmechanik"]);

    await act(async () => aktivBtn.click());
    expect(aktivBtn.getAttribute("aria-pressed")).toBe("true");
    expect(alleBtn.getAttribute("aria-pressed")).toBe("false");
    expect(zeilenNamen()).toEqual(["E4", "Ana 2", "Quantenmechanik"]);

    await act(async () => pruefungBtn.click());
    expect(pruefungBtn.getAttribute("aria-pressed")).toBe("true");
    expect(zeilenNamen()).toEqual(["E4", "LA"]);

    await act(async () => pausiertBtn.click());
    expect(pausiertBtn.getAttribute("aria-pressed")).toBe("true");
    expect(zeilenNamen()).toEqual(["LA"]);
  });

  it("filters case-insensitively by subject, professor, topic, chapter and folder name", async () => {
    await zeige(
      <CortexUebersicht faecher={FAECHER} alle={FAECHER} ordnerCortexe={ORDNER} onOeffne={() => {}} onGeaendert={() => {}} />,
    );
    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-suche"]')!;

    // Topic title match
    await tippe(suche, "brewster");
    expect(zeilenNamen()).toEqual(["E4"]);
    expect(wurzel.querySelector('[data-testid="cortex-filter-alle"]')?.textContent).toContain("1");
    expect(wurzel.querySelector('[data-testid="cortex-filter-pausiert"]')?.textContent).toContain("0");

    // Chapter title match
    await tippe(suche, "VEKTORANALYSIS");
    expect(zeilenNamen()).toEqual(["Ana 2"]);

    // Professor match
    await tippe(suche, "weber");
    expect(zeilenNamen()).toEqual(["E4"]);

    // Folder cortex match
    await tippe(suche, "hilbertraum");
    expect(zeilenNamen()).toEqual(["Quantenmechanik"]);
  });

  it("combines status filter and live search and shows empty state with reset", async () => {
    await zeige(
      <CortexUebersicht faecher={FAECHER} alle={FAECHER} ordnerCortexe={ORDNER} onOeffne={() => {}} onGeaendert={() => {}} />,
    );
    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-suche"]')!;
    const pausiertBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-filter-pausiert"]')!;

    await act(async () => pausiertBtn.click());
    await tippe(suche, "brewster");

    expect(zeilenNamen()).toEqual([]);
    const leer = wurzel.querySelector<HTMLElement>('[data-testid="cortex-filter-leer"]')!;
    expect(leer).not.toBeNull();
    expect(leer.textContent).toContain("Keine Treffer für");
    expect(leer.textContent).toContain("brewster");
    expect(wurzel.querySelector(".cortex-spalten")).toBeNull();

    const resetBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-filter-reset"]')!;
    await act(async () => resetBtn.click());

    expect(suche.value).toBe("");
    expect(wurzel.querySelector('[data-testid="cortex-filter-alle"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(zeilenNamen()).toEqual(["E4", "Ana 2", "LA", "Quantenmechanik"]);
    expect(document.activeElement).toBe(suche);
  });

  it("clears search with × button (title + aria-label + focus return) and Esc (stopPropagation only when filled)", async () => {
    const parentEsc = vi.fn();
    await zeige(
      <div onKeyDown={(e) => e.key === "Escape" && parentEsc()}>
        <CortexUebersicht faecher={FAECHER} alle={FAECHER} ordnerCortexe={ORDNER} onOeffne={() => {}} onGeaendert={() => {}} />
      </div>,
    );
    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-suche"]')!;
    expect(wurzel.querySelector('[data-testid="cortex-suche-leeren"]')).toBeNull();

    // Esc on empty input must propagate
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(parentEsc).toHaveBeenCalledTimes(1);

    // Fill search, verify × button attributes & click focus return
    await tippe(suche, "E4");
    const leeren = wurzel.querySelector<HTMLButtonElement>('[data-testid="cortex-suche-leeren"]')!;
    expect(leeren).not.toBeNull();
    expect(leeren.getAttribute("aria-label")).toBe("Suche leeren");

    await act(async () => leeren.click());
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);

    // Fill search again, Esc clears and stops propagation
    await tippe(suche, "Ana");
    expect(zeilenNamen()).toEqual(["Ana 2"]);
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(suche.value).toBe("");
    expect(parentEsc).toHaveBeenCalledTimes(1);
    expect(zeilenNamen()).toEqual(["E4", "Ana 2", "LA", "Quantenmechanik"]);
  });

  it("matches subjects, topics, professors and folders across umlauts (ä/ö/ü) and ß", async () => {
    const umlautFaecher: FachZeile[] = [
      {
        id: "F-THERMO",
        titel: "Wärmelehre",
        kurz: "Thermo",
        datum: null,
        tage_bis: null,
        themen: [
          {
            id: "T-GROESSE",
            titel: "Zustandsgrößen",
            kapitel: 1,
            kapitel_titel: "Strömungsmechanik",
            nr: "1.1",
            verteilung,
            stufe: null,
          },
        ],
        angaben: { prof: "Prof. Müller", hilfsmittel: null, termine: [], taschenrechner: null, form: null },
        pausiert: false,
      },
    ];
    const umlautOrdner: OrdnerCortex[] = [
      {
        id: "ordner:uebung",
        vaultId: "v1",
        ordner: "Übungsblätter",
        dateien: [
          {
            kennung: "d-mass",
            pfad: "Übungsblätter/Maßtheorie_Lösung.pdf",
            art: "skript",
            cortex: "Übungsblätter",
            herkunft: null,
            da: true,
          },
        ],
      },
    ];

    await zeige(
      <CortexUebersicht
        faecher={umlautFaecher}
        alle={umlautFaecher}
        ordnerCortexe={umlautOrdner}
        onOeffne={() => {}}
        onGeaendert={() => {}}
      />,
    );
    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-suche"]')!;

    await tippe(suche, "warme");
    expect(zeilenNamen()).toEqual(["Thermo"]);

    await tippe(suche, "zustandsgrossen");
    expect(zeilenNamen()).toEqual(["Thermo"]);

    await tippe(suche, "stromung");
    expect(zeilenNamen()).toEqual(["Thermo"]);

    await tippe(suche, "muller");
    expect(zeilenNamen()).toEqual(["Thermo"]);

    await tippe(suche, "ubungsblatter");
    expect(zeilenNamen()).toEqual(["Übungsblätter"]);

    await tippe(suche, "masstheorie");
    expect(zeilenNamen()).toEqual(["Übungsblätter"]);

    await tippe(suche, "losung");
    expect(zeilenNamen()).toEqual(["Übungsblätter"]);
  });

  it("matches umlaut digraphs (ae/oe/ue) and keeps plain substring matches like ell in Aktuell", async () => {
    const digraphFaecher: FachZeile[] = [
      {
        id: "F-THERMO",
        titel: "Wärmelehre",
        kurz: "Thermo",
        datum: null,
        tage_bis: null,
        themen: [
          {
            id: "T-GROESSE",
            titel: "Zustandsgrößen",
            kapitel: 1,
            kapitel_titel: "Stöße und Impuls",
            nr: "1.1",
            verteilung,
            stufe: null,
          },
        ],
        angaben: { prof: "Prof. Müller", hilfsmittel: null, termine: [], taschenrechner: null, form: null },
        pausiert: false,
      },
      {
        id: "F-AKT",
        titel: "Aktuell",
        kurz: "Akt",
        datum: null,
        tage_bis: null,
        themen: [],
        pausiert: false,
      },
    ];
    const digraphOrdner: OrdnerCortex[] = [
      {
        id: "ordner:uebung",
        vaultId: "v1",
        ordner: "Übungsblätter",
        dateien: [
          {
            kennung: "d-stoss",
            pfad: "Übungsblätter/Elastische_Stöße.pdf",
            art: "skript",
            cortex: "Übungsblätter",
            herkunft: null,
            da: true,
          },
        ],
      },
    ];

    await zeige(
      <CortexUebersicht
        faecher={digraphFaecher}
        alle={digraphFaecher}
        ordnerCortexe={digraphOrdner}
        onOeffne={() => {}}
        onGeaendert={() => {}}
      />,
    );
    const suche = wurzel.querySelector<HTMLInputElement>('[data-testid="cortex-suche"]')!;

    await tippe(suche, "waerme");
    expect(zeilenNamen()).toEqual(["Thermo"]);

    await tippe(suche, "groesse");
    expect(zeilenNamen()).toEqual(["Thermo"]);

    await tippe(suche, "uebung");
    expect(zeilenNamen()).toEqual(["Übungsblätter"]);

    await tippe(suche, "mueller");
    expect(zeilenNamen()).toEqual(["Thermo"]);

    await tippe(suche, "stoesse");
    expect(zeilenNamen()).toEqual(["Thermo", "Übungsblätter"]);

    await tippe(suche, "ell");
    expect(zeilenNamen()).toEqual(["Akt"]);
  });

  it("renders file/files count for folder Cortexe in EN", async () => {
    const mehrOrdner: OrdnerCortex[] = [
      ORDNER[0],
      {
        id: "ordner:mechanik",
        vaultId: "v1",
        ordner: "Mechanik",
        dateien: [
          { kennung: "m1", pfad: "Mechanik/A.pdf", art: "skript", cortex: "Mechanik", herkunft: null, da: true },
          { kennung: "m2", pfad: "Mechanik/B.pdf", art: "skript", cortex: "Mechanik", herkunft: null, da: true },
        ],
      },
    ];
    setzeAppSprache("en");
    try {
      await zeige(
        <CortexUebersicht faecher={[]} alle={[]} ordnerCortexe={mehrOrdner} onOeffne={() => {}} onGeaendert={() => {}} />,
      );
      expect(wurzel.textContent).toContain("Cortex · 1 file");
      expect(wurzel.textContent).toContain("Cortex · 2 files");
    } finally {
      setzeAppSprache("de");
    }
  });
});
