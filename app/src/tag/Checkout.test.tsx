// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { hoereFeedbackAnfragen } from "../feedback/anfrage";
import { BisMorgen, Checkout } from "./Checkout";
import { FAECHER, fakeApi, punkt } from "./testhilfe";

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  wurzel?.remove();
});

const knopf = (text: string) => [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === text)!;

async function zeige(api: ReturnType<typeof fakeApi>["api"], onFertig = () => {}) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () =>
    root!.render(<Checkout datum="Freitag, 11. Dezember" faecher={FAECHER} onFertig={onFertig} onAbbrechen={() => {}} api={api} />),
  );
}

async function tippe(feld: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Check-out (0.8.20, S1)", () => {
  it("shows only what was done, one tick each, and the week's bar (Testpunkt 15)", async () => {
    const { api } = fakeApi(
      {},
      {
        geschafft: [punkt("A", "Blatt 2 · 2.3")],
        dazugekommen: { anfaenge_allein: 0, durchgerechnet_allein: 0, karten: 12, themen_neu: 0, lektionen_fertig: 0 },
      },
    );
    await zeige(api);
    const liste = wurzel.querySelector('[data-testid="checkout-geschafft"]')!;
    expect(liste.querySelectorAll("li")).toHaveLength(2);
    expect(liste.querySelectorAll("svg.haken.zieht")).toHaveLength(2);
    expect(liste.textContent).toContain("Blatt 2 · 2.3");
    expect(liste.textContent).toContain("12 Karten");
    expect(wurzel.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(wurzel.textContent).not.toContain("offen");
  });

  it("says a quiet day is fine when nothing was done", async () => {
    const { api } = fakeApi();
    await zeige(api);
    expect(wurzel.textContent).toContain("Heute war ruhig.");
  });

  it("keeps a note, plans tomorrow from the suggestion and writes both (Testpunkt 16)", async () => {
    const { api, geschrieben } = fakeApi(
      {},
      {
        morgen_auswahl: [punkt("F", "Blatt 9 fertig", "F-OP"), punkt("B", "Blatt 4 · 4.2"), punkt("E", "Energiefluktuationen")],
        morgen_vorschlag: ["F", "B"],
      },
    );
    let fertig = 0;
    await zeige(api, () => (fertig += 1));
    await act(async () => knopf("Weiter").click());
    expect(wurzel.textContent).toContain("Willst du dir etwas vormerken?");
    expect(wurzel.querySelector('[data-testid="diktat-knopf"]')).not.toBeNull();
    await tippe(wurzel.querySelector<HTMLInputElement>('[data-testid="checkout-notiz"]')!, "  Kommutator ansehen ");
    await act(async () => knopf("Weiter").click());

    const kaesten = [...wurzel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(kaesten.map((k) => k.checked)).toEqual([true, true, false]);
    const kastenFuer = (text: string) =>
      [...wurzel.querySelectorAll<HTMLLabelElement>("label")].find((l) => l.textContent?.includes(text))!.querySelector("input")!;
    await act(async () => kastenFuer("Blatt 4 · 4.2").click());
    await act(async () => kastenFuer("Energiefluktuationen").click());
    const abschlussKnoepfe = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Tag abschließen");
    expect(abschlussKnoepfe).toHaveLength(2);
    await act(async () => abschlussKnoepfe[0].click());
    expect(geschrieben.checkout).toEqual([["Kommutator ansehen", ["F", "E"]]]);
    expect(fertig).toBe(1);
  });

  it("writes no note when the field stays empty", async () => {
    const { api, geschrieben } = fakeApi();
    await zeige(api);
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());
    expect(wurzel.textContent).toContain("Für morgen ist nichts offen.");
    await act(async () => knopf("Tag abschließen").click());
    expect(geschrieben.checkout).toEqual([[null, []]]);
  });

  it("allows ticking off a forgotten task directly in step 2 and excludes it from tomorrow", async () => {
    const { api, geschrieben } = fakeApi(
      {},
      {
        morgen_auswahl: [
          punkt("F", "Blatt 9 fertig", "F-OP"),
          punkt("B", "Blatt 4 · 4.2"),
          { ...punkt("BL", "Blatt 5 abgeben", "F-OP"), art: "blatt", abhakbar: false },
        ],
        morgen_vorschlag: ["F", "B"],
      },
    );
    await zeige(api);
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());

    const erledigtF = wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Blatt 9 fertig“ als erledigt abhaken"]');
    const erledigtB = wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Blatt 4 · 4.2“ als erledigt abhaken"]');
    const erledigtBL = wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Blatt 5 abgeben“ als erledigt abhaken"]');
    expect(erledigtF).not.toBeNull();
    expect(erledigtB).not.toBeNull();
    expect(erledigtBL).toBeNull();

    await act(async () => erledigtF!.click());
    expect(geschrieben.abgehakt).toEqual(["F"]);
    expect(wurzel.querySelector('button[aria-label="„Blatt 9 fertig“ als erledigt abhaken"]')).toBeNull();
    expect(wurzel.querySelectorAll("ul.tag-wahl li")).toHaveLength(2);

    // Navigating back to step 0 shows the freshly completed item under "Geschafft".
    await act(async () => knopf("Zurück").click());
    await act(async () => knopf("Zurück").click());
    expect(wurzel.querySelector('[data-testid="checkout-geschafft"]')?.textContent).toContain("Blatt 9 fertig");

    // Finishing sends only the remaining planned task for tomorrow.
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Tag abschließen").click());
    expect(geschrieben.checkout).toEqual([[null, ["B"]]]);
  });

  it("keeps the task and shows an error when punktAbhaken fails", async () => {
    const { api } = fakeApi(
      {},
      {
        morgen_auswahl: [punkt("F", "Blatt 9 fertig", "F-OP")],
        morgen_vorschlag: ["F"],
      },
    );
    api.punktAbhaken = async () => {
      throw new Error("Speichern fehlgeschlagen");
    };
    await zeige(api);
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());

    const erledigtF = wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Blatt 9 fertig“ als erledigt abhaken"]')!;
    await act(async () => erledigtF.click());
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Speichern fehlgeschlagen");
    expect(wurzel.querySelectorAll("ul.tag-wahl li")).toHaveLength(1);
  });

  it("blocks step-bar navigation while punktAbhaken is in flight and refreshes the week bar afterwards", async () => {
    const { api } = fakeApi(
      {},
      {
        morgen_auswahl: [punkt("F", "Blatt 9 fertig", "F-OP")],
        morgen_vorschlag: ["F"],
      },
    );
    let aufloesen!: () => void;
    let wocheAufrufe = 0;
    const origWoche = api.woche;
    api.woche = async () => {
      wocheAufrufe += 1;
      const w = await origWoche();
      return w && wocheAufrufe > 1 ? { ...w, faecher: [{ fach: "F-OP", soll_lerntage: 1, ist_lerntage: 1, offen_lerntage: 0, anteil: 1 }] } : w;
    };
    api.punktAbhaken = () => new Promise<void>((r) => (aufloesen = r));

    await zeige(api);
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());

    const erledigtF = wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Blatt 9 fertig“ als erledigt abhaken"]')!;
    await act(async () => {
      erledigtF.click();
    });
    // Step bar click to step 0 must be ignored while ticking off is in flight.
    const schritt0 = [...wurzel.querySelectorAll<HTMLButtonElement>(".tag-punkte button")][0]!;
    await act(async () => schritt0.click());
    expect(wurzel.querySelector("h1")?.textContent).toContain("Morgen");

    await act(async () => {
      aufloesen();
    });
    expect(wocheAufrufe).toBe(2);
    await act(async () => schritt0.click());
    expect(wurzel.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("100");
  });

  it("goes dark and still afterwards", async () => {
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () => root!.render(<BisMorgen />));
    expect(wurzel.querySelector(".tag-nacht")).not.toBeNull();
    expect(wurzel.textContent).toContain("Bis morgen.");
    expect(wurzel.querySelector("button")).toBeNull();
  });

  it("gives .tag-seite full shell width when rail is folded and tutor sidebar is open, and keeps Doch noch kurz rein readable (#1692)", async () => {
    const stil = document.createElement("style");
    stil.textContent = [
      "src/design/tokens.css",
      "src/design/base.css",
      "src/layout/layout.css",
      "src/layout/reiter-links.css",
      "src/tag/tag.css",
    ]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    wurzel = document.createElement("div");
    wurzel.innerHTML = `<div class="shell">
      <aside class="reiter-links reiter-zu"></aside>
      <main class="hauptbereich"><div id="bis-morgen-host"></div></main>
      <aside class="hans-unten hans-seite"></aside>
    </div>`;
    document.body.appendChild(wurzel);
    const host = wurzel.querySelector<HTMLElement>("#bis-morgen-host")!;
    root = createRoot(host);
    try {
      await act(async () => root!.render(<BisMorgen onWeiter={() => {}} />));
      const shell = wurzel.querySelector<HTMLElement>(".shell")!;
      shell.setAttribute("data-css-check", "1");
      expect(getComputedStyle(shell).gridTemplateColumns).toBe("0 minmax(0, 1fr) 0");
      expect(getComputedStyle(wurzel.querySelector(".reiter-links")!).display).toBe("none");
      expect(getComputedStyle(wurzel.querySelector(".hans-unten")!).display).toBe("none");

      const knopfWeiter = wurzel.querySelector<HTMLButtonElement>("button.verweis.tag-ruhe-weiter")!;
      expect(getComputedStyle(knopfWeiter).color).toBe("#f2f3f3");
      document.documentElement.setAttribute("data-theme", "dunkel");
      knopfWeiter.setAttribute("data-css-check", "1");
      expect(getComputedStyle(knopfWeiter).color).toBe("#9ea5ae");
    } finally {
      document.documentElement.removeAttribute("data-theme");
      stil.remove();
    }
  });

  it("discards stale out-of-order woche responses when ticking off tasks rapidly (#2689)", async () => {
    const { api } = fakeApi(
      {},
      {
        morgen_auswahl: [punkt("A", "Blatt 1"), punkt("B", "Blatt 2")],
        morgen_vorschlag: ["A", "B"],
      },
    );
    const origWoche = api.woche;
    let wocheCall = 0;
    let resolveWoche1!: (w: Awaited<ReturnType<typeof origWoche>>) => void;
    let resolveWoche2!: (w: Awaited<ReturnType<typeof origWoche>>) => void;
    api.woche = () => {
      wocheCall += 1;
      if (wocheCall === 1) return origWoche();
      if (wocheCall === 2) return new Promise((r) => (resolveWoche1 = r));
      return new Promise((r) => (resolveWoche2 = r));
    };

    await zeige(api);
    await act(async () => knopf("Weiter").click());
    await act(async () => knopf("Weiter").click());

    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Blatt 1“ als erledigt abhaken"]')!.click());
    await act(async () => wurzel.querySelector<HTMLButtonElement>('button[aria-label="„Blatt 2“ als erledigt abhaken"]')!.click());

    // Second woche refresh resolves first (100%)
    await act(async () =>
      resolveWoche2({
        ab: "2026-12-07",
        verfuegbar_lerntage: 3,
        faecher: [{ fach: "F-T3", soll_lerntage: 2, ist_lerntage: 2, offen_lerntage: 0, anteil: 1 }],
      }),
    );
    // First woche refresh resolves late (50%) and must be ignored
    await act(async () =>
      resolveWoche1({
        ab: "2026-12-07",
        verfuegbar_lerntage: 3,
        faecher: [{ fach: "F-T3", soll_lerntage: 2, ist_lerntage: 1, offen_lerntage: 1, anteil: 0.5 }],
      }),
    );

    const schritt0 = [...wurzel.querySelectorAll<HTMLButtonElement>(".tag-punkte button")][0]!;
    await act(async () => schritt0.click());
    expect(wurzel.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("100");
  });

  it("shows one visible feedback button in the top action bar while .kopfzeile is hidden (AT0886-TAG-FEEDBACK)", async () => {
    const anfrage = vi.fn();
    const weg = hoereFeedbackAnfragen(anfrage);
    const stil = document.createElement("style");
    stil.textContent = [
      "src/design/tokens.css",
      "src/design/base.css",
      "src/layout/layout.css",
      "src/tag/tag.css",
    ]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    wurzel = document.createElement("div");
    wurzel.innerHTML = `<div class="shell">
      <header class="kopfzeile"><button data-aktion="feedback" data-testid="feedback-symbol"></button></header>
      <main class="hauptbereich"><div id="checkout-host"></div></main>
    </div>`;
    document.body.appendChild(wurzel);
    const host = wurzel.querySelector<HTMLElement>("#checkout-host")!;
    root = createRoot(host);
    try {
      const { api } = fakeApi();
      await act(async () =>
        root!.render(<Checkout datum="Freitag, 11. Dezember" faecher={FAECHER} onFertig={() => {}} onAbbrechen={() => {}} api={api} />),
      );
      const kopf = wurzel.querySelector<HTMLElement>(".kopfzeile")!;
      expect(getComputedStyle(kopf).display).toBe("none");
      const fb = host.querySelector<HTMLButtonElement>(".tag-oben .tag-aktionen button[data-aktion='feedback'][data-testid='feedback-symbol']")!;
      expect(fb).not.toBeNull();
      expect(getComputedStyle(fb).display).not.toBe("none");
      await act(async () => fb.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
      expect(anfrage).toHaveBeenLastCalledWith({});
      await act(async () => fb.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
      expect(anfrage).toHaveBeenLastCalledWith({ markieren: true });
    } finally {
      weg();
      stil.remove();
    }
  });

  it("shows one feedback button while loading and when checkoutVorschau fails (AT0886-TAG-FEEDBACK)", async () => {
    let ablehnen!: (e: unknown) => void;
    const { api } = fakeApi();
    api.checkoutVorschau = () => new Promise((_, r) => (ablehnen = r));
    await zeige(api);
    expect(wurzel.textContent).toContain("Dein Tag wird zusammengezählt …");
    expect(wurzel.querySelectorAll(".tag-oben .tag-aktionen button[data-aktion='feedback'][data-testid='feedback-symbol']")).toHaveLength(1);
    expect(wurzel.querySelectorAll('[data-testid="feedback-symbol"]')).toHaveLength(1);
    await act(async () => ablehnen(new Error("Vorschau fehlgeschlagen")));
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Vorschau fehlgeschlagen");
    expect(wurzel.querySelectorAll(".tag-oben .tag-aktionen button[data-aktion='feedback'][data-testid='feedback-symbol']")).toHaveLength(1);
    expect(wurzel.querySelectorAll('[data-testid="feedback-symbol"]')).toHaveLength(1);
  });

  it("offers back and retry when checkoutVorschau fails (VF-29)", async () => {
    const { api } = fakeApi();
    const erfolg = api.checkoutVorschau;
    let versuch = 0;
    api.checkoutVorschau = async () => {
      if (++versuch === 1) throw new Error("Checkout defekt");
      return erfolg();
    };
    const abgebrochen = vi.fn();
    wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    root = createRoot(wurzel);
    await act(async () =>
      root!.render(
        <Checkout datum="Freitag, 11. Dezember" faecher={FAECHER} onFertig={() => {}} onAbbrechen={abgebrochen} api={api} />,
      ),
    );
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Checkout defekt");
    expect(knopf("Zurück")).toBeTruthy();
    expect(knopf("Erneut versuchen")).toBeTruthy();

    await act(async () => knopf("Zurück").click());
    expect(abgebrochen).toHaveBeenCalledTimes(1);

    await act(async () => knopf("Erneut versuchen").click());
    expect(wurzel.textContent).toContain("Heute war ruhig.");
    expect(wurzel.querySelector('[role="alert"]')).toBeNull();
  });

  it("renders English checkout and BisMorgen copy when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const { api } = fakeApi();
      wurzel = document.createElement("div");
      document.body.appendChild(wurzel);
      root = createRoot(wurzel);
      await act(async () =>
        root!.render(
          <Checkout datum="Friday, Dec 11" faecher={FAECHER} onFertig={() => {}} onAbbrechen={() => {}} api={api} />,
        ),
      );
      expect(wurzel.textContent).toContain("Look what you accomplished.");
      expect(wurzel.textContent).toContain("Today was quiet.");
      await act(async () => knopf("Next").click());
      expect(wurzel.textContent).toContain("Want to jot something down?");
      await act(async () => knopf("Next").click());
      expect(wurzel.textContent).toContain("Finish day");

      await act(async () => root!.render(<BisMorgen onWeiter={() => {}} />));
      expect(wurzel.textContent).toContain("See you tomorrow.");
      expect(wurzel.textContent).toContain("Pop back in briefly");
    } finally {
      setzeAppSprache("de");
    }
  });
});
