// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NotizSeite } from "../../../typen/NotizSeite";
import { SeiteSprache } from "../einstellungen/SeiteSprache";
import type { AufnahmeApi, SpracheStand } from "./api";
import { MAX_MS, neueAufnahme, type Aufnahme } from "./aufnahme";
import { DiktatKnopf, FeldDiktat, istDiktatTaste, schreibtText } from "./DiktatKnopf";
import { fuegeEin, fuegeInDomFeldEin, mitAbstand } from "./einfuegen";
import { GEDANKE, neueGedanken } from "./gedanke";
import { GedankeLeiste, istGedankeTaste } from "./GedankeLeiste";
import { GlobalDiktat } from "./GlobalDiktat";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The shell without microphone and model: `sage` decides when and what comes back. */
function attrappe() {
  const a = {
    melde: (_m: import("./api").DiktatMeldung) => {},
    start: vi.fn(async (melde?: (m: import("./api").DiktatMeldung) => void) => {
      if (melde) a.melde = melde;
    }),
    abbruch: vi.fn(async () => {}),
    sage: (_t: string) => {},
    scheitere: (_e: string) => {},
    stopp: vi.fn(
      (stand: (fertig: number, gesamt: number) => void) =>
        new Promise<string>((ja, nein) => {
          stand(1, 3);
          a.sage = ja;
          a.scheitere = nein;
        }),
    ),
  };
  return a satisfies AufnahmeApi;
}

const notiz = (id: string, titel: string) => ({ id, titel }) as NotizSeite;

describe("the words at the cursor", () => {
  it("go between words with the spaces they need", () => {
    expect(fuegeEin("Die Kraft", 9, 9, "wirkt")).toEqual({ wert: "Die Kraft wirkt", cursor: 15 });
    expect(fuegeEin("Die wirkt", 3, 3, "Kraft")).toEqual({ wert: "Die Kraft wirkt", cursor: 9 });
    expect(fuegeEin("", 0, 0, "Hallo")).toEqual({ wert: "Hallo", cursor: 5 });
  });

  it("replace a selection and do not pad punctuation or brackets", () => {
    expect(fuegeEin("eins zwei drei", 5, 9, "2").wert).toBe("eins 2 drei");
    expect(mitAbstand("x", "y", ".")).toBe(" y");
    expect(mitAbstand("(", "y", ")")).toBe("y");
    expect(mitAbstand("a\n", "y", "\nb")).toBe("y");
  });
});

describe("the shortcuts", () => {
  const t = { altKey: true, ctrlKey: false, metaKey: false, repeat: false };
  it("are plain Alt keys, AltGr and held keys do not count", () => {
    expect(istDiktatTaste({ ...t, key: "d" })).toBe(true);
    expect(istDiktatTaste({ ...t, key: "∂", code: "KeyD" })).toBe(true);
    expect(istGedankeTaste({ ...t, key: "G" })).toBe(true);
    // AltGr arrives as Ctrl+Alt on Windows or AltGraph on Linux.
    expect(istDiktatTaste({ ...t, key: "d", ctrlKey: true })).toBe(false);
    expect(istDiktatTaste({ ...t, key: "d", altKey: false, getModifierState: (m) => m === "AltGraph" })).toBe(false);
    expect(istDiktatTaste({ ...t, key: "d", shiftKey: true })).toBe(false);
    expect(istDiktatTaste({ ...t, key: "d", isComposing: true })).toBe(false);
    expect(istDiktatTaste({ ...t, key: "d", keyCode: 229 })).toBe(false);
    expect(istGedankeTaste({ ...t, key: "g", repeat: true })).toBe(false);
    expect(istDiktatTaste({ ...t, key: "d", altKey: false })).toBe(false);
  });
});

describe("the one recording", () => {
  it("runs from listening over writing to rest and hands the words over", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const text = vi.fn();
    await a.starte("x", text);
    expect(a.zustand()).toMatchObject({ phase: "hoert", besitzer: "x" });
    const fertig = a.beende();
    expect(a.zustand()).toMatchObject({ phase: "schreibt", stand: { fertig: 1, gesamt: 3 } });
    api.sage("Hallo");
    await fertig;
    expect(text).toHaveBeenCalledWith("Hallo");
    expect(a.zustand()).toMatchObject({ phase: "ruhe", besitzer: null, stand: null });
  });

  it("lets nobody else in while it runs", async () => {
    const a = neueAufnahme(attrappe());
    await a.starte("x", () => {});
    await a.starte("y", () => {});
    await a.umschalte("y", () => {});
    expect(a.zustand()).toMatchObject({ phase: "hoert", besitzer: "x" });
  });

  it("tells the one who started why it did not start", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("Es wurde kein Mikrofon gefunden.");
    const a = neueAufnahme(api);
    await a.starte("x", () => {});
    expect(a.zustand()).toMatchObject({ phase: "ruhe", fehler: { besitzer: "x", text: "Es wurde kein Mikrofon gefunden." } });
    await a.starte("x", () => {});
    expect(a.zustand()).toMatchObject({ phase: "hoert", fehler: null });
  });

  it("ends in rest when writing fails", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await a.starte("x", () => {});
    const fertig = a.beende();
    api.scheitere("kaputt");
    await fertig;
    expect(a.zustand()).toMatchObject({ phase: "ruhe", fehler: { besitzer: "x", text: "kaputt" } });
  });

  it("frees the microphone when cancelled, and only for its owner", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await a.starte("x", () => {});
    a.breche("y");
    expect(a.zustand().phase).toBe("hoert");
    a.breche("x");
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(a.zustand().phase).toBe("ruhe");
  });

  it("drops the words of an owner that left while writing", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const text = vi.fn();
    await a.starte("x", text);
    const fertig = a.beende();
    a.breche("x");
    api.sage("zu spät");
    await fertig;
    expect(text).not.toHaveBeenCalled();
  });

  it("ends the recording of an owner that left while it was starting", async () => {
    const api = attrappe();
    let los = () => {};
    api.start.mockImplementationOnce(() => new Promise<void>((ja) => (los = ja)));
    const a = neueAufnahme(api);
    const text = vi.fn();
    const start = a.starte("x", text);
    a.breche("y");
    a.breche("x");
    los();
    await start;
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(a.zustand().phase).toBe("ruhe");
    // The microphone is free for the next one.
    await a.starte("y", () => {});
    expect(a.zustand().besitzer).toBe("y");
  });

  it("stops by itself at the limit, so the text is not lost", async () => {
    vi.useFakeTimers();
    try {
      const api = attrappe();
      const a = neueAufnahme(api);
      await a.starte("x", () => {});
      vi.advanceTimersByTime(MAX_MS - 1);
      expect(a.zustand().phase).toBe("hoert");
      vi.advanceTimersByTime(1);
      expect(api.stopp).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says how far a long recording is", () => {
    expect(schreibtText(null)).toBe("Wird aufgeschrieben …");
    expect(schreibtText({ fertig: 0, gesamt: 1 })).toBe("Wird aufgeschrieben …");
    expect(schreibtText({ fertig: 1, gesamt: 4 })).toBe("Wird aufgeschrieben … Teil 2 von 4");
  });

  it("ignores stale partial messages from an earlier cancelled recording of the same owner", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await a.starte("x", () => {});
    const altesMelde = api.melde;
    a.breche("x");

    await a.starte("x", () => {});
    altesMelde({ art: "teil", text: "veraltet" });
    expect(a.zustand().teil).toBeNull();
    api.melde({ art: "teil", text: "aktuell" });
    expect(a.zustand().teil).toBe("aktuell");
  });

  it("suppresses late transcription errors after owner cancelled while writing", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await a.starte("x", () => {});
    const fertig = a.beende();
    a.breche("x");
    api.scheitere("später Fehler");
    await fertig;
    expect(a.zustand()).toMatchObject({ phase: "ruhe", fehler: null });
  });
});

describe("collecting thoughts", () => {
  it("stores the words with the lesson of the moment speaking began", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const sammeln = vi.fn(async () => notiz("N", "Ein Gedanke"));
    let lektion: string | null = "L-1";
    const g = neueGedanken(a, sammeln, () => lektion);
    g.umschalten();
    await vi.waitFor(() => expect(a.zustand().phase).toBe("hoert"));
    expect(a.zustand().besitzer).toBe(GEDANKE);
    lektion = "L-2";
    g.umschalten();
    await vi.waitFor(() => expect(a.zustand().phase).toBe("schreibt"));
    api.sage("Ein Gedanke.");
    await vi.waitFor(() => expect(g.zustand().gesammelt).toBe(1));
    expect(sammeln).toHaveBeenCalledWith("Ein Gedanke.", "L-1");
    expect(g.zustand().meldung).toEqual({ art: "gesammelt", id: "N", titel: "Ein Gedanke" });
  });

  it("keeps the words on screen if they cannot be stored", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const g = neueGedanken(a, () => Promise.reject("Es ist kein Vault geöffnet."), () => null);
    g.umschalten();
    await vi.waitFor(() => expect(a.zustand().phase).toBe("hoert"));
    g.umschalten();
    await vi.waitFor(() => expect(a.zustand().phase).toBe("schreibt"));
    api.sage("Wichtig.");
    await vi.waitFor(() => expect(g.zustand().meldung?.art).toBe("fehler"));
    expect(JSON.stringify(g.zustand().meldung)).toContain("Wichtig.");
    expect(g.zustand().gesammelt).toBe(0);
  });
});

describe("on screen", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ziel = document.createElement("div");
    document.body.append(ziel);
    root = createRoot(ziel);
  });
  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  function Feld({ aufnahme, anfang = "", onFertig }: { aufnahme: Aufnahme; anfang?: string; onFertig?: () => void }) {
    const [wert, setWert] = useState(anfang);
    const feld = useRef<HTMLTextAreaElement>(null);
    return (
      <>
        <textarea data-testid="feld" ref={feld} value={wert} onChange={(e) => setWert(e.target.value)} />
        <FeldDiktat feld={feld} wert={wert} onWert={setWert} aufnahme={aufnahme} onFertig={onFertig} />
      </>
    );
  }

  const knopf = () => ziel.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!;
  const feld = () => ziel.querySelector<HTMLTextAreaElement>('[data-testid="feld"]')!;
  const klick = (b: HTMLElement) => act(async () => b.click());
  const taste = (key: string, mehr: KeyboardEventInit = {}) =>
    act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true, ...mehr })));

  it("dictates into a field at the cursor by click, and the text stays editable", async () => {
    const api = attrappe();
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} anfang="Die wirkt" />));
    feld().setSelectionRange(3, 3);
    await klick(knopf());
    expect(knopf().getAttribute("aria-pressed")).toBe("true");
    expect(ziel.textContent).toContain("Ich höre zu");
    await klick(knopf());
    expect(ziel.textContent).toContain("Teil 2 von 3");
    await act(async () => api.sage("Kraft"));
    expect(feld().value).toBe("Die Kraft wirkt");
    expect(feld().disabled).toBe(false);
  });

  it("shows live partial dictation text and a German fallback notice (0.8, S3)", async () => {
    const api = attrappe();
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    await klick(knopf());
    await act(async () => api.melde({ art: "teil", text: "Das Gaußsche" }));
    expect(ziel.querySelector('[data-testid="diktat-vorschau"]')?.textContent).toBe("Das Gaußsche");
    await act(async () =>
      api.melde({ art: "hinweis", text: "ElevenLabs Scribe nicht verfügbar (offline) – höre lokal." }),
    );
    expect(ziel.querySelector('[data-testid="sprache-hinweis"]')?.textContent).toContain("höre lokal");
  });

  it("keeps a Gemini Transcribe fallback notice visible after stopp finishes locally (0.8.39, GT1UI)", async () => {
    const api = attrappe();
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    await klick(knopf());
    await klick(knopf());
    // Notice arrives while stopp runs transkribiere_mit_rueckfall
    await act(async () =>
      api.melde({
        art: "hinweis",
        text: "Kein Gemini-API-Schlüssel gesetzt – lokales Whisper als Rückfall genutzt.",
      }),
    );
    await act(async () => api.sage("Lokaler Rückfalltext"));
    expect(feld().value).toBe("Lokaler Rückfalltext");
    expect(ziel.querySelector('[data-testid="sprache-hinweis"]')?.textContent).toContain(
      "lokales Whisper als Rückfall genutzt",
    );
  });

  it("clears only an error when told to forget it, never the hint of a running dictation (F5, review finding 3)", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await act(async () => root.render(<Feld aufnahme={a} />));
    await klick(knopf());
    await act(async () => api.melde({ art: "hinweis", text: "höre lokal" }));
    let gezeichnet = 0;
    a.abonniere(() => gezeichnet++);
    a.vergissFehler();
    expect(a.zustand().hinweis?.text).toBe("höre lokal");
    expect(gezeichnet).toBe(0);
  });

  it("keeps the settings link and avoids duplicate notice when Scribe fallback has no local model", async () => {
    const api = attrappe();
    api.start.mockImplementationOnce(async (melde) => {
      melde?.({ art: "hinweis", text: "ElevenLabs Scribe nicht verfügbar (kein Schlüssel) – höre lokal." });
      throw "ElevenLabs Scribe nicht verfügbar (kein Schlüssel) – höre lokal. Das Sprachmodell fehlt. Lade es einmal unter Einstellungen › Sprache.";
    });
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    await klick(knopf());
    expect(ziel.querySelector('[data-testid="sprache-hinweis"]')).toBeNull();
    expect(ziel.querySelector('[data-testid="sprache-fehler"] a')?.textContent).toContain("Zu den Einstellungen");
  });

  it("hands the words on at once where it is told to, with the field already holding them (v0.6.5, test point 6)", async () => {
    const api = attrappe();
    const gesehen: string[] = [];
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} onFertig={() => gesehen.push(feld().value)} />));
    await klick(knopf());
    await klick(knopf());
    await act(async () => api.sage("Warum eine geschlossene Fläche"));
    expect(gesehen).toEqual(["Warum eine geschlossene Fläche"]);
  });

  it("starts with Alt+D only while the focus is in its field, Esc throws the recording away", async () => {
    const api = attrappe();
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    await taste("d", { altKey: true });
    expect(api.start).not.toHaveBeenCalled();
    feld().focus();
    await taste("d", { altKey: true });
    expect(api.start).toHaveBeenCalledOnce();
    await taste("Escape");
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(knopf().getAttribute("aria-pressed")).toBe("false");
  });

  it("ends dictation on Enter without sending, and the next Enter sends", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const senden = vi.fn();
    function FormularFeld() {
      const [wert, setWert] = useState("");
      const feldRef = useRef<HTMLInputElement>(null);
      return (
        <div>
          <input
            data-testid="feld"
            ref={feldRef}
            value={wert}
            onChange={(e) => setWert(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.defaultPrevented) senden(wert);
            }}
          />
          <FeldDiktat feld={feldRef} wert={wert} onWert={setWert} aufnahme={a} />
        </div>
      );
    }
    await act(async () => root.render(<FormularFeld />));
    feld().focus();
    await taste("d", { altKey: true });
    expect(a.zustand().phase).toBe("hoert");

    // First Enter while listening: stops recording, does NOT send
    await act(async () => {
      feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(senden).not.toHaveBeenCalled();
    expect(a.zustand().phase).toBe("schreibt");

    // Enter while writing down: does NOT send
    await act(async () => {
      feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(senden).not.toHaveBeenCalled();

    // Transcription arrives
    await act(async () => api.sage("Was ist Licht?"));
    expect(feld().value).toBe("Was ist Licht?");
    expect(a.zustand().phase).toBe("ruhe");
    expect(senden).not.toHaveBeenCalled();

    // Second Enter after dictation is done: sends
    await act(async () => {
      feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(senden).toHaveBeenCalledOnce();
    expect(senden).toHaveBeenCalledWith("Was ist Licht?");
  });

  it("cancels an active recording when deaktiviert switches to true (#2786)", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    function SperrFeld({ gesperrt }: { gesperrt: boolean }) {
      const [wert, setWert] = useState("Anfang");
      const feldRef = useRef<HTMLInputElement>(null);
      return (
        <div>
          <input data-testid="feld" ref={feldRef} value={wert} onChange={(e) => setWert(e.target.value)} disabled={gesperrt} />
          <FeldDiktat feld={feldRef} wert={wert} onWert={setWert} deaktiviert={gesperrt} aufnahme={a} />
        </div>
      );
    }
    await act(async () => root.render(<SperrFeld gesperrt={false} />));
    await act(async () => ziel.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!.click());
    expect(a.zustand().phase).toBe("hoert");

    await act(async () => root.render(<SperrFeld gesperrt={true} />));
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(a.zustand().phase).toBe("ruhe");
    expect(ziel.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!.disabled).toBe(true);
  });

  it("stops on Enter, waits for transcription, and sends via onFertig without sending empty text (#2006)", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const fertig = vi.fn();
    await act(async () => root.render(<Feld aufnahme={a} onFertig={fertig} />));
    feld().focus();
    await taste("d", { altKey: true });
    expect(a.zustand().phase).toBe("hoert");
    expect(ziel.textContent).toContain("Enter sendet");

    // Plain Enter stops recording and starts transcription without calling onFertig prematurely.
    await act(async () => {
      feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(a.zustand().phase).toBe("schreibt");
    expect(fertig).not.toHaveBeenCalled();

    // Another Enter while transcribing is swallowed.
    await act(async () => {
      feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(fertig).not.toHaveBeenCalled();

    // Once transcription finishes, onFertig receives the transcribed text immediately.
    await act(async () => api.sage("Erkläre Beugung."));
    expect(fertig).toHaveBeenCalledOnce();
    expect(fertig).toHaveBeenCalledWith("Erkläre Beugung.");

    // Empty transcription does not trigger onFertig (e.g. must not trigger Weiter).
    fertig.mockClear();
    await act(async () => root.render(<Feld aufnahme={a} onFertig={fertig} />));
    await klick(knopf());
    await act(async () => {
      feld().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await act(async () => api.sage("   "));
    expect(fertig).not.toHaveBeenCalled();
  });

  it("names what is missing in one sentence and leads to the settings, and clears the error automatically (0.8, F5)", async () => {
    vi.useFakeTimers();
    try {
      const api = attrappe();
      api.start.mockRejectedValueOnce("Das Sprachmodell fehlt. Lade es einmal unter Einstellungen › Sprache.");
      const a = neueAufnahme(api);
      await act(async () => root.render(<Feld aufnahme={a} />));
      await klick(knopf());
      const fehler = ziel.querySelector('[data-testid="sprache-fehler"]')!;
      expect(fehler.textContent).toContain("Das Sprachmodell fehlt");
      expect(fehler.querySelector("a")!.getAttribute("href")).toBe("#einstellungen/tutor");
      await act(async () => vi.advanceTimersByTime(6000));
      expect(ziel.querySelector('[data-testid="sprache-fehler"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("leads to the settings for the English sentence of the shell as well", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("The speech model is missing. Download it once in Settings › Tutor & Voice.");
    const a = neueAufnahme(api);
    await act(async () => root.render(<Feld aufnahme={a} />));
    await klick(knopf());
    expect(ziel.querySelector('[data-testid="sprache-fehler"] a')!.getAttribute("href")).toBe("#einstellungen/tutor");
  });

  const status = () => ziel.querySelector('[data-testid="aufnahme-status"]');
  const erneut = () => [...ziel.querySelectorAll("button")].find((b) => b.textContent === "Erneut versuchen");

  it("tells ready, listening, writing and failed apart, with the shortcut in the ready hint (0.9, SPRACHE-STATUS)", async () => {
    const api = attrappe();
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    expect(knopf().dataset.phase).toBe("ruhe");
    expect(ziel.querySelector(".diktat-bereit")!.textContent).toBe("Bereit Alt+D");
    expect(status()).toBeNull();

    await klick(knopf());
    const s = status()!;
    expect(knopf().dataset.phase).toBe("hoert");
    expect(s.getAttribute("role")).toBe("status");
    expect(s.getAttribute("aria-live")).toBe("polite");
    // The state stays readable while words come in, and neither they nor the clock are announced.
    await act(async () => api.melde({ art: "teil", text: "Das Gaußsche" }));
    expect(s.textContent).toBe("Ich höre zu");
    expect(s.contains(ziel.querySelector('[role="timer"]'))).toBe(false);

    await klick(knopf());
    expect(knopf().dataset.phase).toBe("schreibt");
    // The same element changes its words: a screen reader announces only changes of a known region.
    expect(status()).toBe(s);
    expect(s.textContent).toBe("Wird aufgeschrieben … Teil 2 von 3");

    await act(async () => api.scheitere("Die Aufnahme ließ sich nicht aufschreiben."));
    expect(knopf().dataset.phase).toBe("fehler");
    expect(status()).toBeNull();
  });

  it("records again with one click after a microphone or transcription failure (0.9, SPRACHE-STATUS)", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("Es wurde kein Mikrofon gefunden.");
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    await klick(knopf());
    await klick(erneut()!);
    expect(knopf().dataset.phase).toBe("hoert");
    expect(ziel.querySelector('[data-testid="sprache-fehler"]')).toBeNull();

    await klick(knopf());
    await act(async () => api.scheitere("kaputt"));
    await klick(erneut()!);
    expect(knopf().dataset.phase).toBe("hoert");
    await klick(knopf());
    await act(async () => api.sage("Kraft"));
    expect(feld().value).toBe("Kraft");
  });

  it("offers no retry that must fail again: without the model only the settings help", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("Das Sprachmodell fehlt. Lade es einmal unter Einstellungen › Sprache.");
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    await klick(knopf());
    expect(ziel.querySelector('[data-testid="sprache-fehler"] a')).not.toBeNull();
    expect(erneut()).toBeUndefined();
  });

  it("keeps the links of a failure apart as words", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("Die Verbindung zu ElevenLabs ist fehlgeschlagen.");
    await act(async () => root.render(<Feld aufnahme={neueAufnahme(api)} />));
    await klick(knopf());
    expect(ziel.querySelector(".sprache-aktionen")!.textContent).toBe("Zu den Einstellungen Erneut versuchen Schließen");
  });

  it("retries a spoken thought after a failed recording, but never drops words that only could not be stored", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("Es wurde kein Mikrofon gefunden.");
    const a = neueAufnahme(api);
    const g = neueGedanken(a, () => Promise.reject("Es ist kein Vault geöffnet."), () => null);
    await act(async () => root.render(<GedankeLeiste onOeffne={() => {}} gedanken={g} aufnahme={a} />));
    await taste("g", { altKey: true });
    // Both actions share one row under the sentence.
    expect(ziel.querySelector('[data-testid="gedanke-schliessen"]')!.parentElement).toBe(erneut()!.parentElement);
    await klick(erneut()!);
    expect(status()!.textContent).toBe("Ich höre zu");
    await taste("g", { altKey: true });
    await act(async () => api.sage("Wichtig."));
    expect(ziel.textContent).toContain("Dein Text: Wichtig.");
    expect(erneut()).toBeUndefined();
  });

  it("frees the microphone when the view goes", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await act(async () => root.render(<DiktatKnopf aufnahme={a} ziel={() => null} onText={() => {}} />));
    await klick(knopf());
    await act(async () => root.render(<p />));
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(a.zustand().phase).toBe("ruhe");
  });

  it("shares one microphone between the buttons", async () => {
    const a = neueAufnahme(attrappe());
    await a.starte("anderer", () => {});
    await act(async () => root.render(<DiktatKnopf aufnahme={a} ziel={() => null} onText={() => {}} />));
    expect(knopf().disabled).toBe(true);
  });

  it("collects a thought with Alt+G from anywhere and offers to open it", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const g = neueGedanken(a, async () => notiz("N", "Ein Gedanke"), () => null);
    const oeffne = vi.fn();
    await act(async () => root.render(<GedankeLeiste onOeffne={oeffne} gedanken={g} aufnahme={a} />));
    expect(ziel.textContent).toBe("");
    await taste("g", { altKey: true });
    expect(ziel.textContent).toContain("Ich höre zu");
    await taste("g", { altKey: true });
    expect(ziel.textContent).toContain("Wird aufgeschrieben");
    await act(async () => api.sage("Ein Gedanke."));
    expect(ziel.textContent).toContain("Gesammelt: Ein Gedanke");
    await klick(ziel.querySelector<HTMLElement>('[data-testid="gedanke-oeffnen"]')!);
    expect(oeffne).toHaveBeenCalledWith("N");
    expect(ziel.textContent).toBe("");
  });

  it("lets a failure be closed, so the bar does not stay in the way", async () => {
    const api = attrappe();
    api.start.mockRejectedValueOnce("Das Sprachmodell fehlt. Lade es einmal unter Einstellungen › Sprache.");
    const a = neueAufnahme(api);
    const g = neueGedanken(a, async () => notiz("N", "x"), () => null);
    await act(async () => root.render(<GedankeLeiste onOeffne={() => {}} gedanken={g} aufnahme={a} />));
    await taste("g", { altKey: true });
    expect(ziel.textContent).toContain("Das Sprachmodell fehlt");
    await klick(ziel.querySelector<HTMLElement>('[data-testid="gedanke-schliessen"]')!);
    expect(ziel.textContent).toBe("");
  });

  it("throws a spoken thought away with Esc", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const sammeln = vi.fn(async () => notiz("N", "x"));
    const g = neueGedanken(a, sammeln, () => null);
    await act(async () => root.render(<GedankeLeiste onOeffne={() => {}} gedanken={g} aufnahme={a} />));
    await taste("g", { altKey: true });
    await taste("Escape");
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(sammeln).not.toHaveBeenCalled();
  });

  it("ignores Alt+G and Esc while IME composing and cancels active thought recording on unmount", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    const g = neueGedanken(a, async () => notiz("N", "x"), () => null);
    await act(async () => root.render(<GedankeLeiste onOeffne={() => {}} gedanken={g} aufnahme={a} />));

    await taste("g", { altKey: true, isComposing: true });
    expect(api.start).not.toHaveBeenCalled();

    await taste("g", { altKey: true });
    expect(a.zustand().phase).toBe("hoert");

    await taste("Escape", { isComposing: true });
    expect(api.abbruch).not.toHaveBeenCalled();
    expect(a.zustand().phase).toBe("hoert");

    await act(async () => root.render(<p />));
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(a.zustand().phase).toBe("ruhe");
  });

  function einstellungsApi(stand: Partial<SpracheStand> & { modell_da: boolean; modell_bytes: number; laedt: boolean }) {
    const voll: SpracheStand = {
      variante: "turbo",
      varianten: [],
      ...stand,
    };
    return {
      stand: vi.fn(async () => voll),
      laden: vi.fn(async (melde: (b: number, g: number) => void) => {
        melde(100_000_000, 293_000_000);
        return true;
      }),
      abbruch: vi.fn(async () => {}),
      waehlen: vi.fn(async (v: string) => ({ ...voll, variante: v })),
    };
  }

  it("offers the model in the settings, with its size", async () => {
    const api = einstellungsApi({ modell_da: false, modell_bytes: 293_000_000, laedt: false });
    await act(async () => root.render(<SeiteSprache api={api} />));
    const laden = ziel.querySelector<HTMLElement>('[data-testid="sprache-laden"]')!;
    expect(laden.textContent).toContain("293 MB");
    api.stand.mockResolvedValue({
      modell_da: true,
      modell_bytes: 293_000_000,
      laedt: false,
      variante: "base",
      varianten: [],
    });
    await klick(laden);
    expect(api.laden).toHaveBeenCalledOnce();
    expect(ziel.querySelector('[data-testid="sprache-bereit"]')).not.toBeNull();
  });

  it("shows a failed download as one sentence and offers it again", async () => {
    const api = einstellungsApi({ modell_da: false, modell_bytes: 293_000_000, laedt: false });
    api.laden.mockRejectedValueOnce("Keine Verbindung zum Download.");
    await act(async () => root.render(<SeiteSprache api={api} />));
    await klick(ziel.querySelector<HTMLElement>('[data-testid="sprache-laden"]')!);
    expect(ziel.textContent).toContain("Keine Verbindung zum Download.");
    expect(ziel.querySelector('[data-testid="sprache-laden"]')).not.toBeNull();
  });

  it("says that the voice stays on the device", async () => {
    const api = einstellungsApi({ modell_da: true, modell_bytes: 1, laedt: false });
    await act(async () => root.render(<SeiteSprache api={api} />));
    expect(ziel.textContent).toContain("es geht keine Sprache ins Netz");
    expect(ziel.textContent).toContain("Gespeichert wird nur der Text");
  });

  it("allows switching between base and turbo in settings", async () => {
    let aktuell: SpracheStand = {
      modell_da: false,
      modell_bytes: 1_621_000_000,
      laedt: false,
      variante: "turbo",
      varianten: [
        { id: "turbo", titel: "Whisper Large v3 Turbo", beschreibung: "genau", bytes: 1_621_000_000, da: false },
        { id: "base", titel: "Whisper Base", beschreibung: "klein / schnell", bytes: 293_000_000, da: true },
      ],
    };
    const api = {
      ...einstellungsApi(aktuell),
      stand: vi.fn(async () => aktuell),
      waehlen: vi.fn(async (v: string) => {
        aktuell = {
          ...aktuell,
          variante: v,
          modell_da: v === "base",
          modell_bytes: v === "base" ? 293_000_000 : 1_621_000_000,
        };
        return aktuell;
      }),
    };
    await act(async () => root.render(<SeiteSprache api={api} />));
    const turboKnopf = ziel.querySelector<HTMLElement>('[data-testid="sprache-variante-turbo"]')!;
    const baseKnopf = ziel.querySelector<HTMLElement>('[data-testid="sprache-variante-base"]')!;
    expect(turboKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(baseKnopf.getAttribute("aria-pressed")).toBe("false");
    expect(ziel.querySelector('[data-testid="sprache-laden"]')?.textContent).toContain("1621 MB");

    await klick(baseKnopf);
    expect(api.waehlen).toHaveBeenCalledWith("base");
    expect(baseKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(ziel.querySelector('[data-testid="sprache-bereit"]')).not.toBeNull();
  });

  it("disables variant buttons while downloading", async () => {
    const stand: SpracheStand = {
      modell_da: false,
      modell_bytes: 1_621_000_000,
      laedt: true,
      variante: "turbo",
      varianten: [
        { id: "turbo", titel: "Whisper Large v3 Turbo", beschreibung: "genau", bytes: 1_621_000_000, da: false },
        { id: "base", titel: "Whisper Base", beschreibung: "klein / schnell", bytes: 293_000_000, da: false },
      ],
    };
    const api = einstellungsApi(stand);
    await act(async () => root.render(<SeiteSprache api={api} />));
    const turboKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-variante-turbo"]')!;
    const baseKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="sprache-variante-base"]')!;
    expect(turboKnopf.disabled).toBe(true);
    expect(baseKnopf.disabled).toBe(true);
  });
});

describe("GlobalDiktat (FB3460)", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    ziel.remove();
  });

  it("dictates via Alt+D into any focused textarea/input without a FeldDiktat, even inside a stopPropagation container", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    let gesehen = "";
    function FreieFelder() {
      const [notiz, setNotiz] = useState("Hallo");
      gesehen = notiz;
      return (
        <div onKeyDown={(e) => e.stopPropagation()}>
          <textarea data-testid="frei-ta" value={notiz} onChange={(e) => setNotiz(e.target.value)} />
          <GlobalDiktat aufnahme={a} />
        </div>
      );
    }
    await act(async () => root.render(<FreieFelder />));
    const ta = ziel.querySelector<HTMLTextAreaElement>('[data-testid="frei-ta"]')!;
    ta.focus();
    ta.setSelectionRange(5, 5);

    // AltGr (Ctrl+Alt+D) must NOT start dictation.
    await act(async () => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
    });
    expect(api.start).not.toHaveBeenCalled();

    // Alt+D starts dictation even though the parent calls stopPropagation().
    const startEv = new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true });
    await act(async () => {
      ta.dispatchEvent(startEv);
    });
    expect(startEv.defaultPrevented).toBe(true);
    expect(api.start).toHaveBeenCalledOnce();
    expect(ziel.querySelector('[data-testid="global-diktat-leiste"]')).not.toBeNull();

    // Second Alt+D stops and inserts into the React-controlled textarea.
    await act(async () => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
    });
    await act(async () => api.sage("Welt"));
    expect(ta.value).toBe("Hallo Welt");
    expect(gesehen).toBe("Hallo Welt");
    expect(ziel.querySelector('[data-testid="global-diktat-leiste"]')).toBeNull();
  });

  it("dictates via Alt+D into contentEditable, cancels on Esc, and ignores non-editable targets", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await act(async () =>
      root.render(
        <div>
          <input data-testid="check" type="checkbox" />
          <input data-testid="readonly" readOnly value="fest" />
          <div data-testid="ce" contentEditable suppressContentEditableWarning>
            Start
          </div>
          <GlobalDiktat aufnahme={a} />
        </div>,
      ),
    );

    // Non-text checkbox, readOnly input, and body must not start dictation.
    for (const el of [
      ziel.querySelector<HTMLElement>('[data-testid="check"]')!,
      ziel.querySelector<HTMLElement>('[data-testid="readonly"]')!,
      document.body,
    ]) {
      el.focus();
      await act(async () => {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
      });
    }
    expect(api.start).not.toHaveBeenCalled();

    // ContentEditable starts with Alt+D and cancels with Escape.
    const ce = ziel.querySelector<HTMLElement>('[data-testid="ce"]')!;
    ce.focus();
    await act(async () => {
      ce.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(api.start).toHaveBeenCalledOnce();

    await act(async () => {
      ce.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(api.abbruch).toHaveBeenCalledOnce();
    expect(a.zustand().phase).toBe("ruhe");
  });

  it("yields to a dedicated FeldDiktat even when GlobalDiktat mounts first, and Alt+D works when focus is on DiktatKnopf itself", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    function Kombi() {
      const [wert, setWert] = useState("");
      const ref = useRef<HTMLInputElement>(null);
      return (
        <div>
          <GlobalDiktat aufnahme={a} />
          <input data-testid="eigen-feld" ref={ref} value={wert} onChange={(e) => setWert(e.target.value)} />
          <FeldDiktat feld={ref} wert={wert} onWert={setWert} aufnahme={a} />
        </div>
      );
    }
    await act(async () => root.render(<Kombi />));
    const knopf = ziel.querySelector<HTMLButtonElement>('[data-testid="diktat-knopf"]')!;
    knopf.focus();

    await act(async () => {
      knopf.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(api.start).toHaveBeenCalledOnce();
    // Owned by DiktatKnopf, NOT GlobalDiktat.
    expect(ziel.querySelector('[data-testid="global-diktat-leiste"]')).toBeNull();
    expect(knopf.getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      knopf.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
    });
    await act(async () => api.sage("Direkt"));
    expect(ziel.querySelector<HTMLInputElement>('[data-testid="eigen-feld"]')!.value).toBe("Direkt");
  });

  it("rejects password, checkbox, and file inputs in both GlobalDiktat and fuegeInDomFeldEin", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    await act(async () =>
      root.render(
        <div>
          <input data-testid="pw" type="password" defaultValue="geheim" />
          <input data-testid="cb" type="checkbox" />
          <input data-testid="datei" type="file" />
          <GlobalDiktat aufnahme={a} />
        </div>,
      ),
    );
    const pw = ziel.querySelector<HTMLInputElement>('[data-testid="pw"]')!;
    const cb = ziel.querySelector<HTMLInputElement>('[data-testid="cb"]')!;
    const datei = ziel.querySelector<HTMLInputElement>('[data-testid="datei"]')!;

    for (const el of [pw, cb, datei]) {
      el.focus();
      await act(async () => {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
      });
      expect(fuegeInDomFeldEin(el, "Hallo")).toBe(false);
    }
    expect(api.start).not.toHaveBeenCalled();
    expect(pw.value).toBe("geheim");
  });

  it("stops an active GlobalDiktat via Alt+D even after focus moves into a field with an earlier-mounted FeldDiktat", async () => {
    const api = attrappe();
    const a = neueAufnahme(api);
    function Reihenfolge() {
      const [eigen, setEigen] = useState("");
      const [frei, setFrei] = useState("");
      const ref = useRef<HTMLInputElement>(null);
      return (
        <div>
          <input data-testid="eigen-feld" ref={ref} value={eigen} onChange={(e) => setEigen(e.target.value)} />
          <FeldDiktat feld={ref} wert={eigen} onWert={setEigen} aufnahme={a} />
          <textarea data-testid="frei-ta" value={frei} onChange={(e) => setFrei(e.target.value)} />
          <GlobalDiktat aufnahme={a} />
        </div>
      );
    }
    await act(async () => root.render(<Reihenfolge />));
    const ta = ziel.querySelector<HTMLTextAreaElement>('[data-testid="frei-ta"]')!;
    const eigenFeld = ziel.querySelector<HTMLInputElement>('[data-testid="eigen-feld"]')!;

    // Start GlobalDiktat in the free textarea.
    ta.focus();
    await act(async () => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(a.zustand().phase).toBe("hoert");

    // Move focus into the field owned by the earlier-mounted FeldDiktat, then press Alt+D.
    eigenFeld.focus();
    await act(async () => {
      eigenFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true, cancelable: true }));
    });
    expect(a.zustand().phase).toBe("schreibt");
    await act(async () => api.sage("Fertig"));
    expect(ta.value).toBe("Fertig");
    expect(eigenFeld.value).toBe("");
    expect(a.zustand().phase).toBe("ruhe");
  });
});

