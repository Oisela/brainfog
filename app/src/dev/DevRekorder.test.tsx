// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DevLeiste } from "./DevLeiste";
import { DevRekorder } from "./DevRekorder";
import { neuerDevRekorder, REKORDER_PAKET_KEY, REKORDER_RUECKKANAL_KEY, type MikrofonLage } from "./rekorder";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllEnvs();
});

function erstelleTestRekorder(mikro: MikrofonLage) {
  let zeit = 50_000;
  let snapNr = 0;
  const daten = new Map<string, string>();
  const rekorder = neuerDevRekorder({
    jetzt: () => zeit,
    kontext: () => ({ ansicht: "tutor", lektion: "l-2", schritt: "s-1", stufe: null, letzte_eingabe: null }),
    chatStand: () => ({ verlauf: [{ frage: "Frage 1", antwort: "Antwort 1" }], frage: null, live: null }),
    fehler: () => [],
    mikroLage: () => ({ ...mikro }),
    nimmSnapshot: async () => ({ dataUrl: `data:image/png;base64,IMG_${++snapNr}`, hinweis: null }),
    beobachte: () => () => {},
    speicher: {
      lies: (k) => daten.get(k) ?? null,
      schreib: (k, v) => {
        daten.set(k, v);
      },
      loesche: (k) => {
        daten.delete(k);
      },
    },
  });
  return {
    rekorder,
    daten,
    vorwaerts: (ms: number) => {
      zeit += ms;
    },
  };
}

function zeige(node: React.ReactNode): HTMLElement {
  const el = document.createElement("div");
  document.body.appendChild(el);
  root = createRoot(el);
  act(() => root!.render(node));
  return el;
}

describe("DevRekorder UI in der orangen Dev-Leiste", () => {
  it("unterstützt Start, mehrfaches Senden mitten im Test und Stopp", async () => {
    const mikro: MikrofonLage = { tutorLiveAn: false, tutorStimme: null, aufnahmePhase: "ruhe", aufnahmeBesitzer: null };
    const { rekorder, daten } = erstelleTestRekorder(mikro);
    const el = zeige(<DevRekorder rekorder={rekorder} mikroLage={() => mikro} />);

    const startKnopf = el.querySelector<HTMLButtonElement>('[data-aktion="start"]');
    expect(startKnopf).not.toBeNull();
    await act(async () => {
      startKnopf!.click();
    });

    const sendenKnopf = el.querySelector<HTMLButtonElement>('[data-aktion="senden"]');
    const stoppKnopf = el.querySelector<HTMLButtonElement>('[data-aktion="stopp"]');
    expect(sendenKnopf).not.toBeNull();
    expect(stoppKnopf).not.toBeNull();

    // Send twice mid-session
    await act(async () => {
      sendenKnopf!.click();
    });
    expect(rekorder.zustand().phase).toBe("laeuft");
    expect(rekorder.zustand().gesendet).toBe(1);

    await act(async () => {
      sendenKnopf!.click();
    });
    expect(rekorder.zustand().phase).toBe("laeuft");
    expect(rekorder.zustand().gesendet).toBe(2);
    expect(JSON.parse(daten.get(REKORDER_PAKET_KEY)!).paketNr).toBe(2);

    await act(async () => {
      stoppKnopf!.click();
    });
    expect(rekorder.zustand().phase).toBe("ruhe");
    expect(el.querySelector('[data-aktion="start"]')).not.toBeNull();
  });

  it("pausiert aktiven Tutor automatisch für Meta-Kommentar und setzt ihn beim Stoppen fort", async () => {
    let mikro: MikrofonLage = { tutorLiveAn: true, tutorStimme: "hoert", aufnahmePhase: "ruhe", aufnahmeBesitzer: null };
    const { rekorder } = erstelleTestRekorder(mikro);
    const tutorPausieren = vi.fn(async () => {
      mikro = { ...mikro, tutorLiveAn: false, tutorStimme: null };
      return { warLiveAn: true, warAngehalten: false };
    });
    const tutorFortsetzen = vi.fn(async () => {
      mikro = { ...mikro, tutorLiveAn: true, tutorStimme: "hoert" };
    });
    const metaMikroSpy = vi.fn(async (onText: (t: string) => void) => {
      if (mikro.aufnahmePhase === "ruhe") {
        mikro = { ...mikro, aufnahmePhase: "hoert", aufnahmeBesitzer: "dev-meta" };
      } else {
        mikro = { ...mikro, aufnahmePhase: "ruhe", aufnahmeBesitzer: null };
        onText("Kachel abgeschnitten");
      }
    });
    await act(async () => {
      await rekorder.starte();
    });

    const el = zeige(
      <DevRekorder
        rekorder={rekorder}
        mikroLage={() => mikro}
        metaMikroUmschalten={metaMikroSpy}
        tutorPausieren={tutorPausieren}
        tutorFortsetzen={tutorFortsetzen}
        pegelLesen={async () => 0.42}
      />,
    );
    expect(el.querySelector('[data-testid="rekorder-symbol"]')?.textContent).toContain("REC");
    expect(el.querySelector('[data-testid="rekorder-mikro-pegel"]')).not.toBeNull();
    const metaKnopf = el.querySelector<HTMLButtonElement>('[data-aktion="meta-mikro"]');
    expect(metaKnopf?.disabled).toBe(false);

    // Clicking Meta-Kommentar pauses Tutor automatically and starts recording
    await act(async () => {
      metaKnopf!.click();
    });
    expect(tutorPausieren).toHaveBeenCalledTimes(1);
    expect(metaMikroSpy).toHaveBeenCalledTimes(1);

    // Re-render with active meta recording state and stop it -> resumes Tutor
    act(() =>
      root!.render(
        <DevRekorder
          rekorder={rekorder}
          mikroLage={() => mikro}
          metaMikroUmschalten={metaMikroSpy}
          tutorPausieren={tutorPausieren}
          tutorFortsetzen={tutorFortsetzen}
          pegelLesen={async () => 0.42}
        />,
      ),
    );
    const stoppMeta = el.querySelector<HTMLButtonElement>('[data-aktion="meta-mikro"]');
    await act(async () => {
      stoppMeta!.click();
    });
    expect(tutorFortsetzen).toHaveBeenCalledWith({ warLiveAn: true, warAngehalten: false });
    expect(rekorder.zustand().kommentare.some((k) => k.text === "Kachel abgeschnitten" && k.quelle === "meta")).toBe(true);

    // Text comment also still works
    const eingabe = el.querySelector<HTMLInputElement>('[data-feld="kommentar"]');
    const formular = el.querySelector<HTMLFormElement>("form");
    expect(eingabe).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(eingabe, "Abstand oben zu eng");
      eingabe!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      formular!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(rekorder.zustand().kommentare.some((k) => k.text === "Abstand oben zu eng")).toBe(true);
  });

  it("zeigt Fixes und Fragen im Rückkanal, öffnet bei Klick auf eine Frage den Snapshot und löscht bei Erledigt/Löschen", async () => {
    const mikro: MikrofonLage = { tutorLiveAn: false, tutorStimme: null, aufnahmePhase: "ruhe", aufnahmeBesitzer: null };
    const { rekorder, daten } = erstelleTestRekorder(mikro);
    await act(async () => {
      await rekorder.starte();
      const snapId = rekorder.zustand().snapshots[0].id;
      await rekorder.sende();
      rekorder.setzeRueckkanal({
        fixes: [{ id: "f1", titel: "Button-Kontrast erhöht" }],
        fragen: [{ id: "q1", text: "Meinst du diesen Bereich?", snapshotId: snapId }],
      });
    });

    const el = zeige(<DevRekorder rekorder={rekorder} mikroLage={() => mikro} />);
    expect(el.textContent).toContain("Button-Kontrast erhöht");
    const frageKnopf = el.querySelector<HTMLButtonElement>('[data-frage-id="q1"]');
    expect(frageKnopf).not.toBeNull();

    // Clicking the question opens the snapshot preview with its image
    await act(async () => {
      frageKnopf!.click();
    });
    const vorschau = el.querySelector('[role="dialog"]');
    expect(vorschau).not.toBeNull();
    expect(vorschau?.textContent).toContain("Meinst du diesen Bereich?");
    const img = vorschau?.querySelector<HTMLImageElement>("img");
    expect(img?.getAttribute("src")).toContain("data:image/png;base64,IMG_1");

    // Clicking "Erledigt / Löschen" cleans up local package & feedback channel
    const loeschenKnopf = el.querySelector<HTMLButtonElement>('[data-aktion="loeschen"]');
    expect(loeschenKnopf).not.toBeNull();
    await act(async () => {
      loeschenKnopf!.click();
    });
    expect(daten.has(REKORDER_PAKET_KEY)).toBe(false);
    expect(daten.has(REKORDER_RUECKKANAL_KEY)).toBe(false);
    expect(el.querySelector('[data-frage-id="q1"]')).toBeNull();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it("rendert DevLeiste außerhalb von DEV nicht (Release-Schutz)", () => {
    vi.stubEnv("DEV", false);
    const el = zeige(<DevLeiste />);
    expect(el.innerHTML).toBe("");
  });
});
