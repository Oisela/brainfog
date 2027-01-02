// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { feedbackSenden } from "../api";
import { setzeGlasboxAutoFeedback } from "../inspektor/aktiv";
import type { Zug } from "./api";
import {
  GLASBOX_AUTO_DEDUP_KEY,
  darfAutoFeedbackMelden,
  erkenneGlasboxAnomalien,
  glasboxBetreff,
  meldeGlasboxAnomalien,
  setzeAutoFeedbackZurueck,
} from "./autoFeedback";

function zug(seq: number, extra: Partial<Zug> = {}): Zug {
  return {
    seq,
    zeit: "2026-12-31T12:00:00Z",
    wahrheits_grenze: "http_wire_bytes",
    anbieter: "anthropic",
    modell: "claude-sonnet-4-6",
    dauer_ms: 850,
    status: "ok",
    eingabe: {
      blob_id: `req-${seq}`,
      raw_bytes: 512,
      sha256_hex: "a".repeat(64),
      gekuerzt: false,
      vorschau_utf8: "{}",
    },
    ausgabe_gekappt: false,
    assembler: { gedaechtnisse: [], praefix_balken: [], verdicts: [] },
    ...extra,
  };
}

describe("glasboxBetreff", () => {
  it("bildet aussagekräftige Betreffe für Gedächtnis, Präfix-Bruch, Fehler und Diagnose", () => {
    const g5Verworfen =
      "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n" +
      JSON.stringify({ schritt: "G5", auszug: { id: "G5", verworfen: 2 }, zug: { seq: 19, status: "ok" } }) +
      "\n```\n";
    expect(glasboxBetreff(g5Verworfen)).toBe("Glasbox Zug 19: G5 Stand verworfen");

    const praefixBruch =
      "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n" +
      JSON.stringify({
        schritt: "cache",
        auszug: { vergleich: { diagnose: "rot", erster_bruch: "system" } },
        zug: { seq: 7, status: "ok" },
      }) +
      "\n```\n";
    expect(glasboxBetreff(praefixBruch)).toBe("Glasbox Zug 7: Präfix-Bruch");

    const fehlerZug =
      "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n" +
      JSON.stringify({ schritt: "zug", auszug: {}, zug: { seq: 4, status: "fehler", fehlercode: "HTTP_500" } }) +
      "\n```\n";
    expect(glasboxBetreff(fehlerZug)).toBe("Glasbox Zug 4: Fehler (HTTP_500)");

    const normalZug =
      "## Glasbox-Ausschnitt (automatisch bereinigt)\n\n```json\n" +
      JSON.stringify({ schritt: "zug", auszug: {}, zug: { seq: 12, status: "ok", dropped_total: 0 } }) +
      "\n```\n";
    expect(glasboxBetreff(normalZug)).toBe("Glasbox Zug 12: Diagnose");
  });

  it("fällt bei gekürztem oder minimalem Ausschnitt sicher auf kurzen Betreff zurück", () => {
    expect(glasboxBetreff("## Glasbox-Ausschnitt\n")).toBe("Glasbox: Diagnose");
    const gekuerzt = '## Glasbox-Ausschnitt\n\n```json\n{"schritt": "G5", "zug": {"seq": 5}, "auszug": {"a": "… (gekürzt)\n```\n';
    expect(glasboxBetreff(gekuerzt)).toBe("Glasbox Zug 5: G5 Stand");
  });
});

describe("erkenneGlasboxAnomalien", () => {
  it("meldet bei einem unauffälligen Zug keine Anomalien", () => {
    expect(erkenneGlasboxAnomalien(zug(1), 0)).toEqual([]);
  });

  it("erkennt alle fünf harten Anomalien", () => {
    const mitAllen = zug(19, {
      dauer_ms: 34_500,
      cache: { treffer: 100, eingabe: 1000 },
      assembler: {
        gedaechtnisse: [
          {
            id: "G5",
            geladen: 1,
            gekuerzt: 0,
            verworfen: 2,
            tokens_geladen: 200,
            tokens_verworfen: 450,
            kandidaten: [],
          },
        ],
        praefix_balken: [],
        verdicts: [],
        cache_diff: {
          vorher_seq: 18,
          diagnose: "rot",
          erster_bruch: "system",
          abstand_ms: 5_000,
          ttl_ms: 300_000,
          modell_gleich: true,
          bloecke: [],
        },
      },
    });
    expect(erkenneGlasboxAnomalien(mitAllen, 3, true, "tutor").map((a) => a.muster)).toEqual([
      "drops",
      "cache_bruch",
      "zug_dauer",
      "g5_verworfen",
    ]);

    const cliOhneAssembler = zug(20, { wahrheits_grenze: "cli_subprocess_stdio", assembler: undefined });
    expect(erkenneGlasboxAnomalien(cliOhneAssembler, 0, true, "tutor").map((a) => a.muster)).toEqual(["kein_assembler"]);
    expect(erkenneGlasboxAnomalien(cliOhneAssembler, 0, false, "tutor")).toEqual([]);
    expect(erkenneGlasboxAnomalien(cliOhneAssembler, 0, true, "plan")).toEqual([]);

    // HTTP wiretap calls (cortex/plan/lesson/router helpers) must not trigger kein_assembler.
    const httpOhneAssembler = zug(21, { wahrheits_grenze: "http_wire_bytes", assembler: undefined });
    expect(erkenneGlasboxAnomalien(httpOhneAssembler, 0, true, "tutor")).toEqual([]);

    // CLI cache usage (< 50 % hit rate) also triggers cache_bruch on red diff.
    const cliCacheBruch = zug(22, {
      wahrheits_grenze: "cli_subprocess_stdio",
      cli_usage: { tokens_ein: 1000, tokens_aus: 100, cache_treffer: 200 },
      assembler: {
        gedaechtnisse: [],
        praefix_balken: [],
        verdicts: [],
        cache_diff: {
          vorher_seq: 21,
          diagnose: "rot",
          erster_bruch: "system",
          abstand_ms: 5_000,
          ttl_ms: 300_000,
          modell_gleich: true,
          bloecke: [],
        },
      },
    });
    expect(erkenneGlasboxAnomalien(cliCacheBruch, 0, true, "tutor").map((a) => a.muster)).toEqual(["cache_bruch"]);
  });

  it("erzeugt keinen Fehlalarm bei fehlender Cache-Quote, Cache-Hit >= 50 %, normaler Dauer oder Fehlerzug ohne Assembler", () => {
    const ohneCacheMessung = zug(1, {
      cache: null,
      assembler: {
        gedaechtnisse: [],
        praefix_balken: [],
        verdicts: [],
        cache_diff: {
          vorher_seq: 0,
          diagnose: "rot",
          erster_bruch: "system",
          abstand_ms: 5_000,
          ttl_ms: 300_000,
          modell_gleich: true,
          bloecke: [],
        },
      },
    });
    expect(erkenneGlasboxAnomalien(ohneCacheMessung, 0, true, "tutor")).toEqual([]);

    const guterCache = zug(2, {
      dauer_ms: 30_000,
      cache: { treffer: 500, eingabe: 1000 },
      assembler: {
        gedaechtnisse: [],
        praefix_balken: [],
        verdicts: [],
        cache_diff: {
          vorher_seq: 1,
          diagnose: "rot",
          erster_bruch: "system",
          abstand_ms: 5_000,
          ttl_ms: 300_000,
          modell_gleich: true,
          bloecke: [],
        },
      },
    });
    expect(erkenneGlasboxAnomalien(guterCache, 0, true, "tutor")).toEqual([]);

    const fehlerOhneAssembler = zug(3, {
      wahrheits_grenze: "cli_subprocess_stdio",
      status: "fehler",
      assembler: undefined,
    });
    expect(erkenneGlasboxAnomalien(fehlerOhneAssembler, 0, true, "tutor")).toEqual([]);
  });

  it("reichert zug_dauer mit anonymisierten Latenz-Diagnosefeldern an (TTFT, Aufwand, Bytes, Tokens, Cache, Assembler)", () => {
    const geminiLangsam = zug(3, {
      anbieter: "gemini",
      modell: "gemini-4-neon",
      dauer_ms: 63_489,
      erstes_wort_ms: 41_200,
      aufwand: "high",
      eingabe: {
        blob_id: "req-3",
        raw_bytes: 48_120,
        sha256_hex: "b".repeat(64),
        gekuerzt: true,
        vorschau_utf8: "GEHEIMER_PROMPT_INHALT",
      },
      ausgabe: {
        blob_id: "res-3",
        raw_bytes: 12_340,
        sha256_hex: "c".repeat(64),
        gekuerzt: true,
        vorschau_utf8: "GEHEIME_ANTWORT",
      },
      http_usage: {
        tokens_ein: 12_000,
        tokens_aus: 1_800,
        cache_treffer: 9_000,
        thinking_tokens: 6_400,
      },
      assembler: {
        gedaechtnisse: [],
        praefix_balken: [
          { id: "tools", bytes: 4000, tokens: 1000, sha256_hex: "d".repeat(64) },
          { id: "system", bytes: 8000, tokens: 2000, sha256_hex: "e".repeat(64) },
        ],
        verdicts: [],
      },
    });
    const [fund] = erkenneGlasboxAnomalien(geminiLangsam, 0, true, "faecher");
    expect(fund.muster).toBe("zug_dauer");
    expect(fund.detail).toBe(
      "dauer_ms=63489, ttft_ms=41200, aufwand=high, eingabe_bytes=48120, ausgabe_bytes=12340, tokens_ein=12000, tokens_aus=1800, thinking_tokens=6400, cache_hit=75%, grenze=http_wire_bytes, assembler=ja, praefix_tokens=3000",
    );
    expect(fund.detail).not.toContain("GEHEIMER_PROMPT_INHALT");
    expect(fund.detail).not.toContain("GEHEIME_ANTWORT");

    const minimalLangsam = zug(4, {
      dauer_ms: 35_000,
      eingabe: undefined,
      ausgabe: undefined,
      assembler: undefined,
    });
    const [minimalFund] = erkenneGlasboxAnomalien(minimalLangsam, 0, true, "faecher");
    expect(minimalFund.detail).toBe("dauer_ms=35000, grenze=http_wire_bytes, assembler=nein");
  });
});

describe("meldeGlasboxAnomalien", () => {
  beforeEach(() => {
    localStorage.clear();
    setzeAutoFeedbackZurueck();
    setzeGlasboxAutoFeedback(true);
  });

  it("dedupliziert strikt 1× pro Tag je Fehlermuster und App-Version und anonymisiert den Kontext", async () => {
    const sende = vi.fn<typeof feedbackSenden>(async () => "eingang/feedback/auto.md");
    const langsam = zug(8, { dauer_ms: 42_000 });

    const erst = await meldeGlasboxAnomalien(langsam, 0, { version: "0.8.92", heute: "2026-12-31", sende });
    expect(erst).toEqual(["zug_dauer"]);
    expect(sende).toHaveBeenCalledTimes(1);
    const [text, sperrt, kontext, anhang] = sende.mock.calls[0];
    expect(text).toContain("Automatisches Glasbox-Technik-Feedback");
    expect(text).toContain("zug_dauer");
    expect(text).toContain("0.8.92");
    expect(sperrt).toBe(false);
    expect(kontext).toMatchObject({ lektion: null, schritt: null, stufe: null, letzte_eingabe: null });
    expect(anhang).toEqual({ art: "fehler", markierungen: [] });
    expect(localStorage.getItem(GLASBOX_AUTO_DEDUP_KEY)).toContain("zug_dauer@0.8.92");

    // Same pattern + version + day: suppressed.
    const zweit = await meldeGlasboxAnomalien(langsam, 0, { version: "0.8.92", heute: "2026-12-31", sende });
    expect(zweit).toEqual([]);
    expect(sende).toHaveBeenCalledTimes(1);
    expect(darfAutoFeedbackMelden("zug_dauer", "0.8.92", "2026-12-31")).toBe(false);

    // Next day: allowed again.
    const naechsterTag = await meldeGlasboxAnomalien(langsam, 0, { version: "0.8.92", heute: "2027-01-01", sende });
    expect(naechsterTag).toEqual(["zug_dauer"]);
    expect(sende).toHaveBeenCalledTimes(2);

    // New app version on same day: allowed again.
    const neueVersion = await meldeGlasboxAnomalien(langsam, 0, { version: "0.8.93", heute: "2027-01-01", sende });
    expect(neueVersion).toEqual(["zug_dauer"]);
    expect(sende).toHaveBeenCalledTimes(3);
  });

  it("meldet nichts, wenn Automatisches Technik-Feedback abgeschaltet ist", async () => {
    setzeGlasboxAutoFeedback(false);
    const sende = vi.fn(async () => "eingang/feedback/auto.md");
    const ergebnis = await meldeGlasboxAnomalien(zug(9, { dauer_ms: 45_000 }), 2, { sende });
    expect(ergebnis).toEqual([]);
    expect(sende).not.toHaveBeenCalled();
  });

  it("schluckt Speicherfehler fehlertolerant ohne Absturz", async () => {
    const sende = vi.fn(async () => {
      throw new Error("Kein Vault geöffnet");
    });
    const ergebnis = await meldeGlasboxAnomalien(zug(10, { dauer_ms: 50_000 }), 0, { sende });
    expect(ergebnis).toEqual([]);
    expect(sende).toHaveBeenCalledTimes(1);
  });
});
