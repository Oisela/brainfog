// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KonfliktDialog } from "./KonfliktDialog";
import type { DateikonfliktDto, SyncV2KonfliktEingabe } from "./befehle";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let loesenFehler: string | null = null;
let letzteEingabe: SyncV2KonfliktEingabe | null = null;
let kopiePfad: string | null = null;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, args?: { eingabe?: SyncV2KonfliktEingabe }) => {
    if (befehl === "sync_v2_konflikt_loesen") {
      if (loesenFehler) throw loesenFehler;
      letzteEingabe = args?.eingabe ?? null;
      return {
        haupt_pfad: args!.eingabe!.pfad,
        kopie_pfad: kopiePfad,
      };
    }
    throw `unbekannter Befehl ${befehl}`;
  }),
}));

const TEXT_KONFLIKT: DateikonfliktDto = {
  pfad: "notizen/quanten.md",
  lokal: "Kopf\nLokal A\nFuss\n",
  remote: "Kopf\nRemote A\nFuss\n",
  markiert: "Kopf\n<<<<<<< ours\nLokal A\n||||||| base\nBasis A\n=======\nRemote A\n>>>>>>> theirs\nFuss\n",
  bloecke: [{ index: 0, basis: "Basis A", lokal: "Lokal A", remote: "Remote A" }],
  ist_binaer: false,
};

function klickKnopf(container: HTMLElement, text: string) {
  const knopf = [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
    b.textContent?.includes(text),
  );
  if (!knopf) throw new Error(`Knopf "${text}" nicht gefunden in: ${container.textContent}`);
  knopf.click();
}

describe("KonfliktDialog", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    loesenFehler = null;
    letzteEingabe = null;
    kopiePfad = null;
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("shows empty state when no conflicts remain", async () => {
    await act(async () => {
      root.render(
        <KonfliktDialog konflikte={[]} onGeloest={vi.fn()} onSchliessen={vi.fn()} />,
      );
    });
    expect(ziel.textContent).toContain("Keine offenen Konflikte");
  });

  it("renders local vs remote side by side and resolves with chosen strategy", async () => {
    const onGeloest = vi.fn();
    kopiePfad = "notizen/quanten.konflikt-20261219-021500.md";

    await act(async () => {
      root.render(
        <KonfliktDialog
          konflikte={[TEXT_KONFLIKT]}
          onGeloest={onGeloest}
          onSchliessen={vi.fn()}
        />,
      );
    });

    expect(ziel.textContent).toContain("notizen/quanten.md");
    expect(ziel.textContent).toContain("Lokal A");
    expect(ziel.textContent).toContain("Remote A");

    await act(async () => {
      klickKnopf(ziel, "Beide behalten");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(letzteEingabe?.loesung).toEqual({ strategie: "beide_behalten" });
    expect(onGeloest).toHaveBeenCalledWith("notizen/quanten.md", {
      haupt_pfad: "notizen/quanten.md",
      kopie_pfad: "notizen/quanten.konflikt-20261219-021500.md",
    });
  });

  it("sends lokal_behalten and remote_uebernehmen strategies", async () => {
    const onGeloest = vi.fn();
    await act(async () => {
      root.render(
        <KonfliktDialog
          konflikte={[TEXT_KONFLIKT]}
          onGeloest={onGeloest}
          onSchliessen={vi.fn()}
        />,
      );
    });
    await act(async () => {
      klickKnopf(ziel, "Lokal behalten");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(letzteEingabe?.loesung).toEqual({ strategie: "lokal_behalten" });

    await act(async () => {
      klickKnopf(ziel, "Remote übernehmen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(letzteEingabe?.loesung).toEqual({ strategie: "remote_uebernehmen" });
  });

  it("shows error with retry path when resolving fails", async () => {
    loesenFehler = "Schreibzugriff verweigert";
    await act(async () => {
      root.render(
        <KonfliktDialog
          konflikte={[TEXT_KONFLIKT]}
          onGeloest={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    await act(async () => {
      klickKnopf(ziel, "Lokal behalten");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(ziel.textContent).toContain("Schreibzugriff verweigert");
  });

  it("resolves paragraph-by-paragraph with absatzweise_zusammenfuehren", async () => {
    const mehrBlock: DateikonfliktDto = {
      ...TEXT_KONFLIKT,
      bloecke: [
        { index: 0, basis: "B1", lokal: "L1", remote: "R1" },
        { index: 1, basis: "B2", lokal: "L2", remote: "R2" },
      ],
    };
    const onGeloest = vi.fn();
    await act(async () => {
      root.render(
        <KonfliktDialog konflikte={[mehrBlock]} onGeloest={onGeloest} onSchliessen={vi.fn()} />,
      );
    });
    await act(async () => klickKnopf(ziel, "Absatzweise zusammenführen"));
    const gruppen = [...ziel.querySelectorAll<HTMLElement>('[role="group"]')];
    expect(gruppen).toHaveLength(2);
    await act(async () => {
      klickKnopf(gruppen[0], "Remote");
      klickKnopf(gruppen[1], "Beide");
    });
    await act(async () => {
      klickKnopf(ziel, "Auswahl übernehmen");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(letzteEingabe?.loesung).toEqual({
      strategie: "absatzweise_zusammenfuehren",
      wahlen: ["remote", "beide"],
    });
    expect(onGeloest).toHaveBeenCalledTimes(1);
  });

  it("navigates between multiple conflicts and clears previous error/notice", async () => {
    const zweiter: DateikonfliktDto = {
      ...TEXT_KONFLIKT,
      pfad: "notizen/optik.md",
      lokal: "Optik L",
      remote: "Optik R",
    };
    loesenFehler = "Schreibzugriff verweigert";
    await act(async () => {
      root.render(
        <KonfliktDialog
          konflikte={[TEXT_KONFLIKT, zweiter]}
          onGeloest={vi.fn()}
          onSchliessen={vi.fn()}
        />,
      );
    });
    await act(async () => {
      klickKnopf(ziel, "Lokal behalten");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(ziel.textContent).toContain("Schreibzugriff verweigert");
    expect(ziel.textContent).toContain("1 von 2");

    await act(async () => klickKnopf(ziel, "Nächster"));
    expect(ziel.textContent).toContain("notizen/optik.md");
    expect(ziel.textContent).toContain("2 von 2");
    expect(ziel.textContent).not.toContain("Schreibzugriff verweigert");

    await act(async () => klickKnopf(ziel, "Vorheriger"));
    expect(ziel.textContent).toContain("notizen/quanten.md");
    expect(ziel.textContent).toContain("1 von 2");
  });

  it("passes ist_binaer for binary conflicts and does not offer paragraph merge", async () => {
    const binaerKonflikt: DateikonfliktDto = {
      pfad: "anhang/skript.pdf",
      lokal: "",
      remote: "",
      markiert: "",
      bloecke: [],
      ist_binaer: true,
    };
    const onGeloest = vi.fn();
    await act(async () => {
      root.render(
        <KonfliktDialog
          konflikte={[binaerKonflikt]}
          onGeloest={onGeloest}
          onSchliessen={vi.fn()}
        />,
      );
    });
    expect(ziel.textContent).toContain("anhang/skript.pdf");
    expect(ziel.textContent).toContain("Diese Datei ist binär");
    expect(ziel.textContent).not.toContain("Absatzweise zusammenführen");

    await act(async () => {
      klickKnopf(ziel, "Lokal behalten");
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(letzteEingabe).toEqual({
      pfad: "anhang/skript.pdf",
      lokal: "",
      remote: "",
      markiert: "",
      loesung: { strategie: "lokal_behalten" },
      ist_binaer: true,
    });
    expect(onGeloest).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape key", async () => {
    const onSchliessen = vi.fn();
    await act(async () => {
      root.render(
        <KonfliktDialog
          konflikte={[TEXT_KONFLIKT]}
          onGeloest={vi.fn()}
          onSchliessen={onSchliessen}
        />,
      );
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(onSchliessen).toHaveBeenCalledTimes(1);
  });
});
