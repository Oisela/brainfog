// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BegleitStreifen } from "./BegleitStreifen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
  vi.useRealTimers();
});

type Props = ComponentProps<typeof BegleitStreifen>;
function props(mehr: Partial<Props> = {}): Props {
  return {
    quelle: "blatt",
    quelleTitel: "Schreibblatt",
    eingeklappt: false,
    modus: "zuruf",
    status: "still",
    vorlesenAn: false,
    pausiert: false,
    mikroAn: false,
    vertikalDrehen: false,
    antwort: null,
    vorschauUrl: null,
    onEinklappen: vi.fn(),
    onModus: vi.fn(),
    onSchau: vi.fn(),
    onMikroToggle: vi.fn(),
    onVorlesen: vi.fn(),
    onPause: vi.fn(),
    onVertikalDrehen: vi.fn(),
    onAufWhiteboard: vi.fn(),
    onFrage: vi.fn(),
    onQuelleWaehlen: vi.fn(),
    onSchreibblatt: vi.fn(),
    onBeenden: vi.fn(),
    ...mehr,
  };
}

const knopf = (name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find(
    (b) => b.textContent?.trim().startsWith(name) || b.getAttribute("aria-label") === name,
  )!;

describe("BegleitStreifen", () => {
  it("empty: no source yet, one way to choose", async () => {
    const p = props({ quelle: null });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.textContent).toContain("Keine Live-Quelle aktiv");
    await act(async () => knopf("Quelle wählen").click());
    expect(p.onQuelleWaehlen).toHaveBeenCalled();
    expect(el.querySelectorAll("button.primaer")).toHaveLength(1);
  });

  it("loading appears only after 200 ms", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<BegleitStreifen {...props({ laden: "Prüft Ausschnitt …" })} />));
    expect(el.textContent).not.toContain("Prüft Ausschnitt");
    await act(async () => vi.advanceTimersByTime(250));
    expect(el.textContent).toContain("Prüft Ausschnitt");
  });

  it("error: German sentence and two ways out", async () => {
    const p = props({ fehler: "Bildschirmfreigabe abgelehnt.", onErneut: vi.fn() });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain("abgelehnt");
    await act(async () => knopf("Erneut prüfen").click());
    await act(async () => knopf("Schreibblatt nutzen").click());
    expect(p.onErneut).toHaveBeenCalled();
    expect(p.onSchreibblatt).toHaveBeenCalled();
  });

  it("filled: badge, status, controls and the answer", async () => {
    const p = props({ status: "neu_bereit", antwort: "Das dx fehlt beim Substituieren.", vorschauUrl: "data:image/png;base64,AAAA" });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.textContent).toContain("Sieht: Schreibblatt");
    expect(el.textContent).toContain("Neu bereit");
    expect(el.textContent).toContain("Das dx fehlt");
    expect(el.querySelectorAll("button.primaer")).toHaveLength(1);

    await act(async () => knopf("Jetzt schauen").click());
    await act(async () => knopf("Aufmerksam").click());
    await act(async () => knopf("Mikrofon").click());
    await act(async () => knopf("Pause").click());
    await act(async () => knopf("Aufs Whiteboard übernehmen").click());
    await act(async () => knopf("Beenden").click());
    expect(p.onSchau).toHaveBeenCalled();
    expect(p.onModus).toHaveBeenCalledWith("aufmerksam");
    expect(p.onMikroToggle).toHaveBeenCalled();
    expect(p.onPause).toHaveBeenCalledWith(true);
    expect(p.onAufWhiteboard).toHaveBeenCalled();
    expect(p.onBeenden).toHaveBeenCalled();

    const vorlesen = el.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => vorlesen.click());
    expect(p.onVorlesen).toHaveBeenCalledWith(true);
  });

  it("preview shows what goes out and can flip; the short question is sent", async () => {
    const p = props({ vorschauUrl: "data:image/png;base64,AAAA" });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.querySelector("img")).toBeNull();
    await act(async () => knopf("Was sieht er?").click());
    expect(el.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    const drehen = [...el.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find((s) => s.textContent?.includes("Vertikal drehen"))!;
    await act(async () => drehen.click());
    expect(p.onVertikalDrehen).toHaveBeenCalledWith(true);

    const feld = el.querySelector<HTMLInputElement>('input[type="text"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setter.call(feld, "Stimmt das Vorzeichen?");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => feld.form!.requestSubmit());
    expect(p.onFrage).toHaveBeenCalledWith("Stimmt das Vorzeichen?");
  });

  it("collapsed: a narrow pill with badge, look and expand", async () => {
    const p = props({ eingeklappt: true, pausiert: true, status: "pause" });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.textContent).toContain("Pausiert");
    expect(el.textContent).not.toContain("Aufs Whiteboard");
    await act(async () => knopf("Ausklappen").click());
    expect(p.onEinklappen).toHaveBeenCalledWith(false);
  });

  it("renders KaTeX formulas in tutor answers and offers detaching when onLoesen is given", async () => {
    const onLoesen = vi.fn();
    const p = props({ antwort: "Prüfe $x^2 + 1$.", onLoesen });
    await act(async () => root.render(<BegleitStreifen {...p} />));
    expect(el.querySelector(".katex")).not.toBeNull();
    await act(async () => knopf("Eigenes Fenster").click());
    expect(onLoesen).toHaveBeenCalledTimes(1);
  });

  it("keeps icon+text buttons inline, mode choice compact, and footer actions wrappable", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["../design/tokens.css", "../design/base.css", "./liveblick.css"]
      .map((pfad) => readFileSync(resolve(import.meta.dirname, pfad), "utf8"))
      .join("\n");
    document.head.append(stil);
    try {
      await act(async () => root.render(<BegleitStreifen {...props({ onLoesen: vi.fn() })} />));
      for (const name of ["Pause", "Was sieht er?", "Eigenes Fenster", "Beenden"]) {
        const stilKnopf = getComputedStyle(knopf(name));
        expect(stilKnopf.display).toBe("inline-flex");
        expect(stilKnopf.alignItems).toBe("center");
        expect(stilKnopf.whiteSpace).toBe("nowrap");
        expect(stilKnopf.gap).toBe("4px");
      }
      const auswahl = el.querySelector<HTMLElement>(".liveblick-streifen > .auswahl")!;
      expect(getComputedStyle(auswahl).alignSelf).toBe("flex-start");
      expect(getComputedStyle(knopf("Mikrofon")).width).toBe("30px");
      const knoepfe = getComputedStyle(el.querySelector<HTMLElement>(".liveblick-knoepfe")!);
      expect(knoepfe.flexWrap).toBe("wrap");
      expect(knoepfe.justifyContent).toBe("flex-end");
      expect(knoepfe.minWidth).toBe("0");
      expect(knoepfe.maxWidth).toBe("100%");
    } finally {
      stil.remove();
    }
  });
});
