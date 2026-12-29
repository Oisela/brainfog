// @vitest-environment happy-dom
// The prepared lesson in the app (0.8.9, H5): the probe of each tile the tutor builds, the honest
// bar and its start button, and playing the Drehbuch with no model (test points 2, 3, 5, 6).
import { act, forwardRef, useEffect, useImperativeHandle, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { Bruecke } from "../../applet/bruecke";
import { AppletRahmen, type AppletHandle } from "../../applet/AppletRahmen";
import type { AppletQuelle } from "../../applet/rahmen";
import { sichtbaresApplet } from "../../buehne/live";
import { abKachel, abspiel, befehleFuer, ladeAbspiel, lektionFenster, nachspielen, plan, planWeiter } from "../lektion";
import { tutorBrett } from "../seite";
import { chat } from "../chat";
import { lesezeit } from "../block";
import { tempo } from "../tempo";
import { LektionFenster } from "../LektionFenster";
import { oeffneBrett } from "../../tutor/Hineinspringen";
import { ProbeLaeufer, TafelKarte } from "./Erklaer";
import type { ErklaerAbschnitt } from "../../../../typen/ErklaerAbschnitt";
import type { ErklaerDrehbuchSchritt } from "../../../../typen/ErklaerDrehbuchSchritt";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (p: string) => p,
  Channel: class {
    onmessage?: (m: unknown) => void;
  },
}));

// The frame runs no scripts in happy-dom: a stand-in tile answers the probe as erklaer.js does.
const gesendet: Record<string, unknown>[] = [];
let letzteNachricht: ((n: unknown) => void) | undefined;
let echterRahmen = false;
vi.mock("../../applet/AppletRahmen", async (importOriginal) => {
  const echt = await importOriginal<typeof import("../../applet/AppletRahmen")>();
  const MockRahmen = forwardRef<AppletHandle, { applet: { geruest?: boolean }; onBereit?: () => void; onNachricht?: (n: unknown) => void }>(function Rahmen({ applet, onBereit, onNachricht }, ref) {
    letzteNachricht = onNachricht;
    const ziel = {
      postMessage: (n: Record<string, unknown>) => {
        gesendet.push({ ...n, geruest: applet.geruest });
        if (n.typ !== "probe") return;
        const sag = (d: object) => b.annehmen(ziel, { protokoll: 1, ...d });
        sag({ typ: "probe", nr: n.nr, schritt: 1, befunde: [], teile: ["linie"] });
        sag({ typ: "probe", nr: n.nr, schritt: 2, befunde: [], teile: ["linie", "zylinder"] });
        sag({ typ: "probe_ende", nr: n.nr, schritte: 2, teile: ["linie", "zylinder"], regler: ["lambda"], bereiche: [{ name: "lambda", von: 0, bis: 3 }] });
      },
    };
    const b = new Bruecke(ziel);
    useImperativeHandle(ref, () => ({ bruecke: () => b }), [b]);
    useEffect(() => onBereit?.(), []);
    return <div className="rahmen" />;
  });
  return {
    ...echt,
    AppletRahmen: forwardRef<AppletHandle, ComponentProps<typeof echt.AppletRahmen>>(function AppletRahmenSchalter(props, ref) {
      return echterRahmen ? (
        <echt.AppletRahmen {...props} ref={ref} />
      ) : (
        <MockRahmen applet={props.applet} onBereit={props.onBereit} onNachricht={props.onNachricht as ((n: unknown) => void) | undefined} ref={ref} />
      );
    }),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ruf = vi.mocked(invoke);
let befehle: Record<string, (a: Record<string, unknown>) => unknown>;
const aufrufe = (cmd: string) => ruf.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1] as Record<string, unknown>);
const PLAN = "01JF00000000000000000PLAN0";
const TAFEL = "01JF0000000000000000TAFEL0";
const TAFEL2 = "01JF0000000000000000TAFEL2";
const tafelDaten = (id: string) => ({ tafel: { id, titel: "Gauß", geruest: 1 }, html: "<p>x</p>", skript: null, daten: null });

let ziel: HTMLDivElement;
let root: Root;
beforeEach(() => {
  echterRahmen = false;
  ruf.mockReset();
  gesendet.length = 0;
  befehle = { tafel_quelle: (a) => tafelDaten(a.id as string), tutor_frei_stand: () => ({ bereit: true, grund: null, budget: null, laeuft: false, verlauf: [] }) };
  ruf.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = befehle[cmd];
    return a ? a((args ?? {}) as Record<string, unknown>) : [];
  });
  abspiel.leere();
  plan.leere();
  chat.setze({ satz: null });
  ziel = document.createElement("div");
  document.body.append(ziel);
  root = createRoot(ziel);
});
afterEach(() => {
  act(() => root.unmount());
  ziel.remove();
  lektionFenster.schliesse();
});
const warte = () => act(async () => new Promise((r) => setTimeout(r, 0)));

describe("das Drehbuch als Befehle (Für H5, Punkte 2 und 4)", () => {
  const d: ErklaerDrehbuchSchritt[] = [
    { satz: "Eine Linie.", befehle: [{ schritt: 1 }, { regler: { name: "lambda", wert: 2 } }] },
    { satz: "Hier ist sie.", befehle: [{ zeige: { art: "kreis", teil: "linie" } }] },
    { satz: "Der Zylinder.", befehle: [{ schritt: 2 }] },
    { satz: "Zurück.", befehle: [{ schritt: 1 }, { zeige: { art: "zeiger", teil: "linie" } }] },
  ];
  it("a sentence without a step of its own first wipes the last one's marks", () => {
    expect(befehleFuer(d, 1)).toEqual([{ weg: "fluechtig" }, { zeige: { art: "kreis", teil: "linie" } }]);
    expect(befehleFuer(d, 2)).toEqual([{ schritt: 2 }]);
  });
  it("a jump other than one forward sets the sliders the Drehbuch set before again", () => {
    expect(befehleFuer(d, 3)).toEqual([{ schritt: 1 }, { regler: { name: "lambda", wert: 2 } }, { zeige: { art: "zeiger", teil: "linie" } }]);
  });
  it("a tile nobody plays shows its whole picture, not its empty step 0 (LK1)", () => {
    // After a restart, or a section not yet or no longer played: before the fix it got nothing.
    const ziel = { postMessage: vi.fn() };
    abspiel.leere();
    abspiel.kachel(TAFEL, new Bruecke(ziel as never));
    expect(ziel.postMessage).toHaveBeenCalledWith(expect.objectContaining({ typ: "befehl", befehl: { ende: true } }), "*");
    // A running play whose tile is another one leaves it whole too.
    ziel.postMessage.mockClear();
    abspiel.beginne("B", [{ punkt: 0, tafel: TAFEL2, fragen: [], formeln: [], drehbuch: d }]);
    abspiel.kachel(TAFEL, new Bruecke(ziel as never));
    expect(ziel.postMessage.mock.calls.map((c) => c[0].befehl)).toEqual([{ ende: true }]);
    abspiel.leere();
  });
  it("a tile that (re)started gets step, sliders and this sentence's marks", () => {
    expect(nachspielen(d, 1)).toEqual([{ schritt: 1 }, { regler: { name: "lambda", wert: 2 } }, { zeige: { art: "kreis", teil: "linie" } }]);
  });
});

describe("die Probe im verborgenen Rahmen (Testpunkt 2)", () => {
  it("answers a wb_probe_bitte: the tile unseen in its planned size, with the Grundgerüst, then wb_probe", async () => {
    befehle.erklaer_proben_offen = () => [{ plan: PLAN, tafel: TAFEL, breite: 800, hoehe: 450, t: "2026-12-01T08:00:00+01:00" }];
    const plaene: string[] = [];
    await act(async () => root.render(<ProbeLaeufer beiPlan={(p) => plaene.push(p)} />));
    await warte();
    expect(plaene).toEqual([PLAN]);
    expect(gesendet.find((n) => n.typ === "probe")?.geruest).toBe(true);
    expect(aufrufe("wb_protokoll")).toEqual([
      {
        ereignis: {
          art: "wb_probe",
          plan: PLAN,
          tafel: TAFEL,
          schritte: 2,
          teile: [
            { name: "linie", ab: 1 },
            { name: "zylinder", ab: 2 },
          ],
          regler: [{ name: "lambda", von: 0, bis: 3 }],
          befunde: [],
        },
      },
    ]);
    // Done: the hidden frame goes, and the same request is not probed twice.
    expect(ziel.querySelector(".rahmen")).toBeNull();
  });

  it("runs multiple pending probes sequentially (at most one hidden frame at a time) across instances (#3116)", async () => {
    befehle.erklaer_proben_offen = () => [
      { plan: PLAN, tafel: TAFEL, t: "t1" },
      { plan: PLAN, tafel: TAFEL2, t: "t2" },
    ];
    const offenTaefel: string[] = [];
    const aufloeser: Record<string, (d: ReturnType<typeof tafelDaten>) => void> = {};
    const tafelApi = {
      tafel: (id: string) =>
        new Promise<ReturnType<typeof tafelDaten>>((res) => {
          offenTaefel.push(id);
          aufloeser[id] = res;
        }),
    } as never;

    let beiVerlaufCb: (() => void) | undefined;
    const probeApi = {
      beiVerlauf: async (cb: () => void) => {
        beiVerlaufCb = cb;
        return () => {};
      },
    } as never;

    await act(async () =>
      root.render(
        <>
          <ProbeLaeufer api={probeApi} tafelApi={tafelApi} />
          <ProbeLaeufer api={probeApi} tafelApi={tafelApi} />
        </>,
      ),
    );
    await warte();

    // Newest pending probe runs first so fresh requests never wait behind stale silent ones; only one frame runs at a time.
    expect(offenTaefel).toEqual([TAFEL2]);
    expect(ziel.querySelectorAll(".rahmen")).toHaveLength(0);

    // Rapid beiVerlauf notifications do not duplicate the in-flight probe.
    await act(async () => {
      beiVerlaufCb?.();
      beiVerlaufCb?.();
    });
    await warte();
    expect(offenTaefel).toEqual([TAFEL2]);

    // Finish probe 2: probe 1 starts right after.
    await act(async () => {
      aufloeser[TAFEL2](tafelDaten(TAFEL2));
    });
    await warte();
    expect(offenTaefel).toEqual([TAFEL2, TAFEL]);

    await act(async () => {
      aufloeser[TAFEL](tafelDaten(TAFEL));
    });
    await warte();
    expect(ziel.querySelectorAll(".rahmen")).toHaveLength(0);
    expect(aufrufe("wb_protokoll")).toHaveLength(2);
  });

  it("releases the single global probe slot after 10 s even if tafelApi.tafel() hangs forever", async () => {
    vi.useFakeTimers();
    try {
      befehle.erklaer_proben_offen = () => [
        { plan: PLAN, tafel: TAFEL, t: "h1" },
        { plan: PLAN, tafel: TAFEL2, t: "h2" },
      ];
      const offenTaefel: string[] = [];
      let loeseErste: ((d: ReturnType<typeof tafelDaten>) => void) | undefined;
      const tafelApi = {
        tafel: (id: string) => {
          offenTaefel.push(id);
          if (id === TAFEL2) return new Promise<ReturnType<typeof tafelDaten>>(() => {});
          return new Promise<ReturnType<typeof tafelDaten>>((res) => {
            loeseErste = res;
          });
        },
      } as never;
      const probeApi = { beiVerlauf: async () => () => {} } as never;

      await act(async () => root.render(<ProbeLaeufer api={probeApi} tafelApi={tafelApi} />));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(offenTaefel).toEqual([TAFEL2]);

      // After 10 s the hanging probe reports STUMM and frees the slot for the next probe.
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(aufrufe("wb_protokoll")).toEqual([
        expect.objectContaining({
          ereignis: expect.objectContaining({ art: "wb_probe", tafel: TAFEL2, befunde: [{ schritt: 0, text: "Die Probe kam nicht zurück (10 s)." }] }),
        }),
      ]);
      expect(offenTaefel).toEqual([TAFEL2, TAFEL]);

      await act(async () => {
        loeseErste?.(tafelDaten(TAFEL));
      });
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(aufrufe("wb_protokoll")).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("coalesces overlapping beiVerlauf calls so erklaer_proben_offen runs at most one follow-up (#3116)", async () => {
    let probeAnfragen = 0;
    let aufloesen: (() => void) | undefined;
    befehle.erklaer_proben_offen = () => {
      probeAnfragen++;
      return new Promise((res) => {
        aufloesen = () => res([]);
      });
    };
    let beiVerlaufCb: (() => void) | undefined;
    const probeApi = {
      beiVerlauf: async (cb: () => void) => {
        beiVerlaufCb = cb;
        return () => {};
      },
    } as never;

    await act(async () => root.render(<ProbeLaeufer api={probeApi} />));
    expect(probeAnfragen).toBe(1);

    await act(async () => {
      beiVerlaufCb?.();
      beiVerlaufCb?.();
      beiVerlaufCb?.();
    });
    expect(probeAnfragen).toBe(1);

    await act(async () => {
      aufloesen?.();
    });
    await warte();
    expect(probeAnfragen).toBe(2);
    await act(async () => {
      aufloesen?.();
    });
    await warte();
    expect(probeAnfragen).toBe(2);
  });

  it("BF-T15: hidden ProbeRahmen never hijacks sichtbaresApplet or steals focus from an input (Karte 3320)", async () => {
    const fensterJeIframe = new WeakMap<HTMLIFrameElement, { fenster: Window; gesendet: unknown[] }>();
    const echtContentWindow = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      configurable: true,
      get(this: HTMLIFrameElement) {
        let eintrag = fensterJeIframe.get(this);
        if (!eintrag) {
          const nachrichten: unknown[] = [];
          eintrag = { fenster: { postMessage: (n: unknown) => nachrichten.push(n) } as unknown as Window, gesendet: nachrichten };
          fensterJeIframe.set(this, eintrag);
        }
        return eintrag.fenster;
      },
    });
    echterRahmen = true;
    try {
      const appletA: AppletQuelle = {
        meta: { key: "A", titel: "Applet A", version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
        codeUrl: "/a.js",
      };
      const tafelP = "P";
      befehle.erklaer_proben_offen = () => [{ plan: PLAN, tafel: tafelP, t: "bf-t15" }];
      const probeApi = { beiVerlauf: async () => () => {} } as never;

      await act(async () =>
        root.render(
          <>
            <input aria-label="Notiz" />
            <AppletRahmen applet={appletA} farbschema="hell" />
            <ProbeLaeufer api={probeApi} />
          </>,
        ),
      );
      await warte();

      const input = ziel.querySelector<HTMLInputElement>("input")!;
      input.focus();
      expect(document.activeElement).toBe(input);

      const iframes = [...ziel.querySelectorAll("iframe")];
      expect(iframes).toHaveLength(2);
      const probeIframe = iframes.find((f) => f.closest('[aria-hidden="true"]'))!;
      expect(probeIframe).toBeDefined();
      const probeFenster = fensterJeIframe.get(probeIframe)!;

      // Hidden probe frame becomes ready: must neither overwrite sichtbaresApplet nor steal focus from input.
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            origin: "null",
            source: probeFenster.fenster as MessageEventSource,
            data: { protokoll: 1, typ: "bereit", key: tafelP, version: 1, parameter: [], presets: [], messgroessen: [] },
          }),
        );
      });

      expect(probeFenster.gesendet.some((n) => (n as { typ?: string }).typ === "probe")).toBe(true);
      expect(sichtbaresApplet(false)?.meta.key).toBe("A");
      expect(document.activeElement).toBe(input);
    } finally {
      echterRahmen = false;
      if (echtContentWindow) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", echtContentWindow);
      else delete (HTMLIFrameElement.prototype as { contentWindow?: unknown }).contentWindow;
    }
  });
});

describe("der ehrliche Balken (Testpunkt 2)", () => {
  it("counts ready sections from the log; „Go“ only when all are ready, else he starts with the ready ones", async () => {
    let fertig: (v: unknown) => void = () => {};
    let kanal: { onmessage?: (m: unknown) => void } = {};
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.tutor_lektion_vorbereiten = (a) => {
      kanal = a.kanal as typeof kanal;
      return new Promise((ja) => (fertig = ja));
    };
    befehle.erklaer_proben_offen = () => [{ plan: PLAN, tafel: TAFEL, t: "t1" }];
    const abschnitt = (punkt: number, bereit: boolean) => ({ punkt, tafel: TAFEL, fragen: 1, probe: bereit ? "bestanden" : "befunde", befunde: bereit ? [] : [{ schritt: 2, text: "„λ“ überdeckt „E“." }], drehbuch: [], bereit, spielbar: bereit });
    let bereit = 1;
    befehle.erklaer_stand = (a) => ({ plan: a.plan, geplant: a.geplant, bereit, abschnitte: [abschnitt(0, true), abschnitt(1, bereit > 1)] });
    await act(async () => root.render(<LektionFenster wo={{ seite: "start", was: "Gauß" }} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
    await act(async () => knopf(/^Los$/).click());
    await act(async () => kanal.onmessage?.({ text: "Titel: Gauß\n1. Fluss\n2. Feld\n" }));
    await warte();
    const balken = () => document.querySelector<HTMLElement>('[role="progressbar"]')!;
    expect(aufrufe("erklaer_stand").at(-1)).toEqual({ plan: PLAN, geplant: 2 });
    // LP1 / #3093: the bar is the whole run in percent (fortschritt.ts); one of two sections ready completes reading/planning and half of writing/probing (65 %).
    expect(balken().getAttribute("aria-valuenow")).toBe("65");
    expect(balken().className).not.toMatch(/voll/);
    expect(document.body.textContent).toContain("1 von 2 Abschnitten bereit");

    const v = { plan: { titel: "Gauß", schritte: [{ titel: "Fluss", teile: [] }, { titel: "Feld", teile: [] }] }, gelesen: [], antwort: { text: "" }, chat: null, abschnitte: PLAN };
    await act(async () => fertig(v));
    await warte();
    expect(knopf(/starten|Go/).textContent).toBe("Mit 1 von 2 starten");
    // AT1895: no raw probe finding text in user UI, and no endless spinner once preparation ended.
    expect(document.body.textContent).not.toContain("Probe mit Befund");
    expect(document.body.textContent).not.toContain("überdeckt");
    expect(document.body.textContent).toContain("Abschnitt 2 wird beim Start live erklärt.");
    expect(document.querySelector(".lektion-schritt .dreht")).toBeNull();
    expect(document.body.textContent).not.toContain("Bereit.");

    // „Mit 1 von 2 starten“ plays only the ready section; step 2, not ready, is the model's.
    const drehbuch = [{ satz: "Der Fluss.", befehle: [{ schritt: 1 }] }];
    befehle.erklaer_abschnitte = () => [0, 1].map((punkt) => ({ punkt, tafel: TAFEL, fragen: [], formeln: [], drehbuch }));
    befehle.tutor_lektion_go = () => ({ kopf: { id: "B", titel: "Gauß" } });
    befehle.zettel_stand = () => null;
    befehle.brett_lesen = () => ({ elemente: [] });
    befehle.brett_anhaengen = () => ({ elemente: [] });
    const naechster = [0, 1];
    befehle.tutor_lektion_abschnitt = () => naechster.shift() ?? null;
    befehle.tutor_lektion_weiter = () => ({ text: "Das Feld.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => knopf(/starten/).click());
    await warte();
    expect(chat.zustand().satz).toBe("Der Fluss.");
    await act(async () => planWeiter("B"));
    expect(aufrufe("tutor_lektion_weiter")).toEqual([expect.objectContaining({ brett: "B", nochmal: true })]);

    // Every section passed: full, and „Go“.
    bereit = 2;
    act(() => root.unmount());
    root = createRoot(ziel);
    await act(async () => root.render(<LektionFenster wo={{ seite: "start", was: "Gauß" }} />));
    await act(async () => knopf(/^Los$/).click());
    await act(async () => fertig(v));
    await warte();
    expect(balken().className).toMatch(/voll/);
    expect(knopf(/starten|Go/).textContent).toBe("Go");
  });

  it("LV2014: with no section built never offers „Mit 0 von 2 starten“, shows error and retries instead of starting", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    const v = { plan: { titel: "Gauß", schritte: [{ titel: "Fluss", teile: [] }, { titel: "Feld", teile: [] }] }, gelesen: [], antwort: { text: "" }, chat: null, abschnitte: PLAN };
    befehle.tutor_lektion_vorbereiten = () => v;
    befehle.erklaer_stand = (a) => ({ plan: a.plan, geplant: a.geplant, bereit: 0, abschnitte: [] });
    await act(async () => root.render(<LektionFenster wo={{ seite: "start", was: "Gauß" }} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""));
    await act(async () => knopf(/^Los$/)!.click());
    await warte();
    expect(document.querySelector('[role="progressbar"]')!.className).not.toMatch(/voll/);
    expect(document.body.textContent).toContain("0 von 2 Abschnitten bereit");
    expect(document.querySelector(".lektion-schritt .dreht")).toBeNull();
    expect(document.body.textContent).not.toContain("Bereit.");
    expect(document.body.textContent).not.toContain("Mit 0 von 2 starten");
    expect(knopf(/starten|Go/)).toBeUndefined();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("keine Kapitel gebaut");
    expect(knopf(/^Anderes Modell$/)).not.toBeUndefined();
    const retry = knopf(/^Neu versuchen$/)!;
    expect(retry).not.toBeUndefined();

    await act(async () => retry.click());
    await warte();
    expect(aufrufe("tutor_lektion_go")).toEqual([]);
    expect(aufrufe("tutor_lektion_vorbereiten")).toHaveLength(2);
  });
});

describe("Start mit einem Abschnitt, dessen Probe nur einen Befund hat (T6g, AT1895)", () => {
  it("reaches 100 % / Bereit / Go for a built playable section with a finding, without raw probe text or spinner", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    const v = { plan: { titel: "Gauß", schritte: [{ titel: "Fluss", teile: [] }] }, gelesen: [], antwort: { text: "" }, chat: null, abschnitte: PLAN };
    befehle.tutor_lektion_vorbereiten = () => v;
    const befund = { punkt: 0, tafel: TAFEL, fragen: 1, probe: "befunde", befunde: [{ schritt: 2, text: "„λ“ überdeckt „E“." }], drehbuch: [], bereit: false, spielbar: true };
    befehle.erklaer_stand = (a) => ({ plan: a.plan, geplant: a.geplant, bereit: 0, abschnitte: [befund] });
    await act(async () => root.render(<LektionFenster wo={{ seite: "start", was: "Gauß" }} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
    await act(async () => knopf(/^Los$/).click());
    await warte();
    // AT1895: playable section with bounded layout finding finishes cleanly on 100 % / Bereit / Go.
    expect(document.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("100");
    expect(document.querySelector('[role="progressbar"]')!.className).toMatch(/voll/);
    expect(document.querySelector(".lektion-schritt .dreht")).toBeNull();
    expect(document.body.textContent).toContain("Bereit.");
    expect(document.body.textContent).not.toContain("Probe mit Befund");
    expect(document.body.textContent).not.toContain("überdeckt");
    expect(knopf(/starten|Go/).textContent).toBe("Go");

    befehle.erklaer_abschnitte = () => [{ punkt: 0, tafel: TAFEL, fragen: [], formeln: [], drehbuch: [{ satz: "Der Fluss.", befehle: [{ schritt: 1 }] }] }];
    befehle.tutor_lektion_go = () => ({ kopf: { id: "B", titel: "Gauß" } });
    befehle.zettel_stand = () => null;
    befehle.brett_lesen = () => ({ elemente: [] });
    befehle.brett_anhaengen = () => ({ elemente: [] });
    befehle.tutor_lektion_abschnitt = () => 0;
    befehle.tutor_lektion_weiter = () => ({ text: "Das Modell.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => knopf(/^Go$/).click());
    await warte();
    expect(chat.zustand().satz).toBe("Der Fluss.");
    expect(aufrufe("tutor_lektion_weiter")).toEqual([]);
  });
});

describe("Der Kopf sagt „fertig“ erst bei allen Abschnitten (T6f)", () => {
  it("while the section count has not come, and when it fails, the chip is not „fertig“", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    const v = { plan: { titel: "Gauß", schritte: [{ titel: "Fluss", teile: [] }, { titel: "Feld", teile: [] }] }, gelesen: [], antwort: { text: "" }, chat: null, abschnitte: PLAN };
    befehle.tutor_lektion_vorbereiten = () => v;
    let antworte: (st: unknown) => void = () => {};
    befehle.erklaer_stand = () => new Promise((ja) => (antworte = ja));
    const wo = { seite: "start" as const, was: "Gauß" };
    const key = lektionFenster.oeffne(wo);
    await act(async () => root.render(<LektionFenster wo={wo} schluessel={key} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
    await act(async () => knopf(/^Los$/).click());
    await warte();
    const chip = () => lektionFenster.laeufe()[0];
    expect(chip().art).toBe("bereit");
    expect(chip().abschnitte).toEqual({ geplant: 2, bereitePunkte: [], laedt: true });
    await act(async () => antworte({ plan: PLAN, geplant: 2, bereit: 1, abschnitte: [{ punkt: 1, bereit: true }] }));
    await warte();
    expect(chip().abschnitte).toEqual({ geplant: 2, bereitePunkte: [1] });
  });

  it("a count of another plan is not taken: the chip stays at „0 von 2 bereit“", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    const v = { plan: { titel: "Gauß", schritte: [{ titel: "Fluss", teile: [] }, { titel: "Feld", teile: [] }] }, gelesen: [], antwort: { text: "" }, chat: null, abschnitte: PLAN };
    befehle.tutor_lektion_vorbereiten = () => v;
    befehle.erklaer_stand = () => ({ plan: "01JF0000000000000000ANDERS", geplant: 2, bereit: 2, abschnitte: [0, 1].map((punkt) => ({ punkt, bereit: true })) });
    const wo = { seite: "start" as const, was: "Gauß" };
    const key = lektionFenster.oeffne(wo);
    await act(async () => root.render(<LektionFenster wo={wo} schluessel={key} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
    await act(async () => knopf(/^Los$/).click());
    await warte();
    expect(lektionFenster.laeufe()[0].abschnitte).toEqual({ geplant: 2, bereitePunkte: [], laedt: true });
  });

  it("a section count that cannot be read leaves the chip at „0 von 2 bereit“", async () => {
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    const v = { plan: { titel: "Gauß", schritte: [{ titel: "Fluss", teile: [] }, { titel: "Feld", teile: [] }] }, gelesen: [], antwort: { text: "" }, chat: null, abschnitte: PLAN };
    befehle.tutor_lektion_vorbereiten = () => v;
    befehle.erklaer_stand = () => Promise.reject("weg");
    const wo = { seite: "start" as const, was: "Gauß" };
    const key = lektionFenster.oeffne(wo);
    await act(async () => root.render(<LektionFenster wo={wo} schluessel={key} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
    await act(async () => knopf(/^Los$/).click());
    await warte();
    expect(lektionFenster.laeufe()[0].abschnitte).toEqual({ geplant: 2, bereitePunkte: [], laedt: true });
  });

  it("AT1895: never hangs at 93 % or leaks raw probe findings when 1 of 3 sections has an overlap finding", async () => {
    let fertig: (v: unknown) => void = () => {};
    let kanal: { onmessage?: (m: unknown) => void } = {};
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    const v = {
      plan: {
        titel: "Störungstheorie $H_0 + \\lambda V$",
        schritte: [
          { titel: "Grundidee", teile: [] },
          { titel: "Erste Ordnung", teile: [] },
          { titel: "Zweite Ordnung", teile: [] },
        ],
      },
      gelesen: [],
      antwort: { text: "" },
      chat: null,
      abschnitte: PLAN,
    };
    befehle.tutor_lektion_vorbereiten = (a) => {
      kanal = a.kanal as typeof kanal;
      return new Promise((ja) => (fertig = ja));
    };
    befehle.erklaer_proben_offen = () => [{ plan: PLAN, tafel: TAFEL, t: "t1" }];
    befehle.erklaer_stand = (a) => ({
      plan: a.plan,
      geplant: a.geplant,
      bereit: 2,
      abschnitte: [
        {
          punkt: 0,
          tafel: TAFEL,
          fragen: 1,
          probe: "befunde",
          befunde: [{ schritt: 3, text: "Schritt 3: „: Eigenzustände, Energien von“ überdeckt „H_0 + λV“." }],
          drehbuch: [],
          bereit: false,
          spielbar: true,
        },
        { punkt: 1, tafel: TAFEL2, fragen: 1, probe: "bestanden", befunde: [], drehbuch: [], bereit: true, spielbar: true },
        { punkt: 2, tafel: TAFEL2, fragen: 1, probe: "bestanden", befunde: [], drehbuch: [], bereit: true, spielbar: true },
      ],
    });
    const wo = { seite: "start" as const, was: "Störungstheorie" };
    const key = lektionFenster.oeffne(wo);
    await act(async () => root.render(<LektionFenster wo={wo} schluessel={key} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
    await act(async () => knopf(/^Los$/).click());
    await act(async () => kanal.onmessage?.({ text: "Titel: Störungstheorie\n1. Grundidee\n2. Erste Ordnung\n3. Zweite Ordnung\n" }));
    await warte();
    await act(async () => fertig(v));
    await warte();

    const gesamt = document.querySelector<HTMLElement>('[role="progressbar"]')!;
    expect(gesamt.getAttribute("aria-valuenow")).toBe("100");
    expect(gesamt.className).toMatch(/voll/);
    expect(document.body.textContent).toContain("3 von 3 Abschnitten bereit");
    expect(document.body.textContent).toContain("Bereit.");
    expect(document.body.textContent).not.toContain("Abschnitte prüfen");
    expect(document.body.textContent).not.toContain("Probe mit Befund");
    expect(document.body.textContent).not.toContain("überdeckt");
    expect(document.body.textContent).not.toContain("Mit 2 von 3 starten");
    expect(knopf(/starten|Go/).textContent).toBe("Go");
    expect(document.querySelector(".lektion-schritt .dreht")).toBeNull();
    expect(lektionFenster.laeufe()[0].abschnitte).toEqual({ geplant: 3, bereitePunkte: [0, 1, 2] });
    // Plan title with formula still renders with KaTeX in the progress list.
    expect(document.querySelector(".lektion-schritte .katex")).not.toBeNull();
  });

  it("AT1895: shows friendly refinement status while preparing and never leaks raw probe text", async () => {
    let fertig: (v: unknown) => void = () => {};
    let kanal: { onmessage?: (m: unknown) => void } = {};
    befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
    befehle.tutor_lektion_vorbereiten = (a) => {
      kanal = a.kanal as typeof kanal;
      return new Promise((ja) => (fertig = ja));
    };
    befehle.erklaer_proben_offen = () => [{ plan: PLAN, tafel: TAFEL, t: "t1" }];
    let standAntwort = {
      plan: PLAN,
      geplant: 2,
      bereit: 1,
      abschnitte: [
        { punkt: 0, tafel: TAFEL, fragen: 1, probe: "bestanden", befunde: [], drehbuch: [], bereit: true, spielbar: true },
        {
          punkt: 1,
          tafel: TAFEL2,
          fragen: 1,
          probe: "befunde",
          befunde: [{ schritt: 2, text: "Schritt 2: „\\frac{1}{n}“ überdeckt „E“." }],
          drehbuch: [],
          bereit: false,
          spielbar: false,
        },
      ],
    };
    befehle.erklaer_stand = () => standAntwort;
    const wo = { seite: "start" as const, was: "Folgen" };
    const key = lektionFenster.oeffne(wo);
    await act(async () => root.render(<LektionFenster wo={wo} schluessel={key} />));
    const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
    await act(async () => knopf(/^Los$/).click());
    await act(async () => kanal.onmessage?.({ text: "Titel: Folgen $z_n$\n1. Realteil\n2. Bruch\n" }));
    await warte();

    expect(document.body.textContent).toContain("Abschnitt 2 wird nachgebessert …");
    expect(document.body.textContent).not.toContain("Probe mit Befund");
    expect(document.body.textContent).not.toContain("überdeckt");
    expect(lektionFenster.laeufe()[0].abschnitte).toEqual({ geplant: 2, bereitePunkte: [0] });

    // Even when plan ID and step count stay unchanged on completion, erklaer_stand is refreshed.
    standAntwort = {
      plan: PLAN,
      geplant: 2,
      bereit: 1,
      abschnitte: [
        { punkt: 0, tafel: TAFEL, fragen: 1, probe: "bestanden", befunde: [], drehbuch: [], bereit: true, spielbar: true },
        {
          punkt: 1,
          tafel: TAFEL2,
          fragen: 1,
          probe: "befunde",
          befunde: [{ schritt: 2, text: "Schritt 2: „\\frac{1}{n}“ überdeckt „E“." }],
          drehbuch: [],
          bereit: false,
          spielbar: true,
        },
      ],
    };
    await act(async () =>
      fertig({
        plan: { titel: "Folgen $z_n$", schritte: [{ titel: "Realteil", teile: [] }, { titel: "Bruch", teile: [] }] },
        gelesen: [],
        antwort: { text: "" },
        chat: null,
        abschnitte: PLAN,
      }),
    );
    await warte();
    expect(document.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("100");
    expect(knopf(/starten|Go/).textContent).toBe("Go");
    expect(document.querySelector(".lektion-schritt .dreht")).toBeNull();
    expect(lektionFenster.laeufe()[0].abschnitte).toEqual({ geplant: 2, bereitePunkte: [0, 1] });
  });

  it("AT1895: stops spinning after bounded timeout when an open probe never arrives after plan completion", async () => {
    vi.useFakeTimers();
    try {
      befehle.tutor_lektion_start = () => ({ cortex: null, quellen: [] });
      const v = {
        plan: { titel: "Gauß", schritte: [{ titel: "Fluss", teile: [] }] },
        gelesen: [],
        antwort: { text: "" },
        chat: null,
        abschnitte: PLAN,
      };
      befehle.tutor_lektion_vorbereiten = () => v;
      befehle.erklaer_proben_offen = () => [];
      befehle.erklaer_stand = (a) => ({
        plan: a.plan,
        geplant: a.geplant,
        bereit: 0,
        abschnitte: [{ punkt: 0, tafel: TAFEL, fragen: 1, probe: "gebeten", befunde: [], drehbuch: [], bereit: false, spielbar: false }],
      });
      await act(async () => root.render(<LektionFenster wo={{ seite: "start", was: "Gauß" }} />));
      const knopf = (t: RegExp) => [...document.querySelectorAll("button")].find((b) => t.test(b.textContent ?? ""))!;
      await act(async () => knopf(/^Los$/).click());
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(document.body.textContent).toContain("Abschnitt 1 wird geprüft …");
      expect(document.querySelector(".lektion-schritt .dreht")).not.toBeNull();

      await act(async () => vi.advanceTimersByTimeAsync(15_000));
      expect(document.querySelector(".lektion-schritt .dreht")).toBeNull();
      expect(document.body.textContent).toContain("Abschnitt 1 wird beim Start live erklärt.");
      expect(document.body.textContent).not.toContain("Abschnitte prüfen");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Abspielen ohne Modell (Testpunkte 3, 5, 6)", () => {
  const abschnitte: ErklaerAbschnitt[] = [
    {
      punkt: 0,
      tafel: TAFEL,
      fragen: [],
      formeln: [],
      drehbuch: [
        { satz: "Eine Linie mit Ladung.", befehle: [{ schritt: 1 }] },
        { satz: "Das setzen wir ein.", befehle: [{ zeige: { art: "pfeil", teil: "q", nach: "zeile2" } }] },
        { satz: "Doppelt so viel.", befehle: [{ regler: { name: "lambda", wert: 2 } }] },
      ],
    },
    { punkt: 1, tafel: TAFEL2, fragen: [], formeln: [], drehbuch: [{ satz: "Der Zylinder.", befehle: [{ schritt: 1 }] }] },
  ];
  let elemente: Record<string, unknown>[];
  let naechster: (number | null)[];
  beforeEach(() => {
    elemente = [];
    naechster = [0, 1, null];
    befehle.tutor_lektion_abschnitt = () => naechster.shift();
    befehle.tutor_lektion_stand = () => null;
    befehle.brett_lesen = () => ({ elemente });
    befehle.brett_anhaengen = (a) => {
      elemente.push((a.ereignis as { element: Record<string, unknown> }).element);
      return { elemente };
    };
  });
  const befehleAn = () => gesendet.filter((n) => n.typ === "befehl").map((n) => n.befehl);

  it("lays the tile of each section, says each sentence and sends its commands; no model until the end", async () => {
    vi.useFakeTimers();
    try {
      abspiel.beginne("B", abschnitte);
      await act(async () => planWeiter("B"));
      // Kachel 1 lies on the board as an explanation tile, right of nothing.
      expect(elemente).toEqual([{ art: "tafel", id: expect.any(String), ziel: TAFEL, x: 0, y: 0, b: 96, h: 54 }]);
      expect(chat.zustand().satz).toBe("Eine Linie mit Ladung.");
      // The tile mounts and signs on: it gets where the Drehbuch stands.
      await act(async () => root.render(<TafelKarte el={{ id: elemente[0].id as string, ziel: TAFEL }} style={{}} />));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(ziel.querySelector(`[data-id="${elemente[0].id}"]`)?.getAttribute("aria-label")).toBe("Tafel-Kachel: Erklärung Gauß");
      expect(befehleAn()).toEqual([{ schritt: 1 }]);
      // T6k: one „Weiter“ is the whole tile: each sentence follows once the one before is said.
      await act(async () => vi.advanceTimersByTimeAsync(lesezeit("Eine Linie mit Ladung.", tempo.wert())));
      expect(chat.zustand().satz).toBe("Das setzen wir ein.");
      expect(befehleAn().slice(1)).toEqual([{ weg: "fluechtig" }, { zeige: { art: "pfeil", teil: "q", nach: "zeile2" } }]);
      await act(async () => vi.advanceTimersByTimeAsync(lesezeit("Das setzen wir ein.", tempo.wert())));
      expect(befehleAn().at(-1)).toEqual({ regler: { name: "lambda", wert: 2 } });
      // The tile is through: it waits for „Weiter“, nothing more comes by itself.
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(chat.zustand().satz).toBe("Doppelt so viel.");
      expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
    // Next section: Hans leaves tile 1, tile 2 to its right.
    await act(async () => planWeiter("B"));
    expect(befehleAn().at(-1)).toEqual({ maus: false });
    expect(elemente[1]).toMatchObject({ ziel: TAFEL2, x: 100 });
    expect(chat.zustand().satz).toBe("Der Zylinder.");
    expect(aufrufe("tutor_lektion_weiter")).toEqual([]);
    expect(aufrufe("tutor_frei_frage")).toEqual([]);
    // No step left: the model's „Weiter“ ends the lesson as before.
    befehle.tutor_lektion_weiter = () => ({ text: "Zusammenfassung.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => planWeiter("B"));
    expect(aufrufe("tutor_lektion_weiter")).toEqual([expect.objectContaining({ brett: "B", nochmal: false })]);
  });

  it("advances Drehbuch step-by-step on Weiter without skipping substeps or auto-advancing after reading time (#1928)", async () => {
    vi.useFakeTimers();
    try {
      abspiel.beginne("B", abschnitte);
      await act(async () => planWeiter("B"));
      await act(async () => root.render(<TafelKarte el={{ id: elemente[0].id as string, ziel: TAFEL }} style={{}} />));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(chat.zustand().satz).toBe("Eine Linie mit Ladung.");
      // First manual Weiter while line 0 is playing advances cleanly to substep line 1 (never skips to tile 2!).
      await act(async () => planWeiter("B"));
      expect(chat.zustand().satz).toBe("Das setzen wir ein.");
      expect(befehleAn().at(-1)).toEqual({ zeige: { art: "pfeil", teil: "q", nach: "zeile2" } });
      expect(elemente).toHaveLength(1);
      // Even after reading time elapses, manual stepping stays on line 1 until the next click.
      const befehleVorWarten = befehleAn().length;
      await act(async () => vi.advanceTimersByTimeAsync(lesezeit("Das setzen wir ein.", tempo.wert()) + 60_000));
      expect(chat.zustand().satz).toBe("Das setzen wir ein.");
      expect(befehleAn()).toHaveLength(befehleVorWarten);
      expect(elemente).toHaveLength(1);
      // Second manual Weiter advances cleanly to substep line 2 (slider command) and stays there too.
      await act(async () => planWeiter("B"));
      expect(chat.zustand().satz).toBe("Doppelt so viel.");
      expect(befehleAn().at(-1)).toEqual({ regler: { name: "lambda", wert: 2 } });
      const befehleLinie2 = befehleAn().length;
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(chat.zustand().satz).toBe("Doppelt so viel.");
      expect(befehleAn()).toHaveLength(befehleLinie2);
      expect(elemente).toHaveLength(1);
      // Third Weiter after the final substep leaves tile 1 and lays tile 2.
      await act(async () => planWeiter("B"));
      expect(befehleAn()).toContainEqual({ maus: false });
      expect(elemente[1]).toMatchObject({ ziel: TAFEL2 });
      expect(chat.zustand().satz).toBe("Der Zylinder.");
      expect(aufrufe("tutor_lektion_weiter")).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("KW3: a lesson taken up again plays its sections without the model, from the tile he chose", async () => {
    abspiel.leere();
    // Days later: the playing in memory is gone, the log knows the sections (`wb_abspiel`).
    befehle.tutor_lektion_stand = () => ({
      plan: "P",
      ablauf: "lektion",
      fertig: false,
      selbst: true,
      abschnitte: PLAN,
      schritte: [
        { titel: "Linie", stand: "aktuell", teile: [] },
        { titel: "Zylinder", stand: "kommend", teile: [] },
      ],
    });
    befehle.erklaer_abschnitte = () => abschnitte;
    befehle.erklaer_stand = () => ({ plan: PLAN, geplant: 2, bereit: 2, abschnitte: [0, 1].map((punkt) => ({ punkt, bereit: true, spielbar: true })) });
    befehle.wb_ab_punkt = () => null;
    naechster = [1];
    // „Von hier weiter“ at tile 1: on with tile 2, played.
    await act(async () => abKachel("B", 1, false));
    expect(aufrufe("wb_ab_punkt")).toEqual([{ brett: "B", nummer: 1, nochmal: false }]);
    expect(chat.zustand().satz).toBe("Der Zylinder.");
    // „Nochmal“ at tile 1: its section from its first sentence.
    await act(async () => abKachel("B", 1, true));
    expect(chat.zustand().satz).toBe("Eine Linie mit Ladung.");
    expect(aufrufe("tutor_lektion_weiter")).toEqual([]);
    expect(aufrufe("tutor_frei_frage")).toEqual([]);
  });

  it("lets the pointer reach the sliders of an explanation tile (AP1)", async () => {
    abspiel.beginne("B", abschnitte);
    await act(async () => planWeiter("B"));
    await act(async () => root.render(<TafelKarte el={{ id: elemente[0].id as string, ziel: TAFEL }} style={{}} />));
    await warte();
    // `.brett-karte:not(.aktiv) .brett-karte-rahmen` switches pointer events off for cards that wait
    // for a click; an explanation tile never gets `aktiv`, so its frame sets them on itself.
    const rahmen = ziel.querySelector<HTMLElement>(".brett-erklaer .brett-karte-rahmen");
    expect(rahmen).not.toBeNull();
    expect(rahmen!.style.pointerEvents).toBe("auto");
  });

  it("a step without a section is the model's, asked for that dot without moving on", async () => {
    naechster = [0, 1];
    abspiel.beginne("B", [abschnitte[0]]);
    // Step through all 3 Drehbuch lines of section 0 (#1928), then the next Weiter is the step without a section.
    await act(async () => planWeiter("B"));
    await act(async () => planWeiter("B"));
    await act(async () => planWeiter("B"));
    befehle.tutor_lektion_weiter = () => ({ text: "Schritt zwei.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] });
    await act(async () => planWeiter("B"));
    expect(aufrufe("tutor_lektion_weiter")).toEqual([expect.objectContaining({ brett: "B", nochmal: true })]);
  });

  it("the parts of a step without a section each get their own model round, then the next section plays", async () => {
    naechster = [0, 1];
    let runden = 0;
    befehle.tutor_lektion_stand = () => ({
      titel: "Gauß",
      fertig: false,
      schritte: [
        { titel: "Fluss", stand: "aktuell", teile: [{ titel: "Hülle", stand: "aktuell" }, { titel: "Deckel", stand: runden < 2 ? "kommend" : "aktuell" }] },
        { titel: "Feld", stand: "kommend", teile: [] },
      ],
    });
    befehle.tutor_lektion_weiter = () => {
      runden++;
      return { text: "Teil.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] };
    };
    abspiel.beginne("B", [abschnitte[1]]);
    // „Hülle“: the step has no section, the model explains the dot the core wrote.
    await act(async () => planWeiter("B"));
    // „Deckel“: still a part open, the model moves on to it; the step is not skipped.
    await act(async () => planWeiter("B"));
    expect(aufrufe("tutor_lektion_weiter").map((w) => w.nochmal)).toEqual([true, false]);
    expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(1);
    // No part left: the next step's section plays.
    await act(async () => planWeiter("B"));
    expect(chat.zustand().satz).toBe("Der Zylinder.");
    expect(aufrufe("tutor_lektion_weiter")).toHaveLength(2);
  });

  it("resumes an explainer tile script after pause and unpause", async () => {
    vi.useFakeTimers();
    try {
      tutorBrett.setze({ art: "brett", brett: "B", titel: "Gauß" });
      abspiel.beginne("B", abschnitte);
      await act(async () => planWeiter("B"));
      await act(async () => root.render(<TafelKarte el={{ id: elemente[0].id as string, ziel: TAFEL }} style={{}} />));
      await act(async () => vi.advanceTimersByTimeAsync(0));
      expect(chat.zustand().satz).toBe("Eine Linie mit Ladung.");
      await act(async () => chat.setze({ angehalten: true }));
      await act(async () => vi.advanceTimersByTimeAsync(60_000));
      expect(chat.zustand().satz).toBe("Eine Linie mit Ladung.");
      await act(async () => chat.setze({ angehalten: false }));
      await act(async () => vi.advanceTimersByTimeAsync(lesezeit("Eine Linie mit Ladung.", tempo.wert())));
      expect(chat.zustand().satz).toBe("Das setzen wir ein.");
    } finally {
      tutorBrett.setze(null);
      vi.useRealTimers();
    }
  });

  it("fits inline explanation tile height tightly when autoHoehe is enabled and ignores hoehe otherwise (#2025)", async () => {
    await act(async () =>
      root.render(<TafelKarte el={{ id: "k-auto", ziel: TAFEL }} style={{ width: "100%", height: "542px" }} autoHoehe />),
    );
    await warte();
    const karte = ziel.querySelector<HTMLElement>('.brett-erklaer[data-id="k-auto"]')!;
    expect(karte.style.height).toBe("542px");
    await act(async () => {
      letzteNachricht?.({ typ: "hoehe", hoehe: 360 });
    });
    expect(karte.style.height).toBe("362px");

    // Without autoHoehe (board mode), fixed height stays unchanged.
    await act(async () =>
      root.render(<TafelKarte el={{ id: "k-fest", ziel: TAFEL }} style={{ width: "100%", height: "542px" }} />),
    );
    await warte();
    const fest = ziel.querySelector<HTMLElement>('.brett-erklaer[data-id="k-fest"]')!;
    await act(async () => {
      letzteNachricht?.({ typ: "hoehe", hoehe: 300 });
    });
    expect(fest.style.height).toBe("542px");
  });

  it("SL2239: resuming a prepared lesson after restart restores the current tile and continues at the next open step without replaying completed chapters", async () => {
    abspiel.leere();
    befehle.tutor_lektion_stand = () => ({
      plan: "P",
      ablauf: "lektion",
      fertig: false,
      selbst: true,
      abschnitte: PLAN,
      schritte: [
        { titel: "Linie", stand: "besucht", teile: [] },
        { titel: "Zylinder", stand: "aktuell", teile: [] },
      ],
    });
    befehle.erklaer_abschnitte = () => abschnitte;
    befehle.erklaer_stand = () => ({
      plan: PLAN,
      geplant: 2,
      bereit: 2,
      abschnitte: [0, 1].map((punkt) => ({ punkt, bereit: true, spielbar: true })),
    });
    await plan.lies("B");
    await ladeAbspiel("B", PLAN, 2);
    // Active tile is immediately restored to chapter 2 (Zylinder), never back at chapter 1 (Linie).
    expect(abspiel.tafel("B")).toBe(TAFEL2);
  });

  it("SL2239: switching away from a mid-section lesson and reopening it via oeffneBrett resumes at the next line instead of skipping the section", async () => {
    const standB = {
      plan: "P",
      ablauf: "lektion",
      fertig: false,
      selbst: true,
      abschnitte: PLAN,
      schritte: [
        { titel: "Linie", stand: "aktuell", teile: [] },
        { titel: "Zylinder", stand: "kommend", teile: [] },
      ],
    };
    befehle.tutor_lektion_stand = (a) => (a.brett === "B" ? standB : null);
    befehle.whiteboard_oeffnen = (a) => ({ id: a.id, titel: a.id === "B" ? "Gauß" : "Andere" });
    befehle.erklaer_abschnitte = () => abschnitte;
    befehle.erklaer_stand = () => ({
      plan: PLAN,
      geplant: 2,
      bereit: 2,
      abschnitte: [0, 1].map((punkt) => ({ punkt, bereit: true, spielbar: true })),
    });

    await act(async () => oeffneBrett("B"));
    abspiel.beginne("B", abschnitte);
    await act(async () => planWeiter("B"));
    expect(chat.zustand().satz).toBe("Eine Linie mit Ladung.");
    expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(1);

    // Switch to another board (which calls halteBrett("B")) and come back to B via oeffneBrett.
    await act(async () => oeffneBrett("B2"));
    await act(async () => oeffneBrett("B"));

    // Continuing must play sentence 2 of the current section, not skip ahead to section 2.
    await act(async () => planWeiter("B"));
    expect(chat.zustand().satz).toBe("Das setzen wir ein.");
    expect(aufrufe("tutor_lektion_abschnitt")).toHaveLength(1);
    expect(abspiel.tafel("B")).toBe(TAFEL);
  });

  it("ignores non-finite or non-positive hoehe messages when auto-sizing (#2623)", async () => {
    await act(async () => root.render(<TafelKarte el={{ id: "K1", ziel: TAFEL }} style={{ width: 600 }} autoHoehe />));
    await warte();
    const karte = ziel.querySelector<HTMLElement>(".brett-erklaer")!;
    expect(karte.style.height).toBe("");
    for (const hoehe of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -50]) {
      await act(async () => letzteNachricht?.({ typ: "hoehe", hoehe }));
      expect(karte.style.height).toBe("");
    }
    await act(async () => letzteNachricht?.({ typ: "hoehe", hoehe: 400 }));
    expect(karte.style.height).toBe("402px");
  });
});
