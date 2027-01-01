// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readImage } from "@tauri-apps/plugin-clipboard-manager";
import { feedbackSenden } from "../api";
import { linkOeffnen } from "../link/oeffnen";
import { Dialog, obersterDialog } from "../design/Dialog";
import { tauriAufnahmeApi } from "../sprache/api";
import { fordereFeedbackAn, setzeAnfragenZurueck } from "./anfrage";
import { setzeAntwortenFuerTest, setzeAntwortenZurueck, ungeleseneAntwortenStand } from "./antworten";
import { leseFehler, merkeFehler, setzeFehlerZurueck } from "./konsole";
import { setzeKontext, setzeKontextZurueck } from "./kontext";
import { merkeNutzerEingabe, merkeSpur, merkeTutorNachricht, setzeRingpufferZurueck } from "./ringpuffer";
import { setzeEntwicklerModus } from "../einstellungen/entwickler";
import { FeedbackOverlay, baueAnhang, bildText, feedbackText, kannFeedbackSenden } from "./FeedbackOverlay";
import { FEEDBACK_LAGE_KEY, FEEDBACK_THREADS_STANDARD_BREITE, FEEDBACK_VIEWPORT_RAND } from "./fensterLage";
import { standardThreadApi } from "./threadBefehle";
import type { Markierung } from "./markierung";
import { nimmMit, type Bildschirm } from "./screenshot";

const abwurf = vi.hoisted(() => ({ melde: (_a: unknown) => {}, weg: vi.fn() }));

vi.mock("../api", async (original) => ({
  ...(await original<typeof import("../api")>()),
  feedbackSenden: vi.fn(async () => "eingang/feedback/x.md"),
  feedbackBildPruefen: vi.fn(async () => undefined),
  feedbackBildLesen: vi.fn(async () => "data:image/png;base64,R0VaT0dFTg=="),
  hoereBildAbwurf: (melde: (a: unknown) => void) => {
    abwurf.melde = melde;
    return abwurf.weg;
  },
}));

vi.mock("../link/oeffnen", () => ({ linkOeffnen: vi.fn(async () => undefined) }));

vi.mock("../sprache/api", async (original) => ({
  ...(await original<typeof import("../sprache/api")>()),
  tauriAufnahmeApi: {
    start: vi.fn(async () => {}),
    stopp: vi.fn(async () => ""),
    abbruch: vi.fn(async () => {}),
  },
}));

vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({
  readText: vi.fn(async () => ""),
  readImage: vi.fn(async () => {
    throw new Error("No image");
  }),
}));

// happy-dom decodes no pictures; the size logic has its own tests in bilder.test.ts.
vi.mock("./screenshot", async (original) => ({
  ...(await original<typeof import("./screenshot")>()),
  ladeBild: vi.fn(async () => ({ naturalWidth: 100, naturalHeight: 100 })),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BILD: Bildschirm = {
  dataUrl: "data:image/png;base64,QUJD",
  skala: 1,
  breite: 1280,
  hoehe: 800,
  hinweis: "Applet-Flächen (iframe) bleiben im Screenshot leer.",
};

const mark = (nr: number, text: string): Markierung => ({ nr, text, ziel: "#a", rahmen: { x: 1, y: 2, b: 3, h: 4 } });

describe("feedbackText", () => {
  it("puts the sentence first, then console errors, then the Debug section", () => {
    const t = feedbackText("Knopf zu hoch", [], ["12:00:00 Fehler"], { zeilen: ["Fenster: 1280x800"] });
    expect(t).toBe("Knopf zu hoch\n\n## Konsolenfehler\n\n- `12:00:00 Fehler`\n\n## Debug\n\n- Fenster: 1280x800\n");
  });

  it("uses the mark comments when there is no sentence", () => {
    expect(feedbackText("  ", [mark(1, ""), mark(2, "zu eng")], [], null)).toBe("2. zu eng");
    expect(kannFeedbackSenden("", [mark(1, " ")], false)).toBe(false);
    expect(kannFeedbackSenden("", [mark(1, "x")], false)).toBe(true);
    expect(kannFeedbackSenden("", [mark(1, "x")], true)).toBe(false);
    expect(kannFeedbackSenden("", [], false, false, true)).toBe(true);
    expect(kannFeedbackSenden("", [], true, false, true)).toBe(false);
  });
});

describe("baueAnhang", () => {
  it("sends the plain screenshot and the hint without marks", async () => {
    const a = await baueAnhang("fehler", true, { bild: BILD, fehler: null }, []);
    expect(a).toEqual({
      art: "fehler",
      markierungen: [],
      screenshot: "QUJD",
      screenshot_hinweis: BILD.hinweis,
    });
  });

  it("sends the marked picture as screenshot and the original as screenshot_roh", async () => {
    const markiere = vi.fn(async () => "data:image/png;base64,TUFSSw==");
    const a = await baueAnhang(null, true, { bild: BILD, fehler: null }, [mark(1, "hier")], markiere);
    expect(markiere).toHaveBeenCalledWith(BILD, [mark(1, "hier")]);
    expect(a.screenshot).toBe("TUFSSw==");
    expect(a.screenshot_roh).toBe("QUJD");
    expect(a.art).toBeUndefined();
  });

  it("draws only marks of the pictured scene and says which are left out", async () => {
    const markiere = vi.fn(async () => "data:image/png;base64,TUFSSw==");
    const alt = { ...mark(1, "alt"), lage: "heute|" };
    const neu = { ...mark(2, "neu"), lage: "lernen|" };
    const a = await baueAnhang(null, true, { bild: { ...BILD, hinweis: null }, fehler: null, lage: "lernen|" }, [alt, neu], markiere);
    expect(markiere).toHaveBeenCalledWith(expect.anything(), [neu]);
    expect(a.screenshot_hinweis).toBe("Markierung 1 stammt aus einer anderen Ansicht und ist nicht eingezeichnet.");
    // Both stay in the file, without the app's scene note.
    expect(a.markierungen.map((m) => m.nr)).toEqual([1, 2]);
    expect(a.markierungen.some((m) => "lage" in m)).toBe(false);

    const keine = await baueAnhang(null, true, { bild: { ...BILD, hinweis: null }, fehler: null, lage: "x" }, [alt], markiere);
    expect(keine.screenshot).toBe("QUJD");
    expect(keine.screenshot_roh).toBeUndefined();
  });

  it("sends no picture when unticked, and a reason when the capture failed", async () => {
    expect(await baueAnhang(null, false, { bild: BILD, fehler: null }, [])).toEqual({ markierungen: [] });
    const a = await baueAnhang(null, true, { bild: null, fehler: "Screenshot zu groß" }, []);
    expect(a.screenshot).toBeUndefined();
    expect(a.screenshot_hinweis).toBe("Kein Screenshot: Screenshot zu groß.");
    const en = await baueAnhang(null, true, null, [], undefined, "en");
    expect(en.screenshot_hinweis).toBe("No screenshot: not captured.");
  });
});

describe("bildText", () => {
  it("says what the picture is, with the marks or without", () => {
    expect(bildText(false)).toBe("Screenshot dieser Ansicht mitschicken");
    expect(bildText(true)).toBe("Screenshot mit den Stellen mitschicken");
  });
});

describe("dialog and round button", () => {
  let root: Root;
  let box: HTMLDivElement;
  // What is on screen; the capture shows the scene of the moment it runs.
  let szene = "QUJD";
  const aufnahme = vi.fn(async (): Promise<Bildschirm> => ({ ...BILD, dataUrl: `data:image/png;base64,${szene}` }));

  function Huelle() {
    const [offen, setOffen] = useState(false);
    return (
      <>
        <main>Lektion</main>
        <FeedbackOverlay offen={offen} onOeffne={() => setOffen(true)} onSchliesse={() => setOffen(false)} aufnahme={aufnahme} />
      </>
    );
  }

  beforeEach(async () => {
    setzeAnfragenZurueck();
    vi.mocked(feedbackSenden).mockClear();
    vi.mocked(linkOeffnen).mockClear();
    vi.mocked(readImage).mockClear();
    aufnahme.mockClear();
    szene = "QUJD";
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
    await act(async () => root.render(<Huelle />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });

  const knopf = (name: string) =>
    Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim().startsWith(name) || b.getAttribute("aria-label") === name)!;

  /** Sending goes on after the click (picture, then the call): wait for the n-th call, not for a fixed time. */
  const bisAufruf = (n: number) =>
    vi.waitFor(() => expect(vi.mocked(feedbackSenden)).toHaveBeenCalledTimes(n), { timeout: 5000 });

  it("opens the dialog with the field ready and no capture yet, without a bottom button (3088)", async () => {
    expect(document.querySelector(".feedback-symbol")).toBeNull();
    await act(async () => void fordereFeedbackAn());
    expect(document.querySelector(".feedback")).not.toBeNull();
    // The capture blocks the page for a while (html-to-image); typing must not wait for it.
    expect(document.activeElement).toBe(document.querySelector(".feedback textarea"));
    expect(aufnahme).not.toHaveBeenCalled();
    expect(nimmMit(document.querySelector(".feedback")!)).toBe(false);
  });

  it("shows voice notices above the field, never over its text (0.9, SPRACHE-STATUS)", async () => {
    vi.mocked(tauriAufnahmeApi.start).mockRejectedValueOnce("Es wurde kein Mikrofon gefunden.");
    await act(async () => void fordereFeedbackAn());
    await act(async () => document.querySelector<HTMLButtonElement>(".feedback .diktat-knopf")!.click());
    const fehler = document.querySelector('.feedback [data-testid="sprache-fehler"]')!;
    expect(fehler.closest(".feedback-meldung")).not.toBeNull();
    expect(fehler.closest(".feedback-feld-box")).toBeNull();
    await act(async () => knopf("Schließen").click());
  });

  it("a draft opened again later gets the picture of now, not the one of its first opening", async () => {
    const tippe = (text: string) =>
      act(async () => {
        const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await act(async () => void fordereFeedbackAn());
    await tippe("Entwurf");
    await act(async () => knopf("Schließen").click());
    szene = "TkVV";
    await act(async () => void fordereFeedbackAn());
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.screenshot).toBe("TkVV");
    // And the next feedback gets its own scene too.
    await act(async () => new Promise((r) => setTimeout(r, 1600)));
    szene = "RFJJVFQ=";
    await act(async () => void fordereFeedbackAn());
    await tippe("Zweites");
    await act(async () => knopf("Senden").click());
    await bisAufruf(2);
    expect(vi.mocked(feedbackSenden).mock.calls[1][3]?.screenshot).toBe("RFJJVFQ=");
  });

  it("sends kind, debug section and screenshot", async () => {
    await act(async () => void fordereFeedbackAn());
    await act(async () => knopf("Aussehen").click());
    const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(feld, "Knöpfe ungleich hoch");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(aufnahme).toHaveBeenCalledTimes(1);
    const [text, sperrt, kontext, anhang] = vi.mocked(feedbackSenden).mock.calls[0];
    expect(text.startsWith("Knöpfe ungleich hoch\n\n## Debug\n\n- Zeit: ")).toBe(true);
    expect(text).toContain("\n\n## Kontext\n\n- Ansicht: ");
    expect(sperrt).toBe(false);
    expect(kontext.fenster).toMatch(/^\d+x\d+$/);
    expect(anhang).toMatchObject({ art: "aussehen", screenshot: "QUJD", markierungen: [] });
  });

  describe("closing at once (L5)", () => {
    const tippe = (text: string) =>
      act(async () => {
        const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const oeffne = () => act(async () => void fordereFeedbackAn());
    const feldText = () => document.querySelector<HTMLTextAreaElement>(".feedback textarea")?.value;

    it("the dialog is gone before saving has ended", async () => {
      let fertig!: (pfad: string) => void;
      vi.mocked(feedbackSenden).mockImplementationOnce(() => new Promise<string>((r) => (fertig = r)));
      await oeffne();
      await tippe("Langsam");
      await act(async () => knopf("Senden").click());
      await bisAufruf(1);
      expect(document.querySelector(".feedback")).toBeNull();
      await act(async () => fertig("eingang/feedback/x.md"));
      expect(document.querySelector(".feedback")).toBeNull();
    });

    it("a failed save brings the dialog back with the text and the reason", async () => {
      vi.mocked(feedbackSenden).mockRejectedValueOnce("Kein Vault geöffnet.");
      await oeffne();
      await tippe("Geht verloren?");
      await act(async () => knopf("Senden").click());
      await bisAufruf(1);
      await vi.waitFor(() => expect(document.querySelector(".feedback")).not.toBeNull(), { timeout: 5000 });
      expect(feldText()).toBe("Geht verloren?");
      expect(document.querySelector("[data-testid=feedback-status]")!.textContent).toContain("Kein Vault geöffnet.");
    });

    it("two quick feedbacks are both saved, in the order they were sent", async () => {
      let ersterFertig!: (pfad: string) => void;
      vi.mocked(feedbackSenden).mockImplementationOnce(() => new Promise<string>((r) => (ersterFertig = r)));
      await oeffne();
      await tippe("Eins");
      await act(async () => knopf("Senden").click());
      await oeffne();
      await tippe("Zwei");
      await act(async () => knopf("Senden").click());
      await bisAufruf(1);
      // The second waits for the first.
      await act(async () => new Promise((r) => setTimeout(r, 20)));
      expect(feedbackSenden).toHaveBeenCalledTimes(1);
      await act(async () => ersterFertig("a"));
      await bisAufruf(2);
      const texte = vi.mocked(feedbackSenden).mock.calls.map((c) => c[0].split("\n")[0]);
      expect(texte).toEqual(["Eins", "Zwei"]);
    });
  });

  it("a request about a novelty sends its id once, and the next feedback goes without it", async () => {
    const ziel = { ziel: "#a", rahmen: { x: 1, y: 2, b: 3, h: 4 }, zitat: "Neu in v0.4.12: Bau" };
    await act(async () => void fordereFeedbackAn({ markierung: ziel, neuerung: "bau-bereich" }));
    expect(document.querySelectorAll(".feedback-markierungen li")).toHaveLength(1);
    const feld = () => document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    const tippe = (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld(), text);
        feld().dispatchEvent(new Event("input", { bubbles: true }));
      });
    await tippe("Klappt");
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][2].neuerung).toBe("bau-bereich");
    // The thank-you closes the dialog after a moment; a new plain request has no reference.
    await vi.waitFor(() => expect(document.querySelector(".feedback")).toBeNull(), { timeout: 5000 });
    await act(async () => void fordereFeedbackAn());
    await tippe("Anderes");
    await act(async () => knopf("Senden").click());
    await bisAufruf(2);
    expect(vi.mocked(feedbackSenden).mock.calls[1][2].neuerung).toBeNull();
  });

  it("a second click on the kind takes it back; the switch is a real switch", async () => {
    await act(async () => void fordereFeedbackAn());
    await act(async () => knopf("Fehler").click());
    expect(knopf("Fehler").getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf("Fehler").click());
    expect(knopf("Fehler").getAttribute("aria-pressed")).toBe("false");
    const schalter = document.querySelector('[role="switch"]')!;
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    await act(async () => (schalter as HTMLButtonElement).click());
    expect(schalter.getAttribute("aria-checked")).toBe("true");
  });

  it("Esc cancels active dictation without closing the dialog, second Esc closes", async () => {
    await act(async () => void fordereFeedbackAn());
    expect(document.querySelector(".feedback")).not.toBeNull();

    const diktat = document.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!;
    expect(diktat).not.toBeNull();
    await act(async () => diktat.click());
    expect(diktat.getAttribute("aria-pressed")).toBe("true");

    const taste = (key: string) =>
      act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

    await taste("Escape");
    expect(tauriAufnahmeApi.abbruch).toHaveBeenCalledOnce();
    expect(diktat.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector(".feedback")).not.toBeNull();

    await taste("Escape");
    expect(document.querySelector(".feedback")).toBeNull();
  });

  it("requesting markieren goes straight to marking", async () => {
    await act(async () => void fordereFeedbackAn({ markieren: true }));
    expect(document.querySelector(".markier-ebene")).not.toBeNull();
    expect(document.querySelector(".feedback")).toBeNull();
    expect(nimmMit(document.querySelector(".markier-ebene")!)).toBe(false);
    await act(async () => knopf("Fertig").click());
    expect(document.querySelector(".feedback")).not.toBeNull();
  });

  it("marking takes no picture; the one taken on sending has the marks drawn in", async () => {
    await act(async () => void fordereFeedbackAn());
    await act(async () => knopf("Stelle markieren").click());
    await act(async () => knopf("Fertig").click());
    await act(async () => knopf("Stelle markieren").click());
    const ziel = document.querySelector("main")!;
    const flaeche = document.querySelector("[data-testid='markier-flaeche']")!;
    Object.assign(document, { elementsFromPoint: () => [flaeche, ziel] });
    await act(async () => flaeche.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 5, clientY: 5 })));
    await act(async () => flaeche.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0, clientX: 5, clientY: 5 })));
    expect(document.querySelectorAll(".markier-nadel")).toHaveLength(1);
    await act(async () => knopf("Fertig").click());
    expect(aufnahme).not.toHaveBeenCalled();
    expect(document.querySelectorAll(".feedback-markierungen li")).toHaveLength(1);
    // The number of the pin in words, and what the tick sends.
    expect(document.querySelector(".feedback-nadel")?.textContent).toBe("Stelle 1");
    expect(document.querySelector(".feedback-bild")?.textContent).toBe("Screenshot mit den Stellen mitschicken");
    await act(async () => {
      const feld = document.querySelector<HTMLInputElement>(".feedback-markierungen input")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, "hier");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(aufnahme).toHaveBeenCalledTimes(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.markierungen).toHaveLength(1);
  });

  describe("own pictures", () => {
    const oeffne = () => act(async () => void fordereFeedbackAn());
    const png = (name: string) => new File(["ABC"], name, { type: "image/png" });

    /** Waits for the picture chain. Short `act`s: React only renders when one ends, and FileReader needs real ticks. */
    const warte = (bedingung: () => boolean) =>
      vi.waitFor(async () => {
        await act(() => new Promise((fertig) => setTimeout(fertig, 5)));
        expect(bedingung()).toBe(true);
      });

    function fuegeEin(dateien: File[], text = "") {
      const e = new Event("paste", { bubbles: true, cancelable: true });
      const items = dateien.map((d) => ({ kind: "file", getAsFile: () => d }));
      Object.assign(e, { clipboardData: { getData: () => text, items } });
      document.querySelector(".feedback textarea")!.dispatchEvent(e);
      return e;
    }

    function waehle(dateien: File[]) {
      const eingabe = document.querySelector<HTMLInputElement>("[data-testid='feedback-dateiwahl']")!;
      Object.defineProperty(eingabe, "files", { configurable: true, value: dateien });
      eingabe.dispatchEvent(new Event("change", { bubbles: true }));
    }

    async function schreibe(text: string) {
      const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        setter.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }

    const vorschauen = () => document.querySelectorAll(".feedback-anhaenge img");
    const status = () => document.querySelector("[data-testid='feedback-status']")?.textContent;

    it("takes a pasted picture, with a preview and without touching the screenshot", async () => {
      await oeffne();
      let ereignis!: Event;
      await act(async () => {
        ereignis = fuegeEin([png("image.png")]);
      });
      await warte(() => vorschauen().length === 1);
      expect(ereignis.defaultPrevented).toBe(true);
      expect(vorschauen()[0].getAttribute("src")).toBe("data:image/png;base64,QUJD");
      await schreibe("So soll es aussehen");
      await act(async () => knopf("Senden").click());
      await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
      expect(vi.mocked(feedbackSenden).mock.calls[0][3]).toMatchObject({ screenshot: "QUJD", anhaenge: ["QUJD"] });
    });

    it("leaves pasted text alone and does not query the clipboard plugin", async () => {
      await oeffne();
      const ereignis = fuegeEin([png("zelle.png")], "Zelle A1");
      expect(ereignis.defaultPrevented).toBe(false);
      await act(async () => {});
      expect(vorschauen()).toHaveLength(0);
      expect(readImage).not.toHaveBeenCalled();

      fuegeEin([], "Reiner Text");
      await act(async () => {});
      expect(readImage).not.toHaveBeenCalled();
    });

    it("falls back to reading the Tauri clipboard when WebKitGTK gives empty clipboardData", async () => {
      const mockImg = {
        size: async () => ({ width: 10, height: 10 }),
        rgba: async () => new Uint8Array(400),
        close: vi.fn(async () => {}),
      };
      vi.mocked(readImage).mockResolvedValueOnce(mockImg as unknown as import("@tauri-apps/api/image").Image);

      const origCreate = document.createElement.bind(document);
      document.createElement = ((tag: string, options?: ElementCreationOptions) => {
        const el = origCreate(tag, options);
        if (tag === "canvas") {
          (el as unknown as HTMLCanvasElement).getContext = (() => ({
            createImageData: () => ({ data: new Uint8ClampedArray(400) }),
            putImageData: () => {},
          })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
          (el as unknown as HTMLCanvasElement).toDataURL = () => "data:image/png;base64,QUJD";
        }
        return el;
      }) as typeof document.createElement;

      try {
        await oeffne();
        await act(async () => {
          fuegeEin([]);
        });
        await warte(() => vorschauen().length === 1);
        expect(vorschauen()[0].getAttribute("src")).toBe("data:image/png;base64,QUJD");
        expect(mockImg.close).toHaveBeenCalled();
      } finally {
        document.createElement = origCreate;
      }
    });

    it("reads a pasted screenshot through the async clipboard when WebKitGTK gives empty clipboardData", async () => {
      const lies = vi.fn(async () => [{ types: ["text/html", "image/png"], getType: async () => new Blob(["ABC"], { type: "image/png" }) }]);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: lies } });
      try {
        await oeffne();
        await act(async () => {
          fuegeEin([]);
        });
        await warte(() => vorschauen().length === 1);
        expect(vorschauen()[0].getAttribute("src")).toBe("data:image/png;base64,QUJD");
        expect(lies).toHaveBeenCalledOnce();
        expect(readImage).not.toHaveBeenCalled();
      } finally {
        delete (navigator as { clipboard?: unknown }).clipboard;
      }
    });

    it("waits for a picture pasted right before sending", async () => {
      await oeffne();
      await schreibe("Schnell");
      await act(async () => {
        fuegeEin([png("image.png")]);
        knopf("Senden").click();
      });
      await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
      expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.anhaenge).toEqual(["QUJD"]);
    });

    it("takes picked files; removing one gives the focus back to the text", async () => {
      await oeffne();
      await act(async () => waehle([png("a.png"), png("b.png")]));
      await warte(() => vorschauen().length === 2);
      await act(async () => knopf("a.png entfernen").click());
      expect(vorschauen()).toHaveLength(1);
      expect(document.activeElement).toBe(document.querySelector(".feedback textarea"));
    });

    it("takes a file dragged into the window and shows that it can be dropped", async () => {
      await oeffne();
      await act(async () => abwurf.melde({ art: "kommt" }));
      expect(document.querySelector(".feedback")?.hasAttribute("data-zieht")).toBe(true);
      expect(status()).toBe("Loslassen hängt das Bild an.");
      await act(async () => abwurf.melde({ art: "weg" }));
      expect(document.querySelector(".feedback")?.hasAttribute("data-zieht")).toBe(false);
      await act(async () => abwurf.melde({ art: "da", pfade: ["C:\\Bilder\\obsidian.png"] }));
      await warte(() => vorschauen().length === 1);
      expect(vorschauen()[0].getAttribute("alt")).toBe("Vorschau von obsidian.png");
    });

    it("ignores drops while marking", async () => {
      await oeffne();
      await act(async () => knopf("Stelle markieren").click());
      await act(async () => abwurf.melde({ art: "da", pfade: ["C:\\x.png"] }));
      await act(async () => knopf("Fertig").click());
      expect(vorschauen()).toHaveLength(0);
    });

    it("stops at four, also for pictures that arrive at the same moment", async () => {
      await oeffne();
      await act(async () => {
        waehle([png("1.png"), png("2.png"), png("3.png")]);
        waehle([png("4.png"), png("5.png")]);
      });
      await warte(() => vorschauen().length === 4);
      await warte(() => status() === "Höchstens 4 Bilder.");
      expect(knopf("Bild anhängen").disabled).toBe(true);
    });

    it("names a refused file briefly and keeps the text", async () => {
      await oeffne();
      await schreibe("Mein Satz");
      await act(async () => waehle([new File(["x"], "film.gif", { type: "image/gif" })]));
      await warte(() => status() === "film.gif: nur PNG, JPG oder WebP.");
      expect(document.querySelector<HTMLTextAreaElement>(".feedback textarea")?.value).toBe("Mein Satz");
      expect(vorschauen()).toHaveLength(0);
    });

    it("treats pictures as a draft: they survive closing; the screenshot waits for sending", async () => {
      await oeffne();
      await act(async () => waehle([png("a.png")]));
      await warte(() => vorschauen().length === 1);
      await act(async () => knopf("Schließen").click());
      expect(document.querySelector(".feedback")).toBeNull();
      await oeffne();
      expect(vorschauen()).toHaveLength(1);
      expect(aufnahme).not.toHaveBeenCalled();
    });

    it("leaves `anhaenge` out without pictures", async () => {
      await oeffne();
      await schreibe("Nur Text");
      await act(async () => knopf("Senden").click());
      await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
      expect(vi.mocked(feedbackSenden).mock.calls[0][3]).not.toHaveProperty("anhaenge");
    });

    it("stops listening when the dialog closes", async () => {
      abwurf.weg.mockClear();
      await oeffne();
      await act(async () => knopf("Schließen").click());
      expect(abwurf.weg).toHaveBeenCalledTimes(1);
      expect(document.querySelector(".feedback")).toBeNull();
    });

    it.each(["Textfeld", "Senden", "Strg+Enter"])("requires two distinct Enter presses for image-only feedback via %s", async (weg) => {
      expect(kannFeedbackSenden("", [], false, false)).toBe(false);
      expect(kannFeedbackSenden("", [], false, true)).toBe(true);

      await oeffne();
      await act(async () => waehle([png("nur-bild.png")]));
      await warte(() => vorschauen().length === 1);
      expect(knopf("Senden").disabled).toBe(false);

      const ziel = weg === "Senden" ? knopf("Senden") : document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
      ziel.focus();
      const enter = (repeat = false) => act(async () => {
        const taste = new KeyboardEvent("keydown", { key: "Enter", ctrlKey: weg === "Strg+Enter", repeat, bubbles: true, cancelable: true });
        ziel.dispatchEvent(taste);
        expect(taste.defaultPrevented).toBe(true);
      });
      await enter();
      await enter(true);
      expect(status()).toBe("Nochmal Enter zum Absenden ohne Text");
      expect(feedbackSenden).not.toHaveBeenCalled();
      await enter();
      await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
      expect(vi.mocked(feedbackSenden).mock.calls[0][3]).toMatchObject({ screenshot: "QUJD", anhaenge: ["QUJD"] });
    });

    it("restores screenshot-only feedback when capture fails, then saves a successful retry", async () => {
      await oeffne();
      aufnahme.mockRejectedValueOnce(new Error("Aufnahme fehlgeschlagen"));
      await act(async () => knopf("Senden").click());
      await warte(() => document.querySelector(".feedback") !== null && !!status()?.includes("Aufnahme fehlgeschlagen"));
      expect(feedbackSenden).not.toHaveBeenCalled();
      await act(async () => knopf("Senden").click());
      await warte(() => vi.mocked(feedbackSenden).mock.calls.length === 1);
      expect(vi.mocked(feedbackSenden).mock.calls[0][3]).toMatchObject({ screenshot: "QUJD" });
    });

    it("disables send without text when screenshot is unticked and no image is attached (#1807)", async () => {
      await oeffne();
      // With screenshot ticked by default, image-only is allowed.
      expect(knopf("Senden").disabled).toBe(false);
      const box = document.querySelector<HTMLInputElement>(".feedback-bild input")!;
      await act(async () => box.click());
      expect(knopf("Senden").disabled).toBe(true);
    });
  });

  it("opens above an active modal dialog (even with fangTasten) and takes focus, without a bottom button (#1807, 3088)", async () => {
    const hintergrundZu = vi.fn();
    function MitModal() {
      const [fbOffen, setFbOffen] = useState(false);
      return (
        <>
          <Dialog portal fangTasten label="Offenes Pop-up" onSchliessen={hintergrundZu}>
            <button type="button">Aktion</button>
          </Dialog>
          <FeedbackOverlay offen={fbOffen} onOeffne={() => setFbOffen(true)} onSchliesse={() => setFbOffen(false)} aufnahme={aufnahme} />
        </>
      );
    }
    await act(async () => root.render(<MitModal />));
    const modal = document.querySelector<HTMLDivElement>('[aria-label="Offenes Pop-up"]')!;
    expect(obersterDialog()).toBe(modal);
    expect(document.querySelector(".feedback-symbol")).toBeNull();

    // Ctrl+Shift+M must not be swallowed by fangTasten on the open modal.
    const taste = new KeyboardEvent("keydown", { key: "M", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(taste);
    expect(taste.defaultPrevented).toBe(false);

    // Opening feedback puts it on top of the modal stack and focuses the textarea.
    await act(async () => void fordereFeedbackAn());
    const fbDialog = document.querySelector<HTMLDivElement>(".feedback")!;
    expect(fbDialog).not.toBeNull();
    expect(obersterDialog()).toBe(fbDialog);
    expect(document.activeElement).toBe(fbDialog.querySelector("textarea"));

    // Escape closes only Feedback, leaving the underlying modal intact.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(document.querySelector(".feedback")).toBeNull();
    expect(hintergrundZu).not.toHaveBeenCalled();
    expect(obersterDialog()).toBe(modal);
  });

  it("zeigt ungelesene Antworten oben im Dialog, hakt ab und befüllt direktes Nachhaken", async () => {
    localStorage.clear();
    setzeAntwortenZurueck();
    const a = {
      id: "fb-antwort-1",
      titel: "Tastenkürzel fehlt",
      art: "wunsch" as const,
      erstellt: "2026-12-10T10:00:00+01:00",
      ansicht: "heute",
      status: "erledigt" as const,
      antwort: "Geht schon mit Strg+M",
      antwort_am: "2026-12-11T09:00:00+01:00",
    };
    const b = {
      id: "fb-antwort-2",
      titel: "Schrift abgeschnitten",
      art: "fehler" as const,
      erstellt: "2026-12-10T11:00:00+01:00",
      ansicht: "heute",
      status: "erledigt" as const,
      antwort: "Behoben in v0.8.46. Passt es so bei dir?",
      antwort_am: "2026-12-11T10:00:00+01:00",
    };
    setzeAntwortenFuerTest([a, b]);

    await act(async () => void fordereFeedbackAn());
    const sektion = () => document.querySelector<HTMLElement>('[data-testid="feedback-antworten"]');
    expect(sektion()).not.toBeNull();
    const eintraege = () => [...document.querySelectorAll<HTMLLIElement>(".feedback-antwort-eintrag")];
    expect(eintraege()).toHaveLength(2);
    // Questions to the learner come first and are marked; routine answers follow unmarked.
    expect(eintraege()[0].textContent).toContain("Schrift abgeschnitten");
    expect(eintraege()[0].hasAttribute("data-rueckfrage")).toBe(true);
    expect(eintraege()[1].textContent).toContain("Tastenkürzel fehlt");
    expect(eintraege()[1].textContent).toContain("Geht schon mit Strg+M");
    expect(eintraege()[1].hasAttribute("data-rueckfrage")).toBe(false);
    expect(sektion()!.textContent).toContain("1 braucht dich");

    // „Direkt nachhaken“ focuses the textarea and pre-fills the reference to the old feedback.
    const nachhaken = eintraege()[1].querySelector<HTMLButtonElement>('[data-aktion="nachhaken"]')!;
    await act(async () => nachhaken.click());
    const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    expect(document.activeElement).toBe(feld);
    expect(feld.value).toContain("Tastenkürzel fehlt");
    expect(feld.value).toContain("fb-antwort-1");

    // „Passt (abhaken)“ removes each entry; once all are ticked off, section vanishes.
    await act(async () => eintraege()[0].querySelector<HTMLButtonElement>('[data-aktion="abhaken"]')!.click());
    expect(eintraege()).toHaveLength(1);
    await act(async () => eintraege()[0].querySelector<HTMLButtonElement>('[data-aktion="abhaken"]')!.click());
    expect(sektion()).toBeNull();

    // Close dialog and verify all unread answers are cleared.
    await act(async () => document.querySelector<HTMLButtonElement>(".feedback-kopf-zu")!.click());
    expect(ungeleseneAntwortenStand()).toEqual([]);
    await act(async () => setzeAntwortenZurueck());
    localStorage.clear();
  });

  it("hakt mit „Alle passt“ alle ungelesenen Antworten in einem Klick ab (FB2497)", async () => {
    localStorage.clear();
    setzeAntwortenZurueck();
    const basis = {
      titel: "Routine",
      art: null,
      erstellt: "2026-12-10T10:00:00+01:00",
      ansicht: "heute",
      status: "erledigt" as const,
      antwort_am: "2026-12-11T09:00:00+01:00",
    };
    const liste = Array.from({ length: 5 }, (_, i) => ({ ...basis, id: `fb-${i}`, antwort: `Erledigt ${i}` }));
    liste.push({ ...basis, id: "fb-frage", antwort: "Meinst du die linke Leiste?" });
    setzeAntwortenFuerTest(liste);

    await act(async () => root.render(<FeedbackOverlay offen onOeffne={() => {}} onSchliesse={() => {}} aufnahme={aufnahme} />));
    expect(document.querySelectorAll(".feedback-antwort-eintrag")).toHaveLength(6);
    const alle = document.querySelector<HTMLButtonElement>('[data-aktion="alle-abhaken"]')!;
    expect(alle.textContent).toContain("Alle passt");
    await act(async () => alle.click());
    expect(document.querySelector('[data-testid="feedback-antworten"]')).toBeNull();
    expect(ungeleseneAntwortenStand()).toEqual([]);
    await act(async () => setzeAntwortenZurueck());
    localStorage.clear();
  });

  it("shows no public GitHub toggle or notice while opt-in is off (default)", async () => {
    localStorage.clear();
    await act(async () => void fordereFeedbackAn());
    expect(document.querySelector('[data-testid="feedback-extern-schalter"]')).toBeNull();
    expect(document.querySelector('[data-testid="feedback-oeffentlich-hinweis"]')).toBeNull();

    const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Privat");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.extern).toBeUndefined();
    expect(document.querySelector('[data-testid="feedback-github-bestaetigung"]')).toBeNull();
    expect(document.querySelector('[data-testid="feedback-github-oeffnen"]')).toBeNull();
    expect(linkOeffnen).not.toHaveBeenCalled();
  });

  it("shows a clear public GitHub notice and sends extern: true only when opted in", async () => {
    localStorage.setItem("lern.feedbackTeilen", "1");
    setzeFehlerZurueck();
    setzeRingpufferZurueck();
    setzeKontextZurueck();
    merkeFehler("Privater Fehler in /home/testperson/vault.md");
    merkeNutzerEingabe("Meine private Tutor-Frage");
    merkeTutorNachricht("Private Tutor-Antwort");
    merkeSpur("Klick: #privat");
    setzeKontext({ ansicht: "tutor", lektion: "geheime-lektion", schritt: "s1", stufe: "2", letzte_eingabe: "Geheimtext" });
    await act(async () => void fordereFeedbackAn({
      markierung: {
        ziel: "#privat",
        beschriftung: "Private Notiz",
        zitat: "Geheimer Text aus der Notiz",
        rahmen: { x: 1, y: 2, b: 3, h: 4 },
      },
    }));
    const bildBox = document.querySelector<HTMLInputElement>(".feedback-bild input")!;
    expect(bildBox.checked).toBe(true);
    const externSchalter = document.querySelector<HTMLButtonElement>('[data-testid="feedback-extern-schalter"] [role="switch"]')!;
    expect(externSchalter).not.toBeNull();
    expect(externSchalter.getAttribute("aria-checked")).toBe("false");
    expect(document.querySelector('[data-testid="feedback-oeffentlich-hinweis"]')).toBeNull();

    await act(async () => externSchalter.click());
    expect(externSchalter.getAttribute("aria-checked")).toBe("true");
    expect(bildBox.checked).toBe(false);
    const hinweis = document.querySelector('[data-testid="feedback-oeffentlich-hinweis"]')!;
    expect(hinweis).not.toBeNull();
    expect(hinweis.textContent).toContain("öffentlich auf GitHub");
    expect(hinweis.textContent).toContain("anonym");
    expect(hinweis.textContent).toContain("privaten Daten");
    expect(document.querySelector('[data-testid="feedback-status"]')?.textContent).not.toContain("Konsolenfehler wird");

    const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Oeffentliche Meldung");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    const [gesendeterText, , gesendeterOrt, gesendeterAnhang] = vi.mocked(feedbackSenden).mock.calls[0];
    expect(aufnahme).not.toHaveBeenCalled();
    expect(gesendeterAnhang?.extern).toBe(true);
    expect(gesendeterAnhang?.screenshot).toBeUndefined();
    expect(gesendeterAnhang?.markierungen).toEqual([
      { nr: 1, text: "", ziel: "#privat", rahmen: { x: 1, y: 2, b: 3, h: 4 } },
    ]);
    expect(gesendeterText).toBe("Oeffentliche Meldung");
    for (const privat of ["## Kontext", "## Konsolenfehler", "## Debug", "Ich:", "Meine private Tutor-Frage", "Private Tutor-Antwort", "#privat", "vault.md"]) {
      expect(gesendeterText).not.toContain(privat);
    }
    expect(gesendeterOrt).toEqual({
      ansicht: "",
      lektion: null,
      schritt: null,
      stufe: null,
      letzte_eingabe: null,
      fenster: null,
      darstellung: null,
      neuerung: null,
    });
    // Console errors were not sent publicly, so keep them for a later private report.
    expect(leseFehler()).toHaveLength(1);

    // After local save, a clear confirmation offers a 1-click button to publish on GitHub.
    await vi.waitFor(() => expect(document.querySelector('[data-testid="feedback-github-bestaetigung"]')).not.toBeNull(), {
      timeout: 5000,
    });
    const bestaetigung = document.querySelector('[data-testid="feedback-github-bestaetigung"]')!;
    expect(bestaetigung.textContent).toContain("Du siehst und prüfst den Text vor dem Absenden auf GitHub");
    const githubKnopf = document.querySelector<HTMLButtonElement>('[data-testid="feedback-github-oeffnen"]')!;
    expect(githubKnopf).not.toBeNull();
    expect(githubKnopf.textContent).toContain("Auf GitHub veröffentlichen");

    await act(async () => githubKnopf.click());
    await vi.waitFor(() => expect(linkOeffnen).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const githubUrl = vi.mocked(linkOeffnen).mock.calls[0][0];
    expect(githubUrl.startsWith("https://github.com/Oisela/brainfog/issues/new?")).toBe(true);
    const parsed = new URL(githubUrl);
    expect(parsed.searchParams.get("title")).toBe("[bf-extern] Oeffentliche Meldung");
    expect(parsed.searchParams.get("labels")).toBe("feedback,extern");
    const body = parsed.searchParams.get("body") ?? "";
    expect(body).toContain("Oeffentliche Meldung");
    expect(body).toContain("- Ansicht: tutor");
    for (const privat of ["geheime-lektion", "Geheimtext", "vault.md", "Konsolenfehler", "#privat", "Private Notiz"]) {
      expect(body).not.toContain(privat);
    }
    await vi.waitFor(() => expect(document.querySelector(".feedback")).toBeNull(), { timeout: 5000 });

    setzeFehlerZurueck();
    setzeRingpufferZurueck();
    setzeKontextZurueck();
    localStorage.clear();
  });

  it("sendet rueckmeldung_gewuenscht nur mit Häkchen und setzt es nach dem Senden zurück (#3118)", async () => {
    const schreibe = async (t: string) => {
      const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, t);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
      });
    };
    const box = () => document.querySelector<HTMLInputElement>('[data-testid="feedback-rueckmeldung"] input')!;

    await act(async () => void fordereFeedbackAn());
    expect(box().checked).toBe(false);
    expect(document.querySelector('[data-testid="feedback-rueckmeldung"]')?.textContent).toContain(
      "Antwort / A/B/C-Vorschau von Main gewünscht",
    );
    await schreibe("Main entscheidet");
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.rueckmeldung_gewuenscht).toBeUndefined();

    await act(async () => void fordereFeedbackAn());
    await act(async () => box().click());
    expect(box().checked).toBe(true);
    await schreibe("Bitte Varianten");
    await act(async () => knopf("Senden").click());
    await bisAufruf(2);
    expect(vi.mocked(feedbackSenden).mock.calls[1][3]?.rueckmeldung_gewuenscht).toBe(true);

    await act(async () => void fordereFeedbackAn());
    expect(box().checked).toBe(false);
  });

  it("setzt das Rückmeldung-Häkchen zurück, wenn ein leerer Entwurf mit Esc geschlossen wird (#3118)", async () => {
    const box = () => document.querySelector<HTMLInputElement>('[data-testid="feedback-rueckmeldung"] input')!;
    await act(async () => void fordereFeedbackAn());
    await act(async () => box().click());
    expect(box().checked).toBe(true);
    await act(
      async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })),
    );
    expect(document.querySelector(".feedback")).toBeNull();
    await act(async () => void fordereFeedbackAn());
    expect(box().checked).toBe(false);
  });

  it("hält das Häkchen für technische Log-Zeilen standardmäßig aus und sendet mit_log nur bei Aktivierung (CR2632)", async () => {
    await act(async () => void fordereFeedbackAn());
    const logBox = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
    expect(logBox).not.toBeNull();
    expect(logBox.checked).toBe(false);
    expect(document.querySelector('[data-testid="feedback-mit-log"]')?.textContent).toContain(
      "Technische Log-Zeilen anhängen (ohne Lerndaten)",
    );

    // Normal feedback without ticking the checkbox: `mit_log` stays unset.
    const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld, "Normaler Hinweis");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][3]?.mit_log).toBeUndefined();

    // Re-open, tick the checkbox, send: `mit_log: true` is passed to the backend.
    await act(async () => {
      fordereFeedbackAn();
    });
    const logBox2 = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
    expect(logBox2.checked).toBe(false);
    await act(async () => logBox2.click());
    expect(logBox2.checked).toBe(true);
    const feld2 = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(feld2, "Mit Diagnose");
      feld2.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => knopf("Senden").click());
    await bisAufruf(2);
    expect(vi.mocked(feedbackSenden).mock.calls[1][3]?.mit_log).toBe(true);
  });

  it("setzt das Log-Häkchen beim Absturz-Feedback automatisch an und hängt die Absturz-Diagnose an (CR2632)", async () => {
    const onGesendet = vi.fn();
    await act(async () => {
      fordereFeedbackAn({
        art: "fehler",
        text: "Brainfog wurde beim letzten Mal unerwartet beendet.",
        mitLog: true,
        absturzDiagnose: "## Absturz-Diagnose (automatisch bereinigt)\n\n- Letzter Schritt: uebung_vorbereiten\n",
        onGesendet,
      });
    });

    const logBox = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
    expect(logBox.checked).toBe(true);
    const bildBox = document.querySelector<HTMLInputElement>(".feedback-bild input")!;
    expect(bildBox.checked).toBe(false);
    const feld = document.querySelector<HTMLTextAreaElement>(".feedback textarea")!;
    expect(feld.value).toBe("Brainfog wurde beim letzten Mal unerwartet beendet.");

    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    const [gesendeterText, , , gesendeterAnhang] = vi.mocked(feedbackSenden).mock.calls[0];
    expect(gesendeterAnhang?.art).toBe("fehler");
    // Crash diagnosis already embeds the redacted app.log lines, so `mit_log` stays unset to avoid duplication.
    expect(gesendeterAnhang?.mit_log).toBeUndefined();
    expect(gesendeterText).toContain("Brainfog wurde beim letzten Mal unerwartet beendet.");
    expect(gesendeterText).toContain("## Absturz-Diagnose (automatisch bereinigt)");
    expect(onGesendet).toHaveBeenCalledTimes(1);

    // Subsequent normal feedback must restore the screenshot checkbox default (`true`).
    await act(async () => void fordereFeedbackAn());
    const bildBoxDanach = document.querySelector<HTMLInputElement>(".feedback-bild input")!;
    expect(bildBoxDanach.checked).toBe(true);
    const logBoxDanach = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
    expect(logBoxDanach.checked).toBe(false);
  });

  it("nennt den Glasbox-Ausschnitt beim Namen, statt „ohne Lerndaten“ zu versprechen, und hängt ihn an (GB-03)", async () => {
    const haken = () => document.querySelector('[data-testid="feedback-mit-log"]')!;
    await act(async () => void fordereFeedbackAn({ mitLog: true, absturzDiagnose: "## Glasbox-Ausschnitt (automatisch bereinigt)\n" }));
    expect(haken().textContent).toBe("Glasbox-Ausschnitt anhängen (bereinigt, kann Text aus dem Zug enthalten)");
    expect(haken().querySelector("input")!.checked).toBe(true);
    await act(async () => void fordereFeedbackAn({ text: "Warum fehlt das Skript?" }));
    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][0]).toContain("## Glasbox-Ausschnitt");
    await act(async () => void fordereFeedbackAn());
    expect(haken().textContent).toContain("ohne Lerndaten");
  });

  it("lässt einen Glasbox-Ausschnitt ohne Tippen und ohne Screenshot sofort mit 1 Klick absenden (Karte 3477)", async () => {
    const AUSSCHNITT = "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n{\"schritt\":\"G5\"}\n```\n";
    await act(async () => void fordereFeedbackAn({ mitLog: true, absturzDiagnose: AUSSCHNITT }));
    expect(document.querySelector<HTMLInputElement>(".feedback-bild input")!.checked).toBe(false);
    expect(knopf("Senden").disabled).toBe(false);

    // Unticking the diagnosis makes empty feedback unsendable again.
    const logInput = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
    await act(async () => logInput.click());
    expect(knopf("Senden").disabled).toBe(true);
    await act(async () => logInput.click());
    expect(knopf("Senden").disabled).toBe(false);

    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    expect(vi.mocked(feedbackSenden).mock.calls[0][0]).toContain("## Glasbox-Ausschnitt");
  });

  describe("Glasbox-Ausschnitt in einen schon offenen Dialog (GB-03)", () => {
    const AUSSCHNITT = "## Glasbox-Ausschnitt (automatisch bereinigt)\n";
    const ABSTURZ = "## Absturz-Diagnose (automatisch bereinigt)\n";
    const haken = () => document.querySelector('[data-testid="feedback-mit-log"]')!;
    const hakenAn = () => haken().querySelector("input")!.checked;
    const gesendet = (n: number) => vi.mocked(feedbackSenden).mock.calls[n];

    it("beschriftet das schon gesetzte Log-Häkchen sofort neu", async () => {
      await act(async () => void fordereFeedbackAn({ text: "Mein Satz" }));
      await act(async () => haken().querySelector("input")!.click());
      await act(async () => document.querySelector<HTMLInputElement>(".feedback-bild input")!.click());
      expect(haken().textContent).toContain("ohne Lerndaten");

      await act(async () => void fordereFeedbackAn({ mitLog: true, absturzDiagnose: AUSSCHNITT }));
      expect(haken().textContent).toContain("Glasbox-Ausschnitt anhängen");
      await act(async () => knopf("Senden").click());
      await bisAufruf(1);
      expect(gesendet(0)[0]).toContain("## Glasbox-Ausschnitt");
    });

    it("quittiert den Absturz nicht, wenn der Ausschnitt seine Diagnose ersetzt", async () => {
      const onGesendet = vi.fn();
      await act(async () => void fordereFeedbackAn({ text: "Absturz", mitLog: true, absturzDiagnose: ABSTURZ, onGesendet }));
      await act(async () => void fordereFeedbackAn({ mitLog: true, absturzDiagnose: AUSSCHNITT }));
      expect(haken().textContent).toContain("Glasbox-Ausschnitt anhängen");
      await act(async () => knopf("Senden").click());
      await bisAufruf(1);
      expect(gesendet(0)[0]).toContain("## Glasbox-Ausschnitt");
      expect(gesendet(0)[0]).not.toContain("## Absturz-Diagnose");
      expect(onGesendet).not.toHaveBeenCalled();
    });

    /** Sends `erst`, starts `dann` while saving runs, then lets saving fail: both drafts merge. */
    async function scheitertNach(erst: () => Promise<void>, dann: () => Promise<void>) {
      let scheitere!: (grund: string) => void;
      vi.mocked(feedbackSenden).mockImplementationOnce(() => new Promise((_, nein) => (scheitere = nein)));
      await erst();
      await act(async () => knopf("Senden").click());
      await bisAufruf(1);
      await dann();
      await act(async () => scheitere("Platte voll"));
    }

    it("überträgt ein Log-Häkchen nach gescheitertem Senden nicht auf den abgewählten Ausschnitt", async () => {
      await scheitertNach(
        async () => {
          await act(async () => void fordereFeedbackAn({ text: "Erstes", mitLog: true, absturzDiagnose: AUSSCHNITT }));
          await act(async () => haken().querySelector("input")!.click());
        },
        async () => {
          await act(async () => void fordereFeedbackAn({ text: "Zweites" }));
          await act(async () => haken().querySelector("input")!.click());
          expect(haken().textContent).toContain("ohne Lerndaten");
        },
      );
      expect(haken().textContent).toContain("Glasbox-Ausschnitt anhängen");
      expect(hakenAn()).toBe(false);
      await act(async () => knopf("Senden").click());
      await bisAufruf(2);
      expect(gesendet(1)[0]).not.toContain("## Glasbox-Ausschnitt");
    });

    it("quittiert den Absturz auch nach gescheitertem Senden nur mit seiner Diagnose", async () => {
      const onGesendet = vi.fn();
      await scheitertNach(
        async () =>
          act(async () => void fordereFeedbackAn({ text: "Absturz", mitLog: true, absturzDiagnose: ABSTURZ, onGesendet })),
        async () => act(async () => void fordereFeedbackAn({ text: "Zug", mitLog: true, absturzDiagnose: AUSSCHNITT })),
      );
      await act(async () => knopf("Senden").click());
      await bisAufruf(2);
      expect(gesendet(1)[0]).toContain("## Glasbox-Ausschnitt");
      expect(onGesendet).not.toHaveBeenCalled();
    });
  });

  it("sperrt Log-Zeilen und Absturz-Diagnose bei öffentlichem GitHub-Feedback (extern: true) (CR2632)", async () => {
    localStorage.setItem("lern.feedbackTeilen", "1");
    const onGesendet = vi.fn();
    try {
      await act(async () => {
        fordereFeedbackAn({
          art: "fehler",
          text: "Öffentlicher Hinweis nach Absturz",
          mitLog: true,
          absturzDiagnose: "## Absturz-Diagnose (automatisch bereinigt)\n\n- OS: linux\n",
          onGesendet,
        });
      });
      const logBox = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
      expect(logBox.checked).toBe(true);
      expect(logBox.disabled).toBe(false);

      const externSchalter = document.querySelector<HTMLButtonElement>('[data-testid="feedback-extern-schalter"] [role="switch"]')!;
      await act(async () => externSchalter.click());
      expect(logBox.checked).toBe(false);
      expect(logBox.disabled).toBe(true);

      await act(async () => knopf("Senden").click());
      await bisAufruf(1);
      const [gesendeterText, , , gesendeterAnhang] = vi.mocked(feedbackSenden).mock.calls[0];
      expect(gesendeterAnhang?.extern).toBe(true);
      expect(gesendeterAnhang?.mit_log).toBeUndefined();
      expect(gesendeterText).toBe("Öffentlicher Hinweis nach Absturz");
      expect(gesendeterText).not.toContain("Absturz-Diagnose");
      // Crash diagnosis was not sent publicly, so the crash banner must not be dismissed.
      expect(onGesendet).not.toHaveBeenCalled();
    } finally {
      localStorage.clear();
    }
  });

  it("quittiert den Absturz nicht, wenn das Log-Häkchen abgewählt wurde, und setzt leere Entwürfe nach Esc zurück (CR2632)", async () => {
    const onGesendet = vi.fn();
    await act(async () => {
      fordereFeedbackAn({
        art: "fehler",
        text: "Ohne Diagnose senden",
        mitLog: true,
        absturzDiagnose: "## Absturz-Diagnose (automatisch bereinigt)\n",
        onGesendet,
      });
    });

    const logBox = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
    await act(async () => logBox.click());
    expect(logBox.checked).toBe(false);

    await act(async () => knopf("Senden").click());
    await bisAufruf(1);
    const [gesendeterText, , , gesendeterAnhang] = vi.mocked(feedbackSenden).mock.calls[0];
    expect(gesendeterAnhang?.mit_log).toBeUndefined();
    expect(gesendeterText).not.toContain("Absturz-Diagnose");
    expect(onGesendet).not.toHaveBeenCalled();

    // Ticking mitLog on an empty draft, closing via Esc, and reopening resets mitLog and mitBild.
    await act(async () => void fordereFeedbackAn());
    const logBoxLeer = document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!;
    const bildBoxLeer = document.querySelector<HTMLInputElement>(".feedback-bild input")!;
    await act(async () => logBoxLeer.click());
    await act(async () => bildBoxLeer.click());
    expect(logBoxLeer.checked).toBe(true);
    expect(bildBoxLeer.checked).toBe(false);

    await act(async () => knopf("Schließen").click());
    await act(async () => void fordereFeedbackAn());
    expect(document.querySelector<HTMLInputElement>('[data-testid="feedback-mit-log"] input')!.checked).toBe(false);
    expect(document.querySelector<HTMLInputElement>(".feedback-bild input")!.checked).toBe(true);
  });

  it("toggles between right and left placement via header button and keeps the side while closed (3042)", async () => {
    await act(async () => void fordereFeedbackAn());
    const dialog = () => document.querySelector<HTMLDivElement>(".feedback")!;
    const wechsel = () => document.querySelector<HTMLButtonElement>('[data-testid="feedback-seite-wechseln"]')!;

    expect(dialog().getAttribute("data-seite")).toBe("rechts");
    expect(wechsel().getAttribute("aria-label")).toBe("Nach links versetzen");

    await act(async () => wechsel().click());
    expect(dialog().getAttribute("data-seite")).toBe("links");
    expect(wechsel().getAttribute("aria-label")).toBe("Nach rechts versetzen");

    // Closing and reopening preserves the chosen side during the session.
    await act(async () => knopf("Schließen").click());
    expect(document.querySelector(".feedback")).toBeNull();
    await act(async () => void fordereFeedbackAn());
    expect(dialog().getAttribute("data-seite")).toBe("links");
    expect(wechsel().getAttribute("aria-label")).toBe("Nach rechts versetzen");

    await act(async () => wechsel().click());
    expect(dialog().getAttribute("data-seite")).toBe("rechts");
    expect(wechsel().getAttribute("aria-label")).toBe("Nach links versetzen");
  });

  describe("persistent position and size with viewport clamp (3389)", () => {
    const origW = window.innerWidth;
    const origH = window.innerHeight;

    function setzeViewport(w: number, h: number) {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: h });
    }

    beforeEach(() => {
      localStorage.removeItem(FEEDBACK_LAGE_KEY);
      setzeViewport(1280, 720);
    });

    afterEach(() => {
      localStorage.removeItem(FEEDBACK_LAGE_KEY);
      setzeViewport(origW, origH);
    });

    it("persists dragged position and resized dimensions in localStorage and restores them after remount", async () => {
      await act(async () => void fordereFeedbackAn());
      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      const kopf = dialog.querySelector<HTMLDivElement>(".feedback-kopf")!;
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        left: 800,
        top: 200,
        right: 1220,
        bottom: 660,
        width: 420,
        height: 460,
        x: 800,
        y: 200,
        toJSON: () => ({}),
      });

      // Drag via title bar.
      await act(async () => {
        kopf.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 850, clientY: 220, pointerId: 1 }));
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 450, clientY: 120, pointerId: 1 }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 450, clientY: 120, pointerId: 1 }));
      });

      expect(dialog.style.left).toBe("400px");
      expect(dialog.style.top).toBe("100px");
      expect(dialog.style.right).toBe("auto");
      expect(dialog.style.bottom).toBe("auto");

      // Resize via bottom-right corner grip.
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        left: 400,
        top: 100,
        right: 820,
        bottom: 560,
        width: 420,
        height: 460,
        x: 400,
        y: 100,
        toJSON: () => ({}),
      });
      const griff = dialog.querySelector<HTMLElement>('[data-testid="feedback-groesse-griff"]')!;
      expect(griff).not.toBeNull();
      await act(async () => {
        griff.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 820, clientY: 560, pointerId: 2 }));
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 920, clientY: 610, pointerId: 2 }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 920, clientY: 610, pointerId: 2 }));
      });

      expect(dialog.style.width).toBe("520px");
      expect(dialog.style.height).toBe("510px");
      const gespeichert = JSON.parse(localStorage.getItem(FEEDBACK_LAGE_KEY)!);
      expect(gespeichert).toMatchObject({ x: 400, y: 100, width: 520, height: 510 });

      // Simulate app restart (unmount and fresh mount).
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());

      const neu = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(neu.style.left).toBe("400px");
      expect(neu.style.top).toBe("100px");
      expect(neu.style.width).toBe("520px");
      expect(neu.style.height).toBe("510px");
    });

    it("clamps restored position and size on open and when the viewport shrinks", async () => {
      localStorage.setItem(
        FEEDBACK_LAGE_KEY,
        JSON.stringify({ seite: "rechts", x: 1600, y: 900, width: 500, height: 500 }),
      );
      setzeViewport(800, 600);

      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());

      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(parseInt(dialog.style.width, 10)).toBe(500);
      expect(parseInt(dialog.style.height, 10)).toBe(500);
      expect(parseInt(dialog.style.left, 10)).toBe(800 - 500 - 12);
      expect(parseInt(dialog.style.top, 10)).toBe(600 - 500 - 12);

      // Viewport shrinks further to a very small window -> stays completely inside with title/close reachable.
      await act(async () => {
        setzeViewport(360, 300);
        window.dispatchEvent(new Event("resize"));
      });
      const w = parseInt(dialog.style.width, 10);
      const h = parseInt(dialog.style.height, 10);
      const x = parseInt(dialog.style.left, 10);
      const y = parseInt(dialog.style.top, 10);
      expect(w).toBeLessThanOrEqual(360 - 24);
      expect(h).toBeLessThanOrEqual(300 - 24);
      expect(x).toBeGreaterThanOrEqual(12);
      expect(y).toBeGreaterThanOrEqual(12);
      expect(x + w).toBeLessThanOrEqual(360 - 12);
      expect(y + h).toBeLessThanOrEqual(300 - 12);
    });

    it("falls back to default placement on corrupt localStorage and snaps back on side toggle", async () => {
      localStorage.setItem(FEEDBACK_LAGE_KEY, "{kaputt");
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());

      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(dialog.getAttribute("data-seite")).toBe("rechts");
      expect(dialog.style.left).toBe("");
      expect(dialog.style.top).toBe("");
      expect(dialog.style.width).toBe("");

      // Clicking the side toggle persists the chosen side and clears free coordinates.
      localStorage.setItem(FEEDBACK_LAGE_KEY, JSON.stringify({ seite: "rechts", x: 100, y: 100 }));
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());
      expect(document.querySelector<HTMLDivElement>(".feedback")!.style.left).toBe("100px");

      await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="feedback-seite-wechseln"]')!.click());
      const nachWechsel = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(nachWechsel.getAttribute("data-seite")).toBe("links");
      expect(nachWechsel.style.left).toBe("");
      expect(JSON.parse(localStorage.getItem(FEEDBACK_LAGE_KEY)!)).toEqual({ seite: "links" });
    });

    it("does not start dragging when clicking buttons inside the header", async () => {
      await act(async () => void fordereFeedbackAn());
      const zu = document.querySelector<HTMLButtonElement>(".feedback-kopf-zu")!;
      await act(async () => {
        zu.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 500, clientY: 100, pointerId: 3 }));
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 200, clientY: 50, pointerId: 3 }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 200, clientY: 50, pointerId: 3 }));
      });
      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(dialog.style.left).toBe("");
      expect(localStorage.getItem(FEEDBACK_LAGE_KEY)).toBeNull();
    });

    it("resizes from top-left (nw) keeping bottom-right anchored and sets dedicated root classes", async () => {
      await act(async () => void fordereFeedbackAn());
      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        left: 800,
        top: 200,
        right: 1220,
        bottom: 660,
        width: 420,
        height: 460,
        x: 800,
        y: 200,
        toJSON: () => ({}),
      });

      const griffNw = dialog.querySelector<HTMLElement>('[data-testid="feedback-groesse-griff-nw"]')!;
      expect(griffNw).not.toBeNull();

      await act(async () => {
        griffNw.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 800, clientY: 200, pointerId: 4 }));
        expect(document.documentElement.classList.contains("feedback-groesse-zieht")).toBe(true);
        expect(document.documentElement.classList.contains("zieht")).toBe(false);
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 700, clientY: 140, pointerId: 4 }));
      });
      // Bottom-right corner (1220, 660) stays anchored while top-left tracks pointer to (700, 140).
      expect(dialog.style.left).toBe("700px");
      expect(dialog.style.top).toBe("140px");
      expect(dialog.style.width).toBe("520px");
      expect(dialog.style.height).toBe("520px");

      await act(async () => {
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 700, clientY: 140, pointerId: 4 }));
      });
      expect(document.documentElement.classList.contains("feedback-groesse-zieht")).toBe(false);
      expect(JSON.parse(localStorage.getItem(FEEDBACK_LAGE_KEY)!)).toMatchObject({
        x: 700,
        y: 140,
        width: 520,
        height: 520,
      });
    });

    it("anchors top-left when resizing bottom-right (se) directly from docked default state", async () => {
      await act(async () => void fordereFeedbackAn());
      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        left: 740,
        top: 180,
        right: 1160,
        bottom: 640,
        width: 420,
        height: 460,
        x: 740,
        y: 180,
        toJSON: () => ({}),
      });
      const griffSe = dialog.querySelector<HTMLElement>('[data-testid="feedback-groesse-griff"]')!;
      await act(async () => {
        griffSe.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 1160, clientY: 640, pointerId: 5 }));
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 1240, clientY: 690, pointerId: 5 }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 1240, clientY: 690, pointerId: 5 }));
      });
      // Top-left stays at (740, 180) so bottom-right tracks the pointer (+80, +50) cleanly.
      expect(dialog.style.left).toBe("740px");
      expect(dialog.style.top).toBe("180px");
      expect(dialog.style.right).toBe("auto");
      expect(dialog.style.bottom).toBe("auto");
      expect(dialog.style.width).toBe("500px");
      expect(dialog.style.height).toBe("510px");
    });

    it("reverts state, clears root class and skips storage on pointercancel or unmount mid-drag", async () => {
      localStorage.setItem(FEEDBACK_LAGE_KEY, JSON.stringify({ seite: "rechts", x: 300, y: 120, width: 420, height: 400 }));
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());

      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      const kopf = dialog.querySelector<HTMLDivElement>(".feedback-kopf")!;
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        left: 300,
        top: 120,
        right: 720,
        bottom: 520,
        width: 420,
        height: 400,
        x: 300,
        y: 120,
        toJSON: () => ({}),
      });

      await act(async () => {
        kopf.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 340, clientY: 135, pointerId: 6 }));
        expect(document.documentElement.classList.contains("feedback-zieht")).toBe(true);
        expect(document.documentElement.classList.contains("zieht")).toBe(false);
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 500, clientY: 220, pointerId: 6 }));
      });
      expect(dialog.style.left).toBe("460px");

      // OS/touch pointercancel reverts both DOM state and ref to the pre-drag placement.
      await act(async () => {
        window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 6 }));
      });
      expect(document.documentElement.classList.contains("feedback-zieht")).toBe(false);
      expect(dialog.style.left).toBe("300px");
      expect(dialog.style.top).toBe("120px");
      expect(JSON.parse(localStorage.getItem(FEEDBACK_LAGE_KEY)!)).toMatchObject({ x: 300, y: 120 });

      // Unmounting mid-drag cleans up root class and pointer listeners without saving.
      await act(async () => {
        kopf.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 340, clientY: 135, pointerId: 7 }));
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 520, clientY: 240, pointerId: 7 }));
      });
      expect(document.documentElement.classList.contains("feedback-zieht")).toBe(true);
      await act(async () => root.unmount());
      expect(document.documentElement.classList.contains("feedback-zieht")).toBe(false);
      expect(JSON.parse(localStorage.getItem(FEEDBACK_LAGE_KEY)!)).toMatchObject({ x: 300, y: 120 });

      // Remount cleanly for afterEach.
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
    });

    it("keeps header, footer and corner grips outside the scrollable body at minimum height and caps dragged growth", async () => {
      localStorage.setItem(FEEDBACK_LAGE_KEY, JSON.stringify({ seite: "rechts", x: 100, y: 248, width: 420, height: 220 }));
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());

      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      const inhalt = dialog.querySelector<HTMLDivElement>('[data-testid="feedback-inhalt"]')!;
      const kopf = dialog.querySelector<HTMLDivElement>(".feedback-kopf")!;
      const fuss = dialog.querySelector<HTMLDivElement>(".feedback-fuss")!;
      const griffSe = dialog.querySelector<HTMLElement>('[data-testid="feedback-groesse-griff"]')!;
      const griffNw = dialog.querySelector<HTMLElement>('[data-testid="feedback-groesse-griff-nw"]')!;

      // Header, footer and both resize grips stay fixed outside the scrolling form body.
      expect(inhalt).not.toBeNull();
      expect(inhalt.contains(kopf)).toBe(false);
      expect(inhalt.contains(fuss)).toBe(false);
      expect(inhalt.contains(griffSe)).toBe(false);
      expect(inhalt.contains(griffNw)).toBe(false);
      expect(inhalt.contains(dialog.querySelector("textarea")!)).toBe(true);
      expect(dialog.style.height).toBe("220px");
      expect(dialog.style.maxHeight).toBe("calc(100vh - 260px)");

      // Dragged without custom height: maxHeight still bounds growing content from top = y so footer stays in viewport.
      localStorage.setItem(FEEDBACK_LAGE_KEY, JSON.stringify({ seite: "rechts", x: 200, y: 248 }));
      await act(async () => knopf("Schließen").click());
      await act(async () => void fordereFeedbackAn());
      const nachDrag = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(nachDrag.style.top).toBe("248px");
      expect(nachDrag.style.height).toBe("");
      expect(nachDrag.style.maxHeight).toBe("calc(100vh - 260px)");

      // Clearing storage externally resets placement on next open.
      localStorage.removeItem(FEEDBACK_LAGE_KEY);
      await act(async () => knopf("Schließen").click());
      await act(async () => void fordereFeedbackAn());
      const zurueck = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(zurueck.style.left).toBe("");
      expect(zurueck.style.top).toBe("");
      expect(zurueck.style.maxHeight).toBe("");
    });

    it("uses --feedback-max-breite instead of inline width when docked with a saved width", async () => {
      localStorage.setItem(FEEDBACK_LAGE_KEY, JSON.stringify({ seite: "rechts", x: 200, y: 120, width: 520, height: 420 }));
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());

      // Switching side docks the dialog while preserving saved width via CSS custom property so tutor-clamp stays active.
      await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="feedback-seite-wechseln"]')!.click());
      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      expect(dialog.style.left).toBe("");
      expect(dialog.style.width).toBe("");
      expect(dialog.style.getPropertyValue("--feedback-max-breite")).toBe("520px");
      expect(dialog.style.height).toBe("420px");
    });

    it("keeps Neu and Threads sizes separate so resizing Neu never squashes the two-column Threads tab", async () => {
      setzeEntwicklerModus(true);
      try {
        await act(async () => root.unmount());
        root = createRoot(box);
        const leereThreadApi = {
          ...standardThreadApi,
          threadsLaden: vi.fn(async () => []),
          queueStand: vi.fn(async () => []),
          badgeStand: vi.fn(async () => ({
            gesamt: 0,
            offene_rueckfragen: 0,
            offene_vorschauen: 0,
            hat_hinweis: false,
            ausstehende_antworten: 0,
          })),
        };
        await act(async () => root.render(<Huelle />));
        await act(async () => void fordereFeedbackAn());

        // Remount with mocked threadApi so switching to Threads does not touch Tauri.
        await act(async () => root.unmount());
        root = createRoot(box);
        await act(async () =>
          root.render(<FeedbackOverlay offen onSchliesse={() => {}} threadApi={leereThreadApi} />),
        );

        const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
        vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
          left: 840,
          top: 200,
          right: 1260,
          bottom: 660,
          width: 420,
          height: 460,
          x: 840,
          y: 200,
          toJSON: () => ({}),
        });

        // Shrink Neu to 300x220 via bottom-right grip.
        const griffSe = dialog.querySelector<HTMLElement>('[data-testid="feedback-groesse-griff"]')!;
        await act(async () => {
          griffSe.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 1260, clientY: 660, pointerId: 20 }));
          window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 1140, clientY: 420, pointerId: 20 }));
          window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 1140, clientY: 420, pointerId: 20 }));
        });
        expect(dialog.style.width).toBe("300px");
        expect(dialog.style.height).toBe("220px");
        expect(dialog.hasAttribute("data-groesse")).toBe(true);

        // Switch to Threads: Neu's 300x220 size is NOT applied; x clamps so the wide Threads popup stays in viewport.
        await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="feedback-tab-threads"]')!.click());
        expect(dialog.classList.contains("feedback-dev-weit")).toBe(true);
        expect(dialog.style.width).toBe("");
        expect(dialog.style.height).toBe("");
        expect(dialog.style.getPropertyValue("--feedback-max-breite")).toBe("");
        expect(dialog.hasAttribute("data-groesse")).toBe(false);
        expect(parseInt(dialog.style.left, 10)).toBe(1280 - FEEDBACK_THREADS_STANDARD_BREITE - FEEDBACK_VIEWPORT_RAND);

        // Resize Threads independently to 640x500; Neu's saved 300x220 stays untouched.
        vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
          left: 228,
          top: 120,
          right: 1268,
          bottom: 580,
          width: FEEDBACK_THREADS_STANDARD_BREITE,
          height: 460,
          x: 228,
          y: 120,
          toJSON: () => ({}),
        });
        await act(async () => {
          griffSe.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 1268, clientY: 580, pointerId: 21 }));
          window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 868, clientY: 620, pointerId: 21 }));
          window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 868, clientY: 620, pointerId: 21 }));
        });
        expect(dialog.style.width).toBe("640px");
        expect(dialog.style.height).toBe("500px");
        expect(JSON.parse(localStorage.getItem(FEEDBACK_LAGE_KEY)!)).toMatchObject({
          width: 300,
          height: 220,
          threadsWidth: 640,
          threadsHeight: 500,
        });

        // Switch back to Neu: Neu restores its own 300x220 size.
        await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="feedback-tab-neu"]')!.click());
        expect(dialog.style.width).toBe("300px");
        expect(dialog.style.height).toBe("220px");
      } finally {
        setzeEntwicklerModus(false);
        await act(async () => root.unmount());
        root = createRoot(box);
        await act(async () => root.render(<Huelle />));
      }
    });

    it("stacks .feedback-dev-schleier below .feedback after Neu -> Threads switch and keeps dialog clicks working", async () => {
      setzeEntwicklerModus(true);
      const onSchliesse = vi.fn();
      const leereThreadApi = {
        ...standardThreadApi,
        threadsLaden: vi.fn(async () => []),
        queueStand: vi.fn(async () => []),
        badgeStand: vi.fn(async () => ({
          gesamt: 0,
          offene_rueckfragen: 0,
          offene_vorschauen: 0,
          hat_hinweis: false,
          ausstehende_antworten: 0,
        })),
      };

      try {
        await act(async () => root.unmount());
        root = createRoot(box);
        await act(async () =>
          root.render(<FeedbackOverlay offen onSchliesse={onSchliesse} threadApi={leereThreadApi} />),
        );

        // Starts on Neu without backdrop; dialog is mounted in document.body first.
        expect(document.querySelector('[data-testid="feedback-dev-schleier"]')).toBeNull();

        // Switch Neu -> Threads: backdrop portal mounts after .feedback in document.body,
        // so CSS must keep .feedback-dev-schleier strictly below .feedback (--z-feedback - 1 < --z-feedback).
        await act(async () =>
          document.querySelector<HTMLButtonElement>('[data-testid="feedback-tab-threads"]')!.click(),
        );
        const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
        const schleier = document.querySelector<HTMLDivElement>('[data-testid="feedback-dev-schleier"]')!;
        expect(dialog.classList.contains("feedback-dev-weit")).toBe(true);
        expect(schleier).not.toBeNull();

        const cssText = readFileSync("src/feedback/feedback.css", "utf8");
        const ohneKommentare = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
        expect(ohneKommentare).toMatch(/\.feedback\s*\{[^}]*z-index:\s*var\(--z-feedback\);/);
        expect(ohneKommentare).toMatch(/\.feedback-dev-schleier\s*\{[^}]*z-index:\s*calc\(var\(--z-feedback\)\s*-\s*1\);/);

        // Clicking inside the dialog does not trigger onSchliesse; clicking the backdrop does.
        await act(async () => {
          dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          document
            .querySelector<HTMLButtonElement>('[data-testid="feedback-tab-threads"]')!
            .dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });
        expect(onSchliesse).not.toHaveBeenCalled();

        await act(async () => {
          schleier.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });
        expect(onSchliesse).toHaveBeenCalledTimes(1);
      } finally {
        setzeEntwicklerModus(false);
        await act(async () => root.unmount());
        root = createRoot(box);
        await act(async () => root.render(<Huelle />));
      }
    });

    it("ignores foreign pointerIds during drag and aborts cleanly on window blur", async () => {
      localStorage.setItem(FEEDBACK_LAGE_KEY, JSON.stringify({ seite: "rechts", x: 300, y: 120 }));
      await act(async () => root.unmount());
      root = createRoot(box);
      await act(async () => root.render(<Huelle />));
      await act(async () => void fordereFeedbackAn());

      const dialog = document.querySelector<HTMLDivElement>(".feedback")!;
      const kopf = dialog.querySelector<HTMLDivElement>(".feedback-kopf")!;
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        left: 300,
        top: 120,
        right: 720,
        bottom: 580,
        width: 420,
        height: 460,
        x: 300,
        y: 120,
        toJSON: () => ({}),
      });

      await act(async () => {
        kopf.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 340, clientY: 135, pointerId: 10 }));
        // Foreign pointer events (e.g. second touch finger) must neither move nor finish/cancel the active drag.
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 700, clientY: 400, pointerId: 99 }));
        window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: 700, clientY: 400, pointerId: 99 }));
        window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: 99 }));
      });
      expect(document.documentElement.classList.contains("feedback-zieht")).toBe(true);
      expect(dialog.style.left).toBe("300px");

      // Active pointer moves dialog, then window blur (Alt+Tab / leaving window) aborts and reverts cleanly.
      await act(async () => {
        window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 460, clientY: 205, pointerId: 10 }));
      });
      expect(dialog.style.left).toBe("420px");

      await act(async () => {
        window.dispatchEvent(new Event("blur"));
      });
      expect(document.documentElement.classList.contains("feedback-zieht")).toBe(false);
      expect(dialog.style.left).toBe("300px");
      expect(dialog.style.top).toBe("120px");
      expect(JSON.parse(localStorage.getItem(FEEDBACK_LAGE_KEY)!)).toMatchObject({ x: 300, y: 120 });
    });
  });
});

describe("feedback overlay beside open right-docked tutor (1881, 2788)", () => {
  const feedbackCss = readFileSync("src/feedback/feedback.css", "utf8");
  const layoutCss = readFileSync("src/layout/layout.css", "utf8");

  function berechnePx(ausdruck: string, vw: number): number {
    if (!ausdruck.trim()) throw new Error(`empty CSS value`);
    const code = ausdruck
      .replace(/100vw/g, `${vw}px`)
      .replace(/(\d+(?:\.\d+)?)vw/g, (_, n) => `${(Number(n) / 100) * vw}`)
      .replace(/clamp\(([^,]+),([^,]+),([^)]+)\)/g, "Math.min(Math.max($1, $2), $3)")
      .replace(/min\(/g, "Math.min(")
      .replace(/max\(/g, "Math.max(")
      .replace(/calc\(/g, "(")
      .replace(/px/g, "");
    try {
      return Function(`"use strict"; return (${code})`)();
    } catch (err) {
      throw new Error(`berechnePx failed for "${ausdruck}" -> "${code}": ${String(err)}`);
    }
  }

  function messeFeedback(opts: {
    vw: number;
    vh?: number;
    html: string;
    hansSpalte?: number;
    devWeit?: boolean;
    seite?: "links" | "rechts";
    maxBreite?: number;
  }) {
    const win = new Window({ innerWidth: opts.vw, innerHeight: opts.vh ?? 720 });
    const doc = win.document;
    const style = doc.createElement("style");
    style.textContent = `
      :root {
        --s3: 12px; --s4: 16px; --s6: 24px; --s8: 32px; --s12: 48px;
        --knopf-h: 32px; --z-feedback: 200; --sheet: #fff; --rule: #ccc;
        --ink: #000; --r-md: 8px; --sans: sans-serif; --schatten-menue: none;
        ${opts.hansSpalte !== undefined ? `--hans-spalte: ${opts.hansSpalte}px;` : ""}
      }
      ${layoutCss}
      ${feedbackCss}
    `;
    doc.head.appendChild(style);
    const fbKlasse = opts.devWeit ? "feedback feedback-dev-weit" : "feedback";
    const seiteAttr = opts.seite ? ` data-seite="${opts.seite}"` : "";
    const stilAttr = opts.maxBreite !== undefined ? ` style="--feedback-max-breite: ${opts.maxBreite}px"` : "";
    doc.body.innerHTML = `${opts.html}<div class="${fbKlasse}"${seiteAttr}${stilAttr} role="dialog"></div>`;
    const fb = doc.querySelector(".feedback")!;
    const cs = win.getComputedStyle(fb);
    const width = berechnePx(cs.width, opts.vw);
    if (opts.seite === "links" || (opts.devWeit && cs.left !== "auto" && cs.right !== "auto")) {
      const left = berechnePx(cs.left, opts.vw);
      const rechteKante = left + width;
      return { right: cs.right === "auto" ? opts.vw - rechteKante : berechnePx(cs.right, opts.vw), rightRaw: cs.right, width, left, rechteKante };
    }
    const right = berechnePx(cs.right, opts.vw);
    const left = opts.vw - right - width;
    const rechteKante = opts.vw - right;
    return { right, rightRaw: cs.right, width, left, rechteKante };
  }

  it("shifts left of an open right-docked tutor column at 1920x1080, 1280x720 and 800x720 without clipping", () => {
    const offenMitReiter =
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"><button class="hans-senden"></button></div></div>';
    const offenOhneReiter =
      '<div class="shell"><nav class="reiter-links reiter-zu"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"><button class="hans-senden"></button></div></div>';

    // 1920x1080: tutor 440px -> feedback sits cleanly to its left with 16px gap
    const r1920 = messeFeedback({ vw: 1920, vh: 1080, html: offenMitReiter, hansSpalte: 440 });
    expect(r1920.width).toBe(420);
    expect(r1920.right).toBe(456);
    expect(r1920.rechteKante).toBeLessThanOrEqual(1920 - 440 - 16);
    expect(r1920.left).toBeGreaterThanOrEqual(16);

    // 1280x720: tutor 410px -> feedback sits cleanly to its left
    const r1280 = messeFeedback({ vw: 1280, vh: 720, html: offenMitReiter, hansSpalte: 410 });
    expect(r1280.width).toBe(420);
    expect(r1280.right).toBe(426);
    expect(r1280.rechteKante).toBeLessThanOrEqual(1280 - 410 - 16);
    expect(r1280.left).toBeGreaterThanOrEqual(16);

    // 800x720 with rail open: tutor capped at 35vw = 280px
    const r800 = messeFeedback({ vw: 800, vh: 720, html: offenMitReiter, hansSpalte: 410 });
    expect(r800.width).toBe(420);
    expect(r800.right).toBe(296);
    expect(r800.rechteKante).toBeLessThanOrEqual(800 - 280 - 16);
    expect(r800.left).toBeGreaterThanOrEqual(16);

    // 800x720 with rail closed: tutor capped at 38vw = 304px
    const r800Zu = messeFeedback({ vw: 800, vh: 720, html: offenOhneReiter, hansSpalte: 410 });
    expect(r800Zu.width).toBe(420);
    expect(r800Zu.right).toBe(320);
    expect(r800Zu.rechteKante).toBeLessThanOrEqual(800 - 304 - 16);
    expect(r800Zu.left).toBeGreaterThanOrEqual(16);
  });

  it("clamps cleanly inside the viewport on very narrow windows or wide dragged tutor columns", () => {
    const offen =
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';

    // Wide dragged tutor (614px at 1024px): feedback shrinks to fit left of tutor without left clipping
    const r1024 = messeFeedback({ vw: 1024, html: offen, hansSpalte: 614 });
    expect(r1024.left).toBeGreaterThanOrEqual(16);
    expect(r1024.rechteKante).toBeLessThanOrEqual(1024 - 614 - 16);
    expect(r1024.width).toBeGreaterThanOrEqual(280);

    // Very narrow viewport (480px): feedback never clips off the left edge
    const r480 = messeFeedback({ vw: 480, html: offen, hansSpalte: 280 });
    expect(r480.left).toBeGreaterThanOrEqual(16);
    expect(r480.right + r480.width).toBeLessThanOrEqual(480 - 16);
    expect(r480.width).toBeGreaterThanOrEqual(280);
  });

  it("keeps the default right edge when the tutor is collapsed, docked left, in focus mode, or on the day view", () => {
    const faelle = [
      '<div class="shell"><main class="hauptbereich"></main></div>',
      '<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite hans-spalte-zu"></div></div>',
      '<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite hans-links"></div></div>',
      '<div class="shell fokus"><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>',
      '<div class="shell"><main class="hauptbereich"><div class="tag-seite"></div></main><div class="hans-unten hans-seite"></div></div>',
      '<div class="shell"><main class="hauptbereich"></main><div class="hans-unten"></div></div>',
    ];
    for (const html of faelle) {
      const m = messeFeedback({ vw: 1280, html, hansSpalte: 410 });
      expect(m.right).toBe(16);
      expect(m.width).toBe(420);
    }

    // Below 760px without .reiter-links, .hans-unten.hans-seite falls back to bottom bar
    const ohneReiterSchmal =
      '<div class="shell"><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';
    const m700 = messeFeedback({ vw: 700, html: ohneReiterSchmal, hansSpalte: 280 });
    expect(m700.right).toBe(16);
  });

  it("centers the wide developer threads popup cleanly across viewport sizes even beside an open tutor (3431)", () => {
    const offen =
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';
    const r1920 = messeFeedback({ vw: 1920, html: offen, hansSpalte: 440, devWeit: true });
    expect(r1920.width).toBe(1040);
    expect(r1920.left).toBe(r1920.right);
    expect(r1920.left).toBeGreaterThanOrEqual(16);

    const r1280 = messeFeedback({ vw: 1280, html: offen, hansSpalte: 410, devWeit: true });
    expect(r1280.width).toBe(1040);
    expect(r1280.left).toBe(r1280.right);
    expect(r1280.left).toBeGreaterThanOrEqual(16);

    const r800 = messeFeedback({ vw: 800, html: offen, hansSpalte: 410, devWeit: true });
    expect(r800.width).toBe(776);
    expect(r800.left).toBe(r800.right);
    expect(r800.left).toBe(12);
  });

  it("places the feedback dialog cleanly on the left edge across 1920x1080, 1280x720, 800x720 and narrow viewports without clipping (3042)", () => {
    const standard = '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main></div>';
    const mitTutor =
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';

    for (const html of [standard, mitTutor]) {
      for (const [vw, vh] of [
        [1920, 1080],
        [1280, 720],
        [800, 720],
        [480, 720],
      ] as const) {
        const m = messeFeedback({ vw, vh, html, hansSpalte: 440, seite: "links" });
        expect(m.left, `${vw}x${vh}`).toBe(16);
        expect(m.rightRaw, `${vw}x${vh}`).toBe("auto");
        expect(m.width, `${vw}x${vh}`).toBe(420);
        expect(m.rechteKante, `${vw}x${vh}`).toBeLessThanOrEqual(vw - 16);
      }

      // Very narrow viewport shrinks width to stay inside both margins
      const m360 = messeFeedback({ vw: 360, vh: 720, html, hansSpalte: 280, seite: "links" });
      expect(m360.left).toBe(16);
      expect(m360.rightRaw).toBe("auto");
      expect(m360.width).toBe(328);
      expect(m360.rechteKante).toBeLessThanOrEqual(360 - 16);
    }

    // Wide developer threads view defaults to centered generous popup at all target sizes (3431).
    const dev1920 = messeFeedback({ vw: 1920, vh: 1080, html: mitTutor, hansSpalte: 440, devWeit: true, seite: "links" });
    expect(dev1920.left).toBe(16);
    expect(dev1920.right).toBe(16);
    expect(dev1920.width).toBe(1040);

    const dev1280 = messeFeedback({ vw: 1280, vh: 720, html: mitTutor, hansSpalte: 410, devWeit: true, seite: "links" });
    expect(dev1280.left).toBe(16);
    expect(dev1280.right).toBe(16);
    expect(dev1280.width).toBe(1040);

    const dev800 = messeFeedback({ vw: 800, vh: 720, html: mitTutor, hansSpalte: 410, devWeit: true, seite: "links" });
    expect(dev800.left).toBe(12);
    expect(dev800.right).toBe(12);
    expect(dev800.width).toBe(776);

    // Centered rule holds even beside an open right-docked tutor column when no free position is saved.
    const ohneKommentare = feedbackCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(ohneKommentare).toMatch(/\.feedback\.feedback-dev-weit:not\(\[data-frei-pos\]\)\s*\{[^}]*margin:\s*auto;/);
  });

  it("clamps a docked custom width (--feedback-max-breite) beside an open right-docked tutor without left clipping", () => {
    const offenMitReiter =
      '<div class="shell"><nav class="reiter-links"></nav><main class="hauptbereich"></main><div class="hans-unten hans-seite"></div></div>';

    // 800x720 with 520px saved docked width and open right tutor (280px, right=296px): clamps to 488px, left=16px.
    const r800 = messeFeedback({ vw: 800, vh: 720, html: offenMitReiter, hansSpalte: 410, maxBreite: 520 });
    expect(r800.left).toBeGreaterThanOrEqual(16);
    expect(r800.rechteKante).toBeLessThanOrEqual(800 - 280 - 16);
    expect(r800.width).toBeLessThanOrEqual(520);

    // 1024x720 with wide dragged tutor (614px, right=630px) and 520px saved docked width: clamps cleanly, never clips left.
    const r1024 = messeFeedback({ vw: 1024, vh: 720, html: offenMitReiter, hansSpalte: 614, maxBreite: 520 });
    expect(r1024.left).toBeGreaterThanOrEqual(16);
    expect(r1024.rechteKante).toBeLessThanOrEqual(1024 - 614 - 16);
    expect(r1024.width).toBeGreaterThanOrEqual(280);
  });

  it("never makes .feedback itself vertically scrollable so header, footer and corner grips stay fixed", () => {
    const ohneKommentare = feedbackCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(ohneKommentare).toMatch(/\.feedback\s*\{[^}]*overflow:\s*hidden;/);
    expect(ohneKommentare).toMatch(/\.feedback-inhalt\s*\{[^}]*overflow-y:\s*auto;/);
    expect(ohneKommentare).not.toMatch(/\.feedback\[data-groesse\]\s*\{[^}]*overflow-y:\s*auto/);
    // Corner grips stay within the dialog padding (--s3) so they never overlap title or Senden button in kompakt density.
    expect(ohneKommentare).toMatch(/\.feedback-groesse-griff,\s*\.feedback-groesse-griff-oben\s*\{[^}]*width:\s*var\(--s3\);[^}]*height:\s*var\(--s3\);/);
    // Threads view uses a container query to stack cleanly when resized narrow and scrolls when shrunk short.
    expect(ohneKommentare).toMatch(/\.feedback-dev-ansicht\s*\{[^}]*container-type:\s*inline-size;/);
    expect(ohneKommentare).toMatch(/@container\s*\(max-width:\s*580px\)/);
  });

  it("never uses nested :has() selectors in feedback.css (CSS Selectors Level 4)", () => {
    const ohneKommentare = feedbackCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(ohneKommentare).not.toMatch(/:has\([^)]*:has\(/);
  });

  it("renders English feedback dialog labels and bildText when app language is EN", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    const box = document.createElement("div");
    document.body.appendChild(box);
    const r = createRoot(box);
    try {
      expect(bildText(false, "en")).toBe("Include screenshot of this view");
      expect(bildText(true, "en")).toBe("Include screenshot with marked spots");
      act(() => r.render(<FeedbackOverlay offen onSchliesse={() => {}} />));
      const dialog = document.querySelector<HTMLElement>(".feedback")!;
      expect(dialog.textContent).toContain("Bug");
      expect(dialog.textContent).toContain("Feature request");
      expect(dialog.textContent).toContain("Mark spot");
      expect(dialog.textContent).toContain("Attach image");
      expect(dialog.textContent).toContain("Voice feedback");
      expect(dialog.textContent).toContain("Blocks learning");
      expect(dialog.textContent).toContain("Esc closes, draft is kept.");
      expect(dialog.textContent).toContain("Close");
      expect(dialog.textContent).toContain("Send");
    } finally {
      act(() => r.unmount());
      box.remove();
      setzeAppSprache("de");
    }
  });
});


