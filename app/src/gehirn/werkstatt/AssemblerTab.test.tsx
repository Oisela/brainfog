// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  Channel: class {
    onmessage: ((v: unknown) => void) | null = null;
  },
}));

import { AssemblerTab } from "./AssemblerTab";
import {
  assembleCortexBriefing,
  FAECHER_THEMEN,
  INITIAL_BAUSTEINE,
  VORLAGEN_KATALOG,
  type AssemblerAuftrag,
} from "./daten";
import { ladeAssemblerVaultDaten } from "./assemblerVault";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  invokeMock.mockReset();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

const flushe = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

const setzeInput = async (el: HTMLInputElement | HTMLSelectElement, wert: string) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  await act(async () => {
    setter.call(el, wert);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

const mockStandardVault = (abHandler?: (anfrage: Record<string, unknown>) => unknown) => {
  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    if (cmd === "faecher_uebersicht") {
      return {
        faecher: [
          {
            id: "fach-qm",
            titel: "Quantenmechanik",
            kurz: "QM",
            datum: "2026-07-15",
            termin: "2026-07-15",
            tage_bis: 42,
            themen: [
              { id: "t1", titel: "Hilbertraum & Operatoren", kapitel: 1, kapitel_titel: "Grundlagen", nr: "1.1", verteilung: { offen: 0, c: 0, h: 1, a: 0 }, stufe: "H" },
              { id: "t2", titel: "Fock-Zustände & Harmonischer Oszillator", kapitel: 2, kapitel_titel: "Oszillator", nr: "2.1", verteilung: { offen: 1, c: 0, h: 0, a: 0 }, stufe: null },
            ],
            angaben: { prof: "Prof. Sommer", hilfsmittel: null, termine: [], taschenrechner: false, form: null },
          },
          {
            id: "fach-ed",
            titel: "Elektrodynamik",
            kurz: "ED",
            datum: null,
            tage_bis: null,
            themen: [
              { id: "t3", titel: "Maxwell-Gleichungen", kapitel: 1, kapitel_titel: null, nr: "1", verteilung: { offen: 0, c: 0, h: 0, a: 1 }, stufe: "A" },
            ],
          },
        ],
        kaputt: [],
      };
    }
    if (cmd === "dateien_vaults") {
      return [{ id: "v1", name: "Studium", pfad: "/vault/studium" }];
    }
    if (cmd === "dateien_baum") {
      return {
        dateien: [
          { kennung: "pdf-qm-1", pfad: "Quantenmechanik/QM-Skript-2026.pdf", art: "skript", cortex: "Quantenmechanik", herkunft: null, da: true },
          { kennung: "pdf-qm-2", pfad: "Quantenmechanik/Fock-Uebung.pdf", art: "blatt", cortex: "Quantenmechanik", herkunft: null, da: true },
          { kennung: "pdf-ana-1", pfad: "Analysis IV/Kurvenintegrale-Skript.pdf", art: "skript", cortex: "Analysis IV", herkunft: null, da: true },
        ],
        ordner: ["Quantenmechanik", "Analysis IV"],
        cortex: ["Quantenmechanik", "Analysis IV"],
        verschieben: [],
      };
    }
    if (cmd === "lernmittel_liste") {
      if (args?.fachId === "fach-qm") {
        return [{ datei: "lm-qm", titel: "Formelsammlung-QM.pdf", art: "datei", entscheidung: "nachschlagen", text: null }];
      }
      return [];
    }
    if (cmd === "tutor_frei_wahl") {
      return {
        modelle: [
          { verbindung: "claude-abo", modell: "claude-opus-4-6", name: "Claude Opus 4.6 · Claude-Abo" },
          { verbindung: "claude-abo", modell: "claude-sonnet-4-6", name: "Claude Sonnet 4.6 · Claude-Abo" },
          { verbindung: "google-api", modell: "gemini-2.5-pro", name: "Gemini 2.5 Pro · Google API" },
        ],
        gewaehlt: { verbindung: "claude-abo", modell: "claude-sonnet-4-6", name: "Claude Sonnet 4.6 · Claude-Abo" },
        vorbereiten: { verbindung: "claude-abo", modell: "claude-opus-4-6", name: "Claude Opus 4.6 · Claude-Abo" },
        aufwand: "mittel",
        vorbereiten_aufwand: "hoch",
        aufwaende: ["niedrig", "mittel", "hoch"],
      };
    }
    if (cmd === "ab_varianten_erzeugen") {
      if (abHandler) return abHandler((args?.anfrage ?? {}) as Record<string, unknown>);
      return {
        variante_a: {
          titel: "Hilbertraum: Skalarprodukt & Basis",
          html: "<div data-testid='live-kachel-a'>Hilbertraum-Visualisierung</div>",
          merkmale: ["Orthonormalbasis direkt beschriftet", "Live-Projektionsregler"],
          kommentar: "Fokussierte Kern-Kachel für das gewünschte Thema.",
        },
        variante_b: {
          titel: "Hilbertraum: Aktiv-Check",
          html: "<div data-testid='live-kachel-b'>Aktiv-Check</div>",
          merkmale: ["Grenzfall-Abfrage", "Direktes Feedback"],
          kommentar: "Ergänzende aktive Kontrollkachel.",
        },
        modell: "claude-opus-4-6",
        kosten_usd: 0.012,
      };
    }
    throw new Error(`Unbekannter Befehl: ${cmd}`);
  });
};

describe("Live-Assembler mit Vault-Cortexen, freiem Thema, Skripten & Minitest (LA1831)", () => {
  it("lädt alle echten Cortexe & Fächer inkl. Skripten aus dem Vault und fällt bei leerem Vault sauber auf Demo zurück", async () => {
    mockStandardVault();
    const geladen = await ladeAssemblerVaultDaten();
    expect(geladen.quelle).toBe("vault");
    // 2 Fächer aus faecher_uebersicht (Quantenmechanik, Elektrodynamik) + 1 zusätzlicher Datei-Cortex (Analysis IV)
    expect(geladen.cortexe.map((c) => c.fachName)).toEqual([
      "QM · Quantenmechanik",
      "ED · Elektrodynamik",
      "Analysis IV",
    ]);
    const qmId = geladen.cortexe[0].id;
    expect(geladen.skripteJeCortex[qmId].map((s) => s.name)).toEqual([
      "QM-Skript-2026.pdf",
      "Fock-Uebung.pdf",
      "Formelsammlung-QM.pdf",
    ]);
    const anaId = geladen.cortexe[2].id;
    expect(geladen.skripteJeCortex[anaId].map((s) => s.name)).toEqual(["Kurvenintegrale-Skript.pdf"]);

    // Leerer Vault → sauberer Fallback auf Demo-Themen
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "faecher_uebersicht") return { faecher: [], kaputt: [] };
      if (cmd === "dateien_vaults") return [];
      throw new Error("leer");
    });
    const fallback = await ladeAssemblerVaultDaten();
    expect(fallback.quelle).toBe("demo");
    expect(fallback.cortexe).toHaveLength(FAECHER_THEMEN.length);
  });

  it("berücksichtigt freies Wunsch-Thema, Redemenge und gewähltes Skriptum im assembleCortexBriefing", () => {
    const briefing = assembleCortexBriefing(
      {
        themaId: "qm-potentialtopf",
        freiesThema: "Fock-Zustände",
        modus: "uebung",
        modell: "claude-opus",
        redemenge: "ausfuehrlich",
        skriptumDatei: "Quantenmechanik/QM-Skript-2026.pdf",
        wunsch: "Leite Auf- und Absteigeroperatoren mit Matrix-Darstellung her",
      },
      INITIAL_BAUSTEINE,
      VORLAGEN_KATALOG,
      FAECHER_THEMEN,
    );
    expect(briefing.thema.titel).toBe("Fock-Zustände");
    expect(briefing.thema.hauptskript).toBe("Quantenmechanik/QM-Skript-2026.pdf");
    expect(briefing.skriptGrenze).toContain("Quantenmechanik/QM-Skript-2026.pdf");
    expect(briefing.top3.some((t) => t.vorlage.key === "matrix-abbildung" || t.vorlage.key === "herleitung-fluss")).toBe(true);
  });

  it("übergibt Fach, freies Thema, Modus, Modell (Opus), Redemenge & Skriptum an den Live-Minitest und rendert die erzeugten Kacheln", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    let aufgenommeneAnfrage: Record<string, unknown> | null = null;
    let resolveMinitest!: (val: unknown) => void;
    mockStandardVault((anfrage) => {
      aufgenommeneAnfrage = anfrage;
      return new Promise((res) => {
        resolveMinitest = res;
      });
    });

    let aktuellerAuftrag: AssemblerAuftrag = {
      themaId: FAECHER_THEMEN[0].id,
      modus: "lektion",
      modell: "claude-sonnet",
      wunsch: "",
      tiefe: "auto",
      skriptum: "auto",
      redemenge: "normal",
    };

    const renderTab = async () => {
      await act(async () => {
        root.render(
          <AssemblerTab
            auftrag={aktuellerAuftrag}
            onAuftrag={(neu) => {
              aktuellerAuftrag = neu;
              void renderTab();
            }}
            bausteine={INITIAL_BAUSTEINE}
            katalog={VORLAGEN_KATALOG}
            themen={FAECHER_THEMEN}
          />,
        );
      });
    };

    await renderTab();
    await flushe();

    // Alle 3 echten Vault-Cortexe sind im Dropdown wählbar
    const cortexSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Cortex / Fach"]')!;
    expect(cortexSelect).toBeTruthy();
    const optionTexte = Array.from(cortexSelect.options).map((o) => o.textContent);
    expect(optionTexte).toContain("QM · Quantenmechanik");
    expect(optionTexte).toContain("ED · Elektrodynamik");
    expect(optionTexte).toContain("Analysis IV");
    expect(host.textContent).toContain("Vault · 3 Cortexe");

    // Quantenmechanik wählen → zugehörige Skripte erscheinen
    const qmOption = Array.from(cortexSelect.options).find((o) => o.textContent?.includes("Quantenmechanik"))!;
    await setzeInput(cortexSelect, qmOption.value);

    const skriptSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Eigenes Skriptum"]')!;
    const skriptTexte = Array.from(skriptSelect.options).map((o) => o.textContent);
    expect(skriptTexte.some((t) => t?.includes("QM-Skript-2026.pdf"))).toBe(true);
    expect(skriptTexte.some((t) => t?.includes("Formelsammlung-QM.pdf"))).toBe(true);
    await setzeInput(skriptSelect, "Quantenmechanik/QM-Skript-2026.pdf");

    // Freies Wunsch-Thema, Erklärwunsch, Modus (Übung), Modell (Opus), Redemenge (Ausführlich) setzen
    const themaInput = host.querySelector<HTMLInputElement>('input[aria-label="Freies Wunsch-Thema"]')!;
    await setzeInput(themaInput, "Hilbertraum");

    const wunschInput = host.querySelector<HTMLInputElement>('input[aria-label="Erklärwunsch"]')!;
    await setzeInput(wunschInput, "Skalarprodukt, Vollständigkeit und Projektion auf Eigenbasis");

    const modusSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Modus"]')!;
    await setzeInput(modusSelect, "uebung");

    const modellSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Modell"]')!;
    const opusOpt = Array.from(modellSelect.options).find((o) => o.textContent?.includes("Claude Opus"))!;
    expect(opusOpt).toBeTruthy();
    await setzeInput(modellSelect, opusOpt.value);

    const redeSelect = host.querySelector<HTMLSelectElement>('select[aria-label="Redemenge"]')!;
    await setzeInput(redeSelect, "ausfuehrlich");

    // Minitest starten → Ladezustand sichtbar & vollständige Parameter übergeben
    const startBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Minitest starten/.test(b.textContent ?? ""),
    )!;
    expect(startBtn).toBeTruthy();
    await act(async () => {
      startBtn.click();
    });

    expect(host.querySelector('[role="status"]')?.textContent).toContain("Hilbertraum");
    expect(startBtn.disabled).toBe(true);
    expect(aufgenommeneAnfrage).toBeTruthy();
    expect(aufgenommeneAnfrage!.modus).toBe("minitest");
    expect(aufgenommeneAnfrage!.modell).toBe("claude-opus-4-6");
    expect(String(aufgenommeneAnfrage!.titel)).toContain("Hilbertraum");
    expect(String(aufgenommeneAnfrage!.aufgabe)).toContain("Quantenmechanik");
    expect(String(aufgenommeneAnfrage!.aufgabe)).toContain("Hilbertraum");
    expect(String(aufgenommeneAnfrage!.aufgabe)).toContain("Übung");
    expect(String(aufgenommeneAnfrage!.aufgabe)).toContain("Ausführlich");
    expect(String(aufgenommeneAnfrage!.aufgabe)).toContain("QM-Skript-2026.pdf");

    // Live-Antwort eintrifft → beide Kacheln werden im echten Kachel-Iframe-Renderer angezeigt
    await act(async () => {
      resolveMinitest({
        variante_a: {
          titel: "Hilbertraum: Projektion auf Orthonormalbasis",
          html: "<div>Hilbertraum A</div>",
          merkmale: ["Orthonormalbasis beschriftet"],
          kommentar: "Standard-Kachel mit Projektions-Regler.",
        },
        variante_b: {
          titel: "Hilbertraum: Fehler-Check Parseval",
          html: "<div>Hilbertraum B</div>",
          merkmale: ["Aktive Kontrollfrage"],
          kommentar: "Übungskachel zur Selbstprüfung.",
        },
        modell: "claude-opus-4-6",
        kosten_usd: 0.014,
      });
      await Promise.resolve();
    });

    const iframes = host.querySelectorAll<HTMLIFrameElement>('iframe[sandbox="allow-scripts"]');
    expect(iframes).toHaveLength(2);
    expect(iframes[0].getAttribute("srcdoc")).toBeNull();
    expect(iframes[1].getAttribute("srcdoc")).toBeNull();
    expect(iframes[0].getAttribute("src")).toMatch(/\/applet\/kachel\.html$/);
    expect(iframes[1].getAttribute("src")).toMatch(/\/applet\/kachel\.html$/);

    const gesendetA: unknown[] = [];
    const gesendetB: unknown[] = [];
    const winA = { postMessage: (m: unknown) => gesendetA.push(m) } as unknown as Window;
    const winB = { postMessage: (m: unknown) => gesendetB.push(m) } as unknown as Window;
    Object.defineProperty(iframes[0], "contentWindow", { value: winA, configurable: true });
    Object.defineProperty(iframes[1], "contentWindow", { value: winB, configurable: true });
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: winA, origin: "null", data: { typ: "kachel-bereit" } }));
      window.dispatchEvent(new MessageEvent("message", { source: winB, origin: "null", data: { typ: "kachel-bereit" } }));
    });
    expect(JSON.stringify(gesendetA)).toContain("Hilbertraum A");
    expect(JSON.stringify(gesendetB)).toContain("Hilbertraum B");
    expect(host.textContent).toContain("Hilbertraum: Projektion auf Orthonormalbasis");
    expect(host.textContent).toContain("Hilbertraum: Fehler-Check Parseval");
    expect(host.textContent).toContain("claude-opus-4-6");
  });

  it("zeigt bei Minitest-Fehler einen klaren Fehlerzustand und bietet die lokale echte Kachel-Vorschau an", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    mockStandardVault(() => Promise.reject(new Error("Kein API-Schlüssel hinterlegt")));

    let aktuellerAuftrag: AssemblerAuftrag = {
      themaId: FAECHER_THEMEN[0].id,
      freiesThema: "Kurvenintegrale",
      modus: "lektion",
      modell: "claude-sonnet",
      wunsch: "Konturintegral Polstelle komplexe Ebene Residuensatz",
      redemenge: "knapp",
    };

    const renderTab = async () => {
      await act(async () => {
        root.render(
          <AssemblerTab
            auftrag={aktuellerAuftrag}
            onAuftrag={(neu) => {
              aktuellerAuftrag = neu;
              void renderTab();
            }}
            bausteine={INITIAL_BAUSTEINE}
            katalog={VORLAGEN_KATALOG}
            themen={FAECHER_THEMEN}
          />,
        );
      });
    };

    await renderTab();
    await flushe();

    const startBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Minitest starten/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      startBtn.click();
    });
    await flushe();

    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Kein API-Schlüssel hinterlegt");

    // Ausweg: lokale echte Kachel-Vorschau rendern
    const lokalBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Lokale Kachel-Vorschau/.test(b.textContent ?? ""),
    )!;
    expect(lokalBtn).toBeTruthy();
    await act(async () => {
      lokalBtn.click();
    });

    const buehne = host.querySelector('[data-testid="assembler-minitest-ergebnis"]')!;
    expect(buehne).toBeTruthy();
    expect(buehne.querySelector(".cw-echte-kachel")).toBeTruthy();
    expect(buehne.querySelector(".cw-svg")).toBeNull();
  });

  it("rendert im Browser-Dev-Modus (ohne Tauri-Backend) beim Minitest direkt echte interaktive Kacheln", async () => {
    invokeMock.mockRejectedValue(new Error("kein Tauri"));

    let aktuellerAuftrag: AssemblerAuftrag = {
      themaId: FAECHER_THEMEN[1].id,
      freiesThema: "Kurvenintegrale",
      modus: "lektion",
      modell: "claude-opus",
      wunsch: "Konturintegral in der komplexen Ebene mit Polstellen",
      redemenge: "normal",
    };

    const renderTab = async () => {
      await act(async () => {
        root.render(
          <AssemblerTab
            auftrag={aktuellerAuftrag}
            onAuftrag={(neu) => {
              aktuellerAuftrag = neu;
              void renderTab();
            }}
            bausteine={INITIAL_BAUSTEINE}
            katalog={VORLAGEN_KATALOG}
            themen={FAECHER_THEMEN}
          />,
        );
      });
    };

    await renderTab();
    await flushe();

    expect(host.textContent).toContain("Demo-Fallback");
    const startBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Minitest starten/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      startBtn.click();
    });

    const buehne = host.querySelector('[data-testid="assembler-minitest-ergebnis"]')!;
    expect(buehne).toBeTruthy();
    expect(buehne.querySelectorAll(".cw-echte-kachel").length).toBeGreaterThanOrEqual(1);
    expect(buehne.querySelector(".cw-svg")).toBeNull();
  });

  it("rendert 3d-feld Canvas-Kachel im Live-Minitest CSP-sicher über /applet/kachel.html", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const kachel3dHtml = `<style>.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}canvas{width:100%;height:100%}</style>
<div class="grid">
  <canvas id="bloch"></canvas>
  <div><label>θ Polarwinkel <input id="th" type="range" value="60"></label><label>φ Azimut <input id="ph" type="range" value="45"></label></div>
</div>
<script>
  const c = document.getElementById("bloch");
  const ctx = c.getContext("2d");
  function zeichne() {
    if (!ctx || c.width === 0 || c.height === 0) return;
    ctx.beginPath();
    ctx.moveTo(10, c.height / 2);
    ctx.lineTo(c.width - 10, c.height / 2);
    ctx.stroke();
  }
  window.addEventListener("resize", zeichne);
  zeichne()
</script>`;

    mockStandardVault(() => ({
      variante_a: {
        titel: "Hilbertraum: 3D-Bloch-Vektor",
        html: kachel3dHtml,
        merkmale: ["2D-Canvas 3D-Projektion", "θ/φ Regler"],
        kommentar: "Direkte Achsen + Zustandsvektor.",
      },
      variante_b: {
        titel: "Hilbertraum: Projektion",
        html: "<div>Statische Vergleichskachel</div>",
        merkmale: ["Kompakt"],
        kommentar: "Vergleich",
      },
      modell: "claude-sonnet-4-6",
      kosten_usd: 0.01,
    }));

    let aktuellerAuftrag: AssemblerAuftrag = {
      themaId: FAECHER_THEMEN[0].id,
      freiesThema: "Hilbertraum",
      modus: "lektion",
      modell: "claude-sonnet",
      wunsch: "3D-Raum Bloch Vektor mit θ Polarwinkel und φ Azimut",
      redemenge: "normal",
    };

    const renderTab = async () => {
      await act(async () => {
        root.render(
          <AssemblerTab
            auftrag={aktuellerAuftrag}
            onAuftrag={(neu) => {
              aktuellerAuftrag = neu;
              void renderTab();
            }}
            bausteine={INITIAL_BAUSTEINE}
            katalog={VORLAGEN_KATALOG}
            themen={FAECHER_THEMEN}
          />,
        );
      });
    };

    await renderTab();
    await flushe();

    const startBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Minitest starten/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      startBtn.click();
    });
    await flushe();

    const iframes = host.querySelectorAll<HTMLIFrameElement>('iframe[sandbox="allow-scripts"]');
    expect(iframes).toHaveLength(2);
    expect(iframes[0].getAttribute("src")).toMatch(/\/applet\/kachel\.html$/);
    expect(iframes[0].getAttribute("srcdoc")).toBeNull();

    const gesendetA: unknown[] = [];
    const winA = { postMessage: (m: unknown) => gesendetA.push(m) } as unknown as Window;
    Object.defineProperty(iframes[0], "contentWindow", { value: winA, configurable: true });
    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: winA, origin: "null", data: { typ: "kachel-bereit" } }));
    });
    const nachricht = gesendetA.find((m) => (m as { typ?: string })?.typ === "kachel-html") as
      | { html?: string }
      | undefined;
    expect(nachricht?.html).toContain('id="bloch"');
    expect(nachricht?.html).toContain("θ Polarwinkel");
    expect(nachricht?.html).toContain("<script>");
  });

  it("fragt vor dem Live-Minitest den Decision-Router ab und übernimmt dessen Vorwahl (außer neutral)", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    let aufgenommeneAnfrage: Record<string, unknown> | undefined;
    const routerAufrufe: string[] = [];
    mockStandardVault((anfrage) => {
      aufgenommeneAnfrage = anfrage;
      return {
        variante_a: {
          titel: "Matrix A",
          html: "<div>Matrix A</div>",
          merkmale: [],
          kommentar: "",
        },
        variante_b: {
          titel: "Matrix B",
          html: "<div>Matrix B</div>",
          merkmale: [],
          kommentar: "",
        },
        modell: "claude-opus-4-6",
        kosten_usd: 0.01,
      };
    });
    const basisImpl = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "decision_router_waehlen") {
        routerAufrufe.push(String(args?.anfrage ?? ""));
        return {
          vorlage: "matrix-abbildung",
          konfidenz: 0.94,
          ms: 85,
          quelle: "decision",
        };
      }
      return basisImpl(cmd, args);
    });

    let aktuellerAuftrag: AssemblerAuftrag = {
      themaId: "fach-qm",
      freiesThema: "Spiegelabbildung als orthogonale Matrix",
      modus: "uebung",
      modell: "claude-opus",
      wunsch: "",
      redemenge: "normal",
    };

    const renderTab = async () => {
      await act(async () => {
        root.render(
          <AssemblerTab
            auftrag={aktuellerAuftrag}
            onAuftrag={(neu) => {
              aktuellerAuftrag = neu;
              void renderTab();
            }}
            bausteine={INITIAL_BAUSTEINE}
            katalog={VORLAGEN_KATALOG}
            themen={FAECHER_THEMEN}
          />,
        );
      });
    };

    await renderTab();
    await flushe();

    const startBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Minitest starten/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      startBtn.click();
    });
    await flushe();

    expect(routerAufrufe).toHaveLength(1);
    expect(routerAufrufe[0]).toContain("Spiegelabbildung");
    expect(aufgenommeneAnfrage).toBeTruthy();
    expect(aufgenommeneAnfrage!["vorlage_key"]).toBe("matrix-abbildung");
  });

  it("ignoriert Decision-Router-Treffer unterhalb der Konfidenz-Schwelle 0.70", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    let aufgenommeneAnfrage: Record<string, unknown> | undefined;
    mockStandardVault((anfrage) => {
      aufgenommeneAnfrage = anfrage;
      return {
        variante_a: {
          titel: "A",
          html: "<div>A</div>",
          merkmale: [],
          kommentar: "",
        },
        variante_b: {
          titel: "B",
          html: "<div>B</div>",
          merkmale: [],
          kommentar: "",
        },
        modell: "claude-opus-4-6",
        kosten_usd: 0.01,
      };
    });
    const basisImpl = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "decision_router_waehlen") {
        return {
          vorlage: "herleitung-fluss",
          konfidenz: 0.66,
          ms: 0,
          quelle: "heuristik",
        };
      }
      return basisImpl(cmd, args);
    });

    const auftrag: AssemblerAuftrag = {
      themaId: "fach-qm",
      freiesThema: "Sammellinse Brennpunkt Strahlengang",
      modus: "uebung",
      modell: "claude-opus",
      wunsch: "",
      redemenge: "normal",
    };

    await act(async () => {
      root.render(
        <AssemblerTab
          auftrag={auftrag}
          onAuftrag={() => {}}
          bausteine={INITIAL_BAUSTEINE}
          katalog={VORLAGEN_KATALOG}
          themen={FAECHER_THEMEN}
        />,
      );
    });
    await flushe();

    const startBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      /Minitest starten/.test(b.textContent ?? ""),
    )!;
    await act(async () => {
      startBtn.click();
    });
    await flushe();

    expect(aufgenommeneAnfrage).toBeTruthy();
    expect(aufgenommeneAnfrage!["vorlage_key"]).not.toBe("herleitung-fluss");
  });
});
