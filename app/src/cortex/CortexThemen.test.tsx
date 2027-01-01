// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { hilfsmittelSetzen, type FachZeile } from "../api";
import { behaltensratenSetzen, grenzeTagSetzen, wichtigkeitSetzen, type CortexThemen as Daten, type Wichtigkeit } from "./befehle";
import { LernzeitJeTag, StufenZahlen } from "./CortexEinstellungen";
import { CortexThemen } from "./CortexThemen";

// A tiny vault in memory: what the commands write, the next read returns.
const vault = vi.hoisted(() => ({
  stufen: { linsen: "muss", prismen: "behalten" } as Record<string, string>,
  raten: { muss: 0.95, behalten: 0.9, nicht_vergessen: 0.8 },
}));

vi.mock("./befehle", async (original) => ({
  ...(await original<typeof import("./befehle")>()),
  cortexThemen: vi.fn(
    async (): Promise<Daten> => ({
      themen: [
        { thema: "linsen", titel: "Linsen", wichtigkeit: vault.stufen.linsen as Wichtigkeit, gewaehlt: null, pruefungen: 3, anfang: true, hakte: "Frage 2a: „Warum der Sinus?“ (3. 12.); Punkt 2 neu gezeichnet (2. 12.)" },
        { thema: "prismen", titel: "Prismen", wichtigkeit: vault.stufen.prismen as Wichtigkeit, gewaehlt: "nutzer", pruefungen: 0, anfang: false, hakte: null },
      ],
      bereit: { muss: 1, bereit: 0, gesehen: 1, tage_bis: 12 },
      raten: { ...vault.raten },
    }),
  ),
  wichtigkeitSetzen: vi.fn(async (thema: string, wert: string) => {
    vault.stufen[thema] = wert;
  }),
  behaltensratenLesen: vi.fn(async () => ({ ...vault.raten })),
  behaltensratenSetzen: vi.fn(async (r: typeof vault.raten) => {
    vault.raten = r;
  }),
  grenzeJeTagLesen: vi.fn(async () => [null, null, null, null, null, null, 0]),
  grenzeTagSetzen: vi.fn(async () => undefined),
}));
vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  hilfsmittelSetzen: vi.fn(async () => undefined),
}));

const fach = { id: "optik", titel: "Optik", angaben: { prof: null, hilfsmittel: { modus: "keine", text: "Taschenrechner" }, termine: [] } } as unknown as FachZeile;

async function zeige(el: React.ReactElement) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  const root = createRoot(wurzel);
  await act(async () => root.render(el));
  return {
    wurzel,
    weg: async () => {
      await act(async () => root.unmount());
      wurzel.remove();
    },
  };
}

async function tippe(feld: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("Cortex: Themen", () => {
  it("shows each topic's importance and a click changes it for good (Testpunkte 1, 2)", async () => {
    const { wurzel, weg } = await zeige(<CortexThemen fach={fach} onGeaendert={() => {}} />);
    const zeile = (id: string) => wurzel.querySelector(`tr[data-thema="${id}"]`)!;
    expect(zeile("linsen").textContent).toContain("muss ich wirklich können");
    expect(zeile("linsen").textContent).toContain("Vorschlag");
    expect(zeile("linsen").textContent).toContain("3×");
    expect(zeile("linsen").querySelector(".cortex-kette .geschafft")!.getAttribute("aria-label")).toBe("Ansatz allein gefunden");
    expect([...zeile("linsen").querySelectorAll(".cortex-kette > span")].map((s) => s.textContent)).toEqual(["Σ", "➤", "⟳"]);
    expect(zeile("linsen").querySelectorAll(".cortex-kette .offen")).toHaveLength(2);
    expect(zeile("prismen").textContent).toContain("einfach behalten");
    expect(zeile("prismen").textContent).toContain("nur Karten");
    expect(wurzel.querySelector('[data-testid="cortex-bereit"]')!.textContent).toBe("0 von 1 wichtigen Themen sitzen.");
    expect(wurzel.textContent).toContain("Prüfung in 12 Tagen");

    await act(async () => zeile("prismen").querySelector("button")!.click());
    expect(wichtigkeitSetzen).toHaveBeenCalledWith("prismen", "nicht_vergessen");
    expect(zeile("prismen").textContent).toContain("nicht ganz vergessen");
    expect(zeile("prismen").textContent).toContain("selten");
    await weg();

    // Opened again, it still stands so.
    const wieder = await zeige(<CortexThemen fach={fach} onGeaendert={() => {}} />);
    expect(wieder.wurzel.querySelector('tr[data-thema="prismen"]')!.textContent).toContain("nicht ganz vergessen");
    await wieder.weg();
  });

  it("shows where it caught under the topic and nothing under one that never did (KW8b)", async () => {
    const { wurzel, weg } = await zeige(<CortexThemen fach={fach} onGeaendert={() => {}} />);
    const hakte = wurzel.querySelector('[data-testid="hakte-linsen"]')!;
    expect(hakte.textContent).toBe("Hakte: Frage 2a: „Warum der Sinus?“ (3. 12.); Punkt 2 neu gezeichnet (2. 12.)");
    // Under the title, in the same cell: the link or the title comes first.
    expect(hakte.parentElement!.textContent!.startsWith("Linsen")).toBe(true);
    expect(wurzel.querySelector('[data-testid="hakte-prismen"]')).toBeNull();
    await weg();
  });

  it("switches the formula sheet at the subject and keeps its words (Testpunkt 5)", async () => {
    const geaendert = vi.fn();
    const { wurzel, weg } = await zeige(<CortexThemen fach={fach} onGeaendert={geaendert} />);
    const schalter = wurzel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    await act(async () => schalter.click());
    expect(hilfsmittelSetzen).toHaveBeenCalledWith("optik", "eigene", "Taschenrechner");
    expect(geaendert).toHaveBeenCalled();
    await weg();
  });

  it("a given sheet switched off and on again stays given", async () => {
    const mit = (modus: string) => ({ ...fach, angaben: { ...fach.angaben!, hilfsmittel: { modus, text: null } } }) as FachZeile;
    // The parent reloads the subject after each switch.
    function Fach() {
      const [f, setF] = useState(mit("gestellt"));
      return <CortexThemen fach={f} onGeaendert={() => setF((alt) => mit(alt.angaben!.hilfsmittel!.modus === "keine" ? "gestellt" : "keine"))} />;
    }
    const e = await zeige(<Fach />);
    const schalter = () => e.wurzel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => schalter().click());
    expect(hilfsmittelSetzen).toHaveBeenLastCalledWith("optik", "keine", null);
    expect(schalter().getAttribute("aria-checked")).toBe("false");
    await act(async () => schalter().click());
    expect(hilfsmittelSetzen).toHaveBeenLastCalledWith("optik", "gestellt", null);
    await e.weg();
  });

  it("a rate set in the settings shows in the list (Testpunkt 13)", async () => {
    const e = await zeige(<StufenZahlen />);
    const feld = e.wurzel.querySelector<HTMLInputElement>("#rate-behalten")!;
    expect(feld.value).toBe("0,90");
    await tippe(feld, "0,85");
    await act(async () => e.wurzel.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(behaltensratenSetzen).toHaveBeenCalledWith({ muss: 0.95, behalten: 0.85, nicht_vergessen: 0.8 });
    expect(e.wurzel.textContent).toContain("Gespeichert.");

    // The range is the core's: its refusal shows as it comes.
    vi.mocked(behaltensratenSetzen).mockRejectedValueOnce("Jede Zahl liegt zwischen 0,70 und 0,99.");
    await tippe(feld, "0,5");
    await act(async () => e.wurzel.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(behaltensratenSetzen).toHaveBeenLastCalledWith({ muss: 0.95, behalten: 0.5, nicht_vergessen: 0.8 });
    expect(e.wurzel.textContent).toContain("zwischen 0,70 und 0,99");
    await e.weg();

    const liste = await zeige(<CortexThemen fach={fach} onGeaendert={() => {}} />);
    expect(liste.wurzel.querySelector(".cortex-legende")!.textContent).toContain("einfach behalten 0,85");
    await liste.weg();
  });

  it("saves the learning time of one weekday on leaving its field", async () => {
    const { wurzel, weg } = await zeige(<LernzeitJeTag />);
    const montag = wurzel.querySelector<HTMLInputElement>('input[aria-label="Lernzeit am Montag in Minuten"]')!;
    const sonntag = wurzel.querySelector<HTMLInputElement>('input[aria-label="Lernzeit am Sonntag in Minuten"]')!;
    expect([montag.value, sonntag.value]).toEqual(["", "0"]);
    await tippe(montag, "30");
    await act(async () => {
      montag.focus();
      montag.blur();
    });
    expect(grenzeTagSetzen).toHaveBeenCalledWith(0, 30);
    expect(wurzel.textContent).toContain("Montag gespeichert.");

    vi.mocked(grenzeTagSetzen).mockClear();
    await tippe(sonntag, "x");
    await act(async () => {
      sonntag.focus();
      sonntag.blur();
    });
    expect(grenzeTagSetzen).not.toHaveBeenCalled();
    expect(wurzel.textContent).toContain("0 ist ein freier Tag");
    await weg();
  });

  it("shows progress bar, attached whiteboards/lessons and pre-generate/update actions per topic", async () => {
    const onVorab = vi.fn();
    const onWb = vi.fn();
    const { wurzel, weg } = await zeige(
      <CortexThemen
        fach={fach}
        onGeaendert={() => {}}
        whiteboards={[
          { id: "wb-l", titel: "Tafel Linsen", themaId: "linsen" },
          { id: "wb-x", titel: "Freie Tafel" },
        ]}
        lektionen={[{ id: "lek-l", titel: "Lektion Linsen", themaId: "linsen", status: "bereit" }]}
        onVorabGenerieren={onVorab}
        onWhiteboardOeffnen={onWb}
      />,
    );

    expect(wurzel.querySelector('[data-testid="cortex-themen-fortschritt"]')?.textContent).toContain("33 %");
    expect(wurzel.querySelector('[data-testid="thema-update-linsen"]')?.textContent).toBe("Lektion updaten");
    expect(wurzel.querySelector('[data-testid="thema-vorab-prismen"]')?.textContent).toBe("Vorab generieren");
    expect(wurzel.querySelector('[data-testid="cortex-themen-weitere"]')?.textContent).toContain("Freie Tafel");

    expect(wurzel.querySelector('[data-testid="thema-update-linsen"]')?.getAttribute("title")?.length).toBeGreaterThan(0);
    expect(wurzel.querySelector('[data-testid="thema-vorab-prismen"]')?.getAttribute("title")?.length).toBeGreaterThan(0);

    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="thema-update-linsen"]')!.click());
    expect(onVorab).toHaveBeenCalledWith({ id: "linsen", titel: "Linsen", istUpdate: true, lektionId: "lek-l" });

    await act(async () => wurzel.querySelector<HTMLButtonElement>('[data-testid="thema-vorab-prismen"]')!.click());
    expect(onVorab).toHaveBeenCalledWith({ id: "prismen", titel: "Prismen", istUpdate: false, lektionId: undefined });

    await weg();

    // Without onWhiteboardOeffnen, whiteboards render as chips instead of no-op buttons.
    const ohneHandler = await zeige(
      <CortexThemen
        fach={fach}
        onGeaendert={() => {}}
        whiteboards={[
          { id: "wb-l", titel: "Tafel Linsen", themaId: "linsen" },
          { id: "wb-x", titel: "Freie Tafel" },
        ]}
      />,
    );
    expect(ohneHandler.wurzel.querySelector('[data-testid="cortex-themen-weitere"] button')).toBeNull();
    expect(ohneHandler.wurzel.querySelector('[data-testid="cortex-themen-weitere"] .chip')?.textContent).toBe("Freie Tafel");
    await ohneHandler.weg();
  });
});
