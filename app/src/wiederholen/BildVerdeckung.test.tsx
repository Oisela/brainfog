// @vitest-environment happy-dom
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { BildVerdeckung } from "../../../typen/BildVerdeckung";
import type { VaultSummary } from "../api";
import type { BildLader } from "../bild/bild";
import { BildKontext } from "../bild/BildDialog";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { VaultContext } from "../vault";
import type { Karte, KartenEntwurf, McAntwort, SitzungsWirkung, Wiederholen as Heute, WiederholenApi } from "./api";
import { abfrageMasken, naechsteFeldId, normiereRechteck, pruefeVerdeckungEntwurf } from "./bildVerdeckung";
import { BildVerdeckungAnsicht } from "./BildVerdeckungAnsicht";
import { BildVerdeckungEditor } from "./BildVerdeckungEditor";
import { KartenEditor } from "./KartenEditor";
import { Wiederholen } from "./Wiederholen";

const tauriInvoke = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: tauriInvoke,
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

vi.mock("../notizen/SeitenEditor", () => ({
  default: ({
    anfang,
    bereich,
    onAendern,
  }: {
    anfang: string;
    bereich: string;
    onAendern: (t: string) => void;
  }) => <textarea aria-label={bereich} defaultValue={anfang} onChange={(e) => onAendern(e.target.value)} />,
}));

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>';

const VERDECKUNG: BildVerdeckung = {
  bild_pfad: "anhang/optik/linse.svg",
  felder: [
    {
      id: "f",
      x: 0.6,
      y: 0.45,
      breite: 0.15,
      hoehe: 0.2,
      loesung: "Brennpunkt",
      hinweis: "Wo treffen sich die Strahlen?",
    },
    {
      id: "g",
      x: 0.05,
      y: 0.3,
      breite: 0.2,
      hoehe: 0.25,
      loesung: "Gegenstand",
    },
  ],
};

const BILD_KARTE: Karte = {
  id: "KB1",
  art: "begriff",
  frage: "Was ist im Strahlengang verdeckt?",
  auftrag: "",
  antwort: "Sammellinse",
  gueltig_wenn: null,
  grenzfaelle: [],
  fallen: [],
  optionen: [],
  richtig: [],
  stichworte_zuerst: false,
  ohne_optionen: false,
  thema_titel: "Optik",
  quelle: null,
  luecke: null,
  thema: "T1",
  eintippen: false,
  bild_verdeckung: VERDECKUNG,
};

function fakeLader(dateien: Record<string, string>) {
  return vi.fn<BildLader>(async (pfad) => {
    const inhalt = dateien[pfad];
    if (inhalt === undefined) throw new Error("fehlt");
    return new TextEncoder().encode(inhalt).buffer as ArrayBuffer;
  });
}

let root: Root | null = null;
let wurzel: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  wurzel?.remove();
  wurzel = null;
});

async function zeige(el: ReactElement, lader: BildLader = fakeLader({ "anhang/optik/linse.svg": SVG })) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () => root!.render(<BildKontext.Provider value={lader}>{el}</BildKontext.Provider>));
  await act(async () => {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  });
  return wurzel;
}

describe("bildVerdeckung helpers", () => {
  it("computes mask states for both modes and revealed state", () => {
    expect(abfrageMasken(VERDECKUNG, "f", false, false)).toEqual([
      { id: "f", zustand: "ziel" },
      { id: "g", zustand: "verdeckt" },
    ]);
    expect(abfrageMasken(VERDECKUNG, "f", true, false)).toEqual([
      { id: "f", zustand: "ziel" },
      { id: "g", zustand: "aufgedeckt" },
    ]);
    expect(abfrageMasken(VERDECKUNG, "f", false, true)).toEqual([
      { id: "f", zustand: "aufgedeckt" },
      { id: "g", zustand: "aufgedeckt" },
    ]);
  });

  it("normalizes dragged rectangles into 0..1 coordinates and rejects tiny clicks", () => {
    expect(normiereRechteck(0.8, 0.7, 0.2, 0.1)).toEqual({
      x: 0.2,
      y: 0.1,
      breite: 0.6,
      hoehe: 0.6,
    });
    expect(normiereRechteck(-0.2, 0.5, 1.4, 0.9)).toEqual({
      x: 0,
      y: 0.5,
      breite: 1,
      hoehe: 0.4,
    });
    expect(normiereRechteck(0.3, 0.3, 0.31, 0.31)).toBeNull();
  });

  it("generates unique field ids and validates occlusion drafts", () => {
    expect(naechsteFeldId(VERDECKUNG.felder)).toBe("f1");
    expect(naechsteFeldId([{ ...VERDECKUNG.felder[0], id: "f1" }])).toBe("f2");
    expect(pruefeVerdeckungEntwurf(VERDECKUNG)).toBeNull();
    expect(pruefeVerdeckungEntwurf({ bild_pfad: "../x.png", felder: VERDECKUNG.felder })).toBeTruthy();
    expect(pruefeVerdeckungEntwurf({ bild_pfad: "anhang/a.png", felder: [] })).toBeTruthy();
    expect(
      pruefeVerdeckungEntwurf({
        bild_pfad: "anhang/a.png",
        felder: [{ ...VERDECKUNG.felder[0], loesung: "   " }],
      }),
    ).toBeTruthy();
  });
});

describe("BildVerdeckungAnsicht", () => {
  it("renders covered masks with active target highlighted and lifts them on reveal", async () => {
    const w = await zeige(<BildVerdeckungAnsicht verdeckung={VERDECKUNG} aufgedeckt={false} />);
    const ziel = w.querySelector('[data-testid="verdeck-maske-f"]') as HTMLElement;
    const andere = w.querySelector('[data-testid="verdeck-maske-g"]') as HTMLElement;
    expect(ziel).not.toBeNull();
    expect(ziel.dataset.zustand).toBe("ziel");
    expect(ziel.style.left).toBe("60%");
    expect(ziel.style.top).toBe("45%");
    expect(ziel.style.width).toBe("15%");
    expect(ziel.style.height).toBe("20%");
    expect(andere.dataset.zustand).toBe("verdeckt");
    expect(w.querySelector('[data-testid="verdeck-hinweis"]')?.textContent).toContain("Wo treffen sich die Strahlen?");
    expect(w.textContent).not.toContain("Brennpunkt");

    // Toggle "Nur Ziel verdecken" keeps target covered and uncovers context mask.
    const schalter = Array.from(w.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Nur Ziel verdecken"),
    ) as HTMLButtonElement;
    expect(schalter).toBeDefined();
    await act(async () => schalter.click());
    expect((w.querySelector('[data-testid="verdeck-maske-f"]') as HTMLElement).dataset.zustand).toBe("ziel");
    expect((w.querySelector('[data-testid="verdeck-maske-g"]') as HTMLElement).dataset.zustand).toBe("aufgedeckt");

    // Re-render revealed: all masks lifted and solutions visible.
    await act(async () =>
      root!.render(
        <BildKontext.Provider value={fakeLader({ "anhang/optik/linse.svg": SVG })}>
          <BildVerdeckungAnsicht verdeckung={VERDECKUNG} aufgedeckt={true} />
        </BildKontext.Provider>,
      ),
    );
    expect((w.querySelector('[data-testid="verdeck-maske-f"]') as HTMLElement).dataset.zustand).toBe("aufgedeckt");
    expect((w.querySelector('[data-testid="verdeck-maske-g"]') as HTMLElement).dataset.zustand).toBe("aufgedeckt");
    expect(w.textContent).toContain("Brennpunkt");
    expect(w.textContent).toContain("Gegenstand");
  });

  it("renders solutions without raw HTML injection", async () => {
    const xss: BildVerdeckung = {
      bild_pfad: "anhang/optik/linse.svg",
      felder: [
        {
          id: "x1",
          x: 0.1,
          y: 0.1,
          breite: 0.2,
          hoehe: 0.2,
          loesung: '<script>window.__xss=1</script><img src="x" onerror="alert(1)">',
        },
      ],
    };
    const w = await zeige(<BildVerdeckungAnsicht verdeckung={xss} aufgedeckt={true} />);
    expect(w.querySelector("script")).toBeNull();
    expect(w.querySelectorAll("img").length).toBe(1); // Only the safe vault image itself.
  });

  it("shows a fallback message when the image is missing", async () => {
    const w = await zeige(<BildVerdeckungAnsicht verdeckung={VERDECKUNG} aufgedeckt={false} />, fakeLader({}));
    expect(w.querySelector('[data-testid="bild-verdeckung-fehlt"]')?.textContent).toContain("linse.svg");
  });
});

describe("BildVerdeckungEditor", () => {
  it("draws a new normalized mask on pointer drag and deletes masks", async () => {
    let aktuell: BildVerdeckung | null = { bild_pfad: "anhang/optik/linse.svg", felder: [] };
    const onAendern = vi.fn((neu: BildVerdeckung | null) => {
      aktuell = neu;
    });
    const w = await zeige(<BildVerdeckungEditor wert={aktuell} onAendern={onAendern} />);
    const flaeche = w.querySelector('[data-testid="bild-verdeckung-editor-flaeche"]') as HTMLElement;
    expect(flaeche).not.toBeNull();
    vi.spyOn(flaeche, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 50,
      width: 200,
      height: 100,
      right: 300,
      bottom: 150,
      x: 100,
      y: 50,
      toJSON: () => {},
    });

    const setCapture = vi.fn();
    const releaseCapture = vi.fn();
    flaeche.setPointerCapture = setCapture;
    flaeche.hasPointerCapture = vi.fn(() => true);
    flaeche.releasePointerCapture = releaseCapture;

    await act(async () => {
      flaeche.dispatchEvent(
        new PointerEvent("pointerdown", { clientX: 120, clientY: 60, button: 0, pointerId: 7, bubbles: true }),
      );
    });
    expect(setCapture).toHaveBeenCalledWith(7);
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointermove", { clientX: 220, clientY: 110, pointerId: 7, bubbles: true }));
    });
    expect(w.querySelector('[data-testid="maske-vorschau"]')).not.toBeNull();
    await act(async () => {
      flaeche.dispatchEvent(new PointerEvent("pointerup", { clientX: 220, clientY: 110, pointerId: 7, bubbles: true }));
    });
    expect(releaseCapture).toHaveBeenCalledWith(7);

    expect(onAendern).toHaveBeenCalledTimes(1);
    expect(aktuell!.felder).toHaveLength(1);
    expect(aktuell!.felder[0]).toMatchObject({
      id: "f1",
      x: 0.1,
      y: 0.1,
      breite: 0.5,
      hoehe: 0.5,
      loesung: "",
    });

    // Re-render with the new mask and delete it.
    await act(async () =>
      root!.render(
        <BildKontext.Provider value={fakeLader({ "anhang/optik/linse.svg": SVG })}>
          <BildVerdeckungEditor wert={aktuell} onAendern={onAendern} />
        </BildKontext.Provider>,
      ),
    );
    const loeschen = w.querySelector('button[aria-label="Maske f1 löschen"]') as HTMLButtonElement;
    expect(loeschen).not.toBeNull();
    await act(async () => loeschen.click());
    expect(aktuell!.felder).toHaveLength(0);
  });
});

describe("Wiederholen with Bild verdecken", () => {
  it("keeps FSRS ratings locked until Space reveals the masks, then grades honestly", async () => {
    const heute: Heute = {
      karten: [BILD_KARTE],
      minuten: 1,
      neue_pausiert: false,
      rueckstand: false,
      wartet_auf_stufe: false,
    };
    const wirkung: SitzungsWirkung = {
      karten: 1,
      haelt_tage: 7,
      gewusst: 1,
      muehe: 0,
      nicht_gewusst: 0,
      hakte: [],
    };
    const entwurf: KartenEntwurf = {
      id: "KB1",
      felder: [{ name: "titel", titel: "Titel", wert: "Linse" }],
      gesperrt: null,
      stand: "s1",
      bild_verdeckung: VERDECKUNG,
    };
    const mockApi: WiederholenApi = {
      heute: vi.fn(async () => heute),
      starten: vi.fn(async () => "S1"),
      bewerten: vi.fn(async () => {}),
      mc: vi.fn(async (_s: string, _k: string, _a: McAntwort) => ({ richtig: true, note: 3 })),
      eintippen: vi.fn(async () => ({ richtig: true, note: 3, erwartet: "" })),
      eintippenKorrigieren: vi.fn(async () => ({ richtig: true, note: 3, erwartet: "" })),
      beenden: vi.fn(async () => wirkung),
      schlecht: vi.fn(async () => {}),
      markieren: vi.fn(async () => {}),
      entwurf: vi.fn(async () => entwurf),
      speichern: vi.fn(async () => ({ karte: BILD_KARTE, stand: "s2" })),
      bildVerdeckungSpeichern: vi.fn(async () => ({ karte: BILD_KARTE, stand: "s2" })),
    };
    const vault = { vault: { root: "/tmp/vault" } as VaultSummary, wechsle: () => {}, fehler: null };
    const nav = { geheZu: vi.fn(), lernpfad: vi.fn() } as unknown as Navigation;

    const w = await zeige(
      <VaultContext.Provider value={vault}>
        <NavigationKontext.Provider value={nav}>
          <Wiederholen api={mockApi} />
        </NavigationKontext.Provider>
      </VaultContext.Provider>,
    );

    // Before reveal: masks are covered and FSRS buttons are not shown yet.
    expect((w.querySelector('[data-testid="verdeck-maske-f"]') as HTMLElement).dataset.zustand).toBe("ziel");
    expect(w.querySelector('[aria-label="Wie gut saß die Antwort?"]')).toBeNull();

    // Press Space to reveal.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    });
    expect((w.querySelector('[data-testid="verdeck-maske-f"]') as HTMLElement).dataset.zustand).toBe("aufgedeckt");
    expect(w.querySelector('[aria-label="Wie gut saß die Antwort?"]')).not.toBeNull();

    // Press "3" to rate "Sofort gewusst".
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "3", bubbles: true, cancelable: true }));
    });
    expect(mockApi.bewerten).toHaveBeenCalledWith("S1", "KB1", 3);
  });

  it("restores bild_verdeckung on Rückgängig after removing masks in Wiederholen", async () => {
    const heute: Heute = {
      karten: [BILD_KARTE],
      minuten: 1,
      neue_pausiert: false,
      rueckstand: false,
      wartet_auf_stufe: false,
    };
    const entwurf: KartenEntwurf = {
      id: "KB1",
      felder: [{ name: "titel", titel: "Titel", wert: "Linse" }],
      gesperrt: null,
      stand: "s1",
      bild_verdeckung: VERDECKUNG,
    };
    const ohneBild: Karte = { ...BILD_KARTE, bild_verdeckung: undefined };
    const bildVerdeckungSpeichern = vi
      .fn()
      .mockResolvedValueOnce({ karte: ohneBild, stand: "s2" })
      .mockResolvedValueOnce({ karte: BILD_KARTE, stand: "s3" });
    const speichern = vi.fn(async () => ({ karte: BILD_KARTE, stand: "s-unexpected" }));
    const mockApi: WiederholenApi = {
      heute: vi.fn(async () => heute),
      starten: vi.fn(async () => "S1"),
      bewerten: vi.fn(async () => {}),
      mc: vi.fn(async (_s: string, _k: string, _a: McAntwort) => ({ richtig: true, note: 3 })),
      eintippen: vi.fn(async () => ({ richtig: true, note: 3, erwartet: "" })),
      eintippenKorrigieren: vi.fn(async () => ({ richtig: true, note: 3, erwartet: "" })),
      beenden: vi.fn(async () => ({ karten: 0, haelt_tage: 0, gewusst: 0, muehe: 0, nicht_gewusst: 0, hakte: [] })),
      schlecht: vi.fn(async () => {}),
      markieren: vi.fn(async () => {}),
      entwurf: vi.fn(async () => entwurf),
      speichern,
      bildVerdeckungSpeichern,
    };
    const vault = { vault: { root: "/tmp/vault" } as VaultSummary, wechsle: () => {}, fehler: null };
    const nav = { geheZu: vi.fn(), lernpfad: vi.fn() } as unknown as Navigation;

    const w = await zeige(
      <VaultContext.Provider value={vault}>
        <NavigationKontext.Provider value={nav}>
          <Wiederholen api={mockApi} />
        </NavigationKontext.Provider>
      </VaultContext.Provider>,
    );

    const knopf = (text: string) =>
      Array.from(w.querySelectorAll("button")).find((b) => b.textContent?.includes(text)) as HTMLButtonElement;

    await act(async () => knopf("Bearbeiten").click());
    await vi.dynamicImportSettled();
    await act(async () => {});

    await act(async () => knopf("Entfernen").click());
    await act(async () => knopf("Speichern").click());
    expect(bildVerdeckungSpeichern).toHaveBeenCalledWith("KB1", "s1", null);
    expect(speichern).not.toHaveBeenCalled();
    expect(w.querySelector('[data-testid="verdeck-maske-f"]')).toBeNull();

    await act(async () => knopf("Rückgängig").click());
    expect(bildVerdeckungSpeichern).toHaveBeenLastCalledWith("KB1", "s2", VERDECKUNG);
    expect(speichern).not.toHaveBeenCalled();
    expect(w.querySelector('[data-testid="verdeck-maske-f"]')).not.toBeNull();
  });
});

describe("KartenEditor with Bild verdecken", () => {
  it("trims bild_pfad and keeps updated stand after partial save failure on retry", async () => {
    const entwurf: KartenEntwurf = {
      id: "KB1",
      felder: [{ name: "titel", titel: "Titel", wert: "Alt" }],
      gesperrt: null,
      stand: "s1",
      bild_verdeckung: VERDECKUNG,
    };
    const speichern = vi.fn(async () => ({ karte: BILD_KARTE, stand: "s2" }));
    const bildVerdeckungSpeichern = vi
      .fn()
      .mockRejectedValueOnce(new Error("temporär abgelehnt"))
      .mockResolvedValueOnce({ karte: BILD_KARTE, stand: "s3" });
    const onGespeichert = vi.fn();

    const w = await zeige(
      <KartenEditor
        api={{
          entwurf: vi.fn(async () => entwurf),
          speichern,
          bildVerdeckungSpeichern,
        }}
        karte="KB1"
        onGespeichert={onGespeichert}
        onSchliessen={vi.fn()}
      />,
    );
    await vi.dynamicImportSettled();
    await act(async () => {});

    const textFeld = w.querySelector('textarea[aria-label="Titel"]') as HTMLTextAreaElement;
    const pfadFeld = w.querySelector('input[aria-label="Bildpfad im Vault"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textFeld, "Neu");
      textFeld.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        pfadFeld,
        "  anhang/optik/linse.svg  ",
      );
      pfadFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const speichernKnopf = Array.from(w.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Speichern"),
    ) as HTMLButtonElement;

    // Attempt 1: text save succeeds (stand s1 -> s2), occlusion save fails; bild_pfad is trimmed.
    await act(async () => speichernKnopf.click());
    expect(speichern).toHaveBeenCalledTimes(1);
    expect(speichern).toHaveBeenCalledWith("KB1", "s1", { titel: "Neu" });
    expect(bildVerdeckungSpeichern).toHaveBeenCalledTimes(1);
    expect(bildVerdeckungSpeichern).toHaveBeenCalledWith("KB1", "s2", {
      ...VERDECKUNG,
      bild_pfad: "anhang/optik/linse.svg",
    });
    expect(onGespeichert).not.toHaveBeenCalled();

    // Attempt 2: retries only bildVerdeckungSpeichern with updated stand "s2".
    await act(async () => speichernKnopf.click());
    expect(speichern).toHaveBeenCalledTimes(1);
    expect(bildVerdeckungSpeichern).toHaveBeenCalledTimes(2);
    expect(bildVerdeckungSpeichern).toHaveBeenLastCalledWith("KB1", "s2", {
      ...VERDECKUNG,
      bild_pfad: "anhang/optik/linse.svg",
    });
    expect(onGespeichert).toHaveBeenCalledWith(
      expect.objectContaining({
        stand: "s3",
        vorher: { titel: "Alt" },
        textGeaendert: true,
        vorherBildVerdeckung: VERDECKUNG,
      }),
    );
  });
});
