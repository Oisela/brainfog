// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, type FeedbackAnfrage } from "../feedback/anfrage";
import { setzeKontext, setzeKontextZurueck } from "../feedback/kontext";
import { setzeGlasboxAutoFeedback, setzeInspektorAktiv } from "../inspektor/aktiv";
import { ampelVon } from "./ampel";
import { mische, type Payload, type Zug } from "./api";
import { ASSEMBLER_WARTEZEIT_MS, setzeAutoFeedbackZurueck } from "./autoFeedback";
import { GlassboxFenster, strukturVon } from "./GlassboxFenster";
import { GlassboxPille, useGlassboxFeedback } from "./GlassboxPille";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  kanaele: [] as { onmessage: (s: unknown) => void }[],
  hoerer: new Map<string, (e: { payload: unknown }) => void>(),
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: h.invoke,
  Channel: class {
    onmessage = () => {};
    constructor() {
      h.kanaele.push(this);
    }
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, f: (e: { payload: unknown }) => void) => {
    h.hoerer.set(name, f);
    return () => h.hoerer.delete(name);
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const payload = (id: string, teil: Partial<Payload> = {}): Payload => ({
  blob_id: id,
  raw_bytes: 2000,
  sha256_hex: "ab".repeat(32),
  gekuerzt: true,
  vorschau_utf8: '{"system":"Beispiel',
  ...teil,
});
const zug = (seq: number, teil: Partial<Zug> = {}): Zug => ({
  seq,
  zeit: "2026-12-30T10:00:00Z",
  wahrheits_grenze: "http_wire_bytes",
  anbieter: "anthropic",
  modell: "test-modell",
  dauer_ms: 1200,
  status: "ok",
  eingabe: payload(`zug-${seq}-req`),
  ausgabe_gekappt: false,
  cache: null,
  ...teil,
});
const ASSEMBLER: NonNullable<Zug["assembler"]> = {
  gedaechtnisse: (["G1", "G2", "G3", "G4", "G5", "G6"] as const).map((id) => ({
    id,
    geladen: id === "G4" ? 1 : 0,
    gekuerzt: 0,
    verworfen: id === "G4" ? 1 : 0,
    tokens_geladen: 10,
    tokens_verworfen: 5,
    kandidaten:
      id === "G4"
        ? [
            { quelle: "cortexe/a.md", titel: "Pendel", status: "geladen", tokens: 10 },
            { quelle: "cortexe/b.md", titel: "Resonanz", status: "verworfen", tokens: 5, grund: "budget" },
          ]
        : [],
  })),
  praefix_balken: [{ id: "system", bytes: 400, tokens: 100, sha256_hex: "00" }],
  verdicts: [{ quelle: "no_spoiler_guardrail", aktion: "ALLOW", regel: "r", begruendung: "b" }],
};

let ziel: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  h.invoke.mockReset().mockResolvedValue(undefined);
  h.kanaele.length = 0;
  h.hoerer.clear();
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0) as unknown as number);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  ziel = document.createElement("div");
  document.body.appendChild(ziel);
  root = createRoot(ziel);
});
afterEach(() => {
  act(() => root.unmount());
  ziel.remove();
  setzeInspektorAktiv(false);
  setzeAnfragenZurueck();
  vi.unstubAllGlobals();
});

const warte = () => act(async () => void (await new Promise((r) => setTimeout(r, 5))));
const text = () => ziel.textContent ?? "";
const knopf = (name: string) =>
  [...ziel.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;
async function klick(name: string) {
  await act(async () => knopf(name).click());
  await warte();
}
async function fenster(...zuege: Zug[]) {
  await act(async () => root.render(<GlassboxFenster />));
  h.kanaele[0].onmessage({ kapazitaet: 30, dropped_total: 0, zuege });
  await warte();
}

describe("mische", () => {
  it("replaces a completed turn, keeps the order and the size of the ring buffer", () => {
    const a = mische(null, { kapazitaet: 2, dropped_total: 0, zuege: [zug(1), zug(2)] });
    const b = mische(a, { kapazitaet: 2, dropped_total: 4, zuege: [zug(3), zug(2, { assembler: ASSEMBLER })] });
    expect(b.dropped).toBe(4);
    expect(b.zuege.map((z) => [z.seq, !!z.assembler])).toEqual([[2, true], [3, false]]);
  });
});

describe("ampelVon", () => {
  const stufe = (z: Zug | undefined, dropped = 0) => ampelVon(z, dropped, "de").stufe;
  it("is only good for a recorded call without a finding", () => {
    expect(stufe(zug(1))).toBe("gut");
    expect(stufe(undefined)).toBe("unbekannt");
    // The shell fills status "ok" and 0 ms when only the assembler report arrived.
    expect(stufe(zug(1, { eingabe: undefined, dauer_ms: 0 }))).toBe("unbekannt");
    expect(stufe(zug(1), 1)).toBe("achtung");
    expect(stufe(undefined, 1)).toBe("achtung");
    expect(stufe(zug(1, { status: "fehler" }), 1)).toBe("fehler");
    expect(stufe(zug(1, { assembler: { ...ASSEMBLER, verdicts: [{ ...ASSEMBLER.verdicts[0], aktion: "BLOCK" }] } }))).toBe("achtung");
    // The router only picks a template; the header leaves it out of the gate as well.
    expect(stufe(zug(1, { assembler: { ...ASSEMBLER, verdicts: [{ ...ASSEMBLER.verdicts[0], quelle: "router", aktion: "BLOCK" }] } }))).toBe("gut");
  });
});

describe("strukturVon", () => {
  it("lists the fields of a whole JSON object only", () => {
    expect(strukturVon('{"a":[1,2],"b":"x"}')).toEqual([
      { name: "a", art: "Array(2)", groesse: 5 },
      { name: "b", art: "string", groesse: 3 },
    ]);
    expect(strukturVon('{"a":')).toBeNull();
    expect(strukturVon("[1]")).toBeNull();
  });
});

describe("GlassboxFenster", () => {
  it("shows what is missing as not measured instead of a number", async () => {
    await fenster();
    expect(text()).toContain("Noch kein Aufruf aufgezeichnet");
    expect(text()).toContain("Nicht aufgezeichnet werden zum Beispiel");
    h.kanaele[0].onmessage({ kapazitaet: 30, dropped_total: 0, zuege: [zug(1, { eingabe: undefined, dauer_ms: 0 })] });
    await warte();
    expect(ziel.querySelector(".gb-marken")!.textContent).toMatch(/Grenze nicht gemessen.*Cache-Hit nicht gemessen.*Gate nicht gemessen/);
    expect(text()).not.toContain("Verified");
    expect(text()).not.toContain("0 ms");
  });

  it("shows the measured turn and the rejected candidates of a memory", async () => {
    await fenster(zug(1, { assembler: ASSEMBLER, cache: { treffer: 30, eingabe: 40 } }));
    const marken = ziel.querySelector(".gb-marken")!.textContent;
    expect(marken).toContain("HTTP Wire-Verified");
    expect(marken).toContain("75 %");
    expect(marken).toContain("OK");
    expect(text()).not.toContain("Resonanz");
    await act(async () => ziel.querySelectorAll<HTMLButtonElement>(".gb-karte > button[aria-expanded]")[3].click());
    const zeilen = [...ziel.querySelectorAll("#gb-kandidaten li")].map((l) => l.textContent);
    expect(zeilen[0]).toContain("Resonanz");
    expect(zeilen[0]).toContain("verworfen (Budget)");
    expect(zeilen[1]).toContain("Pendel");
  });

  it("renders a rejected (Phase) candidate with full non-breaking token count and unit", async () => {
    const mitG2Phase: NonNullable<Zug["assembler"]> = {
      ...ASSEMBLER,
      gedaechtnisse: ASSEMBLER.gedaechtnisse.map((g) =>
        g.id === "G2"
          ? {
              ...g,
              geladen: 0,
              verworfen: 1,
              tokens_geladen: 0,
              tokens_verworfen: 440,
              kandidaten: [
                {
                  quelle: "app:kachel-vorlagen",
                  titel: "Kachel-Vorlagen",
                  status: "verworfen",
                  tokens: 440,
                  grund: "phase",
                  detail: "PA10: erst bei Bedarf nachgeladen",
                },
              ],
            }
          : g,
      ),
    };
    await fenster(zug(22, { assembler: mitG2Phase }));
    await act(async () => ziel.querySelectorAll<HTMLButtonElement>(".gb-karte > button[aria-expanded]")[1].click());
    const rechts = ziel.querySelector("#gb-kandidaten li .gb-rechts");
    const tokens = ziel.querySelector("#gb-kandidaten li .gb-tokens");
    expect(rechts?.textContent).toBe("verworfen (Phase) · ≈\u00A0440\u00A0Tokens");
    expect(tokens?.textContent).toBe("≈\u00A0440\u00A0Tokens");
    expect(ziel.querySelector("#gb-kandidaten li .gb-detail")?.textContent).toBe("PA10: erst bei Bedarf nachgeladen");

    localStorage.setItem("lern.appSprache", "en");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "lern.appSprache" })));
    expect(ziel.querySelector("#gb-kandidaten li .gb-rechts")?.textContent).toBe("rejected (phase) · ≈\u00A0440\u00A0tokens");
  });

  it("does not call a guard OK that was switched off", async () => {
    const aus = { ...ASSEMBLER.verdicts[0], regel: "no_spoiler:inaktiv" };
    await fenster(zug(1, { assembler: { ...ASSEMBLER, verdicts: [aus] }, cache: { treffer: 0, eingabe: 40 } }));
    const marken = ziel.querySelector(".gb-marken")!.textContent;
    expect(marken).toContain("Gate nicht geprüft");
    expect(marken).toContain("!Cache-Hit 0 %");
  });

  it("follows the newest turn until one is chosen", async () => {
    await fenster(zug(1));
    h.kanaele[0].onmessage({ kapazitaet: 30, dropped_total: 0, zuege: [zug(2)] });
    await warte();
    expect(ziel.querySelector("h1")!.textContent).toContain("Zug 2");
    await act(async () => ziel.querySelectorAll<HTMLButtonElement>(".gb-zuege button")[1].click());
    h.kanaele[0].onmessage({ kapazitaet: 30, dropped_total: 0, zuege: [zug(3)] });
    await warte();
    expect(ziel.querySelector("h1")!.textContent).toContain("Zug 1");
    await klick("Neuestem folgen");
    expect(ziel.querySelector("h1")!.textContent).toContain("Zug 3");
  });

  it("loads the full bytes on click only and checks them against the recorded hash", async () => {
    const roh = new TextEncoder().encode('{"system":"Beispiel ganz","messages":[1]}');
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", roh))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await fenster(zug(1, { eingabe: payload("zug-1-req", { sha256_hex: hash }) }));
    expect(ziel.querySelector('[data-testid="gb-banner"]')!.textContent).toMatch(/19 B Vorschau · 2\s000 B ausgelagert/);
    expect(h.invoke.mock.calls.map((c) => c[0])).toEqual(["inspektor_glassbox_abonnieren"]);
    h.invoke.mockResolvedValueOnce(roh.buffer);
    await klick("Vollansicht laden");
    expect(h.invoke).toHaveBeenLastCalledWith("inspektor_glasbox_blob", { blobId: "zug-1-req" });
    expect(ziel.querySelector('[data-testid="gb-hash"]')!.textContent).toContain("SHA-256 stimmt");
    expect(text()).toContain("Array(1)");
  });

  it("says so when the bytes have left the buffer", async () => {
    await fenster(zug(1));
    h.invoke.mockRejectedValueOnce("weg");
    await klick("Vollansicht laden");
    expect(ziel.querySelector('[role="alert"]')!.textContent).toContain("Nicht mehr da");
  });

  it("asks the shell for the feedback and shows its refusal", async () => {
    await fenster(zug(7, { assembler: ASSEMBLER }));
    await klick("Feedback zu G4 Fächer");
    expect(h.invoke).toHaveBeenLastCalledWith("inspektor_glassbox_feedback", { seq: 7, schritt: "G4" });
    expect(text()).toContain("im Hauptfenster geöffnet");
    h.invoke.mockRejectedValueOnce("Es ist kein Vault geöffnet.");
    await klick("Feedback zu diesem Zug");
    expect(ziel.querySelector('[role="alert"]')!.textContent).toBe("Es ist kein Vault geöffnet.");
  });

  it("follows the language of the main window", async () => {
    await fenster(zug(1));
    localStorage.setItem("lern.appSprache", "en");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "lern.appSprache" })));
    expect(text()).toContain("not measured");
    expect(text()).not.toContain("nicht gemessen");
  });

  it("collapses and expands the right raw evidence column with aria-expanded and DE/EN labels", async () => {
    await fenster(zug(1));
    const spalten = ziel.querySelector(".gb-spalten")!;
    const schalter = () => ziel.querySelector<HTMLButtonElement>(".gb-roh-schalter")!;

    expect(ziel.querySelector("#gb-roh")).not.toBeNull();
    expect(spalten.classList.contains("gb-roh-zu")).toBe(false);
    expect(schalter().getAttribute("aria-expanded")).toBe("true");
    expect(schalter().getAttribute("aria-controls")).toBe("gb-roh");
    expect(schalter().textContent).toBe("Roh-Beweis einklappen");

    await act(async () => schalter().click());
    expect(ziel.querySelector("#gb-roh")).toBeNull();
    expect(spalten.classList.contains("gb-roh-zu")).toBe(true);
    expect(schalter().getAttribute("aria-expanded")).toBe("false");
    expect(schalter().textContent).toBe("Roh-Beweis anzeigen");
    expect(localStorage.getItem("lern.glasbox.rohOffen")).toBe("0");

    localStorage.setItem("lern.appSprache", "en");
    await act(async () => window.dispatchEvent(new StorageEvent("storage", { key: "lern.appSprache" })));
    expect(schalter().textContent).toBe("Show raw evidence");

    await act(async () => schalter().click());
    expect(ziel.querySelector("#gb-roh")).not.toBeNull();
    expect(spalten.classList.contains("gb-roh-zu")).toBe(false);
    expect(schalter().getAttribute("aria-expanded")).toBe("true");
    expect(schalter().textContent).toBe("Collapse raw evidence");
    expect(localStorage.getItem("lern.glasbox.rohOffen")).toBe("1");
  });

  it("restores the collapsed state of the raw evidence column from localStorage", async () => {
    localStorage.setItem("lern.glasbox.rohOffen", "0");
    await fenster(zug(1));
    expect(ziel.querySelector("#gb-roh")).toBeNull();
    expect(ziel.querySelector(".gb-spalten")!.classList.contains("gb-roh-zu")).toBe(true);
    expect(ziel.querySelector(".gb-roh-schalter")!.getAttribute("aria-expanded")).toBe("false");
  });
});

describe("GlassboxPille", () => {
  const pille = () => ziel.querySelector<HTMLButtonElement>('[data-testid="glassbox-pille"]');

  it("costs nothing while the inspector is off", async () => {
    await act(async () => root.render(<GlassboxPille />));
    expect(pille()).toBeNull();
    expect(h.invoke).not.toHaveBeenCalled();
    expect(h.hoerer.size).toBe(0);
  });

  it("follows the live event and opens the window", async () => {
    h.invoke.mockResolvedValue({ statistik: { dropped_total: 0 }, zuege: [] });
    await act(async () => root.render(<GlassboxPille />));
    await act(async () => setzeInspektorAktiv(true));
    await warte();
    expect(pille()!.dataset.stufe).toBe("unbekannt");
    await act(async () => h.hoerer.get("inspektor:glasbox")!({ payload: { zug: zug(1, { status: "fehler" }), dropped_total: 0 } }));
    expect(pille()!.dataset.stufe).toBe("fehler");
    await act(async () => pille()!.click());
    expect(h.invoke).toHaveBeenLastCalledWith("inspektor_glassbox_oeffnen");
    await act(async () => setzeInspektorAktiv(false));
    await warte();
    expect(h.hoerer.size).toBe(0);
  });

  it("opens the existing feedback dialog with pre-filled subject and excerpt ticked", async () => {
    const anfragen: FeedbackAnfrage[] = [];
    hoereFeedbackAnfragen((a) => anfragen.push(a));
    const Huelle = () => (useGlassboxFeedback(), null);
    await act(async () => root.render(<Huelle />));
    h.hoerer.get("inspektor:glassbox-feedback")!({ payload: "## Glasbox-Ausschnitt\n" });
    expect(anfragen).toEqual([{ text: "Glasbox: Diagnose", absturzDiagnose: "## Glasbox-Ausschnitt\n", mitLog: true }]);

    const g5Auszug =
      "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n" +
      JSON.stringify({ schritt: "G5", auszug: { id: "G5", verworfen: 1 }, zug: { seq: 19, status: "ok" } }) +
      "\n```\n";
    h.hoerer.get("inspektor:glassbox-feedback")!({ payload: g5Auszug });
    expect(anfragen[1]).toEqual({
      text: "Glasbox Zug 19: G5 Stand verworfen",
      absturzDiagnose: g5Auszug,
      mitLog: true,
    });
  });

  it("cancels the missing-assembler timer when the assembler report arrives and fires only for regular CLI tutor turns", async () => {
    vi.useFakeTimers();
    try {
      setzeAutoFeedbackZurueck();
      setzeGlasboxAutoFeedback(true);
      setzeKontextZurueck();
      setzeKontext({ ansicht: "tutor" });
      h.invoke.mockImplementation(async (cmd: string) => {
        if (cmd === "inspektor_glasbox_lesen") return { statistik: { dropped_total: 0 }, zuege: [] };
        if (cmd === "feedback_senden") return "eingang/feedback/auto.md";
        return undefined;
      });
      await act(async () => root.render(<GlassboxPille />));
      await act(async () => setzeInspektorAktiv(true));
      await act(async () => {
        await Promise.resolve();
      });

      const sendeAufrufe = () => h.invoke.mock.calls.filter((c) => c[0] === "feedback_senden");

      // Non-tutor / HTTP wiretap call without assembler must never fire kein_assembler.
      await act(async () =>
        h.hoerer.get("inspektor:glasbox")!({
          payload: { zug: zug(1, { wahrheits_grenze: "http_wire_bytes", assembler: undefined }), dropped_total: 0 },
        }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ASSEMBLER_WARTEZEIT_MS + 100);
      });
      expect(sendeAufrufe()).toHaveLength(0);

      // CLI tutor turn without assembler followed by its assembler report: timer gets cancelled.
      await act(async () =>
        h.hoerer.get("inspektor:glasbox")!({
          payload: { zug: zug(2, { wahrheits_grenze: "cli_subprocess_stdio", assembler: undefined }), dropped_total: 0 },
        }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      await act(async () =>
        h.hoerer.get("inspektor:glasbox")!({
          payload: { zug: zug(2, { wahrheits_grenze: "cli_subprocess_stdio", assembler: ASSEMBLER }), dropped_total: 0 },
        }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ASSEMBLER_WARTEZEIT_MS + 100);
      });
      expect(sendeAufrufe()).toHaveLength(0);

      // CLI tutor turn that stays without assembler past the grace period fires kein_assembler once.
      await act(async () =>
        h.hoerer.get("inspektor:glasbox")!({
          payload: { zug: zug(3, { wahrheits_grenze: "cli_subprocess_stdio", assembler: undefined }), dropped_total: 0 },
        }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ASSEMBLER_WARTEZEIT_MS + 100);
      });
      expect(sendeAufrufe()).toHaveLength(1);
      expect(String((sendeAufrufe()[0][1] as { text: string }).text)).toContain("kein_assembler");
    } finally {
      vi.useRealTimers();
      setzeKontextZurueck();
      setzeAutoFeedbackZurueck();
    }
  });

  it("resolves real HTTP cache usage via blob before reporting cache_bruch and skips high cache hits", async () => {
    setzeAutoFeedbackZurueck();
    setzeGlasboxAutoFeedback(true);
    const enc = new TextEncoder();
    const rotAssembler: NonNullable<Zug["assembler"]> = {
      ...ASSEMBLER,
      cache_diff: {
        vorher_seq: 1,
        diagnose: "rot",
        erster_bruch: "system",
        abstand_ms: 5_000,
        ttl_ms: 300_000,
        modell_gleich: true,
        bloecke: [],
      },
    };
    h.invoke.mockImplementation(async (cmd: string, args?: { blobId?: string }) => {
      if (cmd === "inspektor_glasbox_lesen") return { statistik: { dropped_total: 0 }, zuege: [] };
      if (cmd === "inspektor_glasbox_blob" && args?.blobId === "resp-high") {
        return enc.encode(JSON.stringify({ usage: { input_tokens: 200, cache_read_input_tokens: 800 } })).buffer;
      }
      if (cmd === "inspektor_glasbox_blob" && args?.blobId === "resp-low") {
        return enc.encode(JSON.stringify({ usage: { input_tokens: 900, cache_read_input_tokens: 100 } })).buffer;
      }
      if (cmd === "feedback_senden") return "eingang/feedback/auto.md";
      return undefined;
    });
    await act(async () => root.render(<GlassboxPille />));
    await act(async () => setzeInspektorAktiv(true));
    await warte();

    const sendeAufrufe = () => h.invoke.mock.calls.filter((c) => c[0] === "feedback_senden");

    // High actual cache hit (80 %): must NOT fire cache_bruch even on red diff.
    await act(async () =>
      h.hoerer.get("inspektor:glasbox")!({
        payload: {
          zug: zug(10, { ausgabe: payload("resp-high"), assembler: rotAssembler, cache: undefined }),
          dropped_total: 0,
        },
      }),
    );
    await warte();
    expect(sendeAufrufe()).toHaveLength(0);

    // Low actual cache hit (10 %): MUST fire cache_bruch.
    await act(async () =>
      h.hoerer.get("inspektor:glasbox")!({
        payload: {
          zug: zug(11, { ausgabe: payload("resp-low"), assembler: rotAssembler, cache: undefined }),
          dropped_total: 0,
        },
      }),
    );
    await warte();
    expect(sendeAufrufe()).toHaveLength(1);
    expect(String((sendeAufrufe()[0][1] as { text: string }).text)).toContain("cache_bruch");
    setzeAutoFeedbackZurueck();
  });
});
