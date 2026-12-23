// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuelleInfo } from "./api";
import { QuelleWahlDialog } from "./QuelleWahlDialog";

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

const QUELLEN: QuelleInfo[] = [
  { quelle: "fenster", verfuegbar: false, hinweis: "Fremde Fenster kann Brainfog hier noch nicht aufnehmen." },
  { quelle: "bereich", verfuegbar: false, hinweis: "Fremde Fenster kann Brainfog hier noch nicht aufnehmen." },
  { quelle: "blatt", verfuegbar: true, hinweis: null },
  { quelle: "boox", verfuegbar: true, hinweis: null },
];

const knopf = (text: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.includes(text))!;

describe("QuelleWahlDialog", () => {
  it("offers the four sources and picks an available one", async () => {
    const waehlen = vi.fn();
    await act(async () => root.render(<QuelleWahlDialog quellen={QUELLEN} onWaehlen={waehlen} onSchliessen={() => {}} />));
    for (const name of ["App-Fenster", "Bildschirm-Ausschnitt", "Brainfog-Schreibblatt", "Boox-Ordner"]) {
      expect(knopf(name)).toBeTruthy();
    }
    expect(knopf("App-Fenster").disabled).toBe(true);
    expect(document.body.textContent).toContain("noch nicht aufnehmen");
    await act(async () => knopf("Brainfog-Schreibblatt").click());
    expect(waehlen).toHaveBeenCalledWith("blatt");
  });

  it("shows loading only after 200 ms and an error with a way out", async () => {
    vi.useFakeTimers();
    await act(async () => root.render(<QuelleWahlDialog quellen={null} onWaehlen={() => {}} onSchliessen={() => {}} />));
    expect(document.body.textContent).not.toContain("Sucht Quellen");
    await act(async () => vi.advanceTimersByTime(250));
    expect(document.body.textContent).toContain("Sucht Quellen");

    const waehlen = vi.fn();
    await act(async () =>
      root.render(<QuelleWahlDialog quellen={QUELLEN} fehler="Bildschirmfreigabe abgelehnt." onWaehlen={waehlen} onSchliessen={() => {}} />),
    );
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("abgelehnt");
    await act(async () => knopf("Schreibblatt nutzen").click());
    expect(waehlen).toHaveBeenCalledWith("blatt");
  });

  it("marks the saved default source when standardQuelle is given", async () => {
    await act(async () =>
      root.render(<QuelleWahlDialog quellen={QUELLEN} standardQuelle="boox" onWaehlen={() => {}} onSchliessen={() => {}} />),
    );
    expect(knopf("Boox-Ordner").textContent).toContain("Standard");
    expect(knopf("Brainfog-Schreibblatt").textContent).not.toContain("Standard");
  });

  it("marks the active source apart from the default and focuses it once the list has loaded", async () => {
    const zeige = (quellen: QuelleInfo[] | null) =>
      act(async () =>
        root.render(
          <QuelleWahlDialog quellen={quellen} aktiveQuelle="boox" standardQuelle="blatt" onWaehlen={() => {}} onSchliessen={() => {}} />,
        ),
      );
    await zeige(null);
    await zeige(QUELLEN);
    expect(document.body.querySelectorAll('[aria-current="true"]')).toHaveLength(1);
    expect(knopf("Boox-Ordner").getAttribute("aria-current")).toBe("true");
    expect(knopf("Boox-Ordner").textContent).toContain("Aktiv");
    expect(knopf("Brainfog-Schreibblatt").textContent).toContain("Standard");
    expect(document.activeElement).toBe(knopf("Boox-Ordner"));
  });

  it("falls back to the first available source when the default is unavailable", async () => {
    await act(async () =>
      root.render(<QuelleWahlDialog quellen={QUELLEN} standardQuelle="fenster" onWaehlen={() => {}} onSchliessen={() => {}} />),
    );
    expect(document.activeElement).toBe(knopf("Brainfog-Schreibblatt"));
  });

  it("moves with arrows, Home and End over available sources only, and closes on Escape", async () => {
    const schliessen = vi.fn();
    await act(async () =>
      root.render(<QuelleWahlDialog quellen={QUELLEN} standardQuelle="blatt" onWaehlen={() => {}} onSchliessen={schliessen} />),
    );
    const druecke = (key: string) =>
      act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      });
    for (const [taste, ziel] of [
      ["ArrowDown", "Boox-Ordner"],
      ["ArrowDown", "Brainfog-Schreibblatt"],
      ["ArrowUp", "Boox-Ordner"],
      ["Home", "Brainfog-Schreibblatt"],
      ["End", "Boox-Ordner"],
    ]) {
      await druecke(taste);
      expect(document.activeElement).toBe(knopf(ziel));
    }
    await druecke("Escape");
    expect(schliessen).toHaveBeenCalledTimes(1);
  });
});
