// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatiereBytes, type DbSpeicherBericht, type FeedbackPaket, type TraceSnapshot } from "./api";
import { InspektorPanel } from "./InspektorPanel";

const TRACE: TraceSnapshot = {
  statistik: { kapazitaet: 500, eintraege: 3, gesamt: 53, verworfen: 50, fehler: 1 },
  eintraege: [
    {
      seq: 50,
      zeit: "2026-12-22T11:59:59.000Z",
      kategorie: "ipc",
      ereignis: "fenster_farbe",
      status: "gesendet",
    },
    {
      seq: 51,
      zeit: "2026-12-22T12:00:00.123Z",
      kategorie: "db",
      ereignis: "heute_laden",
      dauer_ms: 4,
      status: "ok",
    },
    {
      seq: 52,
      zeit: "2026-12-22T12:00:01.456Z",
      kategorie: "llm",
      ereignis: "tutor_frage",
      dauer_ms: 340,
      status: "fehler",
      fehlercode: "timeout",
    },
  ],
};

const DB_BERICHT: DbSpeicherBericht = {
  schreibgeschuetzt: true,
  vault_schema_version: 1,
  index_db: {
    vorhanden: true,
    gueltig_header: true,
    schema_version: 4,
    page_size_bytes: 4096,
    page_count: 16,
    datei_bytes: 65536,
    wal_bytes: 2048,
    shm_bytes: 32768,
    letzte_index_zeit: "2026-12-22T11:58:00Z",
  },
  speicher: [
    { bereich: ".lern", bytes: 120_000, dateien: 12, gekappt: false },
    { bereich: ".lern/pdf-text", bytes: 20_000, dateien: 3, gekappt: false },
  ],
  tabellen: [
    { name: "knoten", bereich: "objekte", anzahl: 14, unlesbar: 0 },
    { name: "reviews", bereich: "log", anzahl: 88, unlesbar: 1, zuletzt: "2026-12-22T10:00:00Z" },
  ],
  ki_aufrufe: 7,
  ki_offen: 0,
  fehler_anzahl: 1,
  sync_zuletzt: "2026-12-22T11:55:00Z",
  gemessen_am: "2026-12-22T12:00:02Z",
};

const PAKET: FeedbackPaket = {
  format_version: 1,
  erstellt_am: "2026-12-22T12:00:03Z",
  app_version: "0.8.61",
  os: "linux",
  arch: "x86_64",
  redaktion_aktiv: true,
  trace_statistik: TRACE.statistik,
  trace_auszug: TRACE.eintraege,
  db_speicher: DB_BERICHT,
};

const aufrufe: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
let traceFehler: string | null = null;
let dbFehler: string | null = null;
let aktuellesTrace: TraceSnapshot = TRACE;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    aufrufe.push({ cmd, args });
    if (cmd === "inspektor_trace_lesen") {
      if (traceFehler) throw traceFehler;
      const kat = args?.kategorie as string | undefined;
      const nurFehler = Boolean(args?.nurFehler);
      const eintraege = aktuellesTrace.eintraege.filter(
        (e) => (!kat || e.kategorie === kat) && (!nurFehler || e.status === "fehler"),
      );
      return { statistik: aktuellesTrace.statistik, eintraege };
    }
    if (cmd === "inspektor_trace_leeren") {
      aktuellesTrace = {
        statistik: { kapazitaet: 500, eintraege: 0, gesamt: 0, verworfen: 0, fehler: 0 },
        eintraege: [],
      };
      return undefined;
    }
    if (cmd === "inspektor_db_speicher") {
      if (dbFehler) throw dbFehler;
      return DB_BERICHT;
    }
    if (cmd === "inspektor_feedback_paket") {
      return PAKET;
    }
    throw `unbekannter Befehl ${cmd}`;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function spuelen() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe("InspektorPanel", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    aufrufe.length = 0;
    traceFehler = null;
    dbFehler = null;
    aktuellesTrace = TRACE;
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("formatiert Bytes lesbar", () => {
    expect(formatiereBytes(0)).toBe("0 B");
    expect(formatiereBytes(512)).toBe("512 B");
    expect(formatiereBytes(2048)).toBe("2,0 KB");
    expect(formatiereBytes(2 * 1024 * 1024)).toBe("2,0 MB");
  });

  it("zeigt Live-Trace, Filter mit Zählern, Ringpuffer-Statistik und Leeren", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    expect(ziel.textContent).toContain("fenster_farbe");
    expect(ziel.textContent).toContain("Gesendet");
    expect(ziel.textContent).toContain("heute_laden");
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).toContain("timeout");
    expect(ziel.textContent).toContain("50 verworfen");

    const alleKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-alle"]')!;
    const ipcKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-ipc"]')!;
    const llmKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-llm"]')!;
    const dbKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-db"]')!;
    const nurFehlerKnopf = ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-fehler"]')!;

    expect(alleKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(alleKnopf.textContent).toBe("Alle3");
    expect(ipcKnopf.textContent).toBe("IPC1");
    expect(llmKnopf.textContent).toBe("LLM1");
    expect(dbKnopf.textContent).toBe("DB1");
    expect(nurFehlerKnopf.getAttribute("aria-pressed")).toBe("false");
    expect(nurFehlerKnopf.textContent).toBe("Nur Fehler1");

    await act(async () => {
      nurFehlerKnopf.click();
    });
    expect(nurFehlerKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(alleKnopf.textContent).toBe("Alle1");
    expect(ipcKnopf.textContent).toBe("IPC0");
    expect(llmKnopf.textContent).toBe("LLM1");
    expect(dbKnopf.textContent).toBe("DB0");
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).not.toContain("heute_laden");
    expect(ziel.textContent).not.toContain("fenster_farbe");

    await act(async () => {
      nurFehlerKnopf.click();
    });
    expect(nurFehlerKnopf.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      llmKnopf.click();
    });
    expect(llmKnopf.getAttribute("aria-pressed")).toBe("true");
    expect(alleKnopf.getAttribute("aria-pressed")).toBe("false");
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).not.toContain("heute_laden");

    const leerenKnopf = Array.from(ziel.querySelectorAll("button")).find((b) => b.textContent === "Leeren");
    await act(async () => {
      leerenKnopf!.click();
      await spuelen();
    });
    expect(aufrufe.some((a) => a.cmd === "inspektor_trace_leeren")).toBe(true);
    expect(ziel.textContent).toContain("Noch keine Trace-Einträge");
    expect(ziel.querySelector('[data-testid="inspektor-filter"]')).toBeNull();
  });

  it("filtert Live-Trace per Suche über Ereignis, Fehlercode und Status und kombiniert mit Filter-Pills", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const suche = ziel.querySelector<HTMLInputElement>('[data-testid="inspektor-suche"]')!;
    const setSuche = (wert: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(suche, wert);
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    };

    // Case-insensitive match on ereignis
    await act(async () => setSuche("HEUTE"));
    expect(ziel.textContent).toContain("heute_laden");
    expect(ziel.textContent).not.toContain("tutor_frage");
    expect(ziel.querySelector('[data-testid="inspektor-filter-alle"]')?.textContent).toBe("Alle1");
    expect(ziel.querySelector('[data-testid="inspektor-filter-db"]')?.textContent).toBe("DB1");
    expect(ziel.querySelector('[data-testid="inspektor-filter-llm"]')?.textContent).toBe("LLM0");

    // Combine search with non-matching category -> empty state with reset button
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-llm"]')!.click();
    });
    const leer = ziel.querySelector('[data-testid="inspektor-filter-leer"]');
    expect(leer?.textContent).toContain("Keine Einträge für „HEUTE“ unter „LLM“.");

    // Reset clears both search and category filter and returns focus to search input
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-reset"]')!.click();
    });
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(ziel.querySelector('[data-testid="inspektor-filter-alle"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(ziel.textContent).toContain("heute_laden");
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).toContain("fenster_farbe");

    // Case-insensitive match on fehlercode
    await act(async () => setSuche("TIMEOUT"));
    expect(ziel.textContent).toContain("tutor_frage");
    expect(ziel.textContent).not.toContain("heute_laden");

    // Case-insensitive match on status label
    await act(async () => setSuche("gesendet"));
    expect(ziel.textContent).toContain("fenster_farbe");
    expect(ziel.textContent).not.toContain("tutor_frage");
  });

  it("findet Umlaute und ß in jeder Schreibweise", async () => {
    const ereignisse = ["uebung_laden", "Größe_messen", "aktuell_lesen"];
    aktuellesTrace = {
      statistik: TRACE.statistik,
      eintraege: ereignisse.map((ereignis, i) => ({ ...TRACE.eintraege[1], seq: i, ereignis })),
    };
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const suche = ziel.querySelector<HTMLInputElement>('[data-testid="inspektor-suche"]')!;
    const treffer = async (text: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(suche, text);
        suche.dispatchEvent(new Event("input", { bubbles: true }));
      });
      return ereignisse.filter((e) => ziel.textContent!.includes(e));
    };

    for (const text of ["Übung", "ubung", "uebung"]) expect(await treffer(text), text).toEqual([ereignisse[0]]);
    for (const text of ["größe", "grosse", "groesse"]) expect(await treffer(text), text).toEqual([ereignisse[1]]);
    expect(await treffer("aktuell")).toEqual([ereignisse[2]]);
    expect(await treffer("   ")).toEqual(ereignisse);
  });

  it("leert die Suche per ×-Knopf mit Fokus-Rückgabe und per Esc mit stopPropagation", async () => {
    const parentKeyDown = vi.fn();

    await act(async () => {
      root.render(
        <div onKeyDown={parentKeyDown}>
          <InspektorPanel />
        </div>,
      );
      await spuelen();
    });
    const suche = ziel.querySelector<HTMLInputElement>('[data-testid="inspektor-suche"]')!;
    const setSuche = (wert: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(suche, wert);
      suche.dispatchEvent(new Event("input", { bubbles: true }));
    };

    expect(ziel.querySelector('[data-testid="inspektor-suche-leeren"]')).toBeNull();

    // Fill search and clear via × button -> focus returns to input
    await act(async () => setSuche("timeout"));
    const leerenBtn = ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-suche-leeren"]')!;
    expect(leerenBtn).not.toBeNull();
    await act(async () => {
      leerenBtn.click();
    });
    expect(suche.value).toBe("");
    expect(document.activeElement).toBe(suche);
    expect(ziel.querySelector('[data-testid="inspektor-suche-leeren"]')).toBeNull();

    // Fill search and press Escape -> clears search and stops propagation
    await act(async () => setSuche("heute"));
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(suche.value).toBe("");
    expect(parentKeyDown).not.toHaveBeenCalled();

    // Escape on empty search propagates normally
    await act(async () => {
      suche.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(parentKeyDown).toHaveBeenCalledTimes(1);
  });

  it("zeigt Leer-Zustand bei Filter ohne Treffer und blendet Filterleiste bei leerem Trace aus", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });

    // DB + Nur Fehler has 0 entries -> empty state with reset
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-db"]')!.click();
      ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-fehler"]')!.click();
    });
    expect(ziel.querySelector('[data-testid="inspektor-filter-leer"]')?.textContent).toContain(
      "Keine Einträge unter „DB (Nur Fehler)“.",
    );
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="inspektor-filter-reset"]')!.click();
    });
    expect(ziel.querySelector('[data-testid="inspektor-filter-leer"]')).toBeNull();
    expect(ziel.textContent).toContain("heute_laden");

    // Completely empty trace snapshot -> no filter bar rendered
    aktuellesTrace = {
      statistik: { kapazitaet: 500, eintraege: 0, gesamt: 0, verworfen: 0, fehler: 0 },
      eintraege: [],
    };
    const aktualisieren = Array.from(ziel.querySelectorAll("button")).find((b) => b.textContent === "Aktualisieren")!;
    await act(async () => {
      aktualisieren.click();
      await spuelen();
    });
    expect(ziel.querySelector('[data-testid="inspektor-filter"]')).toBeNull();
    expect(ziel.textContent).toContain("Noch keine Trace-Einträge.");
  });

  it("zeigt Fehlerzustand im Live-Trace", async () => {
    traceFehler = "Trace nicht lesbar";
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    expect(ziel.querySelector('[role="alert"]')?.textContent).toContain("Trace nicht lesbar");
  });

  it("zeigt Read-only DB-/Speicher-Metriken im zweiten Tab", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const dbTab = Array.from(ziel.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) =>
      b.textContent?.includes("DB/Speicher"),
    );
    await act(async () => {
      dbTab!.click();
      await spuelen();
    });
    expect(ziel.textContent).toContain("Schreibgeschützt");
    expect(ziel.textContent).toContain("Schema 4");
    expect(ziel.textContent).toContain("knoten");
    expect(ziel.textContent).toContain("reviews");
    expect(ziel.textContent).toContain(".lern/pdf-text");
  });

  it("erzeugt und kopiert das anonymisierte 1-Klick-Feedback-Paket", async () => {
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const paketTab = Array.from(ziel.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) =>
      b.textContent?.includes("1-Klick-Paket"),
    );
    await act(async () => {
      paketTab!.click();
      await spuelen();
    });
    const knopf = ziel.querySelector<HTMLButtonElement>("button.primaer");
    expect(knopf?.textContent).toContain("Paket erzeugen");
    await act(async () => {
      knopf!.click();
      await spuelen();
    });
    expect(aufrufe.some((a) => a.cmd === "inspektor_feedback_paket")).toBe(true);
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(ziel.querySelector("pre")?.textContent).toContain('"redaktion_aktiv": true');
    expect(ziel.querySelector("pre")?.textContent).toContain('"app_version": "0.8.61"');
  });

  it("meldet das fertige Paket auch, wenn nur das Kopieren scheitert", async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error("gesperrt"));
    await act(async () => {
      root.render(<InspektorPanel />);
      await spuelen();
    });
    const paketTab = Array.from(ziel.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find((b) =>
      b.textContent?.includes("1-Klick-Paket"),
    );
    await act(async () => {
      paketTab!.click();
      await spuelen();
    });
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>("button.primaer")!.click();
      await spuelen();
    });
    expect(ziel.querySelector('[role="alert"]')).toBeNull();
    expect(ziel.querySelector('[role="status"]')?.textContent).toContain("Kopieren ging nicht");
    expect(ziel.querySelector("pre")?.textContent).toContain('"redaktion_aktiv": true');
  });
});
