// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { KarteGespeichert, KartenZeile } from "../wiederholen/api";
import { filtere, themenVon } from "./karten-liste";
import { KartenListe } from "./KartenListe";

// CodeMirror needs real layout; here a plain field stands in for it.
vi.mock("../notizen/SeitenEditor", () => ({
  default: ({ anfang, bereich, onAendern }: { anfang: string; bereich: string; onAendern: (t: string) => void }) => (
    <textarea aria-label={bereich} defaultValue={anfang} onChange={(e) => onAendern(e.target.value)} />
  ),
}));

const zeile = (id: string, frage: string, teil: Partial<KartenZeile> = {}): KartenZeile => ({
  id,
  art: "mc",
  frage,
  suchtext: frage,
  thema: "T1",
  thema_titel: "Drude",
  gesperrt: false,
  bearbeitet: false,
  faellig_am: null,
  wackelig: false,
  ...teil,
});

const ZEILEN = [
  zeile("K1", "Wie groß ist $k_BT$?", { gesperrt: true, suchtext: "Wie groß 26 meV" }),
  zeile("K2", "Was ist die Größe?", { thema: "T2", thema_titel: "Bänder", art: "formel", bearbeitet: true }),
];

describe("filtere", () => {
  it("finds all words in any order, across umlauts, in the card and its topic", () => {
    expect(filtere(ZEILEN, "26 MEV", "").map((z) => z.id)).toEqual(["K1"]);
    expect(filtere(ZEILEN, "grosse was", "").map((z) => z.id)).toEqual(["K2"]);
    expect(filtere(ZEILEN, "bander", "").map((z) => z.id)).toEqual(["K2"]);
    expect(filtere(ZEILEN, "", "T1").map((z) => z.id)).toEqual(["K1"]);
    expect(filtere(ZEILEN, "grosse", "T1")).toEqual([]);
  });

  it("names each topic once, in the order of the list", () => {
    const l = themenVon([...ZEILEN, zeile("K3", "Noch eine"), zeile("K4", "Ohne", { thema: null, thema_titel: null })]);
    expect(l).toEqual([
      { id: "T1", titel: "Drude" },
      { id: "T2", titel: "Bänder" },
    ]);
  });
});

let root: Root | null = null;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  wurzel?.remove();
});

function attrappe() {
  return {
    entwurf: vi.fn(async (id: string) => ({
      id,
      felder: [{ name: "loesung", titel: "Erklärung", wert: "Alt" }],
      gesperrt: null,
      stand: "s1",
    })),
    speichern: vi.fn(
      async (): Promise<KarteGespeichert> => ({
        karte: null,
        stand: "s2",
      }),
    ),
  };
}

async function zeige(zeilen: KartenZeile[], api = attrappe(), onGeaendert = vi.fn()) {
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () => root!.render(<KartenListe zeilen={zeilen} api={api} onGeaendert={onGeaendert} />));
  return { api, onGeaendert };
}

const zeilen = () => [...wurzel.querySelectorAll<HTMLButtonElement>("[data-testid=karten-zeile]")];

function knopf(text: string): HTMLButtonElement {
  const b = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(text));
  if (!b) throw new Error(`no button ${text}: ${wurzel.textContent}`);
  return b;
}

describe("KartenListe", () => {
  it("shows locked and changed cards as such", async () => {
    await zeige(ZEILEN);
    expect(zeilen()).toHaveLength(2);
    expect(zeilen()[0].textContent).toContain("ohne bekanntes Thema");
    expect(zeilen()[1].textContent).toContain("Formel · Bänder · bearbeitet");
    expect(wurzel.textContent).toContain("2 Karten");
  });

  it("opens a card, saves it and can take that back", async () => {
    const { api, onGeaendert } = await zeige(ZEILEN);
    await act(async () => zeilen()[0].click());
    await vi.dynamicImportSettled();
    await act(async () => {});
    expect(api.entwurf).toHaveBeenCalledWith("K1");
    const feld = wurzel.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Neu");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Speichern").click());
    expect(api.speichern).toHaveBeenCalledWith("K1", "s1", { loesung: "Neu" });
    expect(onGeaendert).toHaveBeenCalledTimes(1);
    expect(wurzel.querySelector("[data-testid=karte-gespeichert]")).not.toBeNull();

    await act(async () => knopf("Rückgängig").click());
    expect(api.speichern).toHaveBeenLastCalledWith("K1", "s2", { loesung: "Alt" });
    expect(onGeaendert).toHaveBeenCalledTimes(2);
    expect(wurzel.querySelector("[data-testid=karte-gespeichert]")).toBeNull();
  });

  it("restores bild_verdeckung on Rückgängig when edited in KartenListe", async () => {
    const verdeckung = {
      bild_pfad: "anhang/optik/linse.svg",
      felder: [{ id: "f1", x: 0.1, y: 0.2, breite: 0.3, hoehe: 0.2, loesung: "Fokus" }],
    };
    const api = {
      entwurf: vi.fn(async (id: string) => ({
        id,
        felder: [{ name: "loesung", titel: "Erklärung", wert: "Alt" }],
        gesperrt: null,
        stand: "s1",
        bild_verdeckung: verdeckung,
      })),
      speichern: vi.fn(async (): Promise<KarteGespeichert> => ({ karte: null, stand: "s-text" })),
      bildVerdeckungSpeichern: vi
        .fn()
        .mockResolvedValueOnce({ karte: null, stand: "s2" })
        .mockResolvedValueOnce({ karte: null, stand: "s3" }),
    };
    const { onGeaendert } = await zeige(ZEILEN, api);
    await act(async () => zeilen()[0].click());
    await vi.dynamicImportSettled();
    await act(async () => {});

    await act(async () => knopf("Entfernen").click());
    await act(async () => knopf("Speichern").click());
    expect(api.bildVerdeckungSpeichern).toHaveBeenCalledWith("K1", "s1", null);
    expect(api.speichern).not.toHaveBeenCalled();

    await act(async () => knopf("Rückgängig").click());
    expect(api.bildVerdeckungSpeichern).toHaveBeenLastCalledWith("K1", "s2", verdeckung);
    expect(api.speichern).not.toHaveBeenCalled();
    expect(onGeaendert).toHaveBeenCalledTimes(2);
  });

  it("draws a long list in pieces", async () => {
    const viele = Array.from({ length: 70 }, (_, i) => zeile(`K${i}`, `Frage ${i}`));
    await zeige(viele);
    expect(zeilen()).toHaveLength(60);
    await act(async () => knopf("Mehr zeigen").click());
    expect(zeilen()).toHaveLength(70);
  });

  describe("filter", () => {
    const HEUTE = "2026-12-02";
    const GEMISCHT = [
      ...Array.from({ length: 5 }, (_, i) => zeile(`F${i}`, `Fällige ${i}`, { faellig_am: "2026-12-01" })),
      zeile("G1", "Gesperrte", { gesperrt: true, thema: null, thema_titel: null, faellig_am: "2026-12-01" }),
      zeile("N1", "Neue", { thema: "T2", thema_titel: "Bänder" }),
    ];
    const zeichne = (liste: KartenZeile[], heute: string | null = HEUTE) =>
      act(async () =>
        root!.render(<KartenListe zeilen={liste} api={attrappe()} onGeaendert={vi.fn()} stueck={3} heute={heute} />),
      );
    async function start(liste = GEMISCHT, heute: string | null = HEUTE) {
      wurzel = document.createElement("div");
      document.body.appendChild(wurzel);
      root = createRoot(wurzel);
      await zeichne(liste, heute);
    }
    const feld = () => wurzel.querySelector<HTMLInputElement>("[data-testid=karten-suche]")!;
    const wahl = () => wurzel.querySelector<HTMLSelectElement>("select")!;
    const status = (wert: string) => wurzel.querySelector<HTMLButtonElement>(`[data-testid=karten-filter-${wert}]`)!;
    const leeren = () => wurzel.querySelector<HTMLButtonElement>("[data-testid=karten-suche-leeren]");
    const reset = () => wurzel.querySelector<HTMLButtonElement>("[data-testid=karten-filter-reset]");
    const anzahl = () => wurzel.querySelector("[data-testid=karten-anzahl]")!.textContent;
    const klick = (b: HTMLElement) => act(async () => b.click());
    const tippe = (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld(), text);
        feld().dispatchEvent(new Event("input", { bubbles: true }));
      });
    const waehle = (thema: string) =>
      act(async () => {
        wahl().value = thema;
        wahl().dispatchEvent(new Event("change", { bubbles: true }));
      });

    it("filters by status, counts all hits and starts again with the first piece", async () => {
      await start();
      expect(wurzel.querySelector("[data-testid=karten-filter]")?.classList.contains("filter-leiste")).toBe(true);
      expect(["alle", "faellig", "gesperrt"].map((w) => status(w).textContent)).toEqual(["Alle7", "Fällig5", "Gesperrt1"]);
      expect(status("alle").getAttribute("aria-pressed")).toBe("true");
      expect(reset()).toBeNull();
      await klick(knopf("Mehr zeigen"));
      expect(zeilen()).toHaveLength(6);

      await klick(status("faellig"));
      expect(status("faellig").getAttribute("aria-pressed")).toBe("true");
      expect(status("alle").getAttribute("aria-pressed")).toBe("false");
      expect(anzahl()).toBe("5 Karten");
      expect(zeilen()).toHaveLength(3);
      await klick(knopf("Mehr zeigen"));
      expect(zeilen()).toHaveLength(5);
      expect(wurzel.textContent).not.toContain("Mehr zeigen");

      await klick(status("gesperrt"));
      expect(anzahl()).toBe("1 Karte");
      expect(zeilen()[0].textContent).toContain("Gesperrte");
    });

    it("counts the status within search and topic", async () => {
      await start();
      await waehle("T1");
      expect(status("alle").textContent).toBe("Alle5");
      await tippe("fallige 3");
      expect(status("faellig").textContent).toBe("Fällig1");
      expect(status("gesperrt").textContent).toBe("Gesperrt0");
    });

    it("offers no 'Fällig' without a day to compare with", async () => {
      await start(GEMISCHT, null);
      expect(status("faellig")).toBeNull();
      expect(status("gesperrt")).not.toBeNull();
    });

    it("clears the search with × and Esc, and takes Esc only while there is text", async () => {
      const aussen = vi.fn();
      window.addEventListener("keydown", aussen);
      const esc = async () => {
        const e = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        await act(async () => void feld().dispatchEvent(e));
        return e;
      };
      try {
        await start();
        await klick(status("faellig"));
        await tippe("3");
        expect(zeilen()).toHaveLength(1);
        expect((await esc()).defaultPrevented).toBe(true);
        expect(aussen).not.toHaveBeenCalled();
        expect(feld().value).toBe("");
        expect(anzahl()).toBe("5 Karten");

        expect((await esc()).defaultPrevented).toBe(false);
        expect(aussen).toHaveBeenCalledTimes(1);

        await tippe("3");
        await klick(leeren()!);
        expect(feld().value).toBe("");
        expect(document.activeElement).toBe(feld());
        expect(leeren()).toBeNull();
      } finally {
        window.removeEventListener("keydown", aussen);
      }
    });

    it("says what does not match via FilterLeerZustand and resets everything in one click, keeping the focus", async () => {
      await start();
      await waehle("T2");
      await klick(status("faellig"));
      await tippe("xyz");
      expect(zeilen()).toHaveLength(0);
      const leer = wurzel.querySelector<HTMLElement>("[data-testid=karten-filter-leer]");
      expect(leer).not.toBeNull();
      expect(leer!.classList.contains("filter-leer")).toBe(true);
      expect(leer!.textContent).toContain("Keine Karten für „xyz“ unter „Bänder · Fällig“.");
      expect(wurzel.querySelectorAll("[data-testid=karten-filter-reset]")).toHaveLength(1);
      expect(leer!.contains(reset())).toBe(true);
      await klick(reset()!);
      expect([feld().value, wahl().value, anzahl()]).toEqual(["", "", "7 Karten"]);
      expect(status("alle").getAttribute("aria-pressed")).toBe("true");
      expect(zeilen()).toHaveLength(3);
      expect(wurzel.querySelector("[data-testid=karten-filter-leer]")).toBeNull();
      expect(reset()).toBeNull();
      expect(document.activeElement).toBe(feld());
    });

    it("leaves a way out when a reload empties the filtered list", async () => {
      await start();
      await klick(status("gesperrt"));
      await zeichne(GEMISCHT.map((z) => ({ ...z, gesperrt: false })));
      expect(zeilen()).toHaveLength(0);
      expect(status("gesperrt").getAttribute("aria-pressed")).toBe("true");
      await klick(reset()!);
      expect(anzahl()).toBe("7 Karten");
    });

    it("drops a topic that the reloaded list no longer has, as the choice shows it", async () => {
      await start();
      await waehle("T2");
      await zeichne(GEMISCHT.filter((z) => z.thema !== "T2"));
      expect(wahl().value).toBe("");
      expect(anzahl()).toBe("6 Karten");
      expect(reset()).toBeNull();
    });

    it("does not blame a filter when there are no cards", async () => {
      await start([]);
      expect(wurzel.textContent).toContain("Hier gibt es noch keine Karten.");
      expect(reset()).toBeNull();
    });
  });
});
