// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FACHBEGRIFFE_KEY,
  FACHWOERTER_KEY,
  gemerkteFachbegriffe,
  gemerkteFachwoerter,
  gemerkteKetteStimmen,
  gemerkterHoerenWeg,
  HOEREN_WEG_KEY,
  KETTE_STIMMEN_KEY,
  MAX_FACHBEGRIFFE,
  normalisiereFachbegriffe,
  type SpracheStand,
} from "../sprache/api";
import { GESPRAECHSWEG_KEY, gemerkteRegeln, LIVE_REGELN_KEY, quittungAn } from "../sprache/live";
import { SeiteSprache, type StimmeApi } from "./SeiteSprache";
import { VORLESUNG_WEG_KEY } from "../vorlesung/text";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function modellApi(anfang: SpracheStand) {
  let aktuell = anfang;
  return {
    stand: vi.fn(async () => aktuell),
    laden: vi.fn(async (_stand: (bytes: number, gesamt: number) => void) => true),
    abbruch: vi.fn(async () => {}),
    waehlen: vi.fn(async (v: string) => {
      aktuell = { ...aktuell, variante: v };
      return aktuell;
    }),
  };
}

function stimmeAttrappe(): StimmeApi {
  return {
    loeschen: vi.fn(async () => ({
      modell_da: false,
      modell_bytes: 1_000_000_000,
      laedt: false,
      variante: "voxtral",
      varianten: [
        { id: "voxtral", titel: "Voxtral Mini", beschreibung: "genau", bytes: 1_000_000_000, da: false },
        { id: "parakeet", titel: "Parakeet v3", beschreibung: "schnell", bytes: 500_000_000, da: false },
      ],
    })),
    probe: vi.fn(async () => {}),
    kosten: vi.fn(async () => ({
      elevenlabs: { grenze_usd: 20, ausgegeben_usd: 6.4 },
      gemini_live: { grenze_usd: 5, ausgegeben_usd: 0.3 },
    })),
    grenzeSetzen: vi.fn(async (anbieter: string, usd: number) => ({
      elevenlabs: { grenze_usd: anbieter === "elevenlabs" ? usd : 20, ausgegeben_usd: 6.4 },
      gemini_live: { grenze_usd: anbieter === "gemini_live" ? usd : 5, ausgegeben_usd: 0.3 },
    })),
  };
}

const VOXTRAL_DA: SpracheStand = {
  modell_da: true,
  modell_bytes: 1_000_000_000,
  laedt: false,
  variante: "voxtral",
  varianten: [
    { id: "voxtral", titel: "Voxtral Mini", beschreibung: "genau", bytes: 1_000_000_000, da: true },
    { id: "parakeet", titel: "Parakeet v3", beschreibung: "schnell", bytes: 500_000_000, da: false },
  ],
};

describe("SeiteSprache", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  const klick = (el: HTMLElement) => act(async () => el.click());

  async function tippe(feld: HTMLInputElement, text: string, taste?: "Enter") {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      if (taste) {
        feld.dispatchEvent(new KeyboardEvent("keydown", { key: taste, bubbles: true }));
      } else {
        feld.focus();
        feld.blur();
      }
    });
  }

  it("sends subject words to the recognition only after his yes, since they cost extra (0.8.14, ST1)", async () => {
    await act(async () => root.render(<SeiteSprache api={modellApi(VOXTRAL_DA)} stimme={stimmeAttrappe()} />));
    expect(ziel.textContent).toContain("Fachwörter an die Spracherkennung, +20 % Kosten");
    const schalter = [...ziel.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((b) =>
      b.textContent?.includes("Fachwörter"),
    )!;
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(gemerkteFachwoerter()).toBe(false);
    await klick(schalter);
    expect(schalter.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem(FACHWOERTER_KEY)).not.toBeNull();
    expect(gemerkteFachwoerter()).toBe(true);
    await klick(schalter);
    expect(gemerkteFachwoerter()).toBe(false);
  });

  it("deletes a downloaded model with its id and offers Laden afterwards without naming OpenAI", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const loeschen = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-loeschen-voxtral"]');
    expect(loeschen).not.toBeNull();
    expect(ziel.querySelector('[data-testid="sprache-loeschen-parakeet"]')).toBeNull();

    await klick(loeschen!);
    expect(stimme.loeschen).toHaveBeenCalledWith("voxtral");
    expect(ziel.querySelector('[data-testid="sprache-loeschen-voxtral"]')).toBeNull();
    expect(ziel.querySelector('[data-testid="sprache-laden"]')).not.toBeNull();
    expect(ziel.textContent).not.toContain("von OpenAI");
  });

  it("disables delete buttons while a download is running", async () => {
    const api = modellApi({ ...VOXTRAL_DA, laedt: true });
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const loeschen = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-loeschen-voxtral"]')!;
    expect(loeschen.disabled).toBe(true);
  });

  it("shows a delete failure as one sentence in the speech recognition section", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    vi.mocked(stimme.loeschen).mockRejectedValueOnce("Das Modell ließ sich nicht löschen.");
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    await klick(ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-loeschen-voxtral"]')!);
    expect(ziel.querySelector("#e-sprache-modell")!.textContent).toContain("Das Modell ließ sich nicht löschen.");
  });

  it("plays voice samples for de and en and reports missing connection on the row", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    vi.mocked(stimme.probe).mockRejectedValueOnce("Für die Stimme fehlt eine Verbindung zu ElevenLabs.");
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const stimmeAbschnitt = ziel.querySelector("#e-sprache-stimme")!;
    expect(stimmeAbschnitt.textContent).toContain("Helmut Stieglbauer");
    expect(stimmeAbschnitt.textContent).toContain("Michael C. Vincent");
    expect(stimmeAbschnitt.textContent).toContain("Das Tempo richtet sich nach dem Tempo des Whiteboards.");

    await klick(ziel.querySelector<HTMLElement>('[data-testid="sprache-probe-de"]')!);
    expect(stimme.probe).toHaveBeenCalledWith(expect.any(String), "de");
    expect(stimmeAbschnitt.textContent).toContain("Für die Stimme fehlt eine Verbindung zu ElevenLabs.");

    await klick(ziel.querySelector<HTMLElement>('[data-testid="sprache-probe-en"]')!);
    expect(stimme.probe).toHaveBeenCalledWith(expect.any(String), "en");
  });

  it("shows costs with German comma and saves only valid monthly limits", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const kostenAbschnitt = ziel.querySelector("#e-sprache-kosten")!;
    expect(kostenAbschnitt.textContent).toContain("ElevenLabs");
    expect(kostenAbschnitt.textContent).toContain("diesen Monat 6,40 $");
    expect(kostenAbschnitt.textContent).toContain("Gemini Live");
    expect(kostenAbschnitt.textContent).toContain("diesen Monat 0,30 $");

    const elevenFeld = ziel.querySelector<HTMLInputElement>('[data-testid="stimme-grenze-elevenlabs"]')!;
    await tippe(elevenFeld, "12,50");
    expect(stimme.grenzeSetzen).toHaveBeenCalledWith("elevenlabs", 12.5);

    vi.mocked(stimme.grenzeSetzen).mockClear();
    const geminiFeld = ziel.querySelector<HTMLInputElement>('[data-testid="stimme-grenze-gemini_live"]')!;
    await tippe(geminiFeld, "viel", "Enter");
    expect(stimme.grenzeSetzen).not.toHaveBeenCalled();
    expect(kostenAbschnitt.textContent).toContain("Bitte einen Betrag in Dollar");

    await tippe(geminiFeld, "8", "Enter");
    expect(stimme.grenzeSetzen).toHaveBeenCalledWith("gemini_live", 8);
  });

  it("keeps cost read errors inside the costs section without affecting model loading", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    vi.mocked(stimme.kosten).mockRejectedValueOnce("Es ist kein Vault geöffnet.");
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    expect(ziel.querySelector('[data-testid="sprache-bereit"]')).not.toBeNull();
    expect(ziel.querySelector("#e-sprache-modell")!.textContent).not.toContain("Es ist kein Vault geöffnet.");
    expect(ziel.querySelector("#e-sprache-kosten")!.textContent).toContain("Es ist kein Vault geöffnet.");
  });

  it("shows live mode defaults and stores valid live rules under lern.liveRegeln", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    expect(ziel.querySelector('[data-testid="live-geduld-normal"]')!.getAttribute("aria-pressed")).toBe("true");
    const woerter = ziel.querySelector<HTMLInputElement>('[data-testid="live-woerter"]')!;
    const minuten = ziel.querySelector<HTMLInputElement>('[data-testid="live-aus-nach"]')!;
    expect(woerter.value).toBe("weil, aber, und, also");
    expect(minuten.value).toBe("5");
    expect(ziel.querySelector('[data-testid="live-unterbrechen-normal"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(ziel.querySelector('[data-testid="live-unterbrechen-erlaubt-an"]')!.getAttribute("aria-pressed")).toBe("true");

    await klick(ziel.querySelector<HTMLElement>('[data-testid="live-geduld-geduldig"]')!);
    await klick(ziel.querySelector<HTMLElement>('[data-testid="live-unterbrechen-schwer"]')!);
    await klick(ziel.querySelector<HTMLElement>('[data-testid="live-unterbrechen-erlaubt-aus"]')!);
    await tippe(woerter, "denn, weil");
    await tippe(minuten, "1");
    expect(JSON.parse(localStorage.getItem(LIVE_REGELN_KEY)!)).toEqual({
      geduld: "geduldig",
      woerter: ["denn", "weil"],
      aus_nach_s: 60,
      unterbrechen: "schwer",
      unterbrechen_erlaubt: false,
    });

    await tippe(minuten, "0");
    expect(ziel.querySelector("#e-sprache-live")!.textContent).toContain("1 bis 60");
    expect(JSON.parse(localStorage.getItem(LIVE_REGELN_KEY)!).aus_nach_s).toBe(60);
  });

  it("offers the library voices of the chain per language and stores the choice with its ID at once (#1331)", async () => {
    const anna = { id: "id-anna", name: "Anna", faktor: 1 };
    // Names repeat in the library: two voices called Anna stay two choices.
    const anna2 = { id: "id-anna-2", name: "Anna", faktor: 2 };
    const tom = { id: "id-tom", name: "Tom", faktor: 1.5 };
    const helmut = { id: "id-helmut", name: "Helmut Stieglbauer", faktor: 1 };
    const stimme = { ...stimmeAttrappe(), liste: vi.fn(async (s: "de" | "en") => (s === "de" ? [anna, anna2, helmut] : [tom])) };
    await act(async () => root.render(<SeiteSprache api={modellApi(VOXTRAL_DA)} stimme={stimme} />));
    const de = ziel.querySelector<HTMLSelectElement>('[data-testid="sprache-stimme-de"]')!;
    const en = ziel.querySelector<HTMLSelectElement>('[data-testid="sprache-stimme-en"]')!;
    // The default comes first and only once; a dearer voice says so.
    expect([...de.options].map((o) => o.textContent)).toEqual(["Helmut Stieglbauer", "Anna", "Anna (×2)"]);
    expect([...en.options].map((o) => o.textContent)).toEqual(["Michael C. Vincent", "Tom (×1,5)"]);
    const setze = async (wahl: HTMLSelectElement, wert: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(wahl, wert);
        wahl.dispatchEvent(new Event("change", { bubbles: true }));
      });
    await setze(de, "id-anna-2");
    expect(JSON.parse(localStorage.getItem(KETTE_STIMMEN_KEY)!)).toEqual({ de: anna2 });
    // Read on every sentence with its ID, so the next one and the sample already use exactly this voice.
    expect(gemerkteKetteStimmen()).toEqual({ de: anna2 });
    await setze(en, "id-tom");
    await setze(de, "");
    expect(gemerkteKetteStimmen()).toEqual({ en: tom });
  });

  it("drops a stored voice without ID, so it never falls back to a search by name (#1331)", () => {
    localStorage.setItem(KETTE_STIMMEN_KEY, JSON.stringify({ de: "Anna", en: { id: "", name: "Tom", faktor: 1 } }));
    expect(gemerkteKetteStimmen()).toEqual({});
  });

  it("keeps the default voice alone when the library cannot be asked (#1331)", async () => {
    const stimme = { ...stimmeAttrappe(), liste: vi.fn(async () => Promise.reject("Für die Stimme fehlt eine Verbindung zu ElevenLabs.")) };
    await act(async () => root.render(<SeiteSprache api={modellApi(VOXTRAL_DA)} stimme={stimme} />));
    const de = ziel.querySelector<HTMLSelectElement>('[data-testid="sprache-stimme-de"]')!;
    expect([...de.options].map((o) => o.textContent)).toEqual(["Helmut Stieglbauer"]);
  });

  it("stores the chosen Gemini Live voice, and none means Google's default (voice choice)", async () => {
    await act(async () => root.render(<SeiteSprache api={modellApi(VOXTRAL_DA)} stimme={stimmeAttrappe()} />));
    const wahl = ziel.querySelector<HTMLSelectElement>('[data-testid="live-gemini-stimme"]')!;
    expect(wahl.value).toBe("");
    const setze = async (wert: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(wahl, wert);
        wahl.dispatchEvent(new Event("change", { bubbles: true }));
      });
    await setze("Kore");
    expect(JSON.parse(localStorage.getItem(LIVE_REGELN_KEY)!).gemini_stimme).toBe("Kore");
    // Kept with the other rules, and read back when the page opens again.
    expect(gemerkteRegeln()?.gemini_stimme).toBe("Kore");
    await setze("");
    expect(JSON.parse(localStorage.getItem(LIVE_REGELN_KEY)!).gemini_stimme).toBeUndefined();
    // A name that is not in the list is not read back.
    localStorage.setItem(LIVE_REGELN_KEY, JSON.stringify({ gemini_stimme: "Nobody" }));
    expect(gemerkteRegeln()).toBeNull();
  });

  it("switches the short acknowledgement while thinking, on by default (LF1)", async () => {
    await act(async () => root.render(<SeiteSprache api={modellApi(VOXTRAL_DA)} stimme={stimmeAttrappe()} />));
    const schalter = ziel.querySelector<HTMLElement>('#e-sprache-live [role="switch"]')!;
    expect(schalter.getAttribute("aria-checked")).toBe("true");
    await klick(schalter);
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(quittungAn()).toBe(false);
  });

  it("shows wrapping model selector and live download phases: starting, MB + percent, verifying (0.7, Z5-A)", async () => {
    let melde: ((bytes: number, gesamt: number) => void) | null = null;
    let fertig!: (ok: boolean) => void;
    const api = modellApi({ ...VOXTRAL_DA, modell_da: false, modell_bytes: 500_000_000 });
    api.laden = vi.fn(
      (cb: (bytes: number, gesamt: number) => void) =>
        new Promise<boolean>((resolve) => {
          melde = cb;
          fertig = resolve;
        }),
    );
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const wahl = ziel.querySelector('[data-testid="sprache-modell-wahl"]')!;
    expect(wahl.classList.contains("sprache-modelle")).toBe(true);

    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-laden"]')!.click();
    });
    const status = () => ziel.querySelector('[data-testid="sprache-laedt"]')!;
    const balken = () => status().querySelector("progress")!;
    // At 0 bytes: indeterminate progress bar while connecting.
    expect(balken().hasAttribute("value")).toBe(false);
    expect(status().textContent).toContain("Verbindung wird hergestellt");

    // Mid-download: determinate bar with MB and percent.
    await act(async () => melde!(42_000_000, 500_000_000));
    expect(balken().getAttribute("value")).toBe("42000000");
    expect(status().textContent).toContain("42 MB von 500 MB");
    expect(status().textContent).toContain("8 %");

    // Once all bytes arrived: indeterminate bar with verifying notice while SHA-256 runs.
    await act(async () => melde!(500_000_000, 500_000_000));
    expect(balken().hasAttribute("value")).toBe(false);
    expect(status().textContent).toContain("Wird geprüft");

    await act(async () => fertig(true));
  });

  it("lets the learner choose local or ElevenLabs Scribe per device (0.8, S3)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const lokal = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-weg-lokal"]')!;
    const eleven = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-weg-elevenlabs"]')!;
    expect(lokal.getAttribute("aria-pressed")).toBe("true");
    expect(eleven.getAttribute("aria-pressed")).toBe("false");

    await klick(eleven);
    expect(eleven.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(HOEREN_WEG_KEY)).toBe("elevenlabs");

    await klick(lokal);
    expect(lokal.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(HOEREN_WEG_KEY)).toBe("lokal");
  });

  it("lets the learner choose how lectures are written down, the device by default (VL4)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));
    const lokal = ziel.querySelector<HTMLButtonElement>('[data-testid="vorlesung-weg-lokal"]')!;
    const scribe = ziel.querySelector<HTMLButtonElement>('[data-testid="vorlesung-weg-scribe"]')!;
    expect(lokal.getAttribute("aria-pressed")).toBe("true");
    await klick(scribe);
    expect(scribe.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(VORLESUNG_WEG_KEY)).toBe("scribe");
  });

  it("lets the learner choose the live conversation path with chain as default (GL5)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const kette = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-gespraechsweg-kette"]')!;
    const gemini = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-gespraechsweg-gemini_live"]')!;
    expect(kette.getAttribute("aria-pressed")).toBe("true");
    expect(gemini.getAttribute("aria-pressed")).toBe("false");

    const hinweis = () => ziel.querySelector('[data-testid="sprache-gemini-live-hinweis"]');
    expect(hinweis()).toBeNull();

    await klick(gemini);
    expect(gemini.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(GESPRAECHSWEG_KEY)).toBe("gemini_live");
    // #1329: Gemini Live replaces only the spoken conversation.
    expect(hinweis()!.textContent).toContain("Ersetzt nur das gesprochene Gespräch");

    await klick(kette);
    expect(kette.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(GESPRAECHSWEG_KEY)).toBe("kette");
    expect(hinweis()).toBeNull();
  });

  it("says where the voice goes for each choice (0.8, N4)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));
    const daten = () => ziel.querySelector("#e-sprache-daten")!.textContent!;

    expect(daten()).toContain("es geht keine Sprache ins Netz");
    expect(daten()).not.toContain("ElevenLabs");

    await klick(ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-weg-elevenlabs"]')!);
    expect(daten()).toContain("geht deine Sprache übers Netz an ElevenLabs");
    expect(daten()).not.toContain("keine Sprache ins Netz");
    expect(daten()).toContain("Gespeichert wird nur der Text");

    await klick(ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-weg-lokal"]')!);
    expect(daten()).toContain("es geht keine Sprache ins Netz");
  });

  it("offers Gemini Transcribe Batch and Live with Local Whisper as strict default and visible cost/privacy notice (0.8.39, GT1UI)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const lokal = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-weg-lokal"]')!;
    const batch = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-weg-gemini_transcribe_batch"]')!;
    const live = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-weg-gemini_transcribe_live"]')!;

    expect(lokal.textContent).toContain("Lokal (Whisper");
    expect(lokal.getAttribute("aria-pressed")).toBe("true");
    expect(batch.getAttribute("aria-pressed")).toBe("false");
    expect(live.getAttribute("aria-pressed")).toBe("false");
    expect(gemerkterHoerenWeg()).toBe("lokal");

    const modellAbschnitt = ziel.querySelector("#e-sprache-modell")!.textContent!;
    expect(modellAbschnitt).toContain("0,19 $/h");
    expect(modellAbschnitt).toContain("0,38 $/h");

    const daten = () => ziel.querySelector("#e-sprache-daten")!.textContent!;
    expect(daten()).toContain("es geht keine Sprache ins Netz");

    await klick(batch);
    expect(batch.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(HOEREN_WEG_KEY)).toBe("gemini_transcribe_batch");
    expect(gemerkterHoerenWeg()).toBe("gemini_transcribe_batch");
    expect(daten()).toContain("Google (Gemini Transcribe)");

    await klick(live);
    expect(live.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem(HOEREN_WEG_KEY)).toBe("gemini_transcribe_live");
    expect(gemerkterHoerenWeg()).toBe("gemini_transcribe_live");
    expect(daten()).toContain("Google (Gemini Transcribe)");

    // Unknown stored value falls back strictly to local.
    localStorage.setItem(HOEREN_WEG_KEY, "irgendwas");
    expect(gemerkterHoerenWeg()).toBe("lokal");
  });

  it("lets the learner manage custom vocabulary up to 1,000 deduplicated terms (0.8.39, GT1UI)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const feld = ziel.querySelector<HTMLTextAreaElement>('[data-testid="transkription-fachbegriffe"]')!;
    const anzahl = () => ziel.querySelector('[data-testid="transkription-fachbegriffe-anzahl"]')!.textContent!;
    expect(feld.value).toBe("");
    expect(anzahl()).toContain("0 / 1.000");

    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        feld,
        "  Hamiltonian , hamiltonian\nLagrange-Funktion,  ",
      );
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      feld.focus();
      feld.blur();
    });

    expect(gemerkteFachbegriffe()).toEqual(["Hamiltonian", "Lagrange-Funktion"]);
    expect(JSON.parse(localStorage.getItem(FACHBEGRIFFE_KEY)!)).toEqual(["Hamiltonian", "Lagrange-Funktion"]);
    expect(anzahl()).toContain("2 / 1.000");

    const viele = Array.from({ length: 1_100 }, (_, i) => `Begriff-${i}`);
    const norm = normalisiereFachbegriffe(viele);
    expect(norm.length).toBe(MAX_FACHBEGRIFFE);
    expect(norm[0]).toBe("Begriff-0");
    expect(norm[999]).toBe("Begriff-999");
  });

  it("persists Kamera-Whiteboard defaults and opens the 4-corner calibration dialog (0.9, K2)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    const vorher = navigator.mediaDevices;
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        enumerateDevices: vi.fn(async () => [
          { deviceId: "cam-usb", kind: "videoinput", label: "USB Whiteboard", groupId: "g1" },
          { deviceId: "cam-handy", kind: "videoinput", label: "Handy-Kamera", groupId: "g2" },
        ]),
      },
    });
    try {
      await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

      expect(ziel.textContent).toContain("Kamera-Whiteboard");
      const select = ziel.querySelector<HTMLSelectElement>('[data-testid="kamera-standard-wahl"]')!;
      await vi.waitFor(() => {
        expect(select.options.length).toBe(3);
      });
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "cam-usb");
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(JSON.parse(localStorage.getItem("lern.kameraEinstellungen")!)).toEqual({
        standardKamera: "cam-usb",
        standardModus: "manuell",
      });

      const auto = ziel.querySelector<HTMLButtonElement>('[data-testid="kamera-modus-auto"]')!;
      await klick(auto);
      expect(auto.getAttribute("aria-pressed")).toBe("true");
      expect(JSON.parse(localStorage.getItem("lern.kameraEinstellungen")!)).toEqual({
        standardKamera: "cam-usb",
        standardModus: "auto",
      });

      const kalibrieren = ziel.querySelector<HTMLButtonElement>('[data-testid="kamera-kalibrieren-oeffnen"]')!;
      await klick(kalibrieren);
      expect(document.body.querySelectorAll("button[data-ecke]")).toHaveLength(4);
      const abbrechen = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Abbrechen")!;
      await klick(abbrechen);
      expect(document.body.querySelectorAll("button[data-ecke]")).toHaveLength(0);
    } finally {
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: vorher });
    }
  });

  it("omits video devices without a real deviceId instead of inventing cam-1", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    const vorher = navigator.mediaDevices;
    const enumerateDevices = vi.fn(async () => [
      { deviceId: "", kind: "videoinput", label: "", groupId: "g1" },
      { deviceId: "   ", kind: "videoinput", label: "Leer", groupId: "g2" },
      { deviceId: "real-usb", kind: "videoinput", label: "", groupId: "g3" },
    ]);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { enumerateDevices },
    });
    try {
      await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

      const select = ziel.querySelector<HTMLSelectElement>('[data-testid="kamera-standard-wahl"]')!;
      await vi.waitFor(() => {
        expect(select.options.length).toBe(2);
      });
      const werte = [...select.options].map((o) => o.value);
      expect(werte).toEqual(["", "real-usb"]);
      expect(werte).not.toContain("cam-1");
    } finally {
      Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: vorher });
    }
  });

  it("persists Live-Schreiben default source, validates pause threshold in seconds, and lists shortcuts (0.9, W2)", async () => {
    const api = modellApi(VOXTRAL_DA);
    const stimme = stimmeAttrappe();
    await act(async () => root.render(<SeiteSprache api={api} stimme={stimme} />));

    const abschnitt = ziel.querySelector("#e-sprache-liveblick")!;
    expect(abschnitt).not.toBeNull();
    expect(abschnitt.textContent).toContain("Live-Schreiben");
    expect(abschnitt.textContent).toContain("Strg+Alt+B");
    expect(abschnitt.textContent).toContain("Strg+Alt+S");
    expect(abschnitt.textContent).toContain("Strg+Alt+M");

    const quelle = ziel.querySelector<HTMLSelectElement>('[data-testid="liveblick-standard-quelle"]')!;
    expect(quelle.value).toBe("blatt");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(quelle, "boox");
      quelle.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(JSON.parse(localStorage.getItem("lern.liveblickEinstellungen")!)).toEqual({
      standardQuelle: "boox",
      pauseSekunden: 3,
    });

    const pause = ziel.querySelector<HTMLInputElement>('[data-testid="liveblick-pause-sekunden"]')!;
    expect(pause.value).toBe("3");
    await tippe(pause, "0");
    expect(abschnitt.textContent).toContain("1 bis 30");
    expect(JSON.parse(localStorage.getItem("lern.liveblickEinstellungen")!).pauseSekunden).toBe(3);

    await tippe(pause, "7", "Enter");
    expect(JSON.parse(localStorage.getItem("lern.liveblickEinstellungen")!)).toEqual({
      standardQuelle: "boox",
      pauseSekunden: 7,
    });
  });
});
