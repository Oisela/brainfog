// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VorschlagEintrag, VorschlagListe } from "../api";
import type { VorschlagAktionen, VorschlagSteuerung } from "./editor/vorschlaege";
import { ABFRAGE_MS, markierungen, Vorschlaege, wer } from "./Vorschlaege";

const api = vi.hoisted(() => ({
  notizVorschlaege: vi.fn(),
  notizVorschlaegeAnnehmen: vi.fn(),
  notizVorschlagAblehnen: vi.fn(),
  notizVorschlagAntworten: vi.fn(),
  notizVorschlagZuruecknehmen: vi.fn(),
}));
vi.mock("../api", () => api);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TEXT = "Die Masse ist träge.";

function eintrag(id: string, felder: Partial<VorschlagEintrag> = {}): VorschlagEintrag {
  return {
    id,
    art: "vorschlag",
    sorte: "stil",
    anker: { text: "träge", davor: "", danach: "" },
    ersatz: "schwer",
    text: "Genauer.",
    von: "mcp",
    client: "claude-ai",
    am: "2026-11-03T10:00:00.000+01:00",
    stand: "s",
    status: "offen",
    entschieden_am: null,
    stelle: { von: 14, bis: 19, zeile: 1 },
    antworten: [],
    ...felder,
  };
}

function liste(eintraege: VorschlagEintrag[]): VorschlagListe {
  return { notiz: "N1", stand: "s", eintraege, offen: eintraege.filter((e) => e.status === "offen").length, unlesbar: 0 };
}

function steuerung() {
  let aktionen: VorschlagAktionen | null = null;
  const s = {
    erweiterung: [],
    schnappschuss: vi.fn(() => ({ text: TEXT, nr: 3 })),
    zeige: vi.fn(),
    anwenden: vi.fn(() => ({ nr: 4, umkehr: {} })),
    zuruecknehmen: vi.fn(() => true),
    setzeAktionen: vi.fn((a: VorschlagAktionen | null) => {
      aktionen = a;
    }),
    beiAenderung: vi.fn(() => () => {}),
    waehle: vi.fn(),
  };
  return { s: s as unknown as VorschlagSteuerung & typeof s, aktionen: () => aktionen! };
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  for (const f of Object.values(api)) f.mockReset();
  api.notizVorschlagAblehnen.mockResolvedValue(undefined);
  api.notizVorschlagAntworten.mockResolvedValue(undefined);
  api.notizVorschlagZuruecknehmen.mockResolvedValue(undefined);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function zeige(s: VorschlagSteuerung) {
  await act(async () => root.render(<Vorschlaege notiz="N1" steuerung={s} />));
}

function knopf(text: string): HTMLButtonElement {
  const b = [...host.querySelectorAll("button")].find((x) => x.textContent?.trim() === text);
  if (!b) throw new Error(`kein Knopf ${text}: ${host.innerHTML}`);
  return b;
}

async function klick(b: Element) {
  await act(async () => (b as HTMLElement).click());
}

describe("Vorschlaege", () => {
  it("shows nothing without suggestions", async () => {
    api.notizVorschlaege.mockResolvedValue(liste([]));
    const { s } = steuerung();
    await zeige(s);
    expect(host.innerHTML).toBe("");
    expect(api.notizVorschlaege).toHaveBeenCalledWith("N1", TEXT);
  });

  it("marks the open ones in the editor and counts them", async () => {
    api.notizVorschlaege.mockResolvedValue(
      liste([eintrag("V1"), eintrag("V2", { status: "abgelehnt", stelle: null }), eintrag("K1", { art: "kommentar", ersatz: null, sorte: null })]),
    );
    const { s } = steuerung();
    await zeige(s);
    expect(host.querySelector("[data-testid=vorschlaege-zahl]")?.textContent).toBe("2");
    const [marken, snap] = s.zeige.mock.calls[0];
    expect(marken.map((m: { id: string }) => m.id)).toEqual(["V1", "K1"]);
    expect(marken[0]).toMatchObject({ von: 14, bis: 19, ersatz: "schwer", titel: "Stil · KI (claude-ai)" });
    expect(snap).toEqual({ text: TEXT, nr: 3 });
  });

  it("takes one, says so and takes it back", async () => {
    api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1"), eintrag("V2", { anker: { text: "Masse", davor: "", danach: "" } })]));
    const ersetzung = { id: "V1", von: 14, bis: 19, ersatz: "schwer" };
    api.notizVorschlaegeAnnehmen.mockResolvedValue({ ersetzungen: [ersetzung], uebersprungen: [], text: "Die Masse ist schwer." });
    const { s } = steuerung();
    await zeige(s);
    await klick(knopf("Vorschläge2"));
    const zeilen = host.querySelectorAll("[data-testid=vorschlag-eintrag]");
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0].querySelector("del")?.textContent).toBe("träge");
    expect(zeilen[0].querySelector("ins")?.textContent).toBe("schwer");

    await klick(zeilen[0].querySelector(".vorschlag-knoepfe button")!);
    expect(api.notizVorschlaegeAnnehmen).toHaveBeenCalledWith("N1", ["V1"], TEXT);
    expect(s.anwenden).toHaveBeenCalledWith([ersetzung], { text: TEXT, nr: 3 });
    expect(host.querySelector("[data-testid=vorschlaege-meldung]")?.textContent).toContain("Angenommen.");

    await klick(knopf("Rückgängig"));
    expect(s.zuruecknehmen).toHaveBeenCalled();
    expect(api.notizVorschlagZuruecknehmen).toHaveBeenCalledWith("N1", "V1");
  });

  it("takes all at once and reports what was left", async () => {
    api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1"), eintrag("V2")]));
    api.notizVorschlaegeAnnehmen.mockResolvedValue({
      ersetzungen: [{ id: "V1", von: 14, bis: 19, ersatz: "schwer" }],
      uebersprungen: [{ id: "V2", grund: "Überschneidet sich mit einem anderen Vorschlag." }],
      text: "",
    });
    const { s } = steuerung();
    await zeige(s);
    await klick(knopf("Vorschläge2"));
    await klick(knopf("Alle annehmen"));
    expect(api.notizVorschlaegeAnnehmen).toHaveBeenCalledWith("N1", [], TEXT);
    expect(host.querySelector("[data-testid=vorschlaege-meldung]")?.textContent).toContain("Überschneidet");
  });

  it("does not keep a decision the editor could not apply", async () => {
    api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1")]));
    api.notizVorschlaegeAnnehmen.mockResolvedValue({ ersetzungen: [{ id: "V1", von: 14, bis: 19, ersatz: "x" }], uebersprungen: [], text: "" });
    const { s } = steuerung();
    s.anwenden.mockReturnValue(null as never);
    await zeige(s);
    await klick(knopf("Vorschläge1"));
    await klick(knopf("Annehmen"));
    expect(api.notizVorschlagZuruecknehmen).toHaveBeenCalledWith("N1", "V1");
    expect(host.querySelector("[role=alert]")?.textContent).toContain("noch einmal");
  });

  it("answers from the tooltip and refuses from the list", async () => {
    api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1"), eintrag("K1", { art: "kommentar", ersatz: null, sorte: null })]));
    const { s, aktionen } = steuerung();
    await zeige(s);
    await act(async () => aktionen().antworten("V1"));
    const feld = host.querySelector<HTMLTextAreaElement>("[data-testid=vorschlag-antwort]")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(feld, "Warum?");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await klick(knopf("Senden"));
    expect(api.notizVorschlagAntworten).toHaveBeenCalledWith("N1", "V1", "Warum?");
    await klick(knopf("Erledigt"));
    expect(api.notizVorschlagAblehnen).toHaveBeenCalledWith("N1", "K1");
  });

  it("picks up new suggestions while open, without redrawing an unchanged answer", async () => {
    vi.useFakeTimers();
    try {
      api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1")]));
      const { s } = steuerung();
      await zeige(s);
      expect(s.zeige).toHaveBeenCalledTimes(1);
      // The same answer on the next tick: nothing to draw again.
      await act(async () => vi.advanceTimersByTime(ABFRAGE_MS));
      expect(api.notizVorschlaege).toHaveBeenCalledTimes(2);
      expect(s.zeige).toHaveBeenCalledTimes(1);
      // Claude writes over the bridge: the next tick shows it, once.
      api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1"), eintrag("V2", { stelle: { von: 4, bis: 9, zeile: 1 } })]));
      await act(async () => vi.advanceTimersByTime(ABFRAGE_MS));
      expect(host.querySelector("[data-testid=vorschlaege-zahl]")?.textContent).toBe("2");
      expect(s.zeige).toHaveBeenCalledTimes(2);
      expect(s.zeige.mock.calls[1][0].map((m: { id: string }) => m.id)).toEqual(["V1", "V2"]);
      // Coming back to the window looks at once.
      api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1"), eintrag("V2"), eintrag("V3")]));
      await act(async () => window.dispatchEvent(new Event("focus")));
      expect(host.querySelector("[data-testid=vorschlaege-zahl]")?.textContent).toBe("3");
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops an older answer that comes after a newer one", async () => {
    let erste: (l: VorschlagListe) => void = () => {};
    api.notizVorschlaege
      .mockReturnValueOnce(new Promise((r) => (erste = r)))
      .mockResolvedValue(liste([eintrag("V1"), eintrag("V2")]));
    const { s } = steuerung();
    await zeige(s);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await act(async () => erste(liste([])));
    expect(host.querySelector("[data-testid=vorschlaege-zahl]")?.textContent).toBe("2");
    expect(s.zeige).toHaveBeenCalledTimes(1);
  });

  it("sets formulas in the list", async () => {
    api.notizVorschlaege.mockResolvedValue(
      liste([
        eintrag("V1", {
          anker: { text: "$E = mc^2$", davor: "", danach: "" },
          ersatz: "$E_0 = mc^2$",
          text: String.raw`Mit $\vb{p}$ und $\frac{1$.`,
        }),
      ]),
    );
    const { s } = steuerung();
    await zeige(s);
    await klick(knopf("Vorschläge1"));
    const zeile = host.querySelector("[data-testid=vorschlag-eintrag]")!;
    expect(zeile.querySelector("del .katex")).not.toBeNull();
    expect(zeile.querySelector("ins .katex")).not.toBeNull();
    expect(zeile.querySelector("ins")?.textContent).not.toContain("$");
    const grund = zeile.querySelector(".vorschlag-text")!;
    expect(grund.querySelector(".katex")).not.toBeNull();
    // A broken formula shows its source, the list stays.
    expect(grund.textContent).toContain(String.raw`\frac{1`);
  });

  it("names who wrote and marks only open places", () => {
    expect(wer("nutzer")).toBe("Du");
    expect(wer("mcp")).toBe("KI über MCP");
    expect(wer("tutor")).toBe("Tutor");
    expect(markierungen(liste([eintrag("V1", { status: "veraltet", stelle: null }), eintrag("V2")])).map((m) => m.id)).toEqual(["V2"]);
  });

  it("rolls back accepted suggestions when steuerung.anwenden throws and blocks concurrent tooltip clicks", async () => {
    api.notizVorschlaege.mockResolvedValue(liste([eintrag("V1")]));
    api.notizVorschlaegeAnnehmen.mockResolvedValue({
      ersetzungen: [{ id: "V1", von: 14, bis: 19, ersatz: "x" }],
      uebersprungen: [],
      text: "",
    });
    const { s, aktionen } = steuerung();
    s.anwenden.mockImplementation(() => {
      throw new RangeError("invalid range");
    });
    await zeige(s);

    await act(async () => {
      aktionen().annehmen("V1");
      aktionen().annehmen("V1");
    });
    expect(api.notizVorschlaegeAnnehmen).toHaveBeenCalledTimes(1);
    expect(api.notizVorschlagZuruecknehmen).toHaveBeenCalledWith("N1", "V1");
  });
});
